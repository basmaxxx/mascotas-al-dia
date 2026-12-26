/*
 * Mascota al día: qué se manda, cuándo y qué hacer con cada resultado.
 * Funciones puras: reciben los datos guardados y devuelven otros, sin modificar los recibidos.
 *
 * Datos (datos/estado.json):
 *   { version, rev, dia, sal, proximo, estado, envios: [...], vistos: [...], mensajes: [...], cuenta: { dia, meta, simulado } }
 *
 * GET /api/estado → { rev, estado, envio }
 *   rev     entero. Cambia cuando cambia `estado` y cuando un envío pasa a 'enviando': así, un cambio hecho
 *           en pantalla sin saber que el mensaje ya salía da 409. Entregado, leído, en espera o un mensaje
 *           sin vincular no lo mueven: `envio` viene completo en cada GET y se compara aparte.
 *   estado  el mismo de Core.
 *   envio   {
 *     modo: 'simulado' | 'meta',
 *     problema: null | 'texto para mostrar tal cual',
 *     respuestas: true | false,         // true si las respuestas de WhatsApp pueden llegar solas
 *     envios: {
 *       'turno:t14': {
 *         estado: 'espera' | 'enviando' | 'aceptado' | 'entregado' | 'leido' | 'fallido' | 'dudoso' | 'simulado',
 *                                               // 'simulado' solo con modo 'meta': se simuló antes y no sale solo
 *         cuando: '2026-12-26T13:02:00.000Z',   // en 'espera', cuándo va a salir (fuera de horario, la próxima
 *                                               // apertura); en los demás, cuándo pasó. Leer con new Date(cuando)
 *         error: null | 'motivo corto',         // en 'fallido'; en 'espera', por qué se reintenta
 *         respuesta: null | 'Confirmo',         // turno: lo último que contestó. Venta: todo, unido con ' / '
 *       },
 *       'preventivo:v1': { ... },
 *     },
 *     mensajes: [{ id, cuando, de, texto }],    // los que no se pudieron vincular, en orden de llegada.
 *                                               // cuando: ISO. de: solo dígitos, o '' si Meta no lo dijo
 *   }
 * PUT /api/estado { rev, estado } → 200 { rev } | 409 { rev, estado, envio } | 400 { error }
 * POST /api/mensajes/visto { id } → 200 { rev } | 400 { error }. Saca ese mensaje; si ya no estaba, también da 200.
 *
 * En simulación el turno NO pasa a `avisado`: no salió ningún mensaje.
 */
'use strict';

const { createHmac } = require('node:crypto');
const Core = require('../js/core.js');
const Ejemplos = require('../js/ejemplos.js');
const { numerosPosibles } = require('./meta.js');

const VERSION = 2;
const ESPERA_MS = 15 * 1000;
const REINTENTOS_MS = [30 * 1000, 2 * 60 * 1000, 10 * 60 * 1000];
const SIN_CONEXION_MS = 60 * 1000;
const TOPE_DIARIO = 50;
const DIAS_VENCIDO = 7;
const DIAS_REGISTRO = 60;
const MAX_VISTOS = 1000;
const MAX_TEXTO = 4096;      // el tope de WhatsApp: un mensaje entra entero
const MAX_RESPUESTA = 2000;  // respuestas juntas de una venta; lo que no entra va a `mensajes`
const MAX_MENSAJES = 200;    // quedan los más nuevos

const SIN_CONEXION = 'No hay conexión a internet. Probamos de nuevo en un minuto.';
const DUDOSO = 'No sabemos si salió. Revisalo antes de volver a avisar.';

// Un estado solo avanza: los avisos de Meta pueden llegar desordenados.
const ORDEN = { aceptado: 0, fallido: 1, entregado: 2, leido: 3 };
const ESTADOS = ['espera', 'enviando', 'dudoso', ...Object.keys(ORDEN)];
const DE_META = { sent: 'aceptado', failed: 'fallido', delivered: 'entregado', read: 'leido' };

// ---------- Guardado ----------

// La primera revisión sale del reloj, para que nunca coincida con la de datos anteriores.
function crearDatos(ahora, sal) {
  return {
    version: VERSION,
    rev: ahora.getTime(),
    dia: Core.hoy(ahora),
    sal,
    proximo: 1,
    estado: Ejemplos.crear(ahora),
    envios: [],
    vistos: [],
    mensajes: [],
    cuenta: { dia: Core.hoy(ahora), meta: 0, simulado: 0 },
  };
}

const esObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const esTexto = (x) => typeof x === 'string';
const esTextoONull = (x) => x === null || esTexto(x);
const esEntero = (x) => Number.isSafeInteger(x) && x >= 0;
const esEnteroONull = (x) => x === null || esEntero(x);

function envioValido(e) {
  return esObjeto(e) && esEntero(e.n) && ['meta', 'simulado'].includes(e.modo) && ['turno', 'preventivo'].includes(e.tipo)
    && [e.id, e.mascotaId, e.ref, e.clave, e.destino].every(esTexto) && ESTADOS.includes(e.estado)
    && [e.cuando, e.proximo, e.intentos].every(esEntero) && [e.salio, e.respondido].every(esEnteroONull) && typeof e.contado === 'boolean'
    && [e.error, e.respuesta, e.wamid].every(esTextoONull) && (e.codigo === null || Number.isInteger(e.codigo));
}

const mensajeValido = (m) => esObjeto(m) && [m.id, m.cuando, m.de, m.texto].every(esTexto);

// Texto guardado → datos, o null si está roto. Sin el registro completo no se sabe qué ya se mandó.
function cargarDatos(texto) {
  let d;
  try {
    d = JSON.parse(texto);
  } catch (_) {
    return null;
  }
  if (!esObjeto(d) || d.version !== VERSION || !esEntero(d.rev) || !esEntero(d.proximo)
    || !esTexto(d.dia) || !esTexto(d.sal) || !d.sal
    || !Array.isArray(d.envios) || !d.envios.every(envioValido)
    || !Array.isArray(d.vistos) || !d.vistos.every(esTexto)
    || !Array.isArray(d.mensajes) || !d.mensajes.every(mensajeValido)
    || !esObjeto(d.cuenta) || !esTexto(d.cuenta.dia) || !esEntero(d.cuenta.meta) || !esEntero(d.cuenta.simulado)) return null;
  const estado = Core.cargar(JSON.stringify(d.estado));
  return estado && { ...d, estado };
}

/*
 * Al abrir el programa: lo que quedó a mitad de camino pudo haber salido, así que no se repite.
 * Lo que Meta rechazó por la clave, los permisos o la plantilla vuelve a la cola: reiniciar es
 * lo que hace la persona después de arreglarlo, y consta que ese mensaje no salió.
 */
function alArrancar(datos, esDeConfiguracion) {
  return {
    ...datos,
    envios: datos.envios
      .filter((e) => !(e.estado === 'fallido' && e.wamid === null && esDeConfiguracion(e.codigo)))
      .map((e) => (e.estado === 'enviando' ? { ...e, estado: 'dudoso', error: DUDOSO } : e)),
  };
}

// ---------- Identidad de cada aviso ----------

/*
 * `ref` es a quién y por qué cosa se avisa; `clave` suma la fecha. Los ids se reutilizan después de
 * Deshacer o Reiniciar, por eso `ref` lleva una huella de la mascota y su número: otra mascota con
 * el mismo id no hereda envíos, y un número corregido se vuelve a avisar. La huella va con una sal
 * propia de esta computadora para no guardar el teléfono en el registro. En una venta entra también
 * qué se vendió. `destino` es la huella del número solo: dice qué fue lo último que se le mandó.
 */
const huella = (datos, ...partes) => createHmac('sha256', datos.sal).update(JSON.stringify(partes)).digest('hex').slice(0, 24);

function identidad(datos, tipo, item) {
  const mascota = datos.estado.mascotas.find((m) => m.id === item.mascotaId);
  if (!mascota || mascota.ejemplo) return null;
  const numero = Core.normalizarTelefono(mascota.telefono).numero || '';
  const quien = tipo === 'turno' ? [mascota.nombre, numero] : [mascota.nombre, numero, item.tipo];
  const ref = [tipo, item.id, item.mascotaId, huella(datos, ...quien)].join('|');
  const fecha = tipo === 'turno' ? `${item.fecha} ${item.hora}` : item.vence;
  return { ref, clave: `${ref}|${fecha}`, destino: huella(datos, numero) };
}

function buscar(datos, tipo, id) {
  return datos.estado[tipo === 'turno' ? 'turnos' : 'preventivos'].find((x) => x.id === id) || null;
}

// El turno o la venta de ese envío, si sigue tal como se avisó.
function vigente(datos, envio) {
  const item = buscar(datos, envio.tipo, envio.id);
  const quien = item && identidad(datos, envio.tipo, item);
  return quien && quien.clave === envio.clave ? item : null;
}

/*
 * El envío ya hecho o intentado para este aviso, tal como está hoy; con uno no se vuelve a encolar.
 * Lo que está en espera no cuenta, y lo que consta que no salió no tapa a uno anterior que sí pudo
 * salir. En modo meta también frena lo que se simuló: eso no sale solo después.
 */
function intento(datos, modo, { ref, clave }) {
  const hechos = datos.envios.filter((e) => e.ref === ref && e.estado !== 'espera');
  const delModo = hechos.filter((e) => e.modo === modo);
  const pudoSalir = delModo.findLast((e) => e.estado !== 'fallido' || e.wamid !== null);
  const previo = [pudoSalir, delModo.at(-1)].find((e) => e && e.clave === clave);
  if (previo) return previo;
  const ultimo = hechos.at(-1);
  return ultimo && ultimo.modo === 'simulado' && ultimo.clave === clave ? { ...ultimo, estado: 'simulado', respuesta: null, error: null } : null;
}

const enEspera = (datos, modo, clave) => datos.envios.find((e) => e.modo === modo && e.clave === clave && e.estado === 'espera') || null;

function cambiarEnvio(datos, n, cambios) {
  return { ...datos, envios: datos.envios.map((e) => (e.n === n ? { ...e, ...cambios } : e)) };
}

function cambiarEstado(datos, estado) {
  return estado === datos.estado ? datos : { ...datos, estado, rev: datos.rev + 1 };
}

// ---------- Cola ----------

const conLocal = (estado) => estado.local.trim() !== '' && estado.local.trim() !== Core.LOCAL_INICIAL;

function enHorario({ desde, hasta }, ahora) {
  return ahora.getHours() >= desde && ahora.getHours() < hasta;
}

const cuentaDe = (datos, ahora) => (datos.cuenta.dia === Core.hoy(ahora)
  ? datos.cuenta : { dia: Core.hoy(ahora), meta: 0, simulado: 0 });

/*
 * reglas: { modo, desde, hasta, bloqueados: ['turno', 'preventivo'] }
 * Lo que hoy corresponde mandar solo, en orden.
 */
function elegibles(datos, reglas, ahora) {
  const { estado } = datos;
  if (!conLocal(estado) || !enHorario(reglas, ahora)) return [];
  const hoy = Core.hoy(ahora);
  return Core.programados(estado, ahora).flatMap(({ tipo, id, mascotaId, listo }) => {
    if (!listo || reglas.bloqueados.includes(tipo)) return [];
    const item = buscar(datos, tipo, id);
    const quien = identidad(datos, tipo, item); // null en las mascotas de ejemplo
    if (!quien || !Core.telefonoDestino(estado, mascotaId).ok) return [];
    if (tipo === 'preventivo' && Core.diasEntre(item.vence, hoy) > DIAS_VENCIDO) return [];
    return [{ tipo, id, mascotaId, ...quien }];
  });
}

function renovarDia(datos, ahora) {
  const dia = Core.hoy(ahora);
  if (datos.dia === dia) return datos;
  const estado = { ...Ejemplos.renovar(datos.estado, ahora), local: datos.estado.local };
  const limite = ahora.getTime() - DIAS_REGISTRO * 24 * 60 * 60 * 1000;
  return { ...cambiarEstado(datos, estado), dia, envios: datos.envios.filter((e) => e.cuando >= limite) };
}

// Pone la cola al día con el estado actual. Lo que ya no corresponde (por ejemplo, por Deshacer) sale.
function sincronizar(anteriores, reglas, ahora) {
  const datos = renovarDia(anteriores, ahora);
  const { modo } = reglas;
  const lista = elegibles(datos, reglas, ahora);
  let cupo = TOPE_DIARIO - cuentaDe(datos, ahora)[modo];
  const quedan = new Set();
  const nuevos = [];
  for (const x of lista) {
    if (intento(datos, modo, x)) continue;
    const mismo = enEspera(datos, modo, x.clave);
    if (!(mismo && mismo.contado)) {
      if (cupo <= 0) continue;
      cupo -= 1;
    }
    if (mismo) quedan.add(mismo.n);
    else nuevos.push(x);
  }
  const sobran = datos.envios.some((e) => e.estado === 'espera' && !quedan.has(e.n));
  if (!sobran && !nuevos.length) return datos;
  const t = ahora.getTime();
  return {
    ...datos,
    proximo: datos.proximo + nuevos.length,
    envios: [
      ...datos.envios.filter((e) => e.estado !== 'espera' || quedan.has(e.n)),
      ...nuevos.map((x, i) => ({
        n: datos.proximo + i, modo, ...x, estado: 'espera', cuando: t, proximo: t + ESPERA_MS,
        intentos: 0, contado: false, codigo: null, error: null, respuesta: null, wamid: null, salio: null, respondido: null,
      })),
    ],
  };
}

function siguiente(datos, ahora) {
  return datos.envios.find((e) => e.estado === 'espera' && e.proximo <= ahora.getTime()) || null;
}

// Queda guardado antes de llamar a Meta: si el programa se corta, se sabe que pudo haber salido.
function empezar(datos, n, ahora) {
  const envio = datos.envios.find((e) => e.n === n);
  const cuenta = cuentaDe(datos, ahora);
  return {
    ...cambiarEnvio(datos, n, { estado: 'enviando', contado: true, cuando: ahora.getTime(), salio: ahora.getTime() }),
    rev: datos.rev + 1,
    cuenta: envio.contado ? cuenta : { ...cuenta, [envio.modo]: cuenta[envio.modo] + 1 },
  };
}

/*
 * resultado: { ok: true, id } | { ok: false, clase, codigo, motivo }
 * Se aplica sobre los datos de ahora: lo que cambió en pantalla durante el envío se conserva.
 */
function terminar(datos, n, resultado, ahora) {
  const envio = datos.envios.find((e) => e.n === n && e.estado === 'enviando');
  if (!envio) return datos; // se reinició la demo mientras salía
  const t = ahora.getTime();
  const { clase, codigo = null, motivo = null } = resultado;

  if (resultado.ok) {
    const r = cambiarEnvio(datos, n, { estado: 'aceptado', cuando: t, wamid: resultado.id || null, codigo: null, error: null });
    if (envio.modo === 'simulado' || !vigente(datos, envio)) return r;
    const marca = Core.marcarAvisado(datos.estado, envio.tipo, envio.id, ahora);
    return marca.ok ? cambiarEstado(r, marca.estado) : r;
  }
  if (clase === 'sin_conexion') {
    return cambiarEnvio(datos, n, { estado: 'espera', cuando: t, proximo: t + SIN_CONEXION_MS, error: SIN_CONEXION });
  }
  if (clase === 'temporal' && envio.intentos < REINTENTOS_MS.length) {
    return cambiarEnvio(datos, n, {
      estado: 'espera', cuando: t, proximo: t + REINTENTOS_MS[envio.intentos], intentos: envio.intentos + 1, codigo, error: motivo,
    });
  }
  if (clase === 'dudoso') return cambiarEnvio(datos, n, { estado: 'dudoso', cuando: t, codigo, error: DUDOSO });
  return cambiarEnvio(datos, n, { estado: 'fallido', cuando: t, codigo, error: motivo });
}

// ---------- Cambios que llegan del navegador ----------

function reemplazarEstado(datos, estado) {
  if (JSON.stringify(estado) === JSON.stringify(datos.estado)) return datos;
  const r = cambiarEstado(datos, estado);
  // Reiniciar deja también el nombre inicial del local. Deshacer la única carga no: ahí el registro hace falta.
  const reinicio = estado.local === Core.LOCAL_INICIAL && estado.mascotas.every((m) => m.ejemplo);
  return reinicio ? { ...r, envios: [], mensajes: [] } : r;
}

// ---------- Lo que avisa Meta ----------

/*
 * aviso: { id, estado: 'sent'|'delivered'|'read'|'failed', codigo, motivo }
 * `conocido` es false si el envío no está. `fallo` es el tipo de aviso si recién ahora se supo que no llegó.
 */
function aplicarAviso(datos, aviso, ahora) {
  const envio = datos.envios.find((e) => e.wamid !== null && e.wamid === aviso.id);
  if (!envio) return { datos, conocido: false, fallo: null };
  const estado = Object.hasOwn(DE_META, aviso.estado) ? DE_META[aviso.estado] : null;
  if (!estado || !(ORDEN[estado] > ORDEN[envio.estado])) return { datos, conocido: true, fallo: null };

  const fallo = estado === 'fallido' ? envio.tipo : null;
  const r = cambiarEnvio(datos, envio.n, {
    estado, cuando: ahora.getTime(), codigo: fallo ? aviso.codigo : null, error: fallo ? aviso.motivo : null,
  });
  if (!vigente(datos, envio)) return { datos: r, conocido: true, fallo };
  // Meta lo aceptó pero no llegó: el turno no puede seguir diciendo "avisado". Si al final llegó, vuelve.
  if (fallo) return { datos: cambiarEstado(r, Core.anularAviso(datos.estado, envio.tipo, envio.id)), conocido: true, fallo };
  if (envio.estado === 'fallido') {
    const marca = Core.marcarAvisado(datos.estado, envio.tipo, envio.id, ahora);
    if (marca.ok) return { datos: cambiarEstado(r, marca.estado), conocido: true, fallo };
  }
  return { datos: r, conocido: true, fallo };
}

const NUMEROS = { 1: 'Confirmo', 2: 'Cambiar horario', 3: 'Cancelar' };

/*
 * Con contexto, el envío que contesta. Sin contexto, lo último que recibió ese número antes de escribir.
 * Si de eso último no se sabe si llegó, no se adivina a cuál contesta.
 */
function envioDeMensaje(datos, mensaje, cuando) {
  const reales = datos.envios.filter((e) => e.modo === 'meta');
  if (mensaje.contexto) return reales.find((e) => e.wamid === mensaje.contexto) || null;
  if (mensaje.tipo !== 'texto' || !mensaje.de) return null;
  const destinos = numerosPosibles(mensaje.de).map((numero) => huella(datos, numero));
  // Meta informa segundos enteros: lo escrito en el mismo segundo del envío cuenta como posterior.
  const ultimo = reales.filter((e) => destinos.includes(e.destino) && e.salio !== null && e.salio < cuando + 1000
    && !['espera', 'fallido'].includes(e.estado)).sort((a, b) => a.salio - b.salio).at(-1);
  return ultimo && ultimo.wamid !== null ? ultimo : null;
}

/*
 * mensaje: { id, de, contexto, tipo: 'boton'|'texto'|'otro', texto, cuando: ms|null }
 * Queda en el turno, en la venta o, si no se puede vincular con algo que se vea en pantalla, en `mensajes`.
 */
function aplicarMensaje(datos, mensaje, ahora) {
  if (datos.vistos.includes(mensaje.id)) return { datos, vinculado: true };
  const base = { ...datos, vistos: [...datos.vistos, mensaje.id].slice(-MAX_VISTOS) };
  const cuando = mensaje.cuando === null ? ahora.getTime() : mensaje.cuando;
  const texto = mensaje.texto.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXTO) || 'Mandó un mensaje que no es de texto.';

  const envio = envioDeMensaje(datos, mensaje, cuando);
  const aplicado = envio && (envio.tipo === 'turno' ? responderTurno : responderVenta)(base, envio, mensaje, texto, cuando, ahora);
  if (aplicado) return { datos: aplicado, vinculado: true };
  const suelto = { id: mensaje.id, cuando: new Date(cuando).toISOString(), de: mensaje.de, texto };
  return { datos: { ...base, mensajes: [...base.mensajes, suelto].slice(-MAX_MENSAJES) }, vinculado: false };
}

// null si la nota no tiene dónde quedar: turno borrado o cancelado, mascota inactiva o teléfono corregido.
function responderTurno(datos, envio, mensaje, texto, cuando, ahora) {
  const turno = buscar(datos, 'turno', envio.id);
  const quien = turno && identidad(datos, 'turno', turno);
  if (!quien || quien.ref !== envio.ref) return null;

  const numero = mensaje.tipo === 'texto' && /^([123])[.)]?$/.exec(texto);
  const respuesta = numero ? NUMEROS[numero[1]] : texto;
  const elige = (mensaje.tipo === 'boton' || numero) && Object.values(NUMEROS).includes(respuesta);
  const ultima = Math.max(-1, ...datos.envios.filter((e) => e.ref === envio.ref && e.respondido !== null).map((e) => e.respondido));
  const atrasada = cuando < ultima;
  const sigueIgual = quien.clave === envio.clave && !Core.yaPaso(turno.fecha, turno.hora, ahora);

  let accion = 'pregunta';
  let nota = respuesta;
  if (elige && atrasada) nota = `Respondió "${respuesta}" antes de su última respuesta.`;
  else if (elige && respuesta === 'Cambiar horario') nota = 'Quiere cambiar el horario.';
  else if (elige && sigueIgual) accion = respuesta === 'Confirmo' ? 'confirma' : 'cancela';
  else if (elige) nota = `Respondió "${respuesta}" al aviso anterior, con otra fecha u horario ya pasado.`;

  const cambio = Core.registrarRespuesta(datos.estado, turno.id, accion, { texto: nota }, ahora);
  if (!cambio.ok) return null;
  return cambiarEstado(atrasada ? datos : cambiarEnvio(datos, envio.n, { respuesta, respondido: cuando }), cambio.estado);
}

// null si esa venta ya no se ve con ese envío, o si no entra más.
function responderVenta(datos, envio, mensaje, texto) {
  const venta = vigente(datos, envio);
  const mascota = venta && venta.vigente && datos.estado.mascotas.find((m) => m.id === venta.mascotaId);
  if (!mascota || !mascota.activa) return null;
  if (envio.respuesta === null) return cambiarEnvio(datos, envio.n, { respuesta: texto });
  const respuesta = `${envio.respuesta} / ${texto}`;
  return respuesta.length > MAX_RESPUESTA ? null : cambiarEnvio(datos, envio.n, { respuesta });
}

function sacarMensaje(datos, id) {
  const mensajes = datos.mensajes.filter((m) => m.id !== id);
  return mensajes.length === datos.mensajes.length ? datos : { ...datos, mensajes };
}

// ---------- Lo que ve la interfaz ----------

const TODO_EL_DIA = { desde: 0, hasta: 24 };

// Fuera de horario, lo que espera y la hora a la que va a salir. Lo que para entonces ya pasó no figura.
function paraLaApertura(datos, reglas, ahora) {
  if (enHorario(reglas, ahora)) return { pasan: [], seQuedan: false };
  const manana = ahora.getHours() >= reglas.desde ? 1 : 0;
  const cuando = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() + manana, reglas.desde);
  const ahoraMismo = elegibles(datos, { ...reglas, ...TODO_EL_DIA }, ahora).filter((x) => !intento(datos, reglas.modo, x));
  const entonces = new Set(elegibles(datos, reglas, cuando).map((x) => x.clave));
  const pasan = ahoraMismo.filter((x) => entonces.has(x.clave)).map((x) => ({ ...x, cuando }));
  return { pasan, seQuedan: pasan.length < ahoraMismo.length };
}

function verEnvios(datos, reglas, ahora) {
  const { modo } = reglas;
  const envios = {};
  for (const { tipo, id, cuando } of paraLaApertura(datos, reglas, ahora).pasan) {
    envios[`${tipo}:${id}`] = { estado: 'espera', cuando: cuando.toISOString(), error: null, respuesta: null };
  }
  for (const [tipo, lista] of [['turno', datos.estado.turnos], ['preventivo', datos.estado.preventivos]]) {
    for (const item of lista) {
      const quien = identidad(datos, tipo, item);
      const e = quien && (intento(datos, modo, quien) || enEspera(datos, modo, quien.clave));
      if (e) {
        envios[`${tipo}:${item.id}`] = {
          estado: e.estado, cuando: new Date(e.estado === 'espera' ? e.proximo : e.cuando).toISOString(), error: e.error, respuesta: e.respuesta,
        };
      }
    }
  }
  return envios;
}

function problemaDeDatos(datos, reglas, ahora) {
  const { modo } = reglas;
  if (datos.envios.some((e) => e.modo === modo && e.estado === 'espera' && e.error === SIN_CONEXION)) return SIN_CONEXION;
  if (!conLocal(datos.estado)) return 'Cargá el nombre de la veterinaria en Ajustes. Hasta entonces no se manda nada solo.';
  if (paraLaApertura(datos, reglas, ahora).seQuedan) {
    return `Hay un recordatorio que no llega a salir solo: se mandan de ${reglas.desde} a ${reglas.hasta} h. Avisá vos.`;
  }
  if (cuentaDe(datos, ahora)[modo] >= TOPE_DIARIO) return `Se llegó al tope de ${TOPE_DIARIO} envíos por día. Mañana sigue solo.`;
  return null;
}

module.exports = {
  crearDatos, cargarDatos, alArrancar, sincronizar, siguiente, empezar, terminar,
  reemplazarEstado, aplicarAviso, aplicarMensaje, sacarMensaje, verEnvios, problemaDeDatos,
  ESPERA_MS, REINTENTOS_MS, SIN_CONEXION_MS, TOPE_DIARIO, DUDOSO, SIN_CONEXION,
};
