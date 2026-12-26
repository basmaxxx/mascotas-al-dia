/*
 * Mascota al día: datos de ejemplo.
 * Todo es inventado, relativo al día de hoy y sin teléfonos.
 */
(function (raiz) {
  'use strict';

  const enNode = typeof module !== 'undefined' && module.exports;
  const Core = enNode ? require('./core.js') : raiz.Core;

  // [nombre, especie, dueño]. El orden define los ids: m1, m2...
  const MASCOTAS = [
    ['Rocco', 'perro', 'Marta López'],
    ['Mishi', 'gato', 'Diego Fernández'],
    ['Luna', 'perro', 'Carolina Ruiz'],
    ['Simón', 'gato', 'Jorge Martínez'],
    ['Toby', 'perro', 'Silvia Gómez'],
    ['Olivia', 'gato', 'Pablo Díaz'],
    ['Milo', 'perro', 'Laura Romero'],
    ['Frida', 'perro', 'Andrés Sosa'],
    ['Pelusa', 'gato', 'Claudia Torres'],
    ['Bruno', 'perro', 'Gustavo Herrera'],
    ['Nina', 'gato', 'Valeria Castro'],
    ['Coco', 'perro', 'Ricardo Molina'],
  ];

  // [días desde hoy, hora, mascota, motivo, estado, avisos, notas]
  // Bruno, Nina y Coco quedan sin turno para que siempre haya a quién ofrecerle un hueco.
  const TURNOS = [
    [0, '09:30', 'm1', 'Control', 'confirmado', 1],
    [0, '10:30', 'm2', 'Consulta', 'confirmado', 1, [{ tipo: 'llega_tarde', texto: 'Llega 10 minutos tarde.' }]],
    [0, '12:00', 'm5', 'Peluquería', 'cancelado', 1],
    [0, '15:00', 'm3', 'Peluquería', 'avisado', 1],
    [0, '16:30', 'm4', 'Consulta', 'reprogramado', 0],
    [0, '18:00', 'm9', 'Control', 'pendiente', 0],

    [1, '09:00', 'm6', 'Cirugía', 'confirmado', 1],
    [1, '10:00', 'm7', 'Vacunación', 'pendiente', 0],
    [1, '11:30', 'm5', 'Peluquería', 'pendiente', 0],
    [1, '15:30', 'm8', 'Pipeta y desparasitación', 'avisado', 1],
    [1, '17:00', 'm9', 'Consulta', 'pendiente', 0],

    [2, '10:00', 'm1', 'Consulta', 'pendiente', 0],
    [2, '16:00', 'm6', 'Control', 'pendiente', 0],
  ];

  // [mascota, vacuna, días hasta el vencimiento, avisos]
  const VACUNAS = [
    ['m10', 'Antirrábica', -12, 0],
    ['m12', 'Quíntuple', -3, 1],
    ['m7', 'Antirrábica', 2, 1],
    ['m11', 'Triple felina', 6, 0],
    ['m3', 'Quíntuple', 18, 0],
  ];

  // [mascota, tipo, producto, meses que dura, días hasta que se cumple, avisos, ventas anteriores]
  const VENTAS = [
    ['m4', 'pipeta', 'Pipeta para gatos', 1, 3, 0, 1],
    ['m11', 'pipeta', 'Pipeta para gatos', 2, -2, 0, 0],
    ['m1', 'pipeta', 'Pipeta 10 a 20 kg', 1, 2, 1, 2],
    ['m2', 'pipeta', 'Pipeta para gatos', 1, 12, 0, 0],
    ['m8', 'desparasitacion', 'Comprimido masticable', 2, 25, 0, 0],
    ['m10', 'pipeta', 'Pipeta más de 20 kg', 2, 40, 0, 0],
    ['m12', 'desparasitacion', 'Comprimido masticable', 3, 60, 0, 1],
  ];

  /*
   * Parte del día en que debería cumplirse y calcula la venta hacia atrás. En los fines de mes el
   * vencimiento real puede caer hasta 3 días antes, nunca después: los grupos se mantienen.
   */
  function ventasDe([mascotaId, tipo, producto, meses, dias, avisos, anteriores], hoy) {
    const ultima = Core.sumarMeses(Core.sumarDias(hoy, dias), -meses);
    return Array.from({ length: anteriores + 1 }, (_, i) => {
      const venta = Core.sumarMeses(ultima, -meses * i);
      return {
        mascotaId, tipo, producto, vence: Core.sumarMeses(venta, meses), avisos: i ? 1 : avisos, venta, meses, vigente: i === 0,
      };
    });
  }

  function crear(ahora = new Date()) {
    const hoy = Core.hoy(ahora);
    return {
      version: 1,
      local: Core.LOCAL_INICIAL,
      telefonoPrueba: '',
      borrador: null,
      mascotas: MASCOTAS.map(([nombre, especie, dueno], i) => ({
        id: `m${i + 1}`, nombre, especie, dueno, telefono: '', ejemplo: true, activa: true, telefonoMal: false,
      })),
      turnos: TURNOS.map(([dias, hora, mascotaId, motivo, estado, avisos, notas = []], i) => ({
        id: `t${i + 1}`, mascotaId, motivo, fecha: Core.sumarDias(hoy, dias), hora, estado, avisos,
        notas: notas.map((nota) => ({ ...nota })),
      })),
      preventivos: [
        ...VACUNAS.map(([mascotaId, producto, dias, avisos]) => ({
          mascotaId, tipo: 'vacuna', producto, vence: Core.sumarDias(hoy, dias), avisos, venta: null, meses: null, vigente: true,
        })),
        ...VENTAS.flatMap((venta) => ventasDe(venta, hoy)),
      ].map((p, i) => ({ id: `p${i + 1}`, ...p })),
    };
  }

  // Separa lo cargado a mano y le cambia el id solo si coincide con el de un ejemplo nuevo.
  function conservar(lista, ejemplos, prefijo, esPropio) {
    const usados = new Set([...lista, ...ejemplos].map((x) => x.id));
    const deEjemplo = new Set(ejemplos.map((x) => x.id));
    let n = 1;
    return lista.filter(esPropio).map((x) => {
      if (!deEjemplo.has(x.id)) return { previo: x.id, item: x };
      while (usados.has(prefijo + n)) n += 1;
      usados.add(prefijo + n);
      return { previo: x.id, item: { ...x, id: prefijo + n } };
    });
  }

  /*
   * Vuelve a crear los ejemplos con fecha de hoy y conserva lo cargado a mano,
   * incluidos los turnos y las ventas de una mascota de ejemplo (se reconocen por su id).
   * El nombre del local, el teléfono de prueba y el borrador se vacían: son de la visita anterior.
   */
  function renovar(estado, ahora = new Date()) {
    const nuevo = crear(ahora);
    const idsEjemplo = new Set(nuevo.mascotas.map((m) => m.id));

    const mascotas = conservar(estado.mascotas, nuevo.mascotas, 'm', (m) => !m.ejemplo);
    const propias = new Map(mascotas.map(({ previo, item }) => [previo, item.id]));
    const mascotaDe = (x) => (propias.has(x.mascotaId) ? { ...x, mascotaId: propias.get(x.mascotaId) } : x);

    const cargados = (lista, ejemplos, prefijo) => {
      const deEjemplo = new Set(ejemplos.map((x) => x.id));
      return conservar(lista, ejemplos, prefijo, (x) => propias.has(x.mascotaId)
        || (idsEjemplo.has(x.mascotaId) && !deEjemplo.has(x.id))).map(({ item }) => mascotaDe(item));
    };
    const turnos = cargados(estado.turnos, nuevo.turnos, 't');
    const preventivos = cargados(estado.preventivos, nuevo.preventivos, 'p');

    const lugar = (t) => `${t.fecha} ${t.hora}`;
    const ocupados = new Set(turnos.filter((t) => t.estado !== 'cancelado').map(lugar));
    // La venta vigente cargada a mano reemplaza a las de ejemplo de esa mascota y ese tipo.
    // Si las cargadas a mano son solo historial, la de ejemplo es más nueva y sigue vigente.
    const producto = (p) => `${p.mascotaId} ${p.tipo}`;
    const vendidos = new Set(preventivos.filter((p) => p.vigente).map(producto));
    return {
      ...nuevo,
      local: Core.LOCAL_INICIAL,
      mascotas: [...nuevo.mascotas, ...mascotas.map(({ item }) => item)],
      turnos: [...nuevo.turnos.filter((t) => t.estado === 'cancelado' || !ocupados.has(lugar(t))), ...turnos],
      preventivos: [...nuevo.preventivos.filter((p) => !vendidos.has(producto(p))), ...preventivos],
    };
  }

  const Ejemplos = Object.freeze({ crear, renovar });

  raiz.Ejemplos = Ejemplos;
  if (enNode) module.exports = Ejemplos;
})(globalThis);
