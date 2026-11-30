import _init_ from "./wrapper.js";
import { $signal, $computed } from "../signal/Signal_instance.js";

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

export default E;

/** @template T @typedef {Signal<T>} SignalInterface */
/** @typedef {typeof $signal} SignalFactory */
/** @typedef {typeof $computed} ComputedFactory */
export { $signal, $computed };
