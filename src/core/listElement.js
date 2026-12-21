import LCSDiffEngine from "./utils/diffing.js";
import uniqid from "./utils/uniqId.js";
import Element from "./element.js";
import Fragment from "./fragment.js";
import { insertRange, lastNode } from "./utils/range.js";
import { registerController } from "./utils/isNotElementInstance.js";

/**
 * @template T
 * @typedef {Object} ListOptions
 * @property {(item: T, index: number) => string|number} [key] Stable unique item key.
 * @property {Iterable<Node>|ArrayLike<Node>} [nodes] Existing sibling nodes, in DOM order.
 * @property {(node: Node, index: number) => string|number} [nodeKey] Key matching options.key.
 * @property {(node: Node, item: T, index: number) => Element} [adopt] Configure a matched node once.
 * @property {Iterable<Iterable<Node>>} [groups] Explicit sibling groups, one per item; mutually exclusive with nodes.
 * @property {(nodes: Node[], index: number) => string|number} [groupKey] Key for each group.
 * @property {(nodes: Node[], item: T, index: number) => Fragment} [adoptGroup] Configure an existing group once.
 * @property {Node} [parent] Anchor parent, required for an empty or detached adoption set.
 * @property {Node|null} [before] Insert the anchor before this child of parent.
 */

/**
 * Explicit adoption options. Existing rows seed normal keyed reconciliation.
 * @template T
 * @typedef {ListOptions<T> & {
 *   key: (item: T, index: number) => string|number,
 *   render: (item: T, index: number) => Element
 * } & (
 *   { nodes: Iterable<Node>|ArrayLike<Node>, nodeKey: (node: Node, index: number) => string|number, groups?: never, groupKey?: never, adoptGroup?: never } |
 *   { groups: Iterable<Iterable<Node>>, groupKey: (nodes: Node[], index: number) => string|number, nodes?: never, nodeKey?: never, adopt?: never }
 * )} ListAdoptionOptions
 */

/** Reactive node or managed-fragment rows. Existing nodes are adopted once, then reconciled by key.
 * @template T
 */
export default class ListElement {
  /**
   * Adopt existing rows, then create, patch, move, and remove rows normally.
   * @template T
   * @param {import("../signal/Signal_instance.js").default<T[]>} signal
   * @param {ListAdoptionOptions<T>} options
   * @returns {ListElement<T>}
   */
  static adopt(signal, options) {
    if (
      !options ||
      typeof options.key !== "function" ||
      typeof options.render !== "function"
    )
      throw new TypeError("List adoption requires key() and render().");
    const hasNodes = options.nodes !== undefined;
    const hasGroups = options.groups !== undefined;
    if (hasNodes === hasGroups)
      throw new TypeError(
        "List adoption requires exactly one of nodes or groups.",
      );
    if (
      hasNodes
        ? typeof options.nodeKey !== "function"
        : typeof options.groupKey !== "function"
    )
      throw new TypeError("List adoption requires nodeKey() or groupKey().");
    const { render, ...legacyOptions } = options;
    return new ListElement(signal, render, legacyOptions);
  }

  #signal;
  #mapFn;
  #previousEntries = []; // keyed entries from the last successful reconciliation
  #options;
  #instancesByKey = new Map();
  #scheduled = false;
  #pendingUpdate = null;
  #destroyed = false;
  #unsubscribers = [];
  #diffEngine = new LCSDiffEngine();

  /**
   * @param {import("../signal/Signal_instance.js").default<T[]>} signal - A reactive signal holding an array of items.
   * @param {(item: T, index: number) => Element} mapFn - Creates an unrendered row description.
   * @param {ListOptions<T>} [options]
   */
  constructor(signal, mapFn, options = {}) {
    if (!signal || typeof signal.bind !== "function") {
      throw new Error("Error: expected a signal as first parameter.");
    }
    this.element = null;
    this.#signal = signal;
    if (typeof mapFn !== "function")
      throw new TypeError("Expected an item callback.");
    this.#mapFn = mapFn;
    this.#options = options;
    this.render = this.render.bind(this);
    registerController(this);
  }

  render() {
    if (this.#destroyed)
      throw new Error("Cannot render a destroyed controller.");
    if (this.element) return this;
    this.element = document.createComment(`m:${uniqid("_", 3)}`);

    try {
      this.#initializeAdoption();
    } catch (error) {
      this.element.remove();
      this.element = null;
      throw error;
    }

    this.#unsubscribers.push(
      this.#signal.bind((items) => {
        this.#scheduleUpdate(() => this.#update(items));
      }),
    );

    return this;
  }

  #entries(items) {
    if (!Array.isArray(items))
      throw new TypeError("ListElement requires an array value.");
    const entries = this.#diffEngine.createEntries(
      items,
      this.#options.key ||
        ((item, index) => {
          // Namespace fallback keys so a user ID cannot collide with a positional key.
          if (Array.isArray(item)) return JSON.stringify(["matrix-row", index]);
          if (item !== null && typeof item === "object") {
            return item.id != null
              ? JSON.stringify(["id", typeof item.id, item.id])
              : JSON.stringify(["position", index]);
          }
          return JSON.stringify([
            "primitive",
            typeof item,
            String(item),
            index,
          ]);
        }),
    );
    if (this.#options.key && entries.some((entry) => entry.occurrence > 0)) {
      throw new Error("ListElement key() must return unique keys.");
    }
    return entries;
  }

  #assertRow(instance) {
    if (
      !instance ||
      !(instance.element instanceof Node) ||
      ![1, 3, 8].includes(instance.element.nodeType) ||
      typeof instance.destroy !== "function" ||
      typeof instance.updateProps !== "function"
    ) {
      throw new TypeError(
        "List rows must manage an Element, Text, Comment, or Fragment with updateProps() and destroy().",
      );
    }
  }

  #initializeAdoption() {
    const { nodes, groups, key, nodeKey, adopt, parent, before } =
      this.#options;
    if (groups !== undefined) {
      if (nodes !== undefined)
        throw new TypeError("Use nodes or groups, not both.");
      this.#initializeGroups();
      return;
    }
    if (nodes === undefined) {
      if (parent) parent.insertBefore(this.element, before ?? null);
      return;
    }
    if (typeof key !== "function" || typeof nodeKey !== "function") {
      throw new TypeError("Adoption requires key() and nodeKey().");
    }
    const existingNodes = Array.from(nodes);
    const entries = this.#entries(this.#signal.value);
    const byIdentity = new Map(
      entries.map((entry) => [entry.identityKey, entry]),
    );
    const seenKeys = new Set();
    const seenNodes = new Set();
    const matches = existingNodes.map((node, index) => {
      if (
        !(node instanceof Node) ||
        ![1, 3, 8].includes(node.nodeType) ||
        seenNodes.has(node)
      ) {
        throw new TypeError(
          "Adoption requires distinct Element, Text, or Comment nodes.",
        );
      }
      seenNodes.add(node);
      const identityKey = nodeKey(node, index);
      const entry = byIdentity.get(identityKey);
      if (!entry || seenKeys.has(identityKey)) {
        throw new Error(
          "Each adopted node needs a unique key matching a current item.",
        );
      }
      seenKeys.add(identityKey);
      return { node, entry };
    });
    const anchorParent = parent || existingNodes[0]?.parentNode;
    if (!anchorParent)
      throw new Error(
        "Adoption requires a parent for empty or detached nodes.",
      );
    for (const node of existingNodes) {
      if (node.parentNode && node.parentNode !== anchorParent) {
        throw new Error("Adopted nodes must share the anchor parent.");
      }
    }
    const attached = existingNodes.filter(
      (node) => node.parentNode === anchorParent,
    );
    const domOrder = Array.from(anchorParent.childNodes).filter((node) =>
      seenNodes.has(node),
    );
    if (attached.some((node, index) => node !== domOrder[index])) {
      throw new Error("Supply adopted nodes in DOM order.");
    }
    const reference = before === undefined ? attached[0] || null : before;
    if (reference && reference.parentNode !== anchorParent)
      throw new Error("before must be a child of parent.");
    anchorParent.insertBefore(this.element, reference);
    for (const { node, entry } of matches) {
      const instance = adopt
        ? adopt(node, entry.item, entry.index)
        : new Element(node);
      if (!instance.element) instance.render();
      this.#assertRow(instance);
      if (instance.element !== node)
        throw new Error(
          "adopt() must return an instance for the supplied node.",
        );
      this.#instancesByKey.set(entry.entryKey, instance);
    }
    this.#previousEntries = matches.map(({ entry }) => entry);
    // Snapshot collections (including live HTMLCollections) only once.
    this.#options = { ...this.#options, nodes: undefined };
  }

  #initializeGroups() {
    const { groups, key, groupKey, adoptGroup, parent, before } = this.#options;
    if (typeof key !== "function" || typeof groupKey !== "function")
      throw new TypeError("Group adoption requires key() and groupKey().");
    const snapshots = Array.from(groups, (group) => Array.from(group));
    const entries = this.#entries(this.#signal.value);
    const byKey = new Map(entries.map((entry) => [entry.identityKey, entry]));
    const seen = new Set();
    const keys = new Set();
    const flat = snapshots.flat();
    const anchorParent = parent || flat[0]?.parentNode;
    if (!anchorParent)
      throw new Error(
        "Group adoption requires a parent for empty or detached groups.",
      );
    const matches = snapshots.map((nodes, index) => {
      const identity = groupKey(nodes, index);
      const entry = byKey.get(identity);
      if (!entry || keys.has(identity))
        throw new Error(
          "Each group needs a unique key matching a current item.",
        );
      keys.add(identity);
      nodes.forEach((node, i) => {
        if (
          !(node instanceof Node) ||
          ![1, 3, 8].includes(node.nodeType) ||
          seen.has(node)
        )
          throw new TypeError(
            "Groups require distinct Element, Text, or Comment nodes.",
          );
        seen.add(node);
        if (node.parentNode && node.parentNode !== anchorParent)
          throw new Error("Group nodes must share parent.");
        if (i && node.parentNode && nodes[i - 1].nextSibling !== node)
          throw new Error(
            "Each attached group must be contiguous and in DOM order.",
          );
      });
      return { nodes, entry };
    });
    const attached = flat.filter((node) => node.parentNode === anchorParent);
    const order = Array.from(anchorParent.childNodes).filter((node) =>
      seen.has(node),
    );
    if (attached.some((node, i) => node !== order[i]))
      throw new Error("Supply groups in DOM order.");
    const reference = before === undefined ? attached[0] || null : before;
    if (reference && reference.parentNode !== anchorParent)
      throw new Error("before must be a child of parent.");
    anchorParent.insertBefore(this.element, reference);
    let cursor = this.element;
    for (const { nodes, entry } of matches) {
      const instance = adoptGroup
        ? adoptGroup(nodes, entry.item, entry.index)
        : new Fragment(nodes);
      if (!(instance instanceof Fragment))
        throw new TypeError("adoptGroup() must return a Fragment.");
      if (!instance.element) instance.render();
      if (
        instance.nodes().length !== nodes.length ||
        instance.nodes().some((node, i) => node !== nodes[i])
      )
        throw new Error("adoptGroup() must retain exactly the supplied nodes.");
      insertRange(instance, anchorParent, cursor.nextSibling);
      cursor = lastNode(instance);
      this.#instancesByKey.set(entry.entryKey, instance);
    }
    this.#previousEntries = matches.map((match) => match.entry);
    this.#options = { ...this.#options, groups: undefined };
  }

  #update(items) {
    const nextEntries = this.#entries(items);
    const { changes } = this.#diffEngine.diff(
      this.#previousEntries,
      nextEntries,
    );

    //  phase 1: removals
    for (const [key, change] of changes) {
      if (change.type === "remove") {
        let blockToRemove = this.#instancesByKey.get(key);

        if (blockToRemove) {
          blockToRemove.destroy();
          this.#instancesByKey.delete(key);
        }
      }
    }

    // phase 2: reconcile
    let cursor = this.element; // start at the placeholder

    nextEntries.forEach(({ entryKey: key, item }, index) => {
      const change = changes.get(key);
      let currentInstance = this.#instancesByKey.get(key);

      if (change.type === "add") {
        const itemInstance = this.#createItem(item, index);
        if (!itemInstance.element) itemInstance.render();
        this.#assertRow(itemInstance);

        currentInstance = itemInstance;

        insertRange(itemInstance, cursor.parentNode, cursor.nextSibling);
        this.#instancesByKey.set(key, itemInstance);
      } else {
        if (change.patch) {
          const dummyInstance = this.#createItem(item, index);
          currentInstance.updateProps(dummyInstance);
        }

        // move after cursor if not already in the right place
        if (cursor.nextSibling !== currentInstance.element) {
          insertRange(currentInstance, cursor.parentNode, cursor.nextSibling);
        }
      }
      cursor = lastNode(currentInstance);
    });

    this.#previousEntries = nextEntries;
  }

  #createItem(item, index) {
    return this.#mapFn(item, index);
  }

  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#pendingUpdate = null;
    for (const unsubscribe of this.#unsubscribers) unsubscribe();
    this.#unsubscribers = [];
    for (const instance of this.#instancesByKey.values()) instance.destroy();
    this.#instancesByKey.clear();
    this.#previousEntries = [];
    this.#diffEngine = new LCSDiffEngine();
    this.element?.remove();
    this.element = null;
  }

  #scheduleUpdate(fn) {
    if (this.#destroyed) return;
    this.#pendingUpdate = fn;
    if (this.#scheduled) return;
    this.#scheduled = true;

    queueMicrotask(() => {
      this.#scheduled = false;
      const update = this.#pendingUpdate;
      this.#pendingUpdate = null;
      if (!this.#destroyed) update?.();
    });
  }
}
