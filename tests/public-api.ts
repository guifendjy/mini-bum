import E, { $signal } from 'minibum';
import { Element, ListElement, ConditionalElement } from 'minibum/core';
import MinE, { $signal as minSignal } from 'minibum/min';
import { Element as MinElement, ListElement as MinList, $signal as coreMinSignal } from 'minibum/core.min';
import type { ListOptions, ConditionalOptions, Signal } from 'minibum/core';
import { Signal as SignalTypeOnly } from 'minibum/core';
// @ts-expect-error Signal is a type, not a runtime constructor export
new SignalTypeOnly(1);

const typedSignal: Signal<number[]> = minSignal([1]);
const typedOptions: ListOptions<number> = {key: item => item};
const conditionalOptions: ConditionalOptions = {node: document.createElement('div')};
new MinList(typedSignal, item => new MinElement('li', {textContent: item}), typedOptions);
MinE.cond(coreMinSignal(true), value => value, conditionalOptions);
export const inferredSignal = $signal(1);
export const inferredList = E.list($signal([1]), item => E.p(item));
// @ts-expect-error implementation helpers are not public exports
import { LCSDiffEngine } from 'minibum/core';
// @ts-expect-error implementation paths are not package exports
import internalHelper from 'minibum/dist/types/core/utils/diffing.js';

const parent = document.createElement('ul');
const items = $signal([{ id: 0, name: 'Apple' }]);
const list = new ListElement(items, item => new Element('li', {textContent: item.name}), {
  key: item => item.id,
  nodes: parent.children,
  nodeKey: node => Number((node as HTMLElement).dataset.id),
  adopt: (node, item) => new Element(node, {textContent:item.name}),
  parent,
});
list.render().destroy();
const wrapperList = E.list(items, item => E.li({textContent:item.name}), {
  key:item=>item.id, nodes:parent.children, nodeKey:node=>Number((node as HTMLElement).dataset.id),
  adopt:(node,item)=>E.$(node,{textContent:item.name}), parent,
});
wrapperList.render().destroy();
const visible = $signal(false);
new ConditionalElement(visible, show=>show, {node:document.createElement('input'), parent}).render().destroy();
E.cond(visible, show=>show, {node:E.$(document.createElement('input')),parent}).render().destroy();
new ConditionalElement($signal(0), count=>count>0 ? new Element('p',{},'Positive') : null);
E.cond([$signal(true),$signal(false)], ([ready,allowed])=>ready && allowed ? E.p('Hello') : null);
E.div({children:[E.fragment(E.p('Hello'), ' world')]}).render(parent);
items.derived(value=>value.length);
// @ts-expect-error keys cannot be objects
E.list(items, item=>E.li(item.name), {key:item=>({id:item.id})});
// @ts-expect-error adoption node must be a DOM node or Element wrapper
E.cond(visible, show=>show, {node:'#selector'});

// Managed fragments are valid rows and retained conditional content.
import { Fragment } from 'minibum/core';
const fragmentItems = $signal([{ id: 'a', label: 'A' }]);
const managed = new Fragment([new Element('span')], {
  $descendants: { span: { textContent: 'value' } },
});
new ListElement(fragmentItems, item => new Fragment([new Element('b', { textContent: item.label })]), {
  key: item => item.id,
  groups: [[document.createElement('b')]],
  groupKey: () => 'a',
  adoptGroup: (nodes, item) => new Fragment(nodes, { $descendants: { b: { textContent: item.label } } }),
  parent: document.body,
});
E.fragment({ children: [E.span('x')], $descendants: { span: { title: 'bound' } } }).nodes();
new ConditionalElement($signal(true), visible => visible, { node: managed, parent: document.body });

new ConditionalElement($signal(false), value => value, {
  node: document.createElement('input'), fallback: new Fragment([]), parent: document.body,
});
E.cond($signal(true), value => value, {
  node: E.$(document.createElement('input')), fallback: E.fragment(E.span('Preview')), parent: document.body,
});
// @ts-expect-error fallback is a node or managed wrapper, not a selector string
E.cond($signal(true), value => value, { node: document.body, fallback: '#preview' });

// Explicit adoption factories retain inference and existing controller types.
const explicitOptions = {
  nodes: parent.children,
  key: (item: {id: string, name: string}) => item.id,
  nodeKey: (node: Node) => (node as HTMLElement).dataset.id!,
  render: (item: {id: string, name: string}) => E.li(item.name),
};
E.list.adopt($signal([{id: 'a', name: 'A'}]), explicitOptions).render().destroy();
ListElement.adopt($signal([{id: 'a', name: 'A'}]), explicitOptions);
E.cond.adopt(visible, {node: document.createElement('div')});
ConditionalElement.adopt([$signal(1), $signal(2)], {
  node: document.createElement('div'), when: ([a, b]) => a < b,
});
// @ts-expect-error render is required
E.list.adopt(items, {nodes: [], key: item => item.id, nodeKey: node => ''});
// @ts-expect-error adoption requires node
E.cond.adopt(visible, {});
// @ts-expect-error predicate returns boolean
E.cond.adopt(visible, {node: parent, when: value => E.p('wrong')});
