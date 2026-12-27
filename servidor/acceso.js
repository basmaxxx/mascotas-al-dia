/*
 * Mascota al día: quién puede entrar. Solo en producción; la demo no pide usuario.
 * Las contraseñas se guardan con scrypt y una sal propia; de cada sesión, solo la huella. Quien se lleve
 * el archivo de datos no obtiene ni unas ni otras.
 */
'use strict';

const { randomBytes, scrypt, createHash, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const MINUTO = 60 * 1000;
const DIA = 24 * 60 * MINUTO;
const SIN_USO_MS = 7 * DIA;
const MAXIMO_MS = 30 * DIA;
const VENTANA_MS = 15 * MINUTO;
const FALLOS_POR_ORIGEN = 10;
const FALLOS_POR_USUARIO = 50;
const A_LA_VEZ = 4;           // cada verificación usa 32 MB
const LARGO_MINIMO = 10;
const LARGO_MAXIMO = 200;
const USUARIO = /^[a-z0-9][a-z0-9._-]{1,29}$/;

const derivar = promisify(scrypt);
const COSTO = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const huella = (texto) => createHash('sha256').update(texto).digest('hex');

async function cifrarClave(clave) {
  const sal = randomBytes(16);
  return `scrypt$${sal.toString('hex')}$${(await derivar(clave.normalize('NFC'), sal, 32, COSTO)).toString('hex')}`;
}

async function esLaClave(clave, guardada) {
  const [, sal, esperada] = guardada.split('$');
  const obtenida = await derivar(clave.normalize('NFC'), Buffer.from(sal, 'hex'), 32, COSTO);
  return timingSafeEqual(obtenida, Buffer.from(esperada, 'hex'));
}

// Para tardar lo mismo cuando el usuario no existe.
const NADIE = `scrypt$${'0'.repeat(32)}$${'0'.repeat(64)}`;

// null si sirve, o por qué no.
function problemaDeClave(clave, usuario = '') {
  if (typeof clave !== 'string' || clave.length < LARGO_MINIMO) return `La contraseña tiene que tener al menos ${LARGO_MINIMO} caracteres.`;
  if (clave.length > LARGO_MAXIMO) return 'La contraseña es demasiado larga.';
  if (new Set(clave).size < 5 || (usuario && clave.toLowerCase().includes(usuario))) return 'Esa contraseña es fácil de adivinar. Usá varias palabras.';
  return null;
}

function crearAcceso(base, reloj = () => new Date()) {
  const fallos = new Map(); // 'origen x' o 'usuario x' → { cuantos, desde }
  let verificando = 0;

  const vigentes = (clave) => {
    const f = fallos.get(clave);
    return f && reloj().getTime() - f.desde < VENTANA_MS ? f.cuantos : 0;
  };
  function sumarFallo(clave) {
    const ahora = reloj().getTime();
    if (fallos.size > 5000) for (const [k, f] of fallos) if (ahora - f.desde >= VENTANA_MS) fallos.delete(k);
    const cuantos = vigentes(clave);
    fallos.set(clave, cuantos ? { ...fallos.get(clave), cuantos: cuantos + 1 } : { cuantos: 1, desde: ahora });
  }

  const hayUsuarios = () => base.sql('SELECT 1 AS hay FROM usuarios LIMIT 1').get() !== undefined;
  const buscar = (usuario) => base.sql('SELECT usuario, clave FROM usuarios WHERE usuario = ?').get(usuario);

  // Con el límite de pedidos a la vez, muchos intentos juntos no dejan sin memoria al programa.
  async function verificar(usuario, clave, origen) {
    const claves = [`origen ${origen}`, `usuario ${usuario}`];
    if (vigentes(claves[0]) >= FALLOS_POR_ORIGEN || vigentes(claves[1]) >= FALLOS_POR_USUARIO) {
      return { ok: false, codigo: 429, error: 'Hubo muchos intentos. Esperá 15 minutos y probá de nuevo.' };
    }
    if (verificando >= A_LA_VEZ) return { ok: false, codigo: 429, error: 'Probá de nuevo en unos segundos.' };
    verificando += 1;
    // Se cuenta antes de verificar: varios intentos a la vez no se escapan del límite.
    claves.forEach(sumarFallo);
    try {
      const encontrado = buscar(usuario);
      const bien = await esLaClave(clave.slice(0, LARGO_MAXIMO + 1), encontrado ? encontrado.clave : NADIE);
      if (!encontrado || !bien) return { ok: false, codigo: 401, error: 'El usuario o la contraseña no coinciden.' };
      claves.forEach((k) => fallos.delete(k));
      return { ok: true };
    } finally {
      verificando -= 1;
    }
  }

  // { ok, sesion } | { ok: false, codigo, error }
  async function entrar(escrito, clave, origen) {
    if (typeof escrito !== 'string' || typeof clave !== 'string') return { ok: false, codigo: 400, error: 'Completá usuario y contraseña.' };
    if (!hayUsuarios()) return { ok: false, codigo: 403, error: 'Todavía no hay usuarios. Los crea quien instaló el programa.' };
    const usuario = escrito.trim().toLowerCase().slice(0, 40);
    const r = await verificar(usuario, clave, origen);
    if (!r.ok) return r;
    const sesion = randomBytes(32).toString('base64url');
    const ahora = reloj().getTime();
    base.sql('DELETE FROM sesiones WHERE usada < ? OR creada < ?').run(ahora - SIN_USO_MS, ahora - MAXIMO_MS);
    base.sql('INSERT INTO sesiones (id, usuario, creada, usada) VALUES (?, ?, ?, ?)').run(huella(sesion), usuario, ahora, ahora);
    return { ok: true, sesion };
  }

  // Quién es, o null si la sesión no existe o venció.
  function quienEs(sesion) {
    if (!sesion) return null;
    const id = huella(sesion);
    const s = base.sql('SELECT usuario, creada, usada FROM sesiones WHERE id = ?').get(id);
    const ahora = reloj().getTime();
    if (!s || ahora - s.usada >= SIN_USO_MS || ahora - s.creada >= MAXIMO_MS) return null;
    if (ahora - s.usada > 60 * MINUTO) base.sql('UPDATE sesiones SET usada = ? WHERE id = ?').run(ahora, id);
    return s.usuario;
  }

  const salir = (sesion) => { base.sql('DELETE FROM sesiones WHERE id = ?').run(huella(sesion)); };

  // Cierra las demás sesiones de ese usuario: si alguien más tenía la contraseña vieja, queda afuera.
  async function cambiarClave(usuario, actual, nueva, origen, sesion) {
    if (typeof actual !== 'string') return { ok: false, codigo: 400, error: 'Escribí tu contraseña actual.' };
    const problema = problemaDeClave(nueva, usuario);
    if (problema) return { ok: false, codigo: 400, error: problema };
    const r = await verificar(usuario, actual, origen);
    if (!r.ok) return r.codigo === 401 ? { ...r, codigo: 400, error: 'La contraseña actual no es esa.' } : r;
    base.sql('UPDATE usuarios SET clave = ? WHERE usuario = ?').run(await cifrarClave(nueva), usuario);
    base.sql('DELETE FROM sesiones WHERE usuario = ? AND id <> ?').run(usuario, huella(sesion));
    return { ok: true };
  }

  return { hayUsuarios, entrar, quienEs, salir, cambiarClave };
}

module.exports = { crearAcceso, cifrarClave, problemaDeClave, USUARIO, SIN_USO_MS, MAXIMO_MS, VENTANA_MS };
