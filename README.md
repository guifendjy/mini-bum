# MiniBum JS

**MiniBum** is a lightweight, signal-based DOM micro-library designed for rapid UI prototyping, and exploration of reactive state management. It consists of two parts:

- [`minibum/core`](./docs/core/README.md): Low-level, class-based reactivity and DOM bindings
- [`minibum`](./docs/wrapper/README.md): A user-friendly wrapper with sugar syntax for easier UI creation

> 🎓 **Experimental Project:** MiniBum explores reactivity, state management, and DOM rendering(client) from the ground up. Free to use, extend, and learn from.

> ⚠️ Experimental. MIT licensed.

## 🧠 Motivation

I created MiniBum as a personal experiment to explore how reactive UIs can be built from scratch using only native DOM and JavaScript.

Most frontend frameworks offer powerful abstractions — but I wanted to see how far I could go with:

- 💡 Simplicity over complexity
- 🔬 Fine-grained reactivity without virtual DOM
- 🎓 A tool that's easy to read, learn from, and hack on

While MiniBum isn't meant to replace full-featured frameworks, it serves as a minimal playground for learning, tinkering, and building tiny interactive widgets.

## Installation

```bash
npm install minibum
```

## Reading signals after a write

**Starting with 2.3.1**, reading `.value` immediately after an assignment
gives you the current result of `.derived()` and `$computed()`, even when
a DOM element already subscribes to the result. In 2.3.0 that read could
return the previous value until the next microtask.

```js
import { $signal, $computed } from "minibum";

const count = $signal(0);
const twice = count.derived(n => n * 2);
const sum = $computed((a, b) => a + b, [count, twice]);
const stop = sum.bind(value => console.log("subscriber", value)); // subscriber 0
count.value = 5;
console.log(twice.value, sum.value); // 10, 15 immediately
count.value = 6;
console.log(sum.value); // 18 immediately
// After this synchronous code finishes, the subscriber logs 18 once.
// Call stop() when you no longer need the subscription.
```

You can remove a `queueMicrotask` used solely to read a computed value
in an event handler or `onMount`. Reading the signal does not flush the DOM.
Bound computations reuse their cached value until a dependency changes. Keep
computation functions pure. Binding still delivers the initial value
immediately. Subsequent notifications and DOM writes remain batched.
Call the returned cleanup function when the subscription is no longer needed.
Use matching runtime versions across entry points for synchronous invalidation.

## Highlights

- ⚡ Small browser runtime
- 🪡 Fine-grained reactivity—control
- 📆 Built-in signals, subscriptions and directives
- 🧹 Dynamic DOM generation
- ⟳ Reactive lists and conditionals, including adoption of existing DOM nodes
- 🁬 Designed with simplicity and learning in mind

## Create or adopt DOM content

```js
import E, { $signal } from "minibum";

const count = $signal(0);
E.button({
  textContent: count.derived(value => `Count: ${value}`),
  onclick: () => count.value++,
}).render(document.body);
```

You can also keep existing nodes. Given an element with `id="details"` already
in the page:

```js
const visible = $signal(true);
const details = E.cond.adopt(visible, {
  node: document.querySelector("#details"),
}).render();

visible.value = false; // Detach the existing node.
visible.value = true;  // Reinsert that same node.
// When finished: details.destroy();
```

Lists can adopt existing rows and reuse them as data changes or moves, using
stable keys through `E.list.adopt(items, options)`. Use `E.list` and `E.cond`
for content created by callbacks, and their `.adopt` factories for existing DOM.
See the [wrapper guide](./docs/wrapper/README.md) for practical examples and the
[core guide](./docs/core/README.md) for constructor options, key selection,
rendering, and cleanup.

## Visibility lifecycle

`onMount` runs when 80% of the maximum visible area of an element is inside
the viewport. Large sections use the viewport's available width and height,
so they can mount even when they extend beyond the screen. Return a cleanup
function from the hook and use `replayOnVisible: true` to replay it after
leaving and reentering the viewport. See the lifecycle sections in the
[core guide](./docs/core/README.md#lifecycle-onmount-and-its-cleanup) and
[wrapper guide](./docs/wrapper/README.md#lifecycle-visibility).

## Fragments and scoped descendant bindings

`E.fragment(...)` owns a group of siblings using persistent comment boundaries.
It can be a keyed list row or conditional branch, so multiple nodes move and
clean up together without a wrapper element. Mount with `render(parent)` or use
it as a child; `.element` alone is only the start boundary.

`$descendants` attaches ordinary props, signals, and handlers inside existing
markup without rebuilding it:

```js
const name = $signal("Ada");
const profile = E.$("#profile", {
  $descendants: {
    ".name": { textContent: name },
    "button": { onclick: () => console.log(name.value) },
  },
});
```

For adopted list rows, share the same `$descendants` props factory between
`adopt(node, item)` and `render(item, index)`. Adoption binds existing nodes
once; later changed-row patches refresh their props, handlers, and subscriptions.
Explicit `groups`/`groupKey`/`adoptGroup` options provide the same ownership for
multiple siblings per item. See the [wrapper walkthrough](./docs/wrapper/README.md#bind-inside-adopted-rows)
and [core API](./docs/core/README.md#bind-descendants-of-existing-nodes) for matching,
initial input values, retained hiding, and cleanup rules.

### Retained conditional fallback

Use `E.cond.adopt(visible, { node: primary, fallback: alternate })`
to alternate two existing nodes or managed fragments at one anchor. Both retain
state and active bindings while hidden; `destroy()` cleans up both. `fallback`
requires `node`. See the [wrapper guide](./docs/wrapper/README.md#retain-a-fallback-branch)
for placement and lifecycle details.

## Development checks

Run `npm test` for signal and diff regressions, `npm run build` to build bundles and public
declarations, and `npm run test:types` to check a TypeScript consumer.
After building, `npm run test:package` checks an extracted npm package under
NodeNext and Bundler resolution, including all four public entry points.
Declarations ship as `core.d.ts` and `wrapper.d.ts`; intermediate helper
declarations are generated in a temporary directory and removed after the build.
For native DOM regressions, run `python3 tests/serve.py` and open
`http://127.0.0.1:8766/tests/controllers.html`. Repeat with `?bundles` to check the built entry points.

## Contributing

Found a bug or have a feature suggestion? Feel free to open an issue or submit a pull request! feel free to fork this repo.

## License

MIT © 2025 Dads Guifendjy Paul
