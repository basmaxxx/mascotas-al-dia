/*
 * Mascota al día: reglas del negocio.
 * Funciones puras: reciben un estado, devuelven uno nuevo y nunca modifican el recibido.
 * Contrato en docs/PLAN.md.
 */
(function (raiz) {
  'use strict';

  const VERSION = 1;
  const LOCAL_INICIAL = 'Tu veterinaria';
  const DIAS_AVISO = 30;
  const MAX_CANDIDATOS = 3;

  // Antiparasitarios: meses que puede durar un producto y días de anticipación del recordatorio.
  const DURACIONES = Object.freeze([1, 2, 3]);
  const DIAS_ANTES = 3;

  const HORARIOS = Object.freeze(Array.from({ length: 20 }, (_, i) =>
    `${dos(9 + Math.floor(i / 2))}:${i % 2 ? '30' : '00'}`));

  const MOTIVOS = Object.freeze([
    'Consulta', 'Vacunación', 'Control', 'Peluquería', 'Cirugía', 'Pipeta y desparasitación',
  ]);

  const ESPECIES = Object.freeze(['perro', 'gato', 'otro']);
  const ESTADOS = ['pendiente', 'avisado', 'confirmado', 'reprogramado', 'cancelado'];

  // Vacunas: días de anticipación del recordatorio. Solo para las que se registraron como aplicadas.
  const DIAS_ANTES_VACUNA = 7;
  // Un turno a más de dos años es casi siempre un error al escribir el año.
  const MESES_MAXIMOS = 24;
  const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
  const PASOS = Object.freeze([10, 15, 20, 30, 40, 60]);

  // Por cada tipo de preventivo: cómo se nombra y qué motivo de turno lo resuelve.
  const PREVENTIVOS = {
    vacuna: { nombre: 'vacuna', motivo: 'Vacunación' },
    pipeta: { nombre: 'pipeta', motivo: 'Pipeta y desparasitación', plazo: 'de la pipeta', otro: 'otra' },
    desparasitacion: {
      nombre: 'desparasitación', motivo: 'Pipeta y desparasitación', plazo: 'del antiparasitario', otro: 'otro',
    },
  };

  const ANTIPARASITARIOS = ['pipeta', 'desparasitacion'];

  // Respuestas que solo dejan una nota, con el texto que se usa si no se escribe otro.
  const NOTAS = {
    pregunta: 'Hizo una pregunta.',
    llega_tarde: 'Avisó que llega tarde.',
    no_contesta: 'No contestó el recordatorio.',
  };

  const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
    'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  // ---------- Utilidades ----------

  function dos(n) {
    return String(n).padStart(2, '0');
  }

  function tiene(objeto, clave) {
    return Object.prototype.hasOwnProperty.call(objeto, clave);
  }

  function limpiar(texto) {
    return texto === null || texto === undefined ? '' : String(texto).replace(/\s+/g, ' ').trim();
  }

  // Para comparar nombres sin que importen mayúsculas ni acentos.
  function clave(texto) {
    return limpiar(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  function comparar(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
  }

  function falla(errores) {
    return { ok: false, errores };
  }

  // Índices de las listas largas. El estado nunca se modifica: valen mientras la lista sea la misma.
  const LISTA_CORTA = 50;
  const indicesPorId = new WeakMap();
  const indicesPorMascota = new WeakMap();

  function porId(lista, id) {
    if (lista.length < LISTA_CORTA) return lista.find((x) => x.id === id) || null;
    if (!indicesPorId.has(lista)) indicesPorId.set(lista, new Map(lista.map((x) => [x.id, x])));
    return indicesPorId.get(lista).get(id) || null;
  }

  function deMascota(lista, mascotaId) {
    if (lista.length < LISTA_CORTA) return lista.filter((x) => x.mascotaId === mascotaId);
    if (!indicesPorMascota.has(lista)) {
      const indice = new Map();
      for (const x of lista) {
        if (indice.has(x.mascotaId)) indice.get(x.mascotaId).push(x);
        else indice.set(x.mascotaId, [x]);
      }
      indicesPorMascota.set(lista, indice);
    }
    return indicesPorMascota.get(lista).get(mascotaId) || [];
  }

  function reemplazar(lista, id, cambios) {
    return lista.map((x) => (x.id === id ? { ...x, ...cambios } : x));
  }

  function nuevoId(lista, prefijo) {
    const mayor = lista.reduce((max, { id }) => {
      const n = id.startsWith(prefijo) ? Number(id.slice(prefijo.length)) : NaN;
      return Number.isSafeInteger(n) && n > max ? n : max;
    }, 0);
    return prefijo + (mayor + 1);
  }

  function esAntiparasitario(tipo) {
    return ANTIPARASITARIOS.includes(tipo);
  }

  // ---------- Fechas (siempre locales) ----------

  function partes(fecha) {
    const m = typeof fecha === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
    if (!m) return null;
    const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (anio < 1000) return null;
    const d = new Date(anio, mes - 1, dia, 12);
    return d.getMonth() === mes - 1 && d.getDate() === dia ? { anio, mes, dia } : null;
  }

  function hoy(ahora = new Date()) {
    return `${String(ahora.getFullYear()).padStart(4, '0')}-${dos(ahora.getMonth() + 1)}-${dos(ahora.getDate())}`;
  }

  function sumarDias(fecha, n) {
    const p = partes(fecha);
    // Al mediodía, para que un cambio de hora nunca mueva el día.
    return p ? hoy(new Date(p.anio, p.mes - 1, p.dia + n, 12)) : '';
  }

  // Si el mes de destino es más corto, usa su último día: 31 de enero + 1 = 28 o 29 de febrero.
  function sumarMeses(fecha, n) {
    const p = partes(fecha);
    if (!p) return '';
    const ultimo = new Date(p.anio, p.mes + n, 0, 12).getDate();
    return hoy(new Date(p.anio, p.mes - 1 + n, Math.min(p.dia, ultimo), 12));
  }

  function diasEntre(desde, hasta) {
    const a = partes(desde);
    const b = partes(hasta);
    if (!a || !b) return NaN;
    return Math.round((Date.UTC(b.anio, b.mes - 1, b.dia) - Date.UTC(a.anio, a.mes - 1, a.dia)) / 86400000);
  }

  function diaYMes(fecha) {
    const p = partes(fecha);
    return p ? `${p.dia} de ${MESES[p.mes - 1]}` : '';
  }

  function fechaLarga(fecha) {
    const p = partes(fecha);
    return p ? `${DIAS[new Date(p.anio, p.mes - 1, p.dia, 12).getDay()]} ${diaYMes(fecha)}` : '';
  }

  // Un horario que empieza en este mismo minuto ya cuenta como pasado.
  function yaPaso(fecha, hora, ahora = new Date()) {
    const actual = `${hoy(ahora)} ${dos(ahora.getHours())}:${dos(ahora.getMinutes())}`;
    return `${fecha} ${hora}` <= actual;
  }

  // ---------- Teléfonos y WhatsApp ----------

  const TELEFONO_INVALIDO = 'Revisá el teléfono. Escribilo con código de área, por ejemplo 11 5555-1234.';

  function normalizarTelefono(texto) {
    const limpio = String(texto === null || texto === undefined ? '' : texto)
      // Marcas invisibles que aparecen al pegar desde contactos, y separadores.
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
      .replace(/[\s().\/\-\u2010-\u2015\u2212]/g, '');
    if (!limpio) return { ok: false, error: 'Ingresá un teléfono.' };

    const invalido = { ok: false, error: TELEFONO_INVALIDO };
    if (!/^\+?\d+$/.test(limpio)) return invalido;

    let n = limpio.replace('+', '');
    let conPais = false;

    if (limpio[0] === '+') {
      if (!n.startsWith('54')) return /^[1-9]\d{7,14}$/.test(n) ? { ok: true, numero: n } : invalido;
      conPais = true;
      n = n.slice(2);
    } else if (n.startsWith('00')) {
      // Otro país solo se acepta con "+": un 00 de más podría terminar en un desconocido.
      if (!n.startsWith('0054')) return invalido;
      conPais = true;
      n = n.slice(4);
    } else if (n.startsWith('54') && n.length >= 12) {
      conPais = true;
      n = n.slice(2);
    }

    if (n.startsWith('9') && n.length >= 11) n = n.slice(1);
    if (n.startsWith('0')) n = n.slice(1);

    if (!conPais && /^15\d{8}$/.test(n)) n = '11' + n.slice(2);
    else if (!conPais && /^[2-9]\d{7}$/.test(n)) n = '11' + n;
    else if (n.length === 12) {
      // Código de área de 2 (solo 11), 3 o 4 cifras, seguido del 15.
      n = n.replace(/^(11|[23]\d{2}|[23]\d{3})15(\d+)$/, '$1$2');
    }

    return /^(11|2\d|3\d)\d{8}$/.test(n) ? { ok: true, numero: '549' + n } : invalido;
  }

  // Número normalizado, o null si no es válido.
  function numeroDe(telefono) {
    const r = normalizarTelefono(telefono);
    return r.ok ? r.numero : null;
  }

  function telefonoDestino(estado, mascotaId) {
    const mascota = porId(estado.mascotas, mascotaId);
    if (!mascota) return { ok: false, motivo: 'invalido' };
    if (!mascota.activa) return { ok: false, motivo: 'inactiva' };
    if (mascota.telefonoMal) return { ok: false, motivo: 'telefono_mal' };
    if (pidioBaja(estado, mascota)) return { ok: false, motivo: 'baja' };
    // Una mascota de ejemplo solo puede escribirle al teléfono de prueba.
    const telefono = mascota.ejemplo ? estado.telefonoPrueba : mascota.telefono;
    if (mascota.ejemplo && !limpiar(telefono)) return { ok: false, motivo: 'falta_prueba' };
    const r = normalizarTelefono(telefono);
    return r.ok ? { ok: true, numero: r.numero } : { ok: false, motivo: 'invalido' };
  }

  // ---------- Permiso para recibir avisos ----------

  /*
   * Va por número, no por mascota: quien pide la baja no recibe nada de ninguna de las suyas, tampoco
   * de una que se cargue después. permisos: [{ id: número, estado: 'acepta'|'baja', cuando, origen }]
   */
  const ORIGENES = ['mostrador', 'whatsapp'];

  function permisoDe(estado, telefono) {
    const numero = numeroDe(telefono);
    const permiso = numero && porId(estado.permisos || [], numero);
    return permiso ? permiso.estado : null;
  }

  const pidioBaja = (estado, mascota) => !mascota.ejemplo && permisoDe(estado, mascota.telefono) === 'baja';

  function registrarPermiso(estado, telefono, valor, origen = 'mostrador', ahora = new Date()) {
    const numero = numeroDe(telefono);
    if (!numero) return falla({ telefono: TELEFONO_INVALIDO });
    if (valor !== 'acepta' && valor !== 'baja') return falla({ permiso: 'Elegí si acepta recibir avisos.' });
    const permisos = estado.permisos || [];
    const nuevo = { id: numero, estado: valor, cuando: hoy(ahora), origen: ORIGENES.includes(origen) ? origen : 'mostrador' };
    return {
      ok: true,
      estado: { ...estado, permisos: porId(permisos, numero) ? reemplazar(permisos, numero, nuevo) : [...permisos, nuevo] },
    };
  }

  function enlaceWhatsApp(numero, mensaje) {
    // encodeURIComponent falla con medios caracteres sueltos (por ejemplo, un emoji cortado).
    const texto = String(mensaje).replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g,
      (c) => (c.length === 2 ? c : '\ufffd'));
    return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
  }

  // ---------- Mensajes ----------

  // Cómo se saluda al dueño: por su primer nombre.
  function nombreDeSaludo(texto) {
    const dueno = limpiar(texto);
    const primero = dueno.split(' ')[0];
    // "Sra. Pérez" o "Familia Gómez" se saludan completos.
    const esTrato = /\.$/.test(primero) || /^(familia|flia|sra?|srta|dra?|don|doña)$/i.test(primero);
    return esTrato ? dueno : primero;
  }

  function saludo(estado, mascota) {
    return `Hola, ${nombreDeSaludo(mascota.dueno)}. Te escribimos de ${limpiar(estado.local) || 'tu veterinaria'}.`;
  }

  function nombrePreventivo({ tipo, producto }) {
    const { nombre } = PREVENTIVOS[tipo];
    const detalle = limpiar(producto);
    if (!detalle) return nombre;
    const minuscula = detalle[0].toLowerCase() + detalle.slice(1);
    if (clave(detalle).startsWith(clave(nombre))) return minuscula;
    // El producto de una venta puede ser una marca: va tal como se escribió.
    return esAntiparasitario(tipo) ? `${nombre} (${detalle})` : `${nombre} ${minuscula}`;
  }

  // Devuelve '' si el turno no admite avisos: no hay mensaje posible que mandar.
  function mensajeTurno(estado, turnoId) {
    const turno = porId(estado.turnos, turnoId);
    const mascota = turno && porId(estado.mascotas, turno.mascotaId);
    if (!mascota || !mascota.activa || turno.estado === 'cancelado') return '';
    const motivo = limpiar(turno.motivo);
    const intro = turno.estado === 'reprogramado'
      ? `Te pasamos el nuevo horario del turno de ${mascota.nombre}`
      : `Te recordamos el turno de ${mascota.nombre}`;
    return [
      saludo(estado, mascota),
      `${intro}: ${fechaLarga(turno.fecha)} a las ${turno.hora}. Motivo: ${motivo[0].toLowerCase()}${motivo.slice(1)}.`,
      '',
      'Respondé con un número:',
      '1 Confirmo',
      '2 Cambiar horario',
      '3 Cancelar',
    ].join('\n');
  }

  function mensajePreventivo(estado, preventivoId, ahora = new Date()) {
    const preventivo = porId(estado.preventivos, preventivoId);
    const mascota = preventivo && porId(estado.mascotas, preventivo.mascotaId);
    if (!mascota || !mascota.activa || !preventivo.vigente) return '';
    const dias = diasEntre(hoy(ahora), preventivo.vence);
    const cuando = (presente, pasado) => (dias === 0 ? `${presente} hoy`
      : `${dias < 0 ? pasado : presente} el ${diaYMes(preventivo.vence)}`);

    if (!esAntiparasitario(preventivo.tipo)) {
      return [
        saludo(estado, mascota),
        `Según nuestra agenda, la ${nombrePreventivo(preventivo)} de ${mascota.nombre} ${cuando('vence', 'venció')}.`,
        '¿Querés que coordinemos un turno? Contanos qué día y horario te quedan cómodos.',
      ].join('\n');
    }
    const { plazo, otro } = PREVENTIVOS[preventivo.tipo];
    const producto = limpiar(preventivo.producto);
    // "Pipeta 10 a 20 kg" se integra a la frase; cualquier otro producto va entre paréntesis.
    const detalle = preventivo.tipo === 'pipeta' && /^pipeta(\s|$)/i.test(producto)
      ? `${plazo}${producto.slice('pipeta'.length)} de ${mascota.nombre}`
      : `${plazo} de ${mascota.nombre}${producto && ` (${producto})`}`;
    return [
      saludo(estado, mascota),
      `Según nuestra agenda, el plazo ${detalle} ${cuando('se cumple', 'se cumplió')}.`,
      `¿Querés que te guardemos ${otro}?`,
    ].join('\n');
  }

  function mensajeHueco(estado, mascotaId, fecha, hora) {
    const mascota = porId(estado.mascotas, mascotaId);
    if (!mascota || !mascota.activa) return '';
    return [
      saludo(estado, mascota),
      `Se liberó un turno el ${fechaLarga(fecha)} a las ${hora} y pensamos en ${mascota.nombre}.`,
      '¿Te sirve? Respondé este mensaje y te lo reservamos.',
    ].join('\n');
  }

  // ---------- Días y horarios de atención ----------

  /*
   * estado.horario = { paso, dias: [7 listas de franjas ['09:00', '13:00'], desde el domingo], feriados: ['AAAA-MM-DD'] }
   * Sin configurar, se atiende todos los días de 9 a 19 cada media hora: es lo que usa la demo.
   */
  const minutos = (hora) => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3));

  function horariosDe(estado, fecha) {
    const p = partes(fecha);
    if (!p) return [];
    if (!estado.horario) return HORARIOS;
    const { paso, dias, feriados } = estado.horario;
    if (feriados.includes(fecha)) return [];
    return dias[new Date(p.anio, p.mes - 1, p.dia, 12).getDay()].flatMap(([desde, hasta]) => {
      const horas = [];
      for (let m = minutos(desde); m < minutos(hasta); m += paso) horas.push(`${dos(Math.floor(m / 60))}:${dos(m % 60)}`);
      return horas;
    });
  }

  function erroresDeAtencion(h) {
    if (!esObjeto(h) || !Array.isArray(h.dias) || h.dias.length !== 7 || !Array.isArray(h.feriados)) return { horario: 'Faltan los horarios.' };
    if (!PASOS.includes(h.paso)) return { paso: 'Elegí cada cuánto se dan los turnos.' };
    for (const [i, franjas] of h.dias.entries()) {
      const bien = Array.isArray(franjas) && franjas.length <= 3 && franjas.every((f) => Array.isArray(f) && f.length === 2 && f.every(esHora));
      if (!bien) return { horario: `Completá los horarios del ${DIAS[i]}.` };
      const seguidas = franjas.flat();
      if (seguidas.some((hora, j) => j && hora <= seguidas[j - 1])) return { horario: `Revisá el ${DIAS[i]}: cada horario tiene que ser posterior al anterior.` };
    }
    if (h.dias.every((franjas) => !franjas.length)) return { horario: 'Elegí al menos un día de atención.' };
    if (h.feriados.some((f) => !partes(f))) return { feriados: 'Hay un día cerrado con una fecha que no es válida.' };
    return {};
  }

  // Los turnos ya dados no se tocan, aunque queden fuera del horario nuevo.
  function guardarHorario(estado, horario) {
    const errores = erroresDeAtencion(horario);
    if (Object.keys(errores).length) return falla(errores);
    const { paso, dias, feriados } = horario;
    return { ok: true, estado: { ...estado, horario: { paso, dias, feriados: [...new Set(feriados)].sort() } } };
  }

  // ---------- Agenda ----------

  function turnosDelDia(estado, fecha) {
    return estado.turnos
      .filter((t) => t.fecha === fecha)
      .sort((a, b) => (a.estado === 'cancelado') - (b.estado === 'cancelado') || comparar(a.hora, b.hora));
  }

  function horariosLibres(estado, fecha, ahora = new Date(), exceptoTurnoId = null) {
    if (!partes(fecha)) return [];
    const ocupados = new Set(estado.turnos
      .filter((t) => t.fecha === fecha && t.estado !== 'cancelado' && t.id !== exceptoTurnoId)
      .map((t) => t.hora));
    return horariosDe(estado, fecha).filter((hora) => !ocupados.has(hora) && !yaPaso(fecha, hora, ahora));
  }

  function sinAvisar(estado, fecha) {
    return turnosDelDia(estado, fecha).filter((t) => {
      const mascota = porId(estado.mascotas, t.mascotaId);
      return (t.estado === 'pendiente' || t.estado === 'reprogramado') && mascota && mascota.activa;
    });
  }

  // Valida lo mismo al crear y al reprogramar. Un sobreturno puede ir a cualquier hora, también una ya ocupada
  // o que acaba de pasar: así se anota una urgencia que llega sin turno.
  function erroresDeHorario(estado, fecha, hora, ahora, exceptoTurnoId = null, sobreturno = false) {
    const errores = {};
    const fechaVale = partes(fecha) !== null;
    if (!fecha) errores.fecha = 'Elegí un día.';
    else if (!fechaVale) errores.fecha = 'Esa fecha no es válida.';
    else if (fecha < hoy(ahora)) errores.fecha = 'Ese día ya pasó. Elegí otro.';
    else if (fecha > sumarMeses(hoy(ahora), MESES_MAXIMOS)) errores.fecha = 'Esa fecha está muy lejos. Revisá el año.';
    if (sobreturno) {
      if (!hora) errores.hora = 'Escribí la hora.';
      else if (!HORA.test(hora)) errores.hora = 'Esa hora no es válida.';
      return errores;
    }
    const delDia = fechaVale ? horariosDe(estado, fecha) : HORARIOS;
    if (!errores.fecha && !delDia.length) return { fecha: 'Ese día no se atiende. Elegí otro.' };

    if (!hora) errores.hora = 'Elegí un horario.';
    else if (!delDia.includes(hora)) errores.hora = 'Ese horario no es válido.';
    else if (!errores.fecha) {
      if (yaPaso(fecha, hora, ahora)) errores.hora = 'Ese horario ya pasó. Elegí otro.';
      else if (!horariosLibres(estado, fecha, ahora, exceptoTurnoId).includes(hora)) {
        errores.hora = 'Ese horario ya está ocupado. Elegí otro.';
      }
    }
    return errores;
  }

  // Una mascota cargada a mano se reconoce por su nombre y su teléfono.
  function esLaMisma(mascota, nombre, telefono) {
    const numero = numeroDe(telefono);
    return !mascota.ejemplo && numero !== null && clave(mascota.nombre) === clave(nombre)
      && numeroDe(mascota.telefono) === numero;
  }

  const NUMERO_MARCADO = 'Ese número está marcado como equivocado. Ingresá otro.';

  // Las mascotas de una misma persona: mismo número y mismo nombre de dueño.
  function mismaPersona(a, b) {
    if (a.id === b.id) return true;
    if (a.ejemplo || b.ejemplo || clave(a.dueno) !== clave(b.dueno)) return false;
    const numero = numeroDe(a.telefono);
    return numero !== null && numero === numeroDe(b.telefono);
  }

  const numeroActual = (estado, mascota) => numeroDe(mascota.ejemplo ? estado.telefonoPrueba : mascota.telefono);

  // Si ese número ya se marcó como equivocado en alguna mascota, aunque después se haya corregido.
  function estaMarcado(estado, numero) {
    return estado.mascotas.some((m) => (m.telefonoMal && numeroActual(estado, m) === numero)
      || (m.numerosMal || []).includes(numero));
  }

  // Saca la marca y recuerda el número equivocado en `numerosMal`, que solo existe en estas mascotas.
  function sinMarca(estado, mascota) {
    const malo = mascota.telefonoMal ? numeroActual(estado, mascota) : null;
    const previos = mascota.numerosMal || [];
    return malo && !previos.includes(malo) ? { telefonoMal: false, numerosMal: [...previos, malo] } : { telefonoMal: false };
  }

  /*
   * Regla común para dar un turno o registrar una venta: encuentra la mascota elegida, reutiliza
   * una ya cargada o prepara una nueva. Suma sus errores a `errores` y devuelve
   * una función que, si todo lo demás también es válido, da las mascotas y los permisos actualizados.
   * Si ya hay una mascota con ese nombre y ese dueño pero otro teléfono, no adivina: deja su id en
   * `errores.parecida` hasta que se elija (con `mascotaId`) o se aclare que es otra (con `esOtra`).
   */
  function resolverMascota(estado, d, errores, siInactiva, ahora) {
    const dueno = limpiar(d.dueno);
    const nombre = limpiar(d.mascota);
    const telefono = limpiar(d.telefono);

    // Si después de elegir una mascota se escribió otro nombre u otro dueño, es otra mascota.
    let mascota = porId(estado.mascotas, d.mascotaId);
    if (mascota && ((nombre && clave(nombre) !== clave(mascota.nombre))
      || (dueno && clave(dueno) !== clave(mascota.dueno)))) mascota = null;

    const cambios = {};
    const numero = normalizarTelefono(telefono);

    if (mascota) {
      if (!mascota.ejemplo && (telefono || !mascota.telefono)) {
        if (!numero.ok) errores.telefono = numero.error;
        else if (numero.numero !== numeroDe(mascota.telefono)) {
          if (estaMarcado(estado, numero.numero)) errores.telefono = NUMERO_MARCADO;
          else Object.assign(cambios, { telefono, ...sinMarca(estado, mascota) });
        }
      }
    } else {
      if (!dueno) errores.dueno = 'Ingresá el nombre del dueño.';
      if (!nombre) errores.mascota = 'Ingresá el nombre de la mascota.';
      if (!numero.ok) errores.telefono = numero.error;
      else if (nombre) {
        const iguales = estado.mascotas.filter((m) => esLaMisma(m, nombre, telefono));
        mascota = iguales.find((m) => m.activa) || iguales[0] || null;
        if (!mascota && estaMarcado(estado, numero.numero)) errores.telefono = NUMERO_MARCADO;
        const parecida = !mascota && !errores.telefono && !d.esOtra && dueno && estado.mascotas.find((m) => !m.ejemplo && m.activa
          && clave(m.nombre) === clave(nombre) && clave(m.dueno) === clave(dueno));
        if (parecida) {
          errores.mascota = `Ya hay una mascota ${parecida.nombre} de ${parecida.dueno}, con el ${parecida.telefono || 'teléfono vacío'}.`;
          errores.parecida = parecida.id;
        }
      }
    }
    if (mascota && !mascota.activa) errores.mascota = `Esta mascota no está activa. ${siInactiva}`;

    // Con una mascota ya cargada se puede no volver a escribir el teléfono.
    const contacto = numero.ok ? telefono : mascota ? mascota.telefono : '';
    const esDeEjemplo = Boolean(mascota && mascota.ejemplo);
    if (d.exigePermiso && !d.permiso && !esDeEjemplo && !errores.telefono && !permisoDe(estado, contacto)) {
      errores.permiso = 'Preguntale si acepta recibir avisos por WhatsApp.';
    }
    const permisos = () => {
      const r = d.permiso && !esDeEjemplo ? registrarPermiso(estado, contacto, d.permiso, 'mostrador', ahora) : null;
      return r && r.ok ? { permisos: r.estado.permisos } : {};
    };

    return () => {
      if (!mascota) {
        const nueva = {
          id: nuevoId(estado.mascotas, 'm'),
          nombre,
          especie: ESPECIES.includes(d.especie) ? d.especie : 'otro',
          dueno,
          telefono,
          ejemplo: false,
          activa: true,
          telefonoMal: false,
        };
        return { mascotaId: nueva.id, listas: { mascotas: [...estado.mascotas, nueva], ...permisos() } };
      }
      // Si cambió el teléfono, cambia para todas las mascotas de esa persona.
      const mascotas = cambios.telefono ? conTelefono(estado, mascota, telefono) : estado.mascotas;
      if (!mascota.ejemplo && dueno) cambios.dueno = dueno;
      return { mascotaId: mascota.id, listas: { mascotas: reemplazar(mascotas, mascota.id, cambios), ...permisos() } };
    };
  }

  function conTelefono(estado, mascota, telefono) {
    return estado.mascotas.map((m) => (mismaPersona(m, mascota) ? { ...m, telefono, ...sinMarca(estado, m) } : m));
  }

  // Los errores como los espera la pantalla: `parecida` no es un texto, va aparte.
  function fallaDeCarga({ parecida, ...errores }) {
    return parecida ? { ...falla(errores), parecida } : falla(errores);
  }

  function crearTurno(estado, datos, ahora = new Date()) {
    const d = datos || {};
    const motivo = limpiar(d.motivo);
    const sobreturno = d.sobreturno === true;
    const errores = {};
    const conMascota = resolverMascota(estado, d, errores, 'No se le pueden dar turnos.', ahora);
    if (!motivo) errores.motivo = 'Elegí un motivo.';
    Object.assign(errores, erroresDeHorario(estado, d.fecha, d.hora, ahora, null, sobreturno));
    if (Object.keys(errores).length) return fallaDeCarga(errores);

    const { mascotaId, listas } = conMascota();
    const turnoId = nuevoId(estado.turnos, 't');
    const turno = {
      id: turnoId, mascotaId, motivo, fecha: d.fecha, hora: d.hora,
      // Una urgencia que ya está en el local no necesita recordatorio.
      estado: sobreturno && yaPaso(d.fecha, d.hora, ahora) ? 'confirmado' : 'pendiente', avisos: 0, notas: [],
      ...(sobreturno && { sobreturno: true }),
    };
    return { ok: true, estado: { ...estado, ...listas, turnos: [...estado.turnos, turno] }, turnoId };
  }

  // Un turno cancelado por error vuelve, si nadie ocupó su lugar.
  function recuperarTurno(estado, turnoId, ahora = new Date()) {
    const turno = porId(estado.turnos, turnoId);
    if (!turno) return falla({ turno: 'No encontramos ese turno.' });
    if (turno.estado !== 'cancelado') return falla({ turno: 'Este turno no está cancelado.' });
    const mascota = porId(estado.mascotas, turno.mascotaId);
    if (!mascota || !mascota.activa) return falla({ mascota: 'Esta mascota no está activa.' });
    if (yaPaso(turno.fecha, turno.hora, ahora)) return falla({ turno: 'Este turno ya pasó.' });
    if (!turno.sobreturno && estado.turnos.some((t) => t.id !== turnoId && t.estado !== 'cancelado' && t.fecha === turno.fecha && t.hora === turno.hora)) {
      return falla({ turno: 'Ese horario ya se ocupó. Dale un turno nuevo.' });
    }
    return { ok: true, estado: { ...estado, turnos: reemplazar(estado.turnos, turnoId, { estado: turno.avisos ? 'avisado' : 'pendiente' }) } };
  }

  // valor: true si vino, false si faltó, null para sacar la marca.
  function marcarAsistencia(estado, turnoId, valor, ahora = new Date()) {
    const turno = porId(estado.turnos, turnoId);
    if (!turno) return falla({ turno: 'No encontramos ese turno.' });
    if (turno.estado === 'cancelado') return falla({ turno: 'Este turno está cancelado.' });
    if (turno.fecha > hoy(ahora)) return falla({ turno: 'Todavía no llegó el día de este turno.' });
    const { asistio, ...resto } = turno;
    const nuevo = typeof valor === 'boolean' ? { ...resto, asistio: valor } : resto;
    return { ok: true, estado: { ...estado, turnos: estado.turnos.map((t) => (t.id === turnoId ? nuevo : t)) } };
  }

  // ---------- Avisos y respuestas ----------

  function marcarAvisado(estado, tipo, id, ahora = new Date()) {
    if (tipo !== 'turno' && tipo !== 'preventivo') return falla({ tipo: 'Ese tipo de aviso no existe.' });
    const lista = tipo === 'turno' ? 'turnos' : 'preventivos';
    const item = porId(estado[lista], id);
    if (!item) return falla({ [tipo]: 'No encontramos ese registro.' });
    if (tipo === 'turno' && item.estado === 'cancelado') return falla({ turno: 'Este turno está cancelado.' });
    if (tipo === 'turno' && yaPaso(item.fecha, item.hora, ahora)) return falla({ turno: 'Este turno ya pasó.' });
    if (tipo === 'preventivo' && !item.vigente) return falla({ preventivo: 'Esta venta ya fue reemplazada por otra.' });
    const mascota = porId(estado.mascotas, item.mascotaId);
    if (!mascota || !mascota.activa) return falla({ mascota: 'Esta mascota no está activa. Sus avisos están frenados.' });
    if (mascota.telefonoMal) return falla({ telefono: 'Corregí el teléfono antes de avisar.' });

    const cambios = { avisos: item.avisos + 1 };
    // Volver a avisar un turno ya confirmado no le quita la confirmación.
    if (tipo === 'turno' && item.estado !== 'confirmado') cambios.estado = 'avisado';
    return { ok: true, estado: { ...estado, [lista]: reemplazar(estado[lista], id, cambios) } };
  }

  // El aviso no llegó: deja de contar. Lo usa el envío automático cuando Meta informa que falló.
  function anularAviso(estado, tipo, id) {
    const lista = tipo === 'turno' ? 'turnos' : 'preventivos';
    const item = porId(estado[lista], id);
    if (!item || !item.avisos) return estado;
    const cambios = { avisos: item.avisos - 1 };
    if (item.estado === 'avisado' && !cambios.avisos) cambios.estado = 'pendiente';
    return { ...estado, [lista]: reemplazar(estado[lista], id, cambios) };
  }

  // Los ejemplos comparten el teléfono de prueba; las propias, si tienen el mismo número.
  function mismoDestino(a, b) {
    if (a.id === b.id) return true;
    if (a.ejemplo || b.ejemplo) return a.ejemplo && b.ejemplo;
    const numero = numeroDe(a.telefono);
    return numero !== null && numero === numeroDe(b.telefono);
  }

  function borradorEsDe(borrador, mascota) {
    if (!borrador) return false;
    return borrador.mascotaId ? borrador.mascotaId === mascota.id
      : esLaMisma(mascota, borrador.mascota, borrador.telefono);
  }

  // Marca todas las mascotas con ese destino. Sus avisos no le llegaron a nadie, así que dejan de contar.
  function marcarTelefonoMal(estado, mascotaId, ahora = new Date()) {
    const mascota = porId(estado.mascotas, mascotaId);
    if (!mascota) return falla({ mascota: 'No encontramos esa mascota.' });
    if (!mascota.activa) return falla({ mascota: 'Esta mascota no está activa.' });
    const marcadas = new Set(estado.mascotas.filter((m) => mismoDestino(m, mascota)).map((m) => m.id));
    return {
      ok: true,
      estado: {
        ...estado,
        mascotas: estado.mascotas.map((m) => (marcadas.has(m.id) ? { ...m, telefonoMal: true } : m)),
        turnos: estado.turnos.map((t) => (t.estado === 'avisado' && marcadas.has(t.mascotaId) && !yaPaso(t.fecha, t.hora, ahora)
          ? { ...t, estado: 'pendiente', avisos: 0 } : t)),
        preventivos: estado.preventivos.map((p) => (p.vigente && marcadas.has(p.mascotaId) ? { ...p, avisos: 0 } : p)),
      },
    };
  }

  // Ese número al final estaba bien: se saca la marca en todas las mascotas que lo tienen o lo tuvieron.
  function olvidarMarca(estado, numero) {
    return {
      ...estado,
      mascotas: estado.mascotas.map((m) => {
        const { numerosMal = [], ...resto } = m;
        const marcada = m.telefonoMal && numeroActual(estado, m) === numero;
        if (!marcada && !numerosMal.includes(numero)) return m;
        const quedan = numerosMal.filter((n) => n !== numero);
        return { ...resto, telefonoMal: marcada ? false : m.telefonoMal, ...(quedan.length && { numerosMal: quedan }) };
      }),
    };
  }

  function desmarcarTelefono(estado, mascotaId) {
    const mascota = porId(estado.mascotas, mascotaId);
    if (!mascota) return falla({ mascota: 'No encontramos esa mascota.' });
    if (!mascota.telefonoMal) return falla({ telefono: 'Ese teléfono no está marcado como equivocado.' });
    return { ok: true, estado: olvidarMarca(estado, numeroActual(estado, mascota)) };
  }

  function registrarFallecimiento(estado, mascotaId, ahora = new Date()) {
    const mascota = porId(estado.mascotas, mascotaId);
    if (!mascota) return falla({ mascota: 'No encontramos esa mascota.' });
    if (!mascota.activa) return falla({ mascota: 'Esta mascota no está activa.' });
    return {
      ok: true,
      estado: {
        ...estado,
        borrador: borradorEsDe(estado.borrador, mascota) ? null : estado.borrador,
        mascotas: reemplazar(estado.mascotas, mascotaId, { activa: false }),
        turnos: estado.turnos.map((t) => (t.mascotaId === mascotaId && !yaPaso(t.fecha, t.hora, ahora)
          ? { ...t, estado: 'cancelado' } : t)),
      },
    };
  }

  // Se registró por error. Sus turnos cancelados se recuperan aparte, uno por uno.
  function reactivarMascota(estado, mascotaId) {
    const mascota = porId(estado.mascotas, mascotaId);
    if (!mascota) return falla({ mascota: 'No encontramos esa mascota.' });
    if (mascota.activa) return falla({ mascota: 'Esta mascota ya está activa.' });
    return { ok: true, estado: { ...estado, mascotas: reemplazar(estado.mascotas, mascotaId, { activa: true }) } };
  }

  function registrarRespuesta(estado, turnoId, respuesta, datos, ahora = new Date()) {
    const turno = porId(estado.turnos, turnoId);
    if (!turno) return falla({ turno: 'No encontramos ese turno.' });
    if (turno.estado === 'cancelado') return falla({ turno: 'Este turno está cancelado.' });
    const mascota = porId(estado.mascotas, turno.mascotaId);
    if (!mascota || !mascota.activa) return falla({ mascota: 'Esta mascota no está activa.' });

    const d = datos || {};
    const conTurno = (cambios) => ({
      ok: true, estado: { ...estado, turnos: reemplazar(estado.turnos, turnoId, cambios) },
    });

    if (typeof respuesta === 'string' && tiene(NOTAS, respuesta)) {
      const nota = { tipo: respuesta, texto: limpiar(d.texto) || NOTAS[respuesta] };
      return conTurno({ notas: [...turno.notas, nota] });
    }

    switch (respuesta) {
      case 'confirma':
        return conTurno({ estado: 'confirmado' });

      case 'cancela':
        return conTurno({ estado: 'cancelado' });

      case 'reprograma': {
        const errores = erroresDeHorario(estado, d.fecha, d.hora, ahora, turnoId, d.sobreturno === true);
        if (Object.keys(errores).length) return falla(errores);
        const { sobreturno, asistio, ...resto } = turno;
        const nuevo = { ...resto, fecha: d.fecha, hora: d.hora, estado: 'reprogramado', avisos: 0, ...(d.sobreturno === true && { sobreturno: true }) };
        return { ok: true, estado: { ...estado, turnos: estado.turnos.map((t) => (t.id === turnoId ? nuevo : t)) } };
      }

      case 'numero_equivocado': {
        const r = marcarTelefonoMal(estado, mascota.id, ahora);
        const turnos = reemplazar(r.estado.turnos, turnoId, { estado: 'pendiente', avisos: 0 });
        return { ok: true, estado: { ...r.estado, turnos } };
      }

      case 'fallecio': {
        // También se cancela el turno respondido, aunque su hora ya haya pasado.
        const r = registrarFallecimiento(estado, mascota.id, ahora);
        const turnos = reemplazar(r.estado.turnos, turnoId, { estado: 'cancelado' });
        return { ok: true, estado: { ...r.estado, turnos } };
      }

      default:
        return falla({ respuesta: 'Esa respuesta no existe.' });
    }
  }

  // igual: true usa el número aunque esté marcado como equivocado, y le saca la marca.
  function corregirTelefono(original, mascotaId, telefono, { igual = false } = {}) {
    const numero = igual && numeroDe(telefono);
    const estado = numero ? olvidarMarca(original, numero) : original;
    const mascota = porId(estado.mascotas, mascotaId);
    if (!mascota) return falla({ mascota: 'No encontramos esa mascota.' });
    if (!mascota.activa) return falla({ mascota: 'Esta mascota no está activa.' });
    const r = normalizarTelefono(telefono);
    if (!r.ok) return falla({ telefono: r.error });
    if (estaMarcado(estado, r.numero)) return falla({ telefono: NUMERO_MARCADO });

    const escrito = limpiar(telefono);
    // Las mascotas de ejemplo no guardan teléfono: lo que se corrige es el de prueba, que comparten.
    if (mascota.ejemplo) {
      return {
        ok: true,
        estado: {
          ...estado,
          telefonoPrueba: escrito,
          mascotas: estado.mascotas.map((m) => (m.ejemplo && m.telefonoMal ? { ...m, ...sinMarca(estado, m) } : m)),
        },
      };
    }
    return {
      ok: true,
      estado: { ...estado, mascotas: conTelefono(estado, mascota, escrito) },
    };
  }

  // ---------- Clientes ----------

  /*
   * Un cliente es un número de teléfono con sus mascotas; no se guarda aparte. Los ejemplos, que no tienen
   * teléfono, se agrupan por dueño. Orden alfabético por dueño.
   */
  function clientes(estado) {
    const grupos = new Map();
    for (const m of estado.mascotas) {
      const numero = m.ejemplo ? null : numeroDe(m.telefono);
      const id = numero || `${m.ejemplo ? 'ejemplo' : 'sin'} ${clave(m.dueno)}`;
      if (!grupos.has(id)) grupos.set(id, { id, numero, dueno: m.dueno, telefono: m.telefono, ejemplo: m.ejemplo, mascotas: [] });
      grupos.get(id).mascotas.push(m);
    }
    return [...grupos.values()].sort((a, b) => comparar(clave(a.dueno), clave(b.dueno)));
  }

  // Las mascotas que comparten el cliente con esta.
  function mascotasDelCliente(estado, mascotaId) {
    const cliente = clientes(estado).find((c) => c.mascotas.some((m) => m.id === mascotaId));
    return cliente ? cliente.mascotas : [];
  }

  // Alta de una mascota sin darle un turno.
  function crearMascota(estado, datos, ahora = new Date()) {
    const errores = {};
    const conMascota = resolverMascota(estado, { ...datos, mascotaId: null }, errores, 'Podés reactivarla desde su ficha.', ahora);
    if (Object.keys(errores).length) return fallaDeCarga(errores);
    const { mascotaId, listas } = conMascota();
    if (listas.mascotas.length === estado.mascotas.length) return { ...falla({ mascota: 'Esa mascota ya está cargada.' }), mascotaId };
    return { ok: true, estado: { ...estado, ...listas }, mascotaId };
  }

  // datos: { nombre, especie, dueno, telefono }. El dueño y el teléfono cambian en todas las mascotas de esa persona.
  function editarMascota(estado, mascotaId, datos) {
    const mascota = porId(estado.mascotas, mascotaId);
    if (!mascota) return falla({ mascota: 'No encontramos esa mascota.' });
    const d = datos || {};
    const [nombre, dueno, telefono] = [d.nombre, d.dueno, d.telefono].map(limpiar);
    const errores = {};
    if (!nombre) errores.nombre = 'Ingresá el nombre de la mascota.';
    if (!dueno) errores.dueno = 'Ingresá el nombre del dueño.';
    if (!ESPECIES.includes(d.especie)) errores.especie = 'Elegí la especie.';
    let nuevo = estado;
    if (!mascota.ejemplo) {
      const numero = normalizarTelefono(telefono);
      if (!numero.ok) errores.telefono = numero.error;
      else {
        if (numero.numero !== numeroDe(mascota.telefono) || telefono !== mascota.telefono) {
          if (numero.numero !== numeroDe(mascota.telefono) && estaMarcado(estado, numero.numero)) errores.telefono = NUMERO_MARCADO;
          else nuevo = { ...estado, mascotas: numero.numero === numeroDe(mascota.telefono)
            ? estado.mascotas.map((m) => (mismaPersona(m, mascota) ? { ...m, telefono } : m)) : conTelefono(estado, mascota, telefono) };
        }
        if (estado.mascotas.some((m) => m.id !== mascotaId && esLaMisma(m, nombre, telefono))) errores.nombre = 'Ese cliente ya tiene una mascota con ese nombre.';
      }
    }
    if (Object.keys(errores).length) return falla(errores);
    const mascotas = nuevo.mascotas.map((m, i) => (m.id === mascotaId ? { ...m, nombre, dueno, especie: d.especie }
      : mismaPersona(estado.mascotas[i], mascota) && m.dueno !== dueno ? { ...m, dueno } : m));
    return { ok: true, estado: { ...nuevo, mascotas } };
  }

  // Saca de verdad esas mascotas y todo lo suyo. No es lo mismo que "falleció", que conserva la ficha.
  function sinMascotas(estado, ids) {
    const queda = (x) => !ids.has(x.mascotaId);
    return {
      ...estado,
      borrador: estado.borrador && estado.mascotas.some((m) => ids.has(m.id) && borradorEsDe(estado.borrador, m)) ? null : estado.borrador,
      mascotas: estado.mascotas.filter((m) => !ids.has(m.id)),
      turnos: estado.turnos.filter(queda),
      preventivos: estado.preventivos.filter(queda),
    };
  }

  function borrarMascota(estado, mascotaId) {
    if (!porId(estado.mascotas, mascotaId)) return falla({ mascota: 'No encontramos esa mascota.' });
    return { ok: true, estado: sinMascotas(estado, new Set([mascotaId])) };
  }

  // Todo lo de un cliente: sus mascotas, turnos, ventas, vacunas y su permiso.
  function borrarCliente(estado, mascotaId) {
    const suyas = mascotasDelCliente(estado, mascotaId);
    if (!suyas.length) return falla({ mascota: 'No encontramos esa mascota.' });
    const numeros = new Set(suyas.map((m) => numeroDe(m.telefono)));
    const nuevo = sinMascotas(estado, new Set(suyas.map((m) => m.id)));
    return { ok: true, estado: nuevo.permisos ? { ...nuevo, permisos: nuevo.permisos.filter((p) => !numeros.has(p.id)) } : nuevo };
  }

  // ---------- Preventivos ----------

  function turnosFuturos(estado, mascotaId, ahora) {
    return deMascota(estado.turnos, mascotaId).filter((t) => t.estado !== 'cancelado' && !yaPaso(t.fecha, t.hora, ahora));
  }

  // Le suma a un preventivo los días que faltan y su situación.
  function conSituacion(estado, p, ahora) {
    const fechaHoy = hoy(ahora);
    const dias = diasEntre(fechaHoy, p.vence);
    // Solo cuenta el turno que resuelve este preventivo: ni una peluquería ni un turno para dentro de un año cubren una vacuna.
    const limite = sumarDias(p.vence > fechaHoy ? p.vence : fechaHoy, DIAS_AVISO);
    const conTurno = turnosFuturos(estado, p.mascotaId, ahora)
      .some((t) => t.motivo === PREVENTIVOS[p.tipo].motivo && t.fecha <= limite);
    return { ...p, dias, situacion: conTurno ? 'con_turno' : dias < 0 ? 'vencida' : 'proxima' };
  }

  // Preventivos que todavía cuentan: vigentes y de mascotas activas, cada uno con su mascota.
  function vigentes(estado, tipos) {
    return estado.preventivos
      .filter((p) => p.vigente && tipos.includes(p.tipo))
      .map((p) => ({ ...p, mascota: { ...porId(estado.mascotas, p.mascotaId) } }))
      .filter((p) => p.mascota.activa);
  }

  function preventivos(estado, tipos, ahora = new Date()) {
    const pedidos = tipos === null || tipos === undefined ? Object.keys(PREVENTIVOS) : [].concat(tipos);
    return vigentes(estado, pedidos)
      .map((p) => conSituacion(estado, p, ahora))
      .filter((p) => p.dias <= DIAS_AVISO)
      .sort((a, b) => (a.situacion === 'con_turno') - (b.situacion === 'con_turno') || a.dias - b.dias);
  }

  function razonHueco(preventivo) {
    const nombre = nombrePreventivo(preventivo);
    const n = Math.abs(preventivo.dias);
    const plazo = `${n} ${n === 1 ? 'día' : 'días'}`;
    const cuando = preventivo.dias < 0 ? `vencida hace ${plazo}`
      : preventivo.dias === 0 ? 'vence hoy' : `vence en ${plazo}`;
    return `${nombre[0].toUpperCase()}${nombre.slice(1)}: ${cuando}`;
  }

  function candidatosHueco(estado, fecha, hora, ahora = new Date()) {
    if (!horariosLibres(estado, fecha, ahora).includes(hora)) return [];
    // A quien acaba de cancelar ese mismo horario no se lo volvemos a ofrecer.
    const descartadas = new Set(estado.turnos
      .filter((t) => t.fecha === fecha && t.hora === hora && t.estado === 'cancelado')
      .map((t) => t.mascotaId));
    const candidatos = [];
    for (const p of preventivos(estado, null, ahora)) {
      if (candidatos.length === MAX_CANDIDATOS) break;
      if (descartadas.has(p.mascotaId) || p.mascota.telefonoMal || pidioBaja(estado, p.mascota)
        || turnosFuturos(estado, p.mascotaId, ahora).length) continue;
      descartadas.add(p.mascotaId);
      candidatos.push({ mascotaId: p.mascotaId, razon: razonHueco(p) });
    }
    return candidatos;
  }

  // ---------- Antiparasitarios ----------

  const SITUACIONES = ['avisar', 'avisado', 'programado'];

  function ventaVigente(estado, mascotaId, tipo) {
    return estado.preventivos.find((p) => p.vigente && p.mascotaId === mascotaId && p.tipo === tipo
      && esAntiparasitario(p.tipo)) || null;
  }

  function registrarVenta(estado, datos, ahora = new Date()) {
    const d = datos || {};
    const errores = {};
    const conMascota = resolverMascota(estado, d, errores, 'No se le pueden registrar ventas.', ahora);
    // Un formulario entrega la duración como texto.
    const meses = DURACIONES.find((n) => String(n) === limpiar(d.meses));
    const fechaHoy = hoy(ahora);

    if (!ANTIPARASITARIOS.includes(d.tipo)) errores.tipo = 'Elegí qué se vendió.';
    if (!meses) errores.meses = 'Elegí cuánto dura: 1, 2 o 3 meses.';
    if (!d.fecha) errores.fecha = 'Elegí la fecha de la venta.';
    else if (!partes(d.fecha)) errores.fecha = 'Esa fecha no es válida.';
    else if (d.fecha > fechaHoy) errores.fecha = 'La fecha de la venta no puede ser futura.';
    else if (d.fecha < sumarMeses(fechaHoy, -3)) errores.fecha = 'La venta no puede ser de hace más de 3 meses.';
    if (Object.keys(errores).length) return fallaDeCarga(errores);

    const { mascotaId, listas } = conMascota();
    // Prefijo propio, para que al renovar nunca se confunda con una de ejemplo (p1, p2...).
    const preventivoId = nuevoId(estado.preventivos, 'v');
    // Una venta más vieja que la vigente es historial atrasado: no la reemplaza. Del mismo día, sí.
    const previa = ventaVigente(estado, mascotaId, d.tipo);
    const vigente = !(previa && previa.venta && d.fecha < previa.venta);
    const venta = {
      id: preventivoId, mascotaId, tipo: d.tipo, producto: limpiar(d.producto),
      vence: sumarMeses(d.fecha, meses), avisos: 0, venta: d.fecha, meses, vigente,
    };
    // La anterior del mismo tipo queda como historial y deja de generar avisos.
    const anteriores = estado.preventivos.map((p) => (vigente && p.vigente && p.mascotaId === mascotaId && p.tipo === d.tipo
      ? { ...p, vigente: false } : p));
    return {
      ok: true, estado: { ...estado, ...listas, preventivos: [...anteriores, venta] }, mascotaId, preventivoId, vigente,
    };
  }

  /*
   * Una vacuna aplicada y la fecha de la próxima, que decide el veterinario. `fecha` es la de aplicación.
   * Reemplaza a la anterior del mismo nombre para esa mascota, que queda en el historial.
   */
  function registrarVacuna(estado, datos, ahora = new Date()) {
    const d = datos || {};
    const errores = {};
    const conMascota = resolverMascota(estado, d, errores, 'No se le pueden registrar vacunas.', ahora);
    const producto = limpiar(d.producto);
    const fechaHoy = hoy(ahora);
    if (!producto) errores.producto = 'Escribí qué vacuna es.';
    if (!d.fecha) errores.fecha = 'Elegí la fecha en que se aplicó.';
    else if (!partes(d.fecha)) errores.fecha = 'Esa fecha no es válida.';
    else if (d.fecha > fechaHoy) errores.fecha = 'La fecha de aplicación no puede ser futura.';
    if (!d.vence) errores.vence = 'Elegí la fecha de la próxima.';
    else if (!partes(d.vence)) errores.vence = 'Esa fecha no es válida.';
    else if (!errores.fecha && d.vence <= d.fecha) errores.vence = 'La próxima tiene que ser posterior a la aplicación.';
    else if (d.vence > sumarMeses(fechaHoy, 60)) errores.vence = 'Esa fecha está muy lejos. Revisá el año.';
    if (Object.keys(errores).length) return fallaDeCarga(errores);

    const { mascotaId, listas } = conMascota();
    const preventivoId = nuevoId(estado.preventivos, 'v');
    const laMisma = (p) => p.vigente && p.mascotaId === mascotaId && p.tipo === 'vacuna' && clave(p.producto) === clave(producto);
    const vigente = !estado.preventivos.some((p) => laMisma(p) && p.venta && d.fecha < p.venta);
    const vacuna = { id: preventivoId, mascotaId, tipo: 'vacuna', producto, vence: d.vence, avisos: 0, venta: d.fecha, meses: null, vigente };
    const anteriores = vigente ? estado.preventivos.map((p) => (laMisma(p) ? { ...p, vigente: false } : p)) : estado.preventivos;
    return { ok: true, estado: { ...estado, ...listas, preventivos: [...anteriores, vacuna] }, mascotaId, preventivoId, vigente };
  }

  // Ya no corresponde avisar: queda en el historial.
  function descartarPreventivo(estado, id) {
    const p = porId(estado.preventivos, id);
    if (!p || !p.vigente) return falla({ preventivo: 'Ese registro ya no está vigente.' });
    return { ok: true, estado: { ...estado, preventivos: reemplazar(estado.preventivos, id, { vigente: false, descartado: true }) } };
  }

  // Se cargó por error: se borra, y si había reemplazado a otro, ese vuelve a valer. Uno descartado a mano, no.
  function anularPreventivo(estado, id) {
    const p = porId(estado.preventivos, id);
    if (!p) return falla({ preventivo: 'No encontramos ese registro.' });
    const quedan = estado.preventivos.filter((x) => x.id !== id);
    const previa = p.vigente && quedan
      .filter((x) => !x.descartado && x.mascotaId === p.mascotaId && x.tipo === p.tipo && (p.tipo !== 'vacuna' || clave(x.producto) === clave(p.producto)))
      .reverse() // a igual fecha, la última que se cargó
      .sort((a, b) => comparar(b.venta || '', a.venta || ''))[0];
    return { ok: true, estado: { ...estado, preventivos: previa && !previa.vigente ? reemplazar(quedan, previa.id, { vigente: true }) : quedan } };
  }

  // null si no lleva recordatorio con fecha: una vacuna que nadie registró como aplicada.
  function fechaAviso(preventivo) {
    if (esAntiparasitario(preventivo.tipo)) return sumarDias(preventivo.vence, -DIAS_ANTES);
    return preventivo.venta ? sumarDias(preventivo.vence, -DIAS_ANTES_VACUNA) : null;
  }

  function conAviso(p, ahora) {
    const aviso = fechaAviso(p);
    const situacion = p.avisos > 0 ? 'avisado' : aviso <= hoy(ahora) ? 'avisar' : 'programado';
    return { ...p, dias: diasEntre(hoy(ahora), p.vence), aviso, situacion };
  }

  function antiparasitarios(estado, ahora = new Date()) {
    return vigentes(estado, ANTIPARASITARIOS)
      .map((p) => conAviso(p, ahora))
      .sort((a, b) => SITUACIONES.indexOf(a.situacion) - SITUACIONES.indexOf(b.situacion) || a.dias - b.dias);
  }

  // Lo que mandaría un servicio de envío automático. `fecha` es el día del aviso; `listo`, que ese día llegó.
  function programados(estado, ahora = new Date()) {
    const fechaHoy = hoy(ahora);
    // A un número marcado como equivocado no se le escribe.
    const sePuede = (x) => {
      const mascota = porId(estado.mascotas, x.mascotaId);
      return mascota && mascota.activa && !mascota.telefonoMal && !pidioBaja(estado, mascota);
    };
    const turnos = estado.turnos
      .filter((t) => (t.estado === 'pendiente' || t.estado === 'reprogramado') && !yaPaso(t.fecha, t.hora, ahora))
      .map((t) => ({ tipo: 'turno', id: t.id, mascotaId: t.mascotaId, fecha: sumarDias(t.fecha, -1) }));
    const ventas = estado.preventivos
      .filter((p) => p.vigente && p.avisos === 0 && fechaAviso(p)
        // Si ya tiene turno para vacunarse, no hace falta avisarle.
        && (esAntiparasitario(p.tipo) || conSituacion(estado, p, ahora).situacion !== 'con_turno'))
      .map((p) => ({ tipo: 'preventivo', id: p.id, mascotaId: p.mascotaId, fecha: fechaAviso(p) }));
    return [...turnos, ...ventas]
      .filter(sePuede)
      .map((x) => ({ ...x, listo: x.fecha <= fechaHoy }))
      // Lo que ya corresponde mandar, con los turnos primero: un tope diario nunca puede dejarlos afuera.
      .sort((a, b) => b.listo - a.listo || (a.listo && (a.tipo !== 'turno') - (b.tipo !== 'turno')) || comparar(a.fecha, b.fecha));
  }

  // null si la mascota no existe. `situacion` es null en el historial y en una mascota inactiva: no hay nada que avisar.
  function perfil(estado, mascotaId, ahora = new Date()) {
    const mascota = porId(estado.mascotas, mascotaId);
    if (!mascota) return null;
    const suyos = deMascota(estado.preventivos, mascotaId);
    const siVigente = (p) => (p.vigente && mascota.activa ? p : { ...p, situacion: null });
    return {
      mascota: { ...mascota },
      turnos: [...deMascota(estado.turnos, mascotaId)]
        .sort((a, b) => comparar(`${b.fecha} ${b.hora}`, `${a.fecha} ${a.hora}`)),
      vacunas: suyos
        .filter((p) => !esAntiparasitario(p.tipo))
        .map((p) => siVigente(conSituacion(estado, p, ahora)))
        .sort((a, b) => b.vigente - a.vigente || a.dias - b.dias),
      ventas: suyos
        .filter((p) => esAntiparasitario(p.tipo))
        .reverse() // a igual fecha, primero la última que se cargó
        .map((p) => siVigente(conAviso(p, ahora)))
        .sort((a, b) => comparar(b.venta || '', a.venta || '')),
    };
  }

  // ---------- Guardado ----------

  const esObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const esTexto = (x) => typeof x === 'string';
  const esHora = (x) => esTexto(x) && HORA.test(x); // HORA.test(['09:00']) también daría true
  const conTexto = (x) => esTexto(x) && x.trim() !== '';
  const esBooleano = (x) => typeof x === 'boolean';
  const esCantidad = (x) => Number.isSafeInteger(x) && x >= 0;

  function mascotaValida(m) {
    return esObjeto(m) && conTexto(m.id) && conTexto(m.nombre) && ESPECIES.includes(m.especie)
      && conTexto(m.dueno) && esTexto(m.telefono)
      && esBooleano(m.ejemplo) && esBooleano(m.activa) && esBooleano(m.telefonoMal);
  }

  // Los números marcados son opcionales: si vienen rotos, se descartan y la mascota queda.
  function conNumerosMal(m) {
    if (!tiene(m, 'numerosMal')) return m;
    const { numerosMal, ...resto } = m;
    const sanos = Array.isArray(numerosMal) ? numerosMal.filter(esTexto) : [];
    return sanos.length ? { ...resto, numerosMal: sanos } : resto;
  }

  function turnoValido(t) {
    return esObjeto(t) && conTexto(t.id) && conTexto(t.motivo) && partes(t.fecha) !== null
      && esHora(t.hora) && ESTADOS.includes(t.estado) && esCantidad(t.avisos)
      && (!tiene(t, 'sobreturno') || esBooleano(t.sobreturno)) && (!tiene(t, 'asistio') || esBooleano(t.asistio))
      && Array.isArray(t.notas) && t.notas.every((n) => esObjeto(n) && conTexto(n.tipo) && esTexto(n.texto));
  }

  function preventivoValido(p) {
    return esObjeto(p) && conTexto(p.id) && esTexto(p.tipo) && tiene(PREVENTIVOS, p.tipo)
      && esTexto(p.producto) && partes(p.vence) !== null && esCantidad(p.avisos)
      && ((p.venta === null && p.meses === null) || (partes(p.venta) !== null
        && (esAntiparasitario(p.tipo) ? DURACIONES.includes(p.meses) : p.meses === null)))
      && esBooleano(p.vigente) && (!tiene(p, 'descartado') || esBooleano(p.descartado));
  }

  function permisoValido(p) {
    return esObjeto(p) && conTexto(p.id) && /^\d{8,15}$/.test(p.id) && ['acepta', 'baja'].includes(p.estado)
      && partes(p.cuando) !== null && ORIGENES.includes(p.origen);
  }

  const horarioValido = (h) => Object.keys(erroresDeAtencion(h)).length === 0;

  // Lo guardado antes de que existieran las ventas no trae estos campos. En una vacuna, `venta` es cuándo se aplicó.
  function completarPreventivo(p) {
    if (!esObjeto(p)) return p;
    const base = { venta: null, meses: null, vigente: true };
    if (esAntiparasitario(p.tipo)) return { ...base, ...p };
    return { ...p, ...base, venta: partes(p.venta) ? p.venta : null, vigente: esBooleano(p.vigente) ? p.vigente : true };
  }

  function borradorValido(b) {
    return esObjeto(b) && Object.values(b).every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v));
  }

  function listaValida(lista, valido) {
    return Array.isArray(lista) && lista.every(valido) && new Set(lista.map((x) => x.id)).size === lista.length;
  }

  function cargar(texto) {
    let e;
    try {
      e = JSON.parse(texto);
    } catch (_) {
      return null;
    }
    if (!esObjeto(e) || e.version !== VERSION || !esTexto(e.local) || !esTexto(e.telefonoPrueba)) return null;
    const guardados = Array.isArray(e.preventivos) ? e.preventivos.map(completarPreventivo) : null;
    if (!listaValida(e.mascotas, mascotaValida) || !listaValida(e.turnos, turnoValido)
      || !listaValida(guardados, preventivoValido)) return null;
    if ((e.horario && !horarioValido(e.horario)) || (e.permisos && !listaValida(e.permisos, permisoValido))) return null;
    const ids = new Set(e.mascotas.map((m) => m.id));
    if (![...e.turnos, ...e.preventivos].every((x) => ids.has(x.mascotaId))) return null;

    return {
      version: VERSION,
      local: e.local,
      telefonoPrueba: e.telefonoPrueba,
      // Un borrador roto no justifica perder la agenda.
      borrador: borradorValido(e.borrador) ? e.borrador : null,
      mascotas: e.mascotas.map(conNumerosMal).map((m) => (m.ejemplo ? { ...m, telefono: '' } : m)),
      turnos: e.turnos,
      preventivos: guardados,
      // Opcionales: lo guardado por versiones anteriores no los trae.
      ...(e.horario && { horario: e.horario }),
      ...(e.permisos && { permisos: e.permisos }),
    };
  }

  // Un local nuevo, sin ejemplos. El horario es una propuesta: se cambia en Ajustes.
  function crearVacio() {
    const semana = [['09:00', '19:00']];
    return {
      version: VERSION, local: LOCAL_INICIAL, telefonoPrueba: '', borrador: null, mascotas: [], turnos: [], preventivos: [],
      horario: { paso: 30, dias: [[], semana, semana, semana, semana, semana, [['09:00', '13:00']]], feriados: [] }, permisos: [],
    };
  }

  // ---------- Cambios de a uno ----------

  /*
   * Lo que cambió entre dos estados, para mandar y guardar solo eso:
   *   { ajustes: { local... }, poner: { turnos: [fila completa] }, sacar: { turnos: [id] } }, o null si no cambió nada.
   * El borrador queda afuera: es de cada pantalla.
   */
  const FILAS = { mascotas: mascotaValida, turnos: turnoValido, preventivos: preventivoValido, permisos: permisoValido };
  const AJUSTES = { local: conTexto, telefonoPrueba: esTexto, horario: horarioValido };
  const LISTAS = Object.freeze(Object.keys(FILAS));
  const MAX_FILA = 200 * 1024;
  const ID = /^([a-z]\d{1,12}|\d{8,15})$/; // m1, t14, v3... Los permisos usan el número de teléfono.
  const igual = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

  function diferencias(antes, despues) {
    const cambios = { ajustes: {}, poner: {}, sacar: {} };
    let hay = false;
    for (const nombre of Object.keys(AJUSTES)) {
      if (despues[nombre] !== undefined && !igual(antes[nombre], despues[nombre])) {
        cambios.ajustes[nombre] = despues[nombre];
        hay = true;
      }
    }
    for (const nombre of LISTAS) {
      const [previas, nuevas] = [antes[nombre] || [], despues[nombre] || []];
      if (previas === nuevas) continue;
      const porClave = new Map(previas.map((x) => [x.id, x]));
      const poner = nuevas.filter((x) => !igual(porClave.get(x.id), x));
      const quedan = new Set(nuevas.map((x) => x.id));
      const sacar = previas.filter((x) => !quedan.has(x.id)).map((x) => x.id);
      if (poner.length) cambios.poner[nombre] = poner;
      if (sacar.length) cambios.sacar[nombre] = sacar;
      hay = hay || poner.length + sacar.length > 0;
    }
    return hay ? cambios : null;
  }

  const lugarDe = (t) => `${t.fecha} ${t.hora}`;
  const ocupaLugar = (t) => t.estado !== 'cancelado' && !t.sobreturno;
  const ventaDe = (p) => `${p.mascotaId} ${p.tipo}`;
  const esVentaVigente = (p) => p.vigente && esAntiparasitario(p.tipo);

  // Aplica lo que llega de una pantalla. No confía: valida cada fila y que el conjunto se sostenga.
  function aplicarCambios(estado, cambios) {
    const mal = (error) => ({ ok: false, error });
    if (!esObjeto(cambios)) return mal('Los datos no son válidos.');
    const { ajustes = {}, poner = {}, sacar = {} } = cambios;
    if (![ajustes, poner, sacar].every(esObjeto)) return mal('Los datos no son válidos.');
    const nuevo = { ...estado };

    for (const [nombre, valor] of Object.entries(ajustes)) {
      if (!tiene(AJUSTES, nombre) || !AJUSTES[nombre](valor)) return mal('Los ajustes no son válidos.');
      nuevo[nombre] = valor;
    }
    for (const nombre of new Set([...Object.keys(poner), ...Object.keys(sacar)])) {
      const [filas, ids] = [tiene(poner, nombre) ? poner[nombre] : [], tiene(sacar, nombre) ? sacar[nombre] : []];
      if (!tiene(FILAS, nombre) || !listaValida(filas, FILAS[nombre]) || !Array.isArray(ids) || !ids.every(esTexto)
        || filas.some((x) => !ID.test(x.id) || JSON.stringify(x).length > MAX_FILA)) return mal('Los datos no son válidos.');
      const puestas = new Map((nombre === 'mascotas' ? filas.map(conNumerosMal) : filas).map((x) => [x.id, x]));
      const sacadas = new Set(ids);
      const lista = (estado[nombre] || []).filter((x) => !sacadas.has(x.id)).map((x) => {
        const fila = puestas.get(x.id);
        puestas.delete(x.id);
        return fila || x;
      });
      nuevo[nombre] = [...lista, ...puestas.values()];
    }

    const existentes = new Set(nuevo.mascotas.map((m) => m.id));
    if (![...nuevo.turnos, ...nuevo.preventivos].every((x) => existentes.has(x.mascotaId))) return mal('Falta la mascota de un turno o una venta.');
    // Solo se miran las filas que llegan: lo que ya estaba guardado no puede trabar un cambio ajeno.
    const seRepite = (lista, puestas, cuenta, claveDe) => {
      const cantidad = new Map();
      for (const x of lista) if (cuenta(x)) cantidad.set(claveDe(x), (cantidad.get(claveDe(x)) || 0) + 1);
      return (puestas || []).some((x) => cuenta(x) && cantidad.get(claveDe(x)) > 1);
    };
    if (seRepite(nuevo.turnos, poner.turnos, ocupaLugar, lugarDe)) return mal('Ese horario ya está ocupado.');
    if (seRepite(nuevo.preventivos, poner.preventivos, esVentaVigente, ventaDe)) return mal('Esa mascota ya tiene una venta vigente de ese tipo.');
    return { ok: true, estado: nuevo };
  }

  const Core = Object.freeze({
    LOCAL_INICIAL, HORARIOS, MOTIVOS, DURACIONES, DIAS_ANTES, DIAS_ANTES_VACUNA, ESPECIES, PASOS, LISTAS,
    hoy, sumarDias, sumarMeses, diasEntre, fechaLarga, yaPaso,
    normalizarTelefono, telefonoDestino, enlaceWhatsApp,
    mensajeTurno, mensajePreventivo, mensajeHueco, nombreDeSaludo, nombrePreventivo, diaYMes,
    turnosDelDia, horariosLibres, sinAvisar, crearTurno,
    marcarAvisado, anularAviso, registrarRespuesta, candidatosHueco, corregirTelefono,
    marcarTelefonoMal, registrarFallecimiento,
    preventivos, ventaVigente, registrarVenta, fechaAviso, antiparasitarios, programados, perfil,
    horariosDe, guardarHorario, recuperarTurno, marcarAsistencia, desmarcarTelefono, reactivarMascota,
    permisoDe, registrarPermiso, clientes, mascotasDelCliente, crearMascota, editarMascota, borrarMascota, borrarCliente,
    registrarVacuna, descartarPreventivo, anularPreventivo,
    buscar: porId, cargar, crearVacio, diferencias, aplicarCambios, ocupaLugar,
  });

  raiz.Core = Core;
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})(globalThis);
