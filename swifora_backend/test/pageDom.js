'use strict';

// A page small enough for the dashboard scripts that build their screens
// with createElement: enough of the DOM to open one, read it as text, type
// and press. Used by the *-dashboard tests of the texts, the group messages
// and the reports.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.join(__dirname, '..', 'src', 'public', 'js');

const VOID_TAGS = new Set(['img', 'input', 'br', 'hr']);
const plain = (text) => text.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code)).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The nodes of [html], as well as these scripts write it: every tag closed. */
function parsed(html) {
  const root = new Node();
  let place = root;
  for (const [, close, tag, attributes, text] of html.matchAll(/<(\/?)([a-z][\w-]*)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*>|([^<]+)/g)) {
    if (text !== undefined) place.append(plain(text));
    else if (close) place = place.parentElement;
    else {
      const node = new Node(tag);
      for (const [, name, value = ''] of attributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) node.setAttribute(name, plain(value));
      place.append(node);
      if (!VOID_TAGS.has(tag)) place = node;
    }
  }
  return root.children;
}

class Node {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.dataset = {};
    this.style = {};
    this.attributes = {};
    this.listeners = {};
    this.className = '';
    this.value = '';
    this.own = '';
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    const has = (name) => this.className.split(/\s+/).includes(name);
    this.classList = {
      contains: has,
      add: (...names) => names.forEach((name) => { if (!has(name)) this.className = `${this.className} ${name}`.trim(); }),
      remove: (...names) => { this.className = this.className.split(/\s+/).filter((name) => !names.includes(name)).join(' '); },
      toggle: (name, on = !has(name)) => { if (on) this.classList.add(name); else this.classList.remove(name); return on; },
    };
  }

  append(...items) {
    for (const item of items) {
      const node = item instanceof Node ? item : Object.assign(new Node('#text'), { own: String(item) });
      node.parentElement = this;
      this.children.push(node);
    }
    if (this.tagName === 'SELECT' && !this.value) this.value = this.children[0]?.value || '';
  }

  prepend(node) { this.append(node); this.children.unshift(this.children.pop()); }
  replaceChildren(...items) { this.children = []; this.own = ''; this.append(...items); }
  before() {}
  after(...items) {
    const { parentElement } = this;
    items.forEach((item) => { item.parentElement = parentElement; });
    parentElement.children.splice(parentElement.children.indexOf(this) + 1, 0, ...items);
  }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((child) => child !== this); }
  get textContent() { return this.own + this.children.map((child) => child.textContent).join(''); }
  set textContent(value) { this.children = []; this.own = String(value ?? ''); }
  get options() { return this.children; }
  get innerHTML() { return this.html ?? ''; }
  set innerHTML(html) { this.replaceChildren(...parsed(String(html))); this.html = String(html); }
  insertAdjacentHTML(_, html) { this.append(...parsed(html)); }
  replaceWith(node) {
    const { parentElement } = this;
    node.parentElement = parentElement;
    parentElement.children.splice(parentElement.children.indexOf(this), 1, node);
  }
  /** The fields of a form by name. */
  get elements() { return Object.fromEntries(this.all().filter((node) => node.attributes.name).map((node) => [node.attributes.name, node])); }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === 'class') this.className = String(value);
    if (['id', 'type', 'src', 'alt'].includes(name)) this[name] = String(value);
    if (['hidden', 'disabled'].includes(name)) this[name] = true;
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-(\w)/g, (_, letter) => letter.toUpperCase())] = String(value);
  }
  /** What data-* holds is written through dataset, by the browser's rule: a capital is a dash and its small letter. */
  getAttribute(name) {
    if (name.startsWith('data-')) {
      const key = Object.keys(this.dataset).find((one) => `data-${one.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}` === name);
      if (key !== undefined) return String(this.dataset[key]);
    }
    return this.attributes[name] ?? null;
  }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  dispatchEvent(event) { return this.fire(event.type, event); }
  focus() { this.fire('focus'); }
  setRangeText(text) { this.value += text; }
  setCustomValidity() {}

  async fire(type, event = {}) {
    for (const listener of this.listeners[type] || []) {
      await listener({ preventDefault() {}, stopPropagation() {}, target: this, currentTarget: this, ...event, type });
    }
  }

  /** Every node under this one. */
  all() { return this.children.flatMap((child) => [child, ...child.all()]); }
  matches(selector) {
    if (selector.includes(',')) return selector.split(',').some((one) => this.matches(one.trim()));
    const steps = selector.trim().split(/\s+(?![^[]*\])/);
    if (steps.length > 1) return this.matches(steps.pop()) && Boolean(this.parentElement?.closest(steps.join(' ')));
    const data = selector.match(/^\[data-([\w-]+)(?:="([^"]*)")?\]$/);
    if (data) {
      const value = this.dataset[data[1].replace(/-(\w)/g, (_, letter) => letter.toUpperCase())];
      return value !== undefined && (data[2] === undefined || value === data[2]);
    }
    if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
    if (selector.startsWith('#')) return this.id === selector.slice(1);
    return this.tagName === selector.toUpperCase();
  }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
  querySelectorAll(selector) { return this.all().filter((node) => node.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

/**
 * The scripts [files] of public/js on a page with the elements [ids].
 * [answers]: (url, init) => { status, body } of the server; what was asked
 * is in [asked]. Returns the page with ways to press and type.
 */
function openPage({ files, ids, answers, globals = {} }) {
  const body = new Node('body');
  const elements = {};
  for (const id of ids) {
    elements[id] = Object.assign(new Node(), { id });
    body.append(elements[id]);
  }
  const document = Object.assign(new Node(), {
    body,
    readyState: 'complete',
    createElement: (tag) => new Node(tag),
    createTextNode: (text) => Object.assign(new Node('#text'), { own: String(text) }),
    getElementById: (id) => body.all().find((node) => node.id === id) || null,
  });
  document.querySelector = (selector) => body.querySelector(selector);
  document.querySelectorAll = (selector) => body.querySelectorAll(selector);
  const asked = [];
  const said = [];
  const popups = [];
  const context = vm.createContext({
    document, window: {}, console, setTimeout, clearTimeout, encodeURIComponent, URLSearchParams, Date, Event: class { constructor(type) { this.type = type; } },
    adminFetch: async (url, init = {}) => {
      asked.push({ url, method: init.method || 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
      const { status = 200, body: answer } = await answers(url, init);
      return { ok: status < 400, status, json: async () => structuredClone(answer) };
    },
    adminConfirm: async (message) => { said.push(message); return true; },
    adminAlert: async (message) => { said.push(message); },
    showPopup: (popup) => { popups.push(popup); popup.classList.add('show'); },
    closeListModal: () => elements.listModal?.classList.remove('show'),
    escapeHtml: (value) => String(value ?? ''),
    ...globals,
  });
  for (const file of files) vm.runInContext(fs.readFileSync(path.join(JS, file), 'utf8'), context, { filename: file });
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });
  return {
    asked, context, document, elements, popups, said, settle,
    async open(page) { await document.fire('admin:page-open', { detail: { page } }); await settle(); },
    button: (text, root = body) => root.querySelectorAll('button').find((node) => node.textContent.includes(text)),
    async press(text, root = body) {
      const button = root.querySelectorAll('button').find((node) => node.textContent.includes(text));
      if (!button) throw new Error(`no button «${text}» in: ${root.textContent}`);
      await button.fire('click');
      await settle();
    },
    async submit(root) { await root.querySelector('form').fire('submit'); await settle(); },
    async type(node, value) { node.value = value; await node.fire('input'); },
  };
}

module.exports = { Node, openPage };
