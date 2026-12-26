/* Mascota al día: pantallas. La lógica de turnos y avisos vive en core.js. */
(function () {
  'use strict';

  const CLAVE = 'mascota-al-dia';
  const CLAVE_DIA = 'mascota-al-dia.creada';
  const CLAVE_OTRA_VISITA = 'mascota-al-dia.otra-visita';
  const VISTAS = ['agenda', 'nuevo', 'vacunas', 'pipetas'];
  const ANTIPARASITARIOS = { pipeta: 'Pipeta', desparasitacion: 'Comprimido' };
  const TODOS_LOS_TIPOS = ['vacuna', 'pipeta', 'desparasitacion'];

  const ESTADOS = {
    pendiente: { texto: 'Sin avisar', icono: 'alerta' },
    avisado: { texto: 'Avisado', icono: 'enviado' },
    confirmado: { texto: 'Confirmado', icono: 'tilde' },
    reprogramado: { texto: 'Reprogramado', icono: 'cambio' },
    cancelado: { texto: 'Cancelado', icono: 'cerrar' }
  };

  const $ = (id) => document.getElementById(id);

  let estado;
  let anterior = null;        // lo necesario para "Deshacer": un solo nivel
  let diaCreada = '';         // día en que se generaron los ejemplos
  let otraVisita = false;     // quedan mascotas cargadas a mano en un día anterior
  let guardaBien = true;      // false si el navegador no deja usar localStorage
  let ultimoTocado = null;    // data-foco del último botón tocado (Safari no le da foco al tocarlo)
  let abridor = null;         // data-foco de quien abrió la hoja
  let mascotaElegida = null;  // mascotaId ya resuelto en el formulario
  let relojAviso = null;

  const ui = { vista: 'agenda', fecha: '', recien: null, centrar: null };

  /* ---------- Utilidades ---------- */

  // Crea un elemento. Los textos entran siempre como nodos de texto, nunca como HTML.
  function h(etiqueta, atributos, ...hijos) {
    const el = document.createElement(etiqueta);
    for (const [clave, valor] of Object.entries(atributos || {})) {
      if (valor === null || valor === undefined || valor === false) continue;
      if (clave.startsWith('on')) el.addEventListener(clave.slice(2), valor);
      else if (clave === 'value') el.value = valor;
      else el.setAttribute(clave, valor === true ? '' : valor);
    }
    el.append(...hijos.flat(Infinity).filter((hijo) => hijo || hijo === 0));
    return el;
  }

  function icono(nombre) {
    const svgNs = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNs, 'svg');
    const use = document.createElementNS(svgNs, 'use');
    svg.setAttribute('class', 'icono');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#i-' + nombre);
    svg.append(use);
    return svg;
  }

  const hoy = () => Core.hoy(new Date());
  const manana = () => Core.sumarDias(hoy(), 1);
  const plural = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);
  const mayuscula = (texto) => texto.charAt(0).toUpperCase() + texto.slice(1);
  const mascotaDe = (id) => estado.mascotas.find((m) => m.id === id);
  const turnoDe = (id) => estado.turnos.find((t) => t.id === id);

  function horaActual() {
    const ahora = new Date();
    return String(ahora.getHours()).padStart(2, '0') + ':' + String(ahora.getMinutes()).padStart(2, '0');
  }

  const yaPaso = (fecha, hora) => Core.yaPaso(fecha, hora, new Date());
  const iguales = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // "hoy", "mañana" o "martes 29 de diciembre"
  function diaHablado(fecha) {
    if (fecha === hoy()) return 'hoy';
    if (fecha === manana()) return 'mañana';
    return Core.fechaLarga(fecha);
  }

  // "26 de enero", sin el día de la semana.
  const diaYMes = (fecha) => Core.fechaLarga(fecha).split(' ').slice(1).join(' ');
  // Para seguir una frase, sin tocar nombres propios ni siglas.
  const enMinuscula = (texto) => (/^(Meta|WhatsApp|[A-Z]{2})/.test(texto) ? texto : texto.charAt(0).toLowerCase() + texto.slice(1));
  // Para buscar sin que importen mayúsculas ni acentos.
  const sinAcentos = (texto) => texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

  // A dónde va a salir lo que se está escribiendo. Un número incompleto puede ser el de un desconocido.
  function destinoEscrito(telefono) {
    const normalizado = Core.normalizarTelefono(telefono);
    return normalizado.ok ? 'Se manda a ' + numeroLegible(normalizado.numero).replace(/ /g, '\u00a0').replace('-', '\u2011') : ''; // sin cortes en el medio
  }

  function numeroLegible(numero) {
    const amba = /^54911(\d{4})(\d{4})$/.exec(numero);
    return amba ? '+54 9 11 ' + amba[1] + '-' + amba[2] : '+' + numero.replace(/^549(\d{3})(\d{3})(\d{4})$/, '54 9 $1 $2 $3');
  }

  /* ---------- Datos guardados ---------- */

  function guardar() {
    if (red) {
      guardarEnLaPestana();
      if (faltaGuardar()) sincronizar();
      return;
    }
    try {
      localStorage.setItem(CLAVE_DIA, diaCreada);
      if (otraVisita) localStorage.setItem(CLAVE_OTRA_VISITA, '1');
      else localStorage.removeItem(CLAVE_OTRA_VISITA);
      localStorage.setItem(CLAVE, JSON.stringify(estado)); // al final: es lo que escuchan las otras pestañas
      guardaBien = true;
    } catch (error) {
      guardaBien = false; // sigue funcionando en memoria
    }
  }

  function iniciarEstado() {
    let guardado = null;
    try {
      guardado = Core.cargar(localStorage.getItem(CLAVE));
      leerDatosDelDia();
    } catch (error) {
      guardaBien = false;
    }
    if (!guardado) {
      estado = Ejemplos.crear(new Date());
      diaCreada = hoy();
      otraVisita = false;
      guardar();
    } else {
      estado = guardado;
      if (diaCreada !== hoy()) renovar();
    }
  }

  function leerDatosDelDia() {
    diaCreada = localStorage.getItem(CLAVE_DIA) || '';
    otraVisita = localStorage.getItem(CLAVE_OTRA_VISITA) === '1';
  }

  // Otro día es otra visita: ejemplos con fecha de hoy, sin el teléfono de prueba anterior.
  function renovar() {
    estado = Ejemplos.renovar(estado, new Date());
    diaCreada = hoy();
    otraVisita = estado.mascotas.some((m) => !m.ejemplo);
    anterior = null;
    guardar();
  }

  // Otra pestaña cambió los datos. Si reinició, primero llega la clave borrada.
  let reinicioAjeno = false;
  function alCambiarOtraPestana(evento) {
    if (evento.key !== CLAVE) return;
    if (evento.newValue === null) {
      reinicioAjeno = true;
      return;
    }
    const nuevo = Core.cargar(evento.newValue);
    if (!nuevo) return;
    const diaAnterior = diaCreada;
    leerDatosDelDia();
    // Si reinició o pasó a otro día, tampoco queda el formulario de esta pestaña.
    const deCero = reinicioAjeno || diaCreada !== diaAnterior;
    const conMiBorrador = { ...nuevo, borrador: estado.borrador };
    if (!deCero && iguales(conMiBorrador, { ...estado })) return;
    estado = deCero ? nuevo : conMiBorrador;
    if (deCero) ui.fecha = hoy();
    reinicioAjeno = false;
    anterior = null;
    ui.recien = null;
    ui.centrar = null;
    abridor = null;
    cerrarHoja();
    ocultarAviso();
    dibujar();
  }

  // Único camino para cambiar datos: guarda, redibuja y ofrece deshacer.
  // callado: el aviso lo pone quien llama, cuando sabe algo más.
  function cambiar(nuevo, texto, conBorrador, callado) {
    anterior = { estado, nuevo, conBorrador: Boolean(conBorrador), borradorPuesto: nuevo.borrador, enviados: enviosHechos() };
    if (red) olvidarEnvios(nuevo);
    estado = nuevo;
    guardar();
    dibujar();
    if (!callado) mostrarAviso(texto, true);
  }

  async function deshacer() {
    if (!anterior) return;
    if (red) red.siguiendo = null;
    if (red && red.conectada) { // primero se mira si algún mensaje acaba de salir
      const cambio = anterior;
      await sincronizar();
      if (anterior !== cambio) return;
    }
    // Si después del cambio se siguió escribiendo, ese formulario se respeta.
    const sinTocar = iguales(estado.borrador, anterior.borradorPuesto);
    const borrador = anterior.conBorrador && sinTocar ? anterior.estado.borrador : estado.borrador;
    const alcance = red ? alcanceDeshacer(anterior) : [];
    // Con el programa, desde ese cambio pudieron llegar envíos o respuestas: se deshace solo lo propio.
    const suma = red && fusionar(anterior.nuevo, anterior.estado, estado);
    const previo = !red ? anterior.estado : suma && !suma.pisado ? suma.estado : null;
    anterior = null;
    if (!previo) return mostrarAviso('No se puede deshacer: esos datos cambiaron después.', false);
    if (red) olvidarEnvios(previo, alcance);
    estado = { ...previo, borrador };
    ui.recien = null;
    ui.centrar = null;
    abridor = null;
    if (red) red.deshecho = alcance;
    guardar();
    cerrarHoja();
    dibujar();
    if (!(red && avisarSiYaSalio(alcance))) mostrarAviso('Listo, volvió a como estaba.', false);
    enfocarTitulo();
  }

  /* ---------- Programa de envío automático ---------- */

  // Solo existe cuando la app se abre desde el programa de la notebook. Si no, "red" queda en null y no se consulta nada.
  const DESDE_EL_PROGRAMA = location.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(location.hostname);
  const CLAVE_BORRADOR = 'mascota-al-dia.borrador';
  const CLAVE_SIN_GUARDAR = 'mascota-al-dia.sin-guardar';
  const CADA_CUANTO = 3000;
  const SALIO = ['aceptado', 'entregado', 'leido'];

  // { rev, base, envio, conectada, dia, tarea, otraVez, reloj, deCero, deshecho, siguiendo }
  // base: lo último que el programa y esta pantalla tienen igual.
  let red = null;

  const sinBorrador = (e) => ({ ...e, borrador: null });
  const faltaGuardar = () => !iguales(sinBorrador(estado), red.base);

  async function pedir(opciones, ruta = '/api/estado') {
    const respuesta = await fetch(ruta, { cache: 'no-store', signal: AbortSignal.timeout(8000), ...opciones });
    const esJson = (respuesta.headers.get('content-type') || '').includes('json');
    return { codigo: respuesta.status, datos: esJson ? await respuesta.json() : null };
  }

  function leerRespuesta({ codigo, datos }, esperado) {
    const recibido = datos && codigo === esperado ? Core.cargar(JSON.stringify(datos.estado)) : null;
    if (!recibido) throw new Error('El programa respondió algo que no se puede leer.');
    return { rev: datos.rev, estado: sinBorrador(recibido), envio: { envios: {}, mensajes: [], problema: null, ...datos.envio } };
  }

  // Devuelve false si en esta dirección no está el programa (otro servidor local).
  async function abrirDesdeElPrograma() {
    const respuesta = await pedir();
    if (respuesta.codigo === 404 || (respuesta.codigo === 200 && !respuesta.datos)) return false;
    const recibido = leerRespuesta(respuesta, 200);
    estado = recibido.estado;
    red = { rev: recibido.rev, base: recibido.estado, envio: recibido.envio, conectada: true, dia: hoy() };
    recuperarDeLaPestana();
    diaCreada = hoy();
    return true;
  }

  // El borrador y lo que quedó sin guardar son de esta pestaña: sobreviven a recargarla.
  function recuperarDeLaPestana() {
    try {
      const pendiente = JSON.parse(sessionStorage.getItem(CLAVE_SIN_GUARDAR));
      const suyo = pendiente && pendiente.dia === hoy() && Core.cargar(JSON.stringify(pendiente.estado));
      if (suyo) {
        estado = suyo;
        Object.assign(red, { rev: pendiente.rev, base: pendiente.base });
      }
      const conBorrador = Core.cargar(JSON.stringify({ ...estado, borrador: JSON.parse(sessionStorage.getItem(CLAVE_BORRADOR)) }));
      if (conBorrador) estado = { ...estado, borrador: conBorrador.borrador };
    } catch (error) { /* sin esos datos se sigue igual */ }
  }

  function guardarEnLaPestana() {
    const poner = (clave, valor) => (valor ? sessionStorage.setItem(clave, JSON.stringify(valor)) : sessionStorage.removeItem(clave));
    try {
      poner(CLAVE_BORRADOR, estado.borrador);
      poner(CLAVE_SIN_GUARDAR, faltaGuardar() && { dia: red.dia, rev: red.rev, base: red.base, estado: sinBorrador(estado) });
    } catch (error) { /* sigue en memoria */ }
  }

  // Un solo pedido por vez: primero guarda lo que falte, después trae las novedades. La promesa termina con todo al día.
  function sincronizar() {
    red.otraVez = true;
    if (!red.tarea) red.tarea = darVueltas().finally(() => { red.tarea = null; });
    return red.tarea;
  }

  async function darVueltas() {
    clearTimeout(red.reloj);
    try {
      while (red.otraVez) {
        red.otraVez = false;
        while (faltaGuardar()) await subir();
        await bajar();
      }
      marcarConexion(true);
    } catch (error) {
      marcarConexion(false);
    }
    red.reloj = setTimeout(sincronizar, CADA_CUANTO);
  }

  async function subir() {
    const enviado = sinBorrador(estado);
    const { deCero, deshecho } = red;
    const cuerpo = JSON.stringify({ rev: red.rev, estado: enviado });
    const respuesta = await pedir({
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: cuerpo,
      keepalive: cuerpo.length < 20000 // que salga aunque se cierre la pestaña; el navegador limita el tamaño
    });
    if (respuesta.codigo === 200 && respuesta.datos) {
      red.rev = respuesta.datos.rev;
      red.base = enviado;
      if (red.deshecho === deshecho) red.deshecho = null;
      if (deCero) red.deCero = false;
      guardarEnLaPestana();
    } else if (respuesta.codigo === 409) {
      resolverChoque(leerRespuesta(respuesta, 409));
    } else if (respuesta.codigo === 400) {
      // No lo acepta: se vuelve a lo que tiene el programa y se dice.
      const actual = leerRespuesta(await pedir(), 200);
      const base = red.base;
      red.rev = actual.rev;
      red.base = actual.estado;
      perderCambio(actual, 'No se pudo guardar el último cambio. Probá de nuevo.', turnosNuevos(base, estado));
    } else {
      throw new Error('El programa no pudo guardar.');
    }
  }

  // Alguien más guardó antes (el programa, al enviar, u otra pestaña). Se suman los dos cambios si no se pisan.
  function resolverChoque(actual) {
    const base = red.base;
    red.rev = actual.rev;
    red.base = actual.estado;
    if (red.deCero) return; // reiniciar pisa todo
    const deshecho = red.deshecho;
    red.deshecho = null;
    const suma = red.dia === hoy() ? fusionar(base, estado, actual.estado) : null;
    if (!suma) return perderCambio(actual, 'Los datos se actualizaron recién. Revisá y repetí el último cambio.', turnosNuevos(base, estado));
    seguirIds(suma.mapa);
    if (suma.pisado) return perderCambio({ estado: suma.estado, envio: actual.envio }, suma.texto, suma.turnos);
    recibir({ estado: suma.estado, envio: actual.envio });
    if (deshecho) avisarSiYaSalio(deshecho);
  }

  // Los turnos que solo están de este lado, con los datos de su mascota.
  function turnosNuevos(base, mio) {
    return mio.turnos.filter((t) => !base.turnos.some((x) => x.id === t.id))
      .map((turno) => ({ turno, mascota: mio.mascotas.find((m) => m.id === turno.mascotaId) }));
  }

  // Algo no se pudo guardar: se dice, y el turno vuelve al formulario para no escribirlo de nuevo.
  function perderCambio(actual, texto, turnos = []) {
    anterior = null;
    red.siguiendo = null;
    ui.centrar = null;
    recibir(actual);
    if (turnos.length) cerrarHoja();
    const [perdido] = turnos;
    if (!perdido || estado.borrador) return mostrarAviso(texto, false);
    const { turno, mascota } = perdido;
    const conocida = estado.mascotas.some((m) => m.id === mascota.id && mismaMascota(m, mascota));
    const libre = Core.horariosLibres(estado, turno.fecha, new Date()).includes(turno.hora);
    estado = { ...estado, borrador: {
      mascotaId: conocida ? mascota.id : null, dueno: mascota.dueno, telefono: mascota.telefono, mascota: mascota.nombre,
      motivo: turno.motivo, fecha: turno.fecha, hora: libre ? turno.hora : ''
    } };
    guardarEnLaPestana();
    irA('nuevo');
    mostrarAviso(texto + (turnos.length > 1 ? ' El primero' : ' Lo que escribiste') + ' quedó en el formulario.', false);
    enfocarVista();
  }

  async function bajar() {
    const respuesta = await pedir();
    const actual = leerRespuesta(respuesta, 200);
    // Si mientras tanto se cambió algo, la próxima vuelta lo guarda y resuelve el choque.
    if (faltaGuardar()) {
      red.otraVez = true;
      return;
    }
    const mismosDatos = actual.rev === red.rev;
    red.rev = actual.rev;
    if (!mismosDatos) red.base = actual.estado;
    recibir({ estado: mismosDatos ? estado : actual.estado, envio: actual.envio });
  }

  // Pone en pantalla lo que llegó solo: sin mover la página, sin robar el foco y sin cerrar la hoja en uso.
  function recibir({ estado: nuevo, envio }) {
    const previo = estado;
    const envioPrevio = red.envio;
    estado = { ...nuevo, borrador: estado.borrador };
    red.envio = envio;
    guardarEnLaPestana();
    if (iguales(previo, estado) && iguales(envioPrevio, envio)) return;

    const falta = ['mascotas', 'turnos', 'preventivos'].some((lista) => {
      const ids = new Set(estado[lista].map((x) => x.id));
      return previo[lista].some((x) => !ids.has(x.id));
    });
    if (falta) { // otra pestaña reinició o deshizo: la hoja abierta puede hablar de algo que ya no está
      anterior = null;
      cerrarHoja();
      ocultarAviso();
    }
    sinMoverLaPagina(() => dibujar(true));
    for (const lugar of $('hoja').querySelectorAll('[data-envio]')) {
      const [tipo, id] = lugar.dataset.envio.split(':');
      lugar.replaceChildren(...('nota' in lugar.dataset ? notaEnvio(tipo, id) : etiquetasDe(tipo, id)));
    }
    contarNovedades(envioPrevio, envio);
  }

  // Para el lector de pantalla: una sola vez, cuando cambia, y todo junto.
  function anunciar(textos) {
    if (!textos.length) return;
    $('en-vivo').textContent = '';
    setTimeout(() => { $('en-vivo').textContent = textos.join('. '); }, 60);
  }

  function contarNovedades(antes, ahora) {
    const textos = [];
    for (const [clave, envio] of Object.entries(ahora.envios)) {
      const previo = antes.envios[clave] || {};
      const item = itemDe(...clave.split(':'));
      if (!item) continue;
      const nombre = mascotaDe(item.mascotaId).nombre;
      const dice = envioDe(clave.split(':')[0], item);
      if (dice && envio.estado !== previo.estado && ['aceptado', 'fallido', 'dudoso'].includes(envio.estado)) {
        // Si el problema es de la instalación, el motivo ya lo dice el indicador.
        textos.push(nombre + ': ' + (envio.estado === 'fallido' && ahora.problema ? 'No se pudo enviar' : dice.texto));
      }
      if (envio.respuesta && envio.respuesta !== previo.respuesta) textos.push(nombre + ': respondió ' + envio.respuesta);
    }
    if (ahora.mensajes.some((m) => !antes.mensajes.some((x) => x.id === m.id))) textos.push('Llegó un mensaje de un cliente. Está arriba de la agenda');
    if (ahora.problema !== antes.problema && otroProblema()) textos.push($('envio').textContent);
    anunciar(textos.map((texto) => texto.replace(/\.$/, '')));
  }

  function marcarConexion(conectada) {
    if (red.conectada === conectada) return;
    red.conectada = conectada;
    sinMoverLaPagina(() => dibujar(true));
    anunciar([conectada ? 'Volvió el programa de envío' : $('envio').textContent]);
  }

  /*
   * Suma dos cambios hechos sobre la misma base: { estado, mapa, pisado, texto, turnos }.
   * mapa: los ids propios que hubo que cambiar. pisado: algo de este lado no entró; "turnos" son los que quedaron afuera.
   * Devuelve null si el resultado no se sostiene.
   */
  function fusionar(base, mioOriginal, suyo) {
    const mapa = idsRepetidos(base, mioOriginal, suyo);
    const mio = renombrar(mioOriginal, mapa);
    const porId = (lista) => new Map(lista.map((x) => [x.id, x]));
    const sueltos = ({ local, telefonoPrueba }) => ({ local, telefonoPrueba });
    let pisado = false;
    const sumar = (antes, propio, dato) => {
      const unido = unir(antes, propio, dato);
      if (!unido) pisado = true;
      return unido || dato;
    };
    const unido = { ...suyo, borrador: null, ...sumar(sueltos(base), sueltos(mio), sueltos(suyo)) };

    for (const nombre of LISTAS) {
      const antes = porId(base[nombre]);
      const mios = porId(mio[nombre]);
      const suyos = porId(suyo[nombre]);
      const lista = [];
      for (const dato of suyo[nombre]) {
        const propio = mios.get(dato.id);
        if (propio) lista.push(sumar(antes.get(dato.id) || recienCreado(propio), propio, dato));
        else if (!antes.has(dato.id)) lista.push(dato); // lo sumó el otro; si estaba, lo saqué yo
      }
      for (const dato of mio[nombre]) {
        if (suyos.has(dato.id)) continue;
        if (!antes.has(dato.id)) lista.push(dato);
        else if (!iguales(antes.get(dato.id), dato)) pisado = true; // el otro sacó lo que yo cambié
      }
      unido[nombre] = lista;
    }
    const afuera = sacarLoQueNoEntra(unido, suyo);
    if (!seSostiene(unido)) return null;
    const nombreDe = (x) => mio.mascotas.find((m) => m.id === x.mascotaId).nombre;
    const texto = afuera.turnos.length ? 'No se guardó el turno de ' + afuera.turnos.map(nombreDe).join(', ') + ': ese horario se ocupó recién.'
      : afuera.ventas.length ? 'No se guardó la venta de ' + afuera.ventas.map(nombreDe).join(', ') + ': ya cargaron otra recién.'
        : 'Los datos se actualizaron recién. Revisá y repetí el último cambio.';
    return {
      estado: unido, mapa, texto,
      pisado: pisado || afuera.turnos.length + afuera.ventas.length > 0,
      turnos: afuera.turnos.map((turno) => ({ turno, mascota: mio.mascotas.find((m) => m.id === turno.mascotaId) }))
    };
  }

  const LISTAS = ['mascotas', 'turnos', 'preventivos'];
  const mismaMascota = (a, b) => a.nombre === b.nombre && a.dueno === b.dueno && a.telefono === b.telefono;
  const recienCreado = (x) => ('estado' in x ? { ...x, estado: 'pendiente', avisos: 0, notas: [] } : 'avisos' in x ? { ...x, avisos: 0 } : x);

  // Dos pestañas que cargan a la vez usan el mismo id para cosas distintas: lo propio pasa a un id libre.
  function idsRepetidos(base, mio, suyo) {
    const mapa = {};
    const quien = (id) => mapa['mascotas ' + id] || id;
    const mismo = {
      mascotas: mismaMascota,
      turnos: (a, b) => iguales([quien(a.mascotaId), a.fecha, a.hora, a.motivo], [b.mascotaId, b.fecha, b.hora, b.motivo]),
      preventivos: (a, b) => iguales([quien(a.mascotaId), a.tipo, a.venta, a.vence, a.producto], [b.mascotaId, b.tipo, b.venta, b.vence, b.producto])
    };
    for (const nombre of LISTAS) {
      let ultimo = Math.max(0, ...[...base[nombre], ...mio[nombre], ...suyo[nombre]].map((x) => Number(x.id.replace(/\D/g, '')) || 0));
      for (const dato of mio[nombre]) {
        const otro = !base[nombre].some((x) => x.id === dato.id) && suyo[nombre].find((x) => x.id === dato.id);
        if (otro && !mismo[nombre](dato, otro)) mapa[nombre + ' ' + dato.id] = dato.id.replace(/\d+$/, '') + (++ultimo);
      }
    }
    return mapa;
  }

  function renombrar(e, mapa) {
    if (!Object.keys(mapa).length) return e;
    const quien = (id) => mapa['mascotas ' + id] || id;
    const lista = (nombre) => e[nombre].map((x) => ({
      ...x, id: mapa[nombre + ' ' + x.id] || x.id, ...(x.mascotaId && { mascotaId: quien(x.mascotaId) })
    }));
    return {
      ...e, mascotas: lista('mascotas'), turnos: lista('turnos'), preventivos: lista('preventivos'),
      borrador: e.borrador && { ...e.borrador, mascotaId: quien(e.borrador.mascotaId) }
    };
  }

  // Todo lo que apuntaba a un id que cambió: deshacer, la fila que se sigue y el formulario.
  function seguirIds(mapa) {
    if (!Object.keys(mapa).length) return;
    const nuevoId = (id) => mapa['turnos ' + id] || mapa['preventivos ' + id] || id;
    if (anterior) anterior = { ...anterior, estado: renombrar(anterior.estado, mapa), nuevo: renombrar(anterior.nuevo, mapa) };
    estado = renombrar(estado, mapa);
    if (red.siguiendo) red.siguiendo.id = nuevoId(red.siguiendo.id);
    ui.recien = nuevoId(ui.recien);
    ui.centrar = nuevoId(ui.centrar);
  }

  // Un horario que ocupó el otro, o una venta que el otro ya cargó: lo propio queda afuera, con su mascota si era nueva.
  function sacarLoQueNoEntra(unido, suyo) {
    const nuevo = (nombre, x) => !suyo[nombre].some((y) => y.id === x.id);
    const turnos = unido.turnos.filter((t) => nuevo('turnos', t) && t.estado !== 'cancelado'
      && unido.turnos.some((x) => !nuevo('turnos', x) && x.estado !== 'cancelado' && x.fecha === t.fecha && x.hora === t.hora));
    const ventas = unido.preventivos.filter((p) => nuevo('preventivos', p) && p.vigente && p.tipo !== 'vacuna'
      && unido.preventivos.some((x) => x.id !== p.id && x.vigente && x.mascotaId === p.mascotaId && x.tipo === p.tipo));
    unido.turnos = unido.turnos.filter((t) => !turnos.includes(t));
    unido.preventivos = unido.preventivos.filter((p) => !ventas.includes(p));
    const sueltas = [...turnos, ...ventas].map((x) => x.mascotaId);
    const enUso = new Set([...unido.turnos, ...unido.preventivos].map((x) => x.mascotaId));
    unido.mascotas = unido.mascotas.filter((m) => !(sueltas.includes(m.id) && nuevo('mascotas', m) && !enUso.has(m.id)));
    return { turnos, ventas };
  }

  function unir(antes, mio, suyo) {
    const unido = {};
    for (const campo of new Set([...Object.keys(suyo), ...Object.keys(mio)])) {
      const cambieYo = !iguales(mio[campo], antes[campo]);
      const cambioElOtro = !iguales(suyo[campo], antes[campo]);
      if (!cambieYo || iguales(mio[campo], suyo[campo])) unido[campo] = suyo[campo];
      else if (!cambioElOtro) unido[campo] = mio[campo];
      else if (campo === 'notas') unido.notas = [...suyo.notas, ...mio.notas.slice((antes.notas || []).length)];
      else if (campo === 'numerosMal') unido.numerosMal = [...new Set([...(suyo.numerosMal || []), ...(mio.numerosMal || [])])];
      else if (campo === 'avisos') unido.avisos = Math.max(mio.avisos, suyo.avisos);
      // "Avisado" es lo mínimo que se sabe: gana lo que anotó la persona o contestó el cliente.
      else if (campo === 'estado' && suyo.estado === 'avisado') unido.estado = mio.estado;
      else if (campo === 'estado' && mio.estado === 'avisado') unido.estado = suyo.estado;
      else return null;
      if (unido[campo] === undefined) delete unido[campo]; // campo opcional que se sacó
    }
    return unido;
  }

  // Dos turnos en el mismo horario o dos ventas vigentes iguales: los cambios no se pueden sumar.
  function seSostiene(e) {
    const claves = [
      ...e.turnos.filter((t) => t.estado !== 'cancelado').map((t) => t.fecha + ' ' + t.hora),
      ...e.preventivos.filter((p) => p.vigente && p.tipo !== 'vacuna').map((p) => p.mascotaId + ' ' + p.tipo)
    ];
    return new Set(claves).size === claves.length && Boolean(Core.cargar(JSON.stringify(e)));
  }

  /* ---------- Qué pasa con cada recordatorio ---------- */

  const itemDe = (tipo, id) => (tipo === 'turno' ? turnoDe(id) : estado.preventivos.find((p) => p.id === id));
  const faltaLocal = () => estado.local === Core.LOCAL_INICIAL;
  const simula = () => red.envio.modo !== 'meta';
  // Que falte el nombre se mira acá: lo que dice el programa puede ser de antes de guardarlo.
  const otroProblema = () => (/nombre de la veterinaria/i.test(red.envio.problema) ? null : red.envio.problema);
  // Estos afectan a algún recordatorio. Cualquier otro frena todo.
  const problemaGeneral = () => (/^(No hay conexión|Se llegó al tope|Hay un recordatorio)/.test(otroProblema()) ? null : otroProblema());
  const automatico = () => Boolean(red) && red.conectada && !problemaGeneral() && !faltaLocal();
  const deInstalacion = (texto) => /\.env|META_|MODO|clave|plantilla|medio de pago|registrado en Meta|lista de prueba/i.test(texto);
  const primeraOracion = (texto) => texto.split(/\.(?:\s|$)/)[0];
  const AVISALE = 'Avisale a quien instaló el programa.';

  // null si no hay nada que decir. solo: va a salir sin que nadie haga nada. salio: ya salió.
  // aMano: igual le toca a la persona (en simulación, siempre: no sale ningún mensaje).
  function envioDe(tipo, item) {
    if (!red) return null;
    const envio = red.envio.envios[tipo + ':' + item.id];
    const nombre = envio ? envio.estado : '';
    const aMano = simula();

    if (SALIO.includes(nombre)) {
      const textos = { aceptado: 'Enviado ' + cuandoFue(envio.cuando), entregado: 'Entregado', leido: 'Leído' };
      return aMano ? { clase: nombre, icono: 'tilde', texto: 'Simulado ' + cuandoFue(envio.cuando), aMano }
        : { clase: nombre, icono: nombre === 'aceptado' ? 'tilde' : 'doble-tilde', texto: textos[nombre], salio: true };
    }
    if (['fallido', 'dudoso', 'simulado'].includes(nombre)) {
      // Si después la persona lo avisó por su cuenta, ya no hay nada que resolver.
      if (tipo === 'turno' ? !['pendiente', 'reprogramado'].includes(item.estado) : item.avisos > 0) return null;
      if (nombre === 'simulado') return { clase: 'proxima', icono: 'alerta', texto: 'Se simuló. Si querés mandarlo de verdad, usá el botón.', aMano: true };
      return {
        clase: 'urgente', icono: 'alerta', aMano: true,
        texto: nombre === 'dudoso' ? 'No sabemos si salió. Revisalo antes de volver a avisar.' : 'No se pudo enviar' + motivoDe(envio.error)
      };
    }
    if (nombre === 'enviando') return { clase: 'saliendo', icono: 'enviado', texto: aMano ? 'Simulando el envío' : 'Enviando', solo: true, enviando: true, aMano };

    const lugar = Core.programados(estado, new Date()).find((x) => x.tipo === tipo && x.id === item.id);
    if (!lugar) return null;
    if (mascotaDe(item.mascotaId).ejemplo) return { clase: 'cancelado', icono: 'silencio', texto: 'Ejemplo: no se le manda solo', aMano: true, ejemplo: true };
    if (tipo === 'preventivo' && Core.diasEntre(item.vence, hoy()) > 7) {
      return { clase: 'cancelado', icono: 'silencio', texto: 'Pasó más de una semana: no se manda solo', aMano: true };
    }
    // El programa no lo tomó: ahí sí el problema es de este recordatorio.
    if (red.conectada && lugar.listo && !faltaGuardar() && (!envio || problemaGeneral()) && otroProblema()) {
      const noLlega = /^Hay un recordatorio/.test(otroProblema());
      return {
        clase: noLlega ? 'urgente' : 'proxima', icono: noLlega ? 'alerta' : 'reloj', aMano: true, enEspera: true,
        texto: noLlega ? 'No llega a salir solo. Avisá vos.' : 'En espera: ' + enMinuscula(primeraOracion(otroProblema()))
      };
    }
    if (!automatico()) return null;
    const verbo = aMano ? 'Se simula' : 'Se manda solo';
    if (!lugar.listo) return { clase: 'proxima', icono: 'reloj', texto: verbo + (lugar.fecha === manana() ? ' mañana' : ' el ' + diaYMes(lugar.fecha)), solo: true, aMano };
    if (!envio && !faltaGuardar()) return null;
    return {
      clase: 'saliendo', icono: 'reloj', solo: true, aMano,
      texto: envio && envio.error ? 'Todavía no salió' + motivoDe(envio.error).replace(/\.$/, '') + '. Se intenta de nuevo' + cuandoSale(envio) : verbo + cuandoSale(envio)
    };
  }

  // ": motivo". Lo que no puede resolver la recepción se deriva.
  function motivoDe(error) {
    if (!error) return '';
    return ': ' + enMinuscula(deInstalacion(error) ? primeraOracion(error) + '. ' + AVISALE : error);
  }

  // Fuera del horario de envío, "cuando" es la próxima apertura. Sin envío todavía no se sabe: no se dice.
  function cuandoSale(envio) {
    const momento = envio && new Date(envio.cuando);
    if (!momento || isNaN(momento)) return '';
    if (momento - new Date() < 60000) return ' en unos segundos';
    const dia = Core.hoy(momento);
    return ' ' + (dia === hoy() ? 'hoy' : dia === manana() ? 'mañana' : 'el ' + diaYMes(dia))
      + ' a las ' + momento.getHours() + ':' + String(momento.getMinutes()).padStart(2, '0');
  }

  const horaDe = (momento) => String(momento.getHours()).padStart(2, '0') + ':' + String(momento.getMinutes()).padStart(2, '0');

  function cuandoFue(cuando) {
    const momento = new Date(cuando);
    if (!cuando || isNaN(momento)) return '';
    return Core.hoy(momento) === hoy() ? horaDe(momento) : 'el ' + diaYMes(Core.hoy(momento)) + ' a las ' + horaDe(momento);
  }

  function etiquetaEnvio(envio) {
    return envio && etiqueta(envio.icono, envio.texto, envio.clase + ' etiqueta-envio');
  }

  // Lo que contestó el cliente. En un turno, todo lo que no sea Confirmo o Cancelar ya queda como nota.
  function respuestaDe(tipo, item) {
    const envio = red && red.envio.envios[tipo + ':' + item.id];
    if (!envio || !envio.respuesta) return null;
    if (tipo === 'turno' && (!['Confirmo', 'Cancelar'].includes(envio.respuesta) || item.notas.some((nota) => nota.texto.includes(envio.respuesta)))) return null;
    return h('p', { class: 'turno-nota turno-respuesta' }, icono('mensaje'), h('span', {}, 'Respondió: “' + envio.respuesta + '”'));
  }

  const etiquetasDe = (tipo, id) => {
    const item = itemDe(tipo, id);
    if (!item) return [];
    return tipo === 'turno' ? etiquetasTurno(item)
      : etiquetasAntiparasitario(Core.antiparasitarios(estado, new Date()).find((p) => p.id === id) || item);
  };

  // En la hoja de WhatsApp: si además sale solo, al cliente le llega dos veces.
  function notaEnvio(tipo, id) {
    const item = itemDe(tipo, id);
    const envio = item && envioDe(tipo, item);
    if (!envio || envio.ejemplo) return [];
    const extra = simula() ? '' : envio.solo ? ' Si también lo mandás vos, le llega dos veces.'
      : envio.salio ? ' El recordatorio ya salió: si lo mandás vos, le llega dos veces.' : '';
    return [h('p', { class: 'nota-dia' }, envio.texto + (/[.!?]$/.test(envio.texto) ? '' : '.') + extra)];
  }

  // Recién guardado: ¿lo puede mandar el programa? Si no, se ofrece WhatsApp como siempre.
  function puedeSalirSolo(mascota) {
    return Boolean(red) && red.conectada && !mascota.ejemplo && !mascota.telefonoMal && !problemaGeneral();
  }

  function seguirConAviso(aviso, texto) {
    const mascota = mascotaDe(itemDe(aviso.tipo, aviso.id).mascotaId);
    if (!faltaLocal()) return mirarSalir(aviso, texto);
    ui.centrar = aviso.id;
    red.siguiendo = aviso;
    mostrarAviso(texto, true);
    pasoDatos({ ...aviso, seguir: () => mirarSalir(aviso, 'Nombre guardado.') }, mascota, { local: true });
  }

  // El aviso espera a saber qué dijo el programa: así se dice una sola vez y es cierto.
  async function mirarSalir(aviso, texto) {
    red.siguiendo = aviso;
    ui.centrar = null;
    abridor = null;
    ui.recien = aviso.id;
    cerrarHoja();
    mostrarFila(aviso.id, true);
    const siTarda = setTimeout(() => mostrarAviso(texto, true), 900);
    await sincronizar();
    clearTimeout(siTarda);
    // Se perdió (ya se dijo por qué), se deshizo o ya se está con otra cosa.
    if (red.siguiendo !== aviso) return;
    red.siguiendo = null;
    const item = itemDe(aviso.tipo, aviso.id);
    if (!item) return;
    const envio = envioDe(aviso.tipo, item);
    if (envio && (envio.solo || envio.salio)) {
      mostrarAviso(texto + (envio.solo ? ' El recordatorio ' + enMinuscula(envio.texto) + '.' : ''), Boolean(anterior));
      return;
    }
    // La hoja no se abre encima de lo que la persona está haciendo.
    const ocupada = $('hoja').open || document.activeElement.matches('input, textarea') || !filasVisibles().some((el) => el.dataset.fila === aviso.id);
    mostrarAviso(texto + (ocupada ? ' Todavía no se manda: podés avisar vos desde la lista.' : ''), Boolean(anterior));
    if (!ocupada) pasoAvisar(aviso);
  }

  /* ---------- Deshacer con el programa conectado ---------- */

  const enviosHechos = () => (red ? Object.keys(red.envio.envios).filter((clave) => [...SALIO, 'enviando', 'dudoso'].includes(red.envio.envios[clave].estado)) : []);

  // Recordatorios de lo que se está deshaciendo que salieron después de ese cambio.
  function alcanceDeshacer(cambio) {
    const claves = [];
    for (const [tipo, lista] of [['turno', 'turnos'], ['preventivo', 'preventivos']]) {
      for (const item of cambio.nuevo[lista]) {
        const previo = cambio.estado[lista].find((x) => x.id === item.id);
        if (!iguales(previo, item) || cambio.nuevo.local !== cambio.estado.local) {
          claves.push({ clave: tipo + ':' + item.id, dueno: cambio.nuevo.mascotas.find((m) => m.id === item.mascotaId).dueno });
        }
      }
    }
    return claves.filter(({ clave }) => !cambio.enviados.includes(clave));
  }

  // Un envío vale para un turno o una venta tal como estaba. Si cambió la fecha, se espera a que el programa diga.
  function olvidarEnvios(nuevo, salvo = []) {
    const envios = { ...red.envio.envios };
    const cual = (x) => x && [x.mascotaId, x.fecha, x.hora, x.vence];
    for (const clave of Object.keys(envios)) {
      const [tipo, id] = clave.split(':');
      const despues = nuevo[tipo === 'turno' ? 'turnos' : 'preventivos'].find((x) => x.id === id);
      if (!iguales(cual(itemDe(tipo, id)), cual(despues)) && !salvo.some((x) => x.clave === clave)) delete envios[clave];
    }
    red.envio = { ...red.envio, envios };
  }

  function avisarSiYaSalio(alcance) {
    const hechos = enviosHechos();
    const salieron = alcance.filter(({ clave }) => hechos.includes(clave));
    if (!salieron.length) return false;
    const seguro = salieron.every(({ clave }) => SALIO.includes(red.envio.envios[clave].estado));
    const quienes = [...new Set(salieron.map((x) => x.dueno))].join(', ');
    mostrarAviso(simula() ? 'Listo, volvió a como estaba. En un envío real, el mensaje ya habría salido.'
      : 'Lo deshicimos acá, pero el recordatorio a ' + quienes + (seguro ? ' ya salió.' : ' puede haber salido.'), false);
    return true;
  }

  /* ---------- Indicador ---------- */

  function dibujarIndicador() {
    if (!red) return;
    document.body.classList.add('con-programa');
    const lugar = $('envio');
    const problema = otroProblema();
    const [clase, texto] = !red.conectada ? ['mal', 'Se cortó el programa de envío. ' + (faltaGuardar() ? 'Tus cambios se guardan cuando vuelva.' : 'Fijate que su ventana siga abierta.')]
      : problema ? ['mal', (simula() ? 'Simulación. ' : '') + (deInstalacion(problema) ? 'El envío automático está frenado: ' + enMinuscula(primeraOracion(problema)) + '. ' + AVISALE : problema)]
        : faltaLocal() ? ['falta', simula() ? 'Simulación: no sale ningún mensaje. Falta el nombre de la veterinaria' : 'Falta el nombre de la veterinaria: sin eso no se manda nada solo']
          : simula() ? ['simula', 'Simulación: no sale ningún mensaje'] : ['bien', 'Envío automático activado'];
    if (lugar.dataset.texto === texto) return;
    if (lugar.contains(document.activeElement)) enfocarTitulo();
    lugar.dataset.texto = texto;
    lugar.className = 'envio envio-' + clase;
    lugar.hidden = false;
    lugar.replaceChildren(clase === 'falta'
      ? h('button', { type: 'button', 'data-foco': 'envio', onclick: () => abrirHoja(pasoAjustes) }, texto)
      : h('p', {}, texto));
    $('pie').textContent = 'Los datos quedan en esta notebook.' + (simula() ? '' : ' Los recordatorios salen por WhatsApp.');
  }

  /* ---------- Mensajes que no se pudieron vincular ---------- */

  function mensajesSueltos() {
    if (!red || !red.envio.mensajes.length) return null;
    return h('section', { class: 'mensajes', 'aria-labelledby': 'mensajes-titulo' },
      h('h2', { id: 'mensajes-titulo' }, 'Mensajes de clientes'),
      h('p', { class: 'ayuda' }, 'No sabemos a qué turno corresponden. Contestales desde WhatsApp.'),
      h('ul', {}, red.envio.mensajes.map((mensaje) => {
        const numero = /^\d+$/.test(mensaje.de) ? numeroLegible(mensaje.de) : 'Sin número';
        return h('li', {},
          h('div', {},
            h('p', { class: 'mensaje-de' }, h('strong', {}, numero), ' · ' + cuandoFue(mensaje.cuando)),
            h('p', { class: 'mensaje-texto' }, mensaje.texto)),
          h('button', { type: 'button', class: 'boton boton-suave', 'data-foco': 'visto-' + mensaje.id, onclick: (evento) => marcarVisto(mensaje.id, evento.currentTarget) },
            'Visto', h('span', { class: 'solo-lector' }, ', mensaje de ' + numero)));
      })));
  }

  async function marcarVisto(id, boton) {
    boton.disabled = true;
    try {
      const { codigo } = await pedir({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }, '/api/mensajes/visto');
      if (codigo !== 200 && codigo !== 204) throw new Error('No se pudo marcar.');
    } catch (error) {
      boton.disabled = false;
      mostrarAviso('No se pudo marcar como visto. Probá de nuevo.', false);
      return;
    }
    await sincronizar();
    const siguiente = document.querySelector('.mensajes button');
    if (document.activeElement === document.body) (siguiente || $('titulo-agenda')).focus({ preventScroll: true });
  }

  /* ---------- Aviso con "Deshacer" ---------- */

  function mostrarAviso(texto, sePuedeDeshacer) {
    clearTimeout(relojAviso);
    ubicarAviso();
    $('aviso').hidden = false;
    if (!document.body.classList.contains('con-aviso')) aireNormal = aireAbajo();
    document.body.classList.add('con-aviso');
    $('aviso-deshacer').hidden = !sePuedeDeshacer;
    $('aviso-texto').textContent = '';
    // El texto llega un instante después para que el lector de pantalla lo anuncie.
    setTimeout(() => { $('aviso-texto').textContent = texto; }, 60);
    programarCierreAviso();
  }

  function programarCierreAviso() {
    clearTimeout(relojAviso);
    relojAviso = setTimeout(() => {
      const aviso = $('aviso');
      if (aviso.matches(':hover') || aviso.contains(document.activeElement)) programarCierreAviso();
      else ocultarAviso();
    }, 10000);
  }

  function ocultarAviso() {
    clearTimeout(relojAviso);
    const teniaFoco = $('aviso').contains(document.activeElement);
    $('aviso').hidden = true;
    sacarAire();
    if (!teniaFoco) return;
    if ($('hoja').open) $('hoja-titulo').focus();
    else enfocarTitulo();
  }

  // Mientras se ve el aviso hay más lugar abajo. Al final de la página, sacarlo de golpe la haría saltar:
  // se saca recién cuando se desplaza hacia arriba.
  let aireNormal = 0;
  const aireAbajo = () => parseFloat(getComputedStyle($('contenido')).paddingBottom);
  function sacarAire() {
    if (!$('aviso').hidden || !document.body.classList.contains('con-aviso')) return;
    const resto = document.documentElement.scrollHeight - innerHeight - window.scrollY;
    if (window.scrollY === 0 || resto >= aireAbajo() - aireNormal) document.body.classList.remove('con-aviso');
  }

  // Con la hoja abierta, lo que queda afuera no se puede tocar: el aviso se muda adentro.
  function ubicarAviso() {
    const lugar = $('hoja').open ? $('hoja') : document.body;
    if ($('aviso').parentElement !== lugar) lugar.append($('aviso'));
  }

  /* ---------- Navegación ---------- */

  function vistaDelHash() {
    const vista = location.hash.slice(1);
    return VISTAS.includes(vista) ? vista : 'agenda';
  }

  function irA(vista) {
    ui.vista = vista;
    ui.centrar = null;
    abridor = null; // el foco va a la vista nueva
    if (vistaDelHash() !== vista || !location.hash) location.hash = vista;
    dibujar();
    window.scrollTo(0, 0);
  }

  function alCambiarHash() {
    const vista = vistaDelHash();
    if (vista === ui.vista) return;
    cerrarHoja();
    ui.vista = vista;
    ui.centrar = null;
    abridor = null;
    dibujar();
    window.scrollTo(0, 0);
    enfocarVista();
  }

  function enfocarTitulo() {
    $('titulo-' + ui.vista).focus({ preventScroll: true });
  }

  function enfocarVista() {
    // Primero se elige el horario; si ya viene elegido, faltan los datos de la mascota.
    if (ui.vista === 'nuevo' && !mascotaElegida && valorElegido('hora')) $('t-dueno').focus();
    else enfocarTitulo();
  }

  const filasVisibles = () => [...document.querySelectorAll('[data-fila]')].filter((el) => el.getClientRects().length);

  // Lleva la fila de un turno o preventivo al centro y deja el foco en su primer botón.
  // Con "entera", el foco va a la fila: lo que importa es su estado.
  function mostrarFila(id, entera) {
    const fila = filasVisibles().find((el) => el.dataset.fila === id);
    if (!fila) return false;
    if (entera) fila.focus({ preventScroll: true });
    else (fila.querySelector('.turno-acciones button') || fila.querySelector('button') || fila).focus({ preventScroll: true });
    fila.scrollIntoView({ block: 'center' });
    return true;
  }

  function verDia(fecha) {
    ui.fecha = fecha;
    dibujar();
  }

  /* ---------- Dibujo general ---------- */

  // Redibuja sin perder el foco: cada control repetido lleva un data-foco propio.
  function conservarFoco(dibujo) {
    const activo = document.activeElement && document.activeElement.closest('[data-foco]');
    const clave = activo && activo.dataset.foco;
    const enFila = document.activeElement && document.activeElement.closest('[data-fila]');
    dibujo();
    if (clave && !document.contains(activo) && enfocarClave(clave)) return;
    // Si ese botón ya no está, el foco se queda en la fila.
    const fila = enFila && !document.contains(enFila) && filasVisibles().find((el) => el.dataset.fila === enFila.dataset.fila);
    if (fila) fila.focus({ preventScroll: true });
  }

  // Lo que llega solo no corre lo que se está mirando: queda quieta la fila recién guardada o la primera a la vista.
  function sinMoverLaPagina(dibujo) {
    const aLaVista = filasVisibles().filter((el) => el.getBoundingClientRect().bottom > 0 && el.getBoundingClientRect().top < innerHeight);
    const quieta = aLaVista.find((el) => el.dataset.fila === ui.recien) || aLaVista[0];
    const lugar = quieta && quieta.getBoundingClientRect().top;
    dibujo();
    const ahora = quieta && filasVisibles().find((el) => el.dataset.fila === quieta.dataset.fila);
    if (ahora) window.scrollBy(0, ahora.getBoundingClientRect().top - lugar);
  }

  function enfocarClave(clave) {
    const destino = [...document.querySelectorAll('[data-foco]')].find((el) => el.dataset.foco === clave && el.getClientRects().length);
    if (destino) destino.focus({ preventScroll: true });
    return Boolean(destino);
  }

  // enVivo: llegó solo. No toca lo que se está escribiendo en el formulario.
  function dibujar(enVivo) {
    document.body.dataset.vista = ui.vista;
    $('nombre-local').textContent = estado.local;
    for (const enlace of document.querySelectorAll('.nav a')) {
      if (enlace.dataset.vista === ui.vista) enlace.setAttribute('aria-current', 'page');
      else enlace.removeAttribute('aria-current');
    }
    conservarFoco(() => {
      dibujarAgenda();
      dibujarVacunas();
      dibujarAntiparasitarios();
    });
    dibujarIndicador();
    if (enVivo) actualizarHorasFormulario();
    else dibujarFormulario();
  }

  /* ---------- Agenda ---------- */

  function dibujarAgenda() {
    const fecha = ui.fecha;
    const turnos = Core.turnosDelDia(estado, fecha);
    const vigentes = turnos.filter((t) => t.estado !== 'cancelado');

    $('titulo-agenda').textContent = mayuscula(Core.fechaLarga(fecha));
    $('dia-hoy').setAttribute('aria-pressed', String(fecha === hoy()));
    $('dia-manana').setAttribute('aria-pressed', String(fecha === manana()));

    dibujarResumen(vigentes, fecha);
    dibujarPendientes();

    if (turnos.length) {
      $('agenda-lista').replaceChildren(h('ol', { class: 'turnos' }, filasDelDia(turnos, fecha)));
    } else {
      $('agenda-lista').replaceChildren(
        h('div', { class: 'vacio' },
          h('p', { class: 'vacio-titulo' }, 'No hay turnos este día'),
          fecha >= hoy() && h('p', {}, 'Elegí un horario libre y cargá el primero.')));
    }
    dibujarLibres(fecha);
  }

  // Los que manda el programa no le tocan a la persona.
  function sinAvisarAMano(fecha) {
    return Core.sinAvisar(estado, fecha).filter((turno) => {
      const envio = envioDe('turno', turno);
      return !envio || envio.aMano;
    });
  }

  function dibujarResumen(vigentes, fecha) {
    const confirmados = vigentes.filter((t) => t.estado === 'confirmado').length;
    const faltan = fecha >= hoy() ? sinAvisarAMano(fecha).length : 0;
    $('agenda-resumen').replaceChildren(
      plural(vigentes.length, 'turno', 'turnos'),
      ' · ' + plural(confirmados, 'confirmado', 'confirmados'),
      faltan && fecha === manana() ? h('span', { class: 'urgente' }, ' · ' + faltan + ' sin avisar') : '');
  }

  // Lo primero que se ve: si mañana hay turnos sin recordatorio.
  function dibujarPendientes() {
    const turnosManana = Core.turnosDelDia(estado, manana()).filter((t) => t.estado !== 'cancelado');
    const faltan = sinAvisarAMano(manana()).length;
    const salenSolos = Core.sinAvisar(estado, manana()).length - faltan;
    const lugar = $('agenda-pendientes');
    const partes = [mensajesSueltos()].filter(Boolean);

    if (otraVisita) {
      partes.push(h('div', { class: 'nota-dia' },
        h('p', {}, 'Quedan datos cargados en otra visita.'),
        h('button', { type: 'button', class: 'boton-texto', 'data-foco': 'reiniciar', onclick: () => abrirHoja(pasoReiniciar) },
          'Reiniciar demo')));
    }

    if (faltan && ui.fecha !== manana()) {
      partes.push(h('button', { type: 'button', class: 'pendientes', 'data-foco': 'pendientes', onclick: () => { verDia(manana()); enfocarTitulo(); } },
        h('span', { class: 'pendientes-numero' }, faltan),
        h('span', { class: 'pendientes-texto' }, faltan === 1 ? 'turno de mañana sin avisar' : 'turnos de mañana sin avisar'),
        h('span', { class: 'pendientes-ir' }, 'Avisar ahora', icono('siguiente'))));
    } else if (!faltan && turnosManana.length) {
      partes.push(h('p', { class: 'todo-avisado' }, icono('tilde'),
        salenSolos ? 'Los recordatorios que faltan para mañana salen solos.' : 'No queda nadie por avisar mañana.'));
    }
    lugar.replaceChildren(...partes);
  }

  function filasDelDia(turnos, fecha) {
    const filas = [];
    let faltaAhora = fecha === hoy();
    for (const turno of turnos) {
      if (faltaAhora && (turno.estado === 'cancelado' || turno.hora > horaActual())) {
        // La marca "Ahora" solo aporta cuando ya pasó algún turno.
        if (filas.length) filas.push(h('li', { class: 'ahora' }, h('span', {}, 'Ahora ' + horaActual())));
        faltaAhora = false;
      }
      filas.push(filaTurno(turno));
    }
    return filas;
  }

  function filaTurno(turno) {
    const mascota = mascotaDe(turno.mascotaId);
    const cancelado = turno.estado === 'cancelado';
    const clases = ['turno', cancelado && 'turno-cancelado', turno.id === ui.recien && 'turno-recien'].filter(Boolean).join(' ');

    return h('li', { class: clases, 'data-fila': turno.id, tabindex: '-1' },
      h('p', { class: 'turno-hora' }, turno.hora),
      h('div', { class: 'turno-datos' },
        nombreMascota(mascota, turno.id),
        h('p', { class: 'turno-detalle' }, turno.motivo + ' · ' + mascota.dueno),
        h('div', { class: 'turno-estado' },
          etiquetasTurno(turno),
          mascota.telefonoMal && mascota.activa && etiqueta('telefono', 'Teléfono para corregir', 'urgente'),
          !mascota.activa && etiqueta('silencio', 'No recibe avisos', 'cancelado')),
        respuestaDe('turno', turno),
        turno.notas.map((nota) => h('p', { class: 'turno-nota' }, nota.texto))),
      h('div', { class: 'turno-acciones' }, accionesTurno(turno, mascota)));
  }

  function etiquetasTurno(turno) {
    const envio = envioDe('turno', turno);
    if (!envio || turno.estado === 'cancelado') return [etiquetaEstado(turno.estado)];
    // Lo que hizo el programa dice más que "Sin avisar" o "Avisado".
    const alcanza = envio.salio ? ['pendiente', 'avisado'].includes(turno.estado) : turno.estado === 'pendiente' && !envio.ejemplo && !envio.enEspera;
    return [!alcanza && etiquetaEstado(turno.estado), etiquetaEnvio(envio)].filter(Boolean);
  }

  function etiquetaEstado(nombre) {
    return etiqueta(ESTADOS[nombre].icono, ESTADOS[nombre].texto, nombre);
  }

  function etiqueta(nombreIcono, texto, clase) {
    return h('span', { class: 'etiqueta etiqueta-' + clase }, icono(nombreIcono), texto);
  }

  function accionesTurno(turno, mascota) {
    const paso = yaPaso(turno.fecha, turno.hora);
    if (!mascota.activa || turno.fecha < hoy()) return [];

    if (turno.estado === 'cancelado') {
      const libre = Core.horariosLibres(estado, turno.fecha, new Date()).includes(turno.hora);
      return libre
        ? [botonFila('Ofrecer horario', 'boton-suave', 'ofrecer-' + turno.id, mascota, () => abrirHoja(pasoHueco, turno.fecha, turno.hora))]
        : [];
    }

    const responder = (clase, texto) =>
      botonFila(texto, clase, 'responder-' + turno.id, mascota, () => abrirHoja(pasoRespuesta, turno.id));
    const avisar = (clase, texto) =>
      botonFila(texto, clase, 'avisar-' + turno.id, mascota, () => abrirHoja(pasoAvisar, { tipo: 'turno', id: turno.id }));

    if (paso) {
      return [
        turno.estado === 'confirmado' ? responder('boton-texto', 'Cambiar respuesta') : responder('boton-suave', 'Registrar respuesta'),
        mascota.telefonoMal && avisar('boton-suave', 'Corregir teléfono')
      ];
    }
    if (mascota.telefonoMal) return [avisar('boton-suave', 'Corregir teléfono'), responder('boton-suave', 'Registrar respuesta')];
    if (turno.estado === 'confirmado') return [responder('boton-suave', 'Cambiar respuesta')];
    const envio = envioDe('turno', turno);
    if (turno.estado === 'avisado' || (envio && envio.salio)) return [responder('boton-suave', 'Registrar respuesta'), avisar('boton-suave', 'Volver a avisar')];
    if (envio && envio.solo) return [responder('boton-suave', 'Registrar respuesta'), !envio.enviando && avisar('boton-texto', 'Avisar por WhatsApp')];
    return [avisar('boton-principal', 'Enviar recordatorio'), responder('boton-suave', 'Registrar respuesta')];
  }

  // El nombre abre el perfil. En la hoja, "volver" trae de nuevo la lista de donde salió.
  function nombreMascota(mascota, lugar, volver) {
    return h('p', { class: 'turno-mascota' },
      h('button', { type: 'button', class: 'nombre-mascota', 'data-foco': 'perfil-' + lugar, onclick: () => (volver ? pasoPerfil(mascota.id, volver) : abrirHoja(pasoPerfil, mascota.id)) },
        h('span', { class: 'nombre-texto' }, mascota.nombre), h('span', { class: 'solo-lector' }, ', ver perfil'), icono('siguiente')));
  }

  // Botón de una fila. El nombre de la mascota se suma para lectores de pantalla.
  function botonFila(texto, clase, foco, mascota, accion) {
    return h('button', { type: 'button', class: 'boton ' + clase, 'data-foco': foco, onclick: accion },
      texto, h('span', { class: 'solo-lector' }, ', ' + mascota.nombre));
  }

  function dibujarLibres(fecha) {
    const libres = Core.horariosLibres(estado, fecha, new Date());
    if (!libres.length) {
      $('agenda-libres').replaceChildren();
      return;
    }
    $('agenda-libres').replaceChildren(
      h('h2', { class: 'subtitulo' }, 'Horarios libres'),
      h('div', { class: 'libres' }, libres.map((hora) =>
        h('button', { type: 'button', class: 'libre', 'data-foco': 'libre-' + hora, 'aria-label': 'Dar turno a las ' + hora, onclick: () => usarHorario(fecha, hora) }, hora))));
  }

  // Tocar un horario libre lo pasa al formulario sin pisar lo que ya se escribió.
  function usarHorario(fecha, hora) {
    estado = { ...estado, borrador: { ...leerFormulario(), fecha, hora } };
    guardar();
    irA('nuevo');
    enfocarVista();
  }

  /* ---------- Vacunas ---------- */

  function dibujarGlobo(vista, cantidad, texto) {
    const globo = $('globo-' + vista);
    globo.hidden = !cantidad;
    globo.replaceChildren(String(cantidad), h('span', { class: 'solo-lector' }, ' ' + texto));
  }

  function dibujarVacunas() {
    const lista = Core.preventivos(estado, ['vacuna'], new Date());
    const grupo = (situacion) => lista.filter((p) => p.situacion === situacion);
    const vencidas = grupo('vencida');
    const proximas = grupo('proxima');
    dibujarGlobo('vacunas', vencidas.length, vencidas.length === 1 ? 'vencida' : 'vencidas');

    if (!lista.length) {
      $('lista-vacunas').replaceChildren(vacio('Está todo al día', 'No hay nada vencido ni por vencer este mes.'));
      return;
    }
    $('lista-vacunas').replaceChildren(...[
      h('p', { class: 'dia-resumen' },
        h('span', { class: vencidas.length ? 'urgente' : '' }, plural(vencidas.length, 'vencida', 'vencidas')),
        ' · ' + proximas.length + ' por vencer en los próximos 30 días'),
      seccion('Vencidas', vencidas, filaPreventivo),
      seccion('Por vencer', proximas, filaPreventivo),
      seccion('Ya tienen turno', grupo('con_turno'), filaPreventivo)
    ].filter(Boolean));
  }

  function vacio(titulo, texto) {
    return h('div', { class: 'vacio' }, h('p', { class: 'vacio-titulo' }, titulo), h('p', {}, texto));
  }

  function seccion(titulo, lista, fila, nota) {
    if (!lista.length) return null;
    return h('section', {},
      h('h2', { class: 'subtitulo' }, titulo),
      nota && h('p', { class: 'subtitulo-nota' }, nota),
      h('ul', {}, lista.map(fila)));
  }

  function filaPreventivo(preventivo) {
    const mascota = mascotaDe(preventivo.mascotaId);
    const vencida = preventivo.situacion === 'vencida';
    return h('li', { class: 'preventivo', 'data-fila': preventivo.id, tabindex: '-1' },
      h('div', { class: 'preventivo-datos' },
        nombreMascota(mascota, preventivo.id),
        h('p', { class: 'turno-detalle' }, preventivo.producto + ' · ' + mascota.dueno),
        h('div', { class: 'turno-estado' },
          etiqueta(vencida ? 'alerta' : 'reloj', textoVencimiento(preventivo.dias), vencida ? 'urgente' : 'proxima'),
          mascota.telefonoMal && etiqueta('telefono', 'Teléfono para corregir', 'urgente'),
          preventivo.avisos > 0 && etiqueta('enviado', preventivo.avisos === 1 ? 'Avisado' : 'Avisado ' + preventivo.avisos + ' veces', 'avisado'))),
      h('div', { class: 'turno-acciones' }, accionesPreventivo(preventivo, mascota)));
  }

  function textoVencimiento(dias) {
    if (dias === 0) return 'Vence hoy';
    if (dias < 0) return 'Venció hace ' + plural(-dias, 'día', 'días');
    return 'Vence en ' + plural(dias, 'día', 'días');
  }

  function accionesPreventivo(preventivo, mascota) {
    if (preventivo.situacion === 'con_turno') {
      const turno = proximoTurno(mascota.id, motivoPara(preventivo));
      return turno
        ? [botonFila('Ver turno', 'boton-suave', 'ver-' + preventivo.id, mascota, () => { ui.fecha = turno.fecha; irA('agenda'); mostrarFila(turno.id); })]
        : [];
    }
    return [
      botonFila(preventivo.avisos ? 'Volver a avisar' : 'Avisar', preventivo.avisos ? 'boton-suave' : 'boton-principal', 'avisar-' + preventivo.id, mascota,
        () => abrirHoja(pasoAvisar, { tipo: 'preventivo', id: preventivo.id })),
      botonFila('Dar turno', 'boton-suave', 'turno-' + preventivo.id, mascota,
        () => darTurno({ mascotaId: mascota.id, motivo: motivoPara(preventivo) }))
    ];
  }

  function proximoTurno(mascotaId, motivo) {
    return estado.turnos
      .filter((t) => t.mascotaId === mascotaId && t.motivo === motivo && t.estado !== 'cancelado' && !yaPaso(t.fecha, t.hora))
      .sort((a, b) => (a.fecha + a.hora < b.fecha + b.hora ? -1 : 1))[0];
  }

  function motivoPara(preventivo) {
    if (!preventivo) return '';
    return preventivo.tipo === 'vacuna' ? 'Vacunación' : 'Pipeta y desparasitación';
  }

  /* ---------- Antiparasitarios ---------- */

  function dibujarAntiparasitarios() {
    const lista = Core.antiparasitarios(estado, new Date());
    const grupo = (situacion) => lista.filter((p) => p.situacion === situacion);
    const envio = (p) => envioDe('preventivo', p) || {};
    const avisar = grupo('avisar').filter((p) => envio(p).aMano || !(envio(p).solo || envio(p).salio));
    const salenSolos = grupo('avisar').filter((p) => envio(p).solo && !envio(p).aMano);
    const avisados = [...grupo('avisado'), ...grupo('avisar').filter((p) => envio(p).salio)];
    const programados = grupo('programado');
    dibujarGlobo('pipetas', avisar.length, 'para avisar');

    $('pipetas-resumen').replaceChildren(
      h('span', { class: avisar.length ? 'urgente' : '' }, avisar.length + ' para avisar'),
      salenSolos.length ? ' · ' + plural(salenSolos.length, 'sale solo', 'salen solos') : '',
      ' · ' + plural(avisados.length, 'avisado', 'avisados') + ' · ' + plural(programados.length, 'programado', 'programados'));
    $('pipetas-resumen').hidden = !lista.length;

    if (!lista.length) {
      $('lista-pipetas').replaceChildren(vacio('Todavía no hay ventas', 'Registrá la primera y acá vas a ver cuándo avisar.'));
      return;
    }
    $('lista-pipetas').replaceChildren(...[
      seccion('Se mandan solos', salenSolos, filaAntiparasitario),
      seccion('Para avisar', avisar, filaAntiparasitario),
      seccion('Avisados', avisados, filaAntiparasitario),
      seccion('Programados', programados, filaAntiparasitario,
        (automatico() && !simula() && programados.some((p) => !mascotaDe(p.mascotaId).ejemplo) ? 'El recordatorio sale solo ' : 'Pasan a Para avisar ') + Core.DIAS_ANTES + ' días antes de que se cumpla el plazo.')
    ].filter(Boolean));
  }

  const nombreProducto = (preventivo) => preventivo.producto || ANTIPARASITARIOS[preventivo.tipo] || 'Vacuna';

  function textoCumple(dias) {
    if (dias === 0) return 'Se cumple hoy';
    if (dias < 0) return 'Se cumplió hace ' + plural(-dias, 'día', 'días');
    return 'Se cumple en ' + plural(dias, 'día', 'días');
  }

  // "1 mes desde el 26 de noviembre"
  function textoPlazo(preventivo) {
    if (!preventivo.venta) return 'Se cumple el ' + diaYMes(preventivo.vence);
    return plural(preventivo.meses, 'mes', 'meses') + ' desde el ' + diaYMes(preventivo.venta);
  }

  function etiquetasAntiparasitario(preventivo) {
    const envio = envioDe('preventivo', preventivo);
    if (envio && envio.ejemplo) return [...etiquetasSituacion(preventivo), etiquetaEnvio(envio)];
    if (envio) return [etiquetaEnvio(envio), preventivo.situacion !== 'programado' && etiqueta('reloj', textoCumple(preventivo.dias), 'proxima')].filter(Boolean);
    return etiquetasSituacion(preventivo);
  }

  function etiquetasSituacion(preventivo) {
    if (preventivo.situacion === 'avisar') return [etiqueta('alerta', textoCumple(preventivo.dias), 'urgente')];
    if (preventivo.situacion === 'programado') return [etiqueta('reloj', 'Recordatorio: ' + diaYMes(preventivo.aviso), 'proxima')];
    return [
      etiqueta('enviado', preventivo.avisos > 1 ? 'Avisado ' + preventivo.avisos + ' veces' : 'Avisado', 'avisado'),
      etiqueta('reloj', textoCumple(preventivo.dias), 'proxima')
    ];
  }

  function filaAntiparasitario(preventivo) {
    const mascota = mascotaDe(preventivo.mascotaId);
    const clases = 'preventivo' + (preventivo.id === ui.recien ? ' turno-recien' : '');
    const envio = envioDe('preventivo', preventivo) || {};
    const avisado = preventivo.situacion === 'avisado' || envio.salio;
    const claseAvisar = envio.solo ? 'boton-texto' : avisado ? 'boton-suave' : 'boton-principal';
    return h('li', { class: clases, 'data-fila': preventivo.id, tabindex: '-1' },
      h('div', {},
        nombreMascota(mascota, preventivo.id),
        h('p', { class: 'turno-detalle' }, nombreProducto(preventivo) + ' · ' + mascota.dueno),
        h('p', { class: 'turno-detalle' }, textoPlazo(preventivo)),
        h('div', { class: 'turno-estado' },
          etiquetasAntiparasitario(preventivo),
          mascota.telefonoMal && etiqueta('telefono', 'Teléfono para corregir', 'urgente')),
        respuestaDe('preventivo', preventivo)),
      h('div', { class: 'turno-acciones' }, preventivo.situacion !== 'programado' && [
        !envio.enviando && botonFila(envio.solo ? 'Avisar por WhatsApp' : avisado ? 'Volver a avisar' : 'Avisar', claseAvisar, 'avisar-' + preventivo.id, mascota,
          () => abrirHoja(pasoAvisar, { tipo: 'preventivo', id: preventivo.id })),
        botonFila('Registrar venta', 'boton-suave', 'venta-' + preventivo.id, mascota,
          () => abrirHoja(pasoVenta, repetirVenta({ mascotaId: mascota.id }, preventivo)))
      ]));
  }

  /* ---------- Nuevo turno ---------- */

  function primerDiaConLugar(desde) {
    let fecha = desde >= hoy() ? desde : hoy();
    for (let i = 0; i < 30; i++) {
      if (Core.horariosLibres(estado, fecha, new Date()).length) return fecha;
      fecha = Core.sumarDias(fecha, 1);
    }
    return hoy();
  }

  function dibujarFormulario() {
    const borrador = estado.borrador || {};
    const mascota = borrador.mascotaId ? mascotaDe(borrador.mascotaId) : null;
    mascotaElegida = mascota && mascota.activa ? mascota.id : null;

    $('mascota-elegida').hidden = !mascotaElegida;
    $('campos-mascota').hidden = Boolean(mascotaElegida);
    if (mascotaElegida) {
      $('mascota-elegida-nombre').textContent = mascota.nombre;
      $('mascota-elegida-dueno').textContent = mascota.dueno
        + (mascota.ejemplo ? ' · usa el teléfono de prueba' : destinoEscrito(mascota.telefono).replace('Se manda a', ' ·'));
    }

    for (const campo of ['dueno', 'telefono', 'mascota']) {
      const valor = borrador[campo] || '';
      if ($('t-' + campo).value !== valor) $('t-' + campo).value = valor;
    }
    $('t-telefono-destino').textContent = destinoEscrito($('t-telefono').value);
    for (const opcion of document.querySelectorAll('input[name="motivo"]')) {
      opcion.checked = opcion.value === borrador.motivo;
    }

    // Un borrador viejo vuelve con fecha de hoy; si hoy ya no hay lugar, con el primer día que tenga.
    const vieja = borrador.fecha && borrador.fecha < hoy();
    const fecha = (!vieja && borrador.fecha) || primerDiaConLugar(vieja ? hoy() : ui.fecha);
    $('t-fecha').min = hoy();
    if ($('t-fecha').value !== fecha) $('t-fecha').value = fecha;
    dibujarHorasFormulario(borrador.hora);
    $('limpiar-turno').hidden = !estado.borrador;
    limpiarErrores();
  }

  function dibujarHorasFormulario(elegida) {
    const fecha = $('t-fecha').value;
    $('t-fecha-larga').textContent = fecha ? mayuscula(Core.fechaLarga(fecha)) : '';
    $('t-hoy').setAttribute('aria-pressed', String(fecha === hoy()));
    $('t-manana').setAttribute('aria-pressed', String(fecha === manana()));
    dibujarHoras($('opciones-hora'), 'hora', fecha, elegida);
  }

  // Si llegó un cambio que ocupa o libera horarios, se ve sin perder lo elegido ni el foco.
  function actualizarHorasFormulario() {
    const fecha = $('t-fecha').value;
    const puestas = [...document.querySelectorAll('input[name="hora"]')].map((campo) => campo.value);
    if (!fecha || iguales(puestas, Core.horariosLibres(estado, fecha, new Date()))) return;
    const conFoco = document.activeElement.name === 'hora' && document.activeElement.value;
    dibujarHorasFormulario(valorElegido('hora'));
    const mismo = conFoco && [...document.querySelectorAll('input[name="hora"]')].find((campo) => campo.value === conFoco);
    if (mismo) mismo.focus({ preventScroll: true });
  }

  function dibujarHoras(lugar, nombre, fecha, elegida) {
    const libres = fecha ? Core.horariosLibres(estado, fecha, new Date()) : [];
    if (!libres.length) {
      lugar.replaceChildren(h('p', { class: 'ayuda' }, fecha ? 'No quedan horarios ese día. Probá con otro.' : 'Elegí un día para ver los horarios.'));
      return;
    }
    lugar.replaceChildren(...libres.map((hora) => opcion(nombre, hora, hora === elegida)));
  }

  function opcion(nombre, valor, marcada, texto = valor) {
    const campo = h('input', { type: 'radio', name: nombre, value: valor });
    campo.checked = marcada;
    return h('label', { class: 'opcion' }, campo, h('span', {}, texto));
  }

  function valorElegido(nombre) {
    const marcado = document.querySelector('input[name="' + nombre + '"]:checked');
    return marcado ? marcado.value : '';
  }

  function leerFormulario() {
    return {
      mascotaId: mascotaElegida,
      dueno: $('t-dueno').value,
      telefono: $('t-telefono').value,
      mascota: $('t-mascota').value,
      motivo: valorElegido('motivo'),
      fecha: $('t-fecha').value,
      hora: valorElegido('hora')
    };
  }

  function guardarBorrador() {
    estado = { ...estado, borrador: leerFormulario() };
    $('limpiar-turno').hidden = false;
    guardar();
  }

  function elegirDiaFormulario(fecha) {
    $('t-fecha').value = fecha;
    dibujarHorasFormulario(valorElegido('hora'));
    mostrarError('fecha', '');
    mostrarError('hora', '');
    guardarBorrador();
  }

  // Abre el formulario ya completado con una mascota conocida.
  function darTurno({ mascotaId, motivo, fecha, hora }) {
    const previo = estado.borrador;
    const mascota = mascotaDe(mascotaId);
    const borrador = {
      mascotaId,
      dueno: mascota.dueno,
      telefono: mascota.telefono,
      mascota: mascota.nombre,
      motivo: motivo || '',
      fecha: fecha || '',
      hora: hora || ''
    };
    const pisaAlgo = previo && !previo.mascotaId && (previo.dueno || previo.telefono || previo.mascota);
    cerrarHoja();
    if (pisaAlgo) {
      cambiar({ ...estado, borrador }, 'Reemplazaste el turno que estabas cargando.', true);
    } else {
      estado = { ...estado, borrador };
      guardar();
    }
    irA('nuevo');
    enfocarVista();
  }

  function mostrarError(campo, texto) {
    const lugar = $('err-' + campo);
    lugar.textContent = texto || '';
    lugar.hidden = !texto;
    const control = $('t-' + campo);
    if (control) {
      if (texto) control.setAttribute('aria-invalid', 'true');
      else control.removeAttribute('aria-invalid');
    }
  }

  // En el orden en que se ven en pantalla.
  const CAMPOS = ['fecha', 'hora', 'dueno', 'telefono', 'mascota', 'motivo'];

  function limpiarErrores() {
    for (const campo of [...CAMPOS, 'general']) mostrarError(campo, '');
  }

  function mostrarErrores(errores) {
    limpiarErrores();
    // Con una mascota ya elegida, sus campos están ocultos: el error va arriba.
    const ocultos = mascotaElegida ? ['dueno', 'telefono', 'mascota'] : [];
    const visibles = CAMPOS.filter((campo) => errores[campo] && !ocultos.includes(campo));
    const resto = Object.keys(errores).filter((campo) => !visibles.includes(campo));

    for (const campo of visibles) mostrarError(campo, errores[campo]);
    if (resto.length) mostrarError('general', resto.map((campo) => errores[campo]).join(' '));

    const primero = visibles[0];
    if (!primero) return;
    const control = $('t-' + primero) || document.querySelector('input[name="' + primero + '"]') || $('t-fecha');
    control.focus();
  }

  // Enter lleva al próximo dato que falta; con todo completo, guarda.
  function alApretarEnter(evento) {
    if (evento.key !== 'Enter' || evento.isComposing || !evento.target.matches('input')) return;
    const datos = leerFormulario();
    const orden = mascotaElegida ? ['fecha', 'hora', 'motivo'] : CAMPOS;
    const actual = orden.indexOf(evento.target.name);
    const siguiente = [...orden.slice(actual + 1), ...orden.slice(0, actual)].find((campo) => !datos[campo].trim());
    if (!siguiente) return;
    evento.preventDefault();
    const control = $('t-' + siguiente) || document.querySelector('input[name="' + siguiente + '"]') || $('t-fecha');
    control.focus();
  }

  function guardarTurno(evento) {
    evento.preventDefault();
    const datos = leerFormulario();
    if (mascotaElegida) {
      const mascota = mascotaDe(mascotaElegida);
      Object.assign(datos, { dueno: mascota.dueno, telefono: mascota.telefono, mascota: mascota.nombre });
    }
    const resultado = Core.crearTurno(estado, datos, new Date());
    if (!resultado.ok) {
      if (resultado.errores.hora) dibujarHorasFormulario(datos.hora);
      mostrarErrores(resultado.errores);
      return;
    }
    ui.fecha = datos.fecha;
    ui.recien = resultado.turnoId;
    const turno = resultado.estado.turnos.find((t) => t.id === resultado.turnoId);
    const solo = puedeSalirSolo(resultado.estado.mascotas.find((m) => m.id === turno.mascotaId));
    cambiar({ ...resultado.estado, borrador: null }, 'Turno guardado.', true, solo);
    irA('agenda');
    const aviso = { tipo: 'turno', id: resultado.turnoId, recien: true };
    if (solo) return seguirConAviso(aviso, 'Turno guardado.');
    ui.centrar = resultado.turnoId;
    pasoAvisar(aviso);
  }

  /* ---------- Hoja (diálogo) ---------- */

  function abrirHoja(paso, ...datos) {
    abridor = ultimoTocado;
    ui.centrar = null;
    ocultarAviso(); // un aviso viejo taparía la hoja
    paso(...datos);
  }

  function cerrarHoja() {
    if ($('hoja').open) $('hoja').close();
    ubicarAviso();
  }

  // Dibuja un paso dentro de la hoja. Todos llevan título y botón de cierre.
  function mostrarPaso({ titulo, detalle, volver, foco }, ...contenido) {
    $('hoja-cuerpo').replaceChildren(
      h('div', { class: 'hoja-cabecera' },
        volver && h('button', { type: 'button', class: 'boton-icono', 'aria-label': 'Volver', onclick: volver }, icono('anterior')),
        h('div', { class: 'hoja-titulos' },
          h('h2', { id: 'hoja-titulo', tabindex: '-1' }, titulo),
          detalle && h('p', { class: 'hoja-detalle' }, detalle)),
        h('button', { type: 'button', class: 'boton-icono', 'aria-label': 'Cerrar', onclick: cerrarHoja }, icono('cerrar'))),
      ...contenido.flat().filter(Boolean));
    if (!$('hoja').open) $('hoja').showModal();
    ubicarAviso();
    $('hoja').style.scrollPaddingBottom = '';
    $('hoja').scrollTop = 0;
    (foco || $('hoja-titulo')).focus();
  }

  function alCerrarHoja() {
    ubicarAviso();
    if ($('hoja').open) return; // ya se abrió otro paso
    if (ui.centrar) {
      const id = ui.centrar;
      ui.centrar = null;
      if (mostrarFila(id)) return;
    }
    if (abridor && enfocarClave(abridor)) return;
    const activo = document.activeElement;
    if (activo && activo !== document.body && activo.getClientRects().length) return;
    enfocarTitulo();
  }

  function boton(texto, clase, accion) {
    return h('button', { type: 'button', class: 'boton ' + clase, onclick: accion }, texto);
  }

  // Campo de texto con etiqueta y error propio, para usar dentro de la hoja.
  function campoHoja({ id, etiqueta: nombre, ayuda, ...atributos }) {
    const control = h('input', { id, class: 'campo-hoja', autocomplete: 'off', 'aria-describedby': (ayuda ? id + '-ayuda ' : '') + id + '-error', ...atributos });
    const error = h('p', { class: 'error', id: id + '-error', hidden: true });
    const destino = atributos.type === 'tel' && h('p', { class: 'ayuda', id: id + '-destino' }, destinoEscrito(control.value));
    if (destino) {
      control.setAttribute('aria-describedby', id + '-destino ' + control.getAttribute('aria-describedby'));
      control.addEventListener('input', () => { destino.textContent = destinoEscrito(control.value); });
    }
    const bloque = h('div', { class: 'campo' },
      h('label', { for: id }, nombre), control,
      ayuda && h('p', { class: 'ayuda', id: id + '-ayuda' }, ayuda), destino, error);
    const fallar = (texto) => {
      error.textContent = texto || '';
      error.hidden = !texto;
      if (texto) {
        control.setAttribute('aria-invalid', 'true');
        control.focus();
      } else control.removeAttribute('aria-invalid');
    };
    return { bloque, control, fallar };
  }

  const primerError = (errores) => Object.values(errores)[0];

  /* ---------- Avisar por WhatsApp ---------- */

  // aviso: { tipo: 'turno' | 'preventivo', id } o { tipo: 'hueco', mascotaId, fecha, hora }
  function datosDelAviso(aviso) {
    if (aviso.tipo === 'turno') {
      const turno = turnoDe(aviso.id);
      return {
        mascota: mascotaDe(turno.mascotaId),
        mensaje: Core.mensajeTurno(estado, turno.id),
        detalle: turno.motivo + ', ' + diaHablado(turno.fecha) + ' a las ' + turno.hora
      };
    }
    if (aviso.tipo === 'preventivo') {
      const preventivo = estado.preventivos.find((p) => p.id === aviso.id);
      return {
        mascota: mascotaDe(preventivo.mascotaId),
        mensaje: Core.mensajePreventivo(estado, preventivo.id),
        detalle: nombreProducto(preventivo) + ', '
          + (preventivo.tipo === 'vacuna' ? textoVencimiento : textoCumple)(Core.diasEntre(hoy(), preventivo.vence)).toLowerCase()
      };
    }
    return {
      mascota: mascotaDe(aviso.mascotaId),
      mensaje: Core.mensajeHueco(estado, aviso.mascotaId, aviso.fecha, aviso.hora),
      detalle: 'Se liberó ' + diaHablado(aviso.fecha) + ' a las ' + aviso.hora
    };
  }

  function pasoAvisar(aviso) {
    const { mascota, mensaje, detalle } = datosDelAviso(aviso);
    const destino = Core.telefonoDestino(estado, mascota.id);
    if (destino.motivo === 'inactiva') return pasoSinAviso(mascota, 'Sus avisos están frenados.');

    // Un turno que ya pasó no se avisa: a lo sumo se corrige el teléfono.
    const turno = aviso.tipo === 'turno' && turnoDe(aviso.id);
    if (turno && yaPaso(turno.fecha, turno.hora)) {
      if (mascota.telefonoMal) pasoDatos(aviso, mascota, { telefono: true, soloCorregir: true });
      else pasoSinAviso(mascota, 'Este turno ya pasó.');
      return;
    }

    const faltaLocal = estado.local === Core.LOCAL_INICIAL;
    if (faltaLocal || !destino.ok) return pasoDatos(aviso, mascota, { local: faltaLocal, telefono: !destino.ok });
    if (!mensaje) return pasoSinAviso(mascota, 'Este turno ya no admite avisos.');

    const errorEnvio = h('p', { class: 'error', role: 'alert', hidden: true });
    const confirmar = () => {
      const problema = confirmarEnvio(aviso, mascota);
      errorEnvio.textContent = problema || '';
      errorEnvio.hidden = !problema;
    };
    const pregunta = h('div', { class: 'lo-enviaste', hidden: true },
      h('p', { class: 'lo-enviaste-texto', id: 'lo-enviaste', tabindex: '-1' }, '¿Lo enviaste?'),
      h('div', { class: 'botones-par' },
        boton('Sí', 'boton-principal', confirmar),
        boton('Todavía no', 'boton-suave', () => { pregunta.hidden = true; enlace.focus(); })),
      errorEnvio);
    const preguntar = () => {
      pregunta.hidden = false;
      pregunta.scrollIntoView({ block: 'nearest' });
      $('lo-enviaste').focus({ preventScroll: true });
    };

    const enlace = h('a', {
      class: 'boton boton-principal boton-ancho', href: Core.enlaceWhatsApp(destino.numero, mensaje), target: '_blank', rel: 'noopener',
      onclick: () => setTimeout(preguntar, 400)
    }, icono('mensaje'), 'Abrir WhatsApp');

    const aMano = h('div', { class: 'campo', hidden: true },
      h('label', { for: 'mensaje-a-mano' }, 'No se pudo copiar solo. Copialo desde acá:'),
      h('textarea', { id: 'mensaje-a-mano', readonly: true, rows: '6', value: mensaje }));
    const copiado = h('p', { class: 'ayuda', role: 'status' });
    const copiar = async () => {
      if (await copiarTexto(mensaje)) {
        copiado.textContent = 'Mensaje copiado. Pegalo en el chat.';
        preguntar();
      } else {
        aMano.hidden = false;
        $('mensaje-a-mano').focus();
        $('mensaje-a-mano').select();
        pregunta.hidden = false;
      }
    };

    const titulos = { turno: 'Recordatorio para ', preventivo: 'Aviso para ', hueco: 'Ofrecerle el horario a ' };
    mostrarPaso({
      titulo: aviso.recien ? 'Turno guardado. ¿Le mandás el recordatorio?' : titulos[aviso.tipo] + mascota.dueno,
      detalle: mascota.nombre + ' · ' + detalle,
      volver: aviso.tipo === 'hueco' ? () => pasoHueco(aviso.fecha, aviso.hora) : null
    },
      h('div', { class: 'destino' },
        h('p', {}, mascota.ejemplo ? 'Va al teléfono de prueba ' : 'Va al ', h('strong', {}, numeroLegible(destino.numero))),
        boton('Cambiar', 'boton-texto', () => pasoDatos(aviso, mascota, { telefono: true }))),
      red && aviso.id && h('div', { 'data-envio': aviso.tipo + ':' + aviso.id, 'data-nota': true, class: 'nota-envio' }, notaEnvio(aviso.tipo, aviso.id)),
      h('div', { class: 'chat' }, h('p', { class: 'chat-globo' }, mensaje)),
      enlace,
      boton([icono('copiar'), 'Copiar mensaje'], 'boton-suave boton-ancho', copiar),
      copiado, aMano, pregunta);
  }

  async function copiarTexto(texto) {
    try {
      await navigator.clipboard.writeText(texto);
      return true;
    } catch (error) {
      return false;
    }
  }

  // Devuelve el error, o '' si quedó anotado.
  function confirmarEnvio(aviso, mascota) {
    if (aviso.tipo === 'hueco') {
      mostrarPaso({ titulo: 'Ahora falta que responda', detalle: mascota.nombre + ' · ' + mascota.dueno, volver: () => pasoHueco(aviso.fecha, aviso.hora) },
        h('p', {}, 'Si acepta, dale el turno. Hasta entonces el horario sigue libre.'),
        boton('Dar turno', 'boton-principal boton-ancho', () => darTurnoEnHueco(aviso.mascotaId, aviso.fecha, aviso.hora)),
        boton('Cerrar', 'boton-suave boton-ancho', cerrarHoja));
      return '';
    }
    const resultado = Core.marcarAvisado(estado, aviso.tipo, aviso.id, new Date());
    if (!resultado.ok) return primerError(resultado.errores);
    ui.centrar = aviso.id;
    cerrarHoja();
    cambiar(resultado.estado, 'Anotado como enviado.');
    return '';
  }

  function pasoSinAviso(mascota, texto) {
    mostrarPaso({ titulo: 'No hay aviso para mandar', detalle: mascota.nombre + ' · ' + mascota.dueno },
      h('p', {}, texto),
      boton('Cerrar', 'boton-suave boton-ancho', cerrarHoja));
  }

  // Pide en un solo paso lo que falte (nombre del local, teléfono) y sigue con el aviso.
  // En las mascotas de ejemplo se cambia el teléfono de prueba, que comparten todas: lo resuelve Core.
  function pasoDatos(aviso, mascota, { local, telefono, soloCorregir }) {
    const dePrueba = mascota.ejemplo;
    const campoLocal = local && campoHoja({
      id: 'local-hoja', etiqueta: 'Nombre de la veterinaria', type: 'text', maxlength: '60', autocapitalize: 'words',
      enterkeyhint: telefono ? 'next' : 'done', ayuda: 'Aparece en el mensaje que recibe el cliente.'
    });
    const campoTelefono = telefono && campoHoja({
      id: 'telefono-hoja',
      etiqueta: dePrueba ? 'Teléfono de prueba' : 'Teléfono de ' + mascota.dueno,
      ayuda: dePrueba
        ? 'Las mascotas de ejemplo no tienen teléfono. Todos sus mensajes van a este número.'
        : 'Con código de área. Por ejemplo, 11 5555-1234.',
      type: 'tel', inputmode: 'tel', maxlength: '30', placeholder: '11 5555-1234',
      value: dePrueba ? estado.telefonoPrueba : mascota.telefono
    });

    const seguir = (evento) => {
      evento.preventDefault();
      let nuevo = estado;
      let errorLocal = '';
      let errorTelefono = '';
      if (campoTelefono) {
        const resultado = Core.corregirTelefono(estado, mascota.id, campoTelefono.control.value);
        if (resultado.ok) nuevo = resultado.estado;
        else errorTelefono = primerError(resultado.errores);
      }
      if (campoLocal) {
        const nombre = campoLocal.control.value.trim();
        if (nombre) nuevo = { ...nuevo, local: nombre };
        else errorLocal = 'Escribí el nombre de la veterinaria.';
      }
      // El último en fallar se queda con el foco: primero el teléfono, después el nombre.
      if (campoTelefono) campoTelefono.fallar(errorTelefono);
      if (campoLocal) campoLocal.fallar(errorLocal);
      if (errorLocal || errorTelefono) return;

      if (aviso.volver) {
        cambiar(nuevo, 'Teléfono corregido.');
        aviso.volver();
        return;
      }
      if (soloCorregir) {
        ui.centrar = aviso.id;
        cerrarHoja();
        cambiar(nuevo, 'Teléfono corregido.');
        return;
      }
      cambiar(nuevo, campoLocal && campoTelefono ? 'Datos guardados.' : campoLocal ? 'Nombre guardado.' : 'Teléfono guardado.', false, Boolean(aviso.seguir));
      if (aviso.seguir) aviso.seguir();
      else pasoAvisar(aviso);
    };

    const titulo = local ? 'Antes del primer envío' : mascota.telefonoMal ? 'Corregí el teléfono' : '¿A qué teléfono lo mandamos?';
    mostrarPaso({
      titulo: aviso.recien && local ? (aviso.tipo === 'turno' ? 'Turno guardado' : 'Venta registrada') + '. Antes del primer envío' : titulo,
      detalle: mascota.nombre + ' · ' + mascota.dueno,
      volver: aviso.volver,
      foco: (campoLocal || campoTelefono).control
    },
      h('form', { novalidate: true, onsubmit: seguir }, campoLocal && campoLocal.bloque, campoTelefono && campoTelefono.bloque,
        h('button', { type: 'submit', class: 'boton boton-principal boton-ancho' }, soloCorregir ? 'Guardar' : 'Guardar y seguir')));
  }

  /* ---------- Registrar respuesta ---------- */

  function pasoRespuesta(turnoId) {
    const turno = turnoDe(turnoId);
    const mascota = mascotaDe(turno.mascotaId);
    const volver = () => pasoRespuesta(turnoId);
    const paso = yaPaso(turno.fecha, turno.hora);

    // El número es el que la persona contesta en el mensaje.
    const grande = (numero, nombreIcono, texto, accion) =>
      h('button', { type: 'button', class: 'respuesta', onclick: accion },
        icono(nombreIcono), texto, h('span', { class: 'respuesta-numero' }, 'Respondió ' + numero));
    const chica = (nombreIcono, texto, accion) =>
      h('li', {}, h('button', { type: 'button', class: 'respuesta-chica', onclick: accion }, icono(nombreIcono), texto));

    mostrarPaso({ titulo: '¿Qué respondió ' + mascota.dueno + '?', detalle: mascota.nombre + ' · ' + turno.motivo + ', ' + diaHablado(turno.fecha) + ' a las ' + turno.hora },
      h('div', { class: 'respuestas' },
        grande(1, 'tilde', 'Confirma', () => responder(turnoId, 'confirma', {}, 'Turno de ' + mascota.nombre + ' confirmado.')),
        grande(2, 'cambio', 'Reprograma', () => pasoReprogramar(turnoId, volver)),
        grande(3, 'cerrar', 'Cancela', () => responder(turnoId, 'cancela', {}, 'Turno cancelado.', paso ? null : () => pasoHueco(turno.fecha, turno.hora)))),
      h('ul', { class: 'respuestas-otras' },
        chica('pregunta', 'Hizo una pregunta', () => pasoNota(turnoId, 'pregunta', volver)),
        chica('reloj', 'Llega tarde', () => pasoNota(turnoId, 'llega_tarde', volver)),
        turno.estado === 'avisado' && chica('sin-respuesta', 'No contesta', () => responder(turnoId, 'no_contesta', {}, 'Anotado. Podés volver a avisar.')),
        chica('telefono', 'Número equivocado', () => responder(turnoId, 'numero_equivocado', {}, 'Anotado: número equivocado.', () => pasoAvisar({ tipo: 'turno', id: turnoId }))),
        chica('persona', 'La mascota falleció', () => pasoFallecio(mascota, volver,
          () => responder(turnoId, 'fallecio', {}, 'Registrado. No se mandan más avisos.')))));
  }

  // Aplica la respuesta. Con "despues" la hoja sigue abierta en otro paso.
  function responder(turnoId, respuesta, datos, texto, despues) {
    const resultado = Core.registrarRespuesta(estado, turnoId, respuesta, datos, new Date());
    if (!resultado.ok) return primerError(resultado.errores);
    ui.centrar = turnoId;
    if (!despues) cerrarHoja();
    // "Falleció" puede vaciar el formulario: deshacer también lo recupera.
    cambiar(resultado.estado, texto, respuesta === 'fallecio');
    if (despues) despues();
    return '';
  }

  function pasoReprogramar(turnoId, volver) {
    const turno = turnoDe(turnoId);
    const mascota = mascotaDe(turno.mascotaId);
    const horas = h('div', { class: 'opciones opciones-hora' });
    const error = h('p', { class: 'error', role: 'alert', hidden: true });
    const fecha = h('input', { id: 'r-fecha', type: 'date', min: hoy(), value: turno.fecha >= hoy() ? turno.fecha : hoy() });
    const larga = h('p', { class: 'ayuda' });
    const fallar = (texto) => { error.textContent = texto; error.hidden = !texto; };

    const mostrarHoras = () => {
      larga.textContent = fecha.value ? mayuscula(Core.fechaLarga(fecha.value)) : '';
      dibujarHoras(horas, 'r-hora', fecha.value, '');
      fallar('');
    };
    const elegir = (dia) => () => { fecha.value = dia; mostrarHoras(); };
    fecha.addEventListener('change', mostrarHoras);

    const reprogramar = (evento) => {
      evento.preventDefault();
      const hora = valorElegido('r-hora');
      if (!fecha.value || !hora) return fallar('Elegí un día y un horario.');
      const nueva = fecha.value;
      fallar(responder(turnoId, 'reprograma', { fecha: nueva, hora }, 'Turno reprogramado.', () => {
        mostrarPaso({ titulo: 'Listo, cambió el turno', detalle: mascota.nombre + ' · ' + diaHablado(nueva) + ' a las ' + hora },
          !(envioDe('turno', turnoDe(turnoId)) || {}).solo && boton('Enviar recordatorio', 'boton-principal boton-ancho', () => pasoAvisar({ tipo: 'turno', id: turnoId })),
          red && h('div', { class: 'turno-estado', 'data-envio': 'turno:' + turnoId }, etiquetasTurno(turnoDe(turnoId))),
          boton('Ver ese día', 'boton-suave boton-ancho', () => { cerrarHoja(); ui.centrar = turnoId; verDia(nueva); }));
      }));
    };

    mostrarPaso({ titulo: '¿Para cuándo lo pasamos?', detalle: mascota.nombre + ' · Turno actual: ' + diaHablado(turno.fecha) + ' a las ' + turno.hora, volver },
      h('form', { novalidate: true, onsubmit: reprogramar },
        h('div', { class: 'campo' },
          h('label', { for: 'r-fecha' }, 'Día'),
          h('div', { class: 'fecha-linea' }, fecha,
            boton('Mañana', 'boton-suave', elegir(manana())),
            boton('Pasado', 'boton-suave', elegir(Core.sumarDias(hoy(), 2)))),
          larga),
        h('fieldset', { class: 'campo' }, h('legend', {}, 'Horarios libres'), horas, error),
        h('button', { type: 'submit', class: 'boton boton-principal boton-ancho' }, 'Reprogramar')));
    mostrarHoras();
  }

  function pasoNota(turnoId, tipo, volver) {
    const mascota = mascotaDe(turnoDe(turnoId).mascotaId);
    const esPregunta = tipo === 'pregunta';
    const { bloque, control, fallar } = campoHoja({
      id: 'nota-hoja', type: 'text', maxlength: '140',
      etiqueta: esPregunta ? '¿Qué preguntó?' : '¿Cuánto se demora?',
      placeholder: esPregunta ? 'Si tiene que ir en ayunas' : '15 minutos'
    });
    // Sin texto, Core pone el suyo.
    const anotar = (texto) => fallar(responder(turnoId, tipo, { texto }, esPregunta ? 'Pregunta anotada.' : 'Demora anotada.'));
    const anotarEscrito = (texto) => anotar(texto && (esPregunta ? 'Pregunta: ' : 'Llega tarde: ') + texto);

    mostrarPaso({ titulo: esPregunta ? 'Anotá la pregunta' : 'Llega tarde', detalle: mascota.nombre + ' · ' + mascota.dueno, volver, foco: control },
      h('form', { novalidate: true, onsubmit: (evento) => { evento.preventDefault(); anotarEscrito(control.value.trim()); } },
        !esPregunta && h('div', { class: 'opciones' },
          ['10 minutos', '20 minutos', '30 minutos'].map((demora) => boton(demora, 'boton-suave', () => anotar('Llega ' + demora + ' tarde.')))),
        bloque,
        h('button', { type: 'submit', class: 'boton boton-principal boton-ancho' }, 'Guardar nota')));
  }

  function pasoFallecio(mascota, volver, registrar) {
    mostrarPaso({ titulo: '¿Registrar que ' + mascota.nombre + ' falleció?', detalle: mascota.dueno, volver },
      h('p', {}, 'Se cancelan sus próximos turnos y no se mandan más avisos.'),
      boton('Registrar', 'boton-sobrio boton-ancho', registrar),
      boton('Volver', 'boton-suave boton-ancho', volver));
  }

  /* ---------- Horario liberado ---------- */

  function pasoHueco(fecha, hora) {
    const candidatos = Core.candidatosHueco(estado, fecha, hora, new Date());
    mostrarPaso({ titulo: 'Se liberó un horario', detalle: mayuscula(diaHablado(fecha)) + ' a las ' + hora },
      candidatos.length
        ? [h('p', {}, 'Se lo podés ofrecer a:'),
          h('ul', { class: 'candidatos' }, candidatos.map((candidato) => filaCandidato(candidato, fecha, hora)))]
        : h('p', {}, 'Por ahora no hay a quién ofrecérselo. El horario ya está libre en la agenda.'),
      boton('Listo', 'boton-suave boton-ancho', cerrarHoja));
  }

  function filaCandidato(candidato, fecha, hora) {
    const mascota = mascotaDe(candidato.mascotaId);
    return h('li', { class: 'candidato' },
      h('div', {},
        nombreMascota(mascota, 'candidato-' + mascota.id, () => pasoHueco(fecha, hora)),
        h('p', { class: 'turno-detalle' }, mascota.dueno + ' · ' + candidato.razon)),
      h('div', { class: 'botones-par' },
        botonFila('Ofrecer', 'boton-principal', 'ofrecer-a-' + mascota.id, mascota,
          () => pasoAvisar({ tipo: 'hueco', mascotaId: mascota.id, fecha, hora })),
        botonFila('Dar turno', 'boton-suave', 'dar-a-' + mascota.id, mascota,
          () => darTurnoEnHueco(mascota.id, fecha, hora))));
  }

  function darTurnoEnHueco(mascotaId, fecha, hora) {
    const preventivo = Core.preventivos(estado, TODOS_LOS_TIPOS, new Date()).find((p) => p.mascotaId === mascotaId);
    darTurno({ mascotaId, motivo: motivoPara(preventivo), fecha, hora });
  }

  /* ---------- Perfil de la mascota ---------- */

  function pasoPerfil(mascotaId, volver) {
    const { mascota, turnos, vacunas, ventas } = Core.perfil(estado, mascotaId, new Date());
    const vigentes = Core.antiparasitarios(estado, new Date()).filter((p) => p.mascotaId === mascotaId);
    const aqui = () => pasoPerfil(mascotaId, volver);
    const especie = { perro: 'Perro', gato: 'Gato' }[mascota.especie];

    mostrarPaso({ titulo: mascota.nombre, detalle: (especie ? especie + ' · ' : '') + mascota.dueno, volver },
      h('div', { class: 'perfil-telefono' }, icono('telefono'), h('span', {}, telefonoDelPerfil(mascota))),
      mascota.activa && mascota.telefonoMal && etiqueta('alerta', 'Teléfono para corregir', 'urgente'),
      mascota.activa
        ? h('div', { class: 'botones-par' },
          boton('Registrar venta', 'boton-principal', () => pasoVenta(conUltimaVenta({ mascotaId, desdePerfil: true }), aqui)),
          boton('Dar turno', 'boton-suave', () => darTurno({ mascotaId })))
        : etiqueta('silencio', 'No recibe avisos', 'cancelado'),
      proximoRecordatorio(vigentes),
      grupoPerfil('Antiparasitarios', ventas, 'Sin ventas registradas.', (venta) => {
        const vigente = vigentes.find((p) => p.id === venta.id);
        return [
          h('p', { class: 'dato-titulo' }, nombreProducto(venta)),
          h('p', { class: 'turno-detalle' }, textoPlazo(venta)),
          h('div', { class: 'turno-estado', 'data-envio': vigente && 'preventivo:' + venta.id }, vigente ? etiquetasAntiparasitario(vigente) : etiqueta('historial', 'Historial', 'cancelado'))
        ];
      }),
      grupoPerfil('Vacunas', vacunas, 'Sin vacunas registradas.', (vacuna) => {
        const dias = Core.diasEntre(hoy(), vacuna.vence);
        return [
          h('p', { class: 'dato-titulo' }, nombreProducto(vacuna)),
          h('p', { class: 'turno-detalle' + (dias < 0 ? ' urgente' : '') }, textoVencimiento(dias))
        ];
      }),
      grupoPerfil('Turnos', turnos, 'Sin turnos.', (turno) => [
        h('p', { class: 'dato-titulo' }, mayuscula(diaHablado(turno.fecha)) + ' a las ' + turno.hora),
        h('p', { class: 'turno-detalle' }, turno.motivo),
        // En un turno que ya pasó, "Sin avisar" o "Avisado" no dicen nada útil.
        (!yaPaso(turno.fecha, turno.hora) || turno.estado === 'cancelado') && h('div', { class: 'turno-estado', 'data-envio': 'turno:' + turno.id }, etiquetasTurno(turno))
      ]),
      mascota.activa && h('div', { class: 'perfil-otras' },
        mascota.telefonoMal
          ? boton('Corregir teléfono', 'boton-texto', () => pasoDatos({ volver: aqui }, mascota, { telefono: true, soloCorregir: true }))
          : (mascota.ejemplo ? estado.telefonoPrueba : mascota.telefono)
            && boton('Número equivocado', 'boton-texto', () => marcarTelefonoMal(mascota, aqui)),
        boton('La mascota falleció', 'boton-texto', () => pasoFallecio(mascota, aqui, () => registrarFallecimiento(mascota)))));
  }

  function marcarTelefonoMal(mascota, volver) {
    const resultado = Core.marcarTelefonoMal(estado, mascota.id);
    if (!resultado.ok) return mostrarAviso(primerError(resultado.errores), false);
    cambiar(resultado.estado, 'Anotado: número equivocado.');
    volver();
  }

  function registrarFallecimiento(mascota) {
    const resultado = Core.registrarFallecimiento(estado, mascota.id, new Date());
    cerrarHoja();
    if (!resultado.ok) return mostrarAviso(primerError(resultado.errores), false);
    // Puede vaciar el formulario: deshacer también lo recupera.
    cambiar(resultado.estado, 'Registrado. No se mandan más avisos.', true);
  }

  function telefonoDelPerfil(mascota) {
    if (!mascota.ejemplo) return mascota.telefono || 'Sin teléfono';
    return 'Mascota de ejemplo: usa el teléfono de prueba' + (estado.telefonoPrueba ? ', ' + estado.telefonoPrueba : '');
  }

  function proximoRecordatorio(vigentes) {
    const proximo = vigentes.filter((p) => p.situacion !== 'avisado').sort((a, b) => (a.aviso < b.aviso ? -1 : 1))[0];
    if (!proximo) return null;
    const yaCorresponde = proximo.situacion === 'avisar';
    const envio = envioDe('preventivo', proximo) || {};
    if (yaCorresponde && !envio.aMano && (envio.solo || envio.salio)) return null; // su estado ya se ve en la venta
    return h('div', { class: 'recordatorio' },
      h('div', {},
        h('p', { class: 'recordatorio-titulo' }, yaCorresponde ? 'Para avisar' : 'Próximo recordatorio: ' + diaYMes(proximo.aviso)),
        h('p', { class: 'turno-detalle' }, nombreProducto(proximo) + '. ' + textoCumple(proximo.dias) + '.')),
      yaCorresponde && boton('Avisar', 'boton-suave', () => pasoAvisar({ tipo: 'preventivo', id: proximo.id })));
  }

  function grupoPerfil(titulo, lista, sinDatos, contenido) {
    return h('section', { class: 'perfil-grupo' },
      h('h3', {}, titulo),
      lista.length
        ? h('ul', {}, lista.map((dato) => h('li', {}, contenido(dato))))
        : h('p', { class: 'turno-detalle' }, sinDatos));
  }

  /* ---------- Registrar venta ---------- */

  // Lo más común es repetir una venta anterior: queda elegida, a la vista y se puede cambiar.
  function repetirVenta(venta, previa) {
    return { ...venta, tipo: previa.tipo, meses: previa.meses, producto: previa.producto, repetida: true };
  }

  function conUltimaVenta(venta) {
    if (venta.tipo || venta.meses || venta.producto) return venta;
    const ultima = Core.perfil(estado, venta.mascotaId, new Date()).ventas.find((v) => v.vigente);
    return ultima ? repetirVenta(venta, ultima) : venta;
  }

  // Lo repetido era de esa mascota: con otra no corre.
  function sinRepetir(venta) {
    return venta.repetida ? { ...venta, tipo: '', meses: null, producto: '', repetida: false } : venta;
  }

  // venta: lo cargado hasta ahora. Cada paso (buscar, elegir, cargar una nueva) lo conserva.
  function pasoVenta(venta, volver) {
    const elegida = venta.mascotaId ? mascotaDe(venta.mascotaId) : null;
    const seguirCon = (cambios) => pasoVenta({ ...leer(), ...cambios }, volver);

    const quien = elegida ? quienElegida(elegida, () => pasoVenta({ ...sinRepetir(leer()), mascotaId: null, buscar: '' }, volver))
      : venta.nueva ? quienNueva(venta, () => seguirCon({ nueva: false }))
        : quienBuscar(venta, (mascotaId) => pasoVenta(conUltimaVenta({ ...leer(), mascotaId }), volver),
          (nombre) => seguirCon({ nueva: true, mascota: nombre }));

    const tipo = campoOpciones('v-tipo', 'Tipo', Object.entries(ANTIPARASITARIOS), venta.tipo);
    const meses = campoOpciones('v-meses', 'Duración', Core.DURACIONES.map((n) => [String(n), plural(n, 'mes', 'meses')]), String(venta.meses || ''));
    const producto = campoHoja({ id: 'v-producto', etiqueta: 'Producto (opcional)', type: 'text', maxlength: '60', enterkeyhint: 'done', value: venta.producto || '' });
    const fecha = campoHoja({ id: 'v-fecha', etiqueta: 'Fecha de venta', type: 'date', min: Core.sumarMeses(hoy(), -3), max: hoy(), value: venta.fecha || hoy() });
    const resumen = h('div', { class: 'resumen-venta', role: 'status' });
    const pie = h('div', { class: 'hoja-pie' }, resumen,
      h('button', { type: 'submit', class: 'boton boton-principal boton-ancho' }, 'Guardar venta'));

    // Al pasar de pipeta a comprimido, el producto repetido ya no corresponde.
    let productoRepetido = venta.repetida ? venta.producto : null;
    tipo.bloque.addEventListener('change', () => {
      if (!productoRepetido || producto.control.value !== productoRepetido) return;
      const previa = Core.ventaVigente(estado, venta.mascotaId, tipo.valor());
      productoRepetido = previa ? previa.producto : null;
      producto.control.value = productoRepetido || '';
    });

    function leer() {
      return {
        ...venta, ...quien.leer(),
        tipo: tipo.valor(), meses: Number(meses.valor()) || null,
        producto: producto.control.value.trim(), fecha: fecha.control.value
      };
    }

    const guardarVenta = (evento) => {
      evento.preventDefault();
      const resultado = Core.registrarVenta(estado, leer(), new Date());
      if (!resultado.ok) {
        const errores = resultado.errores;
        // De abajo hacia arriba: el foco queda en el primer error que se ve.
        fecha.fallar(errores.fecha);
        meses.fallar(errores.meses);
        tipo.fallar(errores.tipo);
        quien.fallar(errores);
        const error = formulario.querySelector('.error:not([hidden])');
        (error.closest('.campo') || error).scrollIntoView({ block: 'center' });
        return;
      }
      ui.recien = resultado.preventivoId;
      const aviso = { tipo: 'preventivo', id: resultado.preventivoId, recien: true };
      const solo = resultado.vigente && puedeSalirSolo(resultado.estado.mascotas.find((m) => m.id === resultado.mascotaId)) && Core.programados(resultado.estado, new Date()).some((x) => x.id === aviso.id && x.tipo === aviso.tipo && x.listo);
      if (!venta.desdePerfil) cerrarHoja();
      cambiar(resultado.estado, resultado.vigente ? 'Venta registrada.' : 'Guardada en el historial.', false, solo);
      // Si fue al historial no tiene fila propia: se muestra la vigente.
      if (solo) {
        if (ui.vista !== 'pipetas') irA('pipetas');
        return seguirConAviso(aviso, 'Venta registrada.');
      }
      ui.centrar = Core.ventaVigente(estado, resultado.mascotaId, tipo.valor()).id;
      if (venta.desdePerfil) volver();
    };

    const formulario = h('form', { novalidate: true, onsubmit: guardarVenta },
      quien.bloque, tipo.bloque, meses.bloque, producto.bloque, fecha.bloque, pie);
    const actualizar = () => {
      const textos = resumenVenta(leer());
      if (textos.join() === resumen.dataset.textos) return; // no repetirlo al lector de pantalla
      resumen.dataset.textos = textos.join();
      resumen.replaceChildren(...textos.map((texto) => h('p', {}, texto)));
    };
    formulario.addEventListener('input', actualizar);
    formulario.addEventListener('change', actualizar);

    // En el celular no se abre el teclado de entrada: taparía las sugerencias.
    const conTeclado = window.matchMedia('(pointer: fine)').matches;
    mostrarPaso({ titulo: 'Registrar venta', volver, foco: elegida ? tipo.control() : (venta.nueva || conTeclado) ? quien.control : null }, formulario);
    actualizar();
    cuidarPie(pie);
  }

  // El pie fijo cambia de alto con el resumen: el campo en uso nunca queda debajo.
  function cuidarPie(pie) {
    new ResizeObserver(() => {
      if (!pie.isConnected) return;
      const fijo = getComputedStyle(pie).position === 'sticky';
      $('hoja').style.scrollPaddingBottom = fijo ? pie.offsetHeight + 12 + 'px' : '';
      const campo = document.activeElement.closest('.hoja .campo');
      if (campo) campo.scrollIntoView({ block: 'nearest' });
    }).observe(pie);
  }

  // Lo que va a pasar al guardar. Core lo calcula sobre una copia: el estado no se toca.
  function resumenVenta(venta) {
    const actual = venta.mascotaId && venta.tipo && Core.ventaVigente(estado, venta.mascotaId, venta.tipo);
    const masNueva = ['Ya hay una venta más nueva. Esta queda en el historial.'];
    if (actual && venta.fecha && venta.fecha < actual.venta) return masNueva;
    if (!venta.meses || !venta.fecha) return ['Elegí tipo y duración para ver cuándo avisar.'];
    const resultado = Core.registrarVenta(estado, venta, new Date());
    if (!resultado.ok && resultado.errores.fecha) return [resultado.errores.fecha];
    if (resultado.ok && !resultado.vigente) return masNueva; // cargada como nueva, pero ya existía

    const vence = Core.sumarMeses(venta.fecha, venta.meses);
    const aviso = Core.sumarDias(vence, -Core.DIAS_ANTES);
    const textos = ['Se cumple el ' + diaYMes(vence) + '. ' + (aviso <= hoy() ? (saleAlGuardar(resultado) ? 'Ya toca avisar: el recordatorio se manda solo, en el horario de envío.' : 'Queda para avisar ahora.') : 'Recordatorio: ' + diaYMes(aviso) + '.')];
    const reemplazada = resultado.ok && estado.preventivos.find((p) => p.vigente && p.tipo !== 'vacuna'
      && resultado.estado.preventivos.some((q) => q.id === p.id && !q.vigente));
    if (reemplazada) {
      textos.push('Reemplaza a la venta ' + (reemplazada.venta ? 'del ' + diaYMes(reemplazada.venta) : 'anterior')
        + ' (' + nombreProducto(reemplazada) + '), que queda en el historial.');
    }
    return textos;
  }

  function saleAlGuardar(resultado) {
    if (!automatico() || simula()) return false;
    if (!resultado.ok) return false;
    const venta = resultado.estado.preventivos.find((p) => p.id === resultado.preventivoId);
    const mascota = resultado.estado.mascotas.find((m) => m.id === venta.mascotaId);
    return !mascota.ejemplo && !mascota.telefonoMal && Core.diasEntre(venta.vence, hoy()) <= 7;
  }

  // Las tres formas de decir de quién es la venta. Todas devuelven { bloque, control, leer, fallar }.

  function quienElegida(mascota, alCambiar) {
    const error = h('p', { class: 'error', role: 'alert', hidden: true });
    return {
      bloque: h('div', {},
        h('div', { class: 'mascota-elegida' },
          h('div', {},
            h('p', { class: 'mascota-elegida-nombre' }, mascota.nombre),
            h('p', { class: 'mascota-elegida-dueno' }, mascota.dueno)),
          boton('Cambiar', 'boton-texto', alCambiar)),
        error),
      leer: () => ({ mascota: mascota.nombre, dueno: mascota.dueno, telefono: mascota.telefono }),
      fallar: (errores) => {
        const texto = errores.mascota || errores.dueno || errores.telefono;
        error.textContent = texto || '';
        error.hidden = !texto;
      }
    };
  }

  function quienNueva(venta, alBuscar) {
    const mascota = campoHoja({ id: 'v-mascota', etiqueta: 'Mascota', type: 'text', maxlength: '40', autocapitalize: 'words', enterkeyhint: 'next', value: venta.mascota || '' });
    const dueno = campoHoja({ id: 'v-dueno', etiqueta: 'Dueño o dueña', type: 'text', maxlength: '60', autocapitalize: 'words', enterkeyhint: 'next', value: venta.dueno || '' });
    const telefono = campoHoja({ id: 'v-telefono', etiqueta: 'Teléfono', type: 'tel', inputmode: 'tel', maxlength: '30', placeholder: '11 5555-1234', enterkeyhint: 'next', value: venta.telefono || '' });
    const campos = [mascota, dueno, telefono];
    // Enter pasa al siguiente dato que falta.
    const alTeclear = (evento) => {
      if (evento.key !== 'Enter' || evento.isComposing) return;
      const vacio = campos.find((campo) => campo.control !== evento.target && !campo.control.value.trim());
      if (!vacio) return;
      evento.preventDefault();
      vacio.control.focus();
    };
    return {
      bloque: h('div', { class: 'mascota-nueva', onkeydown: alTeclear },
        campos.map((campo) => campo.bloque),
        boton('Buscar una ya cargada', 'boton-texto', alBuscar)),
      control: mascota.control.value ? dueno.control : mascota.control,
      leer: () => ({ mascota: mascota.control.value, dueno: dueno.control.value, telefono: telefono.control.value }),
      fallar: (errores) => {
        telefono.fallar(errores.telefono);
        dueno.fallar(errores.dueno);
        mascota.fallar(errores.mascota);
      }
    };
  }

  function quienBuscar(venta, alElegir, alCargarNueva) {
    const buscador = campoHoja({ id: 'v-buscar', etiqueta: 'Mascota', type: 'text', maxlength: '60', enterkeyhint: 'search', placeholder: 'Nombre o dueño', value: venta.buscar || '' });
    const lista = h('ul', { class: 'resultados' });
    const sinResultados = h('p', { class: 'ayuda', role: 'status' });
    let encontradas = [];

    const buscar = () => {
      encontradas = buscarMascotas(buscador.control.value);
      lista.replaceChildren(...encontradas.map((mascota) => h('li', {},
        h('button', { type: 'button', class: 'resultado', onclick: () => alElegir(mascota.id) },
          h('strong', {}, mascota.nombre), h('span', {}, mascota.dueno)))));
      sinResultados.textContent = encontradas.length ? '' : 'No encontramos esa mascota. Cargala como nueva.';
      buscador.fallar('');
    };
    buscador.control.addEventListener('input', buscar);
    buscador.control.addEventListener('keydown', (evento) => {
      if (evento.key !== 'Enter' || evento.isComposing) return;
      evento.preventDefault();
      if (buscador.control.value.trim() && encontradas.length) alElegir(encontradas[0].id);
    });
    buscar();

    return {
      bloque: h('div', { class: 'mascota-buscar' }, buscador.bloque, lista, sinResultados,
        boton([icono('nuevo'), 'Cargar mascota nueva'], 'boton-suave', () => alCargarNueva(encontradas.length ? '' : buscador.control.value.trim()))),
      control: buscador.control,
      // Sin mascota elegida, no se manda ningún nombre: Core lo pide.
      leer: () => ({ mascotaId: null, mascota: '', dueno: '', telefono: '', buscar: buscador.control.value }),
      fallar: (errores) => buscador.fallar(errores.mascota || errores.dueno || errores.telefono ? 'Elegí una mascota de la lista o cargá una nueva.' : '')
    };
  }

  // Hasta 4. Sin nada escrito, primero las que hoy tienen turno: son las que están en el mostrador.
  function buscarMascotas(texto) {
    const palabras = sinAcentos(texto).split(/\s+/).filter(Boolean);
    const deHoy = Core.turnosDelDia(estado, hoy()).filter((t) => t.estado !== 'cancelado').map((t) => t.mascotaId);
    const puesto = (mascota) => (deHoy.includes(mascota.id) ? 0 : 1);
    return estado.mascotas
      .filter((mascota) => mascota.activa)
      .filter((mascota) => palabras.every((palabra) => sinAcentos(mascota.nombre + ' ' + mascota.dueno).includes(palabra)))
      .sort((a, b) => puesto(a) - puesto(b) || a.nombre.localeCompare(b.nombre, 'es'))
      .slice(0, 4);
  }

  // Grupo de botones de opción con su error. opciones: [[valor, texto]]
  function campoOpciones(nombre, titulo, opciones, elegido) {
    const error = h('p', { class: 'error', id: nombre + '-error', hidden: true });
    const botones = opciones.map(([valor, texto]) => opcion(nombre, valor, valor === elegido, texto));
    const bloque = h('fieldset', { class: 'campo', 'aria-describedby': nombre + '-error' },
      h('legend', {}, titulo), h('div', { class: 'opciones opciones-iguales' }, botones), error);
    const control = () => bloque.querySelector('input:checked') || bloque.querySelector('input');
    const fallar = (texto) => {
      error.textContent = texto || '';
      error.hidden = !texto;
      if (texto) control().focus();
    };
    bloque.addEventListener('change', () => fallar(''));
    return { bloque, control, fallar, valor: () => (bloque.querySelector('input:checked') || { value: '' }).value };
  }

  /* ---------- Ajustes ---------- */

  function pasoAjustes() {
    const local = campoHoja({ id: 'a-local', etiqueta: 'Nombre de la veterinaria', type: 'text', maxlength: '60', value: estado.local, ayuda: 'Aparece arriba y en los mensajes.' });
    const telefono = campoHoja({
      id: 'a-telefono', etiqueta: 'Teléfono de prueba', type: 'tel', inputmode: 'tel', maxlength: '30', placeholder: '11 5555-1234',
      value: estado.telefonoPrueba, ayuda: 'Recibe los mensajes de las mascotas de ejemplo.'
    });

    const guardarAjustes = (evento) => {
      evento.preventDefault();
      const nombre = local.control.value.trim();
      const numero = telefono.control.value.trim();
      local.fallar('');
      telefono.fallar('');
      if (!nombre) return local.fallar('Escribí el nombre de la veterinaria.');
      let nuevo = { ...estado, local: nombre, telefonoPrueba: numero };
      // Marcado como equivocado: Core exige otro número, ni vacío ni el mismo, y saca la marca.
      const marcada = estado.mascotas.find((m) => m.ejemplo && m.activa && m.telefonoMal);
      if (marcada) {
        const resultado = Core.corregirTelefono(estado, marcada.id, numero);
        if (!resultado.ok) return telefono.fallar(primerError(resultado.errores));
        nuevo = { ...resultado.estado, local: nombre };
      } else if (numero) {
        const normalizado = Core.normalizarTelefono(numero);
        if (!normalizado.ok) return telefono.fallar(normalizado.error);
      }
      cerrarHoja();
      cambiar(nuevo, 'Ajustes guardados.');
    };

    mostrarPaso({ titulo: 'Ajustes de la demo' },
      red && red.envio.modo === 'meta' && red.envio.respuestas === false
        && h('p', { class: 'nota-dia' }, 'Acá no se ve si un mensaje se entregó, se leyó o falló después de salir, ni lo que contesta el cliente. Anotalo con Registrar respuesta.'),
      !guardaBien && h('p', { class: 'nota-dia' }, 'Este navegador no guarda los datos: se pierden al cerrar la página.'),
      h('form', { novalidate: true, onsubmit: guardarAjustes }, local.bloque, telefono.bloque,
        h('button', { type: 'submit', class: 'boton boton-principal boton-ancho' }, 'Guardar')),
      h('div', { class: 'reiniciar' },
        h('p', {}, 'Volvé a los datos de ejemplo antes de la próxima visita.'),
        boton('Reiniciar demo', 'boton-suave boton-ancho', () => pasoReiniciar(pasoAjustes))));
  }

  function pasoReiniciar(volver) {
    mostrarPaso({ titulo: '¿Reiniciar la demo?', volver },
      h('p', {}, 'Se borran los turnos y las ventas cargados, los teléfonos, el nombre de la veterinaria y el formulario sin guardar. No se puede deshacer.'),
      boton('Borrar y reiniciar', 'boton-urgente boton-ancho', reiniciar),
      boton('Cancelar', 'boton-suave boton-ancho', volver || cerrarHoja));
  }

  function reiniciar() {
    try {
      localStorage.removeItem(CLAVE);
      localStorage.removeItem(CLAVE_DIA);
      localStorage.removeItem(CLAVE_OTRA_VISITA);
    } catch (error) {
      guardaBien = false;
    }
    if (red) red.deCero = true;
    anterior = null; // tampoco quedan datos viejos en memoria
    estado = Ejemplos.crear(new Date());
    diaCreada = hoy();
    otraVisita = false;
    ui.fecha = hoy();
    ui.recien = null;
    guardar();
    cerrarHoja();
    irA('agenda');
    enfocarTitulo();
    mostrarAviso('Demo reiniciada.', false);
  }

  /* ---------- Arranque ---------- */

  function conectar() {
    $('opciones-motivo').replaceChildren(...Core.MOTIVOS.map((motivo) => opcion('motivo', motivo, false)));

    document.addEventListener('click', (evento) => {
      const boton = evento.target.closest('[data-foco]');
      ultimoTocado = boton ? boton.dataset.foco : null;
    }, true);
    $('saltar').addEventListener('click', (evento) => { evento.preventDefault(); $('contenido').focus(); });
    $('abrir-ajustes').addEventListener('click', () => abrirHoja(pasoAjustes));
    $('registrar-venta').addEventListener('click', () => abrirHoja(pasoVenta, {}));
    $('dia-anterior').addEventListener('click', () => verDia(Core.sumarDias(ui.fecha, -1)));
    $('dia-siguiente').addEventListener('click', () => verDia(Core.sumarDias(ui.fecha, 1)));
    $('dia-hoy').addEventListener('click', () => verDia(hoy()));
    $('dia-manana').addEventListener('click', () => verDia(manana()));

    $('form-turno').addEventListener('submit', guardarTurno);
    $('form-turno').addEventListener('input', (evento) => {
      if (evento.target.id === 't-fecha') return; // lo atiende "change"
      mostrarError(evento.target.name, '');
      if (evento.target.id === 't-telefono') $('t-telefono-destino').textContent = destinoEscrito(evento.target.value);
      guardarBorrador();
    });
    $('form-turno').addEventListener('keydown', alApretarEnter);
    $('t-fecha').addEventListener('change', () => elegirDiaFormulario($('t-fecha').value));
    $('t-hoy').addEventListener('click', () => elegirDiaFormulario(hoy()));
    $('t-manana').addEventListener('click', () => elegirDiaFormulario(manana()));
    $('cambiar-mascota').addEventListener('click', () => {
      estado = { ...estado, borrador: { ...leerFormulario(), mascotaId: null, dueno: '', telefono: '', mascota: '' } };
      guardar();
      dibujar();
      $('t-dueno').focus();
    });
    $('limpiar-turno').addEventListener('click', () => {
      cambiar({ ...estado, borrador: null }, 'Formulario limpio.', true);
      $('titulo-nuevo').focus();
    });

    $('aviso-deshacer').addEventListener('click', deshacer);
    $('aviso-cerrar').addEventListener('click', ocultarAviso);
    $('hoja').addEventListener('close', alCerrarHoja);
    $('hoja').addEventListener('click', (evento) => { if (evento.target === $('hoja')) cerrarHoja(); });

    // Tocar "Nuevo turno" estando ahí vuelve a poner el foco en el primer campo.
    document.querySelector('.nav a[data-vista="nuevo"]').addEventListener('click', () => {
      if (ui.vista === 'nuevo') enfocarVista();
    });
    window.addEventListener('hashchange', alCambiarHash);
    window.addEventListener('scroll', sacarAire, { passive: true });
    if (!red) window.addEventListener('storage', alCambiarOtraPestana);

    // La hora y el día avanzan aunque la página quede abierta en el mostrador.
    const actualizar = () => {
      if (document.hidden) return;
      if (red) sincronizar();
      if (diaCreada !== hoy()) {
        cerrarHoja();
        ocultarAviso();
        // Otra pestaña pudo haberlo renovado antes: se parte de lo guardado.
        if (red) diaCreada = hoy(); // los ejemplos los renueva el programa
        else if (guardaBien) iniciarEstado();
        else renovar();
        anterior = null;
        ui.fecha = hoy();
        ui.recien = null;
        ui.centrar = null;
        dibujar();
      } else if (!$('hoja').open) {
        conservarFoco(dibujarAgenda);
      }
    };
    setInterval(actualizar, 60000);
    document.addEventListener('visibilitychange', actualizar);
  }

  function arrancar() {
    ui.fecha = hoy();
    ui.vista = vistaDelHash();
    conectar();
    dibujar();
    if (ui.vista === 'nuevo') enfocarVista();
  }

  // Con el programa, primero llegan los datos y recién después se dibuja.
  async function arrancarConPrograma() {
    $('conexion-reintentar').disabled = true;
    try {
      if (!await abrirDesdeElPrograma()) iniciarEstado();
    } catch (error) {
      const recienAparece = $('conexion').hidden;
      $('conexion').hidden = false;
      $('conexion-reintentar').disabled = false;
      if (recienAparece) $('conexion-titulo').focus();
      setTimeout(() => { if (!estado && !$('conexion-reintentar').disabled) arrancarConPrograma(); }, CADA_CUANTO);
      return;
    }
    $('conexion').hidden = true;
    arrancar();
    if (red) sincronizar();
  }

  if (DESDE_EL_PROGRAMA) {
    $('conexion-reintentar').addEventListener('click', arrancarConPrograma);
    arrancarConPrograma();
  } else {
    iniciarEstado();
    arrancar();
  }
})();
