# 🧱 MiniBum Core - @2.0

Low-level DOM reactive engine using JavaScript classes and functional bindings.

> ⚠️ Experimental. MIT licensed.

## Installation

```bash
npm install minibum
```

## Usage

```js
import {
  Element,
  $signal,
  $computed,
  ListElement,
  ConditionalElement,
} from "minibum/core";
```

## $signal - API Overview

### `$signal(initialValue)`

Creates a reactive value:

```js
const count = $signal(0);
count.value++;
```

### `signal.derived(callback)`

Create a derived Signal from another signal. Returns a reactive value with the same API as $signal.

Inside an Element:

```js
new Element("p", {
  textContent: count.derived((v) => `Count is ${v}`),
});
```

Outside an Element (manual subscription):

```js
const unsubscribe = count.bind((v) => {
  el.textContent = `Count is ${v}`;
});

// later
unsubscribe();
```

### `$computed(callback, signals)`

Create a computed Signal from other signals. Returns a reactive value with the same API as $signal.

```js
const items = $signal([]);

const total = $computed(
  (newItems) =>
    newItems.reduce((acc, item) => acc + item.price * item.quantity, 0),
  // dependency array
  [items],
);

// computed can also be used for side-effect callbacks without returning a value(if any signal passed in the dependency array changes then the callback will be called)
$computed(() => {
  doSideEffect();
}, [...signals]);
```

> Note: Updating a derived signal doesn't affect its source; only the source signal updates its derivations.

### `new Element(type, attributes?, children?)`

Creates a DOM node wrapper. `type` is a tag name or an existing DOM node.

Adds:

- declarative attributes/properties/styles/classes
- event listeners
- reactive bindings (Signal instances)
- directives: `$ref`, `$bind`, `$bindGroup`, `onMount`. see - [directives](#directive-definitions)

Public properties:

- `render(target?)` — creates and initializes the instance. When a target DOM node is provided, the rendered element is appended to it. Returns the Element instance.
- `element` — the DOM node after `render()`; `null` before.
- `destroy()` — removes bindings, runs cleanup, and removes node(s) from the DOM.

Note: Nested Element instances are managed by their closest parent; calling `render()` on a root element handles children recursively.

```js
new Element("div", {
  class: { active: someSignal },
  textContent: "Hello!",
});

const existingNode = document.createElement("p");
new Element(existingNode, { textContent: "This is an existing node" }).render();
```

`attributes` supports reactive bindings. `children` can be string, node, or array.

### `class.$static`

Combine Static & Reactive Classes

```js
import { Element, $signal } from "minibum/core";

const highlighted = $signal(true);
const hidden = $signal(false);

new Element(
  "div",
  {
    class: {
      $static: "card shadow",
      highlighted,
      hidden,
    },
  },
  "Hello World",
);
```

### Lifecycle Hooks — onMount & onUnmount

onMount(el) is called when the element is inserted (or at least partially visible). It may return a cleanup function that runs on unmount.

```js
new Element(
  "div",
  {
    onMount(el) {
      const interval = setInterval(() => console.log("Tick"), 1000);
      return () => clearInterval(interval);
    },
  },
  "I live and die with the DOM",
);
```

Note: Hooks are per-instance; they re-run if the element is destroyed and recreated.

### Directive Definitions

Directives are property keys prefixed with $ (or onMount) that trigger internal behavior.

- $ref: Capture the rendered DOM node into a Signal; reset to null on destroy.
- $bind: Two-way binding for form inputs and selects.
- $bindGroup: Group binding for radio/checkbox sets (radio -> single value, checkbox -> array).
- onMount: Lifecycle hook (must be a function).
- replayOnVisible: If true, re-runs mount/unmount hooks when visibility changes. Defaults to false; hooks run once, and cleanup runs when the node leaves the DOM.

Example:

```js
const myRefSignal = $signal(null);
const nameSignal = $signal("");
const rolesSignal = $signal([]);

new Element(
  "div",
  {
    $ref: myRefSignal,
    replayOnVisible: true,
    onMount: () => console.log("Mounted"),
  },
  [
    new Element("input", { $bind: nameSignal }),
    new Element("input", {
      type: "checkbox",
      value: "admin",
      $bindGroup: rolesSignal,
    }),
  ],
).render(document.body);
```

### `new ListElement(signal, callback, options?)`

Render one row per item in a signal array. Return an **unrendered `Element`** from
`callback(item, index)`. The callback also describes updated props for retained
rows, so use `textContent` for text that should change with the item.

```js
const items = $signal([
  { id: 0, name: "Apple" },
  { id: 1, name: "Pear" },
]);
const list = new ListElement(
  items,
  (item, index) =>
    new Element("li", {
      textContent: `${index + 1}. ${item.name}`,
    }),
  { key: (item) => item.id },
);

new Element("ul", {}, [list]).render(document.body);
items.value = [
  { id: 1, name: "Ripe pear" },
  { id: 0, name: "Apple" },
];
```

Assign a new array when changing the list, and new objects for changed items.
Rows with the same key reuse their DOM node; removed rows are destroyed. Keep the
row's tag and child structure consistent for a given key. Updating a row patches
props and listeners; it does not replace its child structure.

**Choosing keys**

- `key(item, index)` returns a unique string or finite number. Use an item's
  stable ID when it can move. Both `0` and `""` are valid. Number `1` and string
  `"1"` are different keys. Duplicate custom keys are rejected.
- Without `key`, object rows use `id` when present; objects without IDs and
  matrix rows use their position. Primitive rows use their value and position.
  These positional defaults cannot preserve item identity across arbitrary
  reordering. Duplicate default IDs match by their occurrence order.
- Keep keys stable across updates. Changing a key removes the old row and
  creates a new one.

**Adopt rows already in the page**

Given this HTML:

```html
<ul id="fruit">
  <li data-id="0">Apple</li>
  <li data-id="1">Pear</li>
</ul>
```

```js
const parent = document.querySelector("#fruit");
const items = $signal([
  { id: 0, name: "Apple" },
  { id: 1, name: "Pear" },
]);
const rowProps = (item) => ({ textContent: item.name });

const list = new ListElement(
  items,
  (item) => new Element("li", rowProps(item)),
  {
    key: (item) => item.id,
    nodes: parent.querySelectorAll("li[data-id]"),
    nodeKey: (node) => Number(node.getAttribute("data-id")),
    adopt: (node, item) => new Element(node, rowProps(item)),
    parent,
  },
).render();

items.value = [
  { id: 1, name: "Ripe pear" },
  { id: 0, name: "Apple" },
];
// The original li nodes are reused and reordered.
```

Adoption options:

- `nodes`: an array, iterable, `NodeList`, or `HTMLCollection` of existing nodes
  in DOM order. The collection is read once during `render()`.
- `key` and `nodeKey`: required for adoption. They must produce matching values
  **and types**. Every supplied node must match one current item; items without
  a supplied node are created by the regular callback. Duplicate nodes, duplicate
  keys, and unmatched nodes are rejected.
- `adopt(node, item, index)`: optional, called once per adopted row. Return an
  `Element` for that exact node, with any initial props and bindings. It may
  already be rendered. If omitted, MiniBum wraps the node and initially leaves
  its contents and attributes as they are.
- `parent`: optional when supplied nodes are attached to the same parent;
  required when the node collection is empty or all nodes are detached.
- `before`: optional child of `parent` before which to place the list's anchor.
  By default, the anchor goes before the first attached supplied node, or at the
  end of `parent` if none is attached. `before: null` explicitly appends it.

Adoption inserts the anchor automatically: **do not append `list.element` again**.
Subsequent updates manage only the list's rows, leaving unrelated siblings intact.
The `adopt` callback configures existing rows; the regular callback describes new
rows and later prop updates. Use compatible props and child structures in both.
Existing descendants are preserved unless a prop such as `textContent` replaces
them. Use an explicit `$descendants` map to bind inside the retained markup (see below).

A row can be an `Element` wrapping an element, text, or comment node, or a managed
`Fragment` for multiple siblings. A raw `DocumentFragment` is only a DOM transport
container and is not a managed list row.

### `new Fragment(children?, props?)`

```js
import { Fragment, Element, ListElement, $signal } from "minibum/core";

const pair = new Fragment([
  new Element("dt", { textContent: "Name" }),
  new Element("dd", { textContent: "Ada" }),
]);
pair.render(document.querySelector("dl"));
```

A fragment owns all nodes between two persistent comments. It works as an
`Element` child, list row, or conditional branch without adding an HTML wrapper.
Mount with `fragment.render(parent)` or include it in a parent's children;
**appending `fragment.element` alone moves only the start comment**. `element`
is the start boundary, `end` is the end boundary, and `nodes()` returns a fresh
snapshot of content siblings. Repeated `render(parent)` moves the whole range.
Empty and nested fragments retain boundaries too. `destroy()` releases child
controllers and bindings and removes the complete range.

For a retained list key, fragment child descriptions patch by position; extra
children are added and surplus children destroyed. Use a consistent element
structure for a position, and use list keys for identity across reordering.
Fragment props support only `$descendants`; there is no root element on which
to set attributes, styles, or listeners directly.

**Adopt explicit sibling groups**

```js
const parent = document.querySelector("dl");
const items = $signal([{ id: "name", term: "Name", detail: "Ada" }]);
// Existing markup: <dt data-id="name">Name</dt><dd>Ada</dd>
const groups = Array.from(parent.querySelectorAll("dt[data-id]"), (term) => [
  term,
  term.nextElementSibling,
]);
const props = (item) => ({
  $descendants: {
    dt: { textContent: item.term },
    dd: { textContent: item.detail },
  },
});
const list = new ListElement(
  items,
  (item) => new Fragment([new Element("dt"), new Element("dd")], props(item)),
  {
    key: (item) => item.id,
    groups,
    groupKey: (nodes) => nodes[0].getAttribute("data-id"),
    adoptGroup: (nodes, item) => new Fragment(nodes, props(item)),
    parent,
  },
).render();
```

`groups` and `nodes` are mutually exclusive. Each group is snapshotted once and
gets one item key through `groupKey(nodes, index)`. `key` and `groupKey` are
required. Attached nodes within a group must be contiguous siblings, and groups
must be supplied in DOM order. Include intervening whitespace text nodes if the
markup has them; no node may occur twice. Empty groups are allowed when their
key is supplied independently of their contents. Supply `parent` for empty or
detached content. `before` has the same meaning as for single-node adoption.

`adoptGroup(nodes, item, index)` must return a `Fragment` containing exactly
those nodes in that order. If omitted, the nodes are wrapped without initial
bindings. The ordinary item callback supplies new rows and later descriptions;
keep its child positions compatible with the adopted group. The controller
moves or removes each complete range, leaving unrelated siblings alone.

### Bind descendants of existing nodes

`$descendants` is a selector-to-props map. An `Element` searches below its root
(the root itself is excluded); a `Fragment` searches its content roots and their
descendants, never siblings outside its boundaries. Every match receives the
props. Missing matches do nothing; invalid CSS selectors throw. Overlapping
selectors merge in map insertion order, with the later property winning.

```js
// Existing row: <li data-id="a"><span class="name"></span><button>Open</button></li>
const parent = document.querySelector("ul");
const items = $signal([{ id: "a", name: "Ada" }]);
const selected = $signal(null);
const rowProps = (item) => ({
  $descendants: {
    ".name": { textContent: item.name },
    button: { onclick: () => (selected.value = item.id) },
  },
});
const list = new ListElement(
  items,
  (item) =>
    new Element("li", rowProps(item), [
      new Element("span", { class: "name" }),
      new Element("button", { textContent: "Open" }),
    ]),
  {
    key: (item) => item.id,
    nodes: parent.querySelectorAll("li[data-id]"),
    nodeKey: (node) => node.getAttribute("data-id"),
    adopt: (node, item) => new Element(node, rowProps(item)),
  },
).render();
items.value = [{ id: "a", name: "Ada Lovelace" }];
```

Here `adopt` runs once: it binds the existing span and button in place. The
regular item callback is used on later changed-item/index patches; its new
`rowProps` refreshes the retained row's descendant matches and replaces handlers
and signal subscriptions. It does not render a second row. Share `rowProps`
between the two callbacks so initial adoption and later updates stay consistent.
Do not pass replacement `children` to the adoption wrapper unless you intend to
append them to the existing node.

Descendant props use the normal attribute/property, class/style signal, event,
`$ref`, `$bind`, and `$bindGroup` machinery. For example,
`"input": { $bind: draftSignal }` attaches two-way binding to the existing input.
The signal's current value initializes that input immediately; seed the signal
from `input.value` first when the existing draft should be the initial value.
Do not bind the same property through another owner as well.

Pass a signal itself (for example, `textContent: nameSignal`), rather than its
`.value`, for live updates. Derived signals also work in individual style props,
including `textDecoration: selected.derived(v => v === item.id && "underline")`.
A false or null style value clears that property; numeric zero is preserved.
MiniBum signals are recognized across the core and wrapper bundles when both
use this implementation. Rebuild both bundles when upgrading.

Prop patches unsubscribe the previous descendant bindings before attaching new
ones. Derived and computed signals subscribe upstream only while they have
subscribers, and release those subscriptions when their last subscriber leaves.
Reading an unobserved derived/computed signal recomputes its current value;
its calculation should be pure. This prevents derived signals created inside
`rowProps` from retaining old item closures after a row patch or destruction.

Matching runs at render and prop patch time, not continuously: this is not a
MutationObserver or automatic hydration. A newly inserted matching node is
bound at the next explicit `updateProps` or changed-row patch. Removing a selector
releases its listeners/subscriptions without removing its DOM or restoring old
attribute values. Destroying the owner also releases descendant bindings and
clears refs; it does not clear bound model signals. Retained conditional hiding
keeps those bindings alive. Descendant entries cannot contain `children` or a
nested `$descendants` map; put additional selectors in the owner's map instead.
Avoid root `textContent`/`innerHTML` props when preserving existing descendants.

### `new ConditionalElement(signals, callback, options?)`

By default, return a renderable instance to show it, or `null` to show nothing.
When the result changes to a different instance, the outgoing instance is destroyed.
Return fresh descriptions for replacement branches.

```js
const count = $signal(0);
const status = new ConditionalElement(count, (value) =>
  value > 0 ? new Element("p", { textContent: "Positive" }) : null,
);
new Element("section", {}, [status]).render(document.body);
count.value = 1;
```

A single signal passes its value to the callback. An array of signals passes an
array of current values in the same order:

```js
const ready = $signal(true);
const permitted = $signal(false);
const message = new ConditionalElement(
  [ready, permitted],
  ([isReady, allowed]) =>
    isReady && allowed ? new Element("p", { textContent: "Welcome" }) : null,
);
new Element("section", {}, [message]).render(document.body);
```

**Show and hide an existing node without recreating it**

```html
<input id="draft" value="Keep this draft" />
```

```js
const visible = $signal(false);
const input = document.querySelector("#draft");
const conditional = new ConditionalElement(visible, (value) => value, {
  node: input,
}).render();

visible.value = true; // Reinsert the same input, preserving its value.
visible.value = false; // Detach it; retain it for the next toggle.
```

- `node` accepts an existing element, text, or comment node, or an `Element`
  wrapping one, or a managed `Fragment`. With this option, the callback **must return a boolean**.
- To attach props or bindings once, pass `node: new Element(input, props)`.
  Already rendered wrappers are also accepted without rendering them again.
- `parent` is required for a detached node. `before` works as in list adoption;
  by default, the anchor is inserted immediately before the existing node.
- An initially false condition detaches the node on the first queued update.
  Bindings and listeners remain active while the node is retained off the page.
  Detachment is a real DOM removal, so existing `onMount` cleanup can run;
  this mode does not promise to replay mount hooks when the node returns.
- Node identity and existing descendants survive toggles. A retained `Fragment`
  detaches and restores its entire range, including its boundary comments.
  For an empty or detached fragment, supply `parent`. Explicit `$descendants`
  bindings also remain active while hidden.

Do not append `conditional.element` again after adopting an attached node.
Without `node`, the callback retains its usual renderable-or-null behavior.

### Controller rendering and cleanup

Both controllers expose `render()`, `element`, and `destroy()`:

- `render()` starts listening and returns the controller. Calling it again on a
  live controller reuses the same anchor and subscription.
- `element` is the comment anchor, not a row or conditional content node. It is
  `null` before rendering and after destruction.
- For ordinary standalone rendering, append the anchor synchronously after
  `render()`, or supply `{ parent }`. When nested, render the containing `Element`.
  DOM updates are queued; they are not synchronous with signal assignment.
- `destroy()` permanently unsubscribes, removes owned content and the anchor,
  and cancels pending updates. Repeating it is safe. A destroyed controller
  cannot be rendered again; create a new one.

```js
list.destroy();
conditional.destroy(); // Also cleans up a retained node that is currently hidden.
```

Adoption transfers management of the supplied nodes to the controller. Removing a
list item or destroying the controller removes those nodes; it does not restore
original markup or placement. Only listeners and bindings installed through the
managed wrappers are cleaned up. Avoid giving the same node to two controllers.

## Retain a fallback branch

Pass `fallback` alongside `node` to switch between two existing branches at one
anchor. The predicate must return a boolean: `true` selects `node`, and `false`
selects `fallback`. Without `fallback`, false still shows nothing. Ordinary
renderable-or-null conditionals keep their replacement behavior.

```js
const editing = $signal(true);
const editor = document.querySelector("#editor");
const preview = document.querySelector("#preview");
const view = new ConditionalElement(editing, (value) => value, {
  node: editor,
  fallback: preview,
}).render();

editing.value = false; // Retain editor off-page; restore preview at the anchor.
editing.value = true; // Restore the same editor, including its input state.
// When finished: view.destroy();
```

Both branches accept raw element/text/comment nodes, `Element` wrappers around
existing nodes, or managed fragments. Configure descendant bindings on the
wrappers before passing them. Both branches initialize once; subscriptions,
event handlers, and nested controllers stay active while hidden. This retains
memory and continues reactive work for both branches. DOM removal can still run
`onMount` cleanup; restoring a branch does not promise to replay mount hooks.

`fallback` requires `node`. Branches must be distinct and must not share nodes
or contain one another. Attached branch roots must share the chosen parent.
The default anchor goes before the primary branch's first attached root, or
before the fallback's first attached root if the primary is detached/empty.
Supply `parent` when neither branch is attached; `before` selects an explicit
child position (`null` appends); it cannot be inside an already-rendered fragment
range. Only the selected branch remains at that anchor
after the first queued update. Unrelated siblings are retained; original branch
positions are not restored. Do not append the controller's `.element` again.

`destroy()` releases both branches, including the hidden one, and their bindings.
