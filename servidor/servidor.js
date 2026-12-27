/*
 * Mascota al día: programa.
 * Sirve la app y su API en 127.0.0.1:8787 y recibe los avisos de Meta en 127.0.0.1:8788.
 * La forma de la API está arriba de todo en envios.js y en docs/PLAN.md.
 *
 * Nunca escucha afuera de la computadora. En producción se publica con un servidor web adelante, que pone
 * el https (docs/INSTALACION.md), y toda la API pide haber entrado con usuario y contraseña.
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, createHash } = require('node:crypto');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { spawn } = require('node:child_process');
const Core = require('../js/core.js');
const Envios = require('./envios.js');
const Meta = require('./meta.js');
const { mensajeDe } = require('./plantillas.js');
const { abrirBase, DatosIlegibles } = require('./base.js');
const { copiaDelDia } = require('./copias.js');
const { crearAcceso, MAXIMO_MS } = require('./acceso.js');

const LOCAL = '127.0.0.1';
const PUERTO_APP = 8787;
const PUERTO_WEBHOOK = 8788;
const REVISION_MS = 1000;
const LIMITE_CUERPO = 3 * 1024 * 1024;
const LIMITE_ENTRAR = 4 * 1024;         // lo único que se lee de alguien que todavía no entró
const LIMITE_EN_CURSO = 8 * LIMITE_CUERPO;
// Cada puerta tiene su cupo: lo que llegue de internet al webhook no puede trabar la agenda.
const CUPO_APP = { usado: 0 };
const CUPO_WEBHOOK = { usado: 0 };
const MAX_CONEXIONES = 200;
const REINTENTO_COPIA_MS = 10 * 60 * 1000;
const COMPRIMIR_DESDE = 2 * 1024;
const LIMITE_REGISTRO = 1024 * 1024;
const MAX_AVISOS_SUELTOS = 200;

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2',
};
// Lo único que se sirve. Todo lo demás (.env, datos/, servidor/, .git) no existe para el navegador.
const PUBLICO = /^\/((index|entrar)\.html|css\/[\w-]+\.(css|woff2)|js\/[\w-]+\.js)$/;
const POLITICA = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; "
  + "form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

const TIPO_JSON = 'application/json; charset=utf-8';
const comprimir = promisify(zlib.gzip);
const archivoDeBase = (carpetaDatos, uso) => path.join(carpetaDatos, uso === 'produccion' ? 'veterinaria.db' : 'demo.db');

// ---------- Pedidos ----------

function responder(res, codigo, cuerpo, tipo = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(codigo, {
    'Content-Type': tipo,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': POLITICA,
    'Referrer-Policy': 'no-referrer',
    ...extra,
  });
  res.end(tipo.startsWith('application/json') ? JSON.stringify(cuerpo) : cuerpo);
}

function enviarBytes(req, res, bytes, tipo, cabeceras) {
  res.writeHead(200, {
    'Content-Type': tipo,
    'Content-Length': bytes.length,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': POLITICA,
    'Referrer-Policy': 'no-referrer',
    ...cabeceras,
  });
  res.end(req.method === 'HEAD' ? undefined : bytes);
}

/*
 * Bytes del pedido, o null si se pasa del límite. Lo que sobra se lee y se tira: si se cortara antes,
 * quien lo manda vería una conexión caída en lugar del 413. Mucho más grande, sí se corta.
 * Si entre todos ocupan demasiado, los nuevos también reciben null.
 */
async function leerCuerpo(req, limite = LIMITE_CUERPO, cupo = CUPO_APP) { // cupo: bytes de todos los pedidos que se están leyendo
  const partes = [];
  let total = 0;
  let guardado = 0;
  let sobra = false;
  try {
    for await (const parte of req) {
      total += parte.length;
      if (total > 10 * limite) return null;
      if (sobra) continue;
      if (total > limite || cupo.usado + parte.length > LIMITE_EN_CURSO) {
        sobra = true;
        partes.length = 0;
        cupo.usado -= guardado;
        guardado = 0;
        continue;
      }
      partes.push(parte);
      guardado += parte.length;
      cupo.usado += parte.length;
    }
    return sobra ? null : Buffer.concat(partes);
  } finally {
    cupo.usado -= guardado;
  }
}

function leerCookie(req, nombre) {
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nombre) return parte.slice(i + 1).trim();
  }
  return '';
}

function rechazarGrande(res) {
  res.setHeader('Connection', 'close');
  responder(res, 413, { error: 'Es demasiado grande.' });
}

function leerJson(bytes) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch (_) {
    return undefined;
  }
}

function crearServidor(atender, alFallar) {
  const servidor = http.createServer((req, res) => {
    atender(req, res).catch((error) => {
      alFallar(error);
      if (res.headersSent) res.destroy();
      else responder(res, 500, { error: 'Algo falló en el programa.' });
    });
  });
  servidor.headersTimeout = 10 * 1000;
  servidor.requestTimeout = 30 * 1000;
  servidor.maxConnections = MAX_CONEXIONES;
  return servidor;
}

function escuchar(servidor, puerto) {
  return new Promise((listo, mal) => {
    servidor.once('error', mal);
    servidor.listen({ port: puerto, host: LOCAL, exclusive: true }, () => {
      servidor.off('error', mal);
      listo(servidor.address().port);
    });
  });
}

async function puertoLibre(puerto) {
  const prueba = http.createServer();
  try {
    await escuchar(prueba, puerto);
    return true;
  } catch (_) {
    return false;
  } finally {
    await cerrar(prueba);
  }
}

function cerrar(servidor) {
  return new Promise((listo) => {
    if (!servidor.listening) return listo();
    servidor.close(() => listo());
    servidor.closeAllConnections();
  });
}

// ---------- Datos guardados ----------

/*
 * { base, datos, roto }. datos es null si se empieza de cero.
 * En producción, si los datos no se pueden leer falla: empezar vacío escondería la pérdida, y la próxima
 * copia taparía a las buenas. En la demo se aparta el archivo y se empieza de nuevo.
 */
function hayCopias(carpeta) {
  const copias = path.join(carpeta, 'copias');
  return fs.existsSync(copias) && fs.readdirSync(copias).some((x) => /^mascota-.*\.db$/.test(x));
}

function abrirDatos(carpeta, config, ahora, alGuardar) {
  const uso = config.uso || 'demo';
  const archivo = archivoDeBase(carpeta, uso);
  if (uso === 'demo' && config.usoElegido === false && fs.existsSync(archivoDeBase(carpeta, 'produccion'))) {
    throw Object.assign(new Error('En la carpeta datos hay datos reales, pero falta USO=produccion en .env.'), { explicado: true });
  }
  // Si falta la base o está vacía pero hay copias, se perdió algo: seguir de cero lo escondería.
  const falta = !fs.existsSync(archivo) || !fs.statSync(archivo).size;
  if (uso === 'produccion' && falta && (fs.existsSync(archivo) || hayCopias(carpeta))) {
    throw Object.assign(new Error('No está el archivo con los datos de la veterinaria, o está vacío. No se empezó de cero para no esconder una pérdida. '
      + 'Volvé a la última copia: node servidor/copias.js listar, y después restaurar.'), { explicado: true });
  }
  let roto = false;
  let base;
  let datos = null;
  try {
    base = abrirBase(archivo, { alGuardar });
    datos = base.leer();
  } catch (error) {
    if (base) base.cerrar();
    if (!(error instanceof DatosIlegibles) || uso !== 'demo') throw error;
    fs.renameSync(archivo, path.join(carpeta, `demo-roto-${ahora.getTime()}.db`));
    roto = true;
    base = abrirBase(archivo, { alGuardar });
  }
  if (datos || uso !== 'demo') return { base, datos, roto };

  // La primera versión de la demo guardaba todo en estado.json. Se pasa una sola vez y queda al lado, con otro nombre.
  const viejo = path.join(carpeta, 'estado.json');
  if (!roto && fs.existsSync(viejo)) {
    datos = Envios.importarDemo(fs.readFileSync(viejo, 'utf8'));
    if (datos) base.guardar(null, datos);
    else roto = true;
    fs.renameSync(viejo, path.join(carpeta, `estado-${datos ? 'importado' : 'roto'}-${ahora.getTime()}.json`));
  }
  return { base, datos, roto };
}

// ---------- Programa ----------

/*
 * Todo lo que depende de afuera se puede reemplazar en las pruebas: reloj, fetch, URL de Meta,
 * puertos (0 = cualquiera libre) y carpeta de datos. Con `cadaMs: 0` solo revisa cuando se le pide.
 */
function crearPrograma({
  config, raiz, carpetaDatos, base: urlDeMeta, fetch, reloj = () => new Date(), escribir = console.log,
  puertos = { app: PUERTO_APP, webhook: PUERTO_WEBHOOK }, cadaMs = REVISION_MS, limiteMs, alGuardar,
}) {
  const produccion = config.uso === 'produccion';
  const meta = Meta.crearCliente({ token: config.token, telefonoId: config.telefonoId, base: urlDeMeta, fetch, limiteMs });
  const esReal = config.modo === 'meta';
  const respuestas = esReal && Boolean(config.secreto && config.palabra);

  const arranque = randomBytes(6).toString('hex');
  // Con el prefijo __Host-, el navegador solo la acepta por https y de este dominio.
  const COOKIE = config.direccion ? '__Host-sesion' : 'sesion';

  let base = null;
  let guardado = null;           // lo último que quedó en el disco
  let acceso = null;             // null en la demo: no pide usuario
  let datos = null;
  let version = 0;               // cambia con cualquier dato, aunque no cambie `rev`
  let ultima = null;             // la última respuesta de /api/estado, para no armarla de nuevo
  let copia = null;              // { problema, afuera, dia, cuando }. null en la demo: no hace copias
  let diaArchivado = '';
  let envioEnCurso = null;
  let cerrando = false;
  let reloj1 = null;
  let puertoApp = 0;
  let avisoInicial = null;       // por ejemplo, que el archivo de datos estaba roto
  let falloDisco = false;
  const bloqueos = new Map();    // tipo → motivo; se levantan al reiniciar, después de arreglar .env o la plantilla
  const avisosSueltos = [];      // avisos de Meta que llegaron antes que la respuesta al envío

  const reglas = () => ({
    modo: config.modo, desde: config.desde, hasta: config.hasta, tope: config.tope, exigePermiso: produccion,
    bloqueados: config.problema || cerrando ? ['turno', 'preventivo'] : [...bloqueos.keys()],
  });

  // Primero al disco y después a la memoria: lo que se muestra siempre está guardado.
  // Si la última vez falló, se vuelve a guardar aunque no haya cambios.
  function aplicar(nuevos, opciones) {
    if (nuevos === datos && !falloDisco) return;
    try {
      base.guardar(guardado, nuevos, opciones);
    } catch (error) {
      if (!falloDisco) escribir('No se pudo guardar en la carpeta datos. Revisá el espacio en disco y los permisos.');
      falloDisco = true;
      throw error;
    }
    falloDisco = false;
    guardado = nuevos;
    datos = nuevos;
    version += 1;
  }

  function ponerAlDia() {
    const ahora = reloj();
    aplicar(Envios.sincronizar(datos, reglas(), ahora));
    if (!produccion || diaArchivado === datos.dia) return;
    const r = Envios.archivar(datos, ahora);
    if (r) aplicar(r.datos, { archivar: r.ids });
    base.limpiarRegistro(ahora);
    diaArchivado = datos.dia;
  }

  // Una por día; si falla, se vuelve a probar cada diez minutos.
  function copiarSiHaceFalta() {
    if (!produccion) return;
    const ahora = reloj();
    const dia = Core.hoy(ahora);
    if (copia && copia.dia === dia && (!copia.problema || ahora - copia.cuando < REINTENTO_COPIA_MS)) return;
    const r = copiaDelDia(base, carpetaDatos, { copiaCarpeta: config.copiaCarpeta || '', copiaClave: config.copiaClave || '' }, ahora);
    if (r.problema && (!copia || copia.problema !== r.problema)) escribir(r.problema);
    copia = { ...r, dia, cuando: ahora };
    version += 1;
  }

  function problemaActual() {
    if (config.problema) return config.problema;
    if (falloDisco) return 'No se pudo guardar en el disco. No se manda nada hasta que se resuelva.';
    if (bloqueos.size) return `${[...new Set(bloqueos.values())].join(' ')} Después cerrá y volvé a abrir el programa.`;
    return Envios.problemaDeDatos(datos, reglas(), reloj());
  }

  // El aviso de que se perdieron datos va primero: ningún otro lo puede tapar.
  const problema = () => [avisoInicial, problemaActual()].filter(Boolean).join(' ') || null;

  const ver = (usuario) => ({
    rev: datos.rev,
    estado: datos.estado,
    envio: {
      modo: config.modo, problema: problema(), respuestas, envios: Envios.verEnvios(datos, reglas(), reloj()),
      mensajes: datos.mensajes, novedades: Envios.verNovedades(datos),
    },
    programa: { uso: produccion ? 'produccion' : 'demo', usuario, copia: copia && { problema: copia.problema, afuera: copia.afuera } },
  });

  // La pantalla pregunta seguido. Si nada cambió desde la última vez, la respuesta es un 304 sin contenido.
  async function mandarEstado(req, res, usuario) {
    const partes = [arranque, version, Math.floor(reloj().getTime() / 60000), problema(), usuario];
    const etiqueta = `"${createHash('sha256').update(JSON.stringify(partes)).digest('hex').slice(0, 24)}"`;
    const cabeceras = { ETag: etiqueta, 'Cache-Control': 'no-cache, private', Vary: 'Accept-Encoding, Cookie' };
    if (req.headers['if-none-match'] === etiqueta) {
      res.writeHead(304, cabeceras);
      return res.end();
    }
    if (!ultima || ultima.etiqueta !== etiqueta) ultima = { etiqueta, texto: Buffer.from(JSON.stringify(ver(usuario))), comprimido: null };
    return mandarBytes(req, res, ultima, TIPO_JSON, cabeceras);
  }

  async function mandarBytes(req, res, cosa, tipo, cabeceras) {
    const acepta = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (!acepta || cosa.texto.length < COMPRIMIR_DESDE || tipo === TIPOS['.woff2']) return enviarBytes(req, res, cosa.texto, tipo, cabeceras);
    cosa.comprimido = cosa.comprimido || comprimir(cosa.texto);
    return enviarBytes(req, res, await cosa.comprimido, tipo, { ...cabeceras, 'Content-Encoding': 'gzip' });
  }

  // ---------- Envío ----------

  function anotar(tipo, resultado) {
    const hora = `${String(reloj().getHours()).padStart(2, '0')}:${String(reloj().getMinutes()).padStart(2, '0')}`;
    const que = tipo === 'turno' ? 'Recordatorio de turno' : 'Recordatorio de vacuna o antiparasitario';
    const como = resultado.ok ? (esReal ? 'enviado a Meta.' : 'simulado, no salió ningún mensaje.')
      : resultado.clase === 'dudoso' ? 'no sabemos si salió. Revisalo en la app.' : `no salió. ${resultado.motivo}`;
    escribir(`${hora}  ${que}: ${como}`);
  }

  function frenarSiHaceFalta(tipo, { codigo, motivo }) {
    if (Meta.DE_CUENTA.includes(codigo)) for (const t of ['turno', 'preventivo']) bloqueos.set(t, motivo);
    if (Meta.DE_PLANTILLA.includes(codigo)) bloqueos.set(tipo, motivo);
  }

  // Aplica un aviso de Meta y frena la cola si lo que falló es la cuenta o la plantilla.
  function anotarAviso(previos, aviso) {
    const r = Envios.aplicarAviso(previos, aviso, reloj());
    if (r.fallo) frenarSiHaceFalta(r.fallo, aviso);
    return r;
  }

  async function enviarUno(envio) {
    const { estado } = datos;
    aplicar(Envios.empezar(datos, envio.n, reloj()));
    let resultado = { ok: true };
    if (esReal) {
      const { numero } = Core.telefonoDestino(estado, envio.mascotaId);
      resultado = await meta.enviar({ para: numero, ...mensajeDe(estado, envio.tipo, envio.id) });
    }
    if (!resultado.ok) frenarSiHaceFalta(envio.tipo, resultado);
    anotar(envio.tipo, resultado);
    let nuevos = Envios.terminar(datos, envio.n, resultado, reloj());
    if (resultado.id) {
      const suyos = avisosSueltos.filter((a) => a.id === resultado.id);
      for (const aviso of suyos) nuevos = anotarAviso(nuevos, aviso).datos;
    }
    try {
      aplicar(nuevos);
    } catch (_) {
      // Ya salió: se recuerda aunque el disco falle, y cada pasada vuelve a probar de guardarlo.
      // Si no se llega, en disco quedó "enviando", que al abrir pasa a dudoso.
      datos = nuevos;
      version += 1;
    }
  }

  // Una pasada: pone la cola al día y manda, a lo sumo, un mensaje. Nunca hay dos envíos a la vez.
  async function revisar() {
    if (cerrando) return envioEnCurso;
    try {
      ponerAlDia();
      copiarSiHaceFalta();
      if (envioEnCurso) return envioEnCurso;
      const envio = Envios.siguiente(datos, reloj());
      if (envio) envioEnCurso = enviarUno(envio).finally(() => { envioEnCurso = null; });
      return await envioEnCurso;
    } catch (_) {
      return undefined; // ya se avisó; se reintenta en la próxima pasada
    }
  }

  // ---------- App y API ----------

  // Solo se atiende a la propia app: otra página abierta en el mismo navegador no puede leer ni cambiar nada.
  function esDeCasa(req) {
    const propios = [`http://${LOCAL}:${puertoApp}`, `http://localhost:${puertoApp}`, ...(config.direccion ? [config.direccion] : [])];
    const host = String(req.headers.host).toLowerCase();
    if (!propios.some((p) => p.split('//')[1] === host)) return false;
    const { origin } = req.headers;
    return origin === undefined || propios.includes(origin);
  }

  // Detrás del servidor web todos llegan de esta computadora: quién es lo dice el último dato que agrega él.
  function origenDe(req) {
    const cadena = config.direccion ? String(req.headers['x-forwarded-for'] || '').split(',') : [];
    return (cadena.at(-1) || '').trim() || req.socket.remoteAddress || '';
  }

  // El objeto JSON del pedido, o null si ya se respondió que no sirve.
  async function leerPedido(req, res, limite) {
    const esJson = /^application\/json\b/i.test(req.headers['content-type'] || '');
    const bytes = esJson ? await leerCuerpo(req, limite) : Buffer.alloc(0);
    const pedido = bytes && leerJson(bytes);
    if (pedido && typeof pedido === 'object') return pedido;
    if (bytes) responder(res, 400, { error: 'Falta el contenido.' });
    else rechazarGrande(res);
    return null;
  }

  async function marcarVisto(req, res) {
    const pedido = await leerPedido(req, res);
    if (!pedido) return undefined;
    if (typeof pedido.id !== 'string' || !pedido.id) return responder(res, 400, { error: 'Falta qué mensaje es.' });
    aplicar(Envios.sacarVisto(datos, pedido.id));
    return responder(res, 200, { rev: datos.rev });
  }

  async function guardarCambios(req, res, usuario) {
    const pedido = await leerPedido(req, res);
    if (!pedido) return undefined;
    if (!Number.isSafeInteger(pedido.rev)) return responder(res, 400, { error: 'Falta la revisión.' });
    if (pedido.rev !== datos.rev) return responder(res, 409, ver(usuario));
    const r = Core.aplicarCambios(datos.estado, pedido.cambios);
    if (!r.ok) return responder(res, 400, { error: r.error });
    const { poner = {}, sacar = {} } = pedido.cambios;
    if (produccion && (poner.mascotas || []).some((m) => m.ejemplo)) return responder(res, 400, { error: 'Los ejemplos son solo para la demo.' });
    const ahora = reloj();
    // Quién tocó qué, por número de ficha: el registro no guarda nombres ni teléfonos.
    const ids = (listas) => Object.entries(listas).flatMap(([lista, filas]) => (lista === 'permisos' ? ['permiso'] : filas.map((x) => x.id || x)));
    const que = [...ids(poner), ...ids(sacar).map((id) => `-${id}`), ...(pedido.cambios.ajustes ? ['ajustes'] : [])].join(' ').slice(0, 500);
    aplicar(Envios.sincronizar(Envios.reemplazarEstado(datos, r.estado, pedido.olvidar === true), reglas(), ahora),
      produccion ? { anotacion: { cuando: ahora.getTime(), usuario, que } } : undefined);
    avisoInicial = null;
    return responder(res, 200, { rev: datos.rev });
  }

  // ---------- Entrar y salir ----------

  const cookie = (valor, segundos) => ({
    'Set-Cookie': `${COOKIE}=${valor}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${segundos}${config.direccion ? '; Secure' : ''}`,
  });

  async function entrar(req, res) {
    const pedido = await leerPedido(req, res, LIMITE_ENTRAR);
    if (!pedido) return undefined;
    const r = await acceso.entrar(pedido.usuario, pedido.clave, origenDe(req));
    if (!r.ok) return responder(res, r.codigo, { error: r.error });
    return responder(res, 200, {}, TIPO_JSON, cookie(r.sesion, MAXIMO_MS / 1000));
  }

  async function cambiarClave(req, res, usuario) {
    const pedido = await leerPedido(req, res, LIMITE_ENTRAR);
    if (!pedido) return undefined;
    const r = await acceso.cambiarClave(usuario, pedido.actual, pedido.nueva, origenDe(req), leerCookie(req, COOKIE));
    return r.ok ? responder(res, 200, {}) : responder(res, r.codigo, { error: r.error });
  }

  function salir(req, res) {
    acceso.salir(leerCookie(req, COOKIE));
    return responder(res, 200, {}, TIPO_JSON, cookie('', 0));
  }

  function mandarHistorial(url, res) {
    const id = url.searchParams.get('mascota') || '';
    return responder(res, 200, Core.buscar(datos.estado.mascotas, id) ? base.historial(id) : { turnos: [], preventivos: [] });
  }

  // Ruta → [método, función]. Las de `acceso` existen solo en producción.
  const API = {
    '/api/estado': ['GET', async (req, res, usuario) => {
      try {
        ponerAlDia();
      } catch (_) { /* no se pudo guardar: `problema` lo dice */ }
      return mandarEstado(req, res, usuario);
    }],
    '/api/cambios': ['POST', guardarCambios],
    '/api/visto': ['POST', marcarVisto],
    '/api/historial': ['GET', async (req, res, usuario, url) => mandarHistorial(url, res)],
    ...(produccion && { '/api/salir': ['POST', async (req, res) => salir(req, res)], '/api/clave': ['POST', cambiarClave] }),
  };

  // La página se marca para que la app sepa que hay un programa atrás, sin importar en qué dirección esté.
  const conMarca = (html) => Buffer.from(html.toString('utf8').replace('<html ', `<html data-programa="${produccion ? 'produccion' : 'demo'}" `));

  async function mandarArchivo(req, res, ruta) {
    let texto;
    try {
      texto = await fs.promises.readFile(path.join(raiz, ruta));
    } catch (_) {
      return responder(res, 404, { error: 'No existe.' });
    }
    if (ruta === '/index.html') texto = conMarca(texto);
    const etiqueta = `"${createHash('sha256').update(texto).digest('hex').slice(0, 24)}"`;
    const cabeceras = { ETag: etiqueta, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding', ...(config.direccion && { 'Strict-Transport-Security': 'max-age=15552000' }) };
    if (req.headers['if-none-match'] === etiqueta) {
      res.writeHead(304, cabeceras);
      return res.end();
    }
    return mandarBytes(req, res, { texto, comprimido: null }, TIPOS[path.extname(ruta)], cabeceras);
  }

  const irA = (res, ruta) => responder(res, 302, '', 'text/plain; charset=utf-8', { Location: ruta });

  async function atenderApp(req, res) {
    if (!esDeCasa(req)) return responder(res, 403, { error: 'Pedido no permitido.' });
    let ruta;
    let url;
    try {
      url = new URL(req.url, `http://${LOCAL}`);
      ruta = decodeURIComponent(url.pathname);
    } catch (_) {
      return responder(res, 400, { error: 'Dirección inválida.' });
    }
    // Para un vigilante externo: dice si anda, y nada más.
    if (ruta === '/salud') return responder(res, falloDisco ? 503 : 200, { ok: !falloDisco });

    if (produccion && ruta === '/api/entrar') {
      return req.method === 'POST' ? entrar(req, res) : responder(res, 405, { error: 'Método no permitido.' });
    }
    const usuario = produccion ? acceso.quienEs(leerCookie(req, COOKIE)) : null;
    const hayPaso = !produccion || usuario !== null;
    if (ruta.startsWith('/api/')) {
      if (!hayPaso) return responder(res, 401, { error: 'Hay que entrar de nuevo.' });
      if (!Object.hasOwn(API, ruta)) return responder(res, 404, { error: 'No existe.' });
      const [metodo, atender] = API[ruta];
      return req.method === metodo ? atender(req, res, usuario, url) : responder(res, 405, { error: 'Método no permitido.' });
    }

    if (ruta === '/') ruta = '/index.html';
    if (!PUBLICO.test(ruta)) return responder(res, 404, { error: 'No existe.' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return responder(res, 405, { error: 'Método no permitido.' });
    if (ruta === '/index.html' && !hayPaso) return irA(res, '/entrar.html');
    if (ruta === '/entrar.html' && hayPaso) return irA(res, '/');
    return mandarArchivo(req, res, ruta);
  }

  // ---------- Webhook ----------

  function verificarWebhook(url, res) {
    const p = url.searchParams;
    const desafio = p.get('hub.challenge') || '';
    const vale = config.palabra && p.get('hub.mode') === 'subscribe'
      && Meta.igualSeguro(p.get('hub.verify_token') || '', config.palabra) && /^[\w-]{1,200}$/.test(desafio);
    return vale ? responder(res, 200, desafio, 'text/plain; charset=utf-8') : responder(res, 403, 'No permitido.', 'text/plain; charset=utf-8');
  }

  async function recibirAvisos(req, res) {
    // Esta puerta está abierta a internet: lo que no viene firmado ni se lee.
    if (!config.secreto || !/^sha256=[\da-f]{64}$/i.test(req.headers['x-hub-signature-256'] || '')) {
      res.setHeader('Connection', 'close');
      return responder(res, 403, 'No permitido.', 'text/plain; charset=utf-8');
    }
    const bytes = await leerCuerpo(req, LIMITE_CUERPO, CUPO_WEBHOOK);
    if (!bytes) return rechazarGrande(res);
    if (!Meta.firmaValida(bytes, req.headers['x-hub-signature-256'], config.secreto)) {
      return responder(res, 403, 'No permitido.', 'text/plain; charset=utf-8');
    }
    const cuerpo = leerJson(bytes);
    if (cuerpo === undefined) return responder(res, 400, 'Inválido.', 'text/plain; charset=utf-8');

    const { mensajes, avisos } = Meta.leerWebhook(cuerpo, config.telefonoId);
    let nuevos = datos;
    let sueltos = 0;
    for (const aviso of avisos) {
      const r = anotarAviso(nuevos, aviso);
      nuevos = r.datos;
      if (!r.conocido) avisosSueltos.push(aviso);
    }
    avisosSueltos.splice(0, Math.max(0, avisosSueltos.length - MAX_AVISOS_SUELTOS));
    for (const mensaje of mensajes) {
      const r = Envios.aplicarMensaje(nuevos, mensaje, reloj());
      nuevos = r.datos;
      if (!r.vinculado) sueltos += 1;
    }
    aplicar(nuevos); // si no se puede guardar, responde 500 y Meta lo vuelve a mandar
    if (mensajes.length > sueltos) escribir('Llegó una respuesta. Miralo en la app.');
    if (sueltos) escribir('Llegó un mensaje que no se pudo vincular con un recordatorio.');
    return responder(res, 200, 'ok', 'text/plain; charset=utf-8');
  }

  async function atenderWebhook(req, res) {
    let url;
    try {
      url = new URL(req.url, `http://${LOCAL}`);
    } catch (_) {
      return responder(res, 400, 'Inválido.', 'text/plain; charset=utf-8');
    }
    if (url.pathname !== '/webhook') return responder(res, 404, 'No existe.', 'text/plain; charset=utf-8');
    if (req.method === 'GET') return verificarWebhook(url, res);
    if (req.method === 'POST') return recibirAvisos(req, res);
    return responder(res, 405, 'No permitido.', 'text/plain; charset=utf-8');
  }

  // ---------- Abrir y cerrar ----------

  // Del error se anota dónde pasó, no el mensaje: podría llevar datos de un cliente.
  function anotarFalla(error) {
    if (falloDisco || error.code === 'ECONNRESET') return;
    escribir(`Falla interna: ${dondeFallo(error)}`);
  }
  const app = crearServidor(atenderApp, anotarFalla);
  const webhook = crearServidor(atenderWebhook, anotarFalla);

  // El puerto hace de llave: si está tomado, hay otro programa abierto y no se tocan los datos.
  async function iniciar() {
    puertoApp = await escuchar(app, puertos.app);
    try {
      const ahora = reloj();
      const abiertos = abrirDatos(carpetaDatos, config, ahora, alGuardar);
      const { datos: leidos, roto } = abiertos;
      base = abiertos.base;
      guardado = leidos;
      if (produccion) acceso = crearAcceso(base, reloj);
      if (roto) {
        avisoInicial = 'El archivo de datos estaba dañado. Guardamos una copia en la carpeta datos y empezamos de nuevo.';
        escribir(avisoInicial);
      }
      const deConfiguracion = (codigo) => Meta.DE_CUENTA.includes(codigo) || Meta.DE_PLANTILLA.includes(codigo);
      aplicar(leidos ? Envios.alArrancar(leidos, deConfiguracion, ahora) : Envios.crearDatos(ahora, randomBytes(16).toString('hex'), produccion ? 'produccion' : 'demo'));
      ponerAlDia();
      copiarSiHaceFalta();
      if (acceso && !acceso.hayUsuarios()) escribir('Todavía no hay usuarios. Creá uno con: node servidor/usuarios.js crear <usuario>');
      const puertoWebhook = await escuchar(webhook, puertos.webhook);
      if (cadaMs) reloj1 = setInterval(revisar, cadaMs);
      return { app: puertoApp, webhook: puertoWebhook };
    } catch (error) {
      if (base) base.cerrar();
      await cerrar(app);
      throw error;
    }
  }

  // Espera el envío en curso, para no dejarlo en duda.
  async function detener() {
    cerrando = true;
    clearInterval(reloj1);
    if (envioEnCurso) {
      escribir('Terminando el envío en curso...');
      await envioEnCurso.catch(() => {});
    }
    if (falloDisco) {
      try {
        aplicar(datos);
      } catch (_) { /* último intento */ }
    }
    await Promise.all([cerrar(app), cerrar(webhook)]);
    base.cerrar();
  }

  return { iniciar, detener, revisar };
}

// ---------- Consola ----------

function dondeFallo(error) {
  const lugar = String(error && error.stack).split('\n').find((x) => x.trim().startsWith('at ')) || '';
  return `${(error && (error.code || error.name)) || 'Error'} ${lugar.trim().replace(/\(.*[\\/]/, '(')}`.trim();
}

// Lo que se ve en la ventana queda también en datos/programa.log. Al llegar a 1 MB pasa a .anterior.
function crearRegistro(carpeta) {
  const archivo = path.join(carpeta, 'programa.log');
  return (texto) => {
    console.log(texto);
    try {
      fs.mkdirSync(carpeta, { recursive: true });
      if (fs.existsSync(archivo) && fs.statSync(archivo).size > LIMITE_REGISTRO) fs.renameSync(archivo, `${archivo}.anterior`);
      fs.appendFileSync(archivo, `${new Date().toISOString()}  ${texto}\n`);
    } catch (_) { /* sin registro se puede seguir */ }
  };
}

function abrirNavegador(puerto) {
  spawn('cmd', ['/c', 'start', '""', `http://${LOCAL}:${puerto}`], { stdio: 'ignore', windowsVerbatimArguments: true }).on('error', () => {});
}

async function principal() {
  const raiz = path.join(__dirname, '..');
  const carpeta = Meta.carpetaDeInstalacion();
  const abrir = process.argv.includes('--abrir') && process.platform === 'win32';
  const config = Meta.leerConfig(Meta.leerArchivoEnv(carpeta));
  if (config.grave) {
    console.log(config.grave);
    process.exitCode = 1;
    return;
  }
  Meta.fijarZona(config);
  const carpetaDatos = path.join(carpeta, 'datos');
  const escribir = crearRegistro(carpetaDatos);
  const programa = crearPrograma({
    config, raiz, carpetaDatos, escribir, puertos: { app: config.puertoApp, webhook: config.puertoWebhook },
  });

  try {
    await programa.iniciar();
  } catch (error) {
    if (error.code === 'EADDRINUSE' && error.port === config.puertoApp) {
      console.log('El programa ya está abierto en otra ventana.');
      if (abrir) abrirNavegador(config.puertoApp);
    } else if (error.code === 'EADDRINUSE') {
      console.log(`Otro programa está usando el puerto ${error.port}. Cerralo y probá de nuevo.`);
    } else if (error instanceof DatosIlegibles) {
      escribir(`No se abrió el programa para no perder nada. ${error.message} Mirá las copias con: node servidor/copias.js listar`);
    } else if (error.explicado) {
      escribir(error.message);
    } else {
      escribir(`No se pudo abrir el programa (${error.code || error.name}). Revisá la carpeta datos.`);
    }
    process.exitCode = 1;
    return;
  }

  // Ante algo inesperado conviene cerrar: lo guardado está sano y el servicio lo vuelve a abrir.
  for (const falla of ['uncaughtException', 'unhandledRejection']) {
    process.on(falla, (error) => { escribir(`El programa se cerró por una falla: ${dondeFallo(error)}`); process.exit(1); });
  }

  escribir(`Mascota al día está funcionando en ${config.direccion || `http://${LOCAL}:${config.puertoApp}`}`);
  if (config.uso === 'demo') console.log('Es la demo: tiene datos de ejemplo y no pide contraseña. No cargues clientes reales.');
  console.log(config.modo === 'meta' ? 'Envío automático activado: salen mensajes reales.' : 'Simulación: no sale ningún mensaje.');
  if (config.problema) console.log(`Atención: ${config.problema}`);
  if (!fs.existsSync(path.join(carpeta, '.env')) && fs.existsSync(path.join(carpeta, '.env.txt'))) {
    console.log('Atención: el archivo se llama ".env.txt". Cambiale el nombre a ".env".');
  }
  console.log('Dejá esta ventana abierta. Para cerrar: Ctrl+C.');
  if (abrir) abrirNavegador(config.puertoApp);

  let cerrando = false;
  for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    process.on(senal, async () => {
      if (cerrando) process.exit(1); // segunda vez: sin esperar
      cerrando = true;
      await programa.detener();
      escribir('Cerrado.');
      process.exit(0);
    });
  }
}

module.exports = { crearPrograma, archivoDeBase, puertoLibre };

if (require.main === module) principal();
