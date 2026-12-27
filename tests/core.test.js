'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const Core = require('../js/core.js');
const Ejemplos = require('../js/ejemplos.js');

// Sábado 26 de diciembre de 2026, 11:10.
const AHORA = new Date(2026, 11, 26, 11, 10);
const HOY = '2026-12-26';
const MANIANA = '2026-12-27';
const TEL = '11 5555-1234';
const NUMERO = '5491155551234';

function congelar(x) {
  if (x && typeof x === 'object') {
    Object.values(x).forEach(congelar);
    Object.freeze(x);
  }
  return x;
}

const mascota = (id, cambios = {}) => ({
  id, nombre: 'Tango', especie: 'perro', dueno: 'Ana Pérez', telefono: TEL,
  ejemplo: false, activa: true, telefonoMal: false, ...cambios,
});
const turno = (id, mascotaId, cambios = {}) => ({
  id, mascotaId, motivo: 'Consulta', fecha: MANIANA, hora: '10:00', estado: 'avisado', avisos: 1, notas: [], ...cambios,
});
const preventivo = (id, mascotaId, cambios = {}) => ({
  id, mascotaId, tipo: 'vacuna', producto: 'Antirrábica', vence: HOY, avisos: 0,
  venta: null, meses: null, vigente: true, ...cambios,
});
const venta = (id, mascotaId, fecha, meses, cambios = {}) => preventivo(id, mascotaId, {
  tipo: 'pipeta', producto: 'Pipeta 10 a 20 kg', venta: fecha, meses, vence: Core.sumarMeses(fecha, meses), ...cambios,
});

// Congelado en profundidad: en modo estricto, cualquier mutación hace fallar la prueba.
const estado = (cambios = {}) => congelar({
  version: 1, local: 'Veterinaria Prueba', telefonoPrueba: '', borrador: null,
  mascotas: [mascota('m1'), mascota('m2', { nombre: 'Uma', ejemplo: true, telefono: '' })],
  turnos: [turno('t1', 'm1')],
  preventivos: [],
  ...cambios,
});
const NUEVO = {
  dueno: 'Luis Vega', telefono: '11 4444-5678', mascota: 'Greta', motivo: 'Consulta', fecha: MANIANA, hora: '11:00',
};
const crear = (e, cambios = {}, ahora = AHORA) => Core.crearTurno(e, congelar({ ...NUEVO, ...cambios }), ahora);
const vender = (e, cambios = {}, ahora = AHORA) => Core.registrarVenta(e, congelar({
  mascotaId: 'm1', tipo: 'pipeta', producto: 'Pipeta 10 a 20 kg', meses: 1, fecha: Core.hoy(ahora), ...cambios,
}), ahora);
const responder = (e, respuesta, datos, id = 't1') => Core.registrarRespuesta(e, id, respuesta, datos, AHORA);
const avisar = (e, tipo, id, ahora = AHORA) => Core.marcarAvisado(e, tipo, id, ahora);
const campos = (r) => {
  assert.equal(r.ok, false);
  assert.equal('estado' in r, false);
  return Object.keys(r.errores).sort();
};

// ---------- Carga en el navegador ----------

test('como scripts clásicos solo agregan Core y Ejemplos', () => {
  const contexto = vm.createContext({});
  const antes = new Set(vm.runInContext('Object.getOwnPropertyNames(globalThis)', contexto));
  for (const archivo of ['core.js', 'ejemplos.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', archivo), 'utf8'), contexto);
  }
  const nuevos = vm.runInContext('Object.getOwnPropertyNames(globalThis)', contexto).filter((n) => !antes.has(n));
  assert.deepEqual([...nuevos].sort(), ['Core', 'Ejemplos']);
  assert.equal(vm.runInContext('Ejemplos.crear().mascotas.length', contexto), 12);
});

// La máquina de desarrollo no tiene horario de verano, así que toda la suite corre también en zonas que sí.
// Santiago además cambia la hora justo a la medianoche. Arrancan ya, en paralelo, y se esperan al final.
const zonas = process.env.ZONA_DE_PRUEBA ? [] : ['America/New_York', 'America/Santiago'].map((zona) => {
  const env = { ...process.env, TZ: zona, ZONA_DE_PRUEBA: zona };
  delete env.NODE_TEST_CONTEXT;
  const hijo = spawn(process.execPath, [__filename], { env });
  let salida = '';
  hijo.stdout.on('data', (x) => { salida += x; });
  hijo.stderr.on('data', (x) => { salida += x; });
  const fin = new Promise((listo) => {
    hijo.on('error', (error) => listo({ codigo: -1, salida: String(error) }));
    hijo.on('close', (codigo) => listo({ codigo, salida }));
  });
  return { zona, fin };
});

if (process.env.ZONA_DE_PRUEBA) {
  test('la zona horaria pedida está en uso', () => {
    assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, process.env.ZONA_DE_PRUEBA);
    assert.notEqual(new Date(2026, 0, 1).getTimezoneOffset(), new Date(2026, 6, 1).getTimezoneOffset());
  });
}

// ---------- Teléfonos ----------

test('normaliza los teléfonos argentinos del plan', () => {
  for (const t of ['11 5555-1234', '15 5555 1234', '5555-1234', '011 15 5555-1234', '+54 9 11 5555 1234',
    '54 11 5555 1234', '0054 9 11 5555-1234', '(011) 5555-1234', '+54 (11) 15-5555-1234', '9 11 5555 1234',
    '5491155551234', '\u202a+54 9 11 5555\u20111234\u202c', ' 11.5555.1234 ']) {
    assert.deepEqual(Core.normalizarTelefono(t), { ok: true, numero: NUMERO }, t);
  }
});

test('normaliza teléfonos del interior y de otros países', () => {
  const casos = {
    '0351 15 555-1234': '5493515551234',
    '351 555-1234': '5493515551234',
    '+54 351 555 1234': '5493515551234',
    '02954 15 55-1234': '5492954551234',
    '2954 551234': '5492954551234',
    '0221 15 555 1234': '5492215551234',
    '5411-5555': '5491154115555',
    '+598 99 123 456': '59899123456',
    '+34 612 34 56 78': '34612345678',
  };
  for (const [t, numero] of Object.entries(casos)) assert.deepEqual(Core.normalizarTelefono(t), { ok: true, numero }, t);
});

test('rechaza teléfonos inválidos', () => {
  for (const t of ['', '   ', null, undefined, 'hola', '123', '555-123', '11 5555-123', '11 5555-12345', '15 123456',
    '+', '++54 11 5555 1234', '11+5555 1234', '+1234567', '+1234567890123456', '+54 11 5555', '598 99 123 456',
    '0011 5555 1234', '41 5555 1234', '11 5555-1234 casa', {}, []]) {
    const r = Core.normalizarTelefono(t);
    assert.equal(r.ok, false, String(t));
    assert.ok(r.error);
  }
});

test('telefonoDestino: ejemplos al teléfono de prueba y motivos de falla', () => {
  assert.deepEqual(Core.telefonoDestino(estado(), 'm1'), { ok: true, numero: NUMERO });
  assert.deepEqual(Core.telefonoDestino(estado(), 'm2'), { ok: false, motivo: 'falta_prueba' });
  assert.deepEqual(Core.telefonoDestino(estado({ telefonoPrueba: TEL }), 'm2'), { ok: true, numero: NUMERO });
  assert.deepEqual(Core.telefonoDestino(estado({ telefonoPrueba: '12' }), 'm2'), { ok: false, motivo: 'invalido' });
  assert.deepEqual(Core.telefonoDestino(estado(), 'nadie'), { ok: false, motivo: 'invalido' });
  const con = (cambios) => Core.telefonoDestino(estado({ mascotas: [mascota('m1', cambios)] }), 'm1').motivo;
  assert.equal(con({ telefonoMal: true }), 'telefono_mal');
  assert.equal(con({ activa: false, telefonoMal: true }), 'inactiva');
  assert.equal(con({ telefono: '' }), 'invalido');
});

test('una mascota de ejemplo nunca usa un teléfono propio', () => {
  const e = estado({ telefonoPrueba: TEL, mascotas: [mascota('m1', { ejemplo: true, telefono: '11 9999-9999' })] });
  assert.equal(Core.telefonoDestino(e, 'm1').numero, NUMERO);
});

test('enlaceWhatsApp codifica el mensaje completo', () => {
  const mensaje = 'Hola & chau?\n1 Sí #ñ 🐶';
  const url = new URL(Core.enlaceWhatsApp(NUMERO, mensaje));
  assert.equal(url.origin + url.pathname, `https://wa.me/${NUMERO}`);
  assert.equal(url.searchParams.get('text'), mensaje);
  assert.doesNotThrow(() => Core.enlaceWhatsApp(NUMERO, 'cortado \ud83d'));
});

// ---------- Fechas ----------

test('fechas: fin de mes, de año y bisiestos', () => {
  assert.equal(Core.hoy(new Date(2026, 11, 31, 23, 59)), '2026-12-31');
  assert.equal(Core.hoy(new Date(2027, 0, 1, 0, 0)), '2027-01-01');
  assert.equal(Core.sumarDias('2026-12-31', 1), '2027-01-01');
  assert.equal(Core.sumarDias('2027-01-01', -1), '2026-12-31');
  assert.equal(Core.sumarDias('2026-02-28', 1), '2026-03-01');
  assert.equal(Core.sumarDias('2028-02-28', 1), '2028-02-29');
  assert.equal(Core.sumarDias('2026-04-30', 1), '2026-05-01');
  assert.equal(Core.diasEntre('2026-12-31', '2027-01-01'), 1);
  assert.equal(Core.diasEntre('2027-01-01', '2026-12-31'), -1);
  assert.equal(Core.diasEntre('2026-01-01', '2027-01-01'), 365);
  assert.equal(Core.fechaLarga(HOY), 'sábado 26 de diciembre');
  assert.equal(Core.fechaLarga('2027-01-01'), 'viernes 1 de enero');
});

test('sumar y restar días es coherente durante dos años', () => {
  for (let i = 0, f = '2026-01-01'; i < 730; i++, f = Core.sumarDias(f, 1)) {
    assert.equal(Core.diasEntre('2026-01-01', f), i);
    assert.equal(Core.sumarDias(f, -i), '2026-01-01');
  }
});

test('sumarMeses usa el último día si el mes es más corto', () => {
  const casos = [
    ['2027-01-31', 1, '2027-02-28'], ['2028-01-31', 1, '2028-02-29'], ['2027-01-31', 2, '2027-03-31'],
    ['2027-01-31', 3, '2027-04-30'], ['2028-02-29', 1, '2028-03-29'], ['2026-11-30', 3, '2027-02-28'],
    ['2026-12-26', 1, '2027-01-26'], ['2026-12-31', 2, '2027-02-28'], ['2027-02-28', 1, '2027-03-28'],
    ['2027-01-15', -1, '2026-12-15'], ['2027-05-31', -3, '2027-02-28'], ['2026-08-05', 0, '2026-08-05'],
  ];
  for (const [f, n, esperado] of casos) assert.equal(Core.sumarMeses(f, n), esperado, `${f} + ${n}`);
  assert.equal(Core.sumarMeses('2026-02-30', 1), '');
});

test('los cambios de hora no mueven los días', () => {
  // Cambios de hora de 2026 en Nueva York (marzo y noviembre) y Santiago (abril y septiembre).
  for (const f of ['2026-03-08', '2026-11-01', '2026-04-05', '2026-09-06']) {
    const [antes, despues] = [Core.sumarDias(f, -1), Core.sumarDias(f, 1)];
    assert.deepEqual([Core.diasEntre(antes, f), Core.diasEntre(f, despues), Core.diasEntre(antes, despues)], [1, 1, 2], f);
    assert.equal(Core.diasEntre(despues, antes), -2);
  }
});

test('yaPaso compara día y hora', () => {
  assert.equal(Core.yaPaso(HOY, '11:00', AHORA), true);
  assert.equal(Core.yaPaso(HOY, '11:30', AHORA), false);
  assert.equal(Core.yaPaso(HOY, '11:30', new Date(2026, 11, 26, 11, 30)), true);
  assert.equal(Core.yaPaso('2026-12-25', '18:30', AHORA), true);
  assert.equal(Core.yaPaso(MANIANA, '09:00', AHORA), false);
});

test('las fechas imposibles no rompen', () => {
  assert.equal(Core.sumarDias('2026-02-30', 1), '');
  assert.equal(Core.fechaLarga('cualquiera'), '');
  assert.ok(Number.isNaN(Core.diasEntre('', HOY)));
  assert.deepEqual(Core.horariosLibres(estado(), '2026-13-01', AHORA), []);
});

// ---------- Mensajes ----------

test('mensaje de turno', () => {
  const m = Core.mensajeTurno(estado(), 't1');
  for (const dato of ['Hola, Ana.', 'Veterinaria Prueba', 'Tango', 'domingo 27 de diciembre', '10:00', 'consulta']) {
    assert.ok(m.includes(dato), dato);
  }
  assert.ok(m.endsWith('1 Confirmo\n2 Cambiar horario\n3 Cancelar'));
  const r = Core.mensajeTurno(estado({ turnos: [turno('t1', 'm1', { estado: 'reprogramado' })] }), 't1');
  assert.ok(r.includes('nuevo horario'));
});

test('mensajes de preventivos y de hueco', () => {
  const p = (vence, cambios) => Core.mensajePreventivo(
    estado({ preventivos: [preventivo('p1', 'm1', { vence, ...cambios })] }), 'p1', AHORA);
  assert.ok(p('2026-12-20').includes('la vacuna antirrábica de Tango venció el 20 de diciembre'));
  assert.ok(p('2027-01-02').includes('vence el 2 de enero'));
  assert.ok(p(HOY).includes('vence hoy'));
  assert.ok(p(HOY).includes('coordinemos un turno'));
  const h = Core.mensajeHueco(estado(), 'm1', MANIANA, '10:00');
  for (const dato of ['Tango', 'domingo 27 de diciembre', '10:00', 'Veterinaria Prueba']) assert.ok(h.includes(dato), dato);
});

test('mensaje de una venta: mascota, producto, fecha y si le guardan otro', () => {
  const m = (cambios, ahora = AHORA) => Core.mensajePreventivo(
    estado({ preventivos: [venta('v1', 'm1', '2026-11-28', 1, cambios)] }), 'v1', ahora);
  assert.equal(m(), [
    'Hola, Ana. Te escribimos de Veterinaria Prueba.',
    'Según nuestra agenda, el plazo de la pipeta 10 a 20 kg de Tango se cumple el 28 de diciembre.',
    '¿Querés que te guardemos otra?',
  ].join('\n'));
  assert.ok(m({}, new Date(2026, 11, 28, 9)).includes('se cumple hoy'));
  assert.ok(m({}, new Date(2026, 11, 29, 9)).includes('se cumplió el 28 de diciembre'));
  assert.ok(m({ producto: '' }).includes('el plazo de la pipeta de Tango se cumple'));
  assert.ok(m({ producto: 'Marca X' }).includes('la pipeta de Tango (Marca X) se cumple'));
  const c = m({ tipo: 'desparasitacion', producto: 'Comprimido' });
  assert.ok(c.includes('del antiparasitario de Tango (Comprimido)') && c.endsWith('guardemos otro?'));
  // Una venta reemplazada ya no tiene nada que avisar.
  assert.equal(m({ vigente: false }), '');
});

test('ningún mensaje lleva emojis y los tratos se saludan completos', () => {
  const e = congelar(Ejemplos.crear(AHORA));
  const todos = [
    ...e.turnos.map((t) => Core.mensajeTurno(e, t.id)),
    ...e.preventivos.map((p) => Core.mensajePreventivo(e, p.id, AHORA)),
    ...e.mascotas.map((m) => Core.mensajeHueco(e, m.id, MANIANA, '10:00')),
  ].filter(Boolean);
  assert.ok(todos.length > 20);
  for (const m of todos) {
    assert.doesNotMatch(m, /\p{Extended_Pictographic}/u);
    assert.doesNotMatch(m, /undefined|null|NaN/);
  }
  const familia = estado({ mascotas: [mascota('m1', { dueno: 'Familia Gómez' })] });
  assert.ok(Core.mensajeTurno(familia, 't1').startsWith('Hola, Familia Gómez.'));
});

test('sin mensaje para cancelados, inactivas o ids inexistentes', () => {
  assert.equal(Core.mensajeTurno(estado({ turnos: [turno('t1', 'm1', { estado: 'cancelado' })] }), 't1'), '');
  const inactiva = estado({ mascotas: [mascota('m1', { activa: false })], preventivos: [preventivo('p1', 'm1')] });
  assert.equal(Core.mensajeTurno(inactiva, 't1'), '');
  assert.equal(Core.mensajePreventivo(inactiva, 'p1', AHORA), '');
  assert.equal(Core.mensajeHueco(inactiva, 'm1', MANIANA, '10:00'), '');
  assert.equal(Core.mensajeTurno(estado(), 'x'), '');
});

// ---------- Agenda ----------

test('HORARIOS de 09:00 a 18:30 cada media hora', () => {
  assert.equal(Core.HORARIOS.length, 20);
  assert.deepEqual([Core.HORARIOS[0], Core.HORARIOS[1], Core.HORARIOS.at(-1)], ['09:00', '09:30', '18:30']);
});

test('turnosDelDia ordena por hora con cancelados al final', () => {
  const e = estado({ turnos: [
    turno('a', 'm1', { hora: '12:00' }), turno('b', 'm1', { hora: '09:00', estado: 'cancelado' }),
    turno('c', 'm1', { hora: '10:00' }), turno('d', 'm1', { fecha: HOY }),
  ] });
  assert.deepEqual(Core.turnosDelDia(e, MANIANA).map((t) => t.id), ['c', 'a', 'b']);
});

test('horariosLibres saca ocupados y pasados', () => {
  assert.equal(Core.horariosLibres(estado(), MANIANA, AHORA).includes('10:00'), false);
  assert.equal(Core.horariosLibres(estado(), MANIANA, AHORA, 't1').includes('10:00'), true);
  assert.equal(Core.horariosLibres(estado(), HOY, AHORA)[0], '11:30');
  assert.equal(Core.horariosLibres(estado(), HOY, new Date(2026, 11, 26, 11, 30))[0], '12:00');
  assert.deepEqual(Core.horariosLibres(estado(), HOY, new Date(2026, 11, 26, 23, 59)), []);
  assert.deepEqual(Core.horariosLibres(estado(), '2026-12-25', AHORA), []);
});

test('sinAvisar trae pendientes y reprogramados de mascotas activas', () => {
  const e = estado({
    mascotas: [mascota('m1'), mascota('m3', { activa: false })],
    turnos: [
      turno('a', 'm1', { hora: '09:00', estado: 'pendiente', avisos: 0 }),
      turno('b', 'm1', { hora: '09:30', estado: 'reprogramado', avisos: 0 }),
      turno('c', 'm1', { hora: '10:00' }), turno('d', 'm1', { hora: '10:30', estado: 'confirmado' }),
      turno('e', 'm1', { hora: '11:00', estado: 'cancelado', avisos: 0 }),
      turno('f', 'm3', { hora: '11:30', estado: 'pendiente', avisos: 0 }),
    ],
  });
  assert.deepEqual(Core.sinAvisar(e, MANIANA).map((t) => t.id), ['a', 'b']);
});

// ---------- Crear turno ----------

test('crearTurno con mascota nueva', () => {
  const r = crear(estado(), { mascota: '  Greta ' });
  assert.equal(r.ok, true);
  const t = r.estado.turnos.find((x) => x.id === r.turnoId);
  assert.deepEqual(t, { id: r.turnoId, mascotaId: 'm3', motivo: 'Consulta', fecha: MANIANA, hora: '11:00', estado: 'pendiente', avisos: 0, notas: [] });
  assert.deepEqual(r.estado.mascotas.at(-1), {
    id: 'm3', nombre: 'Greta', especie: 'otro', dueno: 'Luis Vega', telefono: '11 4444-5678', ejemplo: false, activa: true, telefonoMal: false,
  });
  assert.ok(Core.cargar(JSON.stringify(r.estado)));
});

test('crearTurno valida cada campo', () => {
  assert.deepEqual(campos(Core.crearTurno(estado(), {}, AHORA)), ['dueno', 'fecha', 'hora', 'mascota', 'motivo', 'telefono']);
  assert.deepEqual(campos(Core.crearTurno(estado(), undefined, AHORA)).length, 6);
  for (const campo of ['dueno', 'mascota', 'motivo', 'telefono', 'fecha', 'hora']) {
    assert.deepEqual(campos(crear(estado(), { [campo]: campo === 'fecha' || campo === 'hora' ? '' : '  ' })), [campo]);
  }
  assert.deepEqual(campos(crear(estado(), { telefono: '123' })), ['telefono']);
  assert.deepEqual(campos(crear(estado(), { fecha: '2026-12-25' })), ['fecha']);
  assert.deepEqual(campos(crear(estado(), { fecha: '2026-02-30' })), ['fecha']);
  assert.deepEqual(campos(crear(estado(), { hora: '10:15' })), ['hora']);
  assert.deepEqual(campos(crear(estado(), { fecha: HOY, hora: '11:00' })), ['hora']);
  assert.equal(crear(estado(), { fecha: HOY, hora: '11:30' }).ok, true);
});

test('no hay doble reserva, y un cancelado libera el horario', () => {
  assert.deepEqual(campos(crear(estado(), { hora: '10:00' })), ['hora']);
  const primero = crear(estado());
  assert.deepEqual(campos(crear(congelar(primero.estado), { mascota: 'Otra' })), ['hora']);
  const libre = responder(estado(), 'cancela').estado;
  assert.equal(crear(congelar(libre), { hora: '10:00' }).ok, true);
});

test('con una mascota de ejemplo no exige teléfono ni lo guarda', () => {
  const r = Core.crearTurno(estado(), { mascotaId: 'm2', telefono: '', motivo: 'Control', fecha: MANIANA, hora: '12:00' }, AHORA);
  assert.equal(r.ok, true);
  assert.equal(r.estado.turnos.at(-1).mascotaId, 'm2');
  const con = crear(estado(), { mascotaId: 'm2', mascota: 'Uma', dueno: 'Ana Pérez' });
  assert.equal(con.estado.mascotas.find((m) => m.id === 'm2').telefono, '');
  // Mismo nombre que un ejemplo pero sin elegirlo: es una mascota nueva y sí pide teléfono.
  assert.deepEqual(campos(crear(estado(), { mascota: 'Uma', telefono: '' })), ['telefono']);
});

test('reutiliza la misma mascota y teléfono aunque cambie la escritura', () => {
  const r = crear(estado(), { mascota: 'TANGO', telefono: '+54 9 11 5555 1234' });
  assert.equal(r.estado.mascotas.length, 2);
  assert.equal(r.estado.turnos.at(-1).mascotaId, 'm1');
  assert.equal(crear(estado(), { mascota: 'Tango' }).estado.mascotas.length, 3);
});

test('con mascotaId usa sus datos, actualiza el teléfono y descarta una elección vieja', () => {
  const base = { mascotaId: 'm1', motivo: 'Control', fecha: MANIANA, hora: '12:00' };
  assert.equal(Core.crearTurno(estado(), base, AHORA).estado.mascotas[0].telefono, TEL);
  const mal = estado({ mascotas: [mascota('m1', { telefonoMal: true })] });
  const nuevo = Core.crearTurno(mal, { ...base, telefono: '11 4444-5678' }, AHORA).estado.mascotas[0];
  assert.deepEqual([nuevo.telefono, nuevo.telefonoMal], ['11 4444-5678', false]);
  assert.equal(Core.crearTurno(mal, { ...base, telefono: TEL }, AHORA).estado.mascotas[0].telefonoMal, true);
  const otra = crear(estado(), { mascotaId: 'm1' });
  assert.equal(otra.estado.turnos.at(-1).mascotaId, 'm3');
});

test('al reutilizar una mascota propia actualiza el dueño', () => {
  const porTelefono = crear(estado(), { mascota: 'tango', telefono: '1155551234', dueno: ' Ana  Paz ' });
  assert.deepEqual(porTelefono.estado.mascotas, [mascota('m1', { dueno: 'Ana Paz' }), estado().mascotas[1]]);
  const base = { mascotaId: 'm1', motivo: 'Control', fecha: MANIANA, hora: '12:00' };
  const elegida = Core.crearTurno(estado(), { ...base, dueno: 'ana perez' }, AHORA);
  assert.deepEqual(elegida.estado.mascotas[0], mascota('m1', { dueno: 'ana perez' }));
  assert.deepEqual(Core.crearTurno(estado(), base, AHORA).estado.mascotas, estado().mascotas);
  // Los ejemplos no se tocan.
  const ejemplo = Core.crearTurno(estado(), { ...base, mascotaId: 'm2', dueno: 'ana perez' }, AHORA);
  assert.deepEqual(ejemplo.estado.mascotas, estado().mascotas);
});

test('entre dos mascotas con igual nombre y teléfono elige la activa', () => {
  const e = estado({ mascotas: [mascota('m1', { activa: false }), mascota('m3')], turnos: [] });
  const r = crear(e, { mascota: 'Tango', telefono: TEL });
  assert.equal(r.ok, true);
  assert.equal(r.estado.turnos[0].mascotaId, 'm3');
});

test('no da turnos a una mascota inactiva', () => {
  const e = estado({ mascotas: [mascota('m1', { activa: false })] });
  assert.deepEqual(campos(Core.crearTurno(e, { mascotaId: 'm1', motivo: 'Control', fecha: MANIANA, hora: '12:00' }, AHORA)), ['mascota']);
  assert.deepEqual(campos(crear(e, { mascota: 'Tango', telefono: TEL })), ['mascota']);
});

// ---------- Avisos ----------

test('marcarAvisado suma avisos y cambia el estado', () => {
  for (const [antes, despues] of [['pendiente', 'avisado'], ['reprogramado', 'avisado'], ['avisado', 'avisado'], ['confirmado', 'confirmado']]) {
    const r = avisar(estado({ turnos: [turno('t1', 'm1', { estado: antes })] }), 'turno', 't1');
    assert.deepEqual([r.estado.turnos[0].estado, r.estado.turnos[0].avisos], [despues, 2]);
  }
  const p = avisar(estado({ preventivos: [preventivo('p1', 'm1')] }), 'preventivo', 'p1');
  assert.equal(p.estado.preventivos[0].avisos, 1);
});

test('marcarAvisado rechaza cancelados, inactivas, teléfonos mal y desconocidos', () => {
  const e = (m, t) => estado({ mascotas: [mascota('m1', m)], turnos: [turno('t1', 'm1', t)], preventivos: [preventivo('p1', 'm1')] });
  assert.deepEqual(campos(avisar(e({}, { estado: 'cancelado' }), 'turno', 't1')), ['turno']);
  assert.deepEqual(campos(avisar(e({ activa: false }), 'turno', 't1')), ['mascota']);
  assert.deepEqual(campos(avisar(e({ activa: false }), 'preventivo', 'p1')), ['mascota']);
  assert.deepEqual(campos(avisar(e({ telefonoMal: true }), 'preventivo', 'p1')), ['telefono']);
  assert.deepEqual(campos(avisar(e(), 'turno', 'x')), ['turno']);
  assert.deepEqual(campos(avisar(e({}, { fecha: HOY, hora: '11:00' }), 'turno', 't1')), ['turno']);
  assert.deepEqual(campos(avisar(e({}, { fecha: '2026-12-25' }), 'turno', 't1')), ['turno']);
  assert.equal(avisar(e({}, { fecha: HOY, hora: '11:30' }), 'turno', 't1').ok, true);
  assert.deepEqual(campos(avisar(e(), 'otro', 't1')), ['tipo']);
  const vieja = estado({ preventivos: [venta('v1', 'm1', '2026-11-28', 1, { vigente: false })] });
  assert.deepEqual(campos(avisar(vieja, 'preventivo', 'v1')), ['preventivo']);
});

test('anularAviso descuenta un aviso que no llegó', () => {
  const con = (cambios) => Core.anularAviso(estado({ turnos: [turno('t1', 'm1', cambios)], preventivos: [preventivo('p1', 'm1', { avisos: 1 })] }), 'turno', 't1').turnos[0];
  for (const [antes, despues] of [[['avisado', 1], ['pendiente', 0]], [['avisado', 2], ['avisado', 1]], [['confirmado', 1], ['confirmado', 0]],
    [['reprogramado', 0], ['reprogramado', 0]]]) {
    const t = con({ estado: antes[0], avisos: antes[1] });
    assert.deepEqual([t.estado, t.avisos], despues);
  }
  const e = estado({ preventivos: [preventivo('p1', 'm1', { avisos: 1 })] });
  assert.equal(Core.anularAviso(e, 'preventivo', 'p1').preventivos[0].avisos, 0);
  assert.equal(Core.anularAviso(e, 'turno', 'x'), e);
});

// ---------- Respuestas ----------

test('cada respuesta cambia solo lo que tiene que cambiar', () => {
  const notas = [{ tipo: 'pregunta', texto: 'Consulta por el ayuno.' }];
  const lleno = estado({
    telefonoPrueba: '11 9999-0000',
    borrador: { mascotaId: 'm2', mascota: 'Uma', motivo: 'Control' },
    turnos: [turno('t1', 'm1', { notas, avisos: 2 }), turno('t2', 'm1', { hora: '12:00' }), turno('t3', 'm2', { hora: '15:00' })],
    preventivos: [preventivo('p1', 'm1', { avisos: 1 }), preventivo('p2', 'm2', { avisos: 1 }),
      venta('v1', 'm1', '2026-10-28', 1, { avisos: 1, vigente: false }), venta('v2', 'm1', '2026-11-28', 1)],
  });
  const casos = [
    ['confirma', null, { estado: 'confirmado' }],
    ['cancela', null, { estado: 'cancelado' }],
    ['reprograma', { fecha: '2026-12-28', hora: '09:00' }, { fecha: '2026-12-28', hora: '09:00', estado: 'reprogramado', avisos: 0 }],
    ['pregunta', { texto: 'A' }, { notas: [...notas, { tipo: 'pregunta', texto: 'A' }] }],
    ['llega_tarde', { texto: 'B' }, { notas: [...notas, { tipo: 'llega_tarde', texto: 'B' }] }],
    ['no_contesta', { texto: 'C' }, { notas: [...notas, { tipo: 'no_contesta', texto: 'C' }] }],
    ['numero_equivocado', null, { estado: 'pendiente', avisos: 0 }, { telefonoMal: true }, { estado: 'pendiente', avisos: 0 }],
    ['fallecio', null, { estado: 'cancelado' }, { activa: false }, { estado: 'cancelado' }],
  ];
  for (const [respuesta, datos, enTurno, enMascota = {}, enOtroTurno = {}] of casos) {
    const [t1, t2, t3] = lleno.turnos;
    const [p1, ...otros] = lleno.preventivos;
    assert.deepEqual(responder(lleno, respuesta, datos), {
      ok: true,
      estado: {
        ...lleno,
        mascotas: [{ ...lleno.mascotas[0], ...enMascota }, lleno.mascotas[1]],
        turnos: [{ ...t1, ...enTurno }, { ...t2, ...enOtroTurno }, t3],
        preventivos: [respuesta === 'numero_equivocado' ? { ...p1, avisos: 0 } : p1, ...otros],
      },
    }, respuesta);
  }
});

test('confirma y cancela', () => {
  assert.equal(responder(estado(), 'confirma').estado.turnos[0].estado, 'confirmado');
  const c = responder(estado(), 'cancela').estado;
  assert.equal(c.turnos[0].estado, 'cancelado');
  assert.ok(Core.horariosLibres(c, MANIANA, AHORA).includes('10:00'));
});

test('reprograma libera el horario anterior y permite volver a avisar', () => {
  const r = responder(estado(), 'reprograma', { fecha: '2026-12-28', hora: '09:00' });
  const t = r.estado.turnos[0];
  assert.deepEqual([t.fecha, t.hora, t.estado, t.avisos], ['2026-12-28', '09:00', 'reprogramado', 0]);
  assert.ok(Core.horariosLibres(r.estado, MANIANA, AHORA).includes('10:00'));
  assert.equal(Core.sinAvisar(r.estado, '2026-12-28').length, 1);
  assert.equal(responder(estado(), 'reprograma', { fecha: MANIANA, hora: '10:00' }).ok, true);
});

test('reprograma valida igual que crear', () => {
  const e = estado({ turnos: [turno('t1', 'm1'), turno('t2', 'm2', { hora: '11:00' })] });
  assert.deepEqual(campos(responder(e, 'reprograma', { fecha: MANIANA, hora: '11:00' })), ['hora']);
  assert.deepEqual(campos(responder(e, 'reprograma', { fecha: '2026-12-25', hora: '11:00' })), ['fecha']);
  assert.deepEqual(campos(responder(e, 'reprograma', { fecha: HOY, hora: '09:00' })), ['hora']);
  assert.deepEqual(campos(responder(e, 'reprograma')), ['fecha', 'hora']);
});

test('pregunta, llega_tarde y no_contesta solo dejan una nota', () => {
  for (const tipo of ['pregunta', 'llega_tarde', 'no_contesta']) {
    const t = responder(estado(), tipo, { texto: ' Una nota ' }).estado.turnos[0];
    assert.deepEqual([t.estado, t.avisos, t.notas], ['avisado', 1, [{ tipo, texto: 'Una nota' }]]);
    assert.ok(responder(estado(), tipo).estado.turnos[0].notas[0].texto);
  }
  const e = responder(estado(), 'no_contesta').estado;
  assert.equal(avisar(congelar(e), 'turno', 't1').estado.turnos[0].avisos, 2);
});

test('numero_equivocado frena los avisos hasta corregir', () => {
  const e = congelar(responder(estado(), 'numero_equivocado').estado);
  assert.deepEqual([e.turnos[0].estado, e.turnos[0].avisos, e.mascotas[0].telefonoMal], ['pendiente', 0, true]);
  assert.equal(Core.telefonoDestino(e, 'm1').motivo, 'telefono_mal');
  assert.deepEqual(campos(avisar(e, 'turno', 't1')), ['telefono']);
  assert.deepEqual(campos(Core.corregirTelefono(e, 'm1', '12')), ['telefono']);
  const c = Core.corregirTelefono(e, 'm1', '11 4444-5678').estado;
  assert.equal(Core.telefonoDestino(c, 'm1').numero, '5491144445678');
  assert.equal(avisar(c, 'turno', 't1').ok, true);
});

test('numero_equivocado marca todas las mascotas con el mismo destino', () => {
  const mascotas = [
    mascota('m1'), mascota('m2', { ejemplo: true, telefono: '' }), mascota('m3', { ejemplo: true, telefono: '' }),
    mascota('m4', { telefono: '+54 9 11 5555 1234' }), mascota('m5', { telefono: '11 4444-5678' }),
    mascota('m6', { telefono: '' }), mascota('m7', { telefono: '' }),
  ];
  const marcadas = (id) => responder(estado({ telefonoPrueba: TEL, mascotas, turnos: [turno('t1', id)] }), 'numero_equivocado')
    .estado.mascotas.filter((m) => m.telefonoMal).map((m) => m.id);
  assert.deepEqual(marcadas('m1'), ['m1', 'm4']);
  assert.deepEqual(marcadas('m2'), ['m2', 'm3']);
  // Sin un número válido no hay destino en común.
  assert.deepEqual(marcadas('m6'), ['m6']);
});

test('corregirTelefono rechaza el número equivocado y cambia todas las mascotas de esa persona', () => {
  // La última comparte el número pero es de otra persona: esa no se toca.
  const e = estado({ mascotas: [mascota('m1', { telefonoMal: true }), mascota('m3', { nombre: 'Uma', telefonoMal: true }),
    mascota('m4', { dueno: 'Luis Vega', telefonoMal: true })] });
  assert.deepEqual(campos(Core.corregirTelefono(e, 'm1', '+54 9 11 5555-1234')), ['telefono']);
  const r = Core.corregirTelefono(e, 'm1', '11 4444-5678').estado;
  const corregida = { telefono: '11 4444-5678', numerosMal: [NUMERO] };
  assert.deepEqual(r, { ...e, mascotas: [mascota('m1', corregida), mascota('m3', { nombre: 'Uma', ...corregida }), e.mascotas[2]] });
  // Si no estaba marcado, volver a escribirlo no es un error.
  assert.equal(Core.corregirTelefono(estado(), 'm1', TEL).ok, true);
});

test('corregir un ejemplo desmarca todos los ejemplos y ninguna propia', () => {
  const uma = (id, mal, cambios) => mascota(id, { ejemplo: true, telefono: '', telefonoMal: mal, ...cambios });
  const corregida = { numerosMal: ['5491199990000'] };
  const e = estado({
    telefonoPrueba: '11 9999-0000', mascotas: [mascota('m1', { telefonoMal: true }), uma('m2', true), uma('m3', true), uma('m4', false)],
  });
  assert.deepEqual(campos(Core.corregirTelefono(e, 'm2', '1199990000')), ['telefono']);
  assert.deepEqual(campos(Core.corregirTelefono(e, 'm2', TEL)), ['telefono']); // el de m1, también marcado
  assert.deepEqual(Core.corregirTelefono(e, 'm2', '11 4444-5678').estado, {
    ...e, telefonoPrueba: '11 4444-5678', mascotas: [e.mascotas[0], uma('m2', false, corregida), uma('m3', false, corregida), uma('m4', false)],
  });
});

test('corregir una mascota de ejemplo cambia el teléfono de prueba', () => {
  const e = estado({ telefonoPrueba: '11 9999-0000', turnos: [turno('t1', 'm2')] });
  const mal = congelar(responder(e, 'numero_equivocado').estado);
  const r = Core.corregirTelefono(mal, 'm2', TEL).estado;
  assert.equal(r.telefonoPrueba, TEL);
  assert.deepEqual([r.mascotas[1].telefono, r.mascotas[1].telefonoMal], ['', false]);
  assert.equal(Core.telefonoDestino(r, 'm2').numero, NUMERO);
  assert.deepEqual(campos(Core.corregirTelefono(e, 'x', TEL)), ['mascota']);
});

test('fallecio frena todo lo de esa mascota y nada más', () => {
  const e = estado({
    turnos: [
      turno('t1', 'm1'), turno('t2', 'm1', { fecha: '2027-01-04', estado: 'confirmado' }),
      turno('viejo', 'm1', { fecha: '2026-12-01', estado: 'confirmado' }), turno('ajeno', 'm2', { hora: '12:00' }),
    ],
    preventivos: [preventivo('p1', 'm1'), preventivo('p2', 'm2')],
  });
  const r = congelar(responder(e, 'fallecio').estado);
  assert.equal(r.mascotas[0].activa, false);
  assert.deepEqual(r.turnos.map((t) => t.estado), ['cancelado', 'cancelado', 'confirmado', 'avisado']);
  assert.deepEqual(Core.preventivos(r, null, AHORA).map((p) => p.id), ['p2']);
  assert.equal(Core.telefonoDestino(r, 'm1').motivo, 'inactiva');
  assert.equal(Core.mensajeTurno(r, 'viejo'), '');
  assert.deepEqual(campos(responder(r, 'confirma', null, 'viejo')), ['mascota']);
  assert.deepEqual(campos(Core.corregirTelefono(r, 'm1', TEL)), ['mascota']);
});

test('fallecio vacía el borrador solo si era de esa mascota', () => {
  const queda = (borrador) => responder(estado({ borrador }), 'fallecio').estado.borrador;
  assert.equal(queda({ mascotaId: 'm1', mascota: 'Tango' }), null);
  assert.equal(queda({ mascotaId: null, mascota: 'TANGO', telefono: '1155551234' }), null);
  for (const b of [{ mascotaId: 'm2', mascota: 'Uma' }, { mascotaId: null, mascota: 'Tango', telefono: '11 4444-5678' },
    { mascotaId: null, mascota: '', telefono: '' }]) assert.deepEqual(queda(b), b);
});

test('rechaza respuestas desconocidas, turnos cancelados e inexistentes', () => {
  for (const r of ['', 'otra', 'constructor', '__proto__', undefined, null]) assert.deepEqual(campos(responder(estado(), r)), ['respuesta']);
  const cancelado = estado({ turnos: [turno('t1', 'm1', { estado: 'cancelado' })] });
  for (const r of ['confirma', 'reprograma', 'pregunta', 'fallecio']) assert.deepEqual(campos(responder(cancelado, r)), ['turno']);
  assert.deepEqual(campos(responder(estado(), 'confirma', null, 'x')), ['turno']);
});

// ---------- Preventivos y candidatos ----------

test('preventivos: ventana, situación, orden y tipos', () => {
  const e = estado({
    turnos: [turno('t1', 'm2', { motivo: 'Vacunación' }), turno('t2', 'm1', { hora: '12:00', motivo: 'Peluquería' })],
    preventivos: [
      preventivo('lejos', 'm1', { vence: Core.sumarDias(HOY, 31) }), preventivo('borde', 'm1', { vence: Core.sumarDias(HOY, 30) }),
      preventivo('hoy', 'm1'), preventivo('vencida', 'm1', { vence: '2026-12-25' }),
      preventivo('conTurno', 'm2', { vence: '2026-12-01' }),
      venta('pipeta', 'm2', '2026-11-01', 1), venta('historial', 'm2', '2026-10-01', 1, { vigente: false }),
    ],
  });
  const v = Core.preventivos(e, ['vacuna'], AHORA);
  assert.deepEqual(v.map((p) => [p.id, p.dias, p.situacion]), [
    ['vencida', -1, 'vencida'], ['hoy', 0, 'proxima'], ['borde', 30, 'proxima'], ['conTurno', -25, 'con_turno'],
  ]);
  assert.equal(v[0].mascota.nombre, 'Tango');
  assert.deepEqual(Core.preventivos(e, ['pipeta', 'desparasitacion'], AHORA).map((p) => [p.id, p.situacion]), [['pipeta', 'vencida']]);
});

test('candidatosHueco: hasta 3, sin repetir ni ofrecer a quien no corresponde', () => {
  const ids = ['a', 'b', 'c', 'd', 'cancelo', 'conTurno', 'inactiva', 'mal'];
  const e = estado({
    mascotas: ids.map((id) => mascota(id, { nombre: id, activa: id !== 'inactiva', telefonoMal: id === 'mal' })),
    turnos: [turno('t1', 'cancelo', { estado: 'cancelado' }), turno('t2', 'conTurno', { hora: '12:00' }),
      turno('t3', 'a', { fecha: '2026-12-01' })],
    preventivos: [
      ...['cancelo', 'conTurno', 'inactiva', 'mal'].map((id) => preventivo('p' + id, id, { vence: '2026-11-01' })),
      preventivo('p1', 'd', { vence: '2027-01-10' }), preventivo('p2', 'a', { vence: '2026-12-25' }),
      venta('p3', 'a', '2026-11-26', 1), venta('p6', 'd', '2026-10-01', 1, { vigente: false }),
      preventivo('p4', 'b'), preventivo('p5', 'c', { vence: '2026-12-29' }),
    ],
  });
  const c = Core.candidatosHueco(e, MANIANA, '10:00', AHORA);
  assert.deepEqual(c, [
    { mascotaId: 'a', razon: 'Vacuna antirrábica: vencida hace 1 día' },
    { mascotaId: 'b', razon: 'Vacuna antirrábica: vence hoy' },
    { mascotaId: 'c', razon: 'Vacuna antirrábica: vence en 3 días' },
  ]);
  const soloVenta = estado({ preventivos: [venta('v1', 'm1', '2026-11-20', 1, { producto: 'NexGato' })], turnos: [] });
  assert.deepEqual(Core.candidatosHueco(soloVenta, MANIANA, '10:00', AHORA), [
    { mascotaId: 'm1', razon: 'Pipeta (NexGato): vencida hace 6 días' },
  ]);
  assert.deepEqual(Core.candidatosHueco(e, MANIANA, '12:00', AHORA), []);
  assert.deepEqual(Core.candidatosHueco(e, HOY, '09:00', AHORA), []);
});

test('un turno de hoy cuenta como futuro solo si su hora no pasó', () => {
  const con = (hora) => estado({
    turnos: [turno('t1', 'm1', { fecha: HOY, hora, motivo: 'Vacunación' })],
    preventivos: [preventivo('p1', 'm1', { vence: '2026-12-20' })],
  });
  assert.equal(Core.preventivos(con('09:00'), null, AHORA)[0].situacion, 'vencida');
  assert.equal(Core.preventivos(con('12:00'), null, AHORA)[0].situacion, 'con_turno');
  assert.equal(Core.candidatosHueco(con('09:00'), MANIANA, '10:00', AHORA).length, 1);
  assert.equal(Core.candidatosHueco(con('12:00'), MANIANA, '10:00', AHORA).length, 0);
});

// ---------- Antiparasitarios ----------

test('registrarVenta agrega la venta y no toca nada más', () => {
  const e = estado({ preventivos: [preventivo('p1', 'm1')], borrador: { dueno: 'x' } });
  const r = vender(e, { producto: '  Pipeta  10 a 20 kg ', meses: '2' });
  assert.deepEqual(r, {
    ok: true, mascotaId: 'm1', preventivoId: r.preventivoId, vigente: true,
    estado: { ...e, preventivos: [...e.preventivos, venta(r.preventivoId, 'm1', HOY, 2, { vence: '2027-02-26' })] },
  });
  assert.deepEqual(Core.cargar(JSON.stringify(r.estado)), r.estado);
  assert.equal(vender(estado(), { producto: undefined }).estado.preventivos[0].producto, '');
});

test('registrarVenta vence bien en fin de mes, bisiesto y cambio de año', () => {
  const casos = [
    [new Date(2027, 0, 31, 10), 1, '2027-02-28', '2027-02-25'], [new Date(2028, 0, 31, 10), 1, '2028-02-29', '2028-02-26'],
    [new Date(2028, 1, 29, 10), 3, '2028-05-29', '2028-05-26'], [new Date(2026, 11, 31, 23, 59), 1, '2027-01-31', '2027-01-28'],
    [new Date(2026, 10, 30, 0, 0), 3, '2027-02-28', '2027-02-25'], [new Date(2027, 1, 1, 10), 1, '2027-03-01', '2027-02-26'],
  ];
  for (const [ahora, meses, vence, aviso] of casos) {
    const p = vender(estado(), { meses }, ahora).estado.preventivos[0];
    assert.deepEqual([p.vence, Core.fechaAviso(p)], [vence, aviso]);
  }
  assert.equal(Core.fechaAviso(preventivo('p1', 'm1')), null);
  assert.deepEqual([[...Core.DURACIONES], Core.DIAS_ANTES], [[1, 2, 3], 3]);
});

test('registrarVenta valida cada campo', () => {
  assert.deepEqual(campos(Core.registrarVenta(estado(), {}, AHORA)), ['dueno', 'fecha', 'mascota', 'meses', 'telefono', 'tipo']);
  assert.equal(campos(Core.registrarVenta(estado(), undefined, AHORA)).length, 6);
  for (const tipo of ['', 'vacuna', 'constructor', undefined]) assert.deepEqual(campos(vender(estado(), { tipo })), ['tipo']);
  for (const meses of ['', 0, 4, 1.5, true, null, undefined]) assert.deepEqual(campos(vender(estado(), { meses })), ['meses']);
  for (const fecha of ['', '2026-02-30', MANIANA, '2026-09-25', '2020-01-01']) assert.deepEqual(campos(vender(estado(), { fecha })), ['fecha'], fecha);
  // Justo tres meses atrás todavía se acepta.
  assert.equal(vender(estado(), { fecha: '2026-09-26' }).ok, true);
  const inactiva = estado({ mascotas: [mascota('m1', { activa: false })] });
  assert.deepEqual(campos(vender(inactiva)), ['mascota']);
});

test('registrarVenta sigue la misma regla de mascotas que crearTurno', () => {
  const nueva = vender(estado(), { mascotaId: null, mascota: 'Greta', dueno: 'Luis Vega', telefono: '11 4444-5678' });
  assert.equal(nueva.mascotaId, 'm3');
  assert.deepEqual(nueva.estado.mascotas.at(-1), mascota('m3', { nombre: 'Greta', dueno: 'Luis Vega', telefono: '11 4444-5678', especie: 'otro' }));
  assert.deepEqual(campos(vender(estado(), { mascotaId: null, mascota: 'Greta', dueno: 'Luis Vega' })), ['telefono']);
  const ejemplo = vender(estado(), { mascotaId: 'm2', telefono: '11 4444-5678' });
  assert.deepEqual([ejemplo.mascotaId, ejemplo.estado.mascotas], ['m2', estado().mascotas]);
  const misma = vender(estado(), { mascotaId: null, mascota: 'tango', dueno: 'Ana Paz', telefono: '1155551234' });
  assert.deepEqual([misma.mascotaId, misma.estado.mascotas[0]], ['m1', mascota('m1', { dueno: 'Ana Paz' })]);
});

test('una venta nueva reemplaza solo a la vigente de esa mascota y ese tipo', () => {
  const e = estado({ preventivos: [
    venta('v1', 'm1', '2026-10-28', 1, { vigente: false, avisos: 1 }), venta('v2', 'm1', '2026-11-28', 1, { avisos: 1 }),
    venta('v3', 'm1', '2026-11-28', 1, { tipo: 'desparasitacion' }), venta('v4', 'm2', '2026-11-28', 1), preventivo('p1', 'm1'),
  ] });
  const antes = JSON.stringify(e);
  const r = vender(e, { meses: 3 });
  assert.deepEqual(r.estado.preventivos, [
    e.preventivos[0], { ...e.preventivos[1], vigente: false }, ...e.preventivos.slice(2), venta('v5', 'm1', HOY, 3),
  ]);
  // Deshacer es volver al estado previo, que tiene que quedar intacto.
  assert.equal(JSON.stringify(e), antes);
  assert.deepEqual(Core.antiparasitarios(r.estado, AHORA).map((p) => p.id).sort(), ['v3', 'v4', 'v5']);
  // Lo guardado antes, sin fecha de venta, también se reemplaza.
  const viejo = estado({ preventivos: [preventivo('p1', 'm1', { tipo: 'pipeta' })] });
  assert.deepEqual(vender(viejo).estado.preventivos.map((p) => p.vigente), [false, true]);
});

test('una venta más vieja que la vigente entra al historial; del mismo día, reemplaza', () => {
  const e = estado({ preventivos: [venta('v1', 'm1', '2026-12-10', 1, { avisos: 1 }), venta('v2', 'm2', '2026-12-20', 1)] });
  const vieja = vender(e, { fecha: '2026-12-09', meses: 3 });
  assert.equal(vieja.vigente, false);
  assert.deepEqual(vieja.estado.preventivos, [...e.preventivos, venta('v3', 'm1', '2026-12-09', 3, { vigente: false })]);
  const igual = vender(e, { fecha: '2026-12-10' });
  assert.equal(igual.vigente, true);
  assert.deepEqual(igual.estado.preventivos.map((p) => p.vigente), [false, true, true]);
  // De otro tipo no hay vigente con qué comparar.
  assert.equal(vender(e, { fecha: '2026-12-09', tipo: 'desparasitacion' }).vigente, true);
});

test('ventaVigente', () => {
  const e = estado({ preventivos: [
    venta('v1', 'm1', '2026-10-10', 1, { vigente: false }), venta('v2', 'm1', '2026-12-10', 1), preventivo('p1', 'm1'),
  ] });
  assert.deepEqual(Core.ventaVigente(e, 'm1', 'pipeta'), e.preventivos[1]);
  for (const [id, tipo] of [['m1', 'desparasitacion'], ['m2', 'pipeta'], ['m1', 'vacuna'], ['x', 'pipeta']]) {
    assert.equal(Core.ventaVigente(e, id, tipo), null);
  }
});

test('marcarTelefonoMal borra los avisos vigentes de todas las mascotas marcadas', () => {
  const e = estado({
    mascotas: [mascota('m1'), mascota('m3', { nombre: 'Uma' }), mascota('m4', { telefono: '11 4444-5678' })],
    preventivos: [preventivo('p1', 'm1', { avisos: 2 }), venta('v1', 'm3', '2026-11-28', 1, { avisos: 1 }),
      venta('v2', 'm3', '2026-10-28', 1, { avisos: 1, vigente: false }), venta('v3', 'm4', '2026-11-28', 1, { avisos: 1 })],
  });
  const [p1, v1, v2, v3] = e.preventivos;
  const [m1, m3, m4] = e.mascotas;
  const r = Core.marcarTelefonoMal(e, 'm1', AHORA);
  assert.deepEqual(r, { ok: true, estado: {
    ...e,
    turnos: [turno('t1', 'm1', { estado: 'pendiente', avisos: 0 })],
    mascotas: [{ ...m1, telefonoMal: true }, { ...m3, telefonoMal: true }, m4],
    preventivos: [{ ...p1, avisos: 0 }, { ...v1, avisos: 0 }, v2, v3],
  } });
  // Al corregir, vuelve a "para avisar".
  const c = Core.corregirTelefono(congelar(r.estado), 'm3', '11 7777-8888').estado;
  assert.equal(Core.antiparasitarios(c, AHORA).find((p) => p.id === 'v1').situacion, 'avisar');
  assert.deepEqual(campos(Core.marcarTelefonoMal(e, 'x')), ['mascota']);
  assert.deepEqual(campos(Core.marcarTelefonoMal(estado({ mascotas: [mascota('m1', { activa: false })] }), 'm1')), ['mascota']);
});

test('un número marcado como equivocado se rechaza para cualquier mascota, también después de corregirlo', () => {
  const OTRO = '11 4444-5678';
  const nueva = { mascotaId: null, mascota: 'Greta', dueno: 'Luis Vega', telefono: '+54 9 11 5555 1234' };
  const elegida = { mascotaId: 'm3', mascota: '', dueno: '', telefono: TEL };
  const m3 = mascota('m3', { nombre: 'Uma', dueno: 'Luis Vega', telefono: OTRO });
  const marcado = estado({ mascotas: [mascota('m1', { telefonoMal: true }), m3] });
  const corregido = congelar(Core.corregirTelefono(marcado, 'm1', '11 7777-8888').estado);
  const porTurno = congelar(crear(marcado, { mascotaId: 'm1', mascota: '', dueno: '', telefono: '11 7777-8888', hora: '15:00' }).estado);
  // El teléfono de prueba marcado en los ejemplos también es un número equivocado.
  const prueba = estado({ telefonoPrueba: TEL, mascotas: [mascota('m2', { ejemplo: true, telefono: '', telefonoMal: true }), m3] });
  for (const e of [marcado, corregido, porTurno, prueba, Core.cargar(JSON.stringify(corregido))]) {
    for (const r of [crear(e, nueva), vender(e, nueva), crear(e, elegida), vender(e, elegida), Core.corregirTelefono(e, 'm3', TEL)]) {
      assert.equal(r.ok, false);
      assert.match(r.errores.telefono, /marcado como equivocado/);
    }
    assert.equal(crear(e, { ...nueva, telefono: '11 2222-3333' }).estado.mascotas.at(-1).telefonoMal, false);
  }
  assert.deepEqual(campos(Core.corregirTelefono(corregido, 'm1', TEL)), ['telefono']);
  assert.equal(crear(estado(), nueva).ok, true);
  // Dar otro turno a la mascota ya marcada se puede: sigue marcada y no se le avisa.
  assert.equal(crear(marcado, { mascota: 'Tango', dueno: 'Ana Pérez', telefono: TEL }).estado.mascotas[0].telefonoMal, true);
});

test('cargar conserva los números marcados sanos y descarta los rotos', () => {
  const con = (numerosMal) => Core.cargar(JSON.stringify(estado({ mascotas: [mascota('m1', { numerosMal })] }))).mascotas[0];
  assert.deepEqual(con([NUMERO]), mascota('m1', { numerosMal: [NUMERO] }));
  for (const roto of [null, 'x', 5, {}, [], [5, null]]) assert.deepEqual(con(roto), mascota('m1'));
  assert.deepEqual(con([5, NUMERO]).numerosMal, [NUMERO]);
});

test('registrarFallecimiento sin un turno', () => {
  const e = estado({
    borrador: { mascotaId: 'm1' },
    turnos: [turno('t1', 'm1'), turno('paso', 'm1', { fecha: HOY, hora: '09:00' }), turno('ajeno', 'm2', { hora: '12:00' })],
    preventivos: [venta('v1', 'm1', '2026-11-28', 1)],
  });
  const r = Core.registrarFallecimiento(e, 'm1', AHORA);
  assert.deepEqual(r, { ok: true, estado: {
    ...e, borrador: null, mascotas: [{ ...e.mascotas[0], activa: false }, e.mascotas[1]],
    turnos: [{ ...e.turnos[0], estado: 'cancelado' }, e.turnos[1], e.turnos[2]],
  } });
  assert.deepEqual(Core.antiparasitarios(r.estado, AHORA), []);
  // Al responder un turno se cancela también ese, aunque ya haya pasado.
  assert.deepEqual(responder(e, 'fallecio', null, 'paso').estado.turnos.map((t) => t.estado), ['cancelado', 'cancelado', 'avisado']);
  assert.deepEqual(campos(Core.registrarFallecimiento(congelar(r.estado), 'm1', AHORA)), ['mascota']);
  assert.deepEqual(campos(Core.registrarFallecimiento(e, 'x', AHORA)), ['mascota']);
});

test('el recordatorio aparece justo 3 días antes', () => {
  const e = estado({ turnos: [], preventivos: [venta('v1', 'm1', '2026-12-26', 1)] });
  const el = (dia, x = e) => {
    const ahora = new Date(2027, 0, dia, 0, 0);
    const [p] = Core.antiparasitarios(x, ahora);
    return [p.dias, p.aviso, p.situacion, Core.programados(x, ahora).map((c) => c.listo)];
  };
  assert.deepEqual(el(22), [4, '2027-01-23', 'programado', [false]]);
  assert.deepEqual(el(23), [3, '2027-01-23', 'avisar', [true]]);
  assert.deepEqual(el(24), [2, '2027-01-23', 'avisar', [true]]);
  assert.deepEqual(el(28), [-2, '2027-01-23', 'avisar', [true]]);
  const avisado = congelar(avisar(e, 'preventivo', 'v1').estado);
  assert.deepEqual(el(24, avisado), [2, '2027-01-23', 'avisado', []]);
});

test('antiparasitarios ordena por situación y cercanía, solo vigentes de mascotas activas', () => {
  const e = estado({
    mascotas: [mascota('m1'), mascota('m2'), mascota('m3', { activa: false })],
    preventivos: [
      venta('lejos', 'm1', '2026-12-20', 3), venta('cerca', 'm2', '2026-12-20', 1),
      venta('avisado', 'm1', '2026-11-20', 1, { avisos: 1 }), venta('hoy', 'm1', '2026-11-26', 1),
      venta('pasada', 'm2', '2026-11-10', 1), venta('historial', 'm1', '2026-10-01', 1, { vigente: false }),
      venta('inactiva', 'm3', '2026-11-20', 1), preventivo('vacuna', 'm1'),
    ],
  });
  const lista = Core.antiparasitarios(e, AHORA);
  assert.deepEqual(lista.map((p) => p.id), ['pasada', 'hoy', 'avisado', 'cerca', 'lejos']);
  assert.equal(lista[0].mascota.id, 'm2');
});

test('programados arma la cola del envío automático', () => {
  const e = estado({
    mascotas: [mascota('m1'), mascota('m3', { activa: false }), mascota('m4', { telefonoMal: true })],
    turnos: [
      turno('maniana', 'm1', { estado: 'pendiente', avisos: 0 }),
      turno('hoy', 'm1', { fecha: HOY, hora: '12:00', estado: 'reprogramado', avisos: 0 }),
      turno('despues', 'm1', { fecha: '2027-01-01', estado: 'pendiente', avisos: 0 }),
      turno('paso', 'm1', { fecha: HOY, hora: '09:00', estado: 'pendiente', avisos: 0 }),
      turno('avisado', 'm1', { hora: '11:00' }), turno('confirmado', 'm1', { hora: '11:30', estado: 'confirmado' }),
      turno('cancelado', 'm1', { hora: '12:00', estado: 'cancelado' }),
      turno('inactiva', 'm3', { hora: '12:30', estado: 'pendiente' }), turno('mal', 'm4', { hora: '13:00', estado: 'pendiente' }),
    ],
    preventivos: [
      venta('v1', 'm1', '2026-11-28', 1), venta('v2', 'm1', '2026-12-10', 1, { tipo: 'desparasitacion' }),
      venta('v3', 'm1', '2026-10-28', 1, { vigente: false }), venta('v4', 'm3', '2026-11-28', 1),
      venta('v5', 'm4', '2026-11-28', 1), preventivo('vacuna', 'm1'),
    ],
  });
  const item = (tipo, id, fecha, listo) => ({ tipo, id, mascotaId: 'm1', fecha, listo });
  assert.deepEqual(Core.programados(e, AHORA), [
    item('turno', 'hoy', '2026-12-25', true), item('turno', 'maniana', HOY, true),
    item('preventivo', 'v1', '2026-12-25', true), item('turno', 'despues', '2026-12-31', false),
    item('preventivo', 'v2', '2027-01-07', false),
  ]);
});

test('perfil reúne turnos, vacunas y ventas con historial', () => {
  const e = estado({
    turnos: [turno('t1', 'm1'), turno('t2', 'm1', { fecha: '2026-12-29' }), turno('ajeno', 'm2', { hora: '12:00' })],
    preventivos: [
      venta('v1', 'm1', '2026-10-28', 1, { vigente: false }), venta('v2', 'm1', '2026-11-28', 1),
      venta('v3', 'm1', '2026-11-28', 1, { tipo: 'desparasitacion' }), venta('ajena', 'm2', '2026-11-28', 1),
      preventivo('p1', 'm1', { vence: '2027-06-01' }), preventivo('p2', 'm1', { vence: '2026-12-20' }),
    ],
  });
  const p = Core.perfil(e, 'm1', AHORA);
  assert.deepEqual(Object.keys(p), ['mascota', 'turnos', 'vacunas', 'ventas']);
  assert.deepEqual(p.mascota, e.mascotas[0]);
  assert.deepEqual(p.turnos.map((t) => t.id), ['t2', 't1']);
  assert.deepEqual(p.vacunas.map((v) => [v.id, v.situacion]), [['p2', 'vencida'], ['p1', 'proxima']]);
  assert.deepEqual(p.ventas.map((v) => [v.id, v.aviso, v.situacion]), [
    ['v3', '2026-12-25', 'avisar'], ['v2', '2026-12-25', 'avisar'], ['v1', '2026-11-25', null],
  ]);
  assert.equal(Core.perfil(e, 'nadie', AHORA), null);
  const f = congelar(responder(e, 'fallecio').estado);
  assert.deepEqual([...Core.perfil(f, 'm1', AHORA).ventas, ...Core.perfil(f, 'm1', AHORA).vacunas].map((v) => v.situacion), [null, null, null, null, null]);
  assert.deepEqual(Core.antiparasitarios(f, AHORA).map((v) => v.id), ['ajena']);
  assert.ok(Core.programados(f, AHORA).every((x) => x.mascotaId === 'm2'));
});

// ---------- Ejemplos ----------

test('las ventas de ejemplo mantienen sus grupos cada día de dos años', () => {
  for (let i = 0; i < 731; i++) {
    const ahora = new Date(2027, 0, 1 + i, 12);
    const e = Ejemplos.crear(ahora);
    const hoy = Core.hoy(ahora);
    const lista = Core.antiparasitarios(e, ahora);
    const cuantos = (s) => lista.filter((p) => p.situacion === s).length;
    assert.ok(cuantos('avisar') >= 2 && cuantos('avisado') === 1 && cuantos('programado') >= 3, hoy);
    assert.deepEqual([...new Set(lista.map((p) => p.meses))].sort(), [1, 2, 3], hoy);
    const ventas = e.preventivos.filter((p) => p.tipo !== 'vacuna');
    assert.ok(ventas.every((p) => p.venta <= hoy && p.vence === Core.sumarMeses(p.venta, p.meses)), hoy);
    const vigentes = ventas.filter((p) => p.vigente).map((p) => p.mascotaId + p.tipo);
    assert.equal(new Set(vigentes).size, vigentes.length);
    assert.ok(Core.perfil(e, 'm1', ahora).ventas.length === 3, hoy);
  }
});


test('los ejemplos cumplen el plan cualquier día y a cualquier hora', () => {
  const momentos = [AHORA, new Date(2026, 11, 27, 9, 0), new Date(2026, 11, 27, 23, 59), new Date(2026, 11, 31, 23, 59),
    new Date(2027, 0, 1, 0, 0), new Date(2028, 1, 28, 15, 0), new Date(2027, 3, 30, 18, 30)];
  for (const ahora of momentos) {
    const e = congelar(Ejemplos.crear(ahora));
    const hoy = Core.hoy(ahora);
    const maniana = Core.sumarDias(hoy, 1);
    assert.deepEqual(Core.cargar(JSON.stringify(e)), e);
    assert.equal(e.mascotas.length, 12);
    assert.ok(e.mascotas.every((m) => m.ejemplo && m.telefono === ''));
    assert.deepEqual([...new Set(e.mascotas.map((m) => m.especie))].sort(), ['gato', 'perro']);
    for (const dia of [hoy, maniana]) {
      const turnos = Core.turnosDelDia(e, dia);
      assert.ok(turnos.length === 5 || turnos.length === 6);
      assert.ok(new Set(turnos.map((t) => t.estado)).size >= 3);
    }
    const activos = e.turnos.filter((t) => t.estado !== 'cancelado').map((t) => t.fecha + t.hora);
    assert.equal(new Set(activos).size, activos.length);
    assert.ok(Core.sinAvisar(e, maniana).length >= 3);
    const vacunas = Core.preventivos(e, ['vacuna'], ahora);
    assert.equal(vacunas.length, 5);
    assert.deepEqual([...new Set(vacunas.map((p) => p.situacion))].sort(), ['con_turno', 'proxima', 'vencida']);
    // Cancele quien cancele mañana, siempre hay a quién ofrecerle el horario.
    for (const t of Core.turnosDelDia(e, maniana)) {
      const c = Core.registrarRespuesta(e, t.id, 'cancela', null, ahora).estado;
      assert.equal(Core.candidatosHueco(c, t.fecha, t.hora, ahora).length, 3);
    }
  }
});

test('cada llamada a Ejemplos.crear es independiente', () => {
  const a = Ejemplos.crear(AHORA);
  a.turnos[1].notas[0].texto = 'cambiado';
  a.mascotas[0].nombre = 'cambiado';
  assert.notDeepEqual(Ejemplos.crear(AHORA), a);
});

// ---------- Renovar ejemplos ----------

const MES_DESPUES = new Date(2027, 0, 26, 11, 10);

test('renovar sin nada cargado a mano equivale a empezar de cero, sin el local anterior', () => {
  const usado = {
    ...Ejemplos.crear(AHORA), local: 'Veterinaria Prueba', telefonoPrueba: TEL, borrador: { mascotaId: 'm1', dueno: 'Marta López' },
  };
  usado.mascotas[0].activa = false;
  usado.mascotas[1].telefonoMal = true;
  usado.turnos.forEach((t) => { t.estado = 'confirmado'; });
  usado.preventivos[0].avisos = 4;
  assert.deepEqual(Ejemplos.renovar(congelar(usado), MES_DESPUES), Ejemplos.crear(MES_DESPUES));
  assert.equal(Core.LOCAL_INICIAL, 'Tu veterinaria');
  assert.equal(Ejemplos.crear(AHORA).local, Core.LOCAL_INICIAL);
});

test('renovar conserva lo cargado a mano y descarta los ejemplos que chocan, sin mutar', () => {
  const lunes = new Date(2026, 11, 28, 8, 0);
  // Mañana será martes 29: los ejemplos ocupan 09:00, 10:00, 11:30, 15:30 y 17:00.
  let e = Ejemplos.crear(AHORA);
  const cargar = (cambios) => { e = crear(congelar(e), { fecha: '2026-12-29', ...cambios }).estado; };
  cargar({ hora: '10:00' });
  cargar({ hora: '11:30' });
  cargar({ hora: '12:30', mascota: 'Uma' });
  // Uno cancelado no ocupa lugar: el ejemplo de las 11:30 se queda.
  e = Core.registrarRespuesta(congelar(e), 't15', 'cancela', null, AHORA).estado;
  // Un turno dado a mano a una mascota de ejemplo también es carga de la persona.
  e = Core.crearTurno(congelar(e), { mascotaId: 'm10', motivo: 'Vacunación', fecha: '2026-12-29', hora: '17:00' }, AHORA).estado;
  e = congelar({ ...e, telefonoPrueba: TEL, borrador: { dueno: 'x' } });
  const copia = JSON.stringify(e);

  const r = Ejemplos.renovar(e, lunes);
  assert.equal(JSON.stringify(e), copia);
  const nuevo = Ejemplos.crear(lunes);
  const chocan = nuevo.turnos.filter((t) => t.fecha === '2026-12-29' && ['10:00', '17:00'].includes(t.hora));
  assert.equal(chocan.length, 2);
  assert.deepEqual(r, {
    ...nuevo,
    mascotas: [...nuevo.mascotas, ...e.mascotas.filter((m) => !m.ejemplo)],
    turnos: [...nuevo.turnos.filter((t) => !chocan.some((c) => c.id === t.id)), ...e.turnos.slice(13)],
  });
  assert.deepEqual([r.telefonoPrueba, r.borrador], ['', null]);
  assert.equal(r.mascotas.length, 14);
  assert.deepEqual(r.turnos.slice(-4).map((t) => t.estado), ['pendiente', 'cancelado', 'pendiente', 'pendiente']);
  const activos = r.turnos.filter((t) => t.estado !== 'cancelado').map((t) => t.fecha + t.hora);
  assert.equal(new Set(activos).size, activos.length);
  assert.deepEqual(Core.cargar(JSON.stringify(r)), r);
  assert.deepEqual(Ejemplos.renovar(congelar(r), lunes), r);
});

test('renovar cambia los ids cargados a mano que coinciden con los de un ejemplo', () => {
  const e = estado({
    mascotas: [mascota('m1'), mascota('m20', { nombre: 'Uma' })],
    turnos: [turno('t1', 'm1'), turno('t20', 'm20', { hora: '12:30' })],
    preventivos: [preventivo('p1', 'm1')],
  });
  const r = Ejemplos.renovar(e, MES_DESPUES);
  assert.deepEqual(Core.cargar(JSON.stringify(r)), r);
  const tango = r.mascotas.find((m) => m.nombre === 'Tango');
  assert.notEqual(tango.id, 'm1');
  assert.deepEqual(r.turnos.filter((t) => t.fecha === MANIANA).map((t) => t.mascotaId), [tango.id, 'm20']);
  assert.equal(r.preventivos.at(-1).mascotaId, tango.id);
});

test('renovar conserva las ventas cargadas a mano, que reemplazan a las de ejemplo', () => {
  let e = Ejemplos.crear(AHORA);
  e = vender(congelar(e), { mascotaId: 'm1', meses: 3 }).estado; // Rocco ya tenía pipeta de ejemplo, con historial
  e = vender(congelar(e), { mascotaId: 'm4', tipo: 'desparasitacion' }).estado; // otro tipo: convive con su pipeta
  e = vender(congelar(e), { mascotaId: null, mascota: 'Greta', dueno: 'Luis Vega', telefono: '11 4444-5678' }).estado;
  e = congelar(vender(congelar(e), { mascotaId: 'm13', meses: 2 }).estado);
  const copia = JSON.stringify(e);
  const r = Ejemplos.renovar(e, MES_DESPUES);
  assert.equal(JSON.stringify(e), copia);
  const nuevo = Ejemplos.crear(MES_DESPUES);
  assert.deepEqual(r.preventivos, [
    ...nuevo.preventivos.filter((p) => !(p.mascotaId === 'm1' && p.tipo === 'pipeta')), ...e.preventivos.slice(-4),
  ]);
  assert.deepEqual(r.preventivos.slice(-4).map((p) => p.vigente), [true, true, false, true]);
  assert.equal(Core.perfil(r, 'm4', MES_DESPUES).ventas.length, 3);
  assert.deepEqual(Core.cargar(JSON.stringify(r)), r);
  assert.deepEqual(Ejemplos.renovar(congelar(r), MES_DESPUES), r);
});

// ---------- Guardado ----------

test('renovar no deja que una venta a mano más vieja le gane a una más nueva', () => {
  const base = congelar(Ejemplos.crear(AHORA));
  // Mishi (m2) tiene una pipeta de ejemplo del 7 de diciembre.
  const e = congelar(vender(base, { mascotaId: 'm2', fecha: '2026-11-01' }).estado);
  const r = Ejemplos.renovar(e, new Date(2026, 11, 27, 9));
  const ventas = Core.perfil(r, 'm2', new Date(2026, 11, 27, 9)).ventas;
  assert.deepEqual(ventas.map((v) => [v.venta, v.vigente]), [['2026-12-08', true], ['2026-11-01', false]]);
  // Entre dos cargadas a mano sigue ganando la más nueva, sin importar el orden de carga.
  let d = vender(base, { mascotaId: 'm2', fecha: HOY }).estado;
  d = vender(congelar(d), { mascotaId: 'm2', fecha: '2026-12-20' }).estado;
  const vigentes = Ejemplos.renovar(congelar(d), MES_DESPUES).preventivos.filter((p) => p.mascotaId === 'm2' && p.vigente);
  assert.deepEqual(vigentes.map((p) => p.venta), [HOY]);
});

// Como quedó guardado antes de que existieran las ventas.
const anterior = () => {
  const viejo = (id, mascotaId, tipo, producto) => ({ id, mascotaId, tipo, producto, vence: '2026-12-20', avisos: 1 });
  return {
    ...estado(), telefonoPrueba: TEL, borrador: { mascotaId: 'm1', dueno: 'Ana Pérez' },
    preventivos: [viejo('p1', 'm1', 'vacuna', 'Antirrábica'), viejo('p2', 'm2', 'pipeta', 'Pipeta mensual'),
      viejo('p3', 'm1', 'desparasitacion', 'Desparasitación interna')],
  };
};

test('cargar completa lo guardado con el formato anterior', () => {
  const e = congelar(Core.cargar(JSON.stringify(anterior())));
  assert.deepEqual(e, {
    ...anterior(), preventivos: anterior().preventivos.map((p) => ({ ...p, venta: null, meses: null, vigente: true })),
  });
  assert.deepEqual(Core.cargar(JSON.stringify(e)), e);
  assert.equal(Core.antiparasitarios(e, AHORA).length, 2);
  assert.equal(Core.perfil(e, 'm2', AHORA).ventas.length, 1);
  assert.ok(Core.mensajePreventivo(e, 'p2', AHORA).includes('se cumplió el 20 de diciembre'));
  // Una venta hecha sobre lo viejo, en una mascota de ejemplo, sobrevive al día siguiente.
  const r = vender(e, { mascotaId: 'm2' });
  assert.deepEqual(Ejemplos.renovar(congelar(r.estado), MES_DESPUES).preventivos.find((p) => p.id === r.preventivoId), r.estado.preventivos.at(-1));
});

test('cargar rechaza ventas rotas y corrige las vacunas', () => {
  const con = (cambios) => Core.cargar(JSON.stringify({ ...estado(), preventivos: [venta('v1', 'm1', '2026-11-28', 1, cambios)] }));
  assert.ok(con({}));
  for (const roto of [{ venta: 'x' }, { venta: null }, { meses: null }, { meses: 4 }, { meses: '1' }, { vigente: 'si' }, { vigente: null }]) {
    assert.equal(con(roto), null, JSON.stringify(roto));
  }
  const vacuna = Core.cargar(JSON.stringify({ ...estado(), preventivos: [preventivo('p1', 'm1', { venta: 'x', meses: 9, vigente: false })] }));
  assert.deepEqual(vacuna.preventivos, [preventivo('p1', 'm1', { vigente: false })]);
  assert.equal(Core.cargar(JSON.stringify({ ...estado(), preventivos: [null] })), null);
});


test('cargar devuelve null con basura', () => {
  for (const t of [undefined, null, '', '{', 'null', '1', '"x"', '[]', '{}', '{"version":1}']) assert.equal(Core.cargar(t), null, String(t));

  const base = () => JSON.parse(JSON.stringify({ ...estado(), preventivos: [preventivo('p1', 'm1')] }));
  assert.ok(Core.cargar(JSON.stringify(base())));
  const romper = [
    (e) => { e.version = 2; }, (e) => { e.version = '1'; }, (e) => { e.local = 5; }, (e) => { delete e.telefonoPrueba; },
    (e) => { e.mascotas = {}; }, (e) => { e.mascotas[0] = null; }, (e) => { e.mascotas[0].nombre = {}; },
    (e) => { e.mascotas[0].dueno = ''; }, (e) => { e.mascotas[0].especie = 'loro'; }, (e) => { e.mascotas[0].telefono = null; },
    (e) => { e.mascotas[0].activa = 'si'; }, (e) => { delete e.mascotas[0].telefonoMal; }, (e) => { e.mascotas[1].id = 'm1'; },
    (e) => { e.mascotas[0].id = 1; }, (e) => { e.turnos = null; }, (e) => { e.turnos[0].fecha = '2026-02-30'; },
    (e) => { e.turnos[0].hora = '25:00'; }, (e) => { e.turnos[0].estado = 'x'; }, (e) => { e.turnos[0].avisos = -1; },
    (e) => { e.turnos[0].avisos = null; }, (e) => { e.turnos[0].notas = null; }, (e) => { e.turnos[0].notas = [null]; },
    (e) => { e.turnos[0].notas = [{ tipo: 'pregunta' }]; }, (e) => { e.turnos[0].motivo = ' '; },
    (e) => { e.turnos[0].mascotaId = 'nadie'; }, (e) => { e.preventivos[0].tipo = 'constructor'; },
    (e) => { e.preventivos[0].vence = null; }, (e) => { e.preventivos[0].mascotaId = 'nadie'; }, (e) => { delete e.preventivos; },
  ];
  romper.forEach((f, i) => {
    const e = base();
    f(e);
    assert.equal(Core.cargar(JSON.stringify(e)), null, `caso ${i}`);
  });
});

test('cargar conserva un borrador sano, descarta uno roto y limpia teléfonos de ejemplo', () => {
  const con = (cambios) => Core.cargar(JSON.stringify({ ...estado(), ...cambios }));
  assert.deepEqual(con({ borrador: { dueno: 'Ana', mascotaId: null } }).borrador, { dueno: 'Ana', mascotaId: null });
  for (const borrador of [[], 'x', { dueno: {} }, undefined]) assert.equal(con({ borrador }).borrador, null);
  assert.equal(con({ mascotas: [mascota('m1', { ejemplo: true })] }).mascotas[0].telefono, '');
});

// ---------- Otras zonas horarias ----------

for (const { zona, fin } of zonas) {
  test(`toda la suite pasa en ${zona}`, async () => {
    const { codigo, salida } = await fin;
    assert.equal(codigo, 0, salida);
    assert.match(salida, /la zona horaria pedida está en uso/);
  });
}
