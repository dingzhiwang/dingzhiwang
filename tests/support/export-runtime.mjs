import vm from 'node:vm';
import assert from 'node:assert/strict';

// This small DOM fixture exercises the actual exported script and its event handlers.
// A separate browser acceptance pass covers native layout, form validity and sandbox rules.
export function runDocument(compile, spec, options, store = new Map()) {
  let document;
  class Element {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.listeners = {};
      this.attributes = {};
      this.dataset = {};
      this.className = '';
      this.value = '';
      this.textContent = '';
    }
    setAttribute(key, value) { this.attributes[key] = value; }
    addEventListener(event, listener) { this.listeners[event] = listener; }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; this.textContent = ''; }
    focus() { document.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; this.fire('close'); }
    reportValidity() { return true; }
    setCustomValidity(message) { this.validationMessage = message; }
    fire(type, extra = {}) { this.listeners[type]?.({ type, target: this, preventDefault() {}, ...extra }); }
    all(check) {
      return [ ...(check(this) ? [this] : []), ...this.children.flatMap(node => node.all(check)) ];
    }
    querySelector(selector) {
      if (selector === '[aria-pressed="true"]') return this.all(node => node.attributes['aria-pressed'] === 'true')[0];
      throw new Error('Unknown fixture selector ' + selector);
    }
    querySelectorAll(tag) { return this.all(node => node.tagName === tag.toUpperCase()); }
  }
  const body = new Element('body');
  const main = new Element('main');
  body.append(main);
  document = {
    body, activeElement: null,
    createElement: tag => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
    createTextNode(value) { const node = new Element('#text'); node.textContent = value; return node; },
    querySelector: selector => selector === 'main' ? main : null
  };
  const messages = [];
  const reads = [];
  const localStorage = {
    getItem(key) { reads.push(key); return store.get(key) ?? null; },
    setItem(key, value) { store.set(key, value); }
  };
  const html = compile(spec, options);
  const script = html.match(/<script nonce="[a-f0-9]+">([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(script, {
    document, parent: { postMessage: (msg, target) => messages.push({ msg: structuredClone(msg), target }) },
    localStorage, setTimeout: () => 1, clearTimeout() {}
  });
  const all = predicate => body.all(predicate);
  const tagged = tag => all(node => node.tagName === tag);
  const labeled = label => all(node => node.attributes['aria-label'] === label)[0];
  const primary = () => all(node => node.tagName === 'BUTTON' && node.className === 'primary');
  function fillAndSave(fields, shouldClose = true) {
    const dialog = tagged('DIALOG')[0];
    const slots = dialog.all(node => node.className === 'field');
    for (const [name, value] of Object.entries(fields)) {
      const field = slots.find(item => item.textContent === name);
      assert.ok(field, 'Field ' + name);
      field.children[0].value = value;
    }
    primary().find(node => node.textContent === '保存').fire('click');
    assert.equal(dialog.open, !shouldClose);
  }
  return { html, all, labeled, tagged, primary, fillAndSave, reads, messages };
}

