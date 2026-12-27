/*
 * Mascota al día: dónde quedan guardados los datos.
 * Un archivo SQLite por veterinaria, con el módulo que ya trae Node. Se guarda solo lo que cambió,
 * en una transacción: un corte de luz deja lo anterior o lo nuevo, nunca la mitad.
 *
 * Los turnos y las ventas viejos pasan a "archivado": siguen en la base, pero no viajan en cada consulta.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = cargarSqlite();
const Envios = require('./envios.js');

// Node avisa en cada arranque que este módulo es nuevo. En la ventana del programa solo confunde.
function cargarSqlite() {
  const original = process.emitWarning;
  process.emitWarning = (aviso, ...resto) => { if (!/SQLite/.test(String(aviso))) original.call(process, aviso, ...resto); };
  try {
    return require('node:sqlite');
  } catch (_) {
    throw new Error('Hace falta Node.js 24 o más nuevo. Bajalo de https://nodejs.org.');
  } finally {
    process.emitWarning = original;
  }
}

/*
 * Cada versión de la base es un paso más. Los pasos ya publicados no se tocan nunca: se agrega otro al final.
 * Antes de aplicar pasos a una base con datos se hace una copia.
 */
const PASOS = [
  (db) => db.exec(`
    CREATE TABLE ajustes (clave TEXT PRIMARY KEY, valor TEXT NOT NULL);
    CREATE TABLE mascotas (orden INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, datos TEXT NOT NULL);
    CREATE TABLE turnos (orden INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, mascota TEXT NOT NULL, archivado INTEGER NOT NULL DEFAULT 0, datos TEXT NOT NULL);
    CREATE INDEX turnos_mascota ON turnos (mascota);
    CREATE TABLE preventivos (orden INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, mascota TEXT NOT NULL, archivado INTEGER NOT NULL DEFAULT 0, datos TEXT NOT NULL);
    CREATE INDEX preventivos_mascota ON preventivos (mascota);
    CREATE TABLE permisos (orden INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, datos TEXT NOT NULL);
    CREATE TABLE envios (orden INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, datos TEXT NOT NULL);
    CREATE TABLE mensajes (orden INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, datos TEXT NOT NULL);
    CREATE TABLE novedades (orden INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, datos TEXT NOT NULL);
    CREATE TABLE vistos (orden INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, datos TEXT NOT NULL);
    CREATE TABLE usuarios (usuario TEXT PRIMARY KEY, clave TEXT NOT NULL, creado INTEGER NOT NULL);
    CREATE TABLE sesiones (id TEXT PRIMARY KEY, usuario TEXT NOT NULL REFERENCES usuarios (usuario) ON DELETE CASCADE, creada INTEGER NOT NULL, usada INTEGER NOT NULL);
    CREATE TABLE registro (orden INTEGER PRIMARY KEY, cuando INTEGER NOT NULL, usuario TEXT NOT NULL, que TEXT NOT NULL);
  `),
];

// Con dueño: la fila es de una mascota y se puede archivar.
const TABLAS = [
  { nombre: 'mascotas', de: (d) => d.estado.mascotas },
  { nombre: 'turnos', de: (d) => d.estado.turnos, conDueno: true },
  { nombre: 'preventivos', de: (d) => d.estado.preventivos, conDueno: true },
  { nombre: 'permisos', de: (d) => d.estado.permisos || [] },
  { nombre: 'envios', de: (d) => d.envios, clave: (e) => String(e.n) },
  { nombre: 'mensajes', de: (d) => d.mensajes },
  { nombre: 'novedades', de: (d) => d.novedades },
  { nombre: 'vistos', de: (d) => d.vistos, clave: (x) => x },
];
const DEL_ESTADO = ['version', 'local', 'telefonoPrueba', 'horario'];
const DEL_PROGRAMA = ['version', 'uso', 'rev', 'dia', 'sal', 'proximo', 'cuenta'];
const DIAS_REGISTRO = 365;

class DatosIlegibles extends Error {}

function transaccion(db, hacer) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = hacer();
    db.exec('COMMIT');
    return r;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

// Copia completa y consistente, aunque el programa esté abierto.
function copiarA(db, destino) {
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const temporal = `${destino}.tmp`;
  fs.rmSync(temporal, { force: true });
  db.prepare('VACUUM INTO ?').run(temporal);
  fs.renameSync(temporal, destino);
}

// Falla con DatosIlegibles si el archivo no es una base sana de esta versión o de una anterior.
function conectar(archivo) {
  let db;
  try {
    db = new DatabaseSync(archivo, { timeout: 5000 });
    db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new DatosIlegibles('La base está dañada.');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version > PASOS.length) throw new DatosIlegibles('Los datos son de una versión más nueva del programa.');
    if (version < PASOS.length) {
      if (version > 0) copiarA(db, path.join(path.dirname(archivo), 'copias', `antes-de-actualizar-${version}-${Date.now()}.db`));
      transaccion(db, () => {
        for (const paso of PASOS.slice(version)) paso(db);
        db.exec(`PRAGMA user_version = ${PASOS.length}`);
      });
    }
    return db;
  } catch (error) {
    if (db && db.isOpen) db.close();
    // 11: dañada. 26: no es una base de datos. Lo demás (permisos, archivo en uso) no es culpa de los datos.
    if ([11, 26].includes(error.errcode)) throw new DatosIlegibles('La base está dañada.');
    throw error;
  }
}

function abrirBase(archivo, { alGuardar = () => {} } = {}) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const db = conectar(archivo);
  const preparadas = new Map();
  const sql = (texto) => {
    if (!preparadas.has(texto)) preparadas.set(texto, db.prepare(texto));
    return preparadas.get(texto);
  };
  const filas = (texto, ...valores) => sql(texto).all(...valores).map((f) => JSON.parse(f.datos));

  // null si la base está recién creada.
  function leer() {
    const guardados = sql('SELECT clave, valor FROM ajustes').all();
    if (!guardados.length) return null;
    let datos;
    try {
      const ajustes = Object.fromEntries(guardados.map(({ clave, valor }) => [clave, JSON.parse(valor)]));
      const sacar = (nombres, prefijo) => Object.fromEntries(nombres.filter((n) => `${prefijo}${n}` in ajustes).map((n) => [n, ajustes[`${prefijo}${n}`]]));
      const activos = (tabla) => filas(`SELECT datos FROM ${tabla} WHERE archivado = 0 ORDER BY orden`);
      const todos = (tabla) => filas(`SELECT datos FROM ${tabla} ORDER BY orden`);
      datos = Envios.validarDatos({
        ...sacar(DEL_PROGRAMA, 'programa.'),
        estado: {
          ...sacar(DEL_ESTADO, 'estado.'), borrador: null,
          mascotas: todos('mascotas'), turnos: activos('turnos'), preventivos: activos('preventivos'), permisos: todos('permisos'),
        },
        envios: todos('envios'), mensajes: todos('mensajes'), novedades: todos('novedades'), vistos: todos('vistos'),
      });
    } catch (_) {
      datos = null;
    }
    if (!datos) throw new DatosIlegibles('Hay datos que no se pueden leer.');
    return datos;
  }

  // Los ids se vuelven a usar cuando se borra lo último: lo nuevo no puede pisar lo archivado con ese id.
  function apartarArchivado(nombre, id, x) {
    const viejo = sql(`SELECT orden, datos FROM ${nombre} WHERE id = ? AND archivado = 1`).get(id);
    if (!viejo) return;
    const antes = JSON.parse(viejo.datos);
    const cual = (y) => JSON.stringify([y.mascotaId, y.fecha, y.hora, y.venta, y.vence, y.producto]);
    if (cual(antes) === cual(x)) return; // es el mismo, que vuelve
    const otro = `${id}-${viejo.orden}`;
    sql(`UPDATE ${nombre} SET id = ?, datos = ? WHERE orden = ?`).run(otro, JSON.stringify({ ...antes, id: otro }), viejo.orden);
  }

  function guardarTabla({ nombre, de, conDueno, clave = (x) => x.id }, previos, nuevos, archivar) {
    const [antes, despues] = [previos ? de(previos) : [], de(nuevos)];
    if (antes === despues) return;
    const anteriores = new Map(antes.map((x) => [clave(x), x]));
    for (const x of despues) {
      const id = clave(x);
      const previo = anteriores.get(id);
      anteriores.delete(id);
      if (previo === x) continue;
      if (conDueno) {
        if (!previo) apartarArchivado(nombre, id, x);
        sql(`INSERT INTO ${nombre} (id, mascota, archivado, datos) VALUES (?, ?, 0, ?)
          ON CONFLICT (id) DO UPDATE SET mascota = excluded.mascota, archivado = 0, datos = excluded.datos`).run(id, x.mascotaId, JSON.stringify(x));
      } else sql(`INSERT INTO ${nombre} (id, datos) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET datos = excluded.datos`).run(id, JSON.stringify(x));
    }
    for (const id of anteriores.keys()) { // los que ya no están
      if (archivar.has(id)) sql(`UPDATE ${nombre} SET archivado = 1 WHERE id = ?`).run(id);
      else sql(`DELETE FROM ${nombre} WHERE id = ?`).run(id);
      if (nombre === 'mascotas') for (const t of ['turnos', 'preventivos']) sql(`DELETE FROM ${t} WHERE mascota = ?`).run(id);
    }
  }

  /*
   * Guarda la diferencia entre los datos anteriores (null la primera vez) y los nuevos.
   * archivar: ids de turnos y preventivos que salen de la memoria pero quedan en la base.
   * anotacion: { cuando, usuario, que } para el registro de quién cambió qué.
   */
  function guardar(previos, nuevos, { archivar = new Set(), anotacion = null } = {}) {
    transaccion(db, () => {
      const poner = (prefijo, nombres, antes, despues) => {
        for (const n of nombres) {
          if (despues[n] === undefined || (antes && antes[n] === despues[n])) continue;
          sql('INSERT INTO ajustes (clave, valor) VALUES (?, ?) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor').run(prefijo + n, JSON.stringify(despues[n]));
        }
      };
      poner('programa.', DEL_PROGRAMA, previos, nuevos);
      poner('estado.', DEL_ESTADO, previos && previos.estado, nuevos.estado);
      for (const tabla of TABLAS) guardarTabla(tabla, previos, nuevos, archivar);
      if (anotacion) sql('INSERT INTO registro (cuando, usuario, que) VALUES (?, ?, ?)').run(anotacion.cuando, anotacion.usuario, anotacion.que);
      alGuardar();
    });
  }

  // Lo que ya salió de la memoria, de una mascota.
  function historial(mascota) {
    const buscar = (tabla) => filas(`SELECT datos FROM ${tabla} WHERE mascota = ? AND archivado = 1 ORDER BY orden`, mascota);
    return { turnos: buscar('turnos'), preventivos: buscar('preventivos') };
  }

  function limpiarRegistro(ahora) {
    sql('DELETE FROM registro WHERE cuando < ?').run(ahora.getTime() - DIAS_REGISTRO * 24 * 60 * 60 * 1000);
  }

  return {
    leer, guardar, historial, limpiarRegistro, sql,
    copiar: (destino) => copiarA(db, destino),
    cerrar: () => { preparadas.clear(); if (db.isOpen) db.close(); },
  };
}

module.exports = { abrirBase, DatosIlegibles };
