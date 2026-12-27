'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { createHmac } = require('node:crypto');

const Core = require('../js/core.js');
const Ejemplos = require('../js/ejemplos.js');
const Envios = require('../servidor/envios.js');
const Meta = require('../servidor/meta.js');
const Plantillas = require('../servidor/plantillas.js');
const { crearPrograma } = require('../servidor/servidor.js');
const { abrirBase } = require('../servidor/base.js');

const RAIZ = path.join(__dirname, '..');
// Sábado 26 de diciembre de 2026, 11:10.
const AHORA = new Date(2026, 11, 26, 11, 10);
const MANIANA = '2026-12-27';
const TEL = '11 5555-1234';
const NUMERO = '5491155551234';
const ALTERNATIVO = '54111555551234';
const TOKEN = 'CLAVE-SECRETA-DE-PRUEBA';
const SECRETO = 'secreto-de-la-app';
const PALABRA = 'palabra-inventada';
const SEGUNDO = 1000;

// ---------- Meta falso: un servidor local. Nunca se llama al verdadero. ----------

const falso = { pedidos: [], respuestas: [], url: '' };
let servidorFalso;

const aceptar = (id) => ({ codigo: 200, cuerpo: { messages: [{ id }], contacts: [{ input: 'x', wa_id: 'x' }] } });
const rechazar = (code, codigo = 400) => ({
  codigo, cuerpo: { error: { code, message: `detalle ${NUMERO} ${TOKEN}`, error_data: { details: 'x' } } },
});

before(async () => {
  let n = 0;
  servidorFalso = http.createServer(async (req, res) => {
    let texto = '';
    for await (const parte of req) texto += parte;
    falso.pedidos.push({ metodo: req.method, ruta: req.url, clave: req.headers.authorization, cuerpo: texto ? JSON.parse(texto) : null });
    const proxima = falso.respuestas.shift();
    const r = typeof proxima === 'function' ? await proxima(req, res) : proxima || aceptar(`wamid.auto${n += 1}`);
    if (!r) return;
    res.writeHead(r.codigo, { 'content-type': 'application/json' });
    res.end(typeof r.cuerpo === 'string' ? r.cuerpo : JSON.stringify(r.cuerpo));
  });
  await new Promise((listo) => servidorFalso.listen(0, '127.0.0.1', listo));
  falso.url = `http://127.0.0.1:${servidorFalso.address().port}/v27.0`;
});

after(() => {
  servidorFalso.closeAllConnections();
  servidorFalso.close();
});

// ---------- Armado de cada prueba ----------

const CONFIG = {
  modo: 'meta', token: TOKEN, telefonoId: '111', cuentaId: '222', secreto: SECRETO, palabra: PALABRA, desde: 9, hasta: 20, problema: null,
};

async function abrir(t, { config = {}, ahora = AHORA, carpeta, ...resto } = {}) {
  falso.pedidos.length = 0;
  falso.respuestas.length = 0;
  const datos = carpeta || fs.mkdtempSync(path.join(os.tmpdir(), 'mascota-'));
  const p = { hora: ahora, consola: [], carpeta: datos };
  const programa = crearPrograma({
    config: { ...CONFIG, ...config }, raiz: RAIZ, carpetaDatos: datos, base: falso.url, reloj: () => new Date(p.hora),
    escribir: (x) => p.consola.push(x), puertos: { app: 0, webhook: 0 }, cadaMs: 0, limiteMs: 2000, ...resto,
  });
  const puertos = await programa.iniciar();
  let abierto = true;
  p.cerrar = async () => { if (abierto) { abierto = false; await programa.detener(); } };
  t.after(async () => {
    await p.cerrar();
    fs.rmSync(datos, { recursive: true, force: true });
  });
  p.app = `http://127.0.0.1:${puertos.app}`;
  p.webhook = `http://127.0.0.1:${puertos.webhook}/webhook`;
  p.puerto = puertos.app;
  p.revisar = programa.revisar;
  p.pasar = async (ms) => { p.hora = new Date(p.hora.getTime() + ms); await programa.revisar(); };
  p.leer = async () => (await fetch(`${p.app}/api/estado`)).json();
  p.mandar = async (ruta, cuerpo) => {
    const r = await fetch(`${p.app}${ruta}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
    return { codigo: r.status, ...(await r.json()) };
  };
  p.poner = (rev, cambios) => p.mandar('/api/cambios', { rev, cambios });
  // Como lo haría la pantalla: lee, cambia y guarda.
  p.cambiar = async (cambio) => {
    const { rev, estado } = await p.leer();
    const r = await p.poner(rev, Core.diferencias(estado, cambio(estado)) || {});
    assert.equal(r.codigo, 200, r.error);
    return p.leer();
  };
  p.archivo = () => leerBase(datos);
  p.avisar = (cuerpo, firma) => {
    const texto = typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo);
    const buena = `sha256=${createHmac('sha256', SECRETO).update(texto).digest('hex')}`;
    const headers = { 'content-type': 'application/json', 'x-hub-signature-256': firma === undefined ? buena : firma };
    if (firma === null) delete headers['x-hub-signature-256'];
    return fetch(p.webhook, { method: 'POST', headers, body: texto });
  };
  return p;
}

function leerBase(carpeta) {
  const base = abrirBase(path.join(carpeta, 'demo.db'));
  try {
    return base.leer();
  } finally {
    base.cerrar();
  }
}

const conLocal = (e) => ({ ...e, local: 'Veterinaria Prueba' });
const conTurno = (cambios = {}) => (e) => {
  const r = Core.crearTurno(conLocal(e), {
    dueno: 'Ana Pérez', telefono: TEL, mascota: 'Tango', motivo: 'Control', fecha: MANIANA, hora: '12:00', ...cambios,
  }, AHORA);
  assert.equal(r.ok, true);
  return r.estado;
};
const conVenta = (cambios = {}) => (e) => {
  const r = Core.registrarVenta(conLocal(e), {
    dueno: 'Ana Pérez', telefono: TEL, mascota: 'Tango', tipo: 'pipeta', producto: 'Pipeta 10 a 20 kg', meses: 1, fecha: '2026-11-28', ...cambios,
  }, AHORA);
  assert.equal(r.ok, true);
  return r.estado;
};
const sinTurno = (id) => (e) => ({ ...e, turnos: e.turnos.filter((t) => t.id !== id) });
const turnoDe = ({ estado }, id = 't14') => estado.turnos.find((t) => t.id === id);

const mover = (hora, id = 't14') => (e) => Core.registrarRespuesta(e, id, 'reprograma', { fecha: MANIANA, hora }, AHORA).estado;
const cortar = (req) => { req.socket.destroy(); };
const horasMandadas = () => falso.pedidos.map((x) => x.cuerpo.template.components[0].parameters[4].text);
// Copia de la carpeta de datos, para abrir otro programa con lo que quedó guardado.
function copiarDatos(p) {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'mascota-'));
  fs.cpSync(p.carpeta, carpeta, { recursive: true });
  return carpeta;
}

const webhook = (valor) => ({ object: 'whatsapp_business_account', entry: [{ id: '222', changes: [{ field: 'messages', value: valor }] }] });
const aviso = (id, status, errors) => webhook({ statuses: [{ id, status, recipient_id: NUMERO, ...(errors && { errors }) }] });
const boton = (id, texto, contexto, de = NUMERO) => webhook({
  messages: [{ id, from: de, type: 'button', button: { payload: texto, text: texto }, context: { id: contexto } }],
});
const escrito = (id, body, extra = {}) => webhook({ messages: [{ id, from: NUMERO, type: 'text', text: { body }, ...extra }] });

// Con la hora de Meta: el momento en que lo escribió el cliente.
const escritoA = (cuerpo, momento) => {
  cuerpo.entry[0].changes[0].value.messages[0].timestamp = String(Math.floor(momento.getTime() / 1000));
  return cuerpo;
};

// Con un turno ya mandado: id de WhatsApp "wamid.1".
async function abrirEnviado(t, opciones, cambio = conTurno()) {
  const p = await abrir(t, opciones);
  await p.cambiar(cambio);
  falso.respuestas.push(aceptar('wamid.1'));
  await p.pasar(15 * SEGUNDO);
  assert.equal(falso.pedidos.length, 1);
  return p;
}

// ---------- Envío ----------

test('recorrido completo: cargar, esperar, enviar, entregar, leer y confirmar', async (t) => {
  const p = await abrir(t);
  const antes = await p.cambiar(conTurno());
  assert.deepEqual(Object.keys(antes), ['rev', 'estado', 'envio', 'programa']);
  assert.deepEqual(antes.programa, { uso: 'demo', usuario: null, copia: null });
  assert.deepEqual(antes.envio, {
    modo: 'meta', problema: null, respuestas: true, mensajes: [], novedades: [],
    envios: { 'turno:t14': { estado: 'espera', cuando: new Date(AHORA.getTime() + 15 * SEGUNDO).toISOString(), error: null, respuesta: null } },
  });
  await p.pasar(14 * SEGUNDO);
  assert.equal(falso.pedidos.length, 0);

  falso.respuestas.push(aceptar('wamid.1'));
  await p.pasar(1 * SEGUNDO);
  assert.deepEqual(falso.pedidos, [{
    metodo: 'POST', ruta: '/v27.0/111/messages', clave: `Bearer ${TOKEN}`,
    cuerpo: {
      messaging_product: 'whatsapp', recipient_type: 'individual', to: NUMERO, type: 'template',
      template: {
        name: 'recordatorio_turno', language: { code: 'es_AR' },
        components: [{
          type: 'body',
          parameters: ['Ana', 'Veterinaria Prueba', 'Tango', 'domingo 27 de diciembre', '12:00', 'control'].map((text) => ({ type: 'text', text })),
        }],
      },
    },
  }]);
  let v = await p.leer();
  assert.deepEqual([v.envio.envios['turno:t14'].estado, turnoDe(v).estado, turnoDe(v).avisos], ['aceptado', 'avisado', 1]);
  assert.equal(v.rev, antes.rev + 2); // al empezar a enviar y al quedar avisado

  for (const [status, estado] of [['delivered', 'entregado'], ['read', 'leido']]) {
    assert.equal((await p.avisar(aviso('wamid.1', status))).status, 200);
    assert.equal((await p.leer()).envio.envios['turno:t14'].estado, estado);
  }
  await p.avisar(boton('m1', 'Confirmo', 'wamid.1'));
  v = await p.leer();
  assert.deepEqual([turnoDe(v).estado, v.envio.envios['turno:t14'].respuesta], ['confirmado', 'Confirmo']);
  await p.pasar(3600 * SEGUNDO);
  assert.equal(falso.pedidos.length, 1);
});

test('una venta usa su plantilla y queda avisada', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conVenta());
  await p.pasar(15 * SEGUNDO);
  const { template } = falso.pedidos[0].cuerpo;
  assert.equal(template.name, 'recordatorio_preventivo');
  assert.deepEqual(template.components[0].parameters.map((x) => x.text), ['Ana', 'Veterinaria Prueba', 'la pipeta 10 a 20 kg', 'Tango', '28 de diciembre']);
  const v = await p.leer();
  assert.equal(v.envio.envios['preventivo:v1'].estado, 'aceptado');
  assert.equal(v.estado.preventivos.at(-1).avisos, 1);
});

test('en simulación no llama a Meta ni da el turno por avisado', async (t) => {
  const p = await abrir(t, { config: { modo: 'simulado', token: '', telefonoId: '' } });
  await p.cambiar(conTurno());
  await p.pasar(15 * SEGUNDO);
  const v = await p.leer();
  assert.equal(falso.pedidos.length, 0);
  assert.deepEqual([v.envio.modo, v.envio.respuestas, v.envio.envios['turno:t14'].estado, turnoDe(v).estado], ['simulado', false, 'aceptado', 'pendiente']);
  await p.pasar(60 * SEGUNDO);
  assert.equal(p.consola.filter((x) => x.includes('simulado')).length, 1);
});

test('al pasar a meta, lo ya simulado no sale solo; lo nuevo y lo reprogramado sí', async (t) => {
  const p = await abrir(t, { config: { modo: 'simulado' } });
  await p.cambiar(conTurno());
  await p.pasar(15 * SEGUNDO);
  const simulado = (await p.leer()).envio.envios['turno:t14'];
  await p.cerrar();

  const q = await abrir(t, { carpeta: copiarDatos(p), ahora: p.hora });
  await q.pasar(60 * SEGUNDO);
  const v = await q.leer();
  assert.deepEqual(v.envio.envios, { 'turno:t14': { estado: 'simulado', cuando: simulado.cuando, error: null, respuesta: null } });
  assert.deepEqual([falso.pedidos.length, turnoDe(v).estado, v.envio.problema], [0, 'pendiente', null]);
  await q.cambiar(mover('13:00'));
  await q.pasar(15 * SEGUNDO);
  await q.cambiar(mover('12:00')); // ahora lo último que recibió el cliente es otro horario
  await q.pasar(15 * SEGUNDO);
  assert.deepEqual(horasMandadas(), ['13:00', '12:00']);
  assert.equal((await q.leer()).envio.envios['turno:t14'].estado, 'aceptado');

  // Fuera de horario tampoco promete que sale a la mañana.
  await q.cerrar();
  const noche = await abrir(t, { carpeta: copiarDatos(p), ahora: new Date(2026, 11, 26, 21, 0) });
  assert.equal((await noche.leer()).envio.envios['turno:t14'].estado, 'simulado');
});

test('Deshacer a tiempo evita el envío', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  await p.pasar(10 * SEGUNDO);
  const v = await p.cambiar(sinTurno('t14'));
  assert.deepEqual(v.envio.envios, {});
  await p.pasar(60 * SEGUNDO);
  assert.equal(falso.pedidos.length, 0);
});

test('Deshacer justo cuando empezó a salir da 409 y muestra el envío en curso', async (t) => {
  const p = await abrir(t);
  const { rev, estado } = await p.cambiar(conTurno());
  let choque;
  falso.respuestas.push(async () => {
    choque = await p.poner(rev, sinTurno('t14')(estado));
    return aceptar('wamid.1');
  });
  await p.pasar(15 * SEGUNDO);
  assert.deepEqual([choque.codigo, choque.envio.envios['turno:t14'].estado, choque.rev], [409, 'enviando', rev + 1]);
  assert.equal(turnoDe(await p.leer()).estado, 'avisado');
});

test('avisar a mano durante la espera también lo evita', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  await p.cambiar((e) => Core.marcarAvisado(e, 'turno', 't14', AHORA).estado);
  await p.pasar(60 * SEGUNDO);
  assert.equal(falso.pedidos.length, 0);
});

test('nunca manda dos veces lo mismo', async (t) => {
  const p = await abrirEnviado(t);
  // Deshacer otro cambio puede devolver el turno a "pendiente": igual ya se mandó.
  await p.cambiar((e) => ({ ...e, turnos: e.turnos.map((x) => (x.id === 't14' ? { ...x, estado: 'pendiente', avisos: 0 } : x)) }));
  await p.pasar(60 * SEGUNDO);
  assert.equal(falso.pedidos.length, 1);
  assert.equal((await p.leer()).envio.envios['turno:t14'].estado, 'aceptado');
  // Dos revisiones a la vez tampoco lo duplican.
  await p.cambiar(conTurno({ hora: '13:00' }));
  p.hora = new Date(p.hora.getTime() + 15 * SEGUNDO);
  await Promise.all([p.revisar(), p.revisar(), p.revisar()]);
  assert.equal(falso.pedidos.length, 2);
});

test('reprogramar vuelve a avisar, también al regresar al horario original', async (t) => {
  const p = await abrirEnviado(t);
  for (const [i, hora] of ['13:00', '12:00'].entries()) {
    const v = await p.cambiar(mover(hora));
    assert.equal(v.envio.envios['turno:t14'].estado, 'espera');
    await p.pasar(15 * SEGUNDO);
    assert.equal(falso.pedidos.length, i + 2);
    assert.equal(falso.pedidos.at(-1).cuerpo.template.components[0].parameters[4].text, hora);
  }
});

test('reprogramar y deshacer no repite uno que salió o pudo haber salido', async (t) => {
  for (const [respuesta, estado] of [[aceptar('wamid.1'), 'aceptado'], [cortar, 'dudoso'], [rechazar(131026), 'fallido']]) {
    const p = await abrir(t);
    await p.cambiar(conTurno());
    falso.respuestas.push(respuesta);
    await p.pasar(15 * SEGUNDO);
    const original = (await p.leer()).estado;
    assert.equal((await p.cambiar(mover('13:00'))).envio.envios['turno:t14'].estado, 'espera');
    await p.pasar(3 * SEGUNDO);
    assert.equal((await p.cambiar(() => original)).envio.envios['turno:t14'].estado, estado);
    await p.pasar(60 * SEGUNDO);
    assert.deepEqual(horasMandadas(), ['12:00']);
  }

  // Tampoco si el otro horario se intentó y consta que no salió.
  const p = await abrirEnviado(t);
  await p.cambiar(mover('13:00'));
  falso.respuestas.push(rechazar(131026));
  await p.pasar(15 * SEGUNDO);
  await p.cambiar(mover('12:00'));
  await p.pasar(60 * SEGUNDO);
  assert.deepEqual(horasMandadas(), ['12:00', '13:00']);
  assert.equal((await p.leer()).envio.envios['turno:t14'].estado, 'aceptado');

  // Fuera de horario, no dice que va a salir a la mañana.
  const q = await abrir(t);
  await q.cambiar(conTurno());
  falso.respuestas.push(cortar);
  await q.pasar(15 * SEGUNDO);
  await q.cambiar(mover('13:00'));
  q.hora = new Date(2026, 11, 26, 21, 0);
  assert.equal((await q.cambiar(mover('12:00'))).envio.envios['turno:t14'].estado, 'dudoso');
});

test('deshacer la única carga conserva el registro: al repetirla no sale dos veces', async (t) => {
  for (const respuesta of [aceptar('wamid.1'), cortar]) {
    const p = await abrir(t);
    const antes = (await p.cambiar(conLocal)).estado;
    await p.cambiar(conTurno());
    falso.respuestas.push(respuesta);
    await p.pasar(15 * SEGUNDO);
    await p.cambiar(() => antes);
    assert.equal(p.archivo().envios.length, 1);
    await p.cambiar(conTurno());
    await p.pasar(60 * SEGUNDO);
    assert.equal(falso.pedidos.length, 1);
  }
});

test('un id de venta reutilizado con otro producto no hereda el envío', async (t) => {
  const p = await abrir(t);
  const antes = (await p.cambiar(conTurno({ fecha: '2026-12-30' }))).estado;
  await p.cambiar(conVenta());
  await p.pasar(15 * SEGUNDO);
  await p.cambiar(() => antes);
  const v = await p.cambiar(conVenta({ tipo: 'desparasitacion', producto: 'Comprimido' }));
  assert.deepEqual([v.estado.preventivos.at(-1).id, v.envio.envios['preventivo:v1'].estado], ['v1', 'espera']);
  await p.pasar(15 * SEGUNDO);
  assert.equal(falso.pedidos.length, 2);
});

test('un id reutilizado no hereda el envío anterior', async (t) => {
  const p = await abrirEnviado(t);
  await p.cambiar(conTurno({ hora: '15:00', mascota: 'Otra', telefono: '11 2222-3333' })); // para que quede una mascota propia
  await p.pasar(15 * SEGUNDO);
  await p.cambiar((e) => ({ ...e, turnos: e.turnos.filter((x) => x.id !== 't14' && x.id !== 't15'), mascotas: e.mascotas.filter((m) => m.id !== 'm13') }));
  // Mismo turno t14, misma mascota m13, mismo horario: otra persona.
  const v = await p.cambiar((e) => {
    const sin = { ...e, mascotas: e.mascotas.filter((m) => m.id !== 'm14') };
    return conTurno({ mascota: 'Greta', dueno: 'Luis Vega', telefono: '11 4444-5678' })(sin);
  });
  assert.deepEqual([turnoDe(v).mascotaId, v.envio.envios['turno:t14'].estado], ['m13', 'espera']);
  await p.pasar(15 * SEGUNDO);
  assert.equal(falso.pedidos.at(-1).cuerpo.to, '5491144445678');
});

test('Reiniciar vacía el registro, pero no el tope del día', async (t) => {
  const p = await abrirEnviado(t);
  await p.avisar(escrito('m1', 'hola', { from: '5491199999999' }));
  assert.equal(p.archivo().mensajes.length, 1);
  await p.cambiar(() => Ejemplos.crear(AHORA));
  assert.deepEqual([p.archivo().envios, p.archivo().mensajes, p.archivo().cuenta.meta], [[], [], 1]);
});

test('un número corregido se vuelve a avisar', async (t) => {
  const p = await abrirEnviado(t);
  await p.cambiar((e) => Core.registrarRespuesta(e, 't14', 'numero_equivocado', null, AHORA).estado);
  await p.pasar(60 * SEGUNDO);
  assert.equal(falso.pedidos.length, 1);
  await p.cambiar((e) => Core.corregirTelefono(e, 'm13', '11 4444-5678').estado);
  await p.pasar(15 * SEGUNDO);
  assert.equal(falso.pedidos[1].cuerpo.to, '5491144445678');
});

test('nunca se manda solo a una mascota de ejemplo', async (t) => {
  const p = await abrir(t);
  const v = await p.cambiar((e) => ({ ...conLocal(e), telefonoPrueba: TEL }));
  assert.ok(Core.programados(v.estado, AHORA).some((x) => x.listo));
  await p.pasar(60 * SEGUNDO);
  assert.deepEqual([falso.pedidos.length, (await p.leer()).envio.envios], [0, {}]);
});

test('sin el nombre del local no manda y lo dice', async (t) => {
  const p = await abrir(t);
  const v = await p.cambiar((e) => ({ ...conTurno()(e), local: Core.LOCAL_INICIAL }));
  assert.match(v.envio.problema, /nombre de la veterinaria/);
  await p.pasar(60 * SEGUNDO);
  assert.equal(falso.pedidos.length, 0);
});

test('respeta el horario y dice a qué hora va a salir', async (t) => {
  const p = await abrir(t, { ahora: new Date(2026, 11, 26, 20, 0) });
  let v = await p.cambiar(conTurno());
  await p.pasar(60 * SEGUNDO);
  assert.equal(falso.pedidos.length, 0);
  const apertura = new Date(2026, 11, 27, 9, 0);
  v = await p.leer();
  assert.deepEqual(v.envio, {
    modo: 'meta', problema: null, respuestas: true, mensajes: [], novedades: [],
    envios: { 'turno:t14': { estado: 'espera', cuando: apertura.toISOString(), error: null, respuesta: null } },
  });
  p.hora = apertura;
  await p.revisar();
  await p.pasar(15 * SEGUNDO);
  assert.equal(falso.pedidos.length, 1);

  // Un turno a las 9:00 en punto no llega a avisarse: hay que decirlo.
  const q = await abrir(t, { ahora: new Date(2026, 11, 26, 20, 30) });
  v = await q.cambiar((e) => conTurno({ hora: '09:30' })(sinTurno('t7')(e)));
  assert.equal(v.envio.problema, null);
  v = await q.cambiar((e) => conTurno({ hora: '09:00', mascota: 'Uma' })(e));
  assert.match(v.envio.problema, /no llega a salir solo/);
  assert.deepEqual(Object.keys(v.envio.envios), ['turno:t14']);
});

test('un antiparasitario cumplido hace más de 7 días no se manda solo', async (t) => {
  const p = await abrir(t);
  let v = await p.cambiar(conVenta({ fecha: '2026-11-18' })); // se cumplió el 18: 8 días
  assert.deepEqual(v.envio.envios, {});
  v = await p.cambiar(conVenta({ fecha: '2026-11-19' }));     // 7 días
  assert.deepEqual(Object.keys(v.envio.envios), ['preventivo:v2']);
});

test('tope diario de 50, que vuelve a empezar al otro día', () => {
  const reglas = { modo: 'simulado', desde: 0, hasta: 24, bloqueados: [] };
  let estado = conLocal(Ejemplos.crear(AHORA));
  for (let i = 0; i < 55; i++) {
    estado = conVenta({ mascota: `Mascota ${i}`, telefono: `11 5555-${1000 + i}`, fecha: '2026-11-28' })(estado);
  }
  let d = { ...Envios.crearDatos(AHORA, 'sal'), estado };
  let hora = AHORA;
  const mandarTodo = () => {
    d = Envios.sincronizar(d, reglas, hora);
    hora = new Date(hora.getTime() + 15 * SEGUNDO);
    for (let envio; (envio = Envios.siguiente(d = Envios.sincronizar(d, reglas, hora), hora));) {
      d = Envios.terminar(Envios.empezar(d, envio.n, hora), envio.n, { ok: true }, hora);
    }
  };
  mandarTodo();
  assert.deepEqual([d.envios.length, d.cuenta.simulado], [50, 50]);
  assert.match(Envios.problemaDeDatos(d, reglas, hora), /tope de 50/);
  hora = new Date(2026, 11, 27, 11, 0);
  mandarTodo();
  assert.equal(d.envios.length, 55);
});

// ---------- Cortes y errores ----------

test('se guarda "enviando" antes de llamar; si se corta ahí, queda dudoso y no se repite', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'mascota-'));
  falso.respuestas.push(() => {
    fs.cpSync(p.carpeta, carpeta, { recursive: true }); // así quedaría el disco si se apagara en este momento
    return aceptar('wamid.1');
  });
  await p.pasar(15 * SEGUNDO);
  assert.equal(leerBase(carpeta).envios[0].estado, 'enviando');

  const q = await abrir(t, { carpeta });
  await q.pasar(3600 * SEGUNDO);
  const v = await q.leer();
  assert.deepEqual([falso.pedidos.length, v.envio.envios['turno:t14'].estado, turnoDe(v).estado], [0, 'dudoso', 'pendiente']);
});

test('sin respuesta de Meta queda dudoso: conexión cortada, demora, 500 vacío o respuesta rara', async (t) => {
  const casos = [
    (req) => { req.socket.destroy(); },
    () => new Promise((listo) => { setTimeout(listo, 250).unref(); }),
    { codigo: 502, cuerpo: '<html>' }, { codigo: 200, cuerpo: 'hola' }, { codigo: 200, cuerpo: { messages: [] } },
  ];
  for (const caso of casos) {
    const p = await abrir(t, { limiteMs: 150 });
    await p.cambiar(conTurno());
    falso.respuestas.push(caso);
    await p.pasar(15 * SEGUNDO);
    await p.pasar(3600 * SEGUNDO);
    const v = await p.leer();
    assert.deepEqual([falso.pedidos.length, v.envio.envios['turno:t14'].estado, turnoDe(v).estado], [1, 'dudoso', 'pendiente']);
  }
});

test('sin internet no salió nada: lo dice y vuelve a probar', async (t) => {
  let hay = false;
  const p = await abrir(t, {
    fetch: (...x) => (hay ? fetch(...x) : Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }))),
  });
  await p.cambiar(conTurno());
  await p.pasar(15 * SEGUNDO);
  let v = await p.leer();
  assert.equal(v.envio.envios['turno:t14'].estado, 'espera');
  assert.match(v.envio.problema, /No hay conexión a internet/);
  hay = true;
  await p.pasar(60 * SEGUNDO);
  v = await p.leer();
  assert.deepEqual([v.envio.problema, v.envio.envios['turno:t14'].estado], [null, 'aceptado']);
});

test('"no salió" solo si falló al conectar; si no, queda en duda', async () => {
  const clase = async (cause) => {
    const mal = () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause }));
    const cliente = Meta.crearCliente({ token: TOKEN, telefonoId: '111', base: falso.url, fetch: mal });
    return (await cliente.enviar({ para: NUMERO, plantilla: 'x', idioma: 'es_AR', parametros: ['x'] })).clase;
  };
  const conectar = (code) => ({ code, syscall: 'connect' });
  for (const causa of [conectar('EHOSTUNREACH'), conectar('ENETUNREACH'), conectar('ETIMEDOUT'), { code: 'ENOTFOUND', syscall: 'getaddrinfo' },
    { code: 'EAI_AGAIN', syscall: 'getaddrinfo' }, { code: 'UND_ERR_CONNECT_TIMEOUT' }, { code: 'ENETUNREACH', errors: [conectar('ENETUNREACH'), conectar('ETIMEDOUT')] }]) {
    assert.equal(await clase(causa), 'sin_conexion', JSON.stringify(causa));
  }
  for (const causa of [{ code: 'EHOSTUNREACH', syscall: 'read' }, { code: 'ENETUNREACH', syscall: 'write' }, { code: 'EHOSTUNREACH' }, { code: 'ECONNRESET', syscall: 'read' },
    { code: 'ENETUNREACH', errors: [conectar('ENETUNREACH'), { code: 'EPIPE', syscall: 'write' }] }, { code: 'EHOSTUNREACH', errors: [] }, undefined]) {
    assert.equal(await clase(causa), 'dudoso', JSON.stringify(causa));
  }
});

// Cómo clasifica el cliente cada código, sin pasar por el resto del programa.
async function clasificar(codigo) {
  falso.respuestas.push(rechazar(codigo));
  const cliente = Meta.crearCliente({ token: TOKEN, telefonoId: '111', base: falso.url });
  return cliente.enviar({ para: NUMERO, plantilla: 'x', idioma: 'es_AR', parametros: ['x'] });
}

test('un error temporal se reintenta hasta 3 veces, cada vez más espaciado', async (t) => {
  for (const codigo of [1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004]) {
    assert.equal((await clasificar(codigo)).clase, 'temporal', String(codigo));
  }
  {
    const codigo = 131000;
    const p = await abrir(t);
    await p.cambiar(conTurno());
    falso.respuestas.push(rechazar(codigo, 500), rechazar(codigo, 429), rechazar(codigo), rechazar(codigo));
    await p.pasar(15 * SEGUNDO);
    for (const [i, ms] of Envios.REINTENTOS_MS.entries()) {
      assert.equal((await p.leer()).envio.envios['turno:t14'].estado, 'espera');
      await p.pasar(ms - SEGUNDO);
      assert.equal(falso.pedidos.length, i + 1);
      await p.pasar(SEGUNDO);
      assert.equal(falso.pedidos.length, i + 2);
    }
    await p.pasar(3600 * SEGUNDO);
    const v = await p.leer();
    assert.deepEqual([falso.pedidos.length, v.envio.envios['turno:t14'].estado, p.archivo().cuenta.meta], [4, 'fallido', 1]);
  }
});

test('los demás errores no se reintentan y dan un motivo claro, sin datos', async (t) => {
  const codigos = [131047, 131050, 130403, 132000, 132001, 132012, 132015, 132016, 100, 131008, 131009, 131026, 190, 0, 3, 10, 999999];
  for (const codigo of codigos) {
    const r = await clasificar(codigo);
    assert.equal(r.clase, 'definitivo', String(codigo));
    assert.ok(r.motivo.length > 10 && !/CLAVE|5491|detalle/.test(r.motivo), r.motivo);
  }
  for (const codigo of [131026, 132001, 999999]) {
    const p = await abrir(t);
    await p.cambiar(conTurno());
    falso.respuestas.push(rechazar(codigo));
    await p.pasar(15 * SEGUNDO);
    await p.pasar(3600 * SEGUNDO);
    const v = await p.leer();
    const e = v.envio.envios['turno:t14'];
    assert.deepEqual([falso.pedidos.length, e.estado, e.error, turnoDe(v).estado], [1, 'fallido', Meta.motivoDe(codigo), 'pendiente']);
  }
  assert.equal(Meta.motivoDe(190), 'La clave de Meta venció. Generá otra y ponela en .env.');
  assert.equal(Meta.motivoDe(132001), 'La plantilla todavía no está aprobada.');
  assert.equal(Meta.motivoDe(131030), 'Ese teléfono no está en la lista de prueba de Meta.');
});

test('con la clave vencida frena todo; al reabrir, vuelve a intentar', async (t) => {
  const p = await abrir(t);
  await p.cambiar((e) => conTurno({ hora: '13:00', mascota: 'Uma' })(conTurno()(e)));
  falso.respuestas.push(rechazar(190, 401));
  await p.pasar(15 * SEGUNDO);
  await p.pasar(60 * SEGUNDO);
  assert.equal(falso.pedidos.length, 1);
  assert.match((await p.leer()).envio.problema, /La clave de Meta venció.*volvé a abrir/);

  await p.cerrar();
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'mascota-'));
  fs.cpSync(p.carpeta, carpeta, { recursive: true });
  const q = await abrir(t, { carpeta });
  await q.pasar(15 * SEGUNDO);
  await q.pasar(SEGUNDO);
  assert.equal(falso.pedidos.length, 2);
  assert.equal((await q.leer()).envio.problema, null);
});

test('una plantilla sin aprobar frena solo su tipo', async (t) => {
  const p = await abrir(t);
  await p.cambiar((e) => conVenta()(conTurno()(e)));
  falso.respuestas.push(rechazar(132001, 404));
  await p.pasar(15 * SEGUNDO);
  await p.pasar(SEGUNDO);
  const { envios, problema } = (await p.leer()).envio;
  assert.deepEqual(Object.values(envios).map((e) => e.estado).sort(), ['aceptado', 'fallido']);
  assert.match(problema, /plantilla todavía no está aprobada/);
});

test('131030 prueba una sola vez el otro formato argentino', async (t) => {
  for (const [segunda, estado] of [[aceptar('wamid.1'), 'aceptado'], [rechazar(131030), 'fallido']]) {
    const p = await abrir(t);
    await p.cambiar(conTurno());
    falso.respuestas.push(rechazar(131030), segunda);
    await p.pasar(15 * SEGUNDO);
    await p.pasar(3600 * SEGUNDO);
    assert.deepEqual(falso.pedidos.map((x) => x.cuerpo.to), [NUMERO, ALTERNATIVO]);
    assert.equal((await p.leer()).envio.envios['turno:t14'].estado, estado);
  }
  const casos = { 5493515551234: '54351155551234', 5492954551234: '54295415551234', 5492302551234: '54230215551234', 5493482551234: '54348215551234', 5493434551234: '54343154551234', 59899123456: null,
    // El área puede ser de 3 o de 4 cifras: no se inventa.
    5493454551234: null, 5493585551234: null, 5493873551234: null, 5493888551234: null, 5492945551234: null };
  for (const [n, esperado] of Object.entries(casos)) {
    assert.equal(Meta.formatoAlternativo(n), esperado);
    if (esperado) assert.equal(Core.normalizarTelefono(esperado).numero, n);
  }
  // Sin un formato alternativo seguro, queda el motivo de Meta y un solo intento.
  const p = await abrir(t);
  await p.cambiar(conTurno({ telefono: '3888 551234' }));
  falso.respuestas.push(rechazar(131030));
  await p.pasar(15 * SEGUNDO);
  assert.deepEqual([falso.pedidos.length, (await p.leer()).envio.envios['turno:t14'].error], [1, Meta.motivoDe(131030)]);
});

test('Meta puede nombrar al mismo celular de varias formas', () => {
  for (const de of [NUMERO, ALTERNATIVO, '541155551234']) assert.deepEqual(Meta.numerosPosibles(de), [NUMERO]);
  assert.ok(Meta.numerosPosibles('54388815551234').includes('5493888551234'));
  assert.deepEqual(Meta.numerosPosibles('59899123456'), ['59899123456']);
});

test('los cambios hechos en pantalla durante el envío no se pierden', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  falso.respuestas.push(async () => {
    await p.cambiar(conTurno({ hora: '16:00', mascota: 'Uma' }));
    return aceptar('wamid.1');
  });
  await p.pasar(15 * SEGUNDO);
  let v = await p.leer();
  assert.deepEqual([turnoDe(v).estado, turnoDe(v, 't15').hora], ['avisado', '16:00']);

  // Si lo que cambió es ese mismo turno, el resultado no se le aplica al horario nuevo.
  await p.cambiar(conTurno({ hora: '17:30', mascota: 'Olga' }));
  await p.pasar(15 * SEGUNDO); // sale t15
  falso.respuestas.push(async () => {
    await p.cambiar((e) => Core.registrarRespuesta(e, 't16', 'reprograma', { fecha: MANIANA, hora: '18:00' }, AHORA).estado);
    return aceptar('wamid.3');
  });
  await p.pasar(SEGUNDO);
  v = await p.leer();
  assert.deepEqual([turnoDe(v, 't16').estado, v.envio.envios['turno:t16'].estado], ['reprogramado', 'espera']);
});

// ---------- API ----------

test('guardar cambios: 409 si otro guardó antes, 400 si no sirven', async (t) => {
  const p = await abrir(t);
  const { rev, estado } = await p.leer();
  const cambios = Core.diferencias(estado, conLocal(estado));
  assert.deepEqual(await p.poner(rev, cambios), { codigo: 200, rev: rev + 1 });
  const choque = await p.poner(rev, cambios);
  assert.equal(choque.codigo, 409);
  assert.deepEqual([choque.rev, choque.estado.local, choque.envio.modo], [rev + 1, 'Veterinaria Prueba', 'meta']);
  for (const [r, e] of [[rev + 1, null], [rev + 1, { poner: { turnos: 5 } }], ['1', cambios], [undefined, cambios]]) {
    assert.equal((await p.poner(r, e)).codigo, 400);
  }
  const crudo = (body, tipo = 'application/json') => fetch(`${p.app}/api/cambios`, { method: 'POST', headers: { 'content-type': tipo }, body });
  assert.equal((await crudo('{')).status, 400);
  assert.equal((await crudo(JSON.stringify({ rev: rev + 1, cambios }), 'text/plain')).status, 400);
  assert.equal((await crudo('x'.repeat(3 * 1024 * 1024 + 1)).catch(() => ({ status: 413 }))).status, 413);
  assert.equal((await p.leer()).rev, rev + 1);
});

// fetch no deja cambiar Host ni mandar rutas sin normalizar: se escribe el pedido a mano.
function pedidoCrudo(puerto, ruta, headers = {}, metodo = 'GET') {
  return new Promise((listo, mal) => {
    const s = net.connect(puerto, '127.0.0.1', () => {
      const todos = { Host: `127.0.0.1:${puerto}`, Connection: 'close', ...headers };
      s.write(`${metodo} ${ruta} HTTP/1.1\r\n${Object.entries(todos).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
    });
    let texto = '';
    s.on('data', (x) => { texto += x; });
    s.on('end', () => listo({ codigo: Number(texto.split(' ')[1]), texto }));
    s.on('error', mal);
  });
}

test('rechaza Host y Origin ajenos', async (t) => {
  const p = await abrir(t);
  const codigo = async (headers, ruta = '/api/estado') => (await pedidoCrudo(p.puerto, ruta, headers)).codigo;
  for (const Host of ['malo.com', `malo.com:${p.puerto}`, `127.0.0.1.malo.com:${p.puerto}`, '127.0.0.1:1', '']) {
    assert.equal(await codigo({ Host }), 403, Host);
    assert.equal(await codigo({ Host }, '/index.html'), 403, Host);
  }
  for (const Origin of ['https://malo.com', 'null', 'http://127.0.0.1:1', `https://127.0.0.1:${p.puerto}`]) assert.equal(await codigo({ Origin }), 403, Origin);
  assert.equal(await codigo({ Host: `localhost:${p.puerto}`, Origin: `http://localhost:${p.puerto}` }), 200);
});

test('sirve la app y nada más', async (t) => {
  const p = await abrir(t);
  for (const [ruta, tipo] of [['/', 'text/html'], ['/index.html', 'text/html'], ['/js/core.js?v=1', 'text/javascript'], ['/css/estilos.css', 'text/css']]) {
    const r = await pedidoCrudo(p.puerto, ruta);
    assert.equal(r.codigo, 200, ruta);
    assert.ok(r.texto.toLowerCase().includes(`content-type: ${tipo}`), ruta);
  }
  for (const ruta of ['/.env', '/.env.example', '/datos/demo.db', '/datos/veterinaria.db', '/servidor/servidor.js', '/.git/config', '/CLAUDE.md', '/tests/core.test.js',
    '/js/../.env.example', '/js/..%2f.env.example', '/js/%2e%2e/.env.example', '/%2e%2e/%2e%2e/x', '/js/..%5c..%5c.env.example', '/js\\..\\.env.example',
    '/js/%252e%252e/.env.example', '/JS/core.js', '/js/', '/js/core.js/', '/js/core.js%00.css', '/iniciar.cmd', '//malo/.env', '/webhook']) {
    const r = await pedidoCrudo(p.puerto, ruta);
    assert.ok([400, 404].includes(r.codigo), `${ruta}: ${r.codigo}`);
    assert.ok(!r.texto.includes('META_TOKEN'));
  }
  assert.equal((await pedidoCrudo(p.puerto, '/%')).codigo, 400);
  assert.equal((await pedidoCrudo(p.puerto, '/api/estado', {}, 'DELETE')).codigo, 405);
});

test('la clave y los secretos no aparecen en respuestas, consola ni disco; el registro no guarda teléfonos', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  falso.respuestas.push(rechazar(190, 401));
  await p.pasar(15 * SEGUNDO);
  await p.avisar(escrito('m1', 'hola'));
  const { envios, vistos } = p.archivo();
  const todo = [JSON.stringify(await p.leer()), p.consola.join('\n'), fs.readFileSync(path.join(p.carpeta, 'demo.db'), 'latin1')].join('\n');
  for (const secreto of [TOKEN, SECRETO, PALABRA]) assert.ok(!todo.includes(secreto));
  const registro = JSON.stringify({ envios, vistos }) + p.consola.join('\n');
  assert.doesNotMatch(registro, /5555|Ana|Tango|Te recordamos/);
  assert.ok(p.consola.length >= 1);
});

// ---------- Webhook ----------

test('verificación del webhook', async (t) => {
  const p = await abrir(t);
  const pedir = (palabra, modo = 'subscribe') => fetch(`${p.webhook}?hub.mode=${modo}&hub.verify_token=${palabra}&hub.challenge=12345`);
  const r = await pedir(PALABRA);
  assert.deepEqual([r.status, await r.text()], [200, '12345']);
  for (const mal of [pedir('otra'), pedir(''), pedir(PALABRA, 'x'), fetch(p.webhook)]) assert.equal((await mal).status, 403);
  // Por el puerto que se expone a internet no sale nada más.
  const base = p.webhook.replace('/webhook', '');
  for (const ruta of ['/', '/api/estado', '/index.html', '/webhook/x']) assert.equal((await fetch(base + ruta)).status, 404);
  assert.equal((await fetch(p.webhook, { method: 'PUT' })).status, 405);

  const sin = await abrir(t, { config: { palabra: '', secreto: '' } });
  assert.equal((await sin.leer()).envio.respuestas, false);
  assert.equal((await fetch(`${sin.webhook}?hub.mode=subscribe&hub.verify_token=&hub.challenge=1`)).status, 403);
  const vacia = createHmac('sha256', '').update('{}').digest('hex');
  assert.equal((await sin.avisar('{}', `sha256=${vacia}`)).status, 403);
});

test('la firma se comprueba sobre los bytes tal como llegaron', async (t) => {
  const p = await abrirEnviado(t);
  const cuerpo = aviso('wamid.1', 'delivered');
  for (const firma of [null, '', 'sha256=', `sha256=${'0'.repeat(64)}`, `sha1=${'0'.repeat(40)}`, createHmac('sha256', SECRETO).update(JSON.stringify(cuerpo)).digest('hex')]) {
    assert.equal((await p.avisar(cuerpo, firma)).status, 403);
  }
  assert.equal((await p.leer()).envio.envios['turno:t14'].estado, 'aceptado');
  // Con espacios y escapes que se perderían al volver a armar el JSON.
  assert.equal((await p.avisar(JSON.stringify(cuerpo, null, 3).replace('delivered', '\\u0064elivered'))).status, 200);
  assert.equal((await p.leer()).envio.envios['turno:t14'].estado, 'entregado');
  assert.equal((await p.avisar('{')).status, 400);
  for (const raro of ['{"entry":[{"changes":[{"value":{"metadata":5,"messages":[{"id":"r","type":"image","image":5,"timestamp":{}}]}}]}]}', 'null', '[]', '{"entry":5}', '{"entry":[null,{"changes":[{}]}]}', '{"entry":[{"changes":[{"value":{"messages":[{}],"statuses":[{"id":5}]}}]}]}']) {
    assert.equal((await p.avisar(raro)).status, 200, raro);
  }
});

test('los estados no retroceden aunque lleguen desordenados', async (t) => {
  const p = await abrirEnviado(t);
  const ver = async () => (await p.leer()).envio.envios['turno:t14'].estado;
  await p.avisar(aviso('wamid.1', 'read'));
  for (const status of ['delivered', 'sent', 'failed', 'constructor']) {
    await p.avisar(aviso('wamid.1', status));
    assert.equal(await ver(), 'leido');
  }
});

test('si Meta informa que no llegó, el turno deja de estar avisado y no se repite solo', async (t) => {
  const p = await abrirEnviado(t);
  await p.avisar(aviso('wamid.1', 'failed', [{ code: 131026, title: 'x' }]));
  let v = await p.leer();
  assert.deepEqual([turnoDe(v).estado, turnoDe(v).avisos], ['pendiente', 0]);
  assert.equal(v.envio.envios['turno:t14'].estado, 'fallido');
  assert.match(v.envio.envios['turno:t14'].error, /no puede recibir/);
  await p.pasar(3600 * SEGUNDO);
  assert.equal(falso.pedidos.length, 1);
  await p.avisar(aviso('wamid.1', 'delivered'));
  v = await p.leer();
  assert.deepEqual([v.envio.envios['turno:t14'].estado, v.envio.envios['turno:t14'].error, turnoDe(v).estado], ['entregado', null, 'avisado']);
});

test('un aviso que llega antes que la respuesta al envío no se pierde', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  falso.respuestas.push(async () => {
    await p.avisar(aviso('wamid.1', 'delivered'));
    return aceptar('wamid.1');
  });
  await p.pasar(15 * SEGUNDO);
  assert.equal((await p.leer()).envio.envios['turno:t14'].estado, 'entregado');
});

test('cada respuesta a un turno', async (t) => {
  const casos = [
    [boton('m', 'Confirmo', 'wamid.1'), 'confirmado', []],
    [boton('m', 'Cancelar', 'wamid.1'), 'cancelado', []],
    [boton('m', 'Cambiar horario', 'wamid.1'), 'avisado', ['Quiere cambiar el horario.']],
    [boton('m', 'Confirmo', 'wamid.1', undefined), 'confirmado', []],
    [escrito('m', '1'), 'confirmado', []],
    [escrito('m', ' 3. '), 'cancelado', []],
    [escrito('m', '2'), 'avisado', ['Quiere cambiar el horario.']],
    [escrito('m', '1', { from: ALTERNATIVO }), 'confirmado', []],
    [escrito('m', '¿Puede ser\n más tarde?'), 'avisado', ['¿Puede ser más tarde?']],
    [escrito('m', 'Confirmo que no voy', { context: { id: 'wamid.1' } }), 'avisado', ['Confirmo que no voy']],
    [webhook({ messages: [{ id: 'm', type: 'audio', from: NUMERO, context: { id: 'wamid.1' } }] }), 'avisado', ['Mandó un mensaje que no es de texto.']],
    // Sin vínculo posible: no toca nada.
    [boton('m', 'Cancelar', 'wamid.otro'), 'avisado', []],
    [escrito('m', '3', { from: '5491199999999' }), 'avisado', []],
  ];
  const p = await abrirEnviado(t);
  const guardado = p.archivo();
  for (const [cuerpo, estado, notas] of casos) {
    const { mensajes: [mensaje] } = Meta.leerWebhook(cuerpo);
    const r = Envios.aplicarMensaje(guardado, mensaje, p.hora).datos;
    const turno = turnoDe(r);
    assert.deepEqual([turno.estado, turno.notas], [estado, notas.map((texto) => ({ tipo: 'pregunta', texto }))], JSON.stringify(cuerpo));
  }
  // Y de punta a punta, sin "from".
  const sinDe = boton('m1', 'Cancelar', 'wamid.1');
  delete sinDe.entry[0].changes[0].value.messages[0].from;
  await p.avisar(sinDe);
  assert.equal(turnoDe(await p.leer()).estado, 'cancelado');
});

test('un webhook repetido se aplica una sola vez', async (t) => {
  const p = await abrirEnviado(t);
  for (let i = 0; i < 3; i++) assert.equal((await p.avisar(escrito('m1', 'Llego tarde'))).status, 200);
  assert.equal(turnoDe(await p.leer()).notas.length, 1);
});

test('si el turno cambió o ya pasó, la respuesta queda solo como nota', async (t) => {
  const p = await abrirEnviado(t);
  const d = p.archivo();
  const [mensaje] = Meta.leerWebhook(boton('m', 'Cancelar', 'wamid.1')).mensajes;
  const movido = { ...d, estado: Core.registrarRespuesta(d.estado, 't14', 'reprograma', { fecha: MANIANA, hora: '18:30' }, AHORA).estado };
  for (const [datos, ahora, estado] of [[movido, AHORA, 'reprogramado'], [d, new Date(2026, 11, 28, 10), 'avisado']]) {
    const turno = turnoDe(Envios.aplicarMensaje(datos, mensaje, ahora).datos);
    assert.equal(turno.estado, estado);
    assert.match(turno.notas[0].texto, /Respondió "Cancelar" al aviso anterior/);
  }
  // Con el id en manos de otra mascota no se toca nada.
  const ajeno = { ...d, estado: { ...d.estado, mascotas: d.estado.mascotas.map((m) => (m.id === 'm13' ? { ...m, nombre: 'Otra' } : m)) } };
  assert.equal(Envios.aplicarMensaje(ajeno, mensaje, AHORA).datos.estado, ajeno.estado);
});

test('las respuestas a una venta se acumulan', async (t) => {
  const p = await abrirEnviado(t, {}, conVenta());
  await p.avisar(boton('m1', 'Coordinar', 'wamid.1'));
  await p.avisar(escrito('m2', 'Puedo el\nmartes'));
  await p.avisar(escrito('m3', '1'));
  let { envio } = await p.leer();
  assert.deepEqual([envio.envios['preventivo:v1'].respuesta, envio.mensajes], ['Coordinar / Puedo el martes / 1', []]);
  // Lo que ya no entra no se corta ni se pierde: va aparte.
  await p.avisar(escrito('m4', 'x'.repeat(3000)));
  ({ envio } = await p.leer());
  assert.equal(envio.envios['preventivo:v1'].respuesta, 'Coordinar / Puedo el martes / 1');
  assert.deepEqual(envio.mensajes.map((m) => [m.id, m.texto.length]), [['m4', 3000]]);
});

test('1, 2 y 3 valen solo si lo último que recibió ese número fue un turno', async (t) => {
  const p = await abrirEnviado(t);
  await p.cambiar(conVenta());
  falso.respuestas.push(aceptar('wamid.2'));
  await p.pasar(15 * SEGUNDO);
  await p.avisar(escrito('m1', '3'));
  let v = await p.leer();
  assert.deepEqual([turnoDe(v).estado, v.envio.envios['preventivo:v1'].respuesta], ['avisado', '3']);
  // Contestando al mensaje del turno no hay duda.
  await p.avisar(escrito('m2', '3', { context: { id: 'wamid.1' } }));
  assert.equal(turnoDe(await p.leer()).estado, 'cancelado');

  // Si de lo último no se sabe si llegó, no se adivina.
  const q = await abrirEnviado(t);
  await q.cambiar(conVenta());
  falso.respuestas.push(cortar);
  await q.pasar(15 * SEGUNDO);
  await q.avisar(escrito('m1', '3'));
  v = await q.leer();
  assert.deepEqual([turnoDe(v).estado, v.envio.mensajes.map((m) => m.texto)], ['avisado', ['3']]);
});

test('una respuesta escrita antes de un envío no lo contesta', async (t) => {
  const p = await abrirEnviado(t); // turno del 27 a las 12:00
  const escrita = new Date(p.hora.getTime() + 60 * SEGUNDO);
  p.hora = new Date(2026, 11, 29, 10, 0);
  const nuevo = (e) => Core.crearTurno(e, { mascotaId: 'm13', motivo: 'Cirugía', fecha: '2026-12-30', hora: '17:30' }, p.hora).estado;
  await p.cambiar(nuevo);
  falso.respuestas.push(aceptar('wamid.2'));
  await p.pasar(15 * SEGUNDO);
  assert.equal(falso.pedidos.length, 2);
  await p.avisar(escritoA(escrito('viejo', '3'), escrita));
  let v = await p.leer();
  const suyos = () => v.estado.turnos.filter((x) => x.mascotaId === 'm13').map((x) => [x.fecha, x.estado, x.notas.length]);
  assert.deepEqual(suyos(), [['2026-12-27', 'avisado', 1], ['2026-12-30', 'avisado', 0]]);
  // Anterior a todo lo mandado: no contesta nada, pero se ve.
  await p.avisar(escritoA(escrito('mas-viejo', '3'), new Date(2026, 11, 20, 9)));
  v = await p.leer();
  assert.deepEqual(v.envio.mensajes, [{ id: 'mas-viejo', cuando: new Date(2026, 11, 20, 9).toISOString(), de: NUMERO, texto: '3' }]);
  await p.avisar(escritoA(escrito('nuevo', '3'), p.hora));
  v = await p.leer();
  assert.deepEqual(suyos(), [['2026-12-27', 'avisado', 1], ['2026-12-30', 'cancelado', 0]]);
});

test('una respuesta más vieja que la última aplicada solo deja nota', async (t) => {
  const p = await abrirEnviado(t);
  const a = (segundos) => new Date(p.hora.getTime() + segundos * SEGUNDO);
  await p.avisar(escritoA(boton('m2', 'Confirmo', 'wamid.1'), a(200)));
  await p.avisar(escritoA(boton('m1', 'Cancelar', 'wamid.1'), a(100)));
  let v = await p.leer();
  assert.deepEqual([turnoDe(v).estado, v.envio.envios['turno:t14'].respuesta], ['confirmado', 'Confirmo']);
  assert.deepEqual(turnoDe(v).notas.map((x) => x.texto), ['Respondió "Cancelar" antes de su última respuesta.']);
  await p.avisar(escritoA(boton('m3', 'Cancelar', 'wamid.1'), a(300)));
  v = await p.leer();
  assert.equal(turnoDe(v).estado, 'cancelado');
});

test('lo que no se puede vincular va a mensajes y se saca al verlo', async (t) => {
  const p = await abrirEnviado(t);
  const { rev } = await p.leer();
  await p.avisar(escrito('m1', 'Necesito un turno', { from: '5493515550000' }));
  await p.avisar(webhook({ messages: [{ id: 'm2', from: '5493515550000', type: 'image', image: { caption: 'Mirá esto' } }, { id: 'm3', from: '5493515550000', type: 'audio' }] }));
  await p.avisar(escrito('m1', 'Necesito un turno', { from: '5493515550000' })); // repetido
  let v = await p.leer();
  assert.deepEqual(v.envio.mensajes[0], { id: 'm1', cuando: p.hora.toISOString(), de: '5493515550000', texto: 'Necesito un turno' });
  assert.deepEqual(v.envio.mensajes.map((m) => m.texto), ['Necesito un turno', 'Mirá esto', 'Mandó un mensaje que no es de texto.']);
  assert.equal(v.rev, rev); // no choca con lo que se esté cargando
  assert.doesNotMatch(p.consola.join(), /3515550000|Necesito/);

  const visto = (cuerpo, headers = {}, method = 'POST') => fetch(`${p.app}/api/visto`, {
    method, headers: { 'content-type': 'application/json', ...headers }, ...(method === 'POST' && { body: JSON.stringify(cuerpo) }),
  });
  assert.equal((await visto({ id: 'm1' }, { origin: 'https://malo.com' })).status, 403);
  assert.equal((await pedidoCrudo(p.puerto, '/api/visto', { Host: 'malo.com' }, 'POST')).codigo, 403);
  assert.equal((await visto({ id: 'm1' }, { 'content-type': 'text/plain' })).status, 400);
  for (const mal of [null, {}, { id: 5 }, { id: '' }]) assert.equal((await visto(mal)).status, 400);
  assert.equal((await visto(null, {}, 'GET')).status, 405);
  assert.equal((await p.leer()).envio.mensajes.length, 3);

  const r = await visto({ id: 'm1' });
  assert.deepEqual([r.status, await r.json()], [200, { rev }]);
  assert.equal((await visto({ id: 'm1' })).status, 200);
  await p.avisar(escrito('m1', 'Necesito un turno', { from: '5493515550000' })); // Meta insiste: no vuelve
  v = await p.leer();
  assert.deepEqual([v.envio.mensajes.map((m) => m.id), p.archivo().mensajes.length], [['m2', 'm3'], 2]);
});

test('una respuesta a un turno o una venta que ya no se ve no se pierde', async (t) => {
  const casos = [
    [conTurno(), (e) => Core.corregirTelefono(e, 'm13', '11 4444-5678').estado],
    [conTurno(), (e) => Core.registrarRespuesta(e, 't14', 'cancela', null, AHORA).estado],
    [conTurno(), sinTurno('t14')],
    [conVenta(), (e) => Core.corregirTelefono(e, 'm13', '11 4444-5678').estado],
    [conVenta(), (e) => Core.registrarFallecimiento(e, 'm13', AHORA).estado],
    [conVenta(), conVenta({ fecha: '2026-12-26' })],
  ];
  for (const [i, [carga, cambio]] of casos.entries()) {
    const p = await abrirEnviado(t, {}, carga);
    await p.cambiar(cambio);
    const antes = (await p.leer()).estado;
    await p.avisar(boton('x', 'Cancelar', 'wamid.1'));
    const v = await p.leer();
    assert.deepEqual([v.envio.mensajes.map((m) => [m.de, m.texto]), v.estado], [[[NUMERO, 'Cancelar']], antes], `caso ${i}`);
  }
});

test('la lista de mensajes sin vincular tiene un límite: quedan los más nuevos', () => {
  let d = Envios.crearDatos(AHORA, 'sal');
  for (let i = 0; i < 205; i++) d = Envios.aplicarMensaje(d, { id: `m${i}`, de: '', contexto: '', tipo: 'texto', texto: 'x'.repeat(5000), cuando: null }, AHORA).datos;
  assert.deepEqual([d.mensajes.length, d.mensajes.at(-1).id, d.mensajes[0].texto.length], [50, 'm204', 4096]);
  // El límite es por número: quien manda muchos no tapa a los demás.
  d = Envios.aplicarMensaje(d, { id: 'otro', de: NUMERO, contexto: '', tipo: 'texto', texto: 'hola', cuando: null }, AHORA).datos;
  assert.deepEqual([d.mensajes.length, d.mensajes[0].id], [51, 'm155']);
  assert.ok(Envios.validarDatos(JSON.parse(JSON.stringify(d))));
});

test('un problema de la cuenta que llega por webhook frena la cola', async (t) => {
  for (const codigo of [131042, 131031, 368]) {
    const p = await abrirEnviado(t);
    await p.cambiar(conTurno({ hora: '16:30', mascota: 'Uma' }));
    await p.avisar(aviso('wamid.1', 'failed', [{ code: codigo }]));
    assert.ok((await p.leer()).envio.problema.startsWith(Meta.motivoDe(codigo)));
    await p.pasar(60 * SEGUNDO);
    assert.equal(falso.pedidos.length, 1);

    // Al reabrir sigue con lo que falta, aunque Meta repita el aviso viejo.
    await p.cerrar();
    const q = await abrir(t, { carpeta: copiarDatos(p), ahora: p.hora });
    await q.avisar(aviso('wamid.1', 'failed', [{ code: codigo }]));
    await q.pasar(15 * SEGUNDO);
    assert.deepEqual([falso.pedidos.length, (await q.leer()).envio.problema], [1, null]);
  }
  // Un problema del destinatario no frena nada. Uno de cuenta que se adelanta a la respuesta del envío, sí.
  const p = await abrirEnviado(t);
  await p.avisar(aviso('wamid.1', 'failed', [{ code: 131026 }]));
  assert.equal((await p.leer()).envio.problema, null);
  await p.cambiar(conTurno({ hora: '16:30', mascota: 'Uma' }));
  falso.respuestas.push(async () => {
    await p.avisar(aviso('wamid.2', 'failed', [{ code: 131042 }]));
    return aceptar('wamid.2');
  });
  await p.pasar(15 * SEGUNDO);
  assert.match((await p.leer()).envio.problema, /medio de pago/);
});

test('ignora lo que llega para otro número de la cuenta', async (t) => {
  const p = await abrirEnviado(t);
  const para = (cuerpo, phone_number_id) => {
    cuerpo.entry[0].changes[0].value.metadata = { phone_number_id };
    return cuerpo;
  };
  for (const cuerpo of [boton('m1', 'Cancelar', 'wamid.1'), escrito('m2', '3'), aviso('wamid.1', 'read')]) {
    assert.equal((await p.avisar(para(cuerpo, '999'))).status, 200);
  }
  let v = await p.leer();
  assert.deepEqual([turnoDe(v).estado, v.envio.envios['turno:t14'].estado, v.envio.mensajes], ['avisado', 'aceptado', []]);
  await p.avisar(para(boton('m1', 'Cancelar', 'wamid.1'), '111'));
  v = await p.leer();
  assert.equal(turnoDe(v).estado, 'cancelado');
});

test('un cuerpo de más de 3 MB recibe un 413, no una conexión cortada', async (t) => {
  const p = await abrir(t);
  const mandar = (puerto, ruta, headers) => new Promise((listo, mal) => {
    const parte = Buffer.alloc(1024 * 1024, 120);
    const pedido = http.request({ port: puerto, path: ruta, method: 'POST', agent: false, headers }, (r) => { r.resume(); listo(r.statusCode); });
    pedido.on('error', mal);
    for (let i = 0; i < 5; i++) pedido.write(parte);
    pedido.end();
  });
  const conLargo = { 'content-type': 'application/json', 'content-length': 5 * 1024 * 1024 };
  const { port } = new URL(p.webhook);
  const conFirma = { 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` };
  assert.equal(await mandar(port, '/webhook', conFirma), 413);
  assert.equal(await mandar(port, '/webhook', { ...conLargo, ...conFirma }), 413);
  assert.equal(await mandar(p.puerto, '/api/cambios', conLargo), 413);
  // Sin firma ni se lee.
  assert.equal((await pedidoCrudo(port, '/webhook', conLargo, 'POST')).codigo, 403);
});

// ---------- Datos guardados ----------

test('un archivo roto se copia antes de empezar de nuevo', async (t) => {
  for (const roto of ['{"version":1,', JSON.stringify({ ...Envios.crearDatos(AHORA, 's'), envios: [{}] }), JSON.stringify({ ...Envios.crearDatos(AHORA, 's'), estado: {} })]) {
    const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'mascota-'));
    fs.writeFileSync(path.join(carpeta, 'estado.json'), roto);
    const p = await abrir(t, { carpeta });
    const copia = fs.readdirSync(carpeta).find((x) => x.startsWith('estado-roto-'));
    assert.equal(fs.readFileSync(path.join(carpeta, copia), 'utf8'), roto);
    const v = await p.leer();
    assert.equal(v.estado.mascotas.length, 12);
    assert.match(v.envio.problema, /^El archivo de datos estaba dañado\..*nombre de la veterinaria/);
    assert.equal((await p.cambiar(conLocal)).envio.problema, null);
    assert.ok(p.consola.some((x) => x.includes('dañado')));
  }
});

test('si no se puede guardar, no manda y lo dice', async (t) => {
  let lleno = false;
  const p = await abrir(t, { alGuardar: () => { if (lleno) throw new Error('lleno'); } });
  await p.cambiar(conTurno());
  lleno = true;
  await p.pasar(15 * SEGUNDO);
  assert.equal(falso.pedidos.length, 0);
  assert.match((await p.leer()).envio.problema, /No se pudo guardar/);
  lleno = false;
  await p.revisar();
  assert.equal(falso.pedidos.length, 1);
  assert.equal((await p.leer()).envio.problema, null);
});

test('si el disco falla justo al terminar un envío, lo vuelve a guardar solo', async (t) => {
  let lleno = false;
  const enviarSinDisco = async () => {
    const p = await abrir(t, { alGuardar: () => { if (lleno) throw new Error('lleno'); } });
    await p.cambiar(conTurno());
    falso.respuestas.push(() => { lleno = true; return aceptar('wamid.1'); });
    await p.pasar(15 * SEGUNDO);
    assert.equal(p.archivo().envios[0].estado, 'enviando');
    return p;
  };
  const p = await enviarSinDisco();
  await p.pasar(SEGUNDO);
  assert.match((await p.leer()).envio.problema, /No se pudo guardar/);
  lleno = false;
  await p.pasar(SEGUNDO);
  assert.deepEqual([p.archivo().envios[0].estado, (await p.leer()).envio.problema, falso.pedidos.length], ['aceptado', null, 1]);

  // Y si se cierra antes de la próxima pasada, prueba una última vez.
  const q = await enviarSinDisco();
  lleno = false;
  await q.cerrar();
  assert.equal(q.archivo().envios[0].estado, 'aceptado');
});

test('no se abren dos programas a la vez ni se tocan los datos del primero', async (t) => {
  const p = await abrir(t);
  const otro = crearPrograma({
    config: CONFIG, raiz: RAIZ, carpetaDatos: path.join(p.carpeta, 'otra'), reloj: () => AHORA, escribir: () => {}, puertos: { app: p.puerto, webhook: 0 }, cadaMs: 0,
  });
  await assert.rejects(otro.iniciar(), { code: 'EADDRINUSE' });
  assert.equal(fs.existsSync(path.join(p.carpeta, 'otra')), false);
});

test('al cerrar espera el envío en curso', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  let soltar;
  const llego = new Promise((listo) => {
    falso.respuestas.push(() => { listo(); return new Promise((r) => { soltar = () => r(aceptar('wamid.1')); }); });
  });
  const enviando = p.pasar(15 * SEGUNDO);
  await llego;
  let cerrado = false;
  const cierre = p.cerrar().then(() => { cerrado = true; });
  await new Promise((listo) => { setTimeout(listo, 30); });
  assert.equal(cerrado, false);
  soltar();
  await Promise.all([cierre, enviando]);
  assert.deepEqual(p.archivo().envios.map((e) => e.estado), ['aceptado']);
});

test('al cambiar el día renueva los ejemplos y conserva el local y lo cargado', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno({ fecha: '2026-12-29' }));
  p.hora = new Date(2026, 11, 28, 10, 0);
  const v = await p.leer();
  assert.equal(v.estado.local, 'Veterinaria Prueba');
  assert.equal(turnoDe(v).hora, '12:00');
  assert.ok(Core.turnosDelDia(v.estado, '2026-12-28').length >= 5);
  assert.equal(v.envio.envios['turno:t14'].estado, 'espera');
});

// ---------- Configuración y plantillas ----------

test('leerConfig: simulado por defecto y qué falta en meta', () => {
  const base = 'MODO=meta\nMETA_TOKEN=abc\nMETA_PHONE_NUMBER_ID=123\n';
  assert.deepEqual([Meta.leerConfig('').modo, Meta.leerConfig('').problema, Meta.leerConfig('').desde, Meta.leerConfig('').hasta], ['simulado', null, 9, 20]);
  assert.equal(Meta.leerConfig(fs.readFileSync(path.join(RAIZ, '.env.example'), 'utf8')).problema, null);
  assert.deepEqual([Meta.leerConfig(`\ufeff${base}`).modo, Meta.leerConfig(base).problema], ['meta', null]);
  assert.match(Meta.leerConfig('MODO=meta').problema, /META_TOKEN y META_PHONE_NUMBER_ID/);
  for (const mal of ['MODO=otro', `${base}HORA_DESDE=20\nHORA_HASTA=9`, `${base}HORA_HASTA=25`, `${base}HORA_DESDE=x`, `${base}META_TOKEN="a b"`, `${base}META_PHONE_NUMBER_ID=../x`]) {
    assert.ok(Meta.leerConfig(mal).problema, mal);
  }
});

test('con la configuración incompleta no se manda nada', async (t) => {
  const p = await abrir(t, { config: { ...Meta.leerConfig('MODO=meta') } });
  const v = await p.cambiar(conTurno());
  assert.match(v.envio.problema, /Falta META_TOKEN/);
  await p.pasar(60 * SEGUNDO);
  assert.equal(falso.pedidos.length, 0);
});

test('los parámetros no llevan saltos de línea ni van vacíos', () => {
  assert.equal(Meta.sanear(' Ana \n\t  María\u2028Paz '), 'Ana María Paz');
  for (const vacio of ['', ' \n ', null, undefined]) assert.equal(Meta.sanear(vacio), '-');
  assert.equal([...Meta.sanear('ñ'.repeat(5000))].length, 200);
});

test('la plantilla de antiparasitarios dice la fecha sin hablar de plazos', () => {
  assert.equal(Plantillas.PLANTILLAS.preventivo.texto, 'Hola, {{1}}. Te escribimos de {{2}}. Según nuestra agenda, la fecha para {{3}} de {{4}} es el {{5}}. '
    + 'Cualquier duda, respondé este mensaje.');
});

test('las plantillas tienen tantos ejemplos como datos y no empiezan ni terminan con uno', () => {
  const e = conVenta({ producto: '' })(conTurno()(Ejemplos.crear(AHORA)));
  for (const [tipo, id] of [['turno', 't14'], ['preventivo', 'v1']]) {
    const p = Plantillas.PLANTILLAS[tipo];
    const cuantos = p.texto.match(/\{\{\d\}\}/g).length;
    assert.equal(p.ejemplo.length, cuantos);
    assert.equal(Plantillas.mensajeDe(e, tipo, id).parametros.length, cuantos);
    assert.doesNotMatch(p.texto, /^\{\{|\}\}$/);
  }
});

test('plantillas crear y estado', async () => {
  const correr = async (accion, ...respuestas) => {
    falso.pedidos.length = 0;
    falso.respuestas.splice(0, Infinity, ...respuestas);
    const dicho = [];
    const bien = await Plantillas.ejecutar(accion, { config: CONFIG, base: falso.url, escribir: (x) => dicho.push(x) });
    return { bien, dicho: dicho.join('\n') };
  };
  const ya = { codigo: 200, cuerpo: { data: [{ name: 'recordatorio_turno', language: 'es_AR', status: 'APPROVED', category: 'MARKETING' }] } };
  let r = await correr('crear', ya, { codigo: 200, cuerpo: { id: '1', status: 'PENDING' } });
  assert.equal(r.bien, true);
  assert.deepEqual(falso.pedidos.map((x) => x.metodo), ['GET', 'POST']);
  assert.ok(falso.pedidos.every((x) => x.ruta.startsWith('/v27.0/222/message_templates')));
  assert.deepEqual(falso.pedidos[1].cuerpo, Plantillas.definicion(Plantillas.PLANTILLAS.preventivo));
  assert.match(r.dicho, /recordatorio_turno: aprobada\.\n.*marketing/);
  r = await correr('estado', ya);
  assert.equal(falso.pedidos.length, 1);
  assert.match(r.dicho, /todavía no existe/);
  r = await correr('crear', rechazar(190, 401));
  assert.deepEqual([r.bien, r.dicho.includes(TOKEN)], [false, false]);
  assert.equal((await correr('otra')).bien, false);
});
