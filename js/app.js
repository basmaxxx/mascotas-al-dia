/* Mascota al día: pantallas. La lógica de turnos y avisos vive en core.js. */
(function () {
  'use strict';

  const CLAVE = 'mascota-al-dia';
  const CLAVE_DIA = 'mascota-al-dia.creada';
  const CLAVE_OTRA_VISITA = 'mascota-al-dia.otra-visita';
  const VISTAS = ['agenda', 'nuevo', 'clientes', 'vacunas', 'pipetas'];
  const DE_A = 50; // filas que se dibujan de cada lista antes de "Ver más"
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

  // sobreturno: el formulario pide una hora libre. limites: cuántas filas se ven de cada lista.
  const ui = { vista: 'agenda', fecha: '', recien: null, recienDesde: 0, centrar: null, sobreturno: false, limites: {} };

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
  const mascotaDe = (id) => Core.buscar(estado.mascotas, id);
  const turnoDe = (id) => Core.buscar(estado.turnos, id);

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

  /* ---------- Movimiento ---------- */

  // Las duraciones viven en el CSS. Con movimiento reducido valen 0.
  const duracion = (nombre) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(nombre)) || 0;

  // Repite una animación de entrada aunque el elemento ya la haya tenido.
  function animar(el, clase) {
    el.classList.remove('entra-adelante', 'entra-atras', 'sacudida');
    void el.offsetWidth;
    el.classList.add(clase);
  }

  // Terminada, la clase sale: si quedara, la animación se repetiría al ocultar y volver a mostrar la sección.
  function limpiarAnimacion(evento) {
    evento.target.classList.remove('entra-adelante', 'entra-atras', 'sacudida');
  }

  /*
   * Las listas se rehacen enteras en cada dibujo, a veces en medio de una animación. Por eso se recuerda
   * cuándo empezó: el elemento nuevo la retoma donde iba, y lo que no cambió no se vuelve a animar.
   */
  const ultimos = new Map(); // clave → { valor, desde }
  let cerroHoja = -Infinity;

  function animarCambio(el, clave, valor) {
    const previo = ultimos.get(clave);
    if (!previo) ultimos.set(clave, { valor, desde: -Infinity });
    else if (previo.valor !== valor) ultimos.set(clave, { valor, desde: cuandoSeVea() });
    retomar(el, 'cambia', ultimos.get(clave).desde, duracion('--text-swap-dur'));
    return el;
  }

  // Si la hoja se está cerrando, espera a que deje ver lo que hay abajo.
  const cuandoSeVea = () => Math.max(performance.now(), cerroHoja + duracion('--sheet-close-dur') / 2);

  function retomar(el, clase, desde, dura) {
    const pasado = performance.now() - desde;
    if (pasado >= dura) return;
    el.classList.add(clase);
    el.style.animationDelay = -pasado + 'ms';
  }

  function marcarRecien(id) {
    ui.recien = id;
    ui.recienDesde = cuandoSeVea();
  }

  function conEntrada(fila, id) {
    if (id === ui.recien) retomar(fila, 'fila-entra', ui.recienDesde, Math.max(duracion('--rows-enter'), duracion('--rows-flash-dur')));
    return fila;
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
      $('pie').textContent = 'Este navegador no deja guardar: al cerrar la página se pierde todo.';
    }
  }

  function iniciarEstado() {
    let guardado = null;
    try {
      const texto = localStorage.getItem(CLAVE);
      guardado = Core.cargar(texto);
      if (texto && !guardado) localStorage.setItem(CLAVE + '.no-se-pudo-leer', texto); // se empieza de nuevo sin pisarlo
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
    if (!callado) mostrarAviso(texto + sinRespaldo(), true);
  }

  // Si el cambio todavía no quedó en ningún lado, el aviso no puede decir solo "guardado".
  const sinRespaldo = () => (red && !red.conectada ? ' Falta que vuelva la conexión.' : !red && !guardaBien ? ' Se pierde al cerrar la página.' : '');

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

  // Solo existe cuando la app la sirve el programa, que marca la página. Si no, "red" queda en null y no se consulta nada.
  const DESDE_EL_PROGRAMA = 'programa' in document.documentElement.dataset
    || (location.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(location.hostname));
  const EN_INTERNET = location.protocol === 'https:'; // el programa está en un servidor, no en esta computadora
  const CLAVE_BORRADOR = 'mascota-al-dia.borrador';
  const CLAVE_SIN_GUARDAR = 'mascota-al-dia.sin-guardar';
  const CADA_CUANTO = 3000;
  const SALIO = ['aceptado', 'entregado', 'leido'];

  // { rev, base, envio, programa, etag, conectada, sinDisco, dia, tarea, otraVez, reloj, deCero, olvidar, deshecho, siguiendo }
  // base: lo último que el programa y esta pantalla tienen igual. dia: cuándo llegó.
  let red = null;

  // En producción los datos son reales: sin ejemplos, sin teléfono de prueba y sin reinicio.
  const enProduccion = () => Boolean(red) && red.programa.uso === 'produccion';
  const sinBorrador = (e) => ({ ...e, borrador: null });
  const faltaGuardar = () => Core.diferencias(red.base, estado) !== null;

  async function pedir(opciones, ruta = '/api/estado') {
    const respuesta = await fetch(ruta, { cache: 'no-store', signal: AbortSignal.timeout(15000), ...opciones });
    if (respuesta.status === 401) { // venció la sesión: lo que falte guardar queda en la pestaña y se retoma al entrar
      if (red) guardarEnLaPestana();
      location.replace('/entrar.html');
      return new Promise(() => {});
    }
    const esJson = (respuesta.headers.get('content-type') || '').includes('json');
    return { codigo: respuesta.status, datos: esJson ? await respuesta.json() : null, etag: respuesta.headers.get('etag') };
  }

  const mandar = (ruta, cuerpo) => pedir({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) }, ruta);

  function leerRespuesta({ codigo, datos }, esperado) {
    const recibido = datos && codigo === esperado ? Core.cargar(JSON.stringify(datos.estado)) : null;
    if (!recibido) throw new Error('El programa respondió algo que no se puede leer.');
    // Quedó abierta la versión anterior del programa, que sirve esta pantalla pero no la entiende.
    if (!datos.programa) throw Object.assign(new Error('Hay que reabrir el programa.'), { reabrir: true });
    return {
      rev: datos.rev, estado: sinBorrador(recibido), programa: datos.programa,
      envio: { envios: {}, mensajes: [], novedades: [], problema: null, ...datos.envio }
    };
  }

  // Devuelve false si en esta dirección no está el programa (otro servidor local).
  async function abrirDesdeElPrograma() {
    const respuesta = await pedir();
    if (respuesta.codigo === 404 || (respuesta.codigo === 200 && !respuesta.datos)) return false;
    const recibido = leerRespuesta(respuesta, 200);
    estado = recibido.estado;
    red = {
      rev: recibido.rev, base: recibido.estado, envio: recibido.envio, programa: recibido.programa, etag: respuesta.etag,
      conectada: true, sinDisco: false, dia: hoy()
    };
    recuperarDeLaPestana();
    diaCreada = hoy();
    return true;
  }

  // El borrador y lo que quedó sin guardar son de esta pestaña: sobreviven a recargarla.
  function recuperarDeLaPestana() {
    try {
      const pendiente = JSON.parse(sessionStorage.getItem(CLAVE_SIN_GUARDAR));
      // En la demo, otro día es otra visita. En producción lo que quedó sin guardar vale siempre.
      const suyo = pendiente && (enProduccion() || pendiente.dia === hoy()) && Core.cargar(JSON.stringify(pendiente.estado));
      if (suyo) {
        estado = suyo;
        Object.assign(red, { rev: pendiente.rev, base: pendiente.base, dia: pendiente.dia, olvidar: pendiente.olvidar });
      }
      const conBorrador = Core.cargar(JSON.stringify({ ...estado, borrador: JSON.parse(sessionStorage.getItem(CLAVE_BORRADOR)) }));
      if (conBorrador) estado = { ...estado, borrador: conBorrador.borrador };
    } catch (error) { /* sin esos datos se sigue igual */ }
  }

  function guardarEnLaPestana() {
    const poner = (clave, valor) => (valor ? sessionStorage.setItem(clave, JSON.stringify(valor)) : sessionStorage.removeItem(clave));
    try {
      poner(CLAVE_BORRADOR, estado.borrador);
      poner(CLAVE_SIN_GUARDAR, faltaGuardar() && { dia: red.dia, rev: red.rev, base: red.base, estado: sinBorrador(estado), olvidar: Boolean(red.olvidar) });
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
      marcarConexion(false, Boolean(error.sinDisco));
    }
    red.reloj = setTimeout(sincronizar, CADA_CUANTO);
  }

  async function subir() {
    const enviado = sinBorrador(estado);
    const { deCero, deshecho, olvidar } = red;
    const cuerpo = JSON.stringify({ rev: red.rev, cambios: Core.diferencias(red.base, enviado), ...(olvidar && { olvidar }) });
    const respuesta = await pedir({
      method: 'POST', headers: { 'content-type': 'application/json' }, body: cuerpo,
      keepalive: cuerpo.length < 20000 // que salga aunque se cierre la pestaña; el navegador limita el tamaño
    }, '/api/cambios');
    if (respuesta.codigo === 200 && respuesta.datos) {
      red.rev = respuesta.datos.rev;
      red.base = enviado;
      red.dia = hoy();
      red.olvidar = false;
      if (red.deshecho === deshecho) red.deshecho = null;
      if (deCero) red.deCero = false;
      guardarEnLaPestana();
    } else if (respuesta.codigo === 409) {
      resolverChoque(leerRespuesta(respuesta, 409));
    } else if (respuesta.codigo === 400 || respuesta.codigo === 413) {
      // No lo acepta: se vuelve a lo que tiene el programa y se dice.
      const actual = leerRespuesta(await pedir(), 200);
      const base = red.base;
      red.rev = actual.rev;
      red.base = actual.estado;
      red.olvidar = false;
      perderCambio(actual, 'No se guardó el último cambio. ' + ((respuesta.datos && respuesta.datos.error) || 'Probá de nuevo.'), turnosNuevos(base, estado));
    } else {
      throw Object.assign(new Error('El programa no pudo guardar.'), { sinDisco: respuesta.codigo === 500 });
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
    // En la demo, de un día para otro cambian los ejemplos y no hay nada que sumar.
    const suma = enProduccion() || red.dia === hoy() ? fusionar(base, estado, actual.estado) : null;
    red.dia = hoy();
    if (!suma) return perderCambio(actual, 'Los datos se actualizaron recién. Revisá y repetí el último cambio.', turnosNuevos(base, estado));
    seguirIds(suma.mapa);
    if (suma.pisado) return perderCambio({ ...actual, estado: suma.estado }, suma.texto, suma.turnos);
    recibir({ ...actual, estado: suma.estado });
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
    const respuesta = await pedir(red.etag ? { headers: { 'if-none-match': red.etag } } : {});
    if (respuesta.codigo === 304) { // nada nuevo
      if (faltaGuardar()) red.otraVez = true;
      else red.dia = hoy();
      return;
    }
    const actual = leerRespuesta(respuesta, 200);
    // Si mientras tanto se cambió algo, la próxima vuelta lo guarda y resuelve el choque.
    if (faltaGuardar()) {
      red.otraVez = true;
      return;
    }
    const mismosDatos = actual.rev === red.rev;
    red.rev = actual.rev;
    red.dia = hoy();
    red.etag = respuesta.etag;
    if (!mismosDatos) red.base = actual.estado;
    recibir({ ...actual, estado: mismosDatos ? estado : actual.estado });
  }

  // Pone en pantalla lo que llegó solo: sin mover la página, sin robar el foco y sin cerrar la hoja en uso.
  function recibir({ estado: nuevo, envio, programa }) {
    const previo = estado;
    const envioPrevio = red.envio;
    const igualPrograma = iguales(red.programa, programa);
    estado = { ...nuevo, borrador: estado.borrador };
    red.envio = envio;
    red.programa = programa;
    guardarEnLaPestana();
    if (!Core.diferencias(previo, estado) && igualPrograma && iguales(envioPrevio, envio)) return;

    // Lo que otra pantalla borró, y los ids que ahora son de otra mascota.
    const salieron = new Set();
    for (const lista of LISTAS) {
      const ahora = new Map(estado[lista].map((x) => [x.id, x]));
      for (const x of previo[lista]) {
        const y = ahora.get(x.id);
        if (!y || (lista === 'mascotas' && y.nombre !== x.nombre && y.telefono !== x.telefono)) salieron.add(x.id);
      }
    }
    let cerrada = false;
    if (salieron.size) {
      anterior = null;
      ocultarAviso();
      // Una hoja que no dice qué usa se cierra por las dudas.
      cerrada = $('hoja').open && (!hojaUsa || hojaUsa.some((id) => salieron.has(id)));
      if (cerrada) cerrarHoja();
    }
    const soltar = mascotaElegida && salieron.has(mascotaElegida) ? previo.mascotas.find((m) => m.id === mascotaElegida) : null;
    if (soltar) {
      // El turno que se estaba cargando era de una mascota que ya no está: quedan los datos escritos.
      estado = { ...estado, borrador: { ...leerFormulario(), mascotaId: null, dueno: soltar.dueno, telefono: soltar.telefono, mascota: soltar.nombre } };
      guardarEnLaPestana();
      dibujarFormulario();
    }
    sinMoverLaPagina(() => dibujar(true));
    if (soltar) mostrarAviso('Desde otra pantalla borraron a ' + soltar.nombre + '. Revisá el turno antes de guardarlo.', false);
    else if (cerrada) mostrarAviso('Lo que tenías abierto se borró desde otra pantalla.', false);
    if (rehacer && $('hoja').open && rehacer.huella() !== rehacer.previa) {
      rehacer.hacer(); // el mensaje a la vista tenía la hora o el número de antes
      mostrarAviso('Esto cambió desde otra pantalla. Revisalo antes de avisar.', false);
    }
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
    const hayNuevo = (lista) => ahora[lista].some((x) => !antes[lista].some((y) => y.id === x.id));
    if (hayNuevo('mensajes')) textos.push('Llegó un mensaje de un cliente. Está arriba de la agenda');
    else if (hayNuevo('novedades')) textos.push('Hay algo para resolver. Está arriba de la agenda');
    if (ahora.problema !== antes.problema && otroProblema()) textos.push($('envio').textContent);
    anunciar(textos.map((texto) => texto.replace(/\.$/, '')));
  }

  // sinDisco: el programa responde, pero no pudo guardar. No es lo mismo que un corte.
  function marcarConexion(conectada, sinDisco = false) {
    if (red.conectada === conectada && red.sinDisco === sinDisco) return;
    red.conectada = conectada;
    red.sinDisco = sinDisco;
    sinMoverLaPagina(() => dibujar(true));
    anunciar([conectada ? 'Volvió la conexión' : $('envio').textContent]);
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
    const sueltos = ({ local, telefonoPrueba, horario }) => ({ local, telefonoPrueba, ...(horario && { horario }) });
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
    const permisos = sumarPermisos(base, mio, suyo);
    if (permisos.length || suyo.permisos) unido.permisos = permisos;
    const afuera = sacarLoQueNoEntra(unido, suyo);
    if (!seSostiene(unido)) return null;
    const nombreDe = (x) => mio.mascotas.find((m) => m.id === x.mascotaId).nombre;
    const nombres = (lista) => [...new Set(lista.map(nombreDe))].join(', ');
    const textos = [
      afuera.turnos.length && 'No se guardó el turno de ' + nombres(afuera.turnos) + ': ese horario se ocupó recién.',
      afuera.movidos.length && 'No se cambió el turno de ' + nombres(afuera.movidos) + ': ese horario se ocupó recién.',
      afuera.ventas.length && 'No se guardó la venta de ' + nombres(afuera.ventas) + ': ya cargaron otra recién.',
      afuera.huerfanos.length && 'No se guardó lo de ' + nombres(afuera.huerfanos) + ': borraron esa mascota desde otra pantalla.'
    ].filter(Boolean);
    const cuantos = afuera.turnos.length + afuera.movidos.length + afuera.ventas.length + afuera.huerfanos.length;
    const texto = textos.join(' ') || 'Los datos se actualizaron recién. Revisá y repetí el último cambio.';
    return {
      estado: unido, mapa, texto,
      pisado: pisado || cuantos > 0,
      turnos: afuera.turnos.map((turno) => ({ turno, mascota: mio.mascotas.find((m) => m.id === turno.mascotaId) }))
    };
  }

  // Si los dos cambiaron el mismo permiso, gana la baja: ante la duda no se le escribe.
  function sumarPermisos(base, mio, suyo) {
    const suma = new Map((suyo.permisos || []).map((p) => [p.id, p]));
    const antes = new Map((base.permisos || []).map((p) => [p.id, p]));
    const mios = new Map((mio.permisos || []).map((p) => [p.id, p]));
    for (const [id, propio] of mios) {
      if (iguales(propio, antes.get(id))) continue;
      const otro = suma.get(id);
      if (!otro || iguales(otro, antes.get(id)) || propio.estado === 'baja') suma.set(id, propio);
    }
    for (const id of antes.keys()) if (!mios.has(id) && iguales(suma.get(id), antes.get(id))) suma.delete(id);
    return [...suma.values()];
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
    if (mascotaElegida) mascotaElegida = mapa['mascotas ' + mascotaElegida] || mascotaElegida;
    if (red.siguiendo) red.siguiendo.id = nuevoId(red.siguiendo.id);
    ui.recien = nuevoId(ui.recien);
    ui.centrar = nuevoId(ui.centrar);
  }

  // Un horario que ocupó el otro, o una venta que el otro ya cargó: lo propio queda afuera, con su mascota si era nueva.
  // Un turno ya dado que se quiso pasar a ese horario vuelve a donde lo tiene el otro. El resto de los cambios sigue.
  function sacarLoQueNoEntra(unido, suyo) {
    const nuevo = (nombre, x) => !suyo[nombre].some((y) => y.id === x.id);
    const quedan = new Set(unido.mascotas.map((m) => m.id));
    const huerfanos = [...unido.turnos, ...unido.preventivos].filter((x) => !quedan.has(x.mascotaId));
    unido.turnos = unido.turnos.filter((t) => !huerfanos.includes(t));
    unido.preventivos = unido.preventivos.filter((p) => !huerfanos.includes(p));

    const lugar = (t) => t.fecha + ' ' + t.hora;
    const delOtro = new Map(suyo.turnos.map((t) => [t.id, t]));
    const ocupados = new Set(suyo.turnos.filter((t) => Core.ocupaLugar(t) && unido.turnos.some((x) => x.id === t.id && Core.ocupaLugar(x) && lugar(x) === lugar(t))).map(lugar));
    const movidos = unido.turnos.filter((t) => {
      const dato = delOtro.get(t.id);
      return dato && Core.ocupaLugar(t) && !(Core.ocupaLugar(dato) && lugar(dato) === lugar(t)) && ocupados.has(lugar(t));
    });
    unido.turnos = unido.turnos.map((t) => (movidos.includes(t) ? delOtro.get(t.id) : t));
    const turnos = unido.turnos.filter((t) => nuevo('turnos', t) && Core.ocupaLugar(t)
      && unido.turnos.some((x) => !nuevo('turnos', x) && Core.ocupaLugar(x) && x.fecha === t.fecha && x.hora === t.hora));
    const ventas = unido.preventivos.filter((p) => nuevo('preventivos', p) && p.vigente && p.tipo !== 'vacuna'
      && unido.preventivos.some((x) => x.id !== p.id && x.vigente && x.mascotaId === p.mascotaId && x.tipo === p.tipo));
    unido.turnos = unido.turnos.filter((t) => !turnos.includes(t));
    unido.preventivos = unido.preventivos.filter((p) => !ventas.includes(p));
    const sueltas = [...turnos, ...ventas].map((x) => x.mascotaId);
    const enUso = new Set([...unido.turnos, ...unido.preventivos].map((x) => x.mascotaId));
    unido.mascotas = unido.mascotas.filter((m) => !(sueltas.includes(m.id) && nuevo('mascotas', m) && !enUso.has(m.id)));
    return { turnos, ventas, movidos, huerfanos };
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
      ...e.turnos.filter(Core.ocupaLugar).map((t) => t.fecha + ' ' + t.hora),
      ...e.preventivos.filter((p) => p.vigente && p.tipo !== 'vacuna').map((p) => p.mascotaId + ' ' + p.tipo)
    ];
    return new Set(claves).size === claves.length && Boolean(Core.cargar(JSON.stringify(e)));
  }

  /* ---------- Qué pasa con cada recordatorio ---------- */

  const itemDe = (tipo, id) => (tipo === 'turno' ? turnoDe(id) : Core.buscar(estado.preventivos, id));

  // Se calcula una vez por cambio y por minuto: cada fila lo consulta.
  let programados = { de: [], lugares: new Map() };
  function lugarEnLaCola(tipo, id) {
    const de = [estado.mascotas, estado.turnos, estado.preventivos, estado.permisos, hoy() + horaActual()];
    if (de.some((x, i) => x !== programados.de[i])) {
      programados = { de, lugares: new Map(Core.programados(estado, new Date()).map((x) => [x.tipo + ':' + x.id, x])) };
    }
    return programados.lugares.get(tipo + ':' + id);
  }

  const pidioBaja = (mascota) => Core.telefonoDestino(estado, mascota.id).motivo === 'baja';
  // En producción, el programa solo le escribe a quien dijo que sí.
  const faltaPermiso = (telefono) => enProduccion() && Core.normalizarTelefono(telefono).ok && !Core.permisoDe(estado, telefono);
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

    const lugar = lugarEnLaCola(tipo, item.id);
    if (!lugar) return null;
    if (faltaPermiso(mascotaDe(item.mascotaId).telefono)) {
      return { clase: 'proxima', icono: 'pregunta', texto: 'Falta preguntarle si acepta avisos', aMano: true, enEspera: true };
    }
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
    if (item.tipo === 'vacuna') return etiquetasVacuna(item);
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
    return Boolean(red) && red.conectada && !mascota.ejemplo && !mascota.telefonoMal && !problemaGeneral()
      && (!enProduccion() || Core.permisoDe(estado, mascota.telefono) === 'acepta');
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
    if (ui.recien !== aviso.id) marcarRecien(aviso.id);
    cerrarHoja();
    mostrarFila(aviso.id, true);
    const siTarda = setTimeout(() => mostrarAviso(texto + sinRespaldo(), true), 900);
    await sincronizar();
    clearTimeout(siTarda);
    // Se perdió (ya se dijo por qué), se deshizo o ya se está con otra cosa.
    if (red.siguiendo !== aviso) return;
    red.siguiendo = null;
    const item = itemDe(aviso.tipo, aviso.id);
    if (!item) return;
    if (!red.conectada) return mostrarAviso(texto + sinRespaldo(), Boolean(anterior));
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
    const copia = red.programa.copia && red.programa.copia.problema;
    const pendiente = faltaGuardar();
    const corte = red.sinDisco ? 'El programa no pudo guardar. No cierres esta pestaña y avisale a quien lo instaló.'
      : (EN_INTERNET ? 'Sin conexión. ' : 'Se cortó el programa de envío. ')
        + (pendiente ? 'Tus cambios se guardan cuando vuelva.' : EN_INTERNET ? 'Revisá internet.' : 'Fijate que su ventana siga abierta.');
    const [clase, texto] = !red.conectada ? ['mal', corte]
      : problema ? ['mal', (simula() ? 'Simulación. ' : '') + (deInstalacion(problema) ? 'El envío automático está frenado: ' + enMinuscula(primeraOracion(problema)) + '. ' + AVISALE : problema)]
        : faltaLocal() ? ['falta', simula() ? 'Simulación: no sale ningún mensaje. Falta el nombre de la veterinaria' : 'Falta el nombre de la veterinaria: sin eso no se manda nada solo']
          : copia ? ['mal', copia]
            : simula() ? ['simula', 'Simulación: no sale ningún mensaje'] : ['bien', 'Envío automático activado'];
    if (lugar.dataset.texto === texto) return;
    if (lugar.contains(document.activeElement)) enfocarTitulo();
    lugar.dataset.texto = texto;
    lugar.className = 'envio envio-' + clase;
    lugar.hidden = false;
    lugar.replaceChildren(clase === 'falta'
      ? h('button', { type: 'button', 'data-foco': 'envio', onclick: () => abrirHoja(pasoAjustes) }, texto)
      : h('p', {}, texto));
    $('pie').textContent = (EN_INTERNET ? '' : 'Los datos quedan en esta notebook.') + (simula() ? '' : ' Los recordatorios salen por WhatsApp.');
  }

  /* ---------- Para resolver ---------- */

  // Lo que pasó solo y necesita a una persona: respuestas, bajas y recordatorios que no llegaron.
  function novedadesALaVista() {
    if (!red) return [];
    return red.envio.novedades.map((novedad) => ({ novedad, ...textoNovedad(novedad) })).filter((x) => x.texto);
  }

  function textoNovedad({ tipo, item, de }) {
    const [clase, id] = item ? item.split(':') : [];
    const cosa = item && itemDe(clase, id);
    if (item && !cosa) return {};
    const mascota = cosa && mascotaDe(cosa.mascotaId);
    const quien = mascota ? mascota.nombre + ' · ' + mascota.dueno : /^\d+$/.test(de) ? numeroLegible(de) : 'Un cliente';
    const esTurno = clase === 'turno';
    const cual = !cosa ? '' : esTurno ? 'el turno ' + (cosa.fecha === hoy() || cosa.fecha === manana() ? 'de ' : 'del ') + diaHablado(cosa.fecha) + ' a las ' + cosa.hora
      : 'el aviso de ' + nombreProducto(cosa);
    const vigente = esTurno && !yaPaso(cosa.fecha, cosa.hora);
    const accion = (texto, hacer) => ({ texto, hacer });
    const avisar = () => accion('Avisar', () => abrirHoja(pasoAvisar, { tipo: clase, id }));
    const verTurno = () => accion('Ver turno', () => { ui.fecha = cosa.fecha; dibujar(); mostrarFila(id, true); });
    if (tipo === 'baja') return { quien, texto: 'Pidió no recibir más avisos. Ya no se le manda nada.' };
    if (tipo === 'cancelo') {
      const libre = vigente && Core.horariosLibres(estado, cosa.fecha, new Date()).includes(cosa.hora);
      return { quien, texto: 'Canceló ' + cual + '.', accion: libre && accion('Ofrecer horario', () => abrirHoja(pasoHueco, cosa.fecha, cosa.hora)) };
    }
    if (tipo === 'cambiar') {
      return { quien, texto: 'Quiere cambiar ' + cual + '.', accion: vigente && cosa.estado !== 'cancelado' && accion('Reprogramar', () => abrirHoja(pasoReprogramar, id, null)) };
    }
    if (tipo === 'pregunta') return { quien, texto: 'Escribió por ' + cual + '.', accion: verTurno() };
    if (tipo === 'respondio') {
      const envio = red.envio.envios[item];
      return {
        quien, texto: 'Respondió ' + (envio && envio.respuesta ? '“' + envio.respuesta + '” ' : '') + 'por ' + cual + '.',
        accion: mascota.activa && accion('Dar turno', () => darTurno({ mascotaId: mascota.id, motivo: motivoPara(cosa) }))
      };
    }
    if (tipo === 'perdido') return { quien, texto: 'No salió el recordatorio: el programa estaba cerrado o frenado. Era por ' + cual + '.', accion: verTurno() };
    const sigue = !esTurno || vigente;
    if (tipo === 'no_salio') return { quien, texto: 'No le llegó el recordatorio. Es por ' + cual + '.', accion: sigue && avisar() };
    if (tipo === 'dudoso') return { quien, texto: 'No sabemos si le llegó el recordatorio. Es por ' + cual + '.', accion: sigue && avisar() };
    return {};
  }

  function paraResolver() {
    const lista = novedadesALaVista();
    if (!lista.length) return null;
    return h('section', { class: 'mensajes', 'aria-labelledby': 'resolver-titulo' },
      h('h2', { id: 'resolver-titulo' }, 'Para resolver'),
      h('ul', {}, lista.map(({ novedad, quien, texto, accion }) => h('li', {},
        h('div', {},
          h('p', { class: 'mensaje-de' }, h('strong', {}, quien), ' · ' + cuandoFue(novedad.cuando)),
          h('p', { class: 'mensaje-texto' }, texto)),
        h('div', { class: 'mensaje-acciones' },
          accion && h('button', { type: 'button', class: 'boton boton-suave', 'data-foco': 'resolver-' + novedad.id, onclick: accion.hacer },
            accion.texto, h('span', { class: 'solo-lector' }, ', ' + quien)),
          h('button', { type: 'button', class: 'boton boton-texto', 'data-foco': 'visto-' + novedad.id, onclick: (evento) => marcarVisto(novedad.id, evento.currentTarget) },
            'Listo', h('span', { class: 'solo-lector' }, ', ' + quien)))))));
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
      const { codigo } = await mandar('/api/visto', { id });
      if (codigo !== 200) throw new Error('No se pudo marcar.');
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

  function cambiarVista(vista) {
    document.body.dataset.sentido = VISTAS.indexOf(vista) < VISTAS.indexOf(ui.vista) ? 'atras' : 'adelante';
    ui.vista = vista;
  }

  function irA(vista) {
    cambiarVista(vista);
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
    cambiarVista(vista);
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

  // La hoja sigue a la vista mientras se cierra, pero lo que tiene adentro ya no cuenta.
  const seUsa = (el) => el.getClientRects().length > 0 && !el.closest('dialog:not([open])');
  const filasVisibles = () => [...document.querySelectorAll('[data-fila]')].filter(seUsa);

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
    const clase = fecha < ui.fecha ? 'entra-atras' : 'entra-adelante';
    const otroDia = fecha !== ui.fecha;
    ui.fecha = fecha;
    dibujar();
    if (otroDia) for (const id of ['agenda-lista', 'agenda-libres']) animar($(id), clase);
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
    const destino = [...document.querySelectorAll('[data-foco]')].find((el) => el.dataset.foco === clave && seUsa(el));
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
      if (['agenda', 'nuevo'].includes(ui.vista)) dibujarAgenda(); // en pantallas anchas se ven juntas
      if (ui.vista === 'clientes') dibujarClientes();
      dibujarVacunas();
      dibujarAntiparasitarios();
    });
    const porResolver = red ? novedadesALaVista().length + red.envio.mensajes.length : 0;
    dibujarGlobo('agenda', porResolver, 'para resolver');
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
    $('dia-hoy').parentElement.dataset.dia = fecha === hoy() ? 'hoy' : fecha === manana() ? 'manana' : '';

    dibujarResumen(vigentes, fecha);
    dibujarPendientes();

    if (turnos.length) {
      $('agenda-lista').replaceChildren(h('ol', { class: 'turnos' }, filasDelDia(turnos, fecha)));
    } else {
      $('agenda-lista').replaceChildren(
        h('div', { class: 'vacio' },
          h('p', { class: 'vacio-titulo' }, seAtiende(fecha) ? 'No hay turnos este día' : 'Este día no se atiende'),
          fecha >= hoy() && h('p', {}, seAtiende(fecha) ? 'Elegí un horario libre y cargá el primero.' : 'Los días y horarios se cambian en Ajustes.')));
    }
    dibujarLibres(fecha);
  }

  // Los que manda el programa no le tocan a la persona.
  function sinAvisarAMano(fecha) {
    return Core.sinAvisar(estado, fecha).filter((turno) => {
      const envio = envioDe('turno', turno);
      return (!envio || envio.aMano) && !pidioBaja(mascotaDe(turno.mascotaId));
    });
  }

  const seAtiende = (fecha) => Core.horariosDe(estado, fecha).length > 0;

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
    const salenSolos = Core.sinAvisar(estado, manana()).filter((t) => !pidioBaja(mascotaDe(t.mascotaId))).length - faltan;
    const lugar = $('agenda-pendientes');
    const partes = [paraResolver(), mensajesSueltos()].filter(Boolean);

    if (otraVisita) {
      partes.push(h('div', { class: 'nota-dia' },
        h('p', {}, 'Quedan datos cargados en otra visita.'),
        h('button', { type: 'button', class: 'boton-texto', 'data-foco': 'reiniciar', onclick: () => abrirHoja(pasoReiniciar) },
          'Reiniciar demo')));
    }

    if (faltan && ui.fecha !== manana()) {
      partes.push(h('button', { type: 'button', class: 'pendientes', 'data-foco': 'pendientes', onclick: () => { verDia(manana()); enfocarTitulo(); } },
        animarCambio(h('span', { class: 'pendientes-numero' }, faltan), 'pendientes', faltan),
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

    const estados = h('div', { class: 'turno-estado' },
      etiquetasTurno(turno),
      mascota.telefonoMal && mascota.activa && etiqueta('telefono', 'Teléfono para corregir', 'urgente'),
      (!mascota.activa || pidioBaja(mascota)) && etiqueta('silencio', 'No recibe avisos', 'cancelado'));

    return conEntrada(h('li', { class: clases, 'data-fila': turno.id, tabindex: '-1' },
      h('p', { class: 'turno-hora' }, turno.hora),
      h('div', { class: 'turno-datos' },
        nombreMascota(mascota, turno.id),
        h('p', { class: 'turno-detalle' }, turno.motivo + (turno.sobreturno ? ' · Sobreturno' : '') + ' · ' + mascota.dueno),
        animarCambio(estados, turno.id, estados.textContent),
        respuestaDe('turno', turno),
        turno.notas.map((nota) => h('p', { class: 'turno-nota' }, nota.texto))),
      h('div', { class: 'turno-acciones' }, accionesTurno(turno, mascota))), turno.id);
  }

  function etiquetasTurno(turno) {
    if (turno.asistio === true) return [etiqueta('tilde', 'Vino', 'confirmado')];
    if (turno.asistio === false) return [etiqueta('cerrar', 'Faltó', 'urgente')];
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
    if (!mascota.activa) return [];

    if (turno.estado === 'cancelado') {
      const libre = Core.horariosLibres(estado, turno.fecha, new Date()).includes(turno.hora);
      return [
        libre && botonFila('Ofrecer horario', 'boton-suave', 'ofrecer-' + turno.id, mascota, () => abrirHoja(pasoHueco, turno.fecha, turno.hora)),
        Core.recuperarTurno(estado, turno.id, new Date()).ok
          && botonFila('Recuperar turno', 'boton-texto', 'recuperar-' + turno.id, mascota, () => recuperar(turno.id))
      ];
    }
    if ('asistio' in turno) {
      return [
        turno.asistio && turno.motivo === 'Vacunación' && !vacunaDe(turno)
          && botonFila('Registrar vacuna', 'boton-principal', 'vacunar-' + turno.id, mascota, () => abrirHoja(pasoVacuna, { mascotaId: mascota.id, fecha: turno.fecha })),
        botonFila('Corregir', 'boton-texto', 'asistio-' + turno.id, mascota, () => anotarAsistencia(turno.id, null))
      ];
    }
    const asistencia = [h('div', { class: 'asistencia' },
      botonFila('Vino', 'boton-suave', 'vino-' + turno.id, mascota, () => anotarAsistencia(turno.id, true)),
      botonFila('Faltó', 'boton-suave', 'falto-' + turno.id, mascota, () => anotarAsistencia(turno.id, false)))];
    if (turno.fecha < hoy()) return asistencia;

    const responder = (clase, texto) =>
      botonFila(texto, clase, 'responder-' + turno.id, mascota, () => abrirHoja(pasoRespuesta, turno.id));
    const avisar = (clase, texto) =>
      botonFila(texto, clase, 'avisar-' + turno.id, mascota, () => abrirHoja(pasoAvisar, { tipo: 'turno', id: turno.id }));

    if (paso) {
      return [
        ...asistencia,
        responder('boton-texto', turno.estado === 'confirmado' ? 'Cambiar respuesta' : 'Registrar respuesta'),
        mascota.telefonoMal && avisar('boton-suave', 'Corregir teléfono')
      ];
    }
    if (pidioBaja(mascota)) return [responder('boton-suave', turno.estado === 'confirmado' ? 'Cambiar respuesta' : 'Registrar respuesta')];
    if (mascota.telefonoMal) return [avisar('boton-suave', 'Corregir teléfono'), responder('boton-suave', 'Registrar respuesta')];
    if (turno.estado === 'confirmado') return [responder('boton-suave', 'Cambiar respuesta')];
    const envio = envioDe('turno', turno);
    if (turno.estado === 'avisado' || (envio && envio.salio)) return [responder('boton-suave', 'Registrar respuesta'), avisar('boton-suave', 'Volver a avisar')];
    if (envio && envio.solo) return [responder('boton-suave', 'Registrar respuesta'), !envio.enviando && avisar('boton-texto', 'Avisar por WhatsApp')];
    return [avisar('boton-principal', 'Enviar recordatorio'), responder('boton-suave', 'Registrar respuesta')];
  }

  // Un cambio de un solo toque: lo aplica Core y se puede deshacer.
  function aplicar(resultado, texto) {
    if (!resultado.ok) {
      mostrarAviso(primerError(resultado.errores), false);
      return false;
    }
    cambiar(resultado.estado, texto);
    return true;
  }

  const anotarAsistencia = (id, valor) => aplicar(Core.marcarAsistencia(estado, id, valor, new Date()),
    valor === null ? 'Sacamos la marca.' : valor ? 'Anotado: vino.' : 'Anotado: faltó.');
  const recuperar = (id) => aplicar(Core.recuperarTurno(estado, id, new Date()), 'Turno recuperado.');
  const vacunaDe = (turno) => estado.preventivos.some((p) => p.mascotaId === turno.mascotaId && p.tipo === 'vacuna' && p.venta === turno.fecha);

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
    ui.sobreturno = false;
    estado = { ...estado, borrador: { ...leerFormulario(), fecha, hora } };
    guardar();
    irA('nuevo');
    enfocarVista();
  }

  /* ---------- Vacunas ---------- */

  function dibujarGlobo(vista, cantidad, texto) {
    const globo = $('globo-' + vista);
    const cambio = !globo.hidden && cantidad && globo.firstChild && globo.firstChild.textContent !== String(cantidad);
    globo.hidden = !cantidad;
    globo.replaceChildren(String(cantidad), h('span', { class: 'solo-lector' }, ' ' + texto));
    if (cambio) { // vuelve a brotar con el número nuevo
      globo.style.animation = 'none';
      void globo.offsetWidth;
      globo.style.animation = '';
    }
  }

  function dibujarVacunas() {
    const lista = Core.preventivos(estado, ['vacuna'], new Date());
    const grupo = (situacion) => lista.filter((p) => p.situacion === situacion);
    const vencidas = grupo('vencida');
    const proximas = grupo('proxima');
    dibujarGlobo('vacunas', vencidas.length, vencidas.length === 1 ? 'vencida' : 'vencidas');
    if (ui.vista !== 'vacunas') return;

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
    // La fila que se acaba de guardar siempre se ve, aunque esté más abajo.
    const buscada = lista.findIndex((x) => x.id === ui.recien || x.id === ui.centrar);
    const limite = Math.max(ui.limites[titulo] || DE_A, buscada + 1);
    return h('section', {},
      h('h2', { class: 'subtitulo' }, titulo),
      nota && h('p', { class: 'subtitulo-nota' }, nota),
      h('ul', {}, lista.slice(0, limite).map(fila)),
      verMas(titulo, lista.length, limite));
  }

  function verMas(clave, cuantos, limite) {
    return cuantos > limite && h('button', {
      type: 'button', class: 'boton boton-suave boton-ancho', 'data-foco': 'mas-' + clave,
      onclick: () => { ui.limites[clave] = limite + DE_A; dibujar(true); }
    }, 'Ver más (' + (cuantos - limite) + ')');
  }

  function filaPreventivo(preventivo) {
    const mascota = mascotaDe(preventivo.mascotaId);
    return conEntrada(h('li', { class: 'preventivo' + (preventivo.id === ui.recien ? ' turno-recien' : ''), 'data-fila': preventivo.id, tabindex: '-1' },
      h('div', { class: 'preventivo-datos' },
        nombreMascota(mascota, preventivo.id),
        h('p', { class: 'turno-detalle' }, preventivo.producto + ' · ' + mascota.dueno),
        h('div', { class: 'turno-estado' },
          etiquetasVacuna(preventivo),
          mascota.telefonoMal && etiqueta('telefono', 'Teléfono para corregir', 'urgente'),
          pidioBaja(mascota) && etiqueta('silencio', 'No recibe avisos', 'cancelado')),
        respuestaDe('preventivo', preventivo)),
      h('div', { class: 'turno-acciones' }, accionesPreventivo(preventivo, mascota))), preventivo.id);
  }

  function etiquetasVacuna(vacuna) {
    const dias = Core.diasEntre(hoy(), vacuna.vence);
    const envio = vacuna.vigente && envioDe('preventivo', vacuna);
    return [
      etiqueta(dias < 0 ? 'alerta' : 'reloj', textoVencimiento(dias), dias < 0 ? 'urgente' : 'proxima'),
      vacuna.avisos > 0 && !(envio && envio.salio) && etiqueta('enviado', vacuna.avisos === 1 ? 'Avisado' : 'Avisado ' + vacuna.avisos + ' veces', 'avisado'),
      etiquetaEnvio(envio)
    ].filter(Boolean);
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
    const envio = envioDe('preventivo', preventivo) || {};
    const avisado = preventivo.avisos > 0 || envio.salio;
    return [
      !envio.enviando && !pidioBaja(mascota) && botonFila(envio.solo ? 'Avisar por WhatsApp' : avisado ? 'Volver a avisar' : 'Avisar',
        envio.solo ? 'boton-texto' : avisado ? 'boton-suave' : 'boton-principal', 'avisar-' + preventivo.id, mascota,
        () => abrirHoja(pasoAvisar, { tipo: 'preventivo', id: preventivo.id })),
      botonFila('Dar turno', 'boton-suave', 'turno-' + preventivo.id, mascota,
        () => darTurno({ mascotaId: mascota.id, motivo: motivoPara(preventivo) })),
      botonFila('Ya se la puso', 'boton-suave', 'puesta-' + preventivo.id, mascota,
        () => abrirHoja(pasoVacuna, { mascotaId: mascota.id, producto: preventivo.producto }))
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
    const avisar = grupo('avisar').filter((p) => (envio(p).aMano || !(envio(p).solo || envio(p).salio)) && !pidioBaja(mascotaDe(p.mascotaId)));
    const sinAvisos = grupo('avisar').filter((p) => pidioBaja(mascotaDe(p.mascotaId)));
    const salenSolos = grupo('avisar').filter((p) => envio(p).solo && !envio(p).aMano);
    const avisados = [...grupo('avisado'), ...grupo('avisar').filter((p) => envio(p).salio)];
    const programados = grupo('programado');
    dibujarGlobo('pipetas', avisar.length, 'para avisar');
    if (ui.vista !== 'pipetas') return;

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
        (automatico() && !simula() && programados.some((p) => !mascotaDe(p.mascotaId).ejemplo) ? 'El recordatorio sale solo ' : 'Pasan a Para avisar ') + Core.DIAS_ANTES + ' días antes de que se cumpla el plazo.'),
      seccion('No reciben avisos', sinAvisos, filaAntiparasitario)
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
    return conEntrada(h('li', { class: clases, 'data-fila': preventivo.id, tabindex: '-1' },
      h('div', {},
        nombreMascota(mascota, preventivo.id),
        h('p', { class: 'turno-detalle' }, nombreProducto(preventivo) + ' · ' + mascota.dueno),
        h('p', { class: 'turno-detalle' }, textoPlazo(preventivo)),
        h('div', { class: 'turno-estado' },
          etiquetasAntiparasitario(preventivo),
          mascota.telefonoMal && etiqueta('telefono', 'Teléfono para corregir', 'urgente')),
        respuestaDe('preventivo', preventivo)),
      h('div', { class: 'turno-acciones' }, preventivo.situacion !== 'programado' && [
        !envio.enviando && !pidioBaja(mascota) && botonFila(envio.solo ? 'Avisar por WhatsApp' : avisado ? 'Volver a avisar' : 'Avisar', claseAvisar, 'avisar-' + preventivo.id, mascota,
          () => abrirHoja(pasoAvisar, { tipo: 'preventivo', id: preventivo.id })),
        botonFila('Registrar venta', 'boton-suave', 'venta-' + preventivo.id, mascota,
          () => abrirHoja(pasoVenta, repetirVenta({ mascotaId: mascota.id }, preventivo)))
      ])), preventivo.id);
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
    if (!estado.borrador) ui.sobreturno = false;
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
    if (!estado.borrador) permisoTurno.elegir('');
    revisarPermisoTurno();
  }

  function dibujarHorasFormulario(elegida) {
    const fecha = $('t-fecha').value;
    $('t-fecha-larga').textContent = fecha ? mayuscula(Core.fechaLarga(fecha)) : '';
    $('t-hoy').setAttribute('aria-pressed', String(fecha === hoy()));
    $('t-manana').setAttribute('aria-pressed', String(fecha === manana()));
    $('opciones-hora').hidden = ui.sobreturno;
    $('t-hora').hidden = !ui.sobreturno;
    $('titulo-horas').textContent = ui.sobreturno ? 'Hora del sobreturno o la urgencia' : 'Horarios libres';
    $('t-sobreturno').textContent = ui.sobreturno ? 'Elegir un horario libre' : 'Sobreturno o urgencia';
    if (ui.sobreturno && $('t-hora').value !== (elegida || '')) $('t-hora').value = elegida || '';
    dibujarHoras($('opciones-hora'), 'hora', fecha, elegida);
  }

  function alternarSobreturno() {
    ui.sobreturno = !ui.sobreturno;
    // Una urgencia suele ser para ahora.
    dibujarHorasFormulario(ui.sobreturno && $('t-fecha').value === hoy() ? horaActual() : '');
    mostrarError('hora', '');
    guardarBorrador();
    controlDe('hora').focus();
  }

  // Lo que recibe el foco de cada dato.
  function controlDe(campo) {
    if (campo === 'hora' && ui.sobreturno) return $('t-hora');
    return ['hora', 'motivo'].includes(campo) ? document.querySelector('input[name="' + campo + '"]') || $('t-fecha') : $('t-' + campo);
  }

  // Pregunta por el permiso cuando ya se sabe a qué número se va a escribir y no se le preguntó antes.
  let permisoTurno = null;
  const revisarPermisoTurno = () => permisoTurno.actualizar(mascotaElegida ? mascotaDe(mascotaElegida).telefono : $('t-telefono').value);

  function preguntaPermiso(nombre) {
    const campo = campoOpciones(nombre, '¿Acepta recibir avisos por WhatsApp?', [['acepta', 'Sí, acepta'], ['baja', 'No quiere']], '');
    campo.bloque.hidden = true;
    return {
      ...campo,
      elegir: (valor) => { for (const boton of campo.bloque.querySelectorAll('input')) boton.checked = boton.value === valor; },
      actualizar: (telefono) => { campo.bloque.hidden = !faltaPermiso(telefono); },
      leer: () => ({ exigePermiso: enProduccion(), ...(!campo.bloque.hidden && campo.valor() && { permiso: campo.valor() }) })
    };
  }

  // Si llegó un cambio que ocupa o libera horarios, se ve sin perder lo elegido ni el foco.
  function actualizarHorasFormulario() {
    const fecha = $('t-fecha').value;
    const puestas = [...document.querySelectorAll('input[name="hora"]')].map((campo) => campo.value);
    if (!fecha || ui.sobreturno || iguales(puestas, Core.horariosLibres(estado, fecha, new Date()))) return;
    const conFoco = document.activeElement.name === 'hora' && document.activeElement.value;
    dibujarHorasFormulario(valorElegido('hora'));
    const mismo = conFoco && [...document.querySelectorAll('input[name="hora"]')].find((campo) => campo.value === conFoco);
    if (mismo) mismo.focus({ preventScroll: true });
  }

  function dibujarHoras(lugar, nombre, fecha, elegida) {
    const libres = fecha ? Core.horariosLibres(estado, fecha, new Date()) : [];
    if (!libres.length) {
      lugar.replaceChildren(h('p', { class: 'ayuda' }, !fecha ? 'Elegí un día para ver los horarios.'
        : seAtiende(fecha) ? 'No quedan horarios ese día. Probá con otro.' : 'Ese día no se atiende. Probá con otro.'));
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
      hora: ui.sobreturno ? $('t-hora').value : valorElegido('hora')
    };
  }

  function guardarBorrador() {
    estado = { ...estado, borrador: leerFormulario() };
    $('limpiar-turno').hidden = false;
    guardar();
  }

  function elegirDiaFormulario(fecha) {
    $('t-fecha').value = fecha;
    dibujarHorasFormulario(leerFormulario().hora);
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
    ui.sobreturno = false;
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
    if (!lugar) return; // el permiso lleva su propio error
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

  function mostrarErrores({ permiso, ...errores }) {
    limpiarErrores();
    permisoTurno.fallar(permiso);
    // Con una mascota ya elegida, sus campos están ocultos: el error va arriba.
    const ocultos = mascotaElegida ? ['dueno', 'telefono', 'mascota'] : [];
    const visibles = CAMPOS.filter((campo) => errores[campo] && !ocultos.includes(campo));
    const resto = Object.keys(errores).filter((campo) => !visibles.includes(campo));

    for (const campo of visibles) {
      mostrarError(campo, errores[campo]);
      animar(campo === 'motivo' || (campo === 'hora' && !ui.sobreturno) ? $('opciones-' + campo) : $('t-' + campo), 'sacudida');
    }
    if (resto.length) mostrarError('general', resto.map((campo) => errores[campo]).join(' '));

    const primero = visibles[0];
    if (primero) controlDe(primero).focus();
  }

  // Enter lleva al próximo dato que falta; con todo completo, guarda.
  function alApretarEnter(evento) {
    if (evento.key !== 'Enter' || evento.isComposing || !evento.target.matches('input')) return;
    const datos = { ...leerFormulario(), 'hora-libre': '' };
    const orden = mascotaElegida ? ['fecha', 'hora', 'motivo'] : CAMPOS;
    const actual = orden.indexOf(evento.target.name === 'hora-libre' ? 'hora' : evento.target.name);
    const siguiente = [...orden.slice(actual + 1), ...orden.slice(0, actual)].find((campo) => !datos[campo].trim());
    if (!siguiente) return;
    evento.preventDefault();
    controlDe(siguiente).focus();
  }

  function guardarTurno(evento) {
    evento.preventDefault();
    const datos = leerFormulario();
    if (mascotaElegida) {
      const mascota = mascotaDe(mascotaElegida);
      Object.assign(datos, { dueno: mascota.dueno, telefono: mascota.telefono, mascota: mascota.nombre });
    }
    intentarTurno({ ...datos, sobreturno: ui.sobreturno, ...permisoTurno.leer() });
  }

  function intentarTurno(datos) {
    const resultado = Core.crearTurno(estado, datos, new Date());
    if (!resultado.ok && soloParecida(resultado)) {
      abrirHoja(pasoParecida, resultado.parecida, datos.telefono, (extra) => intentarTurno({ ...datos, ...extra }));
      return;
    }
    if (!resultado.ok) {
      cerrarHoja();
      if (resultado.errores.hora) dibujarHorasFormulario(datos.hora);
      mostrarErrores(resultado.errores);
      return;
    }
    ui.fecha = datos.fecha;
    marcarRecien(resultado.turnoId);
    const turno = resultado.estado.turnos.find((t) => t.id === resultado.turnoId);
    const solo = puedeSalirSolo(resultado.estado.mascotas.find((m) => m.id === turno.mascotaId));
    cambiar({ ...resultado.estado, borrador: null }, 'Turno guardado.', true, solo);
    irA('agenda');
    const aviso = { tipo: 'turno', id: resultado.turnoId, recien: true };
    if (solo && turno.estado === 'pendiente') return seguirConAviso(aviso, 'Turno guardado.');
    // Una urgencia que ya llegó, o alguien que no quiere avisos: no hay nada para mandar.
    if (turno.estado !== 'pendiente' || pidioBaja(mascotaDe(turno.mascotaId))) {
      cerrarHoja();
      mostrarFila(resultado.turnoId, true);
      return mostrarAviso('Turno guardado.' + sinRespaldo(), true);
    }
    ui.centrar = resultado.turnoId;
    pasoAvisar(aviso);
  }

  // Hay una mascota con el mismo nombre y dueño, pero otro teléfono: puede ser que lo haya cambiado.
  const soloParecida = ({ parecida, errores }) => Boolean(parecida) && Object.keys(errores).length === 1;

  function pasoParecida(id, telefono, seguir, volver) {
    const mascota = mascotaDe(id);
    mostrarPaso({ titulo: '¿Es la misma mascota?', detalle: mascota.nombre + ' · ' + mascota.dueno, volver },
      h('p', {}, 'Ya está cargada con el ' + mascota.telefono + '. Ahora escribiste ' + telefono.trim() + '.'),
      boton('Sí, cambió el teléfono', 'boton-principal boton-ancho', () => seguir({ mascotaId: id })),
      boton('No, es otra mascota', 'boton-suave boton-ancho', () => seguir({ esOtra: true })));
  }

  /* ---------- Hoja (diálogo) ---------- */

  function abrirHoja(paso, ...datos) {
    abridor = ultimoTocado;
    ui.centrar = null;
    ocultarAviso(); // un aviso viejo taparía la hoja
    paso(...datos);
  }

  function cerrarHoja() {
    if ($('hoja').open) {
      cerroHoja = performance.now();
      $('hoja').close();
    }
    ubicarAviso();
  }

  let haciaAtras = false; // el paso que se dibuja viene de tocar "Volver"
  let relojHoja = null;

  // Dibuja un paso dentro de la hoja. Todos llevan título y botón de cierre.
  // hojaUsa: ids de los que habla la hoja abierta, o null si no se sabe. rehacer: cómo volver a armarla si cambiaron.
  let hojaUsa = null;
  let rehacer = null;

  function mostrarPaso({ titulo, detalle, volver, foco, usa = null }, ...contenido) {
    const hoja = $('hoja');
    hojaUsa = usa;
    rehacer = null;
    const otroPaso = hoja.open && $('hoja-titulo') && $('hoja-titulo').textContent !== titulo;
    $('hoja-cuerpo').replaceChildren(
      h('div', { class: 'hoja-cabecera' },
        volver && h('button', { type: 'button', class: 'boton-icono', 'aria-label': 'Volver', onclick: () => { haciaAtras = true; volver(); haciaAtras = false; } }, icono('anterior')),
        h('div', { class: 'hoja-titulos' },
          h('h2', { id: 'hoja-titulo', tabindex: '-1' }, titulo),
          detalle && h('p', { class: 'hoja-detalle' }, detalle)),
        h('button', { type: 'button', class: 'boton-icono', 'aria-label': 'Cerrar', onclick: cerrarHoja }, icono('cerrar'))),
      ...contenido.flat().filter(Boolean));
    if (otroPaso) animar($('hoja-cuerpo'), haciaAtras ? 'entra-atras' : 'entra-adelante');
    if (!hoja.open) {
      $('hoja-cuerpo').classList.remove('entra-adelante', 'entra-atras');
      hoja.inert = false;
      hoja.classList.add('abriendo');
      clearTimeout(relojHoja);
      relojHoja = setTimeout(() => hoja.classList.remove('abriendo'), duracion('--sheet-open-dur'));
      hoja.showModal();
    }
    ubicarAviso();
    hoja.style.scrollPaddingBottom = '';
    hoja.scrollTop = 0;
    (foco || $('hoja-titulo')).focus();
  }

  function alCerrarHoja() {
    ubicarAviso();
    if ($('hoja').open) return; // ya se abrió otro paso
    $('hoja').inert = true; // mientras termina de irse no recibe el foco
    if (ui.centrar) {
      const id = ui.centrar;
      ui.centrar = null;
      if (mostrarFila(id)) return;
    }
    if (abridor && enfocarClave(abridor)) return;
    const activo = document.activeElement;
    if (activo && activo !== document.body && seUsa(activo)) return;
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
        animar(control, 'sacudida');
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
    if (destino.motivo === 'baja') {
      return pasoSinAviso(mascota, 'Pidió no recibir avisos por WhatsApp.',
        boton('Volvió a aceptar', 'boton-suave boton-ancho', () => { if (anotarPermiso(mascota, 'acepta')) pasoAvisar(aviso); }));
    }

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
      faltaPermiso(mascota.telefono) && h('div', { class: 'nota-dia' },
        h('p', {}, 'Todavía no le preguntaron si acepta avisos.'),
        boton('Ya aceptó', 'boton-texto', () => { if (anotarPermiso(mascota, 'acepta')) pasoAvisar(aviso); })),
      red && aviso.id && h('div', { 'data-envio': aviso.tipo + ':' + aviso.id, 'data-nota': true, class: 'nota-envio' }, notaEnvio(aviso.tipo, aviso.id)),
      h('div', { class: 'chat' }, h('p', { class: 'chat-globo' }, mensaje)),
      enlace,
      boton([icono('copiar'), 'Copiar mensaje'], 'boton-suave boton-ancho', copiar),
      copiado, aMano, pregunta);
    const huella = () => JSON.stringify([aviso.id && itemDe(aviso.tipo, aviso.id) && datosDelAviso(aviso).mensaje, Core.telefonoDestino(estado, mascota.id)]);
    rehacer = { huella, previa: huella(), hacer: () => pasoAvisar(aviso) };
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

  const anotarPermiso = (mascota, valor) => aplicar(Core.registrarPermiso(estado, mascota.telefono, valor, 'mostrador', new Date()),
    valor === 'acepta' ? 'Anotado: acepta avisos.' : 'Anotado: no se le manda nada más.');

  function pasoSinAviso(mascota, texto, ...otros) {
    mostrarPaso({ titulo: 'No hay aviso para mandar', detalle: mascota.nombre + ' · ' + mascota.dueno },
      h('p', {}, texto),
      ...otros,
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

    mostrarPaso({ titulo: esPregunta ? 'Anotá la pregunta' : 'Llega tarde', detalle: mascota.nombre + ' · ' + mascota.dueno, volver, foco: control, usa: [turnoId, mascota.id] },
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
      (!mascota.activa || pidioBaja(mascota)) && etiqueta('silencio', 'No recibe avisos', 'cancelado'),
      mascota.activa && [
        boton('Dar turno', 'boton-principal boton-ancho', () => darTurno({ mascotaId })),
        h('div', { class: 'botones-par' },
          boton('Registrar vacuna', 'boton-suave', () => pasoVacuna({ mascotaId, desdePerfil: true }, aqui)),
          boton('Registrar venta', 'boton-suave', () => pasoVenta(conUltimaVenta({ mascotaId, desdePerfil: true }), aqui)))
      ],
      proximoRecordatorio(vigentes),
      grupoPerfil('Antiparasitarios', ventas, 'Sin ventas registradas.', (venta) => {
        const vigente = vigentes.find((p) => p.id === venta.id);
        return [
          h('p', { class: 'dato-titulo' }, nombreProducto(venta)),
          h('p', { class: 'turno-detalle' }, textoPlazo(venta)),
          h('div', { class: 'turno-estado', 'data-envio': vigente && 'preventivo:' + venta.id }, vigente ? etiquetasAntiparasitario(vigente) : etiqueta('historial', 'Historial', 'cancelado')),
          corregirRegistro(venta, aqui)
        ];
      }),
      grupoPerfil('Vacunas', vacunas, 'Sin vacunas registradas.', (vacuna) => [
        h('p', { class: 'dato-titulo' }, nombreProducto(vacuna)),
        h('p', { class: 'turno-detalle' }, (vacuna.venta ? 'Aplicada el ' + conAnio(vacuna.venta) + '. ' : '') + 'Próxima: ' + conAnio(vacuna.vence)),
        h('div', { class: 'turno-estado', 'data-envio': vacuna.vigente && 'preventivo:' + vacuna.id },
          vacuna.vigente ? etiquetasVacuna(vacuna) : etiqueta('historial', 'Historial', 'cancelado')),
        corregirRegistro(vacuna, aqui)
      ]),
      grupoPerfil('Turnos', turnos, 'Sin turnos.', (turno) => [
        h('p', { class: 'dato-titulo' }, mayuscula(diaHablado(turno.fecha)) + ' a las ' + turno.hora),
        h('p', { class: 'turno-detalle' }, turno.motivo),
        // En un turno que ya pasó, "Sin avisar" o "Avisado" no dicen nada útil.
        (!yaPaso(turno.fecha, turno.hora) || turno.estado === 'cancelado' || 'asistio' in turno) && h('div', { class: 'turno-estado', 'data-envio': 'turno:' + turno.id }, etiquetasTurno(turno))
      ]),
      enProduccion() && historialViejo(mascota),
      h('div', { class: 'perfil-otras' },
        boton('Ver cliente', 'boton-texto', () => pasoCliente(mascotaId, aqui)),
        !mascota.ejemplo && boton('Editar datos', 'boton-texto', () => pasoEditar(mascotaId, aqui)),
        !mascota.activa && boton('Fue un error: reactivar', 'boton-texto', () => { if (aplicar(Core.reactivarMascota(estado, mascotaId), 'Volvió a estar activa.')) aqui(); })),
      mascota.activa && h('div', { class: 'perfil-otras' },
        mascota.telefonoMal
          ? [boton('Corregir teléfono', 'boton-texto', () => pasoDatos({ volver: aqui }, mascota, { telefono: true, soloCorregir: true })),
            boton('El número era correcto', 'boton-texto', () => { if (aplicar(Core.desmarcarTelefono(estado, mascotaId), 'Sacamos la marca del teléfono.')) aqui(); })]
          : (mascota.ejemplo ? estado.telefonoPrueba : mascota.telefono)
            && boton('Número equivocado', 'boton-texto', () => marcarTelefonoMal(mascota, aqui)),
        boton('La mascota falleció', 'boton-texto', () => pasoFallecio(mascota, aqui, () => registrarFallecimiento(mascota)))));
  }

  const conAnio = (fecha) => diaYMes(fecha) + ' de ' + fecha.slice(0, 4);

  // Cada venta o vacuna se puede sacar si se cargó mal, o dejar de avisar si ya no corresponde.
  function corregirRegistro(registro, volver) {
    if (!registro.vigente && !registro.venta) return null;
    return h('button', { type: 'button', class: 'boton boton-texto registro-corregir', onclick: () => pasoRegistro(registro, volver) },
      'Corregir', h('span', { class: 'solo-lector' }, ', ' + nombreProducto(registro)));
  }

  function pasoRegistro(registro, volver) {
    const esVacuna = registro.tipo === 'vacuna';
    const hacer = (resultado, texto) => () => { if (aplicar(resultado(), texto)) volver(); };
    mostrarPaso({ titulo: nombreProducto(registro), detalle: mascotaDe(registro.mascotaId).nombre + (registro.venta ? ' · ' + conAnio(registro.venta) : ''), volver },
      registro.vigente && [
        h('p', {}, 'Si ya no corresponde, queda en el historial y no se avisa más.'),
        boton('Ya no corresponde', 'boton-principal boton-ancho', hacer(() => Core.descartarPreventivo(estado, registro.id), 'Pasó al historial.'))
      ],
      registro.venta && [
        h('p', {}, 'Si se cargó por error, se borra' + (registro.vigente ? ' y vuelve a valer la anterior, si había.' : '.')),
        boton(esVacuna ? 'Borrar esta vacuna' : 'Borrar esta venta', 'boton-suave boton-ancho', hacer(() => Core.anularPreventivo(estado, registro.id), esVacuna ? 'Vacuna borrada.' : 'Venta borrada.'))
      ]);
  }

  // Lo de hace más de un año no viaja con la agenda: se pide cuando hace falta.
  function historialViejo(mascota) {
    const lugar = h('div', { class: 'perfil-otras' });
    lugar.append(boton('Ver lo de hace más de un año', 'boton-texto', async (evento) => {
      evento.currentTarget.disabled = true;
      const { turnos, preventivos } = await pedirHistorial(mascota.id);
      lugar.replaceChildren(grupoPerfil('Hace más de un año', [
        ...turnos.map((t) => ({ fecha: t.fecha, texto: t.motivo + (t.estado === 'cancelado' ? ' (cancelado)' : t.asistio === false ? ' (faltó)' : '') })),
        ...preventivos.map((p) => ({ fecha: p.venta || p.vence, texto: nombreProducto(p) }))
      ].sort((a, b) => (a.fecha < b.fecha ? 1 : -1)), turnos.error || 'No hay nada más.', (x) => [
        h('p', { class: 'dato-titulo' }, conAnio(x.fecha)), h('p', { class: 'turno-detalle' }, x.texto)
      ]));
    }));
    return lugar;
  }

  async function pedirHistorial(id) {
    try {
      const { codigo, datos } = await pedir({}, '/api/historial?mascota=' + encodeURIComponent(id));
      if (codigo === 200) return datos;
    } catch (error) { /* se dice abajo */ }
    return { turnos: Object.assign([], { error: 'No se pudo consultar. Probá de nuevo.' }), preventivos: [] };
  }

  function marcarTelefonoMal(mascota, volver) {
    const resultado = Core.marcarTelefonoMal(estado, mascota.id, new Date());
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
    const permiso = preguntaPermiso('v-permiso');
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

    const guardarVenta = (evento, extra = {}) => {
      if (evento) evento.preventDefault();
      const datos = { ...leer(), ...permiso.leer(), ...extra };
      const resultado = Core.registrarVenta(estado, datos, new Date());
      if (!resultado.ok && soloParecida(resultado)) {
        return pasoParecida(resultado.parecida, datos.telefono, (cual) => guardarVenta(null, cual), () => pasoVenta(datos, volver));
      }
      if (!resultado.ok) {
        const errores = resultado.errores;
        // De abajo hacia arriba: el foco queda en el primer error que se ve.
        permiso.fallar(errores.permiso);
        fecha.fallar(errores.fecha);
        meses.fallar(errores.meses);
        tipo.fallar(errores.tipo);
        quien.fallar(errores);
        mostrarPrimerError(formulario);
        return;
      }
      marcarRecien(resultado.preventivoId);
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
      quien.bloque, tipo.bloque, meses.bloque, producto.bloque, fecha.bloque, permiso.bloque, pie);
    const actualizar = () => {
      permiso.actualizar(quien.leer().telefono);
      const textos = resumenVenta(leer());
      if (textos.join() === resumen.dataset.textos) return; // no repetirlo al lector de pantalla
      resumen.dataset.textos = textos.join();
      resumen.replaceChildren(...textos.map((texto) => h('p', {}, texto)));
    };
    formulario.addEventListener('input', actualizar);
    formulario.addEventListener('change', actualizar);

    // En el celular no se abre el teclado de entrada: taparía las sugerencias.
    const conTeclado = window.matchMedia('(pointer: fine)').matches;
    mostrarPaso({ titulo: 'Registrar venta', volver, foco: elegida ? tipo.control() : (venta.nueva || conTeclado) ? quien.control : null, usa: [venta.mascotaId] }, formulario);
    actualizar();
    cuidarPie(pie);
  }

  function mostrarPrimerError(formulario) {
    const error = formulario.querySelector('.error:not([hidden])');
    if (error) (error.closest('.campo') || error).scrollIntoView({ block: 'center' });
  }

  /* ---------- Registrar vacuna aplicada ---------- */

  const VACUNAS = { perro: ['Antirrábica', 'Quíntuple', 'Séxtuple', 'Tos de las perreras'], gato: ['Antirrábica', 'Triple felina', 'Leucemia felina'] };

  // vacuna: lo cargado hasta ahora, como en pasoVenta.
  function pasoVacuna(vacuna, volver) {
    const elegida = vacuna.mascotaId ? mascotaDe(vacuna.mascotaId) : null;
    const seguirCon = (cambios) => pasoVacuna({ ...leer(), ...cambios }, volver);
    const quien = elegida ? quienElegida(elegida, () => seguirCon({ mascotaId: null, buscar: '' }))
      : vacuna.nueva ? quienNueva(vacuna, () => seguirCon({ nueva: false }))
        : quienBuscar(vacuna, (mascotaId) => seguirCon({ mascotaId }), (nombre) => seguirCon({ nueva: true, mascota: nombre }));

    const comunes = VACUNAS[elegida && elegida.especie] || [...new Set([...VACUNAS.perro, ...VACUNAS.gato])];
    const producto = campoHoja({ id: 'c-producto', etiqueta: 'Vacuna', type: 'text', maxlength: '60', enterkeyhint: 'next', value: vacuna.producto || '' });
    const sugeridas = h('div', { class: 'opciones' }, comunes.map((nombre) =>
      boton(nombre, 'boton-suave', () => { producto.control.value = nombre; producto.fallar(''); })));
    const fecha = campoHoja({ id: 'c-fecha', etiqueta: 'Aplicada el', type: 'date', max: hoy(), value: vacuna.fecha || hoy() });
    const vence = campoHoja({ id: 'c-vence', etiqueta: 'Próxima dosis', type: 'date', min: hoy(), value: vacuna.vence || Core.sumarMeses(vacuna.fecha || hoy(), 12) });
    const cuando = h('p', { class: 'ayuda', role: 'status' });
    const permiso = preguntaPermiso('c-permiso');
    const desde = () => fecha.control.value || hoy();
    const poner = (calcular) => () => { vence.control.value = calcular(desde()); vence.fallar(''); actualizar(); };

    function leer() {
      return { ...vacuna, ...quien.leer(), producto: producto.control.value.trim(), fecha: fecha.control.value, vence: vence.control.value };
    }

    const guardarVacuna = (evento, extra = {}) => {
      if (evento) evento.preventDefault();
      const datos = { ...leer(), ...permiso.leer(), ...extra };
      const resultado = Core.registrarVacuna(estado, datos, new Date());
      if (!resultado.ok && soloParecida(resultado)) {
        return pasoParecida(resultado.parecida, datos.telefono, (cual) => guardarVacuna(null, cual), () => pasoVacuna(datos, volver));
      }
      if (!resultado.ok) {
        const { errores } = resultado;
        permiso.fallar(errores.permiso);
        vence.fallar(errores.vence);
        fecha.fallar(errores.fecha);
        producto.fallar(errores.producto);
        quien.fallar(errores);
        mostrarPrimerError(formulario);
        return;
      }
      marcarRecien(resultado.preventivoId);
      if (!vacuna.desdePerfil) cerrarHoja();
      const proxima = estado.preventivos.length < resultado.estado.preventivos.length && resultado.vigente;
      cambiar(resultado.estado, proxima ? 'Vacuna registrada. Próxima: ' + conAnio(datos.vence) + '.' : 'Guardada en el historial.');
      if (vacuna.desdePerfil) volver();
    };

    const formulario = h('form', { novalidate: true, onsubmit: guardarVacuna },
      quien.bloque,
      h('div', { class: 'campo-con-sugeridas' }, producto.bloque, sugeridas),
      fecha.bloque,
      h('div', { class: 'campo-con-sugeridas' }, vence.bloque,
        h('div', { class: 'opciones' },
          boton('En 21 días', 'boton-suave', poner((dia) => Core.sumarDias(dia, 21))),
          boton('En 1 año', 'boton-suave', poner((dia) => Core.sumarMeses(dia, 12)))),
        cuando),
      permiso.bloque,
      h('button', { type: 'submit', class: 'boton boton-principal boton-ancho' }, 'Guardar vacuna'));

    function actualizar() {
      permiso.actualizar(quien.leer().telefono);
      const dia = vence.control.value;
      const texto = dia && dia > hoy() ? 'Toca avisar el ' + conAnio(Core.sumarDias(dia, -Core.DIAS_ANTES_VACUNA)) + ', una semana antes.' : '';
      if (cuando.textContent !== texto) cuando.textContent = texto;
    }
    formulario.addEventListener('input', actualizar);
    formulario.addEventListener('change', actualizar);

    const conTeclado = window.matchMedia('(pointer: fine)').matches;
    mostrarPaso({ titulo: 'Registrar vacuna aplicada', volver, foco: elegida ? producto.control : vacuna.nueva || conTeclado ? quien.control : null, usa: [vacuna.mascotaId] }, formulario);
    actualizar();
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

  const ESPECIES = [['perro', 'Perro'], ['gato', 'Gato'], ['otro', 'Otra']];

  function quienNueva(venta, alBuscar) {
    const mascota = campoHoja({ id: 'v-mascota', etiqueta: 'Mascota', type: 'text', maxlength: '40', autocapitalize: 'words', enterkeyhint: 'next', value: venta.mascota || '' });
    const dueno = campoHoja({ id: 'v-dueno', etiqueta: 'Dueño o dueña', type: 'text', maxlength: '60', autocapitalize: 'words', enterkeyhint: 'next', value: venta.dueno || '' });
    const telefono = campoHoja({ id: 'v-telefono', etiqueta: 'Teléfono', type: 'tel', inputmode: 'tel', maxlength: '30', placeholder: '11 5555-1234', enterkeyhint: 'next', value: venta.telefono || '' });
    const especie = campoOpciones('v-especie', 'Especie', ESPECIES, venta.especie || '');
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
        mascota.bloque, especie.bloque, dueno.bloque, telefono.bloque,
        alBuscar && boton('Buscar una ya cargada', 'boton-texto', alBuscar)),
      control: mascota.control.value ? dueno.control : mascota.control,
      leer: () => ({ mascota: mascota.control.value, especie: especie.valor() || 'otro', dueno: dueno.control.value, telefono: telefono.control.value }),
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
      if (texto) {
        animar(bloque.querySelector('.opciones'), 'sacudida');
        control().focus();
      }
    };
    bloque.addEventListener('change', () => fallar(''));
    return { bloque, control, fallar, valor: () => (bloque.querySelector('input:checked') || { value: '' }).value };
  }

  /* ---------- Ajustes ---------- */

  function pasoAjustes() {
    if (enProduccion()) return pasoAjustesProduccion();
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

    mostrarPaso({ titulo: 'Ajustes de la demo', usa: [] },
      red && red.envio.modo === 'meta' && red.envio.respuestas === false
        && h('p', { class: 'nota-dia' }, 'Acá no se ve si un mensaje se entregó, se leyó o falló después de salir, ni lo que contesta el cliente. Anotalo con Registrar respuesta.'),
      !guardaBien && h('p', { class: 'nota-dia' }, 'Este navegador no guarda los datos: se pierden al cerrar la página.'),
      h('form', { novalidate: true, onsubmit: guardarAjustes }, local.bloque, telefono.bloque,
        h('button', { type: 'submit', class: 'boton boton-principal boton-ancho' }, 'Guardar')),
      boton('Días y horarios de atención', 'boton-suave boton-ancho', () => pasoHorario(pasoAjustes)),
      h('div', { class: 'reiniciar' },
        h('p', {}, 'Volvé a los datos de ejemplo antes de la próxima visita.'),
        boton('Reiniciar demo', 'boton-suave boton-ancho', () => pasoReiniciar(pasoAjustes))));
  }

  function pasoAjustesProduccion() {
    const local = campoHoja({ id: 'a-local', etiqueta: 'Nombre de la veterinaria', type: 'text', maxlength: '60', value: faltaLocal() ? '' : estado.local, ayuda: 'Aparece arriba y en los mensajes.' });
    const guardarNombre = (evento) => {
      evento.preventDefault();
      const nombre = local.control.value.trim();
      local.fallar(nombre ? '' : 'Escribí el nombre de la veterinaria.');
      if (!nombre) return;
      cerrarHoja();
      cambiar({ ...estado, local: nombre }, 'Nombre guardado.');
    };
    const { copia, usuario } = red.programa;
    mostrarPaso({ titulo: 'Ajustes', usa: [] },
      red.envio.modo === 'meta' && red.envio.respuestas === false
        && h('p', { class: 'nota-dia' }, 'Acá no se ve si un mensaje se entregó, se leyó o falló después de salir, ni lo que contesta el cliente. Anotalo con Registrar respuesta.'),
      h('form', { novalidate: true, onsubmit: guardarNombre }, local.bloque,
        h('button', { type: 'submit', class: 'boton boton-principal boton-ancho' }, 'Guardar nombre')),
      boton('Días y horarios de atención', 'boton-suave boton-ancho', () => pasoHorario(pasoAjustes)),
      h('section', { class: 'perfil-grupo' },
        h('h3', {}, 'Copias de seguridad'),
        h('p', { class: 'turno-detalle' + (copia && copia.problema ? ' urgente' : '') }, !copia ? 'Todavía no se hizo ninguna.'
          : copia.problema || (copia.afuera ? 'La de hoy está hecha, también fuera de esta computadora.' : 'La de hoy está hecha, pero solo en esta computadora: si se rompe, se pierde. Pedile a quien instaló el programa que configure la externa.'))),
      h('section', { class: 'perfil-grupo' },
        h('h3', {}, 'Tu usuario'),
        h('p', { class: 'turno-detalle' }, 'Entraste como ' + usuario + '.'),
        h('div', { class: 'botones-par ajustes-usuario' },
          boton('Cambiar contraseña', 'boton-suave', () => pasoClave(pasoAjustes)),
          boton('Salir', 'boton-suave', salir))));
  }

  function pasoClave(volver) {
    const campo = (id, nombre, autocompletar, ayuda) => campoHoja({ id, etiqueta: nombre, type: 'password', maxlength: '200', autocomplete: autocompletar, ayuda });
    const actual = campo('k-actual', 'Contraseña actual', 'current-password');
    const nueva = campo('k-nueva', 'Contraseña nueva', 'new-password', 'Al menos 10 caracteres. Varias palabras sueltas sirven y se recuerdan mejor.');
    const guardarClave = async (evento) => {
      evento.preventDefault();
      actual.fallar('');
      nueva.fallar('');
      try {
        const { codigo, datos } = await mandar('/api/clave', { actual: actual.control.value, nueva: nueva.control.value });
        if (codigo === 200) {
          cerrarHoja();
          return mostrarAviso('Contraseña cambiada. Se cerraron tus otras sesiones.', false);
        }
        const texto = (datos && datos.error) || 'No se pudo cambiar. Probá de nuevo.';
        (/actual|intentos/.test(texto) ? actual : nueva).fallar(texto);
      } catch (error) {
        nueva.fallar('No hay conexión. Probá de nuevo.');
      }
    };
    mostrarPaso({ titulo: 'Cambiar contraseña', detalle: red.programa.usuario, volver, foco: actual.control, usa: [] },
      h('form', { novalidate: true, onsubmit: guardarClave }, actual.bloque, nueva.bloque,
        h('button', { type: 'submit', class: 'boton boton-principal boton-ancho' }, 'Cambiar')));
  }

  async function salir() {
    if (faltaGuardar()) await sincronizar();
    if (faltaGuardar()) return mostrarAviso('Hay cambios sin guardar. Esperá a que vuelva la conexión y salí de nuevo.', false);
    try {
      await mandar('/api/salir', {});
      sessionStorage.removeItem(CLAVE_BORRADOR); // no queda nada de la agenda en este navegador
      sessionStorage.removeItem(CLAVE_SIN_GUARDAR);
      location.replace('/entrar.html');
    } catch (error) {
      mostrarAviso('No se pudo salir. Probá de nuevo.', false);
    }
  }

  /* ---------- Días y horarios ---------- */

  const SEMANA = [[1, 'Lunes'], [2, 'Martes'], [3, 'Miércoles'], [4, 'Jueves'], [5, 'Viernes'], [6, 'Sábado'], [0, 'Domingo']];

  function pasoHorario(volver) {
    // Sin configurar, la agenda atiende todos los días de 9 a 19.
    const actual = estado.horario || { paso: 30, dias: Array(7).fill([['09:00', '19:00']]), feriados: [] };
    const paso = campoOpciones('h-paso', 'Un turno cada', Core.PASOS.map((n) => [String(n), n + ' min']), String(actual.paso));
    const error = h('p', { class: 'error', role: 'alert', hidden: true });
    const hora = (dia, cual, valor) => h('input', { type: 'time', 'aria-label': dia + ', ' + cual, value: valor || '' });

    const filas = SEMANA.map(([numero, nombre]) => {
      const [una = [], otra = []] = actual.dias[numero];
      const horas = [hora(nombre, 'desde', una[0]), hora(nombre, 'hasta', una[1]), hora(nombre, 'vuelve a abrir', otra[0]), hora(nombre, 'cierra', otra[1])];
      return {
        numero, horas,
        leer: () => [[horas[0].value, horas[1].value], [horas[2].value, horas[3].value]].filter((franja) => franja.some(Boolean)),
        bloque: h('div', { class: 'horario-dia' }, h('p', { class: 'dato-titulo' }, nombre),
          h('div', { class: 'horario-horas' }, horas[0], h('span', {}, 'a'), horas[1]),
          h('div', { class: 'horario-horas' }, horas[2], h('span', {}, 'a'), horas[3]))
      };
    });
    const copiarLunes = () => {
      for (const fila of filas.slice(1, 5)) fila.horas.forEach((campo, i) => { campo.value = filas[0].horas[i].value; });
    };

    let feriados = actual.feriados.filter((dia) => dia >= hoy());
    const listaFeriados = h('ul', { class: 'feriados' });
    const nuevo = campoHoja({ id: 'h-feriado', etiqueta: 'Feriados y días cerrados', type: 'date', min: hoy() });
    const dibujarFeriados = () => listaFeriados.replaceChildren(...feriados.map((dia) => h('li', {}, mayuscula(Core.fechaLarga(dia)),
      h('button', { type: 'button', class: 'boton boton-texto', onclick: () => { feriados = feriados.filter((x) => x !== dia); dibujarFeriados(); nuevo.control.focus(); } },
        'Sacar', h('span', { class: 'solo-lector' }, ', ' + Core.fechaLarga(dia))))));
    const agregar = () => {
      const dia = nuevo.control.value;
      nuevo.fallar(!dia ? 'Elegí el día.' : dia < hoy() ? 'Ese día ya pasó.' : '');
      if (!dia || dia < hoy()) return;
      feriados = [...new Set([...feriados, dia])].sort();
      nuevo.control.value = '';
      dibujarFeriados();
    };
    dibujarFeriados();

    const guardarHorario = (evento) => {
      evento.preventDefault();
      if (nuevo.control.value) agregar(); // eligió el día y no llegó a tocar "Agregar"
      const dias = Array(7);
      for (const fila of filas) dias[fila.numero] = fila.leer();
      const resultado = Core.guardarHorario(estado, { paso: Number(paso.valor()), dias, feriados });
      error.hidden = resultado.ok;
      error.textContent = resultado.ok ? '' : primerError(resultado.errores);
      if (!resultado.ok) return error.scrollIntoView({ block: 'center' });
      const afuera = estado.turnos.filter((t) => t.estado !== 'cancelado' && !t.sobreturno && !yaPaso(t.fecha, t.hora)
        && !Core.horariosDe(resultado.estado, t.fecha).includes(t.hora)).length;
      cerrarHoja();
      cambiar(resultado.estado, 'Horarios guardados.' + (afuera ? ' ' + plural(afuera, 'turno ya dado queda', 'turnos ya dados quedan') + ' fuera del horario nuevo: no se cambian.' : ''));
    };

    mostrarPaso({ titulo: 'Días y horarios', detalle: 'Dejá vacío lo que no atendés. El segundo renglón es para la tarde, si cortan al mediodía.', volver, usa: [] },
      h('form', { novalidate: true, onsubmit: guardarHorario },
        h('div', { class: 'horario' }, filas[0].bloque,
          boton('Copiar el lunes a martes, miércoles, jueves y viernes', 'boton-texto', copiarLunes),
          filas.slice(1).map((fila) => fila.bloque)),
        error, paso.bloque,
        h('div', { class: 'campo-con-sugeridas' }, nuevo.bloque, boton('Agregar día cerrado', 'boton-suave', agregar), listaFeriados),
        h('button', { type: 'submit', class: 'boton boton-principal boton-ancho' }, 'Guardar horarios')));
  }

  /* ---------- Clientes ---------- */

  function losClientes(texto) {
    const palabras = sinAcentos(texto).split(/\s+/).filter(Boolean);
    const digitos = texto.replace(/\D/g, '');
    const esNumero = digitos.length >= 4 && /^[\d\s()+-]+$/.test(texto.trim());
    // Las últimas ocho cifras alcanzan, aunque se escriba con 0, con 15 o con +54.
    const cola = digitos.slice(-8);
    return Core.clientes(estado).filter((cliente) => {
      if (esNumero) return (cliente.numero || cliente.telefono.replace(/\D/g, '')).includes(cola);
      const nombres = sinAcentos([cliente.dueno, ...cliente.mascotas.map((m) => m.dueno + ' ' + m.nombre)].join(' '));
      return palabras.every((palabra) => nombres.includes(palabra));
    });
  }

  function dibujarClientes() {
    const texto = $('buscar-cliente').value;
    const lista = losClientes(texto);
    const limite = ui.limites.clientes || DE_A;
    $('clientes-resumen').textContent = plural(lista.length, 'cliente', 'clientes') + (texto.trim() ? ' con esa búsqueda' : '');
    $('lista-clientes').replaceChildren(...[
      lista.length ? h('ul', {}, lista.slice(0, limite).map(filaCliente))
        : estado.mascotas.length ? vacio('No encontramos a nadie', 'Probá con el nombre de la mascota, el dueño o el teléfono.')
          : vacio('Todavía no hay clientes', 'Se cargan solos al dar un turno, o con Cliente nuevo.'),
      verMas('clientes', lista.length, limite)
    ].filter(Boolean));
  }

  function filaCliente(cliente) {
    const [primera] = cliente.mascotas;
    return h('li', { class: 'preventivo cliente', 'data-fila': 'cliente-' + cliente.id, tabindex: '-1' },
      h('div', {},
        h('p', { class: 'turno-mascota' },
          h('button', { type: 'button', class: 'nombre-mascota', 'data-foco': 'cliente-' + cliente.id, onclick: () => abrirHoja(pasoCliente, primera.id) },
            h('span', { class: 'nombre-texto' }, cliente.dueno), h('span', { class: 'solo-lector' }, ', ver cliente'), icono('siguiente'))),
        h('p', { class: 'turno-detalle' }, cliente.ejemplo ? 'Cliente de ejemplo' : cliente.telefono || 'Sin teléfono'),
        !cliente.ejemplo && h('div', { class: 'turno-estado' }, etiquetasCliente(primera))),
      h('div', { class: 'turno-acciones' }, cliente.mascotas.map((mascota) =>
        botonFila(mascota.nombre, 'boton-suave' + (mascota.activa ? '' : ' mascota-inactiva'), 'mascota-' + mascota.id, mascota, () => abrirHoja(pasoPerfil, mascota.id)))));
  }

  function etiquetasCliente(mascota) {
    return [
      mascota.telefonoMal && etiqueta('telefono', 'Teléfono para corregir', 'urgente'),
      pidioBaja(mascota) ? etiqueta('silencio', 'No recibe avisos', 'cancelado')
        : faltaPermiso(mascota.telefono) && etiqueta('pregunta', 'Falta preguntarle si acepta avisos', 'proxima')
    ].filter(Boolean);
  }

  function pasoCliente(mascotaId, volver) {
    const mascota = mascotaDe(mascotaId);
    const suyas = Core.mascotasDelCliente(estado, mascotaId);
    const aqui = () => pasoCliente(mascotaId, volver);
    const permiso = !mascota.ejemplo && (estado.permisos || []).find((p) => p.id === Core.normalizarTelefono(mascota.telefono).numero);
    const anotar = (valor) => () => { if (anotarPermiso(mascota, valor)) aqui(); };
    mostrarPaso({ titulo: mascota.dueno, detalle: mascota.ejemplo ? 'Cliente de ejemplo' : mascota.telefono, volver },
      h('section', { class: 'perfil-grupo' },
        h('h3', {}, suyas.length === 1 ? 'Su mascota' : 'Sus mascotas'),
        h('ul', {}, suyas.map((m) => h('li', {},
          nombreMascota(m, 'cliente-' + m.id, aqui),
          (m.dueno !== mascota.dueno || !m.activa) && h('p', { class: 'turno-detalle' }, [m.dueno !== mascota.dueno && m.dueno, !m.activa && 'No recibe avisos'].filter(Boolean).join(' · ')))))),
      !mascota.ejemplo && [
        boton('Agregar mascota', 'boton-suave boton-ancho', () => pasoMascotaNueva({ dueno: mascota.dueno, telefono: mascota.telefono }, aqui)),
        h('section', { class: 'perfil-grupo' },
          h('h3', {}, 'Avisos por WhatsApp'),
          h('p', { class: 'turno-detalle' }, !permiso ? 'Todavía no le preguntaron si acepta.'
            : (permiso.estado === 'acepta' ? 'Acepta recibirlos' : permiso.origen === 'whatsapp' ? 'Pidió la baja por WhatsApp' : 'No quiere recibirlos') + ', desde el ' + conAnio(permiso.cuando) + '.'),
          h('div', { class: 'botones-par ajustes-usuario' },
            (!permiso || permiso.estado === 'baja') && boton(permiso ? 'Volvió a aceptar' : 'Acepta', 'boton-suave', anotar('acepta')),
            (!permiso || permiso.estado === 'acepta') && boton('No quiere', 'boton-suave', anotar('baja')))),
        h('div', { class: 'perfil-otras' },
          boton('Editar datos', 'boton-texto', () => pasoEditar(mascotaId, aqui)),
          boton('Descargar sus datos', 'boton-texto', () => descargarDatos(suyas)),
          boton('Borrar cliente', 'boton-texto', () => pasoBorrar(mascota, suyas, aqui)))
      ]);
  }

  function pasoMascotaNueva(datos, volver) {
    const quien = quienNueva(datos, null);
    const permiso = preguntaPermiso('n-permiso');
    const listo = (resultado, texto, id) => {
      if (!aplicar(resultado, texto)) return;
      if (volver) volver();
      else pasoCliente(id);
    };
    const guardarMascota = (evento, extra = {}) => {
      if (evento) evento.preventDefault();
      const leido = { ...quien.leer(), ...permiso.leer(), ...extra };
      if (extra.mascotaId) {
        const corregido = Core.corregirTelefono(estado, extra.mascotaId, leido.telefono);
        const conPermiso = corregido.ok && leido.permiso ? Core.registrarPermiso(corregido.estado, leido.telefono, leido.permiso, 'mostrador', new Date()) : corregido;
        return listo(conPermiso, 'Teléfono corregido.', extra.mascotaId);
      }
      const resultado = Core.crearMascota(estado, leido, new Date());
      if (!resultado.ok && soloParecida(resultado)) {
        return pasoParecida(resultado.parecida, leido.telefono, (cual) => guardarMascota(null, cual), () => pasoMascotaNueva(leido, volver));
      }
      if (!resultado.ok) {
        permiso.fallar(resultado.errores.permiso);
        quien.fallar(resultado.errores);
        mostrarPrimerError(formulario);
        return;
      }
      listo(resultado, 'Mascota guardada.', resultado.mascotaId);
    };
    const formulario = h('form', { novalidate: true, onsubmit: guardarMascota }, quien.bloque, permiso.bloque,
      h('button', { type: 'submit', class: 'boton boton-principal boton-ancho' }, 'Guardar'));
    const revisar = () => permiso.actualizar(quien.leer().telefono);
    formulario.addEventListener('input', revisar);
    mostrarPaso({ titulo: datos.dueno && volver ? 'Agregar mascota' : 'Cliente nuevo', detalle: volver && datos.dueno, volver, foco: quien.control, usa: volver ? null : [] }, formulario);
    revisar();
  }

  function pasoEditar(mascotaId, volver) {
    const mascota = mascotaDe(mascotaId);
    const otras = Core.mascotasDelCliente(estado, mascotaId).length > 1;
    const campo = (id, nombre, valor, extra = {}) => campoHoja({ id, etiqueta: nombre, type: 'text', maxlength: '60', autocapitalize: 'words', value: valor, ...extra });
    const nombre = campo('e-nombre', 'Mascota', mascota.nombre, { maxlength: '40' });
    const especie = campoOpciones('e-especie', 'Especie', ESPECIES, mascota.especie);
    const dueno = campo('e-dueno', 'Dueño o dueña', mascota.dueno);
    const telefono = campo('e-telefono', 'Teléfono', mascota.telefono, { type: 'tel', inputmode: 'tel', maxlength: '30' });
    const guardarDatos = (evento) => {
      evento.preventDefault();
      const resultado = Core.editarMascota(estado, mascotaId, {
        nombre: nombre.control.value, especie: especie.valor(), dueno: dueno.control.value, telefono: telefono.control.value
      });
      const errores = resultado.errores || {};
      telefono.fallar(errores.telefono);
      dueno.fallar(errores.dueno);
      especie.fallar(errores.especie);
      nombre.fallar(errores.nombre || errores.mascota);
      if (resultado.ok && aplicar(resultado, 'Datos guardados.')) volver();
    };
    mostrarPaso({ titulo: 'Editar datos', volver, usa: [mascotaId] },
      h('form', { novalidate: true, onsubmit: guardarDatos }, nombre.bloque, especie.bloque, dueno.bloque, telefono.bloque,
        otras && h('p', { class: 'ayuda' }, 'El dueño y el teléfono cambian en todas sus mascotas.'),
        h('button', { type: 'submit', class: 'boton boton-principal boton-ancho' }, 'Guardar')));
  }

  const losDuenos = (suyas) => [...new Set(suyas.map((m) => m.dueno))].join(' y ');

  function pasoBorrar(mascota, suyas, volver) {
    // Con el mismo teléfono puede haber más de una persona: se borran todas y hay que decirlo.
    const duenos = losDuenos(suyas);
    mostrarPaso({ titulo: '¿Borrar a ' + duenos + '?', detalle: suyas.map((m) => m.nombre).join(', ') + '. ' + mascota.telefono, volver },
      h('p', {}, 'Se borran sus datos, sus mascotas, los turnos, las ventas, las vacunas y sus mensajes. No se puede deshacer.'),
      enProduccion() && h('p', { class: 'ayuda' }, 'En las copias de seguridad siguen hasta que se renueven: como mucho, un año.'),
      h('p', { class: 'ayuda' }, 'Si solo no quiere recibir mensajes, alcanza con anotar que no quiere avisos.'),
      boton('Borrar todo', 'boton-urgente boton-ancho', async () => {
        const resultado = Core.borrarCliente(estado, mascota.id);
        if (!resultado.ok) return mostrarAviso(primerError(resultado.errores), false);
        if (red) red.olvidar = true; // antes de cambiar: viaja junto con el borrado
        cambiar(resultado.estado, '', false, true);
        anterior = null; // tampoco queda en memoria
        abridor = null;
        cerrarHoja();
        enfocarTitulo();
        if (red) await sincronizar(); // recién ahí se sabe si se borraron
        mostrarAviso(red && !red.conectada ? 'Los datos de ' + duenos + ' se borran cuando vuelva la conexión. No cierres esta pestaña.'
          : 'Se borraron los datos de ' + duenos + '.', false);
      }),
      boton('Cancelar', 'boton-suave boton-ancho', volver));
  }

  // Todo lo que hay de una persona, para dárselo si lo pide.
  async function descargarDatos(suyas) {
    const [{ dueno, telefono }] = suyas;
    const permiso = (estado.permisos || []).find((p) => p.id === Core.normalizarTelefono(telefono).numero);
    const lineas = [estado.local, 'Datos de ' + losDuenos(suyas), 'Teléfono: ' + telefono,
      'Avisos por WhatsApp: ' + (permiso ? (permiso.estado === 'acepta' ? 'acepta' : 'no acepta') + ', desde el ' + conAnio(permiso.cuando) : 'sin preguntar')];
    for (const mascota of suyas) {
      const { turnos, vacunas, ventas } = Core.perfil(estado, mascota.id, new Date());
      const viejo = enProduccion() ? await pedirHistorial(mascota.id) : { turnos: [], preventivos: [] };
      if (viejo.turnos.error) return mostrarAviso('No se pudo armar el archivo. Probá de nuevo.', false);
      const preventivos = [...vacunas, ...ventas, ...viejo.preventivos];
      lineas.push('', mascota.nombre + ' (' + mascota.especie + ')' + (mascota.activa ? '' : ', inactiva'), 'Turnos:',
        ...[...turnos, ...viejo.turnos].map((t) => '  ' + conAnio(t.fecha) + ' ' + t.hora + ', ' + t.motivo + ', ' + ESTADOS[t.estado].texto.toLowerCase()
          + ('asistio' in t ? (t.asistio ? ', vino' : ', faltó') : '') + t.notas.map((n) => '. ' + n.texto).join('')),
        'Vacunas y antiparasitarios:',
        ...preventivos.map((p) => '  ' + nombreProducto(p) + (p.venta ? ', ' + conAnio(p.venta) : '') + ', próxima: ' + conAnio(p.vence)));
    }
    const direccion = URL.createObjectURL(new Blob(['\ufeff' + lineas.join('\r\n') + '\r\n'], { type: 'text/plain;charset=utf-8' }));
    h('a', { href: direccion, download: 'datos-' + (sinAcentos(dueno).replace(/[^a-z0-9]+/g, '-') || 'cliente') + '.txt' }).click();
    setTimeout(() => URL.revokeObjectURL(direccion), 60000);
    mostrarAviso('Archivo descargado.', false);
  }

  /* ---------- Reiniciar la demo ---------- */

  function pasoReiniciar(volver) {
    mostrarPaso({ titulo: '¿Reiniciar la demo?', volver, usa: [] },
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
    const { horario } = estado;
    if (red) red.deCero = true;
    anterior = null; // tampoco quedan datos viejos en memoria
    estado = Ejemplos.crear(new Date());
    // Al programa hay que decirle cuál queda: si no viene ninguno, conserva el que tenía.
    if (red && horario) estado = { ...estado, horario: { paso: 30, dias: Array(7).fill([['09:00', '19:00']]), feriados: [] } };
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
    permisoTurno = preguntaPermiso('permiso');
    $('campo-permiso').replaceChildren(permisoTurno.bloque);

    document.addEventListener('click', (evento) => {
      const boton = evento.target.closest('[data-foco]');
      ultimoTocado = boton ? boton.dataset.foco : null;
    }, true);
    document.addEventListener('animationend', limpiarAnimacion);
    document.addEventListener('animationcancel', limpiarAnimacion);
    document.addEventListener('touchstart', () => {}, { passive: true }); // sin esto, el iPhone no muestra el botón hundido
    $('saltar').addEventListener('click', (evento) => { evento.preventDefault(); $('contenido').focus(); });
    $('abrir-ajustes').addEventListener('click', () => abrirHoja(pasoAjustes));
    $('registrar-venta').addEventListener('click', () => abrirHoja(pasoVenta, {}));
    $('registrar-vacuna').addEventListener('click', () => abrirHoja(pasoVacuna, {}));
    $('cliente-nuevo').addEventListener('click', () => abrirHoja(pasoMascotaNueva, {}));
    $('buscar-cliente').addEventListener('input', () => { ui.limites.clientes = DE_A; dibujarClientes(); });
    $('t-sobreturno').addEventListener('click', alternarSobreturno);
    $('dia-anterior').addEventListener('click', () => verDia(Core.sumarDias(ui.fecha, -1)));
    $('dia-siguiente').addEventListener('click', () => verDia(Core.sumarDias(ui.fecha, 1)));
    $('dia-hoy').addEventListener('click', () => verDia(hoy()));
    $('dia-manana').addEventListener('click', () => verDia(manana()));

    $('form-turno').addEventListener('submit', guardarTurno);
    $('form-turno').addEventListener('input', (evento) => {
      if (evento.target.id === 't-fecha') return; // lo atiende "change"
      mostrarError(evento.target.name === 'hora-libre' ? 'hora' : evento.target.name, '');
      if (evento.target.id === 't-telefono') {
        $('t-telefono-destino').textContent = destinoEscrito(evento.target.value);
        revisarPermisoTurno();
      }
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
    // Se cierra tocando afuera, pero no si se empezó adentro: seleccionar un texto y soltar afuera no es cerrar.
    let empezoAfuera = false;
    $('hoja').addEventListener('pointerdown', (evento) => { empezoAfuera = evento.target === $('hoja'); });
    $('hoja').addEventListener('click', (evento) => { if (evento.target === $('hoja') && empezoAfuera) cerrarHoja(); });

    // Tocar "Nuevo turno" estando ahí vuelve a poner el foco en el primer campo.
    document.querySelector('.nav a[data-vista="nuevo"]').addEventListener('click', () => {
      if (ui.vista === 'nuevo') enfocarVista();
    });
    window.addEventListener('hashchange', alCambiarHash);
    window.addEventListener('scroll', sacarAire, { passive: true });
    if (!red) window.addEventListener('storage', alCambiarOtraPestana);
    window.addEventListener('beforeunload', (evento) => { if (red && !red.conectada && faltaGuardar()) evento.preventDefault(); });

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
      } else if (!$('hoja').open && ['agenda', 'nuevo'].includes(ui.vista)) {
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
      $('conexion-texto').textContent = error.reabrir ? 'El programa se actualizó. Cerrá su ventana y volvé a abrirlo: tus datos están guardados.'
        : EN_INTERNET ? 'Revisá la conexión a internet. Tus datos están guardados.'
          : 'Fijate que la ventana del programa Mascota al día siga abierta en esta notebook. Tus datos están guardados ahí.';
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
