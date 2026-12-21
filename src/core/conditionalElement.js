import Element from "./element.js";
import LIFE_CYCLE_REGISTRY from "./utils/LIFE_CYCLE_REGISTRY.js";
import Fragment from "./fragment.js";
import { insertRange, detachRange } from "./utils/range.js";
import { registerController } from "./utils/isNotElementInstance.js";
import shallowEqual from "./utils/shallowEqual.js";
import uniqid from "./utils/uniqId.js";

/** @template T @typedef {import("../signal/Signal_instance.js").default<T>} Signal */

/**
 * @template S
 * @typedef {S extends Signal<infer V> ? V : { [K in keyof S]: S[K] extends Signal<infer V> ? V : never }} SignalValues
 */

/**
 * A renderable instance expected by ConditionalElement.
 * @template [R=any]
 * @typedef {Object} Renderable
 * @property {() => Renderable<R>} render - Render and return the instance with .element populated
 * @property {Node|null} element - DOM node produced by render()
 * @property {() => void} destroy - Cleanup method called when the instance is removed
 */

/**
 * Signal input accepted by ConditionalElement: single signal or an array of signals.
 * @template [T=any]
 * @typedef {Signal<T> | Array<Signal<T>>} SignalOrList
 */

/**
 * @typedef {Object} ConditionalOptions
 * @property {Node|Element|Fragment} [node] Retain this existing node; the callback becomes a boolean predicate.
 * @property {Node|Element|Fragment} [fallback] Retained false branch; requires node.
 * @property {Node} [parent] Anchor parent for detached content.
 * @property {Node|null} [before] Anchor insertion position within parent.
 */

/**
 * @template {Signal<any> | Signal<any>[]} S
 * @typedef {ConditionalOptions & {
 *   node: Node|Element|Fragment,
 *   when?: (values: SignalValues<S>) => boolean
 * }} ConditionalAdoptionOptions
 */

/**
 * ConditionalElement manages dynamic mounting/unmounting of views based on signal state.
 * @template {Signal<any> | Signal<any>[]} S - Signal input.
 * @template [R=any] - The type of Renderable returned by the condition function.
 */
export default class ConditionalElement {
  /**
   * Retain existing branches; hiding detaches them without releasing bindings.
   * Without when(), the source must be a single boolean signal.
   * @template {Signal<any> | Signal<any>[]} S
   * @param {S} signals
   * @param {ConditionalAdoptionOptions<S>} options
   * @returns {ConditionalElement<S>}
   */
  static adopt(signals, options) {
    if (!options || options.node === undefined)
      throw new TypeError("Conditional adoption requires node.");
    const { when, ...legacyOptions } = options;
    if (when !== undefined && typeof when !== "function")
      throw new TypeError("Conditional adoption when must be a function.");
    if (when === undefined && (Array.isArray(signals) || typeof signals?.value !== "boolean"))
      throw new TypeError("Conditional adoption requires a boolean signal or when().");
    return new ConditionalElement(signals, when || (value => value), legacyOptions);
  }

  /** @type {S} */
  #signals;
  #options;
  #retained = null;
  #fallback = null;
  /** @type {(values: SignalValues<S>) => (Renderable<R> | null | boolean)} */
  #condFn;
  /** @type {SignalValues<S> | null} */
  #lastEvaluation;
  #hasEvaluated = false;
  /** @type {Renderable<R> | null} */
  #instance = null;
  #scheduled = false;
  #pendingUpdate = null;
  #destroyed = false;
  #unsubscribers = [];

  /**
   * @param {S} signals - A signal or array of signals to bind to.
   * @param {(values: SignalValues<S>) => (Renderable<R> | null | boolean)} condFn - Function that returns a renderable instance.
   * @param {ConditionalOptions} [options]
   */
  constructor(signals, condFn, options = {}) {
    /** @type {Comment | null} */
    this.element = null;
    this.#signals = signals;
    this.#condFn = condFn;
    this.#options = options;
    const dependencies = Array.isArray(signals) ? signals : [signals];
    if (dependencies.some(signal => !signal || typeof signal.bind !== "function") || typeof condFn !== "function") {
      throw new TypeError("Expected signals and a conditional callback.");
    }
    registerController(this);
  }

  /**
   * Create a comment placeholder and start listening to signals.
   * @returns {this}
   */
  render() {
    if (this.#destroyed) throw new Error("Cannot render a destroyed controller.");
    if (this.element) return this;
    this.element = document.createComment(`m:${uniqid("_", 3)}`);

    try {
      this.#initializeAdoption();
    } catch (error) {
      this.element.remove();
      this.element = null;
      throw error;
    }

    const signalArray = Array.isArray(this.#signals)
      ? this.#signals
      : [this.#signals];
    const schedule = () => this.#scheduleUpdate(() => {
      const values = signalArray.map((signal) => signal.value);
      this.#update(Array.isArray(this.#signals) ? values : values[0]);
    });
    this.#unsubscribers = signalArray.map((signal) => signal.bind(schedule));
    schedule();

    return this;
  }

  #initializeAdoption() {
    const { node, fallback, parent, before } = this.#options;
    if (node === undefined) {
      if (fallback !== undefined) throw new TypeError("fallback requires node.");
      if (parent) parent.insertBefore(this.element, before ?? null);
      return;
    }
    const primary = this.#describeBranch(node);
    const alternate = fallback === undefined ? null : this.#describeBranch(fallback);
    const branches = alternate ? [primary, alternate] : [primary];
    const roots = branches.flatMap(branch => branch.roots);
    // Validate both branches before rendering can move nodes or attach bindings.
    for (let i = 0; i < roots.length; i++) {
      for (let j = i + 1; j < roots.length; j++) {
        if (roots[i].contains(roots[j]) || roots[j].contains(roots[i])) {
          throw new Error("Conditional branches must not share or contain nodes.");
        }
      }
    }
    if (alternate && primary.instance === alternate.instance) throw new Error("Conditional branches must be distinct.");
    const attached = roots.filter(root => root.parentNode && root.parentNode.nodeType !== 11);
    const anchorParent = parent || attached[0]?.parentNode;
    if (!anchorParent) throw new Error("Detached or empty conditional content requires parent.");
    for (const root of attached) {
      if (root.parentNode !== anchorParent) throw new Error("Conditional branches must share parent.");
    }
    if (roots.some(root => root.contains(anchorParent))) throw new Error("parent cannot be inside a conditional branch.");
    const reference = before === undefined ? attached[0] || null : before;
    if (reference && reference.parentNode !== anchorParent) throw new Error("before must be a child of parent.");
    for (const branch of branches) {
      if (branch.instance instanceof Fragment && branch.instance.element && branch.roots.slice(1).includes(reference)) {
        throw new Error("before cannot be inside a managed fragment range.");
      }
    }
    anchorParent.insertBefore(this.element, reference);
    for (const branch of branches) {
      if (!branch.instance.element) branch.instance.render();
      // Rendering a fragment can temporarily move its adopted roots off-page
      // before the first queued conditional update restores the active branch.
      LIFE_CYCLE_REGISTRY.suspendRange(branch.instance, { preserveMount: true });
    }
    this.#retained = primary.instance;
    this.#fallback = alternate?.instance || null;
    this.#options = {};
  }

  #describeBranch(value) {
    const instance = value instanceof Node ? new Element(value) : value;
    if (!(instance instanceof Element)) throw new TypeError("Expected an existing node, Element wrapper, or Fragment.");
    const collect = child => {
      if (child instanceof Fragment) {
        if (child.element) return [child.element, ...child.nodes(), child.end];
        return child.children.flatMap(collect);
      }
      const target = child instanceof Element ? child.getTargetNode() : child.element;
      return target ? [target] : [];
    };
    const roots = collect(instance);
    if ((!(instance instanceof Fragment) && roots.length !== 1) || roots.some(root => ![1, 3, 8].includes(root.nodeType))) {
      throw new TypeError("Conditional adoption requires existing Element, Text, or Comment nodes, or a Fragment.");
    }
    return { instance, roots };
  }

  /**
   * Internal update handler.
   * @param {SignalValues<S>} values - current signal value or values.
   */
  #update(values) {

    if (this.#hasEvaluated && shallowEqual(this.#lastEvaluation, values)) return;
    this.#hasEvaluated = true;
    this.#lastEvaluation = values;

    let evaluatedElement = this.#condFn(values);

    if (this.#retained) {
      if (typeof evaluatedElement !== "boolean") throw new TypeError("An adopted conditional callback must return a boolean.");
      const active = evaluatedElement ? this.#retained : this.#fallback;
      const inactive = evaluatedElement ? this.#fallback : this.#retained;
      if (inactive) detachRange(inactive);
      if (active && this.element.nextSibling !== active.element) {
        insertRange(active, this.element.parentNode, this.element.nextSibling);
        LIFE_CYCLE_REGISTRY.resumeRange(active);
      }
      if (inactive) LIFE_CYCLE_REGISTRY.suspendRange(inactive);
      return;
    }

    if (!evaluatedElement) {
      this.#cleanup();
      return;
    }
    if (evaluatedElement === this.#instance) return;
    // Check a pending Element's target before render() can add duplicate bindings.
    const target = evaluatedElement instanceof Element
      ? evaluatedElement.getTargetNode()
      : evaluatedElement.element;
    if (this.#instance && target && target === this.#instance.element) {
      if (evaluatedElement instanceof Element && this.#instance instanceof Element) {
        this.#instance.updateProps(evaluatedElement);
      }
      return;
    }
    if (typeof evaluatedElement.render !== "function" || typeof evaluatedElement.destroy !== "function") {
      throw new TypeError("A conditional callback must return a renderable instance or null.");
    }
    if (!evaluatedElement.element) evaluatedElement = evaluatedElement.render();
    this.#cleanup();
    insertRange(evaluatedElement, this.element.parentNode, this.element.nextSibling);
    this.#instance = evaluatedElement;
  }

  #cleanup() {
    if (this.#instance) {
      try {
        this.#instance.destroy();
      } catch (e) {
        // Suppress cleanup errors
      }
      this.#instance = null;
    }
  }

  /** Permanently unsubscribe and remove owned content, including a detached retained node. */
  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#pendingUpdate = null;
    for (const unsubscribe of this.#unsubscribers) unsubscribe();
    this.#unsubscribers = [];
    this.#cleanup();
    if (this.#retained) {
      LIFE_CYCLE_REGISTRY.suspendRange(this.#retained);
      this.#retained.destroy();
    }
    if (this.#fallback) {
      LIFE_CYCLE_REGISTRY.suspendRange(this.#fallback);
      this.#fallback.destroy();
    }
    this.#fallback = null;
    this.#retained = null;
    this.#lastEvaluation = undefined;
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
