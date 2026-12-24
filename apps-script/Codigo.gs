/**
 * Lee los avisos de consumo de la tarjeta y se los pasa a la app de gastos.
 * El script no interpreta los mails ni toca la planilla: eso lo hace la app.
 * Solo tiene permiso de LECTURA sobre Gmail.
 *
 * Propiedades del script (Configuración del proyecto → Propiedades):
 *   APP_URL          https://tu-app.vercel.app
 *   IMPORTAR_SECRET  la misma clave que está en Vercel
 *
 * Uso: probar() no guarda nada. instalar() lo deja corriendo desde ese momento.
 */

// Para sumar otra tarjeta o billetera, agregar su remitente acá
// (y su lector en lib/consumos/parser.ts de la app).
const BUSQUEDAS = ['from:alertas@misconsultas.com.ar subject:"Aviso de consumo"'];

const CADA_MINUTOS = 10; // Apps Script acepta 1, 5, 10, 15 o 30
const POR_PEDIDO = 10; // tope de la app
const DIAS_DE_REINTENTO = 7;

/** Muestra cómo se cargarían los últimos consumos, sin guardar nada. */
function probar() {
  const ids = BUSQUEDAS.flatMap((q) => listarIds_(q, 5)).slice(0, POR_PEDIDO);
  if (ids.length === 0) {
    console.log('No encontré avisos de consumo en esta cuenta.');
    return;
  }
  enviar_(ids.map(leerMensaje_), true).forEach((r) => console.log(`${r.resultado}: ${r.detalle}`));
}

/** Activa la importación. Los consumos anteriores a este momento no se cargan. */
function instalar() {
  config_(); // corta acá si falta alguna propiedad
  desinstalar();
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('DESDE')) props.setProperty('DESDE', String(Math.floor(Date.now() / 1000)));
  ScriptApp.newTrigger('importar').timeBased().everyMinutes(CADA_MINUTOS).create();
  console.log(`Listo: reviso el mail cada ${CADA_MINUTOS} minutos.`);
}

/** Frena la importación. Si se vuelve a instalar, retoma desde donde estaba. */
function desinstalar() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'importar')
    .forEach((t) => ScriptApp.deleteTrigger(t));
}

/** La corre el activador. */
function importar() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // la corrida anterior sigue en curso

  try {
    const props = PropertiesService.getScriptProperties();
    const desde = Number(props.getProperty('DESDE'));
    if (!desde) throw new Error('Falta correr instalar()');

    const vistos = JSON.parse(props.getProperty('VISTOS') || '[]');
    const limite = Math.max(desde, Math.floor(Date.now() / 1000) - DIAS_DE_REINTENTO * 86400);
    const nuevos = BUSQUEDAS
      .flatMap((q) => listarIds_(`${q} after:${limite}`, 100))
      .filter((id) => !vistos.includes(id))
      .reverse(); // del más viejo al más nuevo
    if (nuevos.length === 0) return;

    const errores = [];
    // Un solo pedido por corrida: si hay más, siguen en la próxima.
    enviar_(nuevos.slice(0, POR_PEDIDO).map(leerMensaje_), false).forEach((r) => {
      console.log(`${r.resultado}: ${r.detalle}`);
      if (r.resultado === 'error') errores.push(r.detalle);
      else vistos.push(r.id);
    });
    // Alcanza con recordar los de la ventana de reintento; la app igual descarta repetidos.
    props.setProperty('VISTOS', JSON.stringify(vistos.slice(-300)));

    // Al fallar la corrida, Google avisa por mail. Los que dieron error se reintentan.
    if (errores.length > 0) throw new Error(`No se pudieron cargar ${errores.length}: ${errores.join(' | ')}`);
  } finally {
    lock.releaseLock();
  }
}

function config_() {
  const props = PropertiesService.getScriptProperties();
  const url = (props.getProperty('APP_URL') || '').trim().replace(/\/+$/, '');
  const secreto = (props.getProperty('IMPORTAR_SECRET') || '').trim();
  if (!/^https:\/\//.test(url) || !secreto) {
    throw new Error('Faltan APP_URL (con https://) o IMPORTAR_SECRET en las propiedades del script');
  }
  return { url, secreto };
}

function enviar_(mensajes, simular) {
  const { url, secreto } = config_();
  const res = UrlFetchApp.fetch(`${url}/api/importar/consumos`, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: `Bearer ${secreto}` },
    payload: JSON.stringify({ simular, mensajes }),
    followRedirects: false, // no reenviar la clave a otra dirección
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) {
    throw new Error(`La app respondió ${res.getResponseCode()}: ${res.getContentText().slice(0, 200)}`);
  }
  return JSON.parse(res.getContentText()).resultados;
}

function listarIds_(q, max) {
  const res = Gmail.Users.Messages.list('me', { q, maxResults: max });
  return (res.messages || []).map((m) => m.id);
}

function leerMensaje_(id) {
  const { payload } = Gmail.Users.Messages.get('me', id, { format: 'full' });
  return {
    id,
    remitente: encabezado_(payload, 'From'),
    asunto: encabezado_(payload, 'Subject'),
    texto: cuerpo_(payload, 'text/plain'),
    html: cuerpo_(payload, 'text/html'),
  };
}

function encabezado_(parte, nombre) {
  const h = (parte.headers || []).find((x) => x.name.toLowerCase() === nombre.toLowerCase());
  return h ? h.value : '';
}

/** Primer cuerpo del tipo pedido, buscando también dentro de las partes anidadas. */
function cuerpo_(parte, tipo) {
  if (parte.mimeType === tipo && !parte.filename && parte.body && parte.body.data) {
    const data = parte.body.data;
    const bytes = typeof data === 'string' ? Utilities.base64DecodeWebSafe(data) : data;
    const charset = (encabezado_(parte, 'Content-Type').match(/charset="?([^";\s]+)/i) || [])[1];
    return Utilities.newBlob(bytes).getDataAsString(charset || 'UTF-8');
  }
  for (const hija of parte.parts || []) {
    const texto = cuerpo_(hija, tipo);
    if (texto) return texto;
  }
  return '';
}
