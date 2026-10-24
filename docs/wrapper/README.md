# 🍬 MiniBum Wrapper - @2.0

High-level syntax sugar wrapper for MiniBum Core. Great for quick prototyping and a more declarative feel.

> MIT licensed.

## Installation

```bash
npm install minibum

```

## Usage

```js
import E, { $signal, $computed } from "minibum";

// Counter App
const count = $signal(0);

const App = E.div({
  className: "counter",
  children: [
    E.p({
      children: ["Count is ", count],
    }),
    E.button({
      onclick: () => count.value++,
      textContent: "Increment",
    }),
    E.button({
      disabled: count.derived((v) => v <= 0),
      onclick: () => count.value--,
      textContent: "Decrement",
    }),
  ],
});

App.render(document.body); // returns the App instance.
```

> Note: see more about signals...
> [minibum/core](../core/README.md#$signal-api-overview)

## API

### Parameters for `E.tag()`

Each HTML tag is represented as a function, such as `E.div(...)` or `E.span(...)`. These functions accept a variety of parameters:

- **`string`**: A static string value, e.g., `E.span('text')`.
- **`$signal`**: A reactive $signal that dynamically updates the content. For example, `E.p($signal)`sets the $signal's value as the`textContent`of the`p` element.
- **`array`**: An array containing nodes, strings, $signals, or a combination of these, used as `children`.
- **`object`**: A configuration object where any HTML attribute can be assigned either a static value or a reactive $signal.
  - Example: `{ id: "my-id", className: $signal("my-class") }`
  - **`children`**: A special property within the object that can be:
    - A single node, string, or $signal.
    - An array of nodes, strings, or $signals.

This design provides a clean, declarative, and reactive approach to building UIs with minimal boilerplate.

> E is a thin abstraction — see [minibum/core](<../core/README.md#new-Element-(type-attributes?-children?)>).

Each tag call returns an `Element` wrapper, not a raw DOM node. Call
`render(target)` on the root to mount it, and read `.element` for its DOM node.
For props and children together, use one object with a `children` property:

```js
E.div({ className: "card", children: [E.h2("Title"), E.p("Body")] });
```

Multiple arguments are treated as children; `E.div(props, child)` is not the
props-plus-children form. Nested wrappers are rendered by their parent.

### Special Elements

- `E.fragment(...children)` → creates a fragment
- `E.list(signal, mapFn, options?)` → Creates a reactive list block
- `E.cond(signals, condFn, options?)` → Reactive conditional rendering
- `E.$(query, attributes?)` → allows you to **target existing DOM nodes** and apply reactive attributes or event listeners.

### `E.$(query, attributes?)` | Example

- **Selector string**: `E.$('#id')`
- **Node**: `E.$(element)`
- **returns: Instance | Array of Instances**: `E.$(document.querySelectorAll('.class'))`

```js
import E, { $signal } from "minibum";

const isActive = $signal(false);

E.$("#toggle-btn", {
  onclick: () => (isActive.value = !isActive.value),
  class: {
    $static: "btn", // static classes
    active: isActive, // reactive class toggled by $signal
    "class-1 class-2": isActive, // flexible
  },
});
```

> see more about $static a
>[minibum/core](../core/README.md#class.$static)

> Note: See directives(special attributes)
> [minibum/core](../core/README.md#directive-definitions)

### Reactive lists

```js
const items = $signal([
  { id: 0, name: "Apple" },
  { id: 1, name: "Pear" },
]);
const list = E.list(
  items,
  (item, index) =>
    E.li({
      textContent: `${index + 1}. ${item.name}`,
    }),
  { key: (item) => item.id },
);

E.ul({ children: [list] }).render(document.body);
items.value = [
  { id: 1, name: "Ripe pear" },
  { id: 0, name: "Apple" },
];
```

Return an unrendered row wrapper. Use a stable, unique string or finite-number
`key` to preserve row identity when items move. Assign new arrays and new objects
for changed items. A retained row updates props and listeners; keep its tag and
child structure consistent. Use `textContent` for changing row text.

### Adopt existing list rows

Given `<ul id="fruit"><li data-id="0">Apple</li><li data-id="1">Pear</li></ul>`:

```js
const parent = document.querySelector("#fruit");
const items = $signal([
  { id: 0, name: "Apple" },
  { id: 1, name: "Pear" },
]);
const rowProps = (item) => ({ textContent: item.name });

const list = E.list(items, (item) => E.li(rowProps(item)), {
  key: (item) => item.id,
  nodes: parent.querySelectorAll("li[data-id]"),
  nodeKey: (node) => Number(node.getAttribute("data-id")),
  adopt: (node, item) => E.$(node, rowProps(item)),
  parent,
}).render();

items.value = [
  { id: 1, name: "Ripe pear" },
  { id: 0, name: "Apple" },
];
```

`nodes` is read once, in DOM order. Every supplied node needs a unique key matching
an item, including its type (`1` differs from `"1"`). Items without an existing
node use the regular callback. `adopt` configures each matched node once; omitting
it initially preserves existing markup without adding props or bindings.

The controller inserts its own anchor. Do not append `.element` again.
Supply `parent` for an empty collection or detached nodes. Optional `before`
selects a child before which to place the anchor. Rows must each have one
persistent element, text, or comment node, or a managed `E.fragment(...)` range.

### Bind inside adopted rows

Given existing markup such as
`<li data-id="a"><span class="name">Ada</span><button>Open</button></li>`:

```js
const parent = document.querySelector("ul");
const items = $signal([{ id: "a", name: "Ada" }]);
const selected = $signal(null);
const rowProps = (item) => ({
  $descendants: {
    ".name": { textContent: item.name },
    button: { onclick: () => (selected.value = item.id) },
  },
});
const list = E.list(
  items,
  (item) =>
    E.li({
      ...rowProps(item),
      children: [E.span({ class: "name" }), E.button("Open")],
    }),
  {
    key: (item) => item.id,
    nodes: parent.querySelectorAll("li[data-id]"),
    nodeKey: (node) => node.getAttribute("data-id"),
    adopt: (node, item) => E.$(node, rowProps(item)),
  },
).render();

items.value = [{ id: "a", name: "Ada Lovelace" }];
```

`adopt` configures each existing row once. `E.$` keeps that row and its existing
span/button; `$descendants` binds them in place. Later changed-item/index patches
use the regular callback's `rowProps` to update that same row. Sharing this
function makes initial adoption and later updates agree, including event closures
that must see the latest item. New items use the callback's new child structure.

Selectors match all descendants below the owner (not its root). Missing matches
are ignored; invalid selectors throw. Overlapping selectors merge in insertion
order, with later properties winning. Matches are refreshed at render/prop-update
time; newly inserted nodes are not watched automatically. Signals, class/style,
events, refs, and two-way bindings all use ordinary props. For example:

```js
const input = document.querySelector("#profile input");
const draft = $signal(input.value); // Preserve the current draft as initial state.
const profile = E.$("#profile", {
  $descendants: { input: { $bind: draft } },
});
```

Binding initializes the input from the signal immediately. Removing a selector
on a later update releases its subscriptions and handlers while retaining the
DOM and its last assigned values. Destroying the owner releases all its bindings;
hiding it with a retained conditional keeps them active. Entries cannot contain
`children` or nested `$descendants`; use additional selectors on the owner.

### Managed fragments

```js
const pair = E.fragment(E.dt("Name"), E.dd("Ada"));
pair.render(document.querySelector("dl"));

const boundPair = E.fragment({
  children: [E.dt("Name"), E.dd()],
  $descendants: { dd: { textContent: $signal("Ada") } },
});
```

Fragments keep start/end comments so lists and conditionals can move, hide, patch,
and destroy an entire group, including empty or nested groups. Use them as children
or call `render(parent)`; **do not append `.element` alone**, since it is only the
start comment. `nodes()` snapshots the content siblings. Fragment selectors include
the top-level elements as well as their descendants, and cannot reach outside the
range. Only `$descendants` is supported as fragment props.

Existing sibling groups can be adopted explicitly:

```js
const parent = document.querySelector("dl");
const items = $signal([{ id: "name", term: "Name", detail: "Ada" }]);
const props = (item) => ({
  $descendants: {
    dt: { textContent: item.term },
    dd: { textContent: item.detail },
  },
});
// Assumes each dt and dd are adjacent DOM nodes, without whitespace between.
const groups = Array.from(parent.querySelectorAll("dt[data-id]"), (dt) => [
  dt,
  dt.nextSibling,
]);
const list = E.list(
  items,
  (item) =>
    E.fragment({
      children: [E.dt(), E.dd()],
      ...props(item),
    }),
  {
    key: (item) => item.id,
    groups,
    groupKey: (nodes) => nodes[0].getAttribute("data-id"),
    adoptGroup: (nodes, item) =>
      E.fragment({ children: nodes, ...props(item) }),
    parent,
  },
).render();
```

Use `groups` instead of `nodes`, with `groupKey` instead of `nodeKey`, and
`adoptGroup` instead of `adopt`. Every group has one unique item key and contains
contiguous siblings in DOM order. Include intervening text nodes when present;
keep the normal callback's child positions compatible. The adoption callback must
return a fragment owning exactly the supplied nodes. Empty groups need a key
independent of their contents; empty/detached sets need `parent`.

To retain a fragment across visibility changes, pass it as `node`:
`E.cond(visible, show => show, { node: pair, parent }).render()`.
This keeps the whole range, its input state, and its subscriptions while hidden.
See the [core guide](../core/README.md) for range patching and all adoption rules.

### Conditional rendering and retained content

Ordinary conditionals return an unrendered wrapper or `null`. Replacing a branch
destroys the outgoing instance:

```js
const visible = $signal(false);
const message = E.cond(visible, (show) => (show ? E.p("Hello") : null));
E.section({ children: [message] }).render(document.body);
```

For an existing `<input id="draft" value="Keep this draft">`, pass `node` and
return a boolean instead:

```js
const visible = $signal(false);
const conditional = E.cond(visible, (show) => show, {
  node: document.querySelector("#draft"),
}).render();

visible.value = true; // Reinsert the same node.
visible.value = false; // Detach it without destroying its wrapper.
```

Use `node: E.$("#draft", props)` to configure an existing node first. Its bindings
and listeners stay active while detached. Supply `parent` for detached content;
`before` optionally chooses the insertion position. The initial condition and
subsequent changes are applied through queued updates.

An array of signals passes an array of values to the callback:
`E.cond([ready, permitted], ([isReady, allowed]) => ...)`.
See the [core guide](../core/README.md) for all options and lifecycle details.

### Clean up controllers

```js
list.destroy();
conditional.destroy();
```

`destroy()` unsubscribes and removes managed nodes and the anchor, including a
hidden retained node. Calling it again is safe; rendering a destroyed controller
is not supported. Repeated `render()` calls on a live controller do not add
subscriptions. Destroying the containing `Element` also destroys child controllers.

Adopted nodes belong to the controller until removed or destroyed. Original DOM
placement is not restored. Existing descendants require explicit `$descendants` bindings;
props such as `textContent` can replace them. Manage each node through one owner.

## Retain a fallback branch

Pass `fallback` alongside `node` to switch between two existing branches at one
anchor. The predicate must return a boolean: `true` selects `node`, and `false`
selects `fallback`. Without `fallback`, false still shows nothing. Ordinary
renderable-or-null conditionals keep their replacement behavior.

```js
const editing = $signal(true);
const editor = document.querySelector("#editor");
const preview = document.querySelector("#preview");
const view = E.cond(editing, (value) => value, {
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

## Benefits

- Clean, declarative syntax
- Fully reactive
- Reduces boilerplate with default configs
