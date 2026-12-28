import test from 'node:test';
import assert from 'node:assert/strict';
import setAttr from '../src/core/utils/setAttributeSmart.js';

// Attribute/style adapters count calls; platform-property behavior is exercised
// with native nodes in controllers.js.
function target() {
  const attrs = new Map(), tokens = new Set(), calls = [];
  const values = {};
  const node = {
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    getAttribute: key => attrs.get(key) ?? null,
    hasAttribute: key => attrs.has(key),
    setAttribute(key, value) { calls.push(['attribute', key]); attrs.set(key, String(value)); },
    removeAttribute(key) { calls.push(['remove', key]); attrs.delete(key); },
    classList: {
      contains: key => tokens.has(key),
      add(...keys) { calls.push(['class-add', ...keys]); keys.forEach(key => tokens.add(key)); },
      remove(...keys) { calls.push(['class-remove', ...keys]); keys.forEach(key => tokens.delete(key)); },
    },
    style: new Proxy({
      getPropertyValue: key => values[key] ?? '',
      setProperty(key, value) { calls.push(['style', key]); values[key] = String(value); },
      removeProperty(key) { calls.push(['style-remove', key]); delete values[key]; },
    }, {
      get(object, key) { return key in object ? object[key] : values[key] ?? ''; },
      set(object, key, value) {
        calls.push(['style', key]);
        if (key === 'cssText') for (const key of Object.keys(values)) delete values[key];
        values[key] = String(value);
        return true;
      },
    }),
  };
  return {node, calls};
}

test('serialized attributes and absent removals do not repeat DOM calls', () => {
  const {node, calls} = target(), state = new Map();
  setAttr(node, 'aria-hidden', false, state);
  setAttr(node, 'aria-hidden', 'false', state);
  setAttr(node, 'data-count', 0, state);
  setAttr(node, 'data-count', '0', state);
  assert.equal(calls.length, 2);
  setAttr(node, 'aria-hidden', null, state);
  setAttr(node, 'aria-hidden', undefined, state);
  assert.equal(calls.length, 3);
  assert.equal(node.getAttribute('data-count'), '0');
});

test('class guards compare individual tokens and repair outside changes', () => {
  const {node, calls} = target(), state = new Map();
  setAttr(node, 'class', {'active selected': true, hidden: false}, state);
  setAttr(node, 'className', {active: true, selected: 1, hidden: null}, state);
  assert.equal(calls.length, 1);
  node.classList.remove('active');
  setAttr(node, 'class', {active: true, selected: true}, state);
  assert.equal(calls.length, 3);
  assert.ok(node.classList.contains('active'));
});

test('style guards normalize scalar values and invalidate whole replacements', () => {
  const {node, calls} = target(), state = new Map();
  setAttr(node, 'style', {opacity: 0, '--tone': 'red'}, state);
  setAttr(node, 'style', {opacity: '0', '--tone': 'red'}, state);
  assert.equal(calls.length, 2);
  setAttr(node, 'style', {'--tone': false}, state);
  setAttr(node, 'style', {'--tone': null}, state);
  assert.equal(calls.length, 3);
  setAttr(node, 'style', 'color: blue', state);
  setAttr(node, 'style', {opacity: 0}, state);
  assert.equal(node.style.opacity, '0');
  assert.equal(calls.length, 5);
});

test('custom setters keep repeated assignment and thrown writes are retried', () => {
  const {node} = target(), state = new Map();
  let attempts = 0;
  Object.defineProperty(node, 'value', {set() { attempts++; if (attempts === 1) throw Error('failed'); }, get() { return 'same'; }});
  assert.throws(() => setAttr(node, 'value', 'same', state), /failed/);
  setAttr(node, 'value', 'same', state);
  setAttr(node, 'value', 'same', state);
  assert.equal(attempts, 3);
});

test('URL fields remove rejected values and recover on the next safe update', () => {
  const {node} = target();
  node.localName = "a";
  for (const key of ["href","src","action","formAction","poster","xlink:href","srcSet"]) {
    for (const value of ["JaVaScRiPt:void(0)", "java\nscript:void(0)", "data:text/html,example", "//other.example", "file:///example"]) {
      setAttr(node,key,"/safe");
      assert.equal(node.getAttribute(key),"/safe");
      setAttr(node,key,value);
      assert.equal(node.getAttribute(key),null);
    }
  }
  for (const link of ["./local", "#part", "?a=b", "https://example.com", "mailto:test@example.com", "tel:123"]) {
    setAttr(node,"href",link);
    assert.equal(node.getAttribute("href"),link);
  }
  setAttr(node,"srcset","/one 1x, /two 2x");
  assert.equal(node.getAttribute("srcset"),"/one 1x, /two 2x");
  setAttr(node,"srcset","/one 1x, data:text/html,example 2x");
  assert.equal(node.getAttribute("srcset"),null);
  let reads=0;
  setAttr(node,"href",{toString(){reads++;return "/ok"}});
  assert.equal(reads,1);
});

test("raw HTML and string event attributes cannot reach DOM setters", () => {
  const {node}=target();
  for(const key of ["innerHTML","outerHTML","srcDoc","ONERROR","onload","bad key","__proto__"]) {
    assert.throws(()=>setAttr(node,key,"markup"),TypeError);
    assert.equal(node.getAttribute(key),null);
  }
});

test("trusted markup must have the native brand and URL updates do not coerce twice", () => {
  const {node}=target();
  assert.throws(()=>setAttr(node,"innerHTML",{toString:()=>"<b>text</b>"}),TypeError);
  let calls=0;
  setAttr(node,"href",{toString:()=>++calls===1?"/ok":"javascript:void(0)"});
  assert.equal(node.getAttribute("href"),"/ok");
  assert.equal(calls,1);
});
