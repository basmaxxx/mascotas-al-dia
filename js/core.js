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

  const ESPECIES = ['perro', 'gato', 'otro'];
  const ESTADOS = ['pendiente', 'avisado', 'confirmado', 'reprogramado', 'cancelado'];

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

  function porId(lista, id) {
    return lista.find((x) => x.id === id) || null;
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
    // Una mascota de ejemplo solo puede escribirle al teléfono de prueba.
    const telefono = mascota.ejemplo ? estado.telefonoPrueba : mascota.telefono;
    if (mascota.ejemplo && !limpiar(telefono)) return { ok: false, motivo: 'falta_prueba' };
    const r = normalizarTelefono(telefono);
    return r.ok ? { ok: true, numero: r.numero } : { ok: false, motivo: 'invalido' };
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
    return HORARIOS.filter((hora) => !ocupados.has(hora) && !yaPaso(fecha, hora, ahora));
  }

  function sinAvisar(estado, fecha) {
    return turnosDelDia(estado, fecha).filter((t) => {
      const mascota = porId(estado.mascotas, t.mascotaId);
      return (t.estado === 'pendiente' || t.estado === 'reprogramado') && mascota && mascota.activa;
    });
  }

  // Valida lo mismo al crear y al reprogramar.
  function erroresDeHorario(estado, fecha, hora, ahora, exceptoTurnoId = null) {
    const errores = {};
    const fechaVale = partes(fecha) !== null;
    if (!fecha) errores.fecha = 'Elegí un día.';
    else if (!fechaVale) errores.fecha = 'Esa fecha no es válida.';
    else if (fecha < hoy(ahora)) errores.fecha = 'Ese día ya pasó. Elegí otro.';

    if (!hora) errores.hora = 'Elegí un horario.';
    else if (!HORARIOS.includes(hora)) errores.hora = 'Ese horario no es válido.';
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
   * una función que, si todo lo demás también es válido, da las mascotas actualizadas.
   */
  function resolverMascota(estado, d, errores, siInactiva) {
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
      }
    }
    if (mascota && !mascota.activa) errores.mascota = `Esta mascota no está activa. ${siInactiva}`;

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
        return { mascotaId: nueva.id, mascotas: [...estado.mascotas, nueva] };
      }
      if (!mascota.ejemplo && dueno) cambios.dueno = dueno;
      return { mascotaId: mascota.id, mascotas: reemplazar(estado.mascotas, mascota.id, cambios) };
    };
  }

  function crearTurno(estado, datos, ahora = new Date()) {
    const d = datos || {};
    const motivo = limpiar(d.motivo);
    const errores = {};
    const conMascota = resolverMascota(estado, d, errores, 'No se le pueden dar turnos.');
    if (!motivo) errores.motivo = 'Elegí un motivo.';
    Object.assign(errores, erroresDeHorario(estado, d.fecha, d.hora, ahora));
    if (Object.keys(errores).length) return falla(errores);

    const { mascotaId, mascotas } = conMascota();
    const turnoId = nuevoId(estado.turnos, 't');
    const turno = {
      id: turnoId, mascotaId, motivo, fecha: d.fecha, hora: d.hora, estado: 'pendiente', avisos: 0, notas: [],
    };
    return { ok: true, estado: { ...estado, mascotas, turnos: [...estado.turnos, turno] }, turnoId };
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
  function marcarTelefonoMal(estado, mascotaId) {
    const mascota = porId(estado.mascotas, mascotaId);
    if (!mascota) return falla({ mascota: 'No encontramos esa mascota.' });
    if (!mascota.activa) return falla({ mascota: 'Esta mascota no está activa.' });
    const marcadas = new Set(estado.mascotas.filter((m) => mismoDestino(m, mascota)).map((m) => m.id));
    return {
      ok: true,
      estado: {
        ...estado,
        mascotas: estado.mascotas.map((m) => (marcadas.has(m.id) ? { ...m, telefonoMal: true } : m)),
        preventivos: estado.preventivos.map((p) => (p.vigente && marcadas.has(p.mascotaId) ? { ...p, avisos: 0 } : p)),
      },
    };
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
        const errores = erroresDeHorario(estado, d.fecha, d.hora, ahora, turnoId);
        if (Object.keys(errores).length) return falla(errores);
        return conTurno({ fecha: d.fecha, hora: d.hora, estado: 'reprogramado', avisos: 0 });
      }

      case 'numero_equivocado': {
        const r = marcarTelefonoMal(estado, mascota.id);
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

  function corregirTelefono(estado, mascotaId, telefono) {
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
      estado: { ...estado, mascotas: reemplazar(estado.mascotas, mascotaId, { telefono: escrito, ...sinMarca(estado, mascota) }) },
    };
  }

  // ---------- Preventivos ----------

  function turnosFuturos(estado, mascotaId, ahora) {
    return estado.turnos.filter((t) => t.mascotaId === mascotaId
      && t.estado !== 'cancelado' && !yaPaso(t.fecha, t.hora, ahora));
  }

  // Le suma a un preventivo los días que faltan y su situación.
  function conSituacion(estado, p, ahora) {
    const dias = diasEntre(hoy(ahora), p.vence);
    // Solo cuenta el turno que resuelve este preventivo: una peluquería no cubre una vacuna.
    const conTurno = turnosFuturos(estado, p.mascotaId, ahora)
      .some((t) => t.motivo === PREVENTIVOS[p.tipo].motivo);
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
      if (descartadas.has(p.mascotaId) || p.mascota.telefonoMal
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
    const conMascota = resolverMascota(estado, d, errores, 'No se le pueden registrar ventas.');
    // Un formulario entrega la duración como texto.
    const meses = DURACIONES.find((n) => String(n) === limpiar(d.meses));
    const fechaHoy = hoy(ahora);

    if (!ANTIPARASITARIOS.includes(d.tipo)) errores.tipo = 'Elegí qué se vendió.';
    if (!meses) errores.meses = 'Elegí cuánto dura: 1, 2 o 3 meses.';
    if (!d.fecha) errores.fecha = 'Elegí la fecha de la venta.';
    else if (!partes(d.fecha)) errores.fecha = 'Esa fecha no es válida.';
    else if (d.fecha > fechaHoy) errores.fecha = 'La fecha de la venta no puede ser futura.';
    else if (d.fecha < sumarMeses(fechaHoy, -3)) errores.fecha = 'La venta no puede ser de hace más de 3 meses.';
    if (Object.keys(errores).length) return falla(errores);

    const { mascotaId, mascotas } = conMascota();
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
      ok: true, estado: { ...estado, mascotas, preventivos: [...anteriores, venta] }, mascotaId, preventivoId, vigente,
    };
  }

  function fechaAviso(preventivo) {
    return esAntiparasitario(preventivo.tipo) ? sumarDias(preventivo.vence, -DIAS_ANTES) : null;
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
      return mascota && mascota.activa && !mascota.telefonoMal;
    };
    const turnos = estado.turnos
      .filter((t) => (t.estado === 'pendiente' || t.estado === 'reprogramado') && !yaPaso(t.fecha, t.hora, ahora))
      .map((t) => ({ tipo: 'turno', id: t.id, mascotaId: t.mascotaId, fecha: sumarDias(t.fecha, -1) }));
    const ventas = estado.preventivos
      .filter((p) => p.vigente && p.avisos === 0 && esAntiparasitario(p.tipo))
      .map((p) => ({ tipo: 'preventivo', id: p.id, mascotaId: p.mascotaId, fecha: fechaAviso(p) }));
    return [...turnos, ...ventas]
      .filter(sePuede)
      .map((x) => ({ ...x, listo: x.fecha <= fechaHoy }))
      .sort((a, b) => comparar(a.fecha, b.fecha));
  }

  // null si la mascota no existe. `situacion` es null en el historial y en una mascota inactiva: no hay nada que avisar.
  function perfil(estado, mascotaId, ahora = new Date()) {
    const mascota = porId(estado.mascotas, mascotaId);
    if (!mascota) return null;
    const suyos = estado.preventivos.filter((p) => p.mascotaId === mascotaId);
    const siVigente = (p) => (p.vigente && mascota.activa ? p : { ...p, situacion: null });
    return {
      mascota: { ...mascota },
      turnos: estado.turnos
        .filter((t) => t.mascotaId === mascotaId)
        .sort((a, b) => comparar(`${b.fecha} ${b.hora}`, `${a.fecha} ${a.hora}`)),
      vacunas: suyos
        .filter((p) => !esAntiparasitario(p.tipo))
        .map((p) => siVigente(conSituacion(estado, p, ahora)))
        .sort((a, b) => a.dias - b.dias),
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
      && HORARIOS.includes(t.hora) && ESTADOS.includes(t.estado) && esCantidad(t.avisos)
      && Array.isArray(t.notas) && t.notas.every((n) => esObjeto(n) && conTexto(n.tipo) && esTexto(n.texto));
  }

  function preventivoValido(p) {
    return esObjeto(p) && conTexto(p.id) && esTexto(p.tipo) && tiene(PREVENTIVOS, p.tipo)
      && esTexto(p.producto) && partes(p.vence) !== null && esCantidad(p.avisos)
      && ((p.venta === null && p.meses === null) || (partes(p.venta) !== null && DURACIONES.includes(p.meses)))
      && esBooleano(p.vigente);
  }

  // Lo guardado antes de que existieran las ventas no trae estos campos. Las vacunas nunca los usan.
  function completarPreventivo(p) {
    if (!esObjeto(p)) return p;
    const base = { venta: null, meses: null, vigente: true };
    return esAntiparasitario(p.tipo) ? { ...base, ...p } : { ...p, ...base };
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
    };
  }

  const Core = Object.freeze({
    LOCAL_INICIAL, HORARIOS, MOTIVOS, DURACIONES, DIAS_ANTES,
    hoy, sumarDias, sumarMeses, diasEntre, fechaLarga, yaPaso,
    normalizarTelefono, telefonoDestino, enlaceWhatsApp,
    mensajeTurno, mensajePreventivo, mensajeHueco, nombreDeSaludo, nombrePreventivo, diaYMes,
    turnosDelDia, horariosLibres, sinAvisar, crearTurno,
    marcarAvisado, anularAviso, registrarRespuesta, candidatosHueco, corregirTelefono,
    marcarTelefonoMal, registrarFallecimiento,
    preventivos, ventaVigente, registrarVenta, fechaAviso, antiparasitarios, programados, perfil,
    cargar,
  });

  raiz.Core = Core;
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})(globalThis);
