/** @internal Last DOM node owned by a renderable. */
export function lastNode(instance) {
  return instance.end || instance.element;
}

/** @internal Move a complete range, preserving node identity and order. */
export function insertRange(instance, parent, before = null) {
  if (!instance.element) instance.render();
  const start = instance.element;
  const end = lastNode(instance);
  if (start.parentNode === parent && end.nextSibling === before) return;
  const nodes = [];
  for (let node = start; node; node = node.nextSibling) {
    nodes.push(node);
    if (node === end) break;
  }
  if (nodes[nodes.length - 1] !== end) throw new Error('Broken managed range.');
  if (nodes.includes(before)) return;
  for (const node of nodes) parent.insertBefore(node, before);
}

/** @internal Retain the whole range in detached storage. */
export function detachRange(instance) {
  if (!instance.end) instance.element?.parentNode?.removeChild(instance.element);
  else insertRange(instance, document.createDocumentFragment());
}
