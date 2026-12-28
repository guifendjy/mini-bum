import { blockedAttribute, safeURL, urlAttribute } from "./dom-policy.js";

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

export default function setAttr(el, name, value, state = new Map()) {
  // Strings are never parsed as HTML. Keep the native brand intact when
  // the caller supplies a browser-created TrustedHTML object.
  if (name === "innerHTML") {
    // Template markup lives in a separate DocumentFragment.
    const contents = el.localName === "template" && el.content ? el.content : el;
    if (value == null) {
      state.delete("trustedHTML");
      setProperty(contents, "textContent", "", state);
      return;
    }
    if (!globalThis.trustedTypes?.isHTML(value))
      throw new TypeError("MiniBum innerHTML requires TrustedHTML. Use textContent for strings.");
    const previous = state.get("trustedHTML");
    if (previous?.value === value && previous.first === contents.firstChild &&
        previous.last === contents.lastChild && previous.output === el.innerHTML) return;
    el.innerHTML = value;
    state.set("trustedHTML", {
      value, output: el.innerHTML, first: contents.firstChild, last: contents.lastChild,
    });
    return;
  }
  if (blockedAttribute(name))
    throw new TypeError("Unsafe MiniBum attribute: " + name);
  if (urlAttribute(name)) {
    const safe = safeURL(el.localName, name, value);
    const xlink = name.toLowerCase() === "xlink:href" &&
      el.namespaceURI === "http://www.w3.org/2000/svg";
    if (safe == null) {
      // Do not write an empty URL property before removal (e.g. img.src).
      if (xlink) el.removeAttributeNS("http://www.w3.org/1999/xlink", "href");
      else removeAttribute(el, name);
    } else if (xlink) {
      setAttribute(el, "xlink:href", safe, "http://www.w3.org/1999/xlink");
    } else {
      applyValue(el, name, safe, state);
    }
    return;
  }
  applyValue(el, name, value, state);
}

// Only platform properties are guarded. User-defined/custom-element setters
// retain their invocation semantics, including repeated assignments.
function nativeProperty(el, name) {
  if (el.localName?.includes("-")) return false;
  const own = Object.getOwnPropertyDescriptor(el, name);
  if (own?.set || own?.get) return false;
  for (
    let proto = Object.getPrototypeOf(el);
    proto;
    proto = Object.getPrototypeOf(proto)
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    if (descriptor)
      return (
        !!descriptor.set &&
        /\[native code\]/.test(Function.prototype.toString.call(descriptor.set))
      );
  }
  return false;
}

/** @internal Guard a platform property, reading live state for editable controls. */
export function setProperty(el, name, value, state = new Map(), live = false) {
  // Reading rendered text can force layout; do not introduce that read merely
  // to avoid a setter.
  if (
    name === "innerText" ||
    name === "outerText" ||
    !nativeProperty(el, name) ||
    (value !== null && typeof value === "object") ||
    typeof value === "function" ||
    typeof value === "symbol" ||
    typeof value === "bigint"
  ) {
    el[name] = value;
    return;
  }
  const current = el[name];
  const normalized =
    typeof current === "boolean"
      ? Boolean(value)
      : typeof current === "number"
        ? Number(value)
        : typeof current === "string"
          ? name === "value" && value == null
            ? ""
            : String(value)
          : value;
  // A select's value hides both "no selection" and duplicate options.
  // Native assignment selects the first match and clears other selections.
  if (name === "value" && el.localName === "select") {
    const index = Array.prototype.findIndex.call(
      el.options,
      (option) => option.value === normalized,
    );
    if (
      el.selectedIndex !== index ||
      (el.multiple && el.selectedOptions.length > 1)
    ) {
      el.value = value;
    }
    return;
  }
  const key = "property:" + name;
  const previous = state.get(key);
  const content = name === "textContent";
  const sameShape =
    !content ||
    (previous &&
      previous.first === el.firstChild &&
      previous.last === el.lastChild);
  const attribute =
    name === "className"
      ? "class"
      : name === "htmlFor"
        ? "for"
        : name.toLowerCase();
  const attributeValue = el.getAttribute?.(attribute);
  const sameAttribute =
    live || !previous || previous.attributeValue === attributeValue;
  // Always initialize ordinary props once (even title: "" creates an attribute).
  // Form directives compare live state even on their first application.
  // Reflected getters can hide distinct inputs (relative vs absolute href,
  // clamped numeric attributes). A new input still needs its native setter.
  if (
    (live || (previous && Object.is(previous.normalized, normalized))) &&
    sameShape &&
    sameAttribute &&
    (Object.is(current, normalized) ||
      (content &&
        previous &&
        Object.is(previous.input, value) &&
        Object.is(previous.output, current)))
  )
    return;
  el[name] = value;
  if (!live)
    state.set(key, {
      input: value,
      normalized,
      output: el[name],
      attributeValue: el.getAttribute?.(attribute),
      first: content ? el.firstChild : null,
      last: content ? el.lastChild : null,
    });
}

function setAttribute(el, name, value, namespace) {
  const text = String(value);
  if (namespace) {
    const local = name.split(":").pop();
    if (el.getAttributeNS(namespace, local) !== text)
      el.setAttributeNS(namespace, name, value);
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
    for (const key of state.keys())
      if (key.startsWith("style:")) state.delete(key);
    return;
  }
  const prop = Object.hasOwn(propMap, name) ? propMap[name] : name;
  if (name in el) {
    try {
      setProperty(
        el,
        prop,
        typeof el[prop] === "boolean" ? false : "",
        state,
        prop !== "textContent",
      );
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
    if (name === "className" || name === "class") {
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

  const prop = Object.hasOwn(propMap, name) ? propMap[name] : name;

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
      const tokens = prop
        .split(" ")
        .filter(Boolean)
        .filter((token) => el.classList.contains(token) !== Boolean(val));
      if (tokens.length) el.classList[val ? "add" : "remove"](...tokens);
    }
  } else {
    const text = sanitizeClassString(value);
    if (el.namespaceURI === "http://www.w3.org/2000/svg")
      setAttribute(el, "class", text);
    else setProperty(el, "className", text, state);
  }
}

function setStyles(el, value, state) {
  if (typeof value === "object") {
    for (const [prop, val] of Object.entries(value)) {
      if (prop === "cssText") {
        setStyles(el, val == null || val === false ? "" : String(val), state);
        continue;
      }
      const custom = prop.startsWith("--");
      const next = val == null || val === false ? "" : String(val);
      const read = () =>
        custom ? el.style.getPropertyValue(prop) : el.style[prop];
      const key = "style:" + prop;
      const previous = state.get(key);
      const current = read();
      if (
        current === next ||
        (previous && previous.input === next && previous.output === current)
      )
        continue;
      if (custom) {
        if (next === "") el.style.removeProperty(prop);
        else el.style.setProperty(prop, next);
      } else el.style[prop] = next;
      state.set(key, { input: next, output: read() });
    }
  } else {
    const next = sanitizeStyleString(value);
    const previous = state.get("style:cssText");
    if (
      el.hasAttribute("style") &&
      (el.style.cssText === next ||
        (previous &&
          previous.input === next &&
          previous.output === el.style.cssText))
    )
      return;
    // Whole-style replacement supersedes all prior per-property observations.
    for (const key of state.keys())
      if (key.startsWith("style:")) state.delete(key);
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
