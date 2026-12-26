/*
 * Mascota al día: programa de envío automático.
 * Sirve la app y su API en 127.0.0.1:8787 y recibe los avisos de Meta en 127.0.0.1:8788.
 * La forma de la API está arriba de todo en envios.js y en docs/PLAN.md.
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const Core = require('../js/core.js');
const Envios = require('./envios.js');
const Meta = require('./meta.js');
const { mensajeDe } = require('./plantillas.js');

const LOCAL = '127.0.0.1';
const PUERTO_APP = 8787;
const PUERTO_WEBHOOK = 8788;
const REVISION_MS = 1000;
const LIMITE_CUERPO = 3 * 1024 * 1024;
const LIMITE_DESCARTE = 10 * LIMITE_CUERPO;
const MAX_AVISOS_SUELTOS = 200;

const TIPOS = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
// Lo único que se sirve. Todo lo demás (.env, datos/, servidor/, .git) no existe para el navegador.
const PUBLICO = /^\/(index\.html|css\/[\w-]+\.css|js\/[\w-]+\.js)$/;

// ---------- Pedidos ----------

function responder(res, codigo, cuerpo, tipo = 'application/json; charset=utf-8') {
  res.writeHead(codigo, {
    'Content-Type': tipo,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
  });
  res.end(tipo.startsWith('application/json') ? JSON.stringify(cuerpo) : cuerpo);
}

/*
 * Bytes del pedido, o null si se pasa del límite. Lo que sobra se lee y se tira: si se cortara antes,
 * quien lo manda vería una conexión caída en lugar del 413. Mucho más grande, sí se corta.
 */
async function leerCuerpo(req) {
  const partes = [];
  let total = 0;
  for await (const parte of req) {
    total += parte.length;
    if (total > LIMITE_DESCARTE) return null;
    if (total <= LIMITE_CUERPO) partes.push(parte);
    else partes.length = 0;
  }
  return total > LIMITE_CUERPO ? null : Buffer.concat(partes);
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

function crearServidor(atender) {
  const servidor = http.createServer((req, res) => {
    atender(req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else responder(res, 500, { error: 'Algo falló en el programa.' });
    });
  });
  servidor.headersTimeout = 10 * 1000;
  servidor.requestTimeout = 30 * 1000;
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

function cerrar(servidor) {
  return new Promise((listo) => {
    if (!servidor.listening) return listo();
    servidor.close(() => listo());
    servidor.closeAllConnections();
  });
}

// ---------- Archivo de datos ----------

function abrirArchivo(carpeta) {
  const archivo = path.join(carpeta, 'estado.json');
  const temporal = path.join(carpeta, 'estado.tmp');

  // Escribe aparte y recién después reemplaza: un corte de luz nunca deja el archivo por la mitad.
  function guardar(datos) {
    fs.mkdirSync(carpeta, { recursive: true });
    const f = fs.openSync(temporal, 'w');
    try {
      fs.writeFileSync(f, JSON.stringify(datos));
      fs.fsyncSync(f);
    } finally {
      fs.closeSync(f);
    }
    for (let intento = 1; ; intento++) {
      try {
        fs.renameSync(temporal, archivo);
        return;
      } catch (error) {
        // En Windows, un antivirus puede tener el archivo tomado un instante.
        if (intento === 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * intento);
      }
    }
  }

  // { datos, roto }. `datos` es null si no había nada que sirviera. Si no se puede leer, falla: no se pisa.
  function leer(ahora) {
    let texto;
    try {
      texto = fs.readFileSync(archivo, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return { datos: null, roto: false };
      throw error;
    }
    const datos = Envios.cargarDatos(texto);
    if (datos) return { datos, roto: false };
    fs.copyFileSync(archivo, path.join(carpeta, `estado-roto-${ahora.getTime()}.json`), fs.constants.COPYFILE_EXCL);
    return { datos: null, roto: true };
  }

  return { guardar, leer };
}

// ---------- Programa ----------

/*
 * Todo lo que depende de afuera se puede reemplazar en las pruebas: reloj, fetch, URL de Meta,
 * puertos (0 = cualquiera libre) y carpeta de datos. Con `cadaMs: 0` solo revisa cuando se le pide.
 */
function crearPrograma({
  config, raiz, carpetaDatos, base, fetch, reloj = () => new Date(), escribir = console.log,
  puertos = { app: PUERTO_APP, webhook: PUERTO_WEBHOOK }, cadaMs = REVISION_MS, limiteMs,
}) {
  const archivo = abrirArchivo(carpetaDatos);
  const meta = Meta.crearCliente({ token: config.token, telefonoId: config.telefonoId, base, fetch, limiteMs });
  const esReal = config.modo === 'meta';
  const respuestas = esReal && Boolean(config.secreto && config.palabra);

  let datos = null;
  let envioEnCurso = null;
  let cerrando = false;
  let reloj1 = null;
  let puertoApp = 0;
  let avisoInicial = null;       // por ejemplo, que el archivo de datos estaba roto
  let falloDisco = false;
  const bloqueos = new Map();    // tipo → motivo; se levantan al reiniciar, después de arreglar .env o la plantilla
  const avisosSueltos = [];      // avisos de Meta que llegaron antes que la respuesta al envío

  const reglas = () => ({
    modo: config.modo, desde: config.desde, hasta: config.hasta,
    bloqueados: config.problema || cerrando ? ['turno', 'preventivo'] : [...bloqueos.keys()],
  });

  // Primero al disco y después a la memoria: lo que se muestra siempre está guardado.
  // Si la última vez falló, se vuelve a guardar aunque no haya cambios.
  function aplicar(nuevos) {
    if (nuevos === datos && !falloDisco) return;
    try {
      archivo.guardar(nuevos);
    } catch (error) {
      if (!falloDisco) escribir('No se pudo guardar en la carpeta datos. Revisá el espacio en disco y los permisos.');
      falloDisco = true;
      throw error;
    }
    falloDisco = false;
    datos = nuevos;
  }

  const ponerAlDia = () => aplicar(Envios.sincronizar(datos, reglas(), reloj()));

  function problemaActual() {
    if (config.problema) return config.problema;
    if (falloDisco) return 'No se pudo guardar en el disco. No se manda nada hasta que se resuelva.';
    if (bloqueos.size) return `${[...new Set(bloqueos.values())].join(' ')} Después cerrá y volvé a abrir el programa.`;
    return Envios.problemaDeDatos(datos, reglas(), reloj());
  }

  // El aviso de que se perdieron datos va primero: ningún otro lo puede tapar.
  const problema = () => [avisoInicial, problemaActual()].filter(Boolean).join(' ') || null;

  const ver = () => ({
    rev: datos.rev,
    estado: datos.estado,
    envio: { modo: config.modo, problema: problema(), respuestas, envios: Envios.verEnvios(datos, reglas(), reloj()), mensajes: datos.mensajes },
  });

  // ---------- Envío ----------

  function anotar(tipo, resultado) {
    const hora = `${String(reloj().getHours()).padStart(2, '0')}:${String(reloj().getMinutes()).padStart(2, '0')}`;
    const que = tipo === 'turno' ? 'Recordatorio de turno' : 'Recordatorio de antiparasitario';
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
    }
  }

  // Una pasada: pone la cola al día y manda, a lo sumo, un mensaje. Nunca hay dos envíos a la vez.
  async function revisar() {
    if (cerrando) return envioEnCurso;
    try {
      ponerAlDia();
      if (envioEnCurso) return envioEnCurso;
      const envio = Envios.siguiente(datos, reloj());
      if (envio) envioEnCurso = enviarUno(envio).finally(() => { envioEnCurso = null; });
      return await envioEnCurso;
    } catch (_) {
      return undefined; // ya se avisó; se reintenta en la próxima pasada
    }
  }

  // ---------- App y API ----------

  function esDeCasa(req) {
    const propios = [`${LOCAL}:${puertoApp}`, `localhost:${puertoApp}`];
    if (!propios.includes(String(req.headers.host).toLowerCase())) return false;
    const { origin } = req.headers;
    return origin === undefined || propios.some((p) => origin === `http://${p}`);
  }

  // El objeto JSON del pedido, o null si ya se respondió que no sirve.
  async function leerPedido(req, res) {
    const esJson = /^application\/json\b/i.test(req.headers['content-type'] || '');
    const bytes = esJson ? await leerCuerpo(req) : Buffer.alloc(0);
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
    aplicar(Envios.sacarMensaje(datos, pedido.id));
    return responder(res, 200, { rev: datos.rev });
  }

  async function guardarEstado(req, res) {
    const pedido = await leerPedido(req, res);
    if (!pedido) return undefined;
    if (!Number.isSafeInteger(pedido.rev)) return responder(res, 400, { error: 'Falta la revisión.' });
    const estado = Core.cargar(JSON.stringify(pedido.estado));
    if (!estado) return responder(res, 400, { error: 'Los datos no son válidos.' });
    if (pedido.rev !== datos.rev) return responder(res, 409, ver());
    aplicar(Envios.sincronizar(Envios.reemplazarEstado(datos, estado), reglas(), reloj()));
    avisoInicial = null;
    return responder(res, 200, { rev: datos.rev });
  }

  async function atenderApp(req, res) {
    if (!esDeCasa(req)) return responder(res, 403, { error: 'Pedido no permitido.' });
    let ruta;
    try {
      ruta = decodeURIComponent(new URL(req.url, `http://${LOCAL}`).pathname);
    } catch (_) {
      return responder(res, 400, { error: 'Dirección inválida.' });
    }
    if (ruta === '/api/estado') {
      if (req.method === 'PUT') return guardarEstado(req, res);
      if (req.method !== 'GET') return responder(res, 405, { error: 'Método no permitido.' });
      try {
        ponerAlDia();
      } catch (_) { /* no se pudo guardar: `problema` lo dice */ }
      return responder(res, 200, ver());
    }
    if (ruta === '/api/mensajes/visto') {
      return req.method === 'POST' ? marcarVisto(req, res) : responder(res, 405, { error: 'Método no permitido.' });
    }
    if (ruta === '/') ruta = '/index.html';
    if (!PUBLICO.test(ruta)) return responder(res, 404, { error: 'No existe.' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return responder(res, 405, { error: 'Método no permitido.' });
    let contenido;
    try {
      contenido = await fs.promises.readFile(path.join(raiz, ruta));
    } catch (_) {
      return responder(res, 404, { error: 'No existe.' });
    }
    return responder(res, 200, contenido, TIPOS[path.extname(ruta)]);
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
    const bytes = await leerCuerpo(req);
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

  const app = crearServidor(atenderApp);
  const webhook = crearServidor(atenderWebhook);

  // El puerto hace de llave: si está tomado, hay otro programa abierto y no se tocan los datos.
  async function iniciar() {
    puertoApp = await escuchar(app, puertos.app);
    try {
      const ahora = reloj();
      const { datos: leidos, roto } = archivo.leer(ahora);
      if (roto) {
        avisoInicial = 'El archivo de datos estaba dañado. Guardamos una copia en la carpeta datos y empezamos de nuevo.';
        escribir(avisoInicial);
      }
      const deConfiguracion = (codigo) => Meta.DE_CUENTA.includes(codigo) || Meta.DE_PLANTILLA.includes(codigo);
      aplicar(leidos ? Envios.alArrancar(leidos, deConfiguracion) : Envios.crearDatos(ahora, randomBytes(16).toString('hex')));
      ponerAlDia();
      const puertoWebhook = await escuchar(webhook, puertos.webhook);
      if (cadaMs) reloj1 = setInterval(revisar, cadaMs);
      return { app: puertoApp, webhook: puertoWebhook };
    } catch (error) {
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
  }

  return { iniciar, detener, revisar };
}

// ---------- Consola ----------

function abrirNavegador() {
  spawn('cmd', ['/c', 'start', '""', `http://${LOCAL}:${PUERTO_APP}`], { stdio: 'ignore', windowsVerbatimArguments: true }).on('error', () => {});
}

async function principal() {
  const raiz = path.join(__dirname, '..');
  const abrir = process.argv.includes('--abrir') && process.platform === 'win32';
  const config = Meta.leerConfig(Meta.leerArchivoEnv(raiz));
  const programa = crearPrograma({ config, raiz, carpetaDatos: path.join(raiz, 'datos') });

  try {
    await programa.iniciar();
  } catch (error) {
    if (error.code === 'EADDRINUSE' && error.port === PUERTO_APP) {
      console.log('El programa ya está abierto en otra ventana.');
      if (abrir) abrirNavegador();
    } else if (error.code === 'EADDRINUSE') {
      console.log(`Otro programa está usando el puerto ${error.port}. Cerralo y probá de nuevo.`);
    } else {
      console.log(`No se pudo abrir el programa (${error.code || error.name}). Revisá la carpeta datos.`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(`Mascota al día está funcionando en http://${LOCAL}:${PUERTO_APP}`);
  console.log(config.modo === 'meta' ? 'Envío automático activado: salen mensajes reales.' : 'Simulación: no sale ningún mensaje.');
  if (config.problema) console.log(`Atención: ${config.problema}`);
  if (!fs.existsSync(path.join(raiz, '.env')) && fs.existsSync(path.join(raiz, '.env.txt'))) {
    console.log('Atención: el archivo se llama ".env.txt". Cambiale el nombre a ".env".');
  }
  console.log('Dejá esta ventana abierta. Para cerrar: Ctrl+C.');
  if (abrir) abrirNavegador();

  let cerrando = false;
  for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    process.on(senal, async () => {
      if (cerrando) process.exit(1); // segunda vez: sin esperar
      cerrando = true;
      await programa.detener();
      console.log('Cerrado.');
      process.exit(0);
    });
  }
}

module.exports = { crearPrograma };

if (require.main === module) principal();
