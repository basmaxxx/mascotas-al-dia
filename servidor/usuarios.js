/*
 * Mascota al día: usuarios de una veterinaria. Se usa desde la consola de la computadora donde corre el programa.
 *   node servidor/usuarios.js crear <usuario>
 *   node servidor/usuarios.js clave <usuario>    cambia la contraseña y cierra sus sesiones
 *   node servidor/usuarios.js borrar <usuario>
 *   node servidor/usuarios.js listar
 */
'use strict';

const path = require('node:path');
const readline = require('node:readline');
const { abrirBase } = require('./base.js');
const { cifrarClave, problemaDeClave, USUARIO } = require('./acceso.js');
const { leerConfig, leerArchivoEnv, carpetaDeInstalacion } = require('./meta.js');
const { archivoDeBase } = require('./servidor.js');

// Lo que se escribe no se muestra.
function preguntarClave(texto) {
  return new Promise((listo) => {
    const consola = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    consola.question(texto, (respuesta) => { consola.close(); if (process.stdin.isTTY) process.stdout.write('\n'); listo(respuesta); });
    consola._writeToOutput = () => {};
  });
}

// Devuelve { ok, texto }. pedirClave: función que da la contraseña escrita.
async function ejecutar(base, accion, escrito, pedirClave, ahora = new Date()) {
  const usuario = String(escrito || '').toLowerCase();
  const existe = () => base.sql('SELECT 1 AS hay FROM usuarios WHERE usuario = ?').get(usuario) !== undefined;
  if (accion === 'listar') {
    const todos = base.sql('SELECT usuario FROM usuarios ORDER BY usuario').all().map((u) => u.usuario);
    return { ok: true, texto: todos.length ? todos.join('\n') : 'Todavía no hay usuarios.' };
  }
  if (!['crear', 'clave', 'borrar'].includes(accion) || !escrito) return { ok: false, texto: 'Usá: node servidor/usuarios.js crear | clave | borrar <usuario>, o listar' };
  if (!USUARIO.test(usuario)) return { ok: false, texto: 'El usuario lleva de 2 a 30 letras sin acento, números, puntos o guiones.' };
  if (accion === 'crear' && existe()) return { ok: false, texto: 'Ese usuario ya existe. Para cambiarle la contraseña usá "clave".' };
  if (accion !== 'crear' && !existe()) return { ok: false, texto: 'Ese usuario no existe.' };
  if (accion === 'borrar') {
    base.sql('DELETE FROM usuarios WHERE usuario = ?').run(usuario);
    return { ok: true, texto: `Se borró ${usuario}. Ya no puede entrar.` };
  }
  const clave = await pedirClave();
  const problema = problemaDeClave(clave, usuario);
  if (problema) return { ok: false, texto: problema };
  const cifrada = await cifrarClave(clave);
  if (accion === 'crear') base.sql('INSERT INTO usuarios (usuario, clave, creado) VALUES (?, ?, ?)').run(usuario, cifrada, ahora.getTime());
  else {
    base.sql('UPDATE usuarios SET clave = ? WHERE usuario = ?').run(cifrada, usuario);
    base.sql('DELETE FROM sesiones WHERE usuario = ?').run(usuario);
  }
  return { ok: true, texto: accion === 'crear' ? `Listo: ${usuario} ya puede entrar.` : `Listo: cambió la contraseña de ${usuario}.` };
}

module.exports = { ejecutar };

async function principal() {
  const carpeta = carpetaDeInstalacion();
  const { uso, grave } = leerConfig(leerArchivoEnv(carpeta));
  if (grave || uso !== 'produccion') {
    console.log(grave || 'La demo no usa contraseñas. Poné USO=produccion en .env.');
    process.exitCode = 1;
    return;
  }
  const [accion, usuario] = process.argv.slice(2).filter((x, i, todos) => x !== '--carpeta' && todos[i - 1] !== '--carpeta');
  const base = abrirBase(archivoDeBase(path.join(carpeta, 'datos'), uso));
  try {
    const r = await ejecutar(base, accion, usuario, () => preguntarClave('Contraseña (no se ve al escribir): '));
    console.log(r.texto);
    process.exitCode = r.ok ? 0 : 1;
  } finally {
    base.cerrar();
  }
}

if (require.main === module) principal();
