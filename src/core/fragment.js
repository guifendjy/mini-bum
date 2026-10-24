import Element from "./element.js";
import { insertRange } from "./utils/range.js";

/** @typedef {{ $descendants?: Record<string, import('./element.js').ElementProps> }} FragmentProps */

/** A persistent, wrapper-free range of sibling nodes. */
export default class Fragment extends Element {
  #storage;
  #destroyed = false;

  /**
   * @param {any[]} [children] Child descriptions or existing sibling nodes to adopt.
   * @param {FragmentProps} [props] Supports $descendants.
   */
  constructor(children = [], props = {}) {
    if (Object.keys(props).some(key => key !== "$descendants")) {
      throw new TypeError("Fragment props support only $descendants; bind node props through selectors.");
    }
    const storage = document.createDocumentFragment();
    super(storage, props, children);
    this.#storage = storage;
    /** @type {Comment|null} */
    this.end = null;
  }

  render(target) {
    if (this.#destroyed) throw new Error("Cannot render a destroyed fragment.");
    if (!this.element) {
      super.render();
      const start = document.createComment("fragment:start");
      this.end = document.createComment("fragment:end");
      this.#storage.insertBefore(start, this.#storage.firstChild);
      this.#storage.appendChild(this.end);
      this.element = start;
    }
    if (target) insertRange(this, target);
    return this;
  }

  /** @internal Match roots and descendants inside the boundaries only. */
  matchDescendants(selector) {
    const matches = [];
    // During initial Element rendering the storage is still the root.
    const roots = this.end
      ? this.nodes()
      : Array.from(this.#storage.childNodes);
    for (const node of roots) {
      if (node.nodeType !== 1) continue;
      if (node.matches(selector)) matches.push(node);
      matches.push(...node.querySelectorAll(selector));
    }
    return matches;
  }

  /** Current content nodes, excluding the two boundary comments. */
  nodes() {
    const nodes = [];
    for (let node = this.element?.nextSibling; node && node !== this.end; node = node.nextSibling) nodes.push(node);
    return nodes;
  }

  updateProps(description) {
    if (!(description instanceof Fragment)) throw new TypeError("A fragment row must remain a Fragment for the same key.");
    // Bind descendants after child descriptions have been patched.
    const props = description.rawProps;
    const previous = this.children;
    const next = description.children;
    for (let i = 0; i < next.length; i++) {
      if (previous[i]?.updateProps && previous[i].constructor === next[i].constructor) {
        previous[i].updateProps(next[i]);
      } else {
        const before = previous[i]?.element || this.end;
        if (!next[i].element) next[i].render();
        insertRange(next[i], this.end.parentNode, before);
        previous[i]?.destroy();
        previous[i] = next[i];
      }
    }
    for (let i = next.length; i < previous.length; i++) previous[i].destroy();
    previous.length = next.length;
    super.updateProps({ rawProps: props, children: [] });
  }

  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    const nodes = this.nodes();
    super.destroy();
    for (const node of nodes) node.parentNode?.removeChild(node);
    this.end?.remove();
    this.end = null;
  }
}
