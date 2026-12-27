'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHmac } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const Core = require('../js/core.js');
const Ejemplos = require('../js/ejemplos.js');
const Envios = require('../servidor/envios.js');
const Meta = require('../servidor/meta.js');
const Copias = require('../servidor/copias.js');
const Usuarios = require('../servidor/usuarios.js');
const { abrirBase, DatosIlegibles } = require('../servidor/base.js');
const { crearPrograma } = require('../servidor/servidor.js');

const RAIZ = path.join(__dirname, '..');
// Lunes 4 de enero de 2027, 10:00.
const AHORA = new Date(2027, 0, 4, 10, 0);
const MARTES = '2027-01-05';
const TEL = '11 5555-1234';
const NUMERO = '5491155551234';
const CLAVE = 'frase larga de prueba';
const SECRETO = 'secreto-de-la-app';
const MINUTO = 60 * 1000;
const DIA = 24 * 60 * MINUTO;

const CONFIG = {
  uso: 'produccion', usoElegido: true, modo: 'meta', token: 'TOKEN', telefonoId: '111', secreto: SECRETO, palabra: 'palabra', desde: 9, hasta: 20,
  tope: 50, direccion: '', copiaCarpeta: '', copiaClave: '', problema: null,
};

// Al terminar cada prueba, primero se cierra todo y después se borran las carpetas.
const pendientes = new WeakMap();

function alTerminar(t, hacer) {
  if (!pendientes.has(t)) {
    pendientes.set(t, []);
    t.after(async () => { for (const f of pendientes.get(t).reverse()) await f(); });
  }
  pendientes.get(t).push(hacer);
}

function temporal(t) {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'mascota-'));
  alTerminar(t, () => fs.rmSync(carpeta, { recursive: true, force: true, maxRetries: 3 }));
  return carpeta;
}

// Un programa de producción con una usuaria ya creada. Meta es una función: nunca se llama a la verdadera.
async function abrir(t, { config = {}, ahora = AHORA, carpeta = temporal(t), entrar = true, ...resto } = {}) {
  const p = { hora: ahora, consola: [], pedidos: [], respuestas: [], carpeta, cookie: '' };
  const meta = async (url, { body }) => {
    p.pedidos.push(JSON.parse(body));
    const cuerpo = p.respuestas.shift() || { messages: [{ id: `wamid.${p.pedidos.length}` }] };
    return new Response(JSON.stringify(cuerpo), { status: cuerpo.error ? 400 : 200 });
  };
  const programa = crearPrograma({
    config: { ...CONFIG, ...config }, raiz: RAIZ, carpetaDatos: carpeta, base: 'http://meta.test', fetch: meta, reloj: () => new Date(p.hora),
    escribir: (x) => p.consola.push(x), puertos: { app: 0, webhook: 0 }, cadaMs: 0, ...resto,
  });
  const puertos = await programa.iniciar();
  let abierto = true;
  p.cerrar = async () => { if (abierto) { abierto = false; await programa.detener(); } };
  alTerminar(t, p.cerrar);
  p.app = `http://127.0.0.1:${puertos.app}`;
  p.usuarios = async (accion, usuario, clave = CLAVE) => {
    const base = abrirBase(path.join(carpeta, 'veterinaria.db'));
    try {
      return await Usuarios.ejecutar(base, accion, usuario, async () => clave, new Date(p.hora));
    } finally {
      base.cerrar();
    }
  };
  p.pedir = (ruta, { cuerpo, headers = {}, ...opciones } = {}) => fetch(p.app + ruta, {
    redirect: 'manual', ...opciones, ...(cuerpo !== undefined && { method: 'POST', body: JSON.stringify(cuerpo) }),
    headers: { ...(cuerpo !== undefined && { 'content-type': 'application/json' }), ...(p.cookie && { cookie: p.cookie }), ...headers },
  });
  p.entrar = async (usuario = 'ana', clave = CLAVE, headers) => {
    const r = await p.pedir('/api/entrar', { cuerpo: { usuario, clave }, headers });
    if (r.ok) [p.cookie] = r.headers.get('set-cookie').split(';');
    return r;
  };
  p.pasar = async (ms) => { p.hora = new Date(p.hora.getTime() + ms); await programa.revisar(); };
  p.leer = async () => (await p.pedir('/api/estado')).json();
  p.cambiar = async (cambio, extra = {}) => {
    const { rev, estado } = await p.leer();
    const r = await p.pedir('/api/cambios', { cuerpo: { rev, cambios: Core.diferencias(estado, cambio(estado)), ...extra } });
    assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
    return p.leer();
  };
  let n = 0;
  p.escribe = (body, de = NUMERO) => {
    const texto = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '2', changes: [{ field: 'messages', value: {
      messages: [{ id: `m${n += 1}`, from: de, type: 'text', text: { body } }] } }] }] });
    const firma = `sha256=${createHmac('sha256', SECRETO).update(texto).digest('hex')}`;
    return fetch(`http://127.0.0.1:${puertos.webhook}/webhook`, { method: 'POST', headers: { 'x-hub-signature-256': firma }, body: texto });
  };
  if (entrar) {
    if (!(await p.usuarios('listar')).texto.includes('ana')) await p.usuarios('crear', 'ana');
    assert.equal((await p.entrar()).status, 200);
  }
  return p;
}

const bien = (r) => { assert.equal(r.ok, true, JSON.stringify(r.errores)); return r.estado; };
const conTurno = (cambios = {}) => (e) => bien(Core.crearTurno({ ...e, local: 'Veterinaria Prueba' }, {
  dueno: 'Ana Pérez', telefono: TEL, mascota: 'Fido', motivo: 'Control', fecha: MARTES, hora: '12:00', permiso: 'acepta', ...cambios,
}, AHORA));

// ---------- Datos ----------

test('producción arranca vacía y al cambiar el día no aparece nada inventado', async (t) => {
  const p = await abrir(t);
  let v = await p.leer();
  assert.deepEqual([v.programa.uso, v.programa.usuario, v.estado.mascotas, v.estado.turnos], ['produccion', 'ana', [], []]);
  const { estado } = await p.cambiar(conTurno({ fecha: '2027-01-20' }));
  await p.pasar(3 * DIA);
  v = await p.leer();
  assert.deepEqual(v.estado, estado);
});

test('lo guardado vuelve igual al reabrir', async (t) => {
  const p = await abrir(t);
  const antes = (await p.cambiar(conTurno())).estado;
  await p.cerrar();
  const q = await abrir(t, { carpeta: p.carpeta });
  assert.deepEqual((await q.leer()).estado, antes);
});

test('si la base está dañada, producción no abre ni la toca; la demo la aparta', async (t) => {
  for (const uso of ['produccion', 'demo']) {
    const carpeta = temporal(t);
    const archivo = path.join(carpeta, uso === 'demo' ? 'demo.db' : 'veterinaria.db');
    fs.writeFileSync(archivo, 'esto no es una base de datos'.repeat(100));
    if (uso === 'produccion') {
      await assert.rejects(abrir(t, { carpeta, entrar: false }), DatosIlegibles);
      assert.deepEqual(fs.readdirSync(carpeta), ['veterinaria.db']);
    } else {
      const p = await abrir(t, { carpeta, config: { uso }, entrar: false });
      assert.match((await p.leer()).envio.problema, /dañado/);
      assert.ok(fs.readdirSync(carpeta).some((x) => x.startsWith('demo-roto-')));
    }
  }
});

test('un dato inválido adentro de una base sana también frena', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  await p.cerrar();
  const base = abrirBase(path.join(p.carpeta, 'veterinaria.db'));
  base.sql("UPDATE turnos SET datos = '{\"id\":\"t1\"}'").run();
  base.cerrar();
  await assert.rejects(abrir(t, { carpeta: p.carpeta, entrar: false }), DatosIlegibles);
});

test('sin USO, no abre la demo encima de datos reales', async (t) => {
  const carpeta = temporal(t);
  fs.writeFileSync(path.join(carpeta, 'veterinaria.db'), '');
  await assert.rejects(abrir(t, { carpeta, config: { uso: 'demo', usoElegido: false }, entrar: false }), /USO=produccion/);
});

test('la demo pasa sola los datos de estado.json', async (t) => {
  const carpeta = temporal(t);
  const d = Envios.crearDatos(AHORA, 'sal');
  const { novedades, uso, ...viejo } = { ...d, version: 2, estado: conTurno()(d.estado) };
  fs.writeFileSync(path.join(carpeta, 'estado.json'), JSON.stringify(viejo));
  const p = await abrir(t, { carpeta, config: { uso: 'demo' }, entrar: false });
  const v = await p.leer();
  assert.ok(v.estado.mascotas.some((m) => m.nombre === 'Fido'));
  assert.equal(v.envio.problema, null);
  assert.deepEqual(fs.readdirSync(carpeta).map((x) => x.replace(/\d{5,}/, 'N')).sort(), ['demo.db', 'estado-importado-N.json']);
});

test('una falla al guardar no deja nada a medias', (t) => {
  let falla = false;
  const base = abrirBase(path.join(temporal(t), 'x.db'), { alGuardar: () => { if (falla) throw new Error('lleno'); } });
  const a = Envios.crearDatos(AHORA, 'sal', 'produccion');
  base.guardar(null, a);
  falla = true;
  assert.throws(() => base.guardar(a, { ...a, estado: conTurno()(a.estado) }));
  assert.deepEqual(base.leer(), a);
  base.cerrar();
});

test('lo de hace más de un año se archiva, se puede consultar y no se reutiliza su número', async (t) => {
  const p = await abrir(t, { ahora: new Date(2025, 6, 1, 10) });
  await p.cambiar((e) => bien(Core.crearTurno({ ...e, local: 'X' }, {
    dueno: 'Ana Pérez', telefono: TEL, mascota: 'Fido', motivo: 'Control', fecha: '2025-07-02', hora: '12:00', permiso: 'acepta' }, p.hora)));
  await p.cerrar();
  const q = await abrir(t, { carpeta: p.carpeta });
  assert.equal((await q.leer()).estado.turnos.length, 1); // el último se queda: guarda el número
  await q.cambiar(conTurno());
  await q.pasar(DIA);
  const v = await q.leer();
  assert.deepEqual(v.estado.turnos.map((x) => x.id), ['t2']);
  const h = await (await q.pedir('/api/historial?mascota=m1')).json();
  assert.deepEqual([h.turnos.map((x) => x.fecha), h.preventivos], [['2025-07-02'], []]);
  // Al borrar a la persona también se va lo archivado.
  await q.cambiar((e) => bien(Core.borrarCliente(e, 'm1')), { olvidar: true });
  const base = abrirBase(path.join(q.carpeta, 'veterinaria.db'));
  assert.equal(base.sql('SELECT count(*) AS n FROM turnos').get().n, 0);
  base.cerrar();
});

test('borrar a un cliente no deja su nombre, su número ni lo que escribió en el archivo', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  await p.pasar(15 * 1000);
  await p.escribe('Necesito hablar con alguien');
  await p.escribe('otra cosa', '5491199990000');
  await p.cambiar((e) => bien(Core.borrarCliente(e, 'm1')), { olvidar: true });
  const v = await p.leer();
  assert.deepEqual([v.estado.mascotas, v.estado.permisos, v.envio.mensajes.length, v.envio.novedades], [[], [], 1, []]);
  await p.cerrar();
  const crudo = fs.readFileSync(path.join(p.carpeta, 'veterinaria.db'), 'latin1');
  for (const suyo of ['Fido', '5555-1234', NUMERO, 'Necesito hablar', 'Ana P']) assert.equal(crudo.includes(suyo), false, suyo);
});

test('los ejemplos no entran en producción, y el registro dice quién cambió qué sin datos personales', async (t) => {
  const p = await abrir(t);
  const { rev } = await p.leer();
  const [ejemplo] = Ejemplos.crear(AHORA).mascotas;
  assert.equal((await p.pedir('/api/cambios', { cuerpo: { rev, cambios: { poner: { mascotas: [ejemplo] } } } })).status, 400);
  await p.cambiar(conTurno());
  const base = abrirBase(path.join(p.carpeta, 'veterinaria.db'));
  assert.deepEqual(base.sql('SELECT usuario, que FROM registro').all().map((x) => ({ ...x })), [{ usuario: 'ana', que: 'm1 t1 permiso ajustes' }]);
  base.cerrar();
});

// ---------- Acceso ----------

test('sin entrar no se ve ni se cambia nada', async (t) => {
  const p = await abrir(t, { entrar: false });
  for (const [ruta, cuerpo] of [['/api/estado'], ['/api/historial?mascota=m1'], ['/api/cambios', {}], ['/api/visto', { id: 'x' }], ['/api/clave', {}], ['/api/otra']]) {
    assert.equal((await p.pedir(ruta, { cuerpo })).status, 401, ruta);
  }
  assert.equal((await p.pedir('/api/estado', { headers: { cookie: 'sesion=inventada' } })).status, 401);
  const inicio = await p.pedir('/');
  assert.deepEqual([inicio.status, inicio.headers.get('location')], [302, '/entrar.html']);
  assert.equal((await p.pedir('/entrar.html')).status, 200);
  assert.deepEqual(await (await p.pedir('/salud')).json(), { ok: true });
  // Sin usuarios creados, dice qué falta.
  assert.equal((await p.entrar()).status, 403);
});

test('entrar, salir y cambiar la contraseña', async (t) => {
  const p = await abrir(t);
  const inicio = await p.pedir('/');
  assert.equal(inicio.status, 200);
  assert.match(await inicio.text(), /<html data-programa="produccion"/);
  assert.equal((await p.pedir('/entrar.html')).headers.get('location'), '/');

  const otra = p.cookie; // la misma persona, en otro dispositivo
  await p.entrar(' ANA ');
  assert.notEqual(p.cookie, otra);
  const clave = async (actual, nueva) => (await p.pedir('/api/clave', { cuerpo: { actual, nueva } })).status;
  assert.deepEqual([await clave('mala', 'otra frase larga'), await clave(CLAVE, 'corta'), await clave(CLAVE, 'otra frase larga')], [400, 400, 200]);
  assert.equal((await p.pedir('/api/estado')).status, 200);
  assert.equal((await p.pedir('/api/estado', { headers: { cookie: otra } })).status, 401); // el otro dispositivo queda afuera
  assert.equal((await p.entrar('ana', CLAVE)).status, 401);
  const vieja = p.cookie;
  assert.equal((await p.pedir('/api/salir', { cuerpo: {} })).status, 200);
  assert.equal((await p.pedir('/api/estado', { headers: { cookie: vieja } })).status, 401);
});

test('la sesión vence sin uso y tiene un máximo', async (t) => {
  const p = await abrir(t);
  const pedir = async () => (await p.pedir('/api/estado')).status;
  p.hora = new Date(p.hora.getTime() + 6 * DIA);
  assert.equal(await pedir(), 200);
  p.hora = new Date(p.hora.getTime() + 6 * DIA);
  assert.equal(await pedir(), 200);
  p.hora = new Date(p.hora.getTime() + 7 * DIA);
  assert.equal(await pedir(), 401);
  await p.entrar();
  for (let i = 0; i < 6; i++) { p.hora = new Date(p.hora.getTime() + 5 * DIA); await pedir(); }
  assert.equal(await pedir(), 401);
});

test('muchos intentos bloquean ese origen, también si son a la vez', async (t) => {
  const p = await abrir(t, { config: { direccion: 'https://turnos.ejemplo.test' }, entrar: false });
  await p.usuarios('crear', 'ana');
  const desde = (ip, clave = 'no es la clave') => p.entrar('ana', clave, { 'x-forwarded-for': `9.9.9.9, ${ip}` });
  for (let i = 0; i < 10; i++) assert.equal((await desde('1.1.1.1')).status, 401);
  assert.equal((await desde('1.1.1.1', CLAVE)).status, 429);
  const r = await desde('2.2.2.2', CLAVE); // el resto sigue entrando
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /^__Host-sesion=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
  p.hora = new Date(p.hora.getTime() + 16 * MINUTO);
  assert.equal((await desde('1.1.1.1', CLAVE)).status, 200);
  const juntos = await Promise.all(Array.from({ length: 30 }, () => desde('3.3.3.3')));
  assert.ok(juntos.filter((x) => x.status === 401).length <= 10);
});

test('usuarios: crear, repetir, clave débil y borrar cierra la sesión', async (t) => {
  const p = await abrir(t);
  assert.equal((await p.usuarios('crear', 'ana')).ok, false);
  assert.equal((await p.usuarios('crear', 'Ana Pérez')).ok, false);
  for (const mala of ['corta', 'aaaaaaaaaaaa', 'luis12345678']) assert.equal((await p.usuarios('crear', 'luis', mala)).ok, false, mala);
  assert.equal((await p.usuarios('crear', 'luis')).ok, true);
  assert.equal((await p.usuarios('borrar', 'ana')).ok, true);
  assert.equal((await p.pedir('/api/estado')).status, 401);
  const crudo = fs.readFileSync(path.join(p.carpeta, 'veterinaria.db'), 'latin1');
  assert.equal(crudo.includes(CLAVE), false);
  assert.equal(crudo.includes(p.cookie.split('=')[1]), false);
});

test('con dirección propia acepta ese origen y ninguno más', async (t) => {
  const p = await abrir(t, { config: { direccion: 'https://turnos.ejemplo.test' }, entrar: false });
  const con = async (origin) => (await p.pedir('/salud', { headers: { origin } })).status;
  assert.deepEqual([await con('https://turnos.ejemplo.test'), await con('http://turnos.ejemplo.test'), await con('https://malo.test')], [200, 403, 403]);
});

test('las cabeceras protegen la página, y si nada cambió responde 304', async (t) => {
  const p = await abrir(t);
  const pagina = await p.pedir('/');
  assert.match(pagina.headers.get('content-security-policy'), /default-src 'none'; script-src 'self'/);
  const html = await pagina.text();
  assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org)/); // nada de afuera
  assert.doesNotMatch(html, /\sstyle=|<style|\son\w+=|<script>/); // la política los bloquearía
  const uno = await p.pedir('/api/estado');
  const etag = uno.headers.get('etag');
  assert.equal((await p.pedir('/api/estado', { headers: { 'if-none-match': etag } })).status, 304);
  await p.cambiar(conTurno());
  assert.equal((await p.pedir('/api/estado', { headers: { 'if-none-match': etag } })).status, 200);
});

// ---------- Envíos ----------

test('en producción solo se escribe a quien aceptó, y la baja frena lo que venía', async (t) => {
  const p = await abrir(t);
  let v = await p.cambiar(conTurno({ permiso: undefined }));
  await p.pasar(MINUTO);
  assert.deepEqual([p.pedidos.length, v.envio.envios], [0, {}]);
  await p.cambiar((e) => bien(Core.registrarPermiso(e, TEL, 'acepta', 'mostrador', AHORA)));
  await p.pasar(MINUTO);
  await p.pasar(MINUTO);
  assert.equal(p.pedidos.length, 1);

  await p.cambiar(conTurno({ mascota: 'Uma', hora: '13:00', permiso: undefined }));
  for (const texto of ['No me escriban más', 'BAJA']) await p.escribe(texto);
  await p.pasar(MINUTO);
  await p.pasar(MINUTO);
  assert.equal(p.pedidos.length, 1);
  v = await p.leer();
  assert.deepEqual(v.estado.permisos, [{ id: NUMERO, estado: 'baja', cuando: '2027-01-04', origen: 'whatsapp' }]);
  assert.deepEqual(v.envio.novedades.map((x) => [x.tipo, x.item]), [['baja', 'turno:t1'], ['baja', 'turno:t1']]);
  assert.equal((await p.pedir('/api/visto', { cuerpo: { id: v.envio.novedades[0].id } })).status, 200);
  assert.equal((await p.leer()).envio.novedades.length, 1);
});

test('qué es una baja y qué no', () => {
  const datos = { ...Envios.crearDatos(AHORA, 'sal', 'produccion') };
  const da = (texto) => {
    const r = Envios.aplicarMensaje(datos, { id: 'm', de: NUMERO, contexto: '', tipo: 'texto', texto, cuando: null }, AHORA).datos;
    return Boolean(r.estado.permisos && r.estado.permisos.length);
  };
  for (const si of ['BAJA', 'baja.', 'Stop', 'Quiero darme de baja', 'no me manden más mensajes', 'No quiero recibir más avisos', 'dar de baja por favor',
    '¡BAJA!', 'Baja por favor', 'baja de los avisos', 'Dame de baja', 'deme de baja', 'Denme de baja por favor', 'Quiero la baja', '*BAJA*', '"Baja"', 'Hola, baja', 'No quiero que me escriban más',
    'no quiero que me manden mensajes']) assert.equal(da(si), true, si);
  for (const no of ['Cancelar', 'Está baja de peso', 'Tiene la presión baja', 'no puedo más', 'bajamos a las 5', 'No quiero cambiar el turno', 'Baja de peso, ¿es normal?', 'Baja un poco la fiebre, ¿lo llevo igual?',
    'No quiero que me manden a otra sucursal', 'Quiero que la vean']) assert.equal(da(no), false, no);
});

test('Meta avisa que la persona pidió la baja: queda anotada', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  p.respuestas.push({ error: { code: 131050 } });
  await p.pasar(MINUTO);
  await p.pasar(MINUTO);
  const v = await p.leer();
  assert.deepEqual([p.pedidos.length, v.estado.permisos[0].estado, v.envio.novedades.map((x) => x.tipo)], [1, 'baja', ['baja']]);
});

test('si la computadora estuvo apagada, avisa qué turnos quedaron sin recordatorio', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  await p.cerrar();
  const q = await abrir(t, { carpeta: p.carpeta, ahora: new Date(2027, 0, 5, 15, 0) });
  let v = await q.leer();
  assert.deepEqual(v.envio.novedades.map((x) => [x.tipo, x.item]), [['perdido', 'turno:t1']]);
  assert.equal(q.pedidos.length, 0);
  await q.cambiar((e) => bien(Core.marcarAsistencia(e, 't1', true, q.hora)));
  await q.pasar(MINUTO);
  assert.deepEqual((await q.leer()).envio.novedades, []);
});

test('un envío que falla y una respuesta quedan para resolver', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  await p.pasar(MINUTO);
  await p.escribe('3');
  await p.cambiar(conTurno({ mascota: 'Uma', hora: '13:00' }));
  p.respuestas.push({ error: { code: 131026 } });
  await p.pasar(MINUTO);
  await p.pasar(MINUTO);
  assert.deepEqual((await p.leer()).envio.novedades.map((x) => [x.tipo, x.item]), [['cancelo', 'turno:t1'], ['no_salio', 'turno:t2']]);
});

test('las vacunas aplicadas también se avisan', async (t) => {
  const p = await abrir(t);
  await p.cambiar((e) => bien(Core.registrarVacuna({ ...e, local: 'Veterinaria Prueba' }, {
    dueno: 'Ana Pérez', telefono: TEL, mascota: 'Fido', producto: 'Antirrábica', fecha: '2026-01-10', vence: '2027-01-10', permiso: 'acepta' }, AHORA)));
  await p.pasar(MINUTO);
  assert.equal(p.pedidos.length, 1);
  assert.deepEqual(p.pedidos[0].template.components[0].parameters.map((x) => x.text), ['Ana', 'Veterinaria Prueba', 'la vacuna antirrábica', 'Fido', '10 de enero']);
});

test('el tope diario se respeta', async (t) => {
  const p = await abrir(t, { config: { tope: 1 } });
  await p.cambiar(conTurno());
  await p.cambiar(conTurno({ mascota: 'Uma', hora: '13:00' }));
  for (let i = 0; i < 4; i++) await p.pasar(MINUTO);
  assert.equal(p.pedidos.length, 1);
  assert.match((await p.leer()).envio.problema, /tope de 1 /);
});

// ---------- Copias ----------

test('copia diaria, copia externa cifrada y vuelta atrás', async (t) => {
  const afuera = temporal(t);
  const config = { copiaCarpeta: afuera, copiaClave: 'una clave larga de copia' };
  const p = await abrir(t, { config });
  await p.cambiar(conTurno());
  await p.pasar(DIA);
  assert.deepEqual((await p.leer()).programa.copia, { problema: null, afuera: true });
  assert.deepEqual(fs.readdirSync(path.join(p.carpeta, 'copias')), ['mascota-2027-01-04.db', 'mascota-2027-01-05.db']);
  const cifrada = path.join(afuera, 'mascota-2027-01-05.db.cifrada');
  assert.equal(fs.readFileSync(cifrada, 'latin1').includes('Fido'), false);
  await p.cerrar();

  const base = path.join(p.carpeta, 'veterinaria.db');
  fs.writeFileSync(base, 'rota');
  assert.equal(Copias.restaurar(cifrada, base, 'otra clave cualquiera', AHORA).ok, false);
  assert.equal(fs.readFileSync(base, 'utf8'), 'rota');
  const r = Copias.restaurar(cifrada, base, config.copiaClave, AHORA);
  assert.match(r.texto, /Veterinaria Prueba.*1 mascotas.*antes-de-restaurar/);
  const q = await abrir(t, { carpeta: p.carpeta, ahora: p.hora });
  assert.equal((await q.leer()).estado.mascotas[0].nombre, 'Fido');
});

test('restaurar después de un corte: el diario no rompe la copia, y valen los usuarios de hoy', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  await p.pasar(DIA);
  assert.equal((await p.usuarios('crear', 'nueva')).ok, true);
  await p.cerrar();
  const base = path.join(p.carpeta, 'veterinaria.db');
  const copia = path.join(p.carpeta, 'copias', 'mascota-2027-01-05.db');
  // Un corte en mitad de una escritura deja el diario al lado de la base.
  const corte = `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1]); db.exec('PRAGMA cache_size = 5; BEGIN');
    const q = db.prepare('INSERT INTO vistos (id, datos) VALUES (?, ?)'); for (let i = 0; i < 4000; i++) q.run('x' + i, JSON.stringify('x'.repeat(200))); process.kill(process.pid, 'SIGKILL');`;
  spawnSync(process.execPath, ['-e', corte, base]);
  assert.equal(fs.existsSync(`${base}-journal`), true);
  assert.equal(Copias.restaurar(copia, base, '', AHORA).ok, true);
  assert.equal(fs.existsSync(`${base}-journal`), false);
  const sana = abrirBase(base);
  assert.equal(sana.leer().estado.mascotas.length, 1);
  assert.equal(sana.sql("SELECT COUNT(*) AS n FROM usuarios WHERE usuario = 'nueva'").get().n, 1);
  assert.equal(sana.sql('SELECT COUNT(*) AS n FROM sesiones').get().n, 0);
  sana.cerrar();
});

test('producción no empieza de cero si falta la base y hay copias', async (t) => {
  const p = await abrir(t);
  await p.cambiar(conTurno());
  await p.cerrar();
  const base = path.join(p.carpeta, 'veterinaria.db');
  fs.writeFileSync(base, '');
  await assert.rejects(abrir(t, { carpeta: p.carpeta }), /última copia/);
  fs.rmSync(base);
  await assert.rejects(abrir(t, { carpeta: p.carpeta }), /última copia/);
  assert.equal(fs.existsSync(base), false);
});

test('un id que se vuelve a usar no pisa lo archivado', (t) => {
  const base = abrirBase(path.join(temporal(t), 'x.db'));
  alTerminar(t, () => base.cerrar());
  const vacio = Envios.crearDatos(AHORA, 'sal', 'produccion');
  const con = (fecha) => ({ ...vacio, estado: { ...Core.crearTurno(vacio.estado, { dueno: 'Ana', telefono: TEL, mascota: 'Fido', motivo: 'Control', fecha, hora: '10:00' }, AHORA).estado } });
  const primero = con(MARTES);
  base.guardar(null, primero);
  const sinTurno = { ...primero, estado: { ...primero.estado, turnos: [] } };
  base.guardar(primero, sinTurno, { archivar: new Set(['t1']) });
  base.guardar(sinTurno, { ...sinTurno, estado: { ...sinTurno.estado, turnos: con('2027-01-06').estado.turnos } });
  assert.deepEqual(base.leer().estado.turnos.map((x) => [x.id, x.fecha]), [['t1', '2027-01-06']]);
  assert.deepEqual(base.historial('m1').turnos.map((x) => x.fecha), [MARTES]);
});

test('un corte mientras se enviaba queda en Para resolver, y cambiar el nombre no lo reenvía', () => {
  const vacio = Envios.crearDatos(AHORA, 'sal', 'demo');
  const datos = { ...vacio, estado: { ...Core.crearTurno({ ...vacio.estado, local: 'Vet', turnos: [] }, { dueno: 'Ana', telefono: TEL, mascota: 'Fido', motivo: 'Control', fecha: MARTES, hora: '10:00' }, AHORA).estado } };
  const reglas = { modo: 'meta', desde: 9, hasta: 20, bloqueados: [] };
  const enCola = Envios.sincronizar(datos, reglas, AHORA);
  assert.equal(enCola.envios.length, 1);
  const cortado = Envios.alArrancar({ ...enCola, envios: enCola.envios.map((e) => ({ ...e, estado: 'enviando' })) }, () => false, AHORA);
  assert.deepEqual([cortado.envios[0].estado, cortado.novedades.map((n) => n.tipo)], ['dudoso', ['dudoso']]);
  const [ultima] = cortado.estado.mascotas.slice(-1);
  const renombrado = { ...cortado, estado: Core.editarMascota(cortado.estado, ultima.id, { nombre: 'Fidel', especie: 'perro', dueno: 'Ana', telefono: TEL }).estado };
  assert.deepEqual(Envios.sincronizar(renombrado, reglas, AHORA).envios.map((e) => e.estado), ['dudoso']);
});

test('una copia externa que falla se avisa y no frena el programa', async (t) => {
  const p = await abrir(t, { config: { copiaCarpeta: path.join(os.tmpdir(), 'no-existe-esta-carpeta'), copiaClave: 'una clave larga de copia' } });
  const v = await p.cambiar(conTurno());
  assert.match(v.programa.copia.problema, /copia externa/);
  assert.equal(v.envio.problema, null);
});

test('se conservan 30 copias diarias y una por mes', (t) => {
  const carpeta = temporal(t);
  const copias = path.join(carpeta, 'copias');
  fs.mkdirSync(copias);
  for (let i = 1; i <= 500; i++) fs.writeFileSync(path.join(copias, `mascota-${Core.sumarDias('2027-01-04', -i)}.db`), '');
  const base = abrirBase(path.join(carpeta, 'x.db'));
  Copias.copiaDelDia(base, carpeta, { copiaCarpeta: '', copiaClave: '' }, AHORA);
  base.cerrar();
  const quedan = fs.readdirSync(copias);
  assert.ok(quedan.length >= 40 && quedan.length <= 43, String(quedan.length));
  assert.ok(quedan.includes('mascota-2026-03-01.db') && !quedan.includes('mascota-2026-03-02.db'));
});

// ---------- Configuración ----------

test('leerConfig: lo que impide abrir', () => {
  assert.deepEqual([Meta.leerConfig('').uso, Meta.leerConfig('').usoElegido, Meta.leerConfig('').grave], ['demo', false, null]);
  const bueno = Meta.leerConfig('USO=produccion\nDIRECCION=https://turnos.ejemplo.com/\nPUERTO_APP=9001\nPUERTO_WEBHOOK=9002\nTOPE_DIARIO=20\nZONA_HORARIA=America/Argentina/Cordoba');
  assert.deepEqual([bueno.grave, bueno.direccion, bueno.puertoApp, bueno.tope], [null, 'https://turnos.ejemplo.com', 9001, 20]);
  for (const mal of ['USO=prod', 'DIRECCION=https://x.com', 'USO=produccion\nDIRECCION=http://x.com', 'PUERTO_APP=8788', 'PUERTO_APP=abc', 'ZONA_HORARIA=Marte/Base']) {
    assert.ok(Meta.leerConfig(mal).grave, mal);
  }
  assert.ok(Meta.leerConfig('TOPE_DIARIO=0').problema);
});
