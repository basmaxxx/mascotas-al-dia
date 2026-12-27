/*
 * Ejecuta js/app.js sin navegador: un documento mínimo y un programa en memoria.
 * Alcanza para probar qué se guarda, qué se pierde y qué se dice. No dibuja: cómo se ve se revisa en un navegador.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Core = require('../../js/core.js');
const Ejemplos = require('../../js/ejemplos.js');
const Envios = require('../../servidor/envios.js');

const RAIZ = path.join(__dirname, '..', '..');
const PARTES = /#[\w-]+|\.[\w-]+|\[[^\]]+\]|:[a-z]+(?:\([^)]*\))?/g;
const SIN_CIERRE = ['meta', 'link', 'input', 'br'];

class Elemento {
  constructor(etiqueta, documento) {
    Object.assign(this, {
      tagName: etiqueta, documento, children: [], atributos: {}, escuchas: {}, parentElement: null, texto: '',
      hidden: false, value: '', checked: false, disabled: false, open: false, style: {}, clases: new Set(),
    });
    this.classList = {
      add: (...c) => c.forEach((x) => this.clases.add(x)),
      remove: (...c) => c.forEach((x) => this.clases.delete(x)),
      toggle: (c, si) => (si ? this.clases.add(c) : this.clases.delete(c)),
      contains: (c) => this.clases.has(c),
    };
    const nombre = (k) => `data-${k.replace(/[A-Z]/g, (x) => `-${x.toLowerCase()}`)}`;
    this.dataset = new Proxy({}, {
      get: (_, k) => this.atributos[nombre(k)],
      set: (_, k, v) => { this.atributos[nombre(k)] = String(v); return true; },
      has: (_, k) => nombre(k) in this.atributos,
    });
  }

  setAttribute(nombre, valor) {
    this.atributos[nombre] = String(valor);
    if (nombre === 'class') this.clases = new Set(String(valor).split(' ').filter(Boolean));
    if (nombre === 'hidden') this.hidden = true;
    if (['value', 'id', 'name', 'type'].includes(nombre)) this[nombre] = String(valor);
  }
  getAttribute(nombre) { return this.atributos[nombre] ?? null; }
  removeAttribute(nombre) { delete this.atributos[nombre]; }
  set className(valor) { this.setAttribute('class', valor); }

  append(...hijos) {
    for (let hijo of hijos) {
      if (!(hijo instanceof Elemento)) {
        const texto = new Elemento('#texto', this.documento);
        texto.texto = String(hijo);
        hijo = texto;
      }
      if (hijo.parentElement) hijo.parentElement.children = hijo.parentElement.children.filter((x) => x !== hijo);
      hijo.parentElement = this;
      this.children.push(hijo);
    }
  }
  replaceChildren(...hijos) {
    for (const hijo of this.children) hijo.parentElement = null;
    this.children = [];
    this.append(...hijos);
  }
  get firstChild() { return this.children[0] || null; }
  get textContent() { return this.tagName === '#texto' ? this.texto : this.children.map((c) => c.textContent).join(''); }
  set textContent(valor) { this.replaceChildren(valor); }

  addEventListener(tipo, hacer) { (this.escuchas[tipo] ||= []).push(hacer); }
  disparar(tipo) {
    const evento = { target: this, currentTarget: this, preventDefault() {} };
    return Promise.all((this.escuchas[tipo] || []).map((hacer) => hacer(evento)));
  }
  click() { return this.disparar('click'); }
  focus() { this.documento.activeElement = this; }
  select() {}
  scrollIntoView() {}
  getClientRects() { return [1]; }
  getBoundingClientRect() { return { top: 0, bottom: 1 }; }
  showModal() { this.open = true; }
  close() { this.open = false; this.disparar('close'); }

  get isConnected() { return this.documento.body.contains(this); }
  contains(otro) {
    for (let e = otro; e; e = e.parentElement) if (e === this) return true;
    return false;
  }
  cumpleUno(selector) {
    if (this.tagName === '#texto') return false;
    const etiqueta = selector.match(/^[a-z0-9]*/i)[0];
    if (etiqueta && this.tagName !== etiqueta) return false;
    return (selector.slice(etiqueta.length).match(PARTES) || []).every((parte) => {
      if (parte[0] === '#') return this.id === parte.slice(1);
      if (parte[0] === '.') return this.clases.has(parte.slice(1));
      if (parte[0] === '[') {
        const [, nombre, valor] = parte.match(/\[([\w-]+)(?:="([^"]*)")?\]/);
        return nombre in this.atributos && (valor === undefined || this.atributos[nombre] === valor);
      }
      if (parte === ':checked') return this.checked;
      if (parte === ':not([hidden])') return !this.hidden;
      if (parte === ':not([open])') return !this.open;
      return true;
    });
  }
  matches(selectores) {
    return selectores.split(',').some((selector) => {
      const partes = selector.trim().split(/\s+/);
      if (!this.cumpleUno(partes.pop())) return false;
      let e = this.parentElement;
      while (partes.length) {
        const parte = partes.pop();
        while (e && !e.cumpleUno(parte)) e = e.parentElement;
        if (!e) return false;
        e = e.parentElement;
      }
      return true;
    });
  }
  closest(selector) {
    for (let e = this; e; e = e.parentElement) if (e.matches(selector)) return e;
    return null;
  }
  todos() { return this.children.flatMap((c) => [c, ...c.todos()]); }
  querySelectorAll(selector) { return this.todos().filter((e) => e.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function crearDocumento(uso) {
  const documento = { activeElement: null, hidden: false, addEventListener() {} };
  const raiz = new Elemento('html', documento);
  const abiertos = [raiz];
  const html = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  for (const [, cierra, etiqueta, atributos, sola] of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g)) {
    if (cierra) {
      const i = abiertos.map((e) => e.tagName).lastIndexOf(etiqueta);
      if (i > 0) abiertos.length = i;
      continue;
    }
    const e = new Elemento(etiqueta, documento);
    for (const [, nombre, valor = ''] of atributos.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) e.setAttribute(nombre, valor);
    abiertos.at(-1).append(e);
    if (!sola && !SIN_CIERRE.includes(etiqueta)) abiertos.push(e);
  }
  if (uso) raiz.setAttribute('data-programa', uso);
  Object.assign(documento, {
    documentElement: raiz, body: raiz.querySelector('body'),
    createElement: (t) => new Elemento(t, documento), createElementNS: (_, t) => new Elemento(t, documento),
    getElementById: (id) => raiz.todos().find((e) => e.id === id) || null,
    querySelector: (s) => raiz.querySelector(s), querySelectorAll: (s) => raiz.querySelectorAll(s), contains: (e) => raiz.contains(e),
  });
  documento.activeElement = documento.body;
  return documento;
}

const unMomento = () => new Promise((listo) => { setImmediate(listo); });

// Una pantalla abierta contra ese programa. `app` deja a mano lo que app.js no publica.
async function abrirPantalla(programa) {
  const document = crearDocumento(programa.uso);
  const sesion = {};
  const entorno = {
    document, Core, Ejemplos, performance, navigator: {}, innerHeight: 800, fetch: programa.fetch,
    location: { hash: '', protocol: 'https:', hostname: 'prueba', replace() {} },
    window: { addEventListener() {}, scrollTo() {}, scrollBy() {}, matchMedia: () => ({ matches: true }), scrollY: 0 },
    sessionStorage: { getItem: (k) => sesion[k] ?? null, setItem: (k, v) => { sesion[k] = v; }, removeItem: (k) => { delete sesion[k]; } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout: (hacer, ms) => { if (ms === 60) hacer(); return 0; }, clearTimeout() {}, setInterval: () => 0, // 60: lo que tarda en ponerse un aviso
    getComputedStyle: () => ({ getPropertyValue: () => '0', paddingBottom: '0' }),
    ResizeObserver: class { observe() {} },
  };
  const publicar = `return { get estado() { return estado; }, get elegida() { return mascotaElegida; }, cambiar, sincronizar, deshacer,
    abrirHoja, darTurno, reiniciar, pasoCliente, pasoAvisar, pasoMascotaNueva, pasoVenta }; })();`;
  const codigo = fs.readFileSync(path.join(RAIZ, 'js/app.js'), 'utf8').replace(/^\(function/m, 'return (function').replace(/\}\)\(\);\s*$/, publicar);
  const app = new Function(...Object.keys(entorno), codigo)(...Object.values(entorno));
  await unMomento();
  await unMomento();
  const $ = (id) => document.getElementById(id);
  return {
    app, $, sesion,
    aviso: () => $('aviso-texto').textContent,
    tocar: (texto) => $('hoja').querySelectorAll('button').find((b) => b.textContent.startsWith(texto)).click(),
  };
}

// El programa, reducido a guardar con las mismas reglas que el verdadero. `caido` corta la conexión.
function crearProgramaEnMemoria(estado, uso = 'produccion') {
  const p = { uso, datos: { ...Envios.crearDatos(new Date(), 'sal', uso), estado }, caido: false };
  const responder = (status, datos) => ({
    status, headers: { get: (k) => (k === 'etag' ? String(p.datos.rev) : 'application/json') }, json: async () => datos,
  });
  const ver = () => JSON.parse(JSON.stringify({
    rev: p.datos.rev, estado: p.datos.estado, programa: { uso, usuario: 'prueba', copia: null },
    envio: { modo: 'simulado', problema: null, respuestas: false, envios: {}, mensajes: p.datos.mensajes, novedades: [] },
  }));
  p.fetch = async (ruta, opciones = {}) => {
    if (p.caido) throw new Error('sin conexión');
    if (ruta === '/api/estado') return (opciones.headers || {})['if-none-match'] === String(p.datos.rev) ? responder(304) : responder(200, ver());
    const { rev, cambios, olvidar } = JSON.parse(opciones.body);
    if (rev !== p.datos.rev) return responder(409, ver());
    const r = Core.aplicarCambios(p.datos.estado, cambios);
    if (!r.ok) return responder(400, { error: r.error });
    p.datos = Envios.reemplazarEstado(p.datos, r.estado, olvidar === true);
    return responder(200, { rev: p.datos.rev });
  };
  // Lo que hace otra pantalla mientras tanto.
  p.otra = (r) => { p.datos = Envios.reemplazarEstado(p.datos, r.estado); };
  return p;
}

module.exports = { abrirPantalla, crearProgramaEnMemoria };
