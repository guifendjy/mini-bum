// Shared by MiniBum's DOM writer and SSR adapter. No DOM or Node dependencies.
const urlProps = new Set([
  "href",
  "xlink:href",
  "src",
  "action",
  "formaction",
  "poster",
  "background",
  "cite",
  "longdesc",
  "manifest",
  "usemap",
  "codebase",
  "classid",
  "archive",
  "srcset",
  "imagesrcset",
  "ping",
]);
const forbidden = new Set([
  "innerhtml",
  "outerhtml",
  "srcdoc",
  "http-equiv",
  "httpequiv",
  "__proto__",
  "prototype",
  "constructor",
]);

export function blockedAttribute(name) {
  const key = name.toLowerCase();
  return (
    forbidden.has(key) || key.startsWith("on") || /[\x00-\x20"'<>/=]/.test(name)
  );
}

export function blockedTag(tag) {
  return /^(?:script|style|base|object|embed|animate|set|animatetransform|animatemotion)$/i.test(
    tag,
  );
}

export function urlAttribute(name) {
  return urlProps.has(name.toLowerCase());
}

function allowed(text, contact) {
  const value = text.trim();
  if (/[\x00-\x1f\x7f\\]/.test(value) || value.startsWith("//")) return false;
  const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(value)?.[0].toLowerCase();
  return (
    !scheme ||
    scheme === "https:" ||
    scheme === "http:" ||
    (contact &&
      (scheme === "mailto:" || scheme === "tel:" || scheme === "sms:"))
  );
}

// Convert once. Never validate a string and then write the original object.
export function safeURL(tag, name, input) {
  if (input == null || input === false) return null;
  const text = String(input);
  const key = name.toLowerCase();
  if (key === "srcset" || key === "imagesrcset") {
    // Accept a conservative subset of candidate lists, without embedded commas.
    const valid = text.split(",").every((candidate) => {
      const parts = candidate.trim().split(/\s+/);
      return (
        parts[0] &&
        allowed(parts[0], false) &&
        (parts.length === 1 ||
          (parts.length === 2 && /^(?:\d+w|\d*\.?\d+x)$/.test(parts[1])))
      );
    });
    return valid ? text : null;
  }
  if (key === "ping" || key === "archive")
    return text
      .trim()
      .split(/\s+/)
      .every((url) => allowed(url, false))
      ? text
      : null;
  const contact =
    (key === "href" || key === "xlink:href") && /^(a|area)$/i.test(tag);
  return allowed(text, contact) ? text : null;
}
