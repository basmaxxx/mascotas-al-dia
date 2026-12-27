'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../js/core.js');
const Ejemplos = require('../js/ejemplos.js');
const { abrirPantalla, crearProgramaEnMemoria } = require('./apoyo/pantalla.js');

const PASADO = Core.sumarDias(Core.hoy(), 2);
const turno = (estado, mascota, hora, telefono) => Core.crearTurno(estado, { dueno: `Dueña de ${mascota}`, telefono, mascota, motivo: 'Control', fecha: PASADO, hora, permiso: 'acepta' });

// Atiende todos los días, para que las pruebas no dependan de en cuál se corren. Ya tiene un turno de Uno a las 10.
function inicial() {
  const { horario, ...vacio } = Core.crearVacio();
  return turno({ ...vacio, local: 'Veterinaria Prueba' }, 'Uno', '10:00', '11 5555-1111').estado;
}
async function abrir(estado = inicial(), uso) {
  const programa = crearProgramaEnMemoria(estado, uso);
  return { programa, ...await abrirPantalla(programa) };
}
const turnosDe = (estado) => estado.turnos.map((t) => `${t.hora} ${Core.buscar(estado.mascotas, t.mascotaId).nombre}`).sort();

test('sin conexión, un choque no tira el resto de lo cargado', async () => {
  const { programa, app, aviso } = await abrir();
  programa.caido = true;
  await app.sincronizar();
  app.cambiar(turno(app.estado, 'Beto', '11:00', '11 5555-2221').estado, 'Turno guardado.');
  assert.match(aviso(), /Falta que vuelva la conexión/);
  app.cambiar(turno(app.estado, 'Caro', '12:00', '11 5555-2222').estado, 'Turno guardado.');
  app.cambiar(Core.registrarRespuesta(app.estado, 't1', 'reprograma', { fecha: PASADO, hora: '15:00' }).estado, 'Turno reprogramado.');
  await app.sincronizar();
  programa.otra(turno(programa.datos.estado, 'Zeta', '15:00', '11 5555-9999'));
  programa.caido = false;
  await app.sincronizar();
  assert.deepEqual(turnosDe(programa.datos.estado), ['10:00 Uno', '11:00 Beto', '12:00 Caro', '15:00 Zeta']);
  assert.deepEqual(turnosDe(app.estado), turnosDe(programa.datos.estado));
  assert.match(aviso(), /No se cambió el turno de Uno/);
});

test('un turno para una mascota que otra pantalla borró queda afuera, lo demás se guarda', async () => {
  const { programa, app, aviso } = await abrir();
  programa.caido = true;
  app.cambiar(turno(app.estado, 'Uno', '11:00', '11 5555-1111').estado, 'Turno guardado.');
  app.cambiar(turno(app.estado, 'Beto', '12:00', '11 5555-2221').estado, 'Turno guardado.');
  await app.sincronizar();
  programa.otra(Core.borrarCliente(programa.datos.estado, 'm1'));
  programa.caido = false;
  await app.sincronizar();
  assert.deepEqual(turnosDe(programa.datos.estado), ['12:00 Beto']);
  assert.match(aviso(), /Uno/);
});

test('el formulario sigue a su mascota aunque le cambie el id', async () => {
  const { programa, app, $ } = await abrir();
  programa.caido = true;
  app.cambiar(Core.crearMascota(app.estado, { dueno: 'Beto', telefono: '11 5555-2222', mascota: 'Mia', permiso: 'acepta' }).estado, 'Mascota guardada.');
  app.darTurno({ mascotaId: 'm2', motivo: 'Control', fecha: PASADO, hora: '11:00' });
  await app.sincronizar();
  programa.otra(Core.crearMascota(programa.datos.estado, { dueno: 'Carla', telefono: '11 5555-3333', mascota: 'Ajena', permiso: 'acepta' }));
  programa.caido = false;
  await app.sincronizar();
  $('form-turno').disparar('submit');
  await app.sincronizar();
  assert.deepEqual(turnosDe(programa.datos.estado), ['10:00 Uno', '11:00 Mia']);
});

test('si borran la mascota elegida, el formulario queda con los datos y lo dice', async () => {
  const { programa, app, $, aviso } = await abrir();
  app.darTurno({ mascotaId: 'm1', motivo: 'Control', fecha: PASADO, hora: '11:00' });
  programa.otra(Core.borrarCliente(programa.datos.estado, 'm1'));
  await app.sincronizar();
  assert.deepEqual([app.elegida, $('mascota-elegida').hidden, $('t-mascota').value], [null, true, 'Uno']);
  assert.match(aviso(), /borraron a Uno/);
  await $('form-turno').disparar('submit');
});

test('borrar un cliente se lleva también sus mensajes, y sin conexión no dice que ya se borró', async () => {
  const { programa, app, tocar, aviso, sesion } = await abrir();
  programa.datos.mensajes = [{ id: 'x', cuando: new Date().toISOString(), de: '5491155551111', texto: 'hola' }];
  programa.caido = true;
  app.abrirHoja(app.pasoCliente, 'm1');
  tocar('Borrar cliente');
  await tocar('Borrar todo');
  assert.match(aviso(), /cuando vuelva la conexión/);
  assert.equal(JSON.parse(sesion['mascota-al-dia.sin-guardar']).olvidar, true);
  programa.caido = false;
  await app.sincronizar();
  assert.deepEqual([programa.datos.estado.mascotas.length, programa.datos.mensajes.length], [0, 0]);
});

test('lo que hace otra pantalla no cierra un formulario ajeno, y sí una hoja que habla de lo borrado', async () => {
  const { programa, app, $, aviso } = await abrir(turno(inicial(), 'Beto', '11:00', '11 5555-2221').estado);
  app.abrirHoja(app.pasoMascotaNueva, {});
  $('v-mascota').value = 'A medio escribir';
  programa.otra(Core.borrarCliente(programa.datos.estado, 'm2'));
  await app.sincronizar();
  assert.deepEqual([$('hoja').open, $('v-mascota').value], [true, 'A medio escribir']);
  app.abrirHoja(app.pasoVenta, { mascotaId: 'm1' });
  programa.otra(Core.borrarCliente(programa.datos.estado, 'm1'));
  await app.sincronizar();
  assert.equal($('hoja').open, false);
  assert.match(aviso(), /se borró desde otra pantalla/);
});

test('el mensaje abierto se rehace si cambió el turno o pidieron la baja', async () => {
  const { programa, app, $ } = await abrir();
  app.abrirHoja(app.pasoAvisar, { tipo: 'turno', id: 't1' });
  assert.match($('hoja').textContent, /a las 10:00/);
  programa.otra(Core.registrarRespuesta(programa.datos.estado, 't1', 'reprograma', { fecha: PASADO, hora: '16:00' }));
  await app.sincronizar();
  assert.match($('hoja').textContent, /a las 16:00/);
  assert.doesNotMatch($('hoja').textContent, /a las 10:00/);
  programa.otra(Core.registrarPermiso(programa.datos.estado, '11 5555-1111', 'baja', 'whatsapp', new Date()));
  await app.sincronizar();
  assert.match($('hoja').textContent, /Pidió no recibir avisos/);
  assert.equal($('hoja').querySelector('a'), null);
});

test('reiniciar la demo no deja los horarios de la visita anterior', async () => {
  const { programa, app } = await abrir({ ...Ejemplos.crear(new Date()), local: 'Otra', horario: Core.crearVacio().horario }, 'demo');
  app.reiniciar();
  await app.sincronizar();
  assert.equal(programa.datos.estado.local, Core.LOCAL_INICIAL);
  assert.deepEqual(new Set(programa.datos.estado.horario.dias.map(String)), new Set(['09:00,19:00']));
});
