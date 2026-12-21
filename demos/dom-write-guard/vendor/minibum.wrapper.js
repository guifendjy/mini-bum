// @ts-ignore

const MOUNT_FRACTION = 0.8;
const EXIT_DELAY = 100;
// Intersection ratios are rounded by browser geometry implementations.
const RATIO_TOLERANCE = 1e-7;

function observerThreshold(threshold) {
  return threshold * (1 - RATIO_TOLERANCE);
}

/** @internal Convert the desired visible area to an IntersectionObserver threshold. */
function mountThreshold(target, root) {
  if (target.width <= 0 || target.height <= 0 || root.width <= 0 || root.height <= 0)
    return null;
  return MOUNT_FRACTION *
    (Math.min(target.width, root.width) / target.width) *
    (Math.min(target.height, root.height) / target.height);
}

function viewportSize() {
  return {
    width: document.documentElement.clientWidth,
    height: document.documentElement.clientHeight,
  };
}

function reportCallbackError(error) {
  if (typeof reportError === "function") reportError(error);
  else queueMicrotask(() => { throw error; });
}

function elementsIn(root) {
  return root?.nodeType === 1 ? [root, ...root.querySelectorAll("*")] : [];
}

/** @internal One registration per DOM element, with pooled visibility observers. */
const LIFE_CYCLE_REGISTRY = {
  registry: new WeakMap(),
  // Suspended conditional content remains weakly registered until restored
  // or disposed. Only live/pending registrations need global observers.
  active: new Set(),
  groups: new Map(),
  mutationObserver: null,
  resizeObserver: null,
  viewport: null,
  hasSuspended: false,

  register({ element, onMount, replayOnVisible = false }) {
    if (this.registry.has(element)) return;
    const record = {
      element,
      onMount,
      replayOnVisible,
      cleanup: null,
      mounted: false,
      hasMounted: false,
      suspended: false,
      group: null,
      observedAt: 0,
      hasEntry: false,
      intersecting: false,
      debounceTimer: null,
      confirmExit: false,
    };
    this.registry.set(element, record);
    this.activate(record);
  },

  activate(record) {
    if (this.active.has(record)) return;
    this.initializeObservers();
    this.active.add(record);
    record.suspended = false;
    if (record.mounted && !record.replayOnVisible) return;
    this.resizeObserver?.observe(record.element, { box: "border-box" });
    // An initial observer entry supplies geometry without a synchronous
    // target layout read during Element.render().
    this.observe(record, null);
  },

  unregister(element) {
    const record = this.registry.get(element);
    if (!record) return;
    this.registry.delete(element);
    this.deactivate(record);
    this.executeUnmount(record);
  },

  deactivate(record) {
    this.stopVisibility(record);
    this.active.delete(record);
    if (!this.active.size) this.disconnectObservers();
  },

  cancelExit(record) {
    clearTimeout(record.debounceTimer);
    record.debounceTimer = null;
    record.confirmExit = false;
  },

  stopVisibility(record) {
    this.cancelExit(record);
    this.unobserve(record);
    if (record.element !== document.documentElement)
      this.resizeObserver?.unobserve(record.element);
  },

  observe(record, threshold) {
    if (record.group?.threshold === threshold) return;
    this.unobserve(record);
    let group = this.groups.get(threshold);
    if (!group) {
      group = { threshold, count: 0, observer: null };
      group.observer = new IntersectionObserver(
        entries => this.handleIntersection(group, entries),
        { threshold: threshold === null ? [0] : [0, observerThreshold(threshold)] },
      );
      this.groups.set(threshold, group);
    }
    record.group = group;
    record.observedAt = performance.now();
    record.hasEntry = false;
    group.count++;
    group.observer.observe(record.element);
  },

  unobserve(record) {
    const group = record.group;
    if (!group) return;
    record.group = null;
    group.observer.unobserve(record.element);
    if (--group.count === 0) {
      group.observer.disconnect();
      this.groups.delete(group.threshold);
    }
  },

  refresh(record) {
    if (!record.group || !record.hasEntry) return;
    this.cancelExit(record);
    // A zero-size target can report an intersection ratio of one. Force a
    // fresh entry even when it is still using the discovery observer.
    if (record.group.threshold === null) this.unobserve(record);
    this.observe(record, null);
  },

  handleIntersection(group, entries) {
    for (const entry of entries) {
      const record = this.registry.get(entry.target);
      if (!record || record.group !== group || entry.time < record.observedAt) continue;
      record.hasEntry = true;
      const target = entry.boundingClientRect;
      // The implicit observer root can report a larger top-level viewport
      // inside an iframe. Its own document viewport also limits visibility.
      const root = entry.rootBounds;
      const viewport = this.viewport || viewportSize();
      const threshold = mountThreshold(target, root ? {
        width: Math.min(root.width, viewport.width),
        height: Math.min(root.height, viewport.height),
      } : viewport);
      const hasArea = target.width > 0 && target.height > 0;
      record.intersecting = record.element.isConnected && entry.isIntersecting && hasArea;

      if (record.intersecting) {
        // Even partial reentry cancels pending cleanup.
        this.cancelExit(record);
        const visible = threshold !== null && entry.intersectionRatio >= observerThreshold(threshold) &&
          entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
        if (visible && !record.mounted) this.executeMount(record);
      } else if (record.mounted && record.replayOnVisible) {
        if (record.confirmExit) {
          record.confirmExit = false;
          this.executeUnmount(record);
        } else this.scheduleExit(record);
      }

      // Resizing may change the achievable intersection ratio. Reassign the
      // observer to the exact new threshold if the hook still needs it.
      if (record.group === group && group.threshold !== threshold)
        this.observe(record, threshold);
    }
  },

  scheduleExit(record) {
    if (record.debounceTimer !== null) return;
    record.debounceTimer = setTimeout(() => {
      record.debounceTimer = null;
      if (!record.intersecting && record.mounted && record.group) {
        // Ask for a fresh native intersection entry before cleanup. A
        // reentry just before the timer fired might not have been reported yet.
        const threshold = record.group.threshold;
        record.confirmExit = true;
        this.unobserve(record);
        this.observe(record, threshold);
      }
    }, EXIT_DELAY);
  },

  executeMount(record) {
    record.hasMounted = true;
    record.mounted = true;
    if (!record.replayOnVisible) this.stopVisibility(record);
    try {
      const cleanup = record.onMount(record.element);
      if (typeof cleanup === "function") {
        // A mount callback may synchronously dispose its owner.
        if (record.mounted) record.cleanup = cleanup;
        else cleanup();
      }
    } catch (error) {
      reportCallbackError(error);
    }
  },

  executeUnmount(record) {
    record.mounted = false;
    const cleanup = record.cleanup;
    record.cleanup = null;
    if (cleanup) {
      try { cleanup(); }
      catch (error) { reportCallbackError(error); }
    }
  },

  // Retained conditional ranges are detached deliberately. Keep their
  // registrations so replay hooks can run when they are restored.
  suspendRange(instance, { preserveMount = false } = {}) {
    if (!this.active.size && !this.hasSuspended) return;
    const roots = instance.end ? instance.nodes() : [instance.element];
    const elements = roots.flatMap(elementsIn);
    for (const element of elements) {
      const record = this.registry.get(element);
      if (!record || element.isConnected) continue;
      if (this.active.has(record)) {
        record.suspended = true;
        this.hasSuspended = true;
        this.deactivate(record);
      }
      if (record.suspended && !preserveMount) this.executeUnmount(record);
    }
  },

  resumeRange(instance) {
    if (!this.hasSuspended) return;
    const roots = instance.end ? instance.nodes() : [instance.element];
    for (const element of roots.flatMap(elementsIn)) {
      const record = this.registry.get(element);
      if (!record?.suspended) continue;
      record.suspended = false;
      // A once-only hook that was already mounted and cleaned up stays done.
      if (record.mounted || !record.hasMounted || record.replayOnVisible)
        this.activate(record);
    }
  },

  handleRemoval(mutations) {
    if (!this.active.size) return;
    for (const { removedNodes } of mutations) {
      for (const root of removedNodes) {
        // Moving an existing keyed node within the document is not removal.
        if (root.nodeType !== 1 || root.isConnected) continue;
        for (const element of elementsIn(root)) {
          const record = this.registry.get(element);
          if (record && this.active.has(record) && !element.isConnected)
            this.unregister(element);
        }
      }
    }
  },

  refreshViewport() {
    const size = viewportSize();
    if (this.viewport?.width === size.width && this.viewport?.height === size.height) return;
    this.viewport = size;
    for (const record of this.active) this.refresh(record);
  },

  onViewportResize: () => LIFE_CYCLE_REGISTRY.refreshViewport(),

  initializeObservers() {
    if (this.mutationObserver) return;
    this.viewport = viewportSize();
    this.mutationObserver = new MutationObserver(mutations => this.handleRemoval(mutations));
    this.mutationObserver.observe(document, { childList: true, subtree: true });
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(entries => {
        this.refreshViewport();
        for (const { target } of entries) {
          const record = this.registry.get(target);
          if (record) this.refresh(record);
        }
      });
      // Also account for viewport width changes caused by scrollbar changes.
      this.resizeObserver.observe(document.documentElement, { box: "border-box" });
    }
    window.addEventListener("resize", this.onViewportResize);
  },

  disconnectObservers() {
    this.mutationObserver?.disconnect();
    this.resizeObserver?.disconnect();
    this.mutationObserver = null;
    this.resizeObserver = null;
    window.removeEventListener("resize", this.onViewportResize);
  },
};

const SVG_NS = "http://www.w3.org/2000/svg";

const svgTags = new Set([
  "svg",
  "g",
  "path",
  "circle",
  "rect",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "textPath",
  "defs",
  "symbol",
  "use",
  "clipPath",
  "mask",
  "pattern",
  "marker",
  "filter",
  "linearGradient",
  "radialGradient",
  "stop",
  "feBlend",
  "feColorMatrix",
  "feComponentTransfer",
  "feComposite",
  "feConvolveMatrix",
  "feDiffuseLighting",
  "feDisplacementMap",
  "feFlood",
  "feGaussianBlur",
  "feImage",
  "feMerge",
  "feMergeNode",
  "feMorphology",
  "feOffset",
  "feSpecularLighting",
  "feTile",
  "feTurbulence",
  "animate",
  "animateMotion",
  "animateTransform",
  "set",
  "desc",
  "title",
  "metadata",
  "pattern",
  "marker",
  "foreignObject",
  "view",
]);

/**
 * Create an element intelligently by tag name.
 * Automatically chooses HTML or SVG namespace.
 * @internal
 */

// @ts-ignore
function createNode(tag) {
  if (svgTags.has(tag)) {
    return document.createElementNS(SVG_NS, tag);
  }
  return document.createElement(tag);
}

const propMap = {
  class: "className",
  for: "htmlFor",
  tabindex: "tabIndex",
  readonly: "readOnly",
  colspan: "colSpan",
  rowspan: "rowSpan",
};

/**
 * Set attributes on an Element.
 * @internal
 * @param {Node} el
 * @param {String} name
 * @param {String | Object} value
 *@returns {void}
 *
 * @ts-ignore
 *  */

function setAttr(el, name, value, state = new Map()) {
  applyValue(el, name, value, state);
}

// Only platform properties are guarded. User-defined/custom-element setters
// retain their invocation semantics, including repeated assignments.
function nativeProperty(el, name) {
  if (el.localName?.includes("-")) return false;
  const own = Object.getOwnPropertyDescriptor(el, name);
  if (own?.set || own?.get) return false;
  for (let proto = Object.getPrototypeOf(el); proto; proto = Object.getPrototypeOf(proto)) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    if (descriptor) return !!descriptor.set && /\[native code\]/.test(Function.prototype.toString.call(descriptor.set));
  }
  return false;
}

/** @internal Guard a platform property, reading live state for editable controls. */
function setProperty(el, name, value, state = new Map(), live = false) {
  // Reading rendered text can force layout; do not introduce that read merely
  // to avoid a setter. outerHTML replaces the owner itself, so it is unguarded.
  if (name === "innerText" || name === "outerText" || name === "outerHTML" || !nativeProperty(el, name) || (value !== null && typeof value === "object") || typeof value === "function" || typeof value === "symbol" || typeof value === "bigint") {
    el[name] = value;
    return;
  }
  const current = el[name];
  const normalized = typeof current === "boolean" ? Boolean(value)
    : typeof current === "number" ? Number(value)
    : typeof current === "string" ? (name === "value" && value == null ? "" : String(value))
    : value;
  // A select's value hides both "no selection" and duplicate options.
  // Native assignment selects the first match and clears other selections.
  if (name === "value" && el.localName === "select") {
    const index = Array.prototype.findIndex.call(el.options, option => option.value === normalized);
    if (el.selectedIndex !== index || (el.multiple && el.selectedOptions.length > 1)) {
      el.value = value;
    }
    return;
  }
  const key = "property:" + name;
  const previous = state.get(key);
  const content = name === "textContent" || name === "innerHTML";
  const sameShape = !content || (previous && previous.first === el.firstChild && previous.last === el.lastChild);
  const attribute = name === "className" ? "class" : name === "htmlFor" ? "for" : name.toLowerCase();
  const attributeValue = el.getAttribute?.(attribute);
  const sameAttribute = live || !previous || previous.attributeValue === attributeValue;
  // Always initialize ordinary props once (even title: "" creates an attribute).
  // Form directives compare live state even on their first application.
  // Reflected getters can hide distinct inputs (relative vs absolute href,
  // clamped numeric attributes). A new input still needs its native setter.
  if ((live || (previous && Object.is(previous.normalized, normalized))) && sameShape && sameAttribute &&
      (Object.is(current, normalized) ||
       (content && previous && Object.is(previous.input, value) && Object.is(previous.output, current)))) return;
  el[name] = value;
  if (!live) state.set(key, {
    input: value, normalized, output: el[name], attributeValue: el.getAttribute?.(attribute),
    first: content ? el.firstChild : null, last: content ? el.lastChild : null,
  });
}

function setAttribute(el, name, value, namespace) {
  const text = String(value);
  if (namespace) {
    const local = name.split(":").pop();
    if (el.getAttributeNS(namespace, local) !== text) el.setAttributeNS(namespace, name, value);
  } else if (el.getAttribute(name) !== text) el.setAttribute(name, value);
}

function removeAttribute(el, name) {
  if (el.hasAttribute(name)) el.removeAttribute(name);
}

function removeAttr(el, name, state) {
  // Removing the style attribute clears the native declaration without first
  // assigning cssText (which would recreate an already-absent attribute).
  if (name === "style" && nativeProperty(el, "style")) {
    removeAttribute(el, name);
    for (const key of state.keys()) if (key.startsWith("style:")) state.delete(key);
    return;
  }
  const prop = propMap[name] || name;
  if (name in el) {
    try {
      setProperty(el, prop, typeof el[prop] === "boolean" ? false : "", state, prop !== "textContent" && prop !== "innerHTML");
    } catch {}
  }
  removeAttribute(el, name);
}

function applyValue(el, name, value, state) {
  const isSvg = el.namespaceURI === "http://www.w3.org/2000/svg";

  if (value == null) {
    removeAttr(el, name, state);
    return;
  }

  if (isSvg) {
    if (name === "xlink:href") {
      setAttribute(el, "href", value, "http://www.w3.org/1999/xlink");
    } else if (name === "className" || name === "class") {
      // note: cannot set prop 'className' onto svg element.
      if (typeof value === "object") {
        setClasses(el, value, state);
      } else if (typeof value == "string") {
        setAttribute(el, "class", sanitizeClassString(value));
      }
    } else {
      setAttribute(el, name, value);
    }
    return;
  }

  if (name === "style") {
    setStyles(el, value, state);
    return;
  }

  if (name === "className" || name === "class") {
    setClasses(el, value, state);
    return;
  }

  if (name.startsWith("data-") || name.startsWith("aria-")) {
    setAttribute(el, name, value);
    return;
  }

  const prop = propMap[name] || name;

  if (typeof value === "boolean") {
    if (prop in el) {
      setProperty(el, prop, value, state);
    } else {
      value ? setAttribute(el, name, "") : removeAttribute(el, name);
    }
    return;
  }

  if (prop in el) {
    setProperty(el, prop, value, state);
  } else {
    setAttribute(el, name, value);
  }
}

function setClasses(el, value, state) {
  if (typeof value === "object") {
    for (const [prop, val] of Object.entries(value)) {
      const tokens = prop.split(" ").filter(Boolean).filter(token => el.classList.contains(token) !== Boolean(val));
      if (tokens.length) el.classList[val ? "add" : "remove"](...tokens);
    }
  } else {
    const text = sanitizeClassString(value);
    if (el.namespaceURI === "http://www.w3.org/2000/svg") setAttribute(el, "class", text);
    else setProperty(el, "className", text, state);
  }
}

function setStyles(el, value, state) {
  if (typeof value === "object") {
    for (const [prop, val] of Object.entries(value)) {
      if (prop === "cssText") { setStyles(el, val == null || val === false ? "" : String(val), state); continue; }
      const custom = prop.startsWith("--");
      const next = val == null || val === false ? "" : String(val);
      const read = () => custom ? el.style.getPropertyValue(prop) : el.style[prop];
      const key = "style:" + prop;
      const previous = state.get(key);
      const current = read();
      if (current === next || (previous && previous.input === next && previous.output === current)) continue;
      if (custom) {
        if (next === "") el.style.removeProperty(prop);
        else el.style.setProperty(prop, next);
      } else el.style[prop] = next;
      state.set(key, { input: next, output: read() });
    }
  } else {
    const next = sanitizeStyleString(value);
    const previous = state.get("style:cssText");
    if (el.hasAttribute("style") && (el.style.cssText === next || (previous && previous.input === next && previous.output === el.style.cssText))) return;
    // Whole-style replacement supersedes all prior per-property observations.
    for (const key of state.keys()) if (key.startsWith("style:")) state.delete(key);
    el.style.cssText = next;
    state.set("style:cssText", { input: next, output: el.style.cssText });
  }
}

function sanitizeClassString(value) {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .filter(
      (token) =>
        !/^(?:true|false|null|undefined|NaN|Infinity|-Infinity)$/.test(token),
    )
    .join(" ");
}

function sanitizeStyleString(value) {
  return value
    .replace(/\b(?:true|false|null|undefined|NaN|Infinity|-Infinity)\b/g, "")
    .trim()
    .replace(/\s*;\s*/g, ";")
    .replace(/;;+/g, ";")
    .replace(/^;|;$/g, "");
}

// @ts-ignore
/**
 * @internal
 * */
function tokenizeString(classString) {
  const merged = {};
  if (typeof classString === "string") {
    const staticClasses = classString
      .split(/\s+/) // split by any whitespace
      .filter(Boolean); // remove empty ones

    // merge into object while avoiding duplicates
    for (const cls of staticClasses) merged[cls] = true;
  }

  return merged;
}

/** @internal Last DOM node owned by a renderable. */
function lastNode(instance) {
  return instance.end || instance.element;
}

/** @internal Move a complete range, preserving node identity and order. */
function insertRange(instance, parent, before = null) {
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
function detachRange(instance) {
  if (!instance.end) instance.element?.parentNode?.removeChild(instance.element);
  else insertRange(instance, document.createDocumentFragment());
}

// A shared registry avoids importing controllers back into Element.
const controllers = new WeakSet();

/** @internal @param {object} controller */
function registerController(controller) {
  controllers.add(controller);
}

/**@internal */
// @ts-ignore
function isNotElementInstance(element) {
  return controllers.has(element);
}

// @ts-ignore
/**@internal */
function shallowEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a == null || b == null) return false;

  if (typeof a !== "object") return a === b;

  const ka = Object.keys(a);
  const kb = Object.keys(b);

  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i];
    if (a[k] !== b[k]) return false;
  }
  return true;
}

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
class Signal {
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
function $signal(initialValue) {
  return new Signal(initialValue);
}

/** @template T @param {(...args: any[]) => T} fn @param {Signal<any>[]} dependencies @returns {Signal<T>} */
function $computed(fn, dependencies) {
  return Signal.computed(fn, dependencies);
}

/** @template T @typedef {import("../signal/Signal_instance.js").default<T>} SignalInterface */
/**
 * ClassMap - A map of class names to their activation state.
 * @typedef {Record<string, boolean|string|SignalInterface<any>> & { $static?: string }} ClassMap
 * @description
 * Primary use: { "active": true, "hidden": $someSignalInterface }.
 * Use "$static" for raw class strings.
 */

/**
 * StyleMap - A map of CSS properties to their values.
 * @typedef {Record<string, string|number|SignalInterface<any>> & { $static?: string }} StyleMap
 */

/**
 * ElementProps - Configuration for Element factory functions.
 * @typedef {Record<string, any>} ElementProps
 * @property {Record<string, ElementProps>} [$descendants] Scoped selectors mapped to props for existing descendants.
 * @property {SignalInterface<Node>} [$ref] - Receives the raw DOM node reference.
 * @property {SignalInterface<String>} [$bind] - Two-way data binding for input elements.
 * @property {SignalInterface<Array>} [$bindGroup] - Two-way binding for radio/checkbox groups.
 * @property {(el: HTMLElement) => (() => void) | void} [onMount] - Runs when enough of the element is visible; may return cleanup.
 * @property {boolean} [replayOnVisible] - Replays mount after leaving and reentering visibility.
 * * @property {string|ClassMap} [class] - Accepts a static string or a ClassMap object.
 * @property {string|ClassMap} [className] - Alias for class.
 * @property {string|StyleMap} [style] - Accepts a static CSS string or a StyleMap object.
 * * @property {string|number|boolean|SignalInterface<any>} [textContent] - Static text content. (For reactive text, pass a SignalInterface to children instead).
 * * @property {Record<string, any>} [attributes] - Catch-all for additional attributes and event listeners (e.g., onclick).
 */

/**
 * ElementInterface - runtime shape of Element instances.
 *
 * @template P - The type of the properties (props)
 * @typedef {Object} ElementInterface
 * @property {HTMLElement|null} element - the underlying DOM Node or null when destroyed.
 * @property {Object} rawProps - props passed to the constructor (useful for diffing).
 * @property {Array<ElementInterface<any>|Node|string|null>} children - normalized child instances.
 * @property {(target?: Node) => ElementInterface<any>} render - (re)creates/initializes the instance and returns itself.
 * @property {() => void} destroy - cleanup and detach the element.
 * @property {(instance: ElementInterface<P>) => void} updateProps - patch this instance using another instance.
 */

/**
 * Element - runtime wrapper around DOM nodes that adds:
 *  - declarative props (attributes / properties / style / class)
 *  - event listeners (keys starting with "on")
 *  - reactive bindings (SignalInterface instances)
 *  - directives ($ref, $bind, $bindGroup, onMount)
 *
 * Notes:
 *  - Construct with a tag name (string) or an existing Node instance.
 *  - Passing SignalInterface instances as prop values will create reactive bindings.
 *  - Use special keys ($ref, $bind, $bindGroup, onMount) for directives.
 *
 * Examples: (see source file for examples)
 */

/**
 * @template [P=any]
 * @implements {ElementInterface<P>}
 */
class Element {
  #props = {};
  #writeState = new Map();
  #listeners = [];
  #bindings = [];
  #unSubs = [];
  #specialAttributes = [
    "$ref",
    "$bind",
    "$bindGroup",
    "$static",
    "onMount",
    "replayOnVisible",
  ]; // should probably be a constant somewhere else.
  #directives = {};
  #tag = "";
  #descendants = new Map();

  /**
   * Element constructor
   * @param {string|Node} [type] - tag name or existing Node
   * @param {ElementProps|null} [props] - Props of the element.
   * @param {string|number|boolean|Node|ElementInterface<any>|Array<any>|SignalInterface<any>|null} [children] - Child nodes or reactive bindings.
   */
  constructor(type = "", props = {}, children = []) {
    if (!type) throw new Error("Error: expected at least a type.");

    this.#tag = type;
    this.element = null;
    this.destroy = this.destroy.bind(this);
    this.updateProps = this.updateProps.bind(this);
    this.render = this.render.bind(this);
    this.rawProps = props || {};

    // extract props, listeners, bindings, directives
    this.#props = this.#getProps(this.rawProps);
    this.children = this.#normalizeChildren(children);
    this.#listeners = this.#getListeners(this.rawProps);
    this.#bindings = this.#getBindings(this.rawProps);
    this.#directives = this.#getDirectives(this.rawProps);
  }

  /**
   * Creates and initializes the element. When a target is provided, the
   * element is appended to that DOM node after rendering.
   * @param {Node} [target] - DOM node to append the rendered element to.
   * @returns {Element} This Element instance.
   */
  render(target) {
    if (this.element) {
      if (target) insertRange(this, target);
      return this;
    }

    this.element =
      this.#tag instanceof Node || this.#tag instanceof Element
        ? this.#tag
        : this.#createElement(this.#tag); // initialization

    this.#initialize();

    if (target) target.appendChild(this.element);

    return this;
  }

  /** @internal Read the target without initializing bindings or listeners. */
  getTargetNode() {
    return this.element || (this.#tag instanceof Node ? this.#tag : null);
  }

  #initialize() {
    // 1. apply props

    if (this.#props) this.#applyProps();
    // 2. append children
    if (this.children) this.#appendChildren();
    // 3. initialize bindings
    if (this.#bindings) this.#initializeBindings();
    // 4. initialize directives
    if (this.#directives) this.#initializeDirectives();
    // 5. attach listeners
    if (this.#isListener) this.#attachListeners();
    this.#updateDescendants();
  }

  #removeSubs() {
    // 1) run all registered cleanup/unbind functions
    if (this.#unSubs && this.#unSubs.length) {
      for (const fn of this.#unSubs) {
        try {
          if (typeof fn === "function") fn();
        } catch (e) {
          console.warn("Error running cleanup:", e);
        }
      }
      this.#unSubs.length = 0;
    }
    this.#unSubs = [];
  }
  #clearDirectives() {
    if (this.#directives.$ref) this.#directives.$ref.value = null;

    this.#directives = {};
  }
  #removeListeners() {
    // 2) remove event listeners added by this instance
    if (this.#listeners && this.#listeners.length) {
      for (const [key, handler] of this.#listeners) {
        try {
          this.element.removeEventListener(key.slice(2), handler);
        } catch (e) {
          // ignore removal errors
        }
      }
      this.#listeners.length = 0;
    }
    this.#listeners = [];
  }

  #destroyChildren() {
    // 3) recursively destroy child Element instances and unbind SignalInterface binds on DOM children
    if (this.children && this.children.length) {
      for (const child of this.children) {
        try {
          if (isInstanceOfMB(child)) {
            child.destroy();
          }
        } catch (e) {}
      }
      this.children.length = 0;
    }
    this.children = [];
  }

  /** @internal Release bindings without removing the adopted DOM node. */
  disposeBindings() {
    this.#writeState.clear();
    this.#removeSubs();
    this.#removeListeners();
    this.#clearDirectives();
    LIFE_CYCLE_REGISTRY.unregister(this.element);
    for (const binding of this.#descendants.values()) binding.disposeBindings();
    this.#descendants.clear();
  }

  destroy() {
    this.disposeBindings();
    this.#destroyChildren();

    try {
      if (this.element && this.element.parentNode) {
        this.element.parentNode.removeChild(this.element);
      }
    } catch (e) {}
    this.element = null;
  }

  updateProps(newInstance) {
    const newProps = newInstance.rawProps || {};
    const previousMount = this.#directives.onMount;
    this.#removeSubs();
    this.#removeListeners();
    if (this.#directives.$ref !== newProps.$ref && this.#directives.$ref) {
      this.#directives.$ref.value = null;
    }
    this.rawProps = newProps;
    this.#listeners = this.#getListeners(newProps);
    this.#props = this.#getProps(newProps);
    this.#bindings = this.#getBindings(newProps);
    this.#directives = this.#getDirectives(newProps);
    this.#applyProps();
    this.#attachListeners();
    this.#initializeBindings();
    // Existing lifecycle registrations remain owned by the original node.
    if (previousMount === this.#directives.onMount) {
      const mount = this.#directives.onMount;
      delete this.#directives.onMount;
      this.#initializeDirectives();
      if (mount) this.#directives.onMount = mount;
    } else {
      if (previousMount) LIFE_CYCLE_REGISTRY.unregister(this.element);
      this.#initializeDirectives();
    }
    for (let i = 0; i < newInstance.children.length; i++) {
      if (this.children[i]?.updateProps)
        this.children[i].updateProps(newInstance.children[i]);
    }
    this.#updateDescendants();
  }

  /** @internal Selector matches owned by this root; the root itself is excluded. */
  matchDescendants(selector) {
    return Array.from(this.element?.querySelectorAll?.(selector) || []);
  }

  #updateDescendants() {
    const descriptions = new Map();
    const map = this.rawProps.$descendants || {};
    if (typeof map !== "object" || Array.isArray(map))
      throw new TypeError("$descendants must be a selector-to-props map.");
    for (const [selector, props] of Object.entries(map)) {
      // Validate even when the owner's range is currently empty.
      document.createElement("div").matches(selector);
      if (
        !props ||
        typeof props !== "object" ||
        Array.isArray(props) ||
        "children" in props ||
        "$descendants" in props
      ) {
        throw new TypeError(
          "Descendant bindings require props without children or nested $descendants.",
        );
      }
      for (const node of this.matchDescendants(selector)) {
        descriptions.set(node, { ...descriptions.get(node), ...props });
      }
    }
    for (const [node, binding] of this.#descendants) {
      if (!descriptions.has(node)) {
        binding.disposeBindings();
        this.#descendants.delete(node);
      }
    }
    for (const [node, props] of descriptions) {
      const description = new Element(node, props);
      const binding = this.#descendants.get(node);
      if (binding) binding.updateProps(description);
      else this.#descendants.set(node, description.render());
    }
  }

  #createElement(type) {
    return createNode(type);
  }
  #applyProps() {
    Object.entries(this.#props).forEach(([key, value]) => {
      setAttr(this.element, key, value, this.#writeState);
    });
  }
  #appendChildren() {
    if (!this.children) return;

    this.children.forEach((child) => {
      if (!child.element) child.render();
      insertRange(child, this.element);
    });
  }

  #normalizeChildren(children) {
    // flatten nested arrays
    const flatten = (input) => {
      if (!Array.isArray(input)) return [input];
      return input.reduce((acc, item) => acc.concat(flatten(item)), []);
    };

    return flatten(children)
      .map((child) => {
        // ignore null / undefined / false (common in JSX-like usage)
        if (child == null || child === false) return null;

        // already an Element-like instance
        if (isInstanceOfMB(child)) {
          return child;
        }

        // raw DOM node(not quite necessary but the listElement uses comment markers for each rendered node-> and there are not wrapped with this el.
        if (child instanceof Node) {
          return new Element(child);
        }

        // reactive SignalInterface -> wrap in an Element around a text node with a binding to textContent
        if (this.#isSignalInterface(child)) {
          return new Element(document.createTextNode(""), {
            textContent: child,
          });
        }

        // primitives (string/number/boolean) -> wrap in an Element around a text node
        return new Element(document.createTextNode(""), {
          textContent: String(child),
        });
      })
      .filter((v) => v);
  }

  #attachListeners() {
    if (!this.#listeners.length) return;
    this.#listeners.forEach(([key, value]) => {
      this.element.addEventListener(key.slice(2), value);
    });
  }

  #initializeBindings() {
    if (!this.#bindings.length) return;
    this.#bindings.forEach(([attribute, value]) => {
      if (attribute !== "sub") {
        // regular attr binding
        let unbindMethod = value.bind((value) => {
          setAttr(this.element, attribute, value, this.#writeState);
        });
        this.#unSubs.push(unbindMethod);
      } else {
        // sub attribute binding
        Object.entries(value).forEach(([subAttr, subBindings]) => {
          subBindings.forEach(([key, val]) => {
            let unbindMethod = val.bind((value) => {
              setAttr(this.element, subAttr, { [key]: value }, this.#writeState); // this only supports className and style for now since those are the only ones with sub attributes but it can be extended to support more in the future if needed (like data- or aria- attributes).
            });
            this.#unSubs.push(unbindMethod);
          });
        });
      }
    });
  }
  #initializeDirectives() {
    if (!Object.entries(this.#directives).length) return;

    Object.entries(this.#directives).forEach(([directive, value]) => {
      switch (directive) {
        case "$ref":
          if (this.#isSignalInterface(value)) {
            value.value = this.element; // provide ref to element outside ot the its context. becomes null when the element is removed. HELPS WITH GC
          } else
            throw new Error(
              `Error: expected a SignalInterface to hold the reference of the Node but got: `,
              value,
            );
          break;
        case "$bind":
          if (this.#isSignalInterface(value)) {
            this.#twoWayBinding(this.element, value);
          } else
            throw new Error(
              `Error: expected a SignalInterface to hold the reference of the Node but got: `,
              value,
            );
          break;
        case "$bindGroup":
          if (this.#isSignalInterface(value)) {
            this.#twoWayBindingGroup(this.element, value);
          } else
            throw new Error(
              `Error: expected a SignalInterface to hold the reference of the Node but got: `,
              value,
            );
          break;
        case "onMount":
          if (typeof value === "function") {
            LIFE_CYCLE_REGISTRY.register({
              element: this.element,
              onMount: value,
              // optional: if true, re-execute mount/unmount on visibility toggle. If false, execute once and only cleanup on DOM removal.
              replayOnVisible: this.#directives?.replayOnVisible || false,
            });
          }
      }
    });
  }

  // utils
  #getProps(props) {
    return Object.fromEntries(
      Object.entries(props)
        .map(([key, value]) => {
          if (key === "class" || key === "className" || key === "style") {
            if (value && typeof value === "object") {
              if (value?.["$static"])
                // this is a special attribute
                value = { ...value, ...tokenizeString(value["$static"]) };

              return [
                key,
                Object.fromEntries(
                  Object.entries(value)
                    .map(([k, v]) => {
                      return this.#isSpecial(k)
                        ? false
                        : this.#isSignalInterface(v)
                          ? [k, v.value]
                          : [k, v];
                    })
                    .filter((v) => v),
                ),
              ];
            }
          }
          return (
            !this.#isSignalInterface(value) &&
            !this.#isListener(key) &&
            !this.#isSpecial(key) && [key, value]
          );
        })
        .filter((v) => v),
    );
  }

  #getListeners(props) {
    return Object.entries(props)
      .map(([key, value]) => this.#isListener(key) && [key, value])
      .filter((v) => v);
  }

  #getBindings(props) {
    return Object.entries(props)
      .map(([key, value]) => {
        if (key === "class" || key === "className" || key === "style") {
          if (value && typeof value === "object") {
            const subSigbindings = Object.entries(value).filter(
              ([k, v]) => this.#isSignalInterface(v) && !this.#isSpecial(k),
            );
            if (subSigbindings.length)
              return ["sub", { [key]: subSigbindings }];
          }
        }
        if (this.#isSignalInterface(value) && !this.#isSpecial(key)) {
          return [key, value];
        }
        return false;
      })
      .filter((v) => v);
  }
  #getDirectives(props) {
    return Object.fromEntries(
      Object.entries(props)
        .map(([key, value]) => {
          if (this.#isSpecial(key)) {
            return [key, value];
          }
        })
        .filter((v) => v),
    );
  }

  // utils
  #twoWayBinding(el, sig) {
    const valueType = typeState(sig.value); // keeps track of the value type to keeps SignalInterface's value type's stability.
    const { prop, event, tag } = this.#getBindingOptions(el);

    if (tag == "select") return this.#bindSelect(el, sig); // handle select binding multiple=true or not

    let updating = false;

    // update DOM when SignalInterface changes
    const unsub = sig.bind((v) => {
      if (updating) return;
      updating = true;
      setProperty(el, prop, valueType.convert(v), this.#writeState, true);
      updating = false;
    });
    this.#unSubs.push(unsub);

    // update SignalInterface when DOM changes
    const bindHandler = () => {
      if (updating) return;
      updating = true;
      // keep value type of SignalInterface intact
      sig.value = valueType.convert(el[prop]);
      updating = false;
    };
    this.element.addEventListener(event, bindHandler);
    this.#listeners.push(["on" + event, bindHandler]); // save for when el gets detroyed or props gets updated.(scopes gets updated)
  }

  #bindSelect(el, sig) {
    const isMultiple = el.multiple;

    let updating = false;

    // --- Sync DOM when SignalInterface changes ---
    const unsub = sig.bind((value) => {
      if (updating) return;
      updating = true;

      if (!isMultiple) {
        // ensure DOM receives string
        setProperty(el, "value", value == null ? "" : String(value), this.#writeState, true);
      } else {
        // value must be an array; if not, convert to empty array
        const arr = Array.isArray(value) ? value : [];
        const set = new Set(arr.map(String));

        for (const opt of el.options) {
          setProperty(opt, "selected", set.has(opt.value), this.#writeState, true);
        }
      }

      updating = false;
    });

    // keep constraint
    // (you already have this pattern in your Element class)
    this.#unSubs.push(unsub);

    // --- Sync SignalInterface when DOM changes ---
    const handler = () => {
      if (updating) return;
      updating = true;

      if (!isMultiple) {
        sig.value = el.value;
      } else {
        sig.value = Array.from(el.selectedOptions).map((o) => o.value);
      }

      updating = false;
    };

    el.addEventListener("change", handler);
    this.#listeners.push(["onchange", handler]);
  }

  #twoWayBindingGroup(el, sig) {
    const { event, type } = this.#getBindingOptions(el);
    let updating = false;

    if (type === "radio") {
      const radioType = typeState(sig.value); // keeps track of the value type to keeps SignalInterface's value type's stability.

      if (radioType.type == "object") {
        // to avoid it breaking
        sig.value = "";
        console.warn("use a primite for group of radio inputs.", el); // need a better message here fs.
      }

      const onChange = function ({ target }) {
        if (updating) return;
        updating = true;
        sig.value = radioType.convert(target.value);
        updating = false;
      };

      el.addEventListener("change", onChange);

      let unsub = sig.bind((v) => {
        if (updating) return;
        updating = true;
        setProperty(el, "checked", radioType.convert(el.value) == v, this.#writeState, true);
        updating = false;
      });

      this.#unSubs.push(unsub);
      this.#listeners.push(["on" + event, onChange]);
      return;
    }

    if (type == "checkbox") {
      let checkType = typeState(sig.value[0] || sig.value || ""); // fallback to string since it's common
      if (!Array.isArray(sig.value)) {
        // to avoid it breaking
        sig.value = [sig.value];
        console.warn("use an array for group of checkbox inputs.", el); // need a better message here fs.
      }

      const onChange = function ({ target }) {
        if (updating) return;
        updating = true;
        sig.value = [
          ...(sig.value || []).filter((item) => item != target.value),
          target.checked && checkType.convert(target.value),
        ].filter((v) => v);
        updating = false;
      };

      el.addEventListener("change", onChange);

      const unsub = sig.bind((v) => {
        if (updating) return;
        updating = true;
        setProperty(el, "checked", (v || []).some(
          (item) => checkType.convert(el.value) == item,
        ), this.#writeState, true);
        updating = false;
      });

      this.#unSubs.push(unsub);
      this.#listeners.push(["on" + event, onChange]);
      return;
    }
    console.warn(
      "Warning: $bindGroup is being used on unauthorised element",
      el,
    );
  }

  #getBindingOptions(el) {
    const tag = el.tagName.toLowerCase();
    const type = el.type;
    const isCheckable = type === "checkbox" || type === "radio";

    const prop = isCheckable ? "checked" : tag === "details" ? "open" : "value";

    const event =
      isCheckable || tag === "select"
        ? "change"
        : tag === "details"
          ? "toggle"
          : "input";

    return { prop, event, type, tag };
  }

  #isSignalInterface(value) {
    return (
      typeof value == "object" &&
      Signal.isSignal(value) &&
      typeof value.bind === "function"
    );
  }

  #isSpecial(value) {
    return (
      this.#specialAttributes.some((keywrd) => value === keywrd) ||
      (typeof value === "string" && value.startsWith("$"))
    );
  }
  #isListener(value) {
    return value.startsWith("on") && !this.#isSpecial(value);
  }
}

// grabs a value and keeps track of its type and you can then convert it to keep it stable
// @ts-ignore
const typeState = (val) => ({
  type: val instanceof Date ? "date" : typeof val,
  convert(v) {
    if (this.type === "number") return isNaN(v) || v === "" ? 0 : Number(v);
    if (this.type === "boolean") return v === "true" || v === true;
    if (this.type === "date") return new Date(v);
    return v;
  },
});

// @ts-ignore
function isInstanceOfMB(element) {
  return element instanceof Element || isNotElementInstance(element); // or is ConditionalElement or ListElement
}

/**
 * Internal LCS reconciliation over keyed entries, not DOM wrappers.
 *
 * identityKey: caller-supplied string or finite number identifying an item.
 * occurrence: zero-based position among items with the same identityKey.
 * entryKey: collision-safe encoding of identityKey's type, value and occurrence.
 * Unique identity keys survive reordering. Duplicate keys match by occurrence,
 * not object identity; removing the first duplicate reuses its entry for the next.
 * No random IDs, object registry, cloning, or implicit state preservation occurs.
 * Callers retain nextEntries as their next previousEntries after reconciliation.
 * Adoption uses createEntries too, so seeded and subsequently diffed keys agree.
 * @internal
 */
class LCSDiffEngine {
  createEntries(items, getKey) {
    const occurrences = new Map();
    return items.map((item, index) => {
      const identityKey = getKey(item, index);
      if (typeof identityKey !== "string" &&
          !(typeof identityKey === "number" && Number.isFinite(identityKey))) {
        throw new TypeError("Item keys must be strings or finite numbers.");
      }
      const occurrence = occurrences.get(identityKey) || 0;
      occurrences.set(identityKey, occurrence + 1);
      const entryKey = JSON.stringify([typeof identityKey, identityKey, occurrence]);
      return { identityKey, occurrence, entryKey, item, index };
    });
  }

  #LCSKeys(oldArr, newArr) {
    const n = oldArr.length,
      m = newArr.length;
    const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));

    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= m; j++) {
        if (oldArr[i - 1].entryKey === newArr[j - 1].entryKey) {
          dp[i][j] = dp[i - 1][j - 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
      }
    }

    const seq = [];
    let i = n,
      j = m;
    while (i > 0 && j > 0) {
      if (oldArr[i - 1].entryKey === newArr[j - 1].entryKey) {
        seq.unshift(oldArr[i - 1].entryKey);
        i--;
        j--;
      } else if (dp[i - 1][j] > dp[i][j - 1]) {
        i--;
      } else {
        j--;
      }
    }

    return seq;
  }

  /** Compare explicit snapshots; this engine retains no hidden previous state. */
  diff(previousEntries, nextEntries) {
    // Limit LCS computation to the changed middle.
    let start = 0;
    let oldEnd = previousEntries.length - 1;
    let newEnd = nextEntries.length - 1;

    while (
      start <= oldEnd &&
      start <= newEnd &&
      previousEntries[start].entryKey === nextEntries[start].entryKey
    ) {
      start++;
    }
    while (
      oldEnd >= start &&
      newEnd >= start &&
      previousEntries[oldEnd].entryKey === nextEntries[newEnd].entryKey
    ) {
      oldEnd--;
      newEnd--;
    }

    const dirtyOld = previousEntries.slice(start, oldEnd + 1);
    const dirtyNew = nextEntries.slice(start, newEnd + 1);

    const middleLcsKeys =
      dirtyOld.length > 0 && dirtyNew.length > 0
        ? this.#LCSKeys(dirtyOld, dirtyNew)
        : [];

    const lcsKeys = [
      ...previousEntries.slice(0, start).map((entry) => entry.entryKey),
      ...middleLcsKeys,
      ...previousEntries.slice(oldEnd + 1).map((entry) => entry.entryKey),
    ];

    // Describe reconciliation using entry keys, never DOM nodes.
    const instructionMap = new Map();
    const oldKeyMap = new Map(
      previousEntries.map((entry, index) => [entry.entryKey, { item: entry.item, index }]),
    );
    const newKeys = new Set(nextEntries.map((entry) => entry.entryKey));

    // Removals
    for (const entry of previousEntries) {
      if (!newKeys.has(entry.entryKey)) instructionMap.set(entry.entryKey, { type: "remove" });
    }

    // Add / Keep / Move
    let lcsPtr = 0;
    for (const entry of nextEntries) {
      const key = entry.entryKey;
      const oldEntry = oldKeyMap.get(key);

      if (!oldEntry) {
        instructionMap.set(key, { type: "add", value: entry });
      } else {
        const isLCS = key === lcsKeys[lcsPtr];
        const isPatched = oldEntry.item !== entry.item || oldEntry.index !== entry.index;

        if (isLCS) {
          instructionMap.set(key, { type: "keep", patch: isPatched });
          lcsPtr++;
        } else {
          instructionMap.set(key, { type: "move", patch: isPatched });
        }
      }
    }

    return { changes: instructionMap, nextEntries };
  }
}

// @ts-ignore
/**@internal */
function uniqid(prefix = "", length = 10) {
  const random = Math.random().toString(36).substring(2); // Generate a random base-36 string
  const timestamp = Date.now().toString(36); // Add a timestamp for uniqueness
  const uniqueId = (random + timestamp).substring(0, length); // Ensure the desired length
  return prefix ? `${prefix}_${uniqueId}` : uniqueId; // Add prefix if provided
}

/** @typedef {{ $descendants?: Record<string, import('./element.js').ElementProps> }} FragmentProps */

/** A persistent, wrapper-free range of sibling nodes. */
class Fragment extends Element {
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
class ListElement {
  /**
   * Adopt existing rows, then create, patch, move, and remove rows normally.
   * @template T
   * @param {import("../signal/Signal_instance.js").default<T[]>} signal
   * @param {ListAdoptionOptions<T>} options
   * @returns {ListElement<T>}
   */
  static adopt(signal, options) {
    if (!options || typeof options.key !== "function" || typeof options.render !== "function")
      throw new TypeError("List adoption requires key() and render().");
    const hasNodes = options.nodes !== undefined;
    const hasGroups = options.groups !== undefined;
    if (hasNodes === hasGroups)
      throw new TypeError("List adoption requires exactly one of nodes or groups.");
    if (hasNodes ? typeof options.nodeKey !== "function" : typeof options.groupKey !== "function")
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
class ConditionalElement {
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

/**@internal */
function _init_() {
  // NOTE: in next patch we can make 'adopt' not require to call '.render()' on the returned element, but for now we keep it as is to avoid breaking existing code.
  const list = Object.assign(listRendering(), { adopt: ListElement.adopt });
  const cond = Object.assign(conditional(), {
    adopt: ConditionalElement.adopt,
  });
  return new Proxy(
    {},
    {
      get(target, tag) {
        if (tag === "$") {
          return query();
        }
        if (tag === "cond") {
          return cond;
        }

        if (tag === "list") {
          return list;
        }
        if (tag === "fragment") {
          return fragmentRendering();
        }

        // regular element - accept (attrs?), (child|children), or (...children)
        return (...args) => {
          const normalize = (input) => {
            if (input == null) return { attributes: null, children: null };
            if (Array.isArray(input))
              return { attributes: null, children: input };

            // If input is already an Element-like instance (including Conditional/List or anything with render),
            // treat it as a single child rather than attributes.
            if (
              input instanceof Element ||
              input instanceof ConditionalElement ||
              input instanceof ListElement ||
              (input && typeof input.render === "function")
            ) {
              return { attributes: null, children: [input] };
            }

            if (
              typeof input === "object" &&
              !input.bind &&
              !(input instanceof Node)
            ) {
              const { children, ...attrs } = input;
              return {
                attributes: Object.keys(attrs).length ? attrs : null,
                children:
                  children === undefined
                    ? null
                    : Array.isArray(children)
                      ? children
                      : [children],
              };
            }
            // primitives, Node, signal, functions, etc. => single child
            return { attributes: null, children: [input] };
          };

          let attributes = null;
          let children = null;

          if (args.length === 0) ; else if (args.length === 1) {
            const n = normalize(args[0]);
            attributes = n.attributes;
            children = n.children;
          } else {
            // multiple args treated as children: <tag(a, b, c)>
            attributes = null;
            children = args;
          }

          return new Element(tag, attributes, children);
        };
      },
    },
  );
}

/**@internal */
function conditional() {
  return function (signals, callback, options) {
    return new ConditionalElement(signals, callback, options);
  };
}

/**@internal */
function listRendering() {
  return function (signal, callback, options) {
    return new ListElement(signal, callback, options);
  };
}

/**@internal */
function fragmentRendering() {
  return function (...children) {
    if (
      children.length === 1 &&
      children[0] &&
      Object.getPrototypeOf(children[0]) === Object.prototype
    ) {
      const { children: content = [], ...props } = children[0];
      return new Fragment(Array.isArray(content) ? content : [content], props);
    }
    return new Fragment(children);
  };
}

/**@internal */
function sanitizeQuery(query) {
  if (Array.isArray(query)) {
    // array of selector strings
    if (query.every((q) => typeof q === "string")) {
      const seen = new Set();
      const unique = [];
      const dupes = [];
      for (const q of query) {
        if (seen.has(q)) dupes.push(q);
        else {
          seen.add(q);
          unique.push(q);
        }
      }
      if (dupes.length) {
        console.warn("Duplicate selector(s) found and ignored:", [
          ...new Set(dupes),
        ]);
        query = unique;
      }
    } else if (query.every((q) => q instanceof Node)) {
      // array of Nodes
      const seen = new Set();
      const unique = [];
      for (const n of query) {
        if (!seen.has(n)) {
          seen.add(n);
          unique.push(n);
        }
      }
      if (unique.length !== query.length) {
        console.warn("Duplicate DOM Node(s) found and ignored.");
        query = unique;
      }
    }
  } else if (query instanceof NodeList || query instanceof HTMLCollection) {
    const arr = Array.from(query);
    const seen = new Set();
    const unique = [];
    for (const n of arr) {
      if (!seen.has(n)) {
        seen.add(n);
        unique.push(n);
      }
    }
    if (unique.length !== arr.length) {
      console.warn("Duplicate NodeList/HTMLCollection entries removed.");
      query = unique;
    }
  }

  return query;
}

/**@internal */
function query() {
  return (query, attributes = {}) => {
    // detect duplicated queries and collapse them to unique while warning
    sanitizeQuery(query);

    let nodes = [];

    // Handle different input types
    if (typeof query === "string") {
      nodes = [document.querySelector(query)];
    } else if (query instanceof Node) {
      nodes = [query];
    } else if (
      Array.isArray(query) &&
      query.every((q) => typeof q === "string")
    ) {
      const qNodes = query.map((q) => {
        let n = document.querySelector(q);
        if (!n) {
          console.error(`Error: failed to find Node '${q}' at:`, query);
          return q;
        }
        return n;
      });
      nodes = qNodes;
    } else if (query instanceof NodeList || query instanceof HTMLCollection) {
      nodes = Array.from(query);
    } else {
      throw new Error(
        "Invalid query: must be a selector(string), Node, NodeList, HTMLCollection, or array of selector.",
      );
    }

    // Map each DOM node to an Element instance
    let elms = nodes.map((node) => {
      let { children, ...rest } = Object.assign({}, attributes);
      return new Element(node, rest, children).render();
    });
    return elms.length === 1 ? elms[0] : elms; // return single element or array.
  };
}

// 🍬 MINI BUM LIBRARY - CREATE DOM ELEMENTS OR ADD REACTIVITY TO EXISTING ELEMENTS🍬
/**
 * @license MIT
 * Copyright © 2025 Dads Guifendjy Paul
 *
 * This project is open source under the MIT License.
 * You are free to use, modify, and distribute this code as you wish.
 * Attribution is appreciated but not required.
 *
 * This is an educational project that explores state management,
 * reactive UI patterns, and DOM rendering using plain JavaScript.
 *
 * Intended as a learning tool and a lightweight alternative to more
 * complex front-end frameworks. Not intended for production use (yet!).
 *
 * See LICENSE file for full terms. 🍬
 */

/**
 * Type helpers exposed for TypeScript-aware editors and d.ts generation.
 *
 * Note: For full TypeScript semantics you can redeclare in a .d.ts:
 *   type Writable<T> = { -readonly [K in keyof T]: T[K] }
 */

/** @template T @typedef {import("../signal/Signal_instance.js").default<T>} Signal */

/**
 * @typedef {import("../core/element.js").default<any>} ElementInterface
 */

/**
 * @typedef {{
 * (...children: (Node|string|number|boolean|null|undefined|Signal<any>|ElementInterface|import("../core/listElement.js").default<any>|import("../core/conditionalElement.js").default<any>|any[])[]): import("../core/fragment.js").default;
 * (options: import("../core/fragment.js").FragmentProps & { children?: any }): import("../core/fragment.js").default;
 * }} FragmentFactory
 *
 * Creates a managed sibling range; accepts children or { children, $descendants }.
 *
 * @example
 * E.fragment(
 *   E.div("Fragment Child 1"),
 *   E.div("Fragment Child 2"),
 *   E.div("Fragment Child 3")
 * );
 */

/**
 * @callback TextFactory
 * @template T
 * @param {string|number|Signal<any>} text
 * @returns {ElementInterface}
 *
 * Creates a reactive text node.
 *
 * @example
 * E.text($signal("Hello, World!"));
 */

/**
 * @typedef {(<T>(signal: Signal<T[]>, mapFn: (item: T, index: number) => ElementInterface, options?: import("../core/listElement.js").ListOptions<T>) => import("../core/listElement.js").default<T>) & { adopt: typeof import("../core/listElement.js").default.adopt }} ListFactory
 */

/**
 * @typedef {(<S extends Signal<any> | Signal<any>[]>(signals: S, condFn: (value: import("../core/conditionalElement.js").SignalValues<S>) => ElementInterface | null | boolean, options?: import("../core/conditionalElement.js").ConditionalOptions) => import("../core/conditionalElement.js").default<S>) & { adopt: typeof import("../core/conditionalElement.js").default.adopt }} CondFactory
 */

/**
 * @template T
 * @typedef {Object} Writable
 * @description
 * A lightweight JSDoc placeholder for "writable" mapped types.
 * For exact TypeScript behavior, declare `type Writable<T> = {-readonly [K in keyof T]: T[K]}` in a .d.ts file.
 */

/**
 * @template [T=any]
 * @typedef {{
 * (query: string | Node, attributes?: ElementProps): ElementInterface;
 * (query: string[] | NodeList | HTMLCollection, attributes?: ElementProps): ElementInterface[];
 * }} Query
 */

/**
 * @typedef {Object} ElementFactory
 * @property {FragmentFactory} fragment - Create a document fragment
 * @property {ListFactory} list - Create a reactive foreach list
 * @property {CondFactory} cond - Create a conditional renderer
 * @property {Query} $ - Query existing DOM nodes and add reactivity
 */

/**
 * @typedef {import("../core/element.js").ElementProps} ElementProps
 */

/**
 * @typedef {ElementFactory & {
 *   [K in keyof HTMLElementTagNameMap]:
 *     (...args: any[]) => ElementInterface
 * }} FullElementFactory
 */

/** @type {FullElementFactory} */
const E = _init_();

export { $computed, $signal, E as default };
