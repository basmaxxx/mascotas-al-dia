/*
 * Mascota al día: copias de seguridad.
 *   node servidor/copias.js crear                 hace una copia ahora
 *   node servidor/copias.js listar                muestra las que hay
 *   node servidor/copias.js probar <archivo>      la abre y dice qué tiene adentro, sin tocar nada
 *   node servidor/copias.js restaurar <archivo>   vuelve a esa copia (con el programa cerrado)
 *
 * El programa hace una por día en datos/copias. Si COPIA_CARPETA está en .env, deja además una copia
 * cifrada ahí: tiene que ser otro disco u otra computadora. Se cifra con COPIA_CLAVE, así que sin esa
 * clave no se puede recuperar nada: guardala también en otro lado.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, scryptSync, createCipheriv, createDecipheriv } = require('node:crypto');
const Core = require('../js/core.js');
const { abrirBase } = require('./base.js');

const DIAS = 30;    // copias diarias que se conservan
const MESES = 12;   // y la primera de cada mes
const MARCA = Buffer.from('MASCOTA1');
const LARGO_CLAVE = 16;

// Archivo cifrado: marca, sal (16), iv (12), sello (16) y contenido. El sello detecta cualquier cambio.
const derivar = (clave, sal) => scryptSync(clave, sal, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

function cifrar(contenido, clave) {
  const [sal, iv] = [randomBytes(16), randomBytes(12)];
  const c = createCipheriv('aes-256-gcm', derivar(clave, sal), iv);
  const cuerpo = Buffer.concat([c.update(contenido), c.final()]);
  return Buffer.concat([MARCA, sal, iv, c.getAuthTag(), cuerpo]);
}

// null si la clave no es la correcta o el archivo está dañado.
function descifrar(archivo, clave) {
  const [sal, iv, sello, cuerpo] = [archivo.subarray(8, 24), archivo.subarray(24, 36), archivo.subarray(36, 52), archivo.subarray(52)];
  try {
    const d = createDecipheriv('aes-256-gcm', derivar(clave, sal), iv);
    d.setAuthTag(sello);
    return Buffer.concat([d.update(cuerpo), d.final()]);
  } catch (_) {
    return null;
  }
}

const NOMBRE = /^mascota-(\d{4}-\d{2}-\d{2})\.db(\.cifrada)?$/;

function podar(carpeta, hoy) {
  const copias = fs.readdirSync(carpeta).map((nombre) => NOMBRE.exec(nombre)).filter(Boolean).sort((a, b) => (a[1] < b[1] ? -1 : 1));
  const meses = new Set();
  for (const [nombre, dia] of copias) {
    const mes = dia.slice(0, 7);
    const primera = !meses.has(mes);
    meses.add(mes);
    const reciente = dia > Core.sumarDias(hoy, -DIAS);
    if (!reciente && !(primera && dia > Core.sumarMeses(hoy, -MESES))) fs.rmSync(path.join(carpeta, nombre), { force: true });
  }
}

/*
 * La copia del día: se hace una sola vez, salvo que se pida otra. Devuelve { problema, afuera }.
 * Un problema con la copia nunca frena el programa: se muestra.
 */
function copiaDelDia(base, carpetaDatos, { copiaCarpeta, copiaClave }, ahora, forzar = false) {
  const hoy = Core.hoy(ahora);
  const nombre = `mascota-${hoy}.db`;
  const local = path.join(carpetaDatos, 'copias', nombre);
  const afuera = Boolean(copiaCarpeta);
  try {
    if (forzar || !fs.existsSync(local)) {
      base.copiar(local);
      podar(path.dirname(local), hoy);
    }
  } catch (_) {
    return { problema: 'No se pudo hacer la copia de seguridad de hoy. Revisá el espacio en disco.', afuera };
  }
  if (!afuera) return { problema: null, afuera };
  if (copiaClave.length < LARGO_CLAVE) return { problema: `COPIA_CLAVE tiene que tener al menos ${LARGO_CLAVE} caracteres en .env. No se hace la copia externa.`, afuera };
  try {
    const destino = path.join(copiaCarpeta, `${nombre}.cifrada`);
    if (forzar || !fs.existsSync(destino)) {
      // La carpeta tiene que existir: si es un disco desconectado, crearla escondería el problema.
      fs.writeFileSync(`${destino}.tmp`, cifrar(fs.readFileSync(local), copiaClave));
      fs.renameSync(`${destino}.tmp`, destino);
      podar(copiaCarpeta, hoy);
    }
  } catch (_) {
    return { problema: 'No se pudo guardar la copia externa. Revisá que la carpeta de COPIA_CARPETA esté conectada.', afuera };
  }
  return { problema: null, afuera };
}

// Deja en `destino` una base común a partir de una copia, cifrada o no. Devuelve null, o por qué no se pudo.
function preparar(archivo, clave, destino) {
  let contenido;
  try {
    contenido = fs.readFileSync(archivo);
  } catch (_) {
    return 'No se puede leer ese archivo.';
  }
  if (contenido.subarray(0, 8).equals(MARCA)) {
    if (!clave) return 'Esa copia está cifrada. Falta COPIA_CLAVE en .env.';
    contenido = descifrar(contenido, clave);
    if (!contenido) return 'COPIA_CLAVE no es la de esa copia, o el archivo está dañado.';
  }
  fs.writeFileSync(destino, contenido);
  return null;
}

function resumen(archivo) {
  const base = abrirBase(archivo);
  try {
    const datos = base.leer();
    if (!datos) return null;
    const { estado } = datos;
    return { local: estado.local, dia: datos.dia, uso: datos.uso, mascotas: estado.mascotas.length, turnos: estado.turnos.length };
  } finally {
    base.cerrar();
  }
}

// Lo que hay que rescatar de la base que se reemplaza: los usuarios de hoy. null si no se puede abrir.
function usuariosActuales(archivoBase) {
  if (!fs.existsSync(archivoBase) || !fs.statSync(archivoBase).size) return null;
  try {
    const base = abrirBase(archivoBase); // al abrirla se termina de deshacer lo que un corte dejó a medias
    try {
      return base.sql('SELECT usuario, clave, creado FROM usuarios').all();
    } finally {
      base.cerrar();
    }
  } catch (_) {
    return null;
  }
}

/*
 * Devuelve { ok, texto }. La base actual no se borra: queda al lado con otro nombre.
 * Una copia vieja no puede devolverle el acceso a quien ya no lo tiene: se conservan los usuarios de hoy.
 */
function restaurar(copia, archivoBase, clave, ahora) {
  const nueva = `${archivoBase}.restaurando`;
  fs.mkdirSync(path.dirname(archivoBase), { recursive: true });
  fs.rmSync(nueva, { force: true });
  let que;
  try {
    const problema = preparar(copia, clave, nueva);
    if (problema) return { ok: false, texto: problema };
    que = resumen(nueva);
    if (!que) throw new Error('vacía');
  } catch (_) {
    fs.rmSync(nueva, { force: true });
    return { ok: false, texto: 'Esa copia no se puede usar: está dañada o es de una versión más nueva del programa.' };
  }
  const usuarios = usuariosActuales(archivoBase);
  const base = abrirBase(nueva);
  base.sql('DELETE FROM sesiones').run();
  if (usuarios && usuarios.length) {
    base.sql('DELETE FROM usuarios').run();
    for (const u of usuarios) base.sql('INSERT INTO usuarios (usuario, clave, creado) VALUES (?, ?, ?)').run(u.usuario, u.clave, u.creado);
  }
  base.cerrar();
  let anterior = null;
  if (fs.existsSync(archivoBase)) {
    anterior = archivoBase.replace(/\.db$/, `-antes-de-restaurar-${ahora.getTime()}.db`);
    // El diario de un corte va con su base: al lado de la restaurada, SQLite lo aplicaría y la rompería.
    if (fs.existsSync(`${archivoBase}-journal`)) fs.renameSync(`${archivoBase}-journal`, `${anterior}-journal`);
    fs.renameSync(archivoBase, anterior);
  }
  fs.rmSync(`${archivoBase}-journal`, { force: true });
  fs.renameSync(nueva, archivoBase);
  return {
    ok: true,
    texto: `Listo: volvieron los datos de ${que.local} del ${Core.fechaLarga(que.dia)} (${que.mascotas} mascotas).${anterior ? ` Lo que había quedó en ${path.basename(anterior)}.` : ''}${
      usuarios && usuarios.length ? '' : ' Los usuarios y contraseñas son los de la copia: revisalos con usuarios.js listar.'}`,
  };
}

module.exports = { copiaDelDia, restaurar, resumen, cifrar, descifrar };

// ---------- Consola ----------

function principal() {
  const { leerConfig, leerArchivoEnv, carpetaDeInstalacion, fijarZona } = require('./meta.js');
  const { archivoDeBase, puertoLibre } = require('./servidor.js');
  const carpeta = carpetaDeInstalacion();
  const config = leerConfig(leerArchivoEnv(carpeta));
  if (config.grave) { console.log(config.grave); process.exitCode = 1; return undefined; }
  fijarZona(config);
  const datos = path.join(carpeta, 'datos');
  const base = archivoDeBase(datos, config.uso);
  const [accion, archivo] = process.argv.slice(2).filter((x, i, todos) => x !== '--carpeta' && todos[i - 1] !== '--carpeta');
  const decir = (texto, bien = true) => { console.log(texto); process.exitCode = bien ? 0 : 1; };

  if (accion === 'crear') {
    if (!fs.existsSync(base)) return decir('Todavía no hay datos para copiar.', false);
    const abierta = abrirBase(base);
    const r = copiaDelDia(abierta, datos, config, new Date(), true);
    abierta.cerrar();
    return decir(r.problema || `Copia hecha en ${path.join(datos, 'copias')}${r.afuera ? ` y, cifrada, en ${config.copiaCarpeta}` : ''}.`, !r.problema);
  }
  if (accion === 'listar') {
    for (const lugar of [path.join(datos, 'copias'), config.copiaCarpeta].filter((x) => x && fs.existsSync(x))) {
      console.log(lugar);
      for (const nombre of fs.readdirSync(lugar).filter((x) => /\.db(\.cifrada)?$/.test(x)).sort()) console.log(`  ${nombre}`);
    }
    return undefined;
  }
  if (accion === 'probar' && archivo) {
    const temporal = path.join(datos, `prueba-${Date.now()}.db`);
    fs.mkdirSync(datos, { recursive: true });
    try {
      const problema = preparar(archivo, config.copiaClave, temporal);
      const que = !problema && resumen(temporal);
      return decir(problema || `La copia sirve: ${que.local}, ${Core.fechaLarga(que.dia)}, ${que.mascotas} mascotas y ${que.turnos} turnos.`, !problema);
    } catch (_) {
      return decir('Esa copia no se puede usar.', false);
    } finally {
      fs.rmSync(temporal, { force: true });
    }
  }
  if (accion === 'restaurar' && archivo) {
    return puertoLibre(config.puertoApp).then((libre) => {
      if (!libre) return decir('El programa está abierto. Cerralo y probá de nuevo.', false);
      const r = restaurar(archivo, base, config.copiaClave, new Date());
      return decir(r.texto, r.ok);
    });
  }
  return decir('Usá: node servidor/copias.js crear | listar | probar <archivo> | restaurar <archivo>', false);
}

if (require.main === module) principal();
