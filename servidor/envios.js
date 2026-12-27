/*
 * Mascota al día: qué se manda, cuándo y qué hacer con cada resultado.
 * Funciones puras: reciben los datos guardados y devuelven otros, sin modificar los recibidos.
 *
 * Datos (los guarda base.js):
 *   { version, uso, rev, dia, sal, proximo, estado, envios: [...], vistos: [...], mensajes: [...], novedades: [...],
 *     cuenta: { dia, meta, simulado } }
 *   uso     'demo': con ejemplos que se renuevan cada día. 'produccion': datos reales, sin ejemplos ni reinicio.
 *
 * GET /api/estado → { rev, estado, envio, programa }. Con If-None-Match, 304 si no cambió nada.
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
 *     novedades: [{ id, tipo, cuando, item, de }], // lo que le toca resolver a una persona. item: 'turno:t14' o null
 *       // tipo: 'cancelo' | 'cambiar' | 'pregunta' | 'respondio' | 'baja' | 'no_salio' | 'dudoso' | 'perdido'
 *   }
 *   programa { uso, usuario, copia: { problema, afuera } }
 * POST /api/cambios { rev, cambios, olvidar } → 200 { rev } | 409 { rev, estado, envio } | 400 { error }
 *   cambios: lo que da Core.diferencias: solo las filas que cambiaron.
 * POST /api/visto { id } → 200 { rev } | 400 { error }. Saca ese mensaje o esa novedad; si ya no estaba, también da 200.
 * GET /api/historial?mascota=m1 → { turnos, preventivos } archivados de esa mascota.
 * Solo en producción, donde todo lo anterior pide haber entrado (si no, 401):
 *   POST /api/entrar { usuario, clave } | /api/salir {} | /api/clave { actual, nueva } → 200 {} | 4xx { error }
 *
 * En simulación el turno NO pasa a `avisado`: no salió ningún mensaje.
 */
'use strict';

const { createHmac } = require('node:crypto');
const Core = require('../js/core.js');
const Ejemplos = require('../js/ejemplos.js');
const { numerosPosibles, DE_CUENTA, DE_PLANTILLA } = require('./meta.js');

const VERSION = 3;
const ESPERA_MS = 15 * 1000;
const REINTENTOS_MS = [30 * 1000, 2 * 60 * 1000, 10 * 60 * 1000];
const SIN_CONEXION_MS = 60 * 1000;
const TOPE_DIARIO = 50;
const DIAS_VENCIDO = 7;
const DIAS_REGISTRO = 60;
const DIAS_NOVEDAD = 30;
const DIAS_ACTIVOS = 400;    // lo más viejo se archiva
const PIDIO_BAJA = 131050;   // código de Meta
const MAX_VISTOS = 5000;
const MAX_TEXTO = 4096;      // el tope de WhatsApp: un mensaje entra entero
const MAX_RESPUESTA = 2000;  // respuestas juntas de una venta; lo que no entra va a `mensajes`
const MAX_MENSAJES = 50;     // por número: quien manda muchos no tapa a los demás
const MAX_NOTAS = 30;        // por turno; lo que no entra va a `mensajes`

const SIN_CONEXION = 'No hay conexión a internet. Probamos de nuevo en un minuto.';
const DUDOSO = 'No sabemos si salió. Revisalo antes de volver a avisar.';

// Un estado solo avanza: los avisos de Meta pueden llegar desordenados.
const ORDEN = { aceptado: 0, fallido: 1, entregado: 2, leido: 3 };
const ESTADOS = ['espera', 'enviando', 'dudoso', ...Object.keys(ORDEN)];
const DE_META = { sent: 'aceptado', failed: 'fallido', delivered: 'entregado', read: 'leido' };

// ---------- Guardado ----------

// La primera revisión sale del reloj, para que nunca coincida con la de datos anteriores.
function crearDatos(ahora, sal, uso = 'demo') {
  return {
    version: VERSION,
    uso,
    rev: ahora.getTime(),
    dia: Core.hoy(ahora),
    sal,
    proximo: 1,
    estado: uso === 'demo' ? Ejemplos.crear(ahora) : Core.crearVacio(),
    envios: [],
    vistos: [],
    mensajes: [],
    novedades: [],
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

const TIPOS_NOVEDAD = ['cancelo', 'cambiar', 'pregunta', 'respondio', 'baja', 'no_salio', 'dudoso', 'perdido'];
const novedadValida = (n) => esObjeto(n) && [n.id, n.cuando, n.de].every(esTexto) && TIPOS_NOVEDAD.includes(n.tipo) && esTextoONull(n.item);

// El archivo de la primera versión de la demo (estado.json) → datos de esta, o null si está roto.
function importarDemo(texto) {
  try {
    const d = JSON.parse(texto);
    return d.version === 2 ? validarDatos({ ...d, version: VERSION, uso: 'demo', novedades: [] }) : null;
  } catch (_) {
    return null;
  }
}

// Los mismos datos, o null si algo no sirve. Sin el registro completo no se sabe qué ya se mandó.
function validarDatos(d) {
  if (!esObjeto(d) || d.version !== VERSION || !['demo', 'produccion'].includes(d.uso) || !esEntero(d.rev) || !esEntero(d.proximo)
    || !esTexto(d.dia) || !esTexto(d.sal) || !d.sal
    || !Array.isArray(d.envios) || !d.envios.every(envioValido)
    || !Array.isArray(d.vistos) || !d.vistos.every(esTexto)
    || !Array.isArray(d.mensajes) || !d.mensajes.every(mensajeValido)
    || !Array.isArray(d.novedades) || !d.novedades.every(novedadValida)
    || !esObjeto(d.cuenta) || !esTexto(d.cuenta.dia) || !esEntero(d.cuenta.meta) || !esEntero(d.cuenta.simulado)) return null;
  const estado = Core.cargar(JSON.stringify(d.estado));
  return estado && { ...d, estado };
}

/*
 * Al abrir el programa: lo que quedó a mitad de camino pudo haber salido, así que no se repite.
 * Lo que Meta rechazó por la clave, los permisos o la plantilla vuelve a la cola: reiniciar es
 * lo que hace la persona después de arreglarlo, y consta que ese mensaje no salió.
 */
function alArrancar(datos, esDeConfiguracion, ahora) {
  const conNovedad = datos.envios.filter((e) => e.estado === 'enviando').reduce((d, e) => anotarNovedad(d, novedadDudosa(e), ahora), datos);
  return {
    ...conNovedad,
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

// Se recuerda por fila: mientras el turno, la mascota y la sal sean los mismos, la identidad no cambia.
const identidades = new WeakMap();

function identidad(datos, tipo, item) {
  const mascota = Core.buscar(datos.estado.mascotas, item.mascotaId);
  if (!mascota || mascota.ejemplo) return null;
  const previa = identidades.get(item);
  if (previa && previa.mascota === mascota && previa.sal === datos.sal) return previa.quien;
  const quien = calcularIdentidad(datos, tipo, item, mascota);
  identidades.set(item, { mascota, sal: datos.sal, quien });
  return quien;
}

function calcularIdentidad(datos, tipo, item, mascota) {
  const numero = Core.normalizarTelefono(mascota.telefono).numero || '';
  const quien = tipo === 'turno' ? [mascota.nombre, numero] : [mascota.nombre, numero, item.tipo];
  const ref = [tipo, item.id, item.mascotaId, huella(datos, ...quien)].join('|');
  const fecha = tipo === 'turno' ? `${item.fecha} ${item.hora}` : item.vence;
  return { ref, clave: `${ref}|${fecha}`, destino: huella(datos, numero) };
}

function buscar(datos, tipo, id) {
  return Core.buscar(datos.estado[tipo === 'turno' ? 'turnos' : 'preventivos'], id);
}

const indices = new WeakMap();

function enviosDe(datos, ref) {
  if (!indices.has(datos.envios)) {
    const indice = new Map();
    for (const e of datos.envios) {
      if (indice.has(e.ref)) indice.get(e.ref).push(e);
      else indice.set(e.ref, [e]);
    }
    indices.set(datos.envios, indice);
  }
  return indices.get(datos.envios).get(ref) || [];
}

// tipo|id|mascota|huella|fecha, sin la huella.
const sinHuella = (clave) => clave.split('|').filter((_, i) => i !== 3).join('|');
const dudosos = new WeakMap();

function dudososDe({ envios }) {
  if (!dudosos.has(envios)) dudosos.set(envios, envios.filter((e) => e.estado === 'dudoso'));
  return dudosos.get(envios);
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
function intento(datos, modo, { ref, clave, destino }) {
  const hechos = enviosDe(datos, ref).filter((e) => e.estado !== 'espera');
  const delModo = hechos.filter((e) => e.modo === modo);
  const pudoSalir = delModo.findLast((e) => e.estado !== 'fallido' || e.wamid !== null);
  const previo = [pudoSalir, delModo.at(-1)].find((e) => e && e.clave === clave);
  if (previo) return previo;
  // Corregir el nombre de la mascota no vuelve a mandar algo que quizá ya llegó a ese mismo teléfono.
  const dudoso = dudososDe(datos).find((e) => e.modo === modo && e.destino === destino && sinHuella(e.clave) === sinHuella(clave));
  if (dudoso) return dudoso;
  const ultimo = hechos.at(-1);
  return ultimo && ultimo.modo === 'simulado' && ultimo.clave === clave ? { ...ultimo, estado: 'simulado', respuesta: null, error: null } : null;
}

const enEspera = (datos, modo, { ref, clave }) => enviosDe(datos, ref).find((e) => e.modo === modo && e.clave === clave && e.estado === 'espera') || null;

function cambiarEnvio(datos, n, cambios) {
  return { ...datos, envios: datos.envios.map((e) => (e.n === n ? { ...e, ...cambios } : e)) };
}

function cambiarEstado(datos, estado) {
  return estado === datos.estado ? datos : { ...datos, estado, rev: datos.rev + 1 };
}

// ---------- Novedades ----------

// Lo que necesita que una persona haga algo. Cada una se anota una sola vez, aunque ya se haya sacado de la lista.
function anotarNovedad(datos, { id, tipo, item = null, de = '' }, ahora) {
  const visto = `novedad|${id}`;
  if (datos.vistos.includes(visto)) return datos;
  return {
    ...datos,
    vistos: [...datos.vistos, visto].slice(-MAX_VISTOS),
    novedades: [...datos.novedades, { id: visto, tipo, cuando: ahora.toISOString(), item, de }],
  };
}

const novedadDudosa = (envio) => ({ id: `dudoso|${envio.clave}`, tipo: 'dudoso', item: itemDe(envio) });
const itemDe = (envio) => `${envio.tipo}:${envio.id}`;
const existe = (datos, item) => item === null || Boolean(buscar(datos, ...item.split(':')));

// Las que ya no hacen falta (se avisó a mano, se canceló o se borró) no se muestran.
function verNovedades(datos) {
  return datos.novedades.filter(({ tipo, item }) => {
    if (item === null) return true;
    const [de, id] = item.split(':');
    const cosa = buscar(datos, de, id);
    if (!cosa) return false;
    if (!['no_salio', 'dudoso', 'perdido'].includes(tipo)) return true;
    return de === 'turno' ? ['pendiente', 'reprogramado'].includes(cosa.estado) && cosa.asistio === undefined : cosa.vigente && !cosa.avisos;
  });
}

/*
 * Turnos de hoy o de los últimos dos días que pasaron sin que saliera su recordatorio: la computadora estuvo
 * apagada o el envío, frenado. Sin esto nadie se entera.
 */
function anotarPerdidos(datos, reglas, ahora) {
  if (!conLocal(datos.estado)) return datos;
  const hoy = Core.hoy(ahora);
  const desde = Core.sumarDias(hoy, -2);
  let r = datos;
  for (const t of datos.estado.turnos) {
    if (t.fecha < desde || t.fecha > hoy || !['pendiente', 'reprogramado'].includes(t.estado) || t.asistio !== undefined
      || !Core.yaPaso(t.fecha, t.hora, ahora)) continue;
    const quien = identidad(datos, 'turno', t);
    if (!quien || !sePuedeAvisar(datos.estado, reglas, t.mascotaId) || intento(datos, reglas.modo, quien)) continue;
    r = anotarNovedad(r, { id: `perdido|${quien.clave}`, tipo: 'perdido', item: `turno:${t.id}` }, ahora);
  }
  return r;
}

// ---------- Cola ----------

const conLocal = (estado) => estado.local.trim() !== '' && estado.local.trim() !== Core.LOCAL_INICIAL;

function enHorario({ desde, hasta }, ahora) {
  return ahora.getHours() >= desde && ahora.getHours() < hasta;
}

const cuentaDe = (datos, ahora) => (datos.cuenta.dia === Core.hoy(ahora)
  ? datos.cuenta : { dia: Core.hoy(ahora), meta: 0, simulado: 0 });

const topeDe = ({ tope = TOPE_DIARIO }) => tope;

// En producción se escribe solo a quien dijo que sí. Una baja frena siempre: eso ya lo resuelve Core.
function sePuedeAvisar(estado, reglas, mascotaId) {
  if (!Core.telefonoDestino(estado, mascotaId).ok) return false;
  return !reglas.exigePermiso || Core.permisoDe(estado, Core.buscar(estado.mascotas, mascotaId).telefono) === 'acepta';
}

/*
 * reglas: { modo, desde, hasta, bloqueados: ['turno', 'preventivo'], tope, exigePermiso }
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
    if (!quien || !sePuedeAvisar(estado, reglas, mascotaId)) return [];
    if (tipo === 'preventivo' && Core.diasEntre(item.vence, hoy) > DIAS_VENCIDO) return [];
    return [{ tipo, id, mascotaId, ...quien }];
  });
}

function renovarDia(datos, ahora) {
  const dia = Core.hoy(ahora);
  if (datos.dia === dia) return datos;
  // Los datos reales no se tocan nunca al cambiar el día.
  const estado = datos.uso === 'demo' ? renovarDemo(datos.estado, ahora) : datos.estado;
  const haceDias = (n) => ahora.getTime() - n * 24 * 60 * 60 * 1000;
  return {
    ...cambiarEstado(datos, estado),
    dia,
    envios: datos.envios.filter((e) => e.cuando >= haceDias(DIAS_REGISTRO)),
    novedades: datos.novedades.filter((n) => new Date(n.cuando).getTime() >= haceDias(DIAS_NOVEDAD)),
  };
}

function renovarDemo(estado, ahora) {
  const { horario, permisos } = estado;
  return { ...Ejemplos.renovar(estado, ahora), local: estado.local, ...(horario && { horario }), ...(permisos && { permisos }) };
}

/*
 * Lo que tiene más de un año sale de la memoria y queda archivado en la base: { datos, ids } o null si no hay nada.
 * El último id de cada lista se queda siempre, para que uno nuevo nunca repita el de uno archivado.
 */
function archivar(datos, ahora) {
  if (datos.uso !== 'produccion') return null;
  const limite = Core.sumarDias(Core.hoy(ahora), -DIAS_ACTIVOS);
  const viejos = (lista, esViejo) => {
    const numero = (x) => Number(x.id.replace(/\D/g, '')) || 0;
    const ultimo = lista.reduce((max, x) => Math.max(max, numero(x)), 0);
    return lista.filter((x) => esViejo(x) && numero(x) !== ultimo).map((x) => x.id);
  };
  const ids = new Set([...viejos(datos.estado.turnos, (t) => t.fecha < limite), ...viejos(datos.estado.preventivos, (p) => p.vence < limite)]);
  if (!ids.size) return null;
  const queda = (x) => !ids.has(x.id);
  const estado = { ...datos.estado, turnos: datos.estado.turnos.filter(queda), preventivos: datos.estado.preventivos.filter(queda) };
  return { datos: cambiarEstado(datos, estado), ids };
}

// Pone la cola al día con el estado actual. Lo que ya no corresponde (por ejemplo, por Deshacer) sale.
function sincronizar(anteriores, reglas, ahora) {
  const datos = anotarPerdidos(renovarDia(anteriores, ahora), reglas, ahora);
  const { modo } = reglas;
  const lista = elegibles(datos, reglas, ahora);
  let cupo = topeDe(reglas) - cuentaDe(datos, ahora)[modo];
  const quedan = new Set();
  const nuevos = [];
  for (const x of lista) {
    if (intento(datos, modo, x)) continue;
    const mismo = enEspera(datos, modo, x);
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
  if (clase === 'dudoso') {
    return anotarNovedad(cambiarEnvio(datos, n, { estado: 'dudoso', cuando: t, codigo, error: DUDOSO }),
      novedadDudosa(envio), ahora);
  }
  return alFallar(cambiarEnvio(datos, n, { estado: 'fallido', cuando: t, codigo, error: motivo }), envio, codigo, ahora);
}

// Si lo que falla es la cuenta o la plantilla, el problema es uno solo y ya se muestra aparte.
function alFallar(datos, envio, codigo, ahora) {
  if (DE_CUENTA.includes(codigo) || DE_PLANTILLA.includes(codigo)) return datos;
  if (codigo === PIDIO_BAJA) {
    const mascota = Core.buscar(datos.estado.mascotas, envio.mascotaId);
    if (mascota && vigente(datos, envio)) return darDeBaja(datos, [mascota.telefono], { id: `baja|${envio.clave}`, item: itemDe(envio) }, ahora);
  }
  return anotarNovedad(datos, { id: `no_salio|${envio.clave}`, tipo: 'no_salio', item: itemDe(envio) }, ahora);
}

function darDeBaja(datos, telefonos, novedad, ahora) {
  let { estado } = datos;
  for (const telefono of telefonos) {
    const r = Core.registrarPermiso(estado, telefono, 'baja', 'whatsapp', ahora);
    if (r.ok) estado = r.estado;
  }
  return anotarNovedad(cambiarEstado(datos, estado), { ...novedad, tipo: 'baja' }, ahora);
}

// ---------- Cambios que llegan del navegador ----------

/*
 * olvidar: se borraron los datos de un cliente. Del registro de envíos queda solo una huella, que no dice de
 * quién es y se borra a los 60 días; lo que escribió se va ahora.
 */
function reemplazarEstado(datos, estado, olvidar = false) {
  if (estado === datos.estado) return datos;
  let r = cambiarEstado(datos, estado);
  // Los ids se vuelven a usar: una novedad de algo borrado no puede quedar apuntando a lo próximo que se cargue.
  if (r.novedades.some((n) => !existe(r, n.item))) r = { ...r, novedades: r.novedades.filter((n) => existe(r, n.item)) };
  if (olvidar) {
    const borradas = datos.estado.mascotas.filter((m) => !Core.buscar(estado.mascotas, m.id));
    const ids = new Set(borradas.map((m) => m.id));
    const numeros = new Set(borradas.map((m) => Core.normalizarTelefono(m.telefono).numero));
    const esSuyo = (x) => numerosPosibles(x.de).some((n) => numeros.has(n));
    r = {
      ...r,
      envios: r.envios.map((e) => (ids.has(e.mascotaId) && e.respuesta !== null ? { ...e, respuesta: null } : e)),
      mensajes: r.mensajes.filter((m) => !esSuyo(m)),
      novedades: r.novedades.filter((n) => !esSuyo(n)),
    };
  }
  if (datos.uso !== 'demo') return r;
  // Reiniciar deja también el nombre inicial del local. Deshacer la única carga no: ahí el registro hace falta.
  const reinicio = estado.local === Core.LOCAL_INICIAL && estado.mascotas.every((m) => m.ejemplo);
  return reinicio ? { ...r, envios: [], mensajes: [], novedades: [] } : r;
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
  if (fallo) {
    const sinAviso = cambiarEstado(r, Core.anularAviso(datos.estado, envio.tipo, envio.id));
    return { datos: alFallar(sinAviso, envio, aviso.codigo, ahora), conocido: true, fallo };
  }
  if (envio.estado === 'fallido') {
    const marca = Core.marcarAvisado(datos.estado, envio.tipo, envio.id, ahora);
    if (marca.ok) return { datos: cambiarEstado(r, marca.estado), conocido: true, fallo };
  }
  return { datos: r, conocido: true, fallo };
}

const NUMEROS = { 1: 'Confirmo', 2: 'Cambiar horario', 3: 'Cancelar' };

// "BAJA" o una frase inequívoca. "Cancelar" es el turno, no la baja.
// "Baja" sola o con una cortesía: "baja un poco la fiebre" es una consulta. Lo demás son frases inequívocas.
const BAJA = [/^((hola|buenas|buen dia|buenos dias|buenas tardes|por favor) )*(la )?(baja|stop)( (por favor|gracias|ya|(de |a )?(los |las )?(avisos|mensajes|recordatorios)))*$/,
  /\b(dar|da|de|den)(me|nos)? de baja\b/,
  /\b(quiero|quisiera|solicito|pido|necesito) la baja\b/,
  /\bno (me |nos )?(escriban|escribas|escriba|escribir|manden|mandes|mande|mandar|envien|envies|envie|enviar) mas\b/,
  /\bno quiero que (me |nos )?(escriban|escribas|manden|mandes|envien|envies)( mas)?( (mensajes|avisos|recordatorios)|$)/,
  /\bno quiero (recibir )?(mas )?(mensajes|avisos|recordatorios)\b/];
const pideBaja = (texto) => {
  const simple = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return BAJA.some((forma) => forma.test(simple));
};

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
  if (mensaje.tipo === 'texto' && mensaje.de && pideBaja(texto)) {
    const item = envio && buscar(datos, envio.tipo, envio.id) ? itemDe(envio) : null;
    return { datos: darDeBaja(base, numerosPosibles(mensaje.de).map((n) => `+${n}`), { id: `baja|${mensaje.id}`, item, de: mensaje.de }, ahora), vinculado: true };
  }
  const aplicado = envio && (envio.tipo === 'turno' ? responderTurno : responderVenta)(base, envio, mensaje, texto, cuando, ahora);
  if (aplicado) return { datos: aplicado, vinculado: true };
  const suelto = { id: mensaje.id, cuando: new Date(cuando).toISOString(), de: mensaje.de, texto };
  const delMismo = base.mensajes.filter((m) => m.de === suelto.de);
  const sobra = delMismo.length >= MAX_MENSAJES ? delMismo[0] : null;
  return { datos: { ...base, mensajes: [...base.mensajes.filter((m) => m !== sobra), suelto] }, vinculado: false };
}

// null si la nota no tiene dónde quedar: turno borrado o cancelado, mascota inactiva o teléfono corregido.
function responderTurno(datos, envio, mensaje, texto, cuando, ahora) {
  const turno = buscar(datos, 'turno', envio.id);
  const quien = turno && identidad(datos, 'turno', turno);
  if (!quien || quien.ref !== envio.ref || turno.notas.length >= MAX_NOTAS) return null;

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
  const r = cambiarEstado(atrasada ? datos : cambiarEnvio(datos, envio.n, { respuesta, respondido: cuando }), cambio.estado);
  if (accion === 'confirma') return r;
  const tipo = accion === 'cancela' ? 'cancelo' : elige && !atrasada && sigueIgual ? 'cambiar' : 'pregunta';
  return anotarNovedad(r, { id: `respuesta|${mensaje.id}`, tipo, item: `turno:${turno.id}` }, ahora);
}

// null si esa venta ya no se ve con ese envío, o si no entra más.
function responderVenta(datos, envio, mensaje, texto, cuando, ahora) {
  const venta = vigente(datos, envio);
  const mascota = venta && venta.vigente && datos.estado.mascotas.find((m) => m.id === venta.mascotaId);
  if (!mascota || !mascota.activa) return null;
  const respuesta = envio.respuesta === null ? texto : `${envio.respuesta} / ${texto}`;
  if (envio.respuesta !== null && respuesta.length > MAX_RESPUESTA) return null;
  return anotarNovedad(cambiarEnvio(datos, envio.n, { respuesta }), { id: `respuesta|${mensaje.id}`, tipo: 'respondio', item: itemDe(envio) }, ahora);
}

// Un mensaje o una novedad que la persona ya atendió.
function sacarVisto(datos, id) {
  const sin = (lista) => (lista.some((x) => x.id === id) ? lista.filter((x) => x.id !== id) : lista);
  const [mensajes, novedades] = [sin(datos.mensajes), sin(datos.novedades)];
  return mensajes === datos.mensajes && novedades === datos.novedades ? datos : { ...datos, mensajes, novedades };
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
  // De un turno viejo ya no queda registro de envíos: ni se busca.
  const desde = Core.sumarDias(Core.hoy(ahora), -DIAS_REGISTRO - 2);
  const recientes = datos.estado.turnos.filter((t) => t.fecha >= desde);
  for (const [tipo, lista] of [['turno', recientes], ['preventivo', datos.estado.preventivos]]) {
    for (const item of lista) {
      const quien = identidad(datos, tipo, item);
      const e = quien && (intento(datos, modo, quien) || enEspera(datos, modo, quien));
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
  if (cuentaDe(datos, ahora)[modo] >= topeDe(reglas)) return `Se llegó al tope de ${topeDe(reglas)} envíos por día. Mañana sigue solo.`;
  return null;
}

module.exports = {
  crearDatos, validarDatos, importarDemo, alArrancar, sincronizar, archivar, siguiente, empezar, terminar,
  reemplazarEstado, aplicarAviso, aplicarMensaje, sacarVisto, verEnvios, verNovedades, problemaDeDatos,
  ESPERA_MS, REINTENTOS_MS, SIN_CONEXION_MS, TOPE_DIARIO, DUDOSO, SIN_CONEXION,
};
