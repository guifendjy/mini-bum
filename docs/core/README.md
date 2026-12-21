# MiniBum Core

Low-level DOM reactive engine using JavaScript classes and functional bindings.

> ⚠️ Experimental. MIT licensed.

## Elements, controllers, and adoption

An element owns a DOM node and binds its props, events, and signals. List and
conditional controllers manage the rendering of those elements. A fragment owns
a range of siblings so they can move, hide, and be destroyed together.

Adoption starts with existing DOM and preserves its node identity. It does not
infer bindings from HTML: supply props and signals explicitly. Bindings apply
their current values when initialized; props such as `textContent` or `innerHTML`
can replace existing descendants. Give each node one owner.

Use `new Element(node, props).render()` for one existing node,
`ListElement.adopt(signal, options)` for existing list rows, and
`ConditionalElement.adopt(signals, options)` for retained conditional content.
The controller factories return unrendered controllers; call `.render()` to
initialize them.

## Installation

```bash
npm install minibum
```

## Usage

```js
import {
  Element,
  Fragment,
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

// Subscribe explicitly when you need an ongoing side effect.
const stop = total.bind((value) => console.log("Total:", value));
// Later: stop();
```

### Synchronous reads and batched delivery (2.3.1)

A write marks dependent calculations stale immediately. Reading `.value`
refreshes the stale dependencies needed for that result, including chains
where a calculation reads both a source and its derivation.

```js
import { $signal, $computed } from "minibum/core";

const quantity = $signal(1);
const subtotal = quantity.derived(n => n * 10);
const total = $computed((n, price) => price + n * 2, [quantity, subtotal]);
const seen = [];
const stop = total.bind(value => seen.push(value)); // [12]

quantity.value = 2;
console.log(total.value); // 24
quantity.value = 3;
console.log(total.value); // 36
console.log(seen.slice()); // [12]
await Promise.resolve(); // Allow the scheduled notification to run.
console.log(seen.slice()); // [12, 36]
stop();
```

The wait above demonstrates subscriber delivery. Both reads of `total.value`
are synchronous. The initial `bind` callback runs immediately. Later
notifications and DOM changes are batched. A read before delivery preserves
the pending notification.

Keep calculations pure. Observed signals cache results and release upstream
subscriptions when the last subscriber leaves. Unobserved computations
recalculate when read. Assign new arrays and objects instead of mutating
them in place. Writing a derived signal does not update its source.
Use matching versions of the core, wrapper and minified entry points.
Older bundles lack the synchronous invalidation hook.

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

`attributes` supports static values and signal bindings. Use DOM property or
attribute names directly; event keys such as `onclick` attach listeners.
`children` accepts elements, controllers, DOM nodes, signals, primitives, and
nested arrays. Null, undefined, and false children are omitted. Signal children
become reactive text nodes.

Passing an existing node adopts it when `render()` initializes the wrapper.
Existing children remain unless content props replace them or explicit children
are appended. To preserve current input state, seed binding signals from that
node before rendering. `destroy()` removes the adopted node and releases bindings.

`updateProps(description)` patches a live instance using another unrendered
`Element` description. It refreshes listeners and signal bindings and patches
compatible existing child positions; it does not rebuild arbitrary child structure.
This is also how retained list rows receive updated props.

### Classes and styles

`class` and `className` accept strings or maps of class names to booleans/signals.
Use `$static` to combine static class names with reactive entries.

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

Styles accept a CSS string or a property map, including signals and CSS custom
properties:

```js
const color = $signal("navy");
new Element(
  "p",
  {
    style: { color, opacity: 0, "--accent": color },
  },
  "Styled text",
).render(document.body);
```

False or null values clear individual style properties; numeric zero is preserved.

### Lifecycle: `onMount` and its cleanup

`onMount(el)` runs when at least 80% of the element's maximum geometrically
visible area is inside the viewport. For an element that fits in the viewport,
this means 80% of its own area. For a taller or wider element, the available
height or width is capped at the viewport's size. For example, a 2,000px-tall
section in an 800px-high viewport can mount when 640px of its height is visible
and its width is fully visible. Intersection geometry accounts for clipping by
scrolling ancestors. The threshold adjusts when the element or viewport resizes.

The hook may return a cleanup function. Cleanup runs on destruction or actual
DOM removal. Moving a mounted node within the document preserves its lifecycle.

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
).render(document.body);
```

By default the hook runs at most once per registration, even when the element
scrolls offscreen. Use `replayOnVisible: true` to run cleanup after approximately
100 ms completely outside the viewport, and mount again after the visibility
threshold is reached. Reentry cancels pending cleanup. Detaching a retained
conditional branch runs cleanup immediately; a replay-enabled hook can mount
again when the same branch is restored and becomes sufficiently visible.
A hook that has never mounted can still mount on its first visible appearance.

### Directive Definitions

Directives are property keys prefixed with $ (or onMount) that trigger internal behavior.

- $ref: Capture the rendered DOM node into a Signal; reset to null on destroy.
- $bind: Two-way binding for form inputs and selects.
- $bindGroup: Group binding for radio/checkbox sets (radio -> single value, checkbox -> array).
- onMount: Lifecycle hook (must be a function). See [lifecycle and cleanup](#lifecycle-onmount-and-its-cleanup).
- replayOnVisible: Defaults to false. Enables cleanup after complete viewport exit and remount on sufficient visibility.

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

### `ListElement.adopt(signal, options)`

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

const list = ListElement.adopt(items, {
  render: (item) => new Element("li", rowProps(item)),
  key: (item) => item.id,
  nodes: parent.querySelectorAll("li[data-id]"),
  nodeKey: (node) => Number(node.getAttribute("data-id")),
  adopt: (node, item) => new Element(node, rowProps(item)),
  parent,
}).render();

items.value = [
  { id: 1, name: "Ripe pear" },
  { id: 0, name: "Apple" },
];
// The original li nodes are reused and reordered.
```

`ListElement.adopt(signal, options)` requires `key`, `render`, and exactly one
of `nodes` or `groups`. For single-node rows, `nodeKey` is required; for groups,
`groupKey` is required. `adopt` and `adoptGroup` are optional initializers.

`render(item, index)` returns an unrendered row description. It creates rows for
items without an existing node and supplies fresh props for retained rows when
an item or its index changes. It is not called to render a duplicate of every
adopted row. `adopt(node, item, index)` binds a matched existing row once.
Share a props factory between both callbacks so patches refresh values, event
closures, and subscriptions consistently. List adoption can create new DOM as
the data grows; it is not limited to the supplied initial nodes.

Adoption options:

- `nodes`: an array, iterable, `NodeList`, or `HTMLCollection` of existing nodes
  in DOM order. The collection is read once during `render()`.
- `key` and `nodeKey`: required for adoption. They must produce matching values
  **and types**. Every supplied node must match one current item; items without
  a supplied node are created by the `render` callback. Duplicate nodes, duplicate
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
The `adopt` callback configures existing rows; the `render` callback describes new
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
// This example assumes no whitespace text nodes between dt and dd.
const groups = Array.from(parent.querySelectorAll("dt[data-id]"), (term) => [
  term,
  term.nextSibling,
]);
const props = (item) => ({
  $descendants: {
    dt: { textContent: item.term },
    dd: { textContent: item.detail },
  },
});
const list = ListElement.adopt(items, {
  render: (item) =>
    new Fragment([new Element("dt"), new Element("dd")], props(item)),
  key: (item) => item.id,
  groups,
  groupKey: (nodes) => nodes[0].getAttribute("data-id"),
  adoptGroup: (nodes, item) => new Fragment(nodes, props(item)),
  parent,
}).render();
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
bindings. The `render` callback supplies new rows and later descriptions;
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
const list = ListElement.adopt(items, {
  render: (item) =>
    new Element("li", rowProps(item), [
      new Element("span", { class: "name" }),
      new Element("button", { textContent: "Open" }),
    ]),
  key: (item) => item.id,
  nodes: parent.querySelectorAll("li[data-id]"),
  nodeKey: (node) => node.getAttribute("data-id"),
  adopt: (node, item) => new Element(node, rowProps(item)),
}).render();
items.value = [{ id: "a", name: "Ada Lovelace" }];
```

Here `adopt` runs once: it binds the existing span and button in place. The
`render` callback is used on later changed-item/index patches; its new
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

### `ConditionalElement.adopt(signals, options)`

```html
<input id="draft" value="Keep this draft" />
```

```js
const visible = $signal(false);
const input = document.querySelector("#draft");
const conditional = ConditionalElement.adopt(visible, {
  node: input,
}).render();

visible.value = true; // Reinsert the same input, preserving its value.
visible.value = false; // Detach it; retain it for the next toggle.
```

- `node` accepts an existing element, text, or comment node, or an `Element`
  wrapping one, or a managed `Fragment`. Select it with a boolean signal or `when`.
- To attach props or bindings once, pass `node: new Element(input, props)`.
  Already rendered wrappers are also accepted without rendering them again.
- `parent` is required for a detached node. `before` works as in list adoption;
  by default, the anchor is inserted immediately before the existing node.
- An initially false condition detaches the node on the first queued update.
  Bindings and listeners remain active while the node is retained off the page.
  Detachment runs `onMount` cleanup for mounted hooks. When the branch returns,
  hooks with `replayOnVisible: true` can mount again once sufficiently visible.
  Once-only hooks that have already mounted stay completed.
- Node identity and existing descendants survive toggles. A retained `Fragment`
  detaches and restores its entire range, including its boundary comments.
  For an empty or detached fragment, supply `parent`. Explicit `$descendants`
  bindings also remain active while hidden.

Without `when`, `ConditionalElement.adopt` requires a single boolean signal.
For another value type or an array of signals, supply `when(values)` returning
a boolean. A single signal passes its value; an array passes current values in
dependency order:

```js
const ready = $signal(true);
const permitted = $signal(false);
const panel = document.querySelector("#panel");
const gated = ConditionalElement.adopt([ready, permitted], {
  node: panel,
  when: ([isReady, allowed]) => isReady && allowed,
}).render();
```

Do not append `conditional.element` again after adopting an attached node.
Use `new ConditionalElement(signals, callback)` for branches created by a callback.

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
const view = ConditionalElement.adopt(editing, {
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
memory and continues reactive work for both branches. Detachment runs mounted
`onMount` cleanup. Restored branches replay opted-in hooks after reaching the
visibility threshold, while completed once-only hooks stay completed.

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

## DOM writes and unchanged values

Each Element guards writes to its DOM destinations. An unchanged displayed value
can skip the setter or attribute mutation even when the source data changed or
props were patched. Comparisons happen per property/attribute, class token, or
style property, rather than against the whole source object. Attribute values
are compared as serialized strings; class membership uses booleans, and style
comparisons account for browser-normalized values and numeric zero.

Given existing markup `<article id="profile"><span></span></article>`, adopt
the article once and bind the ID to both its attribute and the existing span.

```js
const state = $signal({ id: 42, revision: 0 });
const id = state.derived(row => row.id);
const props = {
  "data-profile-id": id,
  $descendants: { span: { textContent: id } },
};
new Element(document.querySelector("#profile"), props).render();
state.value = { id: "42", revision: 1 };
```

Changing the number `42` to the string `"42"` makes the ID signal notify its
bindings. The guard skips both writes because the DOM already contains "42".
Changing only the revision leaves the derived ID equal, so the signal itself
suppresses the notification before the guard runs.

The owner retains small observations of successful content/style writes across
prop patches and releases them during binding disposal or destruction. Ordinary
props still initialize once, including empty reflected attributes. Initial
`textContent`/`innerHTML` applies to adopted content; later equivalent content
patches can retain the existing child nodes. This does not make content props
safe for preserving arbitrary adopted descendants: use `$descendants` for that.

Form bindings compare live `value`, `checked`, and option `selected` state before
assigning, so edits and selection changes are accounted for. Each checkbox/radio
or multiple-select option is checked independently. Whole class/style replacement
and later per-entry bindings use the current DOM state. Outside edits are checked
when a binding runs again; MiniBum does not watch and repair them continuously.

Signal notification timing and prop patching APIs are unchanged. A skipped DOM
write does not skip refreshing event closures or subscriptions. User-defined
property setters, object/function-valued properties, custom-element property
setters, `outerHTML`, and layout-dependent `innerText`/`outerText` keep their
assignment behavior. No new option or deep
comparison of application data is required.

## Public entry points and types

Import these classes and signal factories from `minibum/core`, or use the
minified build at `minibum/core.min`. Both export `Element`, `Fragment`,
`ListElement`, `ConditionalElement`, `$signal`, and `$computed`.
TypeScript declarations are included. Public type exports include `Signal`,
`ElementProps`, `FragmentProps`, `ListOptions`, `ListAdoptionOptions`,
`ConditionalOptions`, `ConditionalAdoptionOptions`, and `SignalValues`.
