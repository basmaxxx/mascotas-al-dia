/*
 * Mascota al día: conversación con la API oficial de WhatsApp (Meta).
 * Ningún motivo incluye la clave, teléfonos ni el texto original de Meta.
 */
'use strict';

const { createHmac, timingSafeEqual } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');

const BASE = 'https://graph.facebook.com/v27.0';
const LIMITE_MS = 20 * 1000;
const MAX_PARAMETRO = 200;

// Meta avisó que fue algo pasajero y que el mensaje no salió.
const TEMPORALES = [1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004];

// Fallan igual para todos los mensajes hasta que alguien los arregle: conviene frenar.
const DE_CUENTA = [0, 3, 10, 190, 200, 368, 131005, 131031, 131037, 131042, 131045, 131048, 133010];
const DE_PLANTILLA = [132000, 132001, 132012, 132015, 132016];

const MOTIVOS = {
  0: 'Meta no reconoce la clave. Generá otra y ponela en .env.',
  3: 'La clave de Meta no tiene permiso para enviar WhatsApp.',
  10: 'La clave de Meta no tiene permiso para enviar WhatsApp.',
  100: 'Meta no aceptó los datos. Revisá META_PHONE_NUMBER_ID y el teléfono.',
  190: 'La clave de Meta venció. Generá otra y ponela en .env.',
  200: 'La clave de Meta no tiene permiso para enviar WhatsApp.',
  368: 'Meta restringió la cuenta de la veterinaria.',
  130403: 'Meta no permite escribirle a ese teléfono.',
  130472: 'Meta decidió no entregar este mensaje.',
  131005: 'La clave de Meta no tiene permiso para enviar WhatsApp.',
  131008: 'A la plantilla le faltó un dato.',
  131009: 'Meta no aceptó uno de los datos del mensaje.',
  131026: 'Ese teléfono no puede recibir el mensaje. Revisá que tenga WhatsApp.',
  131030: 'Ese teléfono no está en la lista de prueba de Meta.',
  131031: 'Meta restringió la cuenta de la veterinaria.',
  131037: 'Meta todavía no aprobó el nombre del número de la veterinaria.',
  131042: 'Hay un problema con el medio de pago en Meta.',
  131045: 'El número de la veterinaria no está registrado en Meta.',
  131047: 'Pasaron más de 24 horas desde el último mensaje del cliente.',
  131048: 'Meta frenó los envíos de este número porque hubo mensajes marcados como no deseados.',
  131049: 'Meta decidió no entregar este mensaje.',
  131050: 'El cliente pidió no recibir estos mensajes.',
  132000: 'La plantilla de Meta no coincide con la del programa.',
  132001: 'La plantilla todavía no está aprobada.',
  132012: 'La plantilla de Meta no coincide con la del programa.',
  132015: 'Meta pausó la plantilla por mala calidad.',
  132016: 'Meta deshabilitó la plantilla.',
  133010: 'El número de la veterinaria no está registrado en Meta.',
};

function motivoDe(codigo) {
  if (Object.hasOwn(MOTIVOS, codigo)) return MOTIVOS[codigo];
  if (TEMPORALES.includes(codigo)) return 'Meta tuvo un problema momentáneo.';
  return Number.isInteger(codigo) ? `Meta rechazó el mensaje (código ${codigo}).` : 'Meta rechazó el mensaje.';
}

// ---------- Configuración ----------

/*
 * Texto de .env → configuración. `problema` explica qué falta; con un problema no se manda nada.
 * Las claves no se validan contra Meta acá: solo que estén y tengan una forma posible.
 */
function leerConfig(contenido) {
  const env = parseEnv(contenido.replace(/^\ufeff/, ''));
  const valor = (nombre) => (env[nombre] || '').trim();
  const modo = (valor('MODO') || 'simulado').toLowerCase();
  const hora = (nombre, porDefecto) => (valor(nombre) === '' ? porDefecto : /^\d{1,2}$/.test(valor(nombre)) ? Number(valor(nombre)) : NaN);
  const numero = (nombre, porDefecto) => (valor(nombre) === '' ? porDefecto : /^\d{1,5}$/.test(valor(nombre)) ? Number(valor(nombre)) : NaN);
  const c = {
    modo: modo === 'meta' ? 'meta' : 'simulado',
    token: valor('META_TOKEN'),
    telefonoId: valor('META_PHONE_NUMBER_ID'),
    cuentaId: valor('META_WABA_ID'),
    secreto: valor('META_APP_SECRET'),
    palabra: valor('META_VERIFY_TOKEN'),
    desde: hora('HORA_DESDE', 9),
    hasta: hora('HORA_HASTA', 20),
    uso: valor('USO').toLowerCase() || 'demo',
    usoElegido: valor('USO') !== '',
    tope: numero('TOPE_DIARIO', 50),
    direccion: valor('DIRECCION').replace(/\/+$/, ''),
    puertoApp: numero('PUERTO_APP', 8787),
    puertoWebhook: numero('PUERTO_WEBHOOK', 8788),
    copiaCarpeta: valor('COPIA_CARPETA'),
    copiaClave: valor('COPIA_CLAVE'),
    zona: valor('ZONA_HORARIA'),
    problema: null,
    grave: null,
  };
  // Con esto mal no se puede ni abrir: podría mostrar otros datos o quedar expuesto.
  const puerto = (n) => n >= 1 && n <= 65535;
  if (!['demo', 'produccion'].includes(c.uso)) c.grave = 'USO tiene que ser "demo" o "produccion" en .env.';
  else if (c.direccion && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(c.direccion)) c.grave = 'DIRECCION tiene que empezar con https:// y terminar en el dominio, por ejemplo https://turnos.ejemplo.com.';
  else if (c.direccion && c.uso !== 'produccion') c.grave = 'DIRECCION es solo para producción: la demo no pide contraseña y no se puede publicar.';
  else if (!puerto(c.puertoApp) || !puerto(c.puertoWebhook) || c.puertoApp === c.puertoWebhook) c.grave = 'Revisá PUERTO_APP y PUERTO_WEBHOOK en .env: son dos números distintos.';
  else if (c.zona && !zonaValida(c.zona)) c.grave = 'ZONA_HORARIA no existe. Por ejemplo: America/Argentina/Buenos_Aires.';
  if (c.grave) return c;
  if (!['meta', 'simulado'].includes(modo)) c.problema = 'MODO tiene que ser "simulado" o "meta" en .env.';
  else if (!(c.desde >= 0 && c.desde < c.hasta && c.hasta <= 24)) {
    c.problema = 'Revisá HORA_DESDE y HORA_HASTA en .env: van de 0 a 24 y la primera es menor.';
  } else if (!(c.tope >= 1)) c.problema = 'TOPE_DIARIO tiene que ser un número mayor que cero en .env.';
  else if (modo === 'meta') {
    const faltan = [['META_TOKEN', c.token], ['META_PHONE_NUMBER_ID', c.telefonoId]].filter(([, v]) => !v).map(([n]) => n);
    if (faltan.length) c.problema = `Falta ${faltan.join(' y ')} en .env. Hasta entonces no se manda nada.`;
    else if (!/^[\x21-\x7e]+$/.test(c.token)) c.problema = 'META_TOKEN está mal copiado en .env.';
    else if (!/^\d+$/.test(c.telefonoId)) c.problema = 'META_PHONE_NUMBER_ID tiene que ser solo números. No es el teléfono: es el identificador.';
  }
  return c;
}

function zonaValida(zona) {
  try {
    return Boolean(new Intl.DateTimeFormat('es', { timeZone: zona }));
  } catch (_) {
    return false;
  }
}

// Un servidor suele venir en hora de Londres: los recordatorios saldrían a cualquier hora.
function fijarZona({ zona }) {
  if (zona) process.env.TZ = zona;
  else if (process.platform !== 'win32' && !process.env.TZ) process.env.TZ = 'America/Argentina/Buenos_Aires';
}

// Cada veterinaria tiene su carpeta, con su .env y sus datos: node servidor/servidor.js --carpeta <carpeta>
function carpetaDeInstalacion(argumentos = process.argv) {
  const i = argumentos.indexOf('--carpeta');
  return i > 0 && argumentos[i + 1] ? path.resolve(argumentos[i + 1]) : path.join(__dirname, '..');
}

// Un .env que falta equivale a uno vacío: modo simulado.
function leerArchivoEnv(carpeta) {
  try {
    return fs.readFileSync(path.join(carpeta, '.env'), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

// ---------- Teléfonos ----------

// Códigos de área de 3 cifras. Los demás son 11 o de 4 cifras.
const AREAS_3 = new Set(['220', '221', '223', '230', '236', '237', '249', '260', '261', '263', '264', '266', '280', '291',
  '294', '297', '298', '299', '336', '341', '342', '343', '345', '348', '351', '353', '358', '362', '364', '370', '376',
  '379', '380', '381', '383', '385', '387', '388']);
// Áreas de 4 cifras que empiezan igual que una de 3 (según los datos de libphonenumber, de Google).
const AREAS_4 = new Set(['2202', '2302', '2647', '2648', '2940', '2942', '2946', '2948', '2972', '2982', '2983', '3437', '3438', '3458',
  '3482', '3483', '3487', '3489', '3532', '3533', '3537', '3582', '3583', '3832', '3837', '3838']);
// Pueden ser de 3 o de 4 según las cifras que siguen: ahí no se adivina.
const AREAS_DUDOSAS = new Set(['2646', '2945', '3435', '3436', '3454', '3455', '3456', '3584', '3585', '3835', '3854', '3855', '3856', '3857',
  '3858', '3873', '3876', '3877', '3878', '3885', '3886', '3887', '3888']);

// 549 + área + número → 54 + área + 15 + número. null si no es un celular argentino o no se sabe dónde termina el área.
function formatoAlternativo(numero) {
  const m = /^549(\d{10})$/.exec(numero);
  if (!m) return null;
  const n = m[1];
  if (AREAS_DUDOSAS.has(n.slice(0, 4))) return null;
  const largo = n.startsWith('11') ? 2 : AREAS_3.has(n.slice(0, 3)) && !AREAS_4.has(n.slice(0, 4)) ? 3 : 4;
  return `54${n.slice(0, largo)}15${n.slice(largo)}`;
}

// Meta puede nombrar al mismo celular con 549, con 54 o con el 15. Devuelve los 549… que podrían ser.
function numerosPosibles(de) {
  if (/^54\d{10}$/.test(de)) return [`549${de.slice(2)}`];
  if (!/^54\d{12}$/.test(de)) return [de];
  const n = de.slice(2);
  return (n.startsWith('11') ? [2] : [3, 4]).filter((largo) => n.startsWith('15', largo))
    .map((largo) => `549${n.slice(0, largo)}${n.slice(largo + 2)}`);
}

// ---------- Llamadas ----------

// Un parámetro no puede llevar saltos de línea ni quedar vacío.
function sanear(texto) {
  const limpio = String(texto === null || texto === undefined ? '' : texto).toWellFormed()
    .replace(/[\s\p{Cc}]+/gu, ' ').trim();
  return [...limpio].slice(0, MAX_PARAMETRO).join('') || '-';
}

// Fallas anteriores a conectarse: es seguro que no salió nada. Las demás solo valen si pasaron al conectar.
const SIN_SALIR = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT'];

function noSalio(causa) {
  if (!causa) return false;
  // Al probar varias direcciones, Node junta una falla por cada una.
  if (Array.isArray(causa.errors) && causa.errors.length) return causa.errors.every(noSalio);
  return causa.syscall === 'connect' || SIN_SALIR.includes(causa.code);
}

function crearCliente({ token, telefonoId, base = BASE, fetch = globalThis.fetch, limiteMs = LIMITE_MS }) {
  async function pedir(ruta, opciones = {}) {
    let respuesta;
    let texto;
    try {
      respuesta = await fetch(`${base}/${ruta}`, {
        ...opciones,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(limiteMs),
      });
      texto = await respuesta.text();
    } catch (error) {
      // El error original no se muestra ni se guarda: podría incluir la clave.
      return noSalio(error && error.cause)
        ? { ok: false, clase: 'sin_conexion', codigo: null, motivo: 'No hay conexión a internet.' }
        : { ok: false, clase: 'dudoso', codigo: null, motivo: 'Se cortó la conexión con Meta.' };
    }
    let cuerpo = null;
    try {
      cuerpo = JSON.parse(texto);
    } catch (_) { /* se resuelve abajo */ }

    const codigo = cuerpo && cuerpo.error && Number.isInteger(cuerpo.error.code) ? cuerpo.error.code : null;
    if (respuesta.ok && cuerpo && !cuerpo.error) return { ok: true, cuerpo };
    // Sin un código de Meta no se sabe qué pasó, salvo que haya rechazado el pedido.
    if (codigo === null && (respuesta.ok || respuesta.status >= 500)) {
      return { ok: false, clase: 'dudoso', codigo, motivo: 'Meta respondió algo inesperado.' };
    }
    return { ok: false, clase: TEMPORALES.includes(codigo) ? 'temporal' : 'definitivo', codigo, motivo: motivoDe(codigo) };
  }

  async function mandar(para, plantilla, idioma, parametros) {
    const r = await pedir(`${telefonoId}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: para,
        type: 'template',
        template: {
          name: plantilla,
          language: { code: idioma },
          components: [{ type: 'body', parameters: parametros.map((p) => ({ type: 'text', text: sanear(p) })) }],
        },
      }),
    });
    if (!r.ok) return r;
    const id = Array.isArray(r.cuerpo.messages) && r.cuerpo.messages[0] && r.cuerpo.messages[0].id;
    return typeof id === 'string' && id ? { ok: true, id }
      : { ok: false, clase: 'dudoso', codigo: null, motivo: 'Meta respondió algo inesperado.' };
  }

  // Si el número no está en la lista de prueba, prueba una sola vez con el otro formato argentino.
  async function enviar({ para, plantilla, idioma, parametros }) {
    const r = await mandar(para, plantilla, idioma, parametros);
    const alternativo = !r.ok && r.codigo === 131030 ? formatoAlternativo(para) : null;
    return alternativo ? mandar(alternativo, plantilla, idioma, parametros) : r;
  }

  return { enviar, pedir };
}

// ---------- Webhook ----------

function igualSeguro(a, b) {
  const [x, y] = [a, b].map((t) => createHmac('sha256', 'comparar').update(t).digest());
  return timingSafeEqual(x, y);
}

// `crudo` son los bytes tal como llegaron.
function firmaValida(crudo, firma, secreto) {
  const m = typeof firma === 'string' && /^sha256=([0-9a-f]{64})$/i.exec(firma);
  if (!m || !secreto) return false;
  return timingSafeEqual(createHmac('sha256', secreto).update(crudo).digest(), Buffer.from(m[1], 'hex'));
}

const lista = (x) => (Array.isArray(x) ? x.filter((y) => y !== null && typeof y === 'object') : []);
const texto = (x) => (typeof x === 'string' ? x : '');

function leerMensaje(m) {
  const base = {
    id: texto(m.id), de: texto(m.from).replace(/\D/g, ''), contexto: texto(m.context && m.context.id),
    cuando: /^\d{1,11}$/.test(m.timestamp) ? Number(m.timestamp) * 1000 : null, // Meta manda segundos
  };
  if (m.type === 'button') return { ...base, tipo: 'boton', texto: texto(m.button && (m.button.text || m.button.payload)) };
  if (m.type === 'text') return { ...base, tipo: 'texto', texto: texto(m.text && m.text.body) };
  // Una foto o un archivo pueden traer texto.
  return { ...base, tipo: 'otro', texto: texto(m[m.type] && m[m.type].caption) };
}

function leerAviso(s) {
  const error = lista(s.errors)[0];
  const codigo = error && Number.isInteger(error.code) ? error.code : null;
  return { id: texto(s.id), estado: texto(s.status), codigo, motivo: motivoDe(codigo) };
}

// Cuerpo del webhook → { mensajes, avisos }. Ignora lo que no entiende y lo que es de otro número de la cuenta.
function leerWebhook(cuerpo, telefonoId) {
  const esAjeno = ({ metadata }) => Boolean(telefonoId && metadata && metadata.phone_number_id && String(metadata.phone_number_id) !== telefonoId);
  const valores = lista(cuerpo && cuerpo.entry).flatMap((e) => lista(e.changes)).map((c) => c.value || {}).filter((v) => !esAjeno(v));
  return {
    mensajes: valores.flatMap((v) => lista(v.messages)).map(leerMensaje).filter((m) => m.id),
    avisos: valores.flatMap((v) => lista(v.statuses)).map(leerAviso).filter((a) => a.id),
  };
}

module.exports = {
  leerConfig, leerArchivoEnv, carpetaDeInstalacion, fijarZona, crearCliente, sanear, formatoAlternativo, numerosPosibles, motivoDe, firmaValida, igualSeguro, leerWebhook, DE_CUENTA, DE_PLANTILLA,
};
