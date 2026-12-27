'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../js/core.js');

// Lunes 4 de enero de 2027, 10:00.
const AHORA = new Date(2027, 0, 4, 10, 0);
const HOY = '2027-01-04';
const MARTES = '2027-01-05';
const DOMINGO = '2027-01-10';
const TEL = '11 5555-1234';
const NUMERO = '5491155551234';

function congelar(x) {
  if (x && typeof x === 'object') {
    Object.values(x).forEach(congelar);
    Object.freeze(x);
  }
  return x;
}
const vacio = () => congelar({ ...Core.crearVacio(), local: 'Veterinaria Prueba' });
const DATOS = { dueno: 'Ana Pérez', telefono: TEL, mascota: 'Fido', motivo: 'Control', fecha: MARTES, hora: '10:00' };
const turno = (e, cambios) => Core.crearTurno(e, { ...DATOS, ...cambios }, AHORA);
const bien = (r) => { assert.equal(r.ok, true, JSON.stringify(r.errores)); return congelar(r.estado); };
const vacunar = (e, cambios) => Core.registrarVacuna(e, { ...DATOS, producto: 'Antirrábica', fecha: HOY, vence: '2028-01-04', ...cambios }, AHORA);
const campos = (r) => { assert.equal(r.ok, false); return Object.keys(r.errores).sort(); };

test('horario: días cerrados, corte del mediodía, feriados y paso', () => {
  const e = vacio();
  assert.deepEqual(Core.horariosDe(e, DOMINGO), []);
  assert.deepEqual(campos(turno(e, { fecha: DOMINGO })), ['fecha']);
  const dias = [[], ...Array(5).fill([['09:00', '10:00'], ['16:00', '17:00']]), []];
  const h = bien(Core.guardarHorario(e, { paso: 20, dias, feriados: ['2027-01-06', '2027-01-06'] }));
  assert.deepEqual(Core.horariosDe(h, MARTES), ['09:00', '09:20', '09:40', '16:00', '16:20', '16:40']);
  assert.deepEqual([Core.horariosDe(h, '2027-01-06'), h.horario.feriados], [[], ['2027-01-06']]);
  assert.deepEqual(campos(turno(h, { hora: '12:00' })), ['hora']);
  for (const mal of [null, { paso: 7, dias, feriados: [] }, { paso: 30, dias: Array(7).fill([]), feriados: [] },
    { paso: 30, dias: [...dias.slice(0, 6), [['12:00', '09:00']]], feriados: [] },
    { paso: 30, dias: [...dias.slice(0, 6), [['09:00', '13:00'], ['12:00', '18:00']]], feriados: [] },
    { paso: 30, dias, feriados: ['2027-02-30'] }]) assert.equal(Core.guardarHorario(e, mal).ok, false, JSON.stringify(mal));
});

test('cambiar el horario no invalida los turnos ya dados', () => {
  const e = bien(turno(vacio()));
  const h = bien(Core.guardarHorario(e, { paso: 40, dias: Array(7).fill([['14:00', '18:00']]), feriados: [] }));
  assert.deepEqual(Core.cargar(JSON.stringify(h)), h);
  assert.equal(Core.turnosDelDia(h, MARTES).length, 1);
});

test('una fecha a más de dos años se rechaza', () => {
  assert.deepEqual(campos(turno(vacio(), { fecha: '2206-01-07' })), ['fecha']);
});

test('sobreturno y urgencia', () => {
  const e = bien(turno(vacio()));
  assert.deepEqual(campos(turno(e, { mascota: 'Uma' })), ['hora']);
  const s = bien(turno(e, { mascota: 'Uma', sobreturno: true }));
  assert.deepEqual([s.turnos[1].sobreturno, s.turnos[1].estado], [true, 'pendiente']);
  // Una urgencia que llegó hace un rato: ya está en el local, no se le recuerda nada.
  const u = bien(turno(vacio(), { fecha: HOY, hora: '09:47', sobreturno: true }));
  assert.deepEqual([u.turnos[0].estado, Core.programados(u, AHORA)], ['confirmado', []]);
  assert.deepEqual(campos(turno(vacio(), { hora: '25:00', sobreturno: true })), ['hora']);
  // Al pasarlo a un horario normal deja de ser sobreturno.
  const r = bien(Core.registrarRespuesta(s, 't2', 'reprograma', { fecha: MARTES, hora: '11:00' }, AHORA));
  assert.equal('sobreturno' in r.turnos[1], false);
});

test('recuperar un turno cancelado, si nadie ocupó el lugar', () => {
  const e = bien(Core.registrarRespuesta(bien(turno(vacio())), 't1', 'cancela', null, AHORA));
  assert.equal(bien(Core.recuperarTurno(e, 't1', AHORA)).turnos[0].estado, 'pendiente');
  assert.deepEqual(campos(Core.recuperarTurno(bien(turno(e, { mascota: 'Uma' })), 't1', AHORA)), ['turno']);
});

test('vino o faltó', () => {
  const e = bien(turno(vacio(), { fecha: HOY, hora: '11:00' }));
  assert.equal(bien(Core.marcarAsistencia(e, 't1', false, AHORA)).turnos[0].asistio, false);
  assert.equal('asistio' in bien(Core.marcarAsistencia(bien(Core.marcarAsistencia(e, 't1', true, AHORA)), 't1', null, AHORA)).turnos[0], false);
  assert.deepEqual(campos(Core.marcarAsistencia(bien(turno(vacio())), 't1', true, AHORA)), ['turno']);
});

test('misma mascota y dueño con otro teléfono: pregunta en lugar de duplicar', () => {
  const e = bien(turno(bien(turno(vacio())), { mascota: 'Uma', hora: '10:30' }));
  const otro = { telefono: '11 4444-5678', hora: '11:00' };
  const r = turno(e, otro);
  assert.deepEqual([campos(r), r.parecida], [['mascota'], 'm1']);
  // Es la misma: el teléfono cambia para todas las de esa persona.
  const misma = bien(turno(e, { ...otro, mascotaId: 'm1' }));
  assert.deepEqual(misma.mascotas.map((m) => m.telefono), ['11 4444-5678', '11 4444-5678']);
  assert.equal(bien(turno(e, { ...otro, esOtra: true })).mascotas.length, 3);
});

test('permiso: se pide una sola vez, vale para el número y la baja frena todo', () => {
  assert.deepEqual(campos(turno(vacio(), { exigePermiso: true })), ['permiso']);
  const e = bien(turno(vacio(), { exigePermiso: true, permiso: 'acepta' }));
  assert.deepEqual(e.permisos, [{ id: NUMERO, estado: 'acepta', cuando: HOY, origen: 'mostrador' }]);
  const dos = bien(turno(e, { mascota: 'Uma', hora: '11:00', exigePermiso: true }));
  assert.equal(Core.programados(dos, AHORA).length, 2);
  const baja = bien(Core.registrarPermiso(dos, NUMERO, 'baja', 'whatsapp', AHORA));
  assert.deepEqual([Core.programados(baja, AHORA), Core.telefonoDestino(baja, 'm2').motivo], [[], 'baja']);
  assert.equal(bien(turno(baja, { mascota: 'Lola', hora: '12:00' })).turnos.length, 3);
  assert.deepEqual(Core.programados(bien(turno(baja, { mascota: 'Lola', hora: '12:00' })), AHORA), []);
  assert.deepEqual(Core.cargar(JSON.stringify(baja)), baja);
});

test('vacuna aplicada: reemplaza a la anterior, se avisa 7 días antes y se puede anular', () => {
  const e = bien(vacunar(vacio(), { fecha: '2026-01-10', vence: '2027-01-10' }));
  assert.deepEqual(Core.programados(e, AHORA).map((x) => [x.fecha, x.listo]), [['2027-01-03', true]]);
  assert.match(Core.mensajePreventivo(e, 'v1', AHORA), /la vacuna antirrábica de Fido vence el 10 de enero/);
  const conTurno = bien(turno(e, { motivo: 'Vacunación' }));
  assert.deepEqual(Core.programados(conTurno, AHORA).map((x) => x.tipo), ['turno']);
  const n = bien(vacunar(e, { producto: 'ANTIRRABICA' }));
  assert.deepEqual(n.preventivos.map((p) => p.vigente), [false, true]);
  assert.equal(bien(vacunar(n, { producto: 'Quíntuple' })).preventivos.filter((p) => p.vigente).length, 2);
  assert.deepEqual(bien(Core.anularPreventivo(n, 'v2')), e);
  assert.equal(vacunar(n, { fecha: '2025-01-10', vence: '2026-01-10' }).vigente, false);
  assert.deepEqual(campos(vacunar(vacio(), { producto: '', fecha: MARTES, vence: HOY })), ['fecha', 'producto']);
  assert.deepEqual(campos(vacunar(vacio(), { vence: HOY })), ['vence']);
  assert.deepEqual(Core.cargar(JSON.stringify(n)), n);
  assert.deepEqual(Core.programados(bien(Core.descartarPreventivo(e, 'v1')), AHORA), []);
});

test('número equivocado por error: se puede volver atrás', () => {
  const e = bien(Core.marcarTelefonoMal(bien(turno(vacio())), 'm1', AHORA));
  assert.equal(bien(Core.desmarcarTelefono(e, 'm1')).mascotas[0].telefonoMal, false);
  const c = bien(Core.corregirTelefono(e, 'm1', '11 4444-5678'));
  assert.equal(Core.corregirTelefono(c, 'm1', TEL).ok, false);
  const v = bien(Core.corregirTelefono(c, 'm1', TEL, { igual: true }));
  assert.deepEqual([Core.telefonoDestino(v, 'm1').numero, 'numerosMal' in v.mascotas[0]], [NUMERO, false]);
});

test('falleció por error: se reactiva', () => {
  const e = bien(Core.registrarFallecimiento(bien(turno(vacio())), 'm1', AHORA));
  assert.equal(bien(Core.reactivarMascota(e, 'm1')).mascotas[0].activa, true);
});

test('clientes: agrupa por número, edita a la persona entera y borra todo lo suyo', () => {
  let e = bien(turno(vacio(), { permiso: 'acepta' }));
  e = bien(turno(e, { mascota: 'Uma', hora: '11:00', telefono: '+54 9 11 5555 1234' }));
  e = bien(turno(e, { mascota: 'Greta', dueno: 'Luis Vega', telefono: '11 2222-3333', hora: '12:00' }));
  e = bien(vacunar(e, {}));
  assert.deepEqual(Core.clientes(e).map((c) => [c.dueno, c.mascotas.length]), [['Ana Pérez', 2], ['Luis Vega', 1]]);
  const editada = bien(Core.editarMascota(e, 'm1', { nombre: 'Fido', especie: 'perro', dueno: 'Ana María Pérez', telefono: '11 4444-5678' }));
  assert.deepEqual(editada.mascotas.map((m) => [m.dueno, m.telefono, m.especie]), [
    ['Ana María Pérez', '11 4444-5678', 'perro'], ['Ana María Pérez', '11 4444-5678', 'otro'], ['Luis Vega', '11 2222-3333', 'otro']]);
  assert.deepEqual(campos(Core.editarMascota(e, 'm1', { nombre: 'uma', especie: 'perro', dueno: 'Ana Pérez', telefono: TEL })), ['nombre']);
  assert.deepEqual(campos(Core.editarMascota(e, 'm1', {})), ['dueno', 'especie', 'nombre', 'telefono']);
  const sin = bien(Core.borrarCliente(e, 'm2'));
  assert.deepEqual([sin.mascotas.length, sin.turnos.length, sin.preventivos.length, sin.permisos], [1, 1, 0, []]);
  assert.equal(JSON.stringify(sin).includes('Ana'), false);
  assert.equal(bien(Core.borrarMascota(e, 'm1')).mascotas.length, 2);
});

test('crearMascota no repite una ya cargada', () => {
  const nueva = { dueno: 'Ana Pérez', telefono: TEL, mascota: 'Fido', especie: 'gato' };
  const e = bien(Core.crearMascota(vacio(), nueva, AHORA));
  assert.equal(e.mascotas[0].especie, 'gato');
  const r = Core.crearMascota(e, nueva, AHORA);
  assert.deepEqual([campos(r), r.mascotaId], [['mascota'], 'm1']);
});

test('diferencias y aplicarCambios: ida y vuelta exacta', () => {
  const a = bien(turno(vacio()));
  let b = bien(turno(a, { mascota: 'Uma', hora: '11:00', permiso: 'acepta' }));
  b = bien(Core.registrarRespuesta(b, 't1', 'confirma', null, AHORA));
  b = congelar({ ...b, local: 'Otro nombre' });
  const cambios = Core.diferencias(a, b);
  assert.deepEqual([cambios.poner.turnos.length, cambios.poner.mascotas.length, Object.keys(cambios.ajustes)], [2, 1, ['local']]);
  assert.deepEqual(bien(Core.aplicarCambios(a, JSON.parse(JSON.stringify(cambios)))), b);
  assert.deepEqual(bien(Core.aplicarCambios(b, Core.diferencias(b, a))), a);
  assert.equal(Core.diferencias(a, Core.cargar(JSON.stringify(a))), null);
});

test('aplicarCambios no acepta lo que no se sostiene', () => {
  const e = bien(turno(vacio()));
  const t = e.turnos[0];
  for (const mal of [null, [], { poner: { turnos: 'x' } }, { poner: { otra: [] } }, { poner: { constructor: [] } }, { sacar: { mascotas: ['m1'] } },
    { ajustes: { local: '' } }, { ajustes: { version: 9 } }, { ajustes: { horario: { paso: 30 } } },
    { poner: { turnos: [{ ...t, id: 't2' }] } }, { poner: { turnos: [{ ...t, hora: '9' }] } }, { poner: { turnos: [t, t] } },
    { poner: { turnos: [{ ...t, mascotaId: 'm9' }] } },
    { poner: { turnos: [{ ...t, notas: Array(300).fill({ tipo: 'pregunta', texto: 'x'.repeat(1000) }) }] } }]) {
    assert.equal(Core.aplicarCambios(e, mal).ok, false, JSON.stringify(mal).slice(0, 80));
  }
  assert.equal(Core.aplicarCambios(e, { poner: { turnos: [{ ...t, id: 't2', sobreturno: true }] } }).ok, true);
  assert.equal(Core.aplicarCambios(e, { sacar: { mascotas: ['m1'], turnos: ['t1'] } }).ok, true);
});

test('con muchos datos las consultas son rápidas', () => {
  const e = { ...vacio(), mascotas: [], turnos: [], preventivos: [] };
  for (let i = 1; i <= 3000; i++) e.mascotas.push({ id: `m${i}`, nombre: `N${i}`, especie: 'perro', dueno: `D${i}`, telefono: `11 5${String(1000000 + i)}`, ejemplo: false, activa: true, telefonoMal: false });
  for (let i = 1; i <= 20000; i++) e.turnos.push({ id: `t${i}`, mascotaId: `m${(i % 3000) + 1}`, motivo: 'Consulta', fecha: Core.sumarDias(HOY, -(i % 900)), hora: '10:00', estado: 'confirmado', avisos: 1, notas: [], sobreturno: true });
  for (let i = 1; i <= 6000; i++) e.preventivos.push({ id: `v${i}`, mascotaId: `m${(i % 3000) + 1}`, tipo: 'vacuna', producto: `P${i}`, vence: MARTES, avisos: 0, venta: '2026-01-05', meses: null, vigente: true });
  const antes = performance.now();
  assert.equal(Core.preventivos(e, null, AHORA).length, 6000);
  assert.equal(Core.programados(e, AHORA).length, 6000);
  assert.ok(performance.now() - antes < 1000, `${performance.now() - antes} ms`); // antes: varios segundos
});

test('de una pantalla no entran horas, ids ni números con otra forma', () => {
  const e = bien(turno(vacio()));
  const t = e.turnos[0];
  assert.equal(Core.aplicarCambios(e, { poner: { turnos: [{ ...t, id: 't2', hora: ['11:00'] }] } }).ok, false);
  assert.equal(Core.aplicarCambios(e, { ajustes: { horario: { ...e.horario, dias: Array(7).fill([[['09:00'], ['13:00']]]) } } }).ok, false);
  for (const id of ['t9007199254740991', '__proto__', 't1x', 'T2']) {
    assert.equal(Core.aplicarCambios(e, { poner: { turnos: [{ ...t, id, sobreturno: true }] } }).ok, false, id);
  }
  const raro = bien(Core.aplicarCambios(e, { poner: { mascotas: [{ ...e.mascotas[0], numerosMal: 5 }] } }));
  assert.equal(turno(raro, { telefono: '11 5555-9999', mascota: 'Uma', hora: '12:00' }).ok, true);
});

test('un turno para dentro de mucho no calla una vacuna que vence ahora', () => {
  const e = bien(vacunar(vacio(), { fecha: '2026-01-08', vence: '2027-01-08' }));
  const con = (fecha) => Core.programados(bien(turno(e, { motivo: 'Vacunación', fecha })), AHORA).filter((x) => x.tipo === 'preventivo').length;
  assert.deepEqual([con('2028-12-20'), con('2027-01-12')], [1, 0]);
});

test('anular vuelve al último que valía, y nunca a uno descartado a mano', () => {
  const vender = (e, producto) => Core.registrarVenta(e, { ...DATOS, tipo: 'pipeta', meses: 1, fecha: HOY, producto }, AHORA);
  let e = vacio();
  for (const producto of ['primera', 'segunda', 'tercera']) e = bien(vender(e, producto));
  const vigentes = (x) => x.preventivos.filter((p) => p.vigente).map((p) => p.producto);
  assert.deepEqual(vigentes(bien(Core.anularPreventivo(e, 'v3'))), ['segunda']);
  const una = bien(vender(vacio(), 'una'));
  const otra = bien(vender(bien(Core.descartarPreventivo(una, 'v1')), 'otra'));
  assert.deepEqual(vigentes(bien(Core.anularPreventivo(otra, 'v2'))), []);
  assert.deepEqual(Core.cargar(JSON.stringify(otra)), otra);
});
