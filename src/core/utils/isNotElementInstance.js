// A shared registry avoids importing controllers back into Element.
const controllers = new WeakSet();

/** @internal @param {object} controller */
export function registerController(controller) {
  controllers.add(controller);
}

/**@internal */
// @ts-ignore
export default function isNotElementInstance(element) {
  return controllers.has(element);
}
