/*
 * Mascota al día: textos de las plantillas que aprueba Meta.
 *   node servidor/plantillas.js crear    las manda a aprobar
 *   node servidor/plantillas.js estado   muestra si ya están aprobadas
 */
'use strict';

const Core = require('../js/core.js');
const { crearCliente, leerConfig, leerArchivoEnv, carpetaDeInstalacion } = require('./meta.js');

const IDIOMA = 'es_AR';
// WhatsApp exige decir cómo dejar de recibir avisos. "BAJA" la atiende envios.js.
const PIE = 'Respondé BAJA para no recibir más avisos.';

const PLANTILLAS = {
  turno: {
    nombre: 'recordatorio_turno',
    texto: 'Hola, {{1}}. Te escribimos de {{2}}. Te recordamos el turno de {{3}}: {{4}} a las {{5}}. Motivo: {{6}}. ¿Nos confirmás?',
    ejemplo: ['Ana', 'Veterinaria Ejemplo', 'Tango', 'martes 12 de mayo', '10:30', 'control'],
    botones: ['Confirmo', 'Cambiar horario', 'Cancelar'],
  },
  // La misma para antiparasitarios y vacunas: solo cambian los datos.
  preventivo: {
    nombre: 'recordatorio_preventivo',
    texto: 'Hola, {{1}}. Te escribimos de {{2}}. Según nuestra agenda, la fecha para {{3}} de {{4}} es el {{5}}. '
      + 'Cualquier duda, respondé este mensaje.',
    ejemplo: ['Ana', 'Veterinaria Ejemplo', 'la pipeta', 'Tango', '12 de mayo'],
    botones: ['Coordinar', 'Ya lo resolví'],
  },
};

const minuscula = (texto) => texto.charAt(0).toLowerCase() + texto.slice(1);

// Los datos de un turno o una venta, en el orden de los {{n}} de su plantilla.
function mensajeDe(estado, tipo, id) {
  const item = Core.buscar(estado[tipo === 'turno' ? 'turnos' : 'preventivos'], id);
  const mascota = Core.buscar(estado.mascotas, item.mascotaId);
  const comunes = [Core.nombreDeSaludo(mascota.dueno), estado.local];
  return {
    plantilla: PLANTILLAS[tipo].nombre,
    idioma: IDIOMA,
    parametros: tipo === 'turno'
      ? [...comunes, mascota.nombre, Core.fechaLarga(item.fecha), item.hora, minuscula(item.motivo)]
      : [...comunes, `la ${Core.nombrePreventivo(item)}`, mascota.nombre, Core.diaYMes(item.vence)],
  };
}

function definicion({ nombre, texto, ejemplo, botones }) {
  return {
    name: nombre,
    language: IDIOMA,
    category: 'UTILITY',
    components: [
      { type: 'BODY', text: texto, example: { body_text: [ejemplo] } },
      { type: 'FOOTER', text: PIE },
      { type: 'BUTTONS', buttons: botones.map((text) => ({ type: 'QUICK_REPLY', text })) },
    ],
  };
}

const ESTADOS = {
  APPROVED: 'aprobada', PENDING: 'en revisión', REJECTED: 'rechazada', PAUSED: 'pausada', DISABLED: 'deshabilitada', IN_APPEAL: 'en apelación',
};

// Devuelve true si salió todo bien.
async function ejecutar(accion, { config, base, fetch, escribir }) {
  if (accion !== 'crear' && accion !== 'estado') {
    escribir('Usá: node servidor/plantillas.js crear   o   node servidor/plantillas.js estado');
    return false;
  }
  if (!/^[\x21-\x7e]+$/.test(config.token) || !/^\d+$/.test(config.cuentaId)) {
    escribir('Completá META_TOKEN y META_WABA_ID en .env.');
    return false;
  }
  const { pedir } = crearCliente({ token: config.token, telefonoId: config.telefonoId, base, fetch });
  const ruta = `${config.cuentaId}/message_templates`;
  const r = await pedir(`${ruta}?fields=name,status,category,language&limit=100`);
  if (!r.ok) {
    escribir(`No se pudo consultar. ${r.motivo}`);
    return false;
  }
  const existentes = Array.isArray(r.cuerpo.data) ? r.cuerpo.data : [];
  let bien = true;
  for (const plantilla of Object.values(PLANTILLAS)) {
    const actual = existentes.find((x) => x && x.name === plantilla.nombre && x.language === IDIOMA);
    if (actual) {
      escribir(`${plantilla.nombre}: ${ESTADOS[actual.status] || 'estado desconocido'}.`);
      if (actual.category !== 'UTILITY') escribir('  Atención: Meta la clasificó como marketing. Puede costar más y tener otros límites.');
    } else if (accion === 'estado') {
      escribir(`${plantilla.nombre}: todavía no existe. Creala con "crear".`);
    } else {
      const creada = await pedir(ruta, { method: 'POST', body: JSON.stringify(definicion(plantilla)) });
      escribir(`${plantilla.nombre}: ${creada.ok ? 'mandada a aprobar.' : `no se pudo crear. ${creada.motivo}`}`);
      bien = bien && creada.ok;
    }
  }
  return bien;
}

module.exports = { PLANTILLAS, IDIOMA, mensajeDe, definicion, ejecutar };

if (require.main === module) {
  const config = leerConfig(leerArchivoEnv(carpetaDeInstalacion()));
  ejecutar(process.argv[2], { config, escribir: console.log }).then((bien) => { process.exitCode = bien ? 0 : 1; });
}
