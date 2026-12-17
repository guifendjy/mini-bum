import shallowEqual from "../core/utils/shallowEqual.js";
// Bundled entry points can supply dependencies from different Signal classes.
const invalidate = Symbol.for("minibum.signal.invalidate");
const signalBrand = Symbol.for("minibum.signal");

/**
 * Public signal instance shape returned by $signal and $computed.
 *
 * Lightweight observable Signal.
 *
 *
 * - Holds a value and notifies subscribed observers when the value changes.
 * - Notifications are batched and delivered on a microtask (queueMicrotask).
 *
 * @template T
 */
export default class Signal {
  static #queue = new Set();
  static #scheduled = false;
  #observers = new Set();
  #currentValue;
  #compute = null;
  #dirty = false;
  #dependencies = [];
  #upstream = [];

  /** @internal Recognize MiniBum signals across independently built entrypoints. */
  static isSignal(value) {
    return (
      value != null &&
      value[signalBrand] === true &&
      typeof value.bind === "function"
    );
  }

  /**
   * Create a Signal.
   * @param {T | (() => T)} value Initial value or thunk that returns the initial value.
   */
  constructor(value) {
    Object.defineProperty(this, signalBrand, { value: true });
    this.#currentValue = typeof value === "function" ? value() : value;
  }

  /**
   * Update the signal's value.
   * @param {T} newVal
   */
  set value(newVal) {
    if (shallowEqual(this.#currentValue, newVal)) return;
    this.#currentValue = newVal;
    this.#invalidateDependents();

    Signal.#queue.add(this);
    if (!Signal.#scheduled) {
      Signal.#scheduled = true;
      queueMicrotask(() => {
        this.#flushQueue();
      });
    }
  }

  // Only internal dependency callbacks participate in invalidation. User
  // callbacks, including DOM bindings, still run in the notification queue.
  #invalidateDependents() {
    for (const observer of this.#observers) observer[invalidate]?.();
  }

  /** @internal Mark a subscribed computation stale once per write batch. */
  [invalidate]() {
    if (this.#dirty) return;
    this.#dirty = true;
    this.#invalidateDependents();
  }

  #refresh() {
    if (!this.#dirty) return;
    const next = this.#compute();
    this.#dirty = false;
    // Use the setter so a read before the flush cannot swallow a notification.
    this.value = next;
  }

  /**
   * Get the current value.
   * @returns {T}
   */
  get value() {
    if (this.#compute && !this.#upstream.length)
      this.#currentValue = this.#compute();
    else if (this.#dirty) this.#refresh();
    return this.#currentValue;
  }

  /**
   * Subscribe to value updates.
   * @param {(value: T) => void} callback
   * @returns {() => void} Unsubscribe function.
   */
  bind(callback) {
    if (!this.#observers.has(callback)) {
      if (!this.#observers.size && this.#compute) {
        this.#currentValue = this.#compute();
        this.#dirty = false;
        const refresh = () => this.#refresh();
        refresh[invalidate] = () => this[invalidate]();
        this.#upstream = [...new Set(this.#dependencies)].map(dep =>
          typeof dep[invalidate] === "function"
            ? dep.bind(refresh)
            // Older bundles only notify via bind.
            : dep.bind(() => { this.value = this.#compute(); }),
        );
      }
      this.#observers.add(callback);
      callback(this.value);
      return () => {
        this.#observers.delete(callback);
        if (!this.#observers.size) {
          this.#upstream.forEach((stop) => stop());
          this.#upstream = [];
        }
      };
    }
    return () => {};
  }

  /**
   * Create a derived signal computed from this signal.
   * @template U
   * @param {(v: T) => U} fnc Mapping function.
   * @returns {Signal<U>}  <-- Fixed: Using Class name 'Signal' instead of SignalInstance
   */
  derived(fnc) {
    return Signal.computed(fnc, [this]);
  }

  /**
   * Create a computed signal from multiple dependencies.
   * @template R
   * @param {(...args: any[]) => R} fn
   * @param {Array<Signal<any>>} dependencies
   * @returns {Signal<R>}
   */
  static computed(fn, dependencies) {
    dependencies = [...dependencies];
    const getDepValues = () => dependencies.map((dep) => dep.value);
    const out = new Signal(fn(...getDepValues()));
    out.#compute = () => fn(...getDepValues());
    out.#dependencies = dependencies;
    return out;
  }

  #notify() {
    if (!this.#observers.size) return;
    this.#observers.forEach((callback) => callback(this.value));
  }

  #flushQueue() {
    for (const sig of Signal.#queue) {
      sig.#notify();
    }
    Signal.#queue.clear();
    Signal.#scheduled = false;
  }
}

/** @template T @param {T | (() => T)} initialValue @returns {Signal<T>} */
export function $signal(initialValue) {
  return new Signal(initialValue);
}

/** @template T @param {(...args: any[]) => T} fn @param {Signal<any>[]} dependencies @returns {Signal<T>} */
export function $computed(fn, dependencies) {
  return Signal.computed(fn, dependencies);
}
