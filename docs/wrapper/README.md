# MiniBum Wrapper

High-level syntax sugar wrapper for MiniBum Core. Great for quick prototyping and a more declarative feel.

> MIT licensed.

## Elements, controllers, and adoption

An element owns a DOM node and binds its props, events, and signals. List and
conditional controllers manage the rendering of those elements. A fragment owns
a range of siblings so they can move, hide, and be destroyed together.

Adoption starts with existing DOM and preserves its node identity. It does not
infer bindings from HTML: supply props and signals explicitly. Bindings apply
their current values when initialized; props such as `textContent` or `innerHTML`
can replace existing descendants. Give each node one owner.

Use `E.$(nodeOrSelector, props)` for existing nodes,
`E.list.adopt(signal, options)` for existing list rows, and
`E.cond.adopt(signals, options)` for retained conditional content. `E.$` initializes
bindings immediately. List and conditional adoption return unrendered controllers;
call `.render()` to initialize them.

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

## Signals and subscriptions

Use `$signal(initialValue)` for writable state. A function initial value runs
once to initialize the signal. Assign new arrays or objects when their
contents change. Use `derived(fn)` to calculate from one source and
`$computed(fn, dependencies)` for multiple sources. The function receives
the dependency values as separate arguments in array order.

### Reading values in a handler

From 2.3.1 onward, a signal read sees writes made earlier in the same
handler. This also works in `onMount` when restoring state from storage.

```js
import E, { $signal, $computed } from "minibum";

const count = $signal(0);
const twice = count.derived(n => n * 2);
const total = $computed((n, doubled) => n + doubled, [count, twice]);

E.output({ textContent: total }).render(document.body);
E.button({
  textContent: "Restore count",
  onclick() {
    count.value = 5;
    console.log(count.value, twice.value, total.value); // 5, 10, 15
    count.value = 6;
    console.log(total.value); // 18
  },
}).render(document.body);
```

On the first click, the output still displays 0 inside the handler. The
batched DOM update displays 18 without rendering the intermediate 15.
Use `.value` to make decisions immediately. Reading the DOM at that point
can still give you the previous text.

### Subscriptions and cleanup

`bind(fn)` calls `fn` immediately with the current value. Later notifications
are batched in a microtask. Keep the returned function for cleanup.

```js
const stop = total.bind(value => console.log("Total", value));
// Later, when the subscription is no longer needed, call stop().
```

Keep calculations pure. A subscribed calculation refreshes when read after
an input changes or when the batch delivers its update. Without subscribers,
it recalculates on read. Writing to a derived signal does not update its source.

Pass a signal itself into props or children for live updates. Passing `.value`
captures the value at that moment. Element bindings release their subscriptions
when their owner is destroyed.

## API

### Parameters for `E.tag()`

Each HTML tag is represented as a function, such as `E.div(...)` or `E.span(...)`. These functions accept a variety of parameters:

- **`string`**: A static string value, e.g., `E.span('text')`.
- **`$signal`**: A reactive $signal that dynamically updates the content. For example, `E.p(count)` creates reactive text from a signal named `count`.
- **`array`**: An array containing nodes, strings, $signals, or a combination of these, used as `children`.
- **`object`**: A configuration object where any HTML attribute can be assigned either a static value or a reactive $signal.
  - Example: `{ id: "my-id", className: $signal("my-class") }`
  - **`children`**: A special property within the object that can be:
    - A single node, string, or $signal.
    - An array of nodes, strings, or $signals.

This design provides a clean, declarative, and reactive approach to building UIs with minimal boilerplate.

Each tag call returns an `Element` wrapper, not a raw DOM node. Call
`render(target)` on the root to mount it, and read `.element` for its DOM node.
For props and children together, use one object with a `children` property:

```js
E.div({ className: "card", children: [E.h2("Title"), E.p("Body")] });
```

Multiple arguments are treated as children; `E.div(props, child)` is not the
props-plus-children form. Nested wrappers are rendered by their parent.

### Props, events, classes, and styles

Use DOM properties or attribute names directly in the props object. Keys such as
`onclick` attach event listeners. `class` and `className` are aliases; both accept
a string or a map of class names to booleans/signals. `$static` adds static classes.
Style accepts a CSS string or a map of CSS properties to values/signals.

```js
const active = $signal(false);
const color = $signal("navy");
const button = E.button({
  class: { $static: "button rounded", active },
  style: { color, opacity: 1, "--accent": color },
  "aria-pressed": active.derived((value) => String(value)),
  onclick: () => (active.value = !active.value),
  children: "Toggle",
}).render(document.body);
```

A false or null individual style value clears the property; numeric zero is
preserved. Use a signal's `derived` method for values computed from state.

### Directives and lifecycle

| Prop              | Behavior                                                                            |
| ----------------- | ----------------------------------------------------------------------------------- |
| `$ref`            | Writes the DOM node into a signal; clears it on cleanup.                            |
| `$bind`           | Two-way binding for inputs, textareas, and selects.                                 |
| `$bindGroup`      | Radio group selection uses a primitive signal; checkbox groups use an array signal. |
| `$descendants`    | Applies props to explicitly selected nodes within the owner.                        |
| `onMount`         | Called at 80% of the available visible area; may return cleanup.      |
| `replayOnVisible` | Enables remount after complete viewport exit; defaults to false.                     |

```js
const name = $signal("");
const roles = $signal([]);
const inputRef = $signal(null);
const form = E.div({
  children: [
    E.input({ $bind: name, $ref: inputRef }),
    E.input({ type: "checkbox", value: "admin", $bindGroup: roles }),
    E.p(name),
  ],
}).render(document.body);
```

Bindings initialize controls from the signal. Seed a signal from an existing
control's value before adopting it when the current draft should be preserved.

### Lifecycle visibility

`onMount` runs when at least 80% of the element's maximum geometrically visible
area is inside the viewport. For ordinary elements this is 80% of their area.
For taller or wider elements the available height or width is capped at the
viewport's dimensions. A 2,000px-tall section in an 800px-high viewport can
mount when 640px of its height is visible and its width is fully visible.
The threshold adjusts when the element or viewport resizes, and intersection
geometry accounts for clipping by scrolling ancestors.

```js
E.$("#large-section", {
  replayOnVisible: true,
  onMount(el) {
    const timer = setInterval(() => console.log(el.id), 1000);
    return () => clearInterval(timer);
  },
});
```

By default the hook runs at most once per registration. Return cleanup from
`onMount`; cleanup runs on destruction or actual DOM removal. Keyed moves
within the document preserve the lifecycle. With `replayOnVisible: true`,
cleanup runs after approximately 100 ms completely outside the viewport;
reentry cancels pending cleanup. The hook can then mount again when sufficient
area becomes visible. Detaching a retained conditional branch runs cleanup
immediately. When restored, replay-enabled hooks can mount again and completed
once-only hooks stay completed.

### Special Elements

- `E.fragment(...children)` → creates a fragment
- `E.list(signal, mapFn, options?)` → Creates and patches list rows
- `E.list.adopt(signal, options)` → Starts a managed list from existing rows
- `E.cond(signals, condFn, options?)` → Creates/replaces conditional content
- `E.cond.adopt(signals, options)` → Retains and toggles existing content
- `E.$(query, attributes?)` → allows you to **target existing DOM nodes** and apply reactive attributes or event listeners.

### `E.$(query, props?)`

- **Selector string**: `E.$('#id')`
- **Node**: `E.$(element)`
- **Collection**: `E.$(document.querySelectorAll('.class'))`
- **Selector array**: `E.$(["#first", "#second"])`

`E.$` binds immediately and returns one initialized wrapper when one node is
matched, or an array for multiple nodes. A selector string uses `querySelector`,
so it selects the first match; use a `NodeList` or `HTMLCollection` to bind all
matches. Selectors must resolve to existing nodes. It preserves existing children
unless props replace their content or explicit `children` are appended.
Calling `.destroy()` removes the adopted node as well as its managed bindings.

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
for changed items. `key` accepts a unique string or finite number; `0` and `""`
are valid, and number `1` differs from string `"1"`. Duplicate custom keys throw.
Without `key`, object rows use `id` when present; other objects and matrix rows
use their position, and primitives use value plus position. Positional defaults
cannot retain identity across arbitrary reordering; duplicate default IDs match
by occurrence. Changing a key destroys the old row and creates another.
A retained row updates props and listeners; keep its tag and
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

const list = E.list
  .adopt(items, {
    render: (item) => E.li(rowProps(item)),
    key: (item) => item.id,
    nodes: parent.querySelectorAll("li[data-id]"),
    nodeKey: (node) => Number(node.getAttribute("data-id")),
    adopt: (node, item) => E.$(node, rowProps(item)),
    parent,
  })
  .render();

items.value = [
  { id: 1, name: "Ripe pear" },
  { id: 0, name: "Apple" },
];
```

`E.list.adopt(signal, options)` requires `key`, `render`, and exactly one
of `nodes` or `groups`. For single-node rows, `nodeKey` is required; for groups,
`groupKey` is required. `adopt` and `adoptGroup` are optional initializers.

`render(item, index)` returns an unrendered row description. It creates rows for
items without an existing node and supplies fresh props for retained rows when
an item or its index changes. It is not called to render a duplicate of every
adopted row. `adopt(node, item, index)` binds a matched existing row once.
Share a props factory between both callbacks so patches refresh values, event
closures, and subscriptions consistently. List adoption can create new DOM as
the data grows; it is not limited to the supplied initial nodes.

`nodes` is read once, in DOM order. Every supplied node needs a unique key matching
an item, including its type (`1` differs from `"1"`). Items without an existing
node use the `render` callback. `adopt` configures each matched node once; omitting
it initially preserves existing markup without adding props or bindings.

The controller inserts its own anchor. Do not append `.element` again.
Supply `parent` for an empty collection or detached nodes. Optional `before`
selects a child before which to place the anchor. Attached supplied nodes must
share that parent and be supplied in DOM order; detached nodes may join that
parent. By default the anchor goes before the first attached supplied node, or
at the end of `parent` when none is attached. `before: null` explicitly appends it.
Duplicate nodes, duplicate keys, and unmatched supplied nodes are rejected.
`adopt` must return a wrapper for the exact supplied node; it may already be
initialized. Rows must each have one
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
const list = E.list
  .adopt(items, {
    render: (item) =>
      E.li({
        ...rowProps(item),
        children: [E.span({ class: "name" }), E.button("Open")],
      }),
    key: (item) => item.id,
    nodes: parent.querySelectorAll("li[data-id]"),
    nodeKey: (node) => node.getAttribute("data-id"),
    adopt: (node, item) => E.$(node, rowProps(item)),
  })
  .render();

items.value = [{ id: "a", name: "Ada Lovelace" }];
```

`adopt` configures each existing row once. `E.$` keeps that row and its existing
span/button; `$descendants` binds them in place. Later changed-item/index patches
use the `render` callback's `rowProps` to update that same row. Sharing this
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
For a matching existing node, use `$ref`, `$bind`, or `$bindGroup` in its selector
props just as on a newly created element. Owner prop patches refresh matches and
replace prior subscriptions and handlers. These are explicit bindings, not an
automatic hydration scan or a MutationObserver. Avoid binding the same property
through multiple owners.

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
const list = E.list
  .adopt(items, {
    render: (item) =>
      E.fragment({
        children: [E.dt(), E.dd()],
        ...props(item),
      }),
    key: (item) => item.id,
    groups,
    groupKey: (nodes) => nodes[0].getAttribute("data-id"),
    adoptGroup: (nodes, item) =>
      E.fragment({ children: nodes, ...props(item) }),
    parent,
  })
  .render();
```

Use `groups` instead of `nodes`, with `groupKey` instead of `nodeKey`, and
`adoptGroup` instead of `adopt`. Every group has one unique item key and contains
contiguous siblings in DOM order. Include intervening text nodes when present;
keep the `render` callback's child positions compatible. The adoption callback must
return a fragment owning exactly the supplied nodes. Empty groups need a key
independent of their contents; empty/detached sets need `parent`.

To retain a fragment across visibility changes, pass it as `node`:
`E.cond.adopt(visible, { node: pair, parent }).render()`.
This keeps the whole range, its input state, and its subscriptions while hidden.
For retained list keys, fragment children patch by position; extra children are
added and surplus children destroyed. Keep each position structurally compatible.

### Conditional rendering and retained content

Ordinary conditionals return an unrendered wrapper or `null`. Replacing a branch
destroys the outgoing instance:

```js
const visible = $signal(false);
const message = E.cond(visible, (show) => (show ? E.p("Hello") : null));
E.section({ children: [message] }).render(document.body);
```

### Adopt conditional content

For an existing `<input id="draft" value="Keep this draft">`, use
`E.cond.adopt(signals, options)`:

```js
const visible = $signal(false);
const conditional = E.cond
  .adopt(visible, {
    node: document.querySelector("#draft"),
  })
  .render();

visible.value = true; // Reinsert the same node.
visible.value = false; // Detach it without destroying its wrapper.
```

Without `when`, `E.cond.adopt` requires a single boolean signal.
For another value type or an array of signals, supply `when(values)` returning
a boolean. A single signal passes its value; an array passes current values in
dependency order:

```js
const ready = $signal(true);
const permitted = $signal(false);
const panel = document.querySelector("#panel");
const gated = E.cond
  .adopt([ready, permitted], {
    node: panel,
    when: ([isReady, allowed]) => isReady && allowed,
  })
  .render();
```

Use `node: E.$("#draft", props)` to configure an existing node first. Its bindings
and listeners stay active while detached. Supply `parent` for detached content;
`before` optionally chooses the insertion position. The initial condition and
subsequent changes are applied through queued updates.

An array of signals passes an array of values to the callback:
`E.cond([ready, permitted], ([isReady, allowed]) => ...)`.

### Controller rendering and cleanup

Both list and conditional controllers expose `render()`, `.element`, and
`destroy()`. `.element` is a comment anchor and is null before rendering or after
destruction. `render()` returns the controller and queues its first DOM update.
For a newly created standalone controller, supply `{ parent, before }` or append
its anchor synchronously after `render()`. Nesting it as a child lets the parent
handle mounting. For adoption, `render()` inserts the anchor automatically;
do not append it again. Signal assignments and initial controller rendering
apply through queued updates.

```js
list.destroy();
conditional.destroy();
```

`destroy()` unsubscribes and removes managed nodes and the anchor, including a
hidden retained node. Calling it again is safe; rendering a destroyed controller
is not supported. Repeated `render()` calls on a live controller do not add
subscriptions. Destroying the containing element wrapper also destroys child controllers.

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
const view = E.cond
  .adopt(editing, {
    node: editor,
    fallback: preview,
  })
  .render();

editing.value = false; // Retain editor off-page; restore preview at the anchor.
editing.value = true; // Restore the same editor, including its input state.
// When finished: view.destroy();
```

Both branches accept raw element/text/comment nodes, wrappers returned by
`E.$`, or managed `E.fragment(...)` ranges. Configure descendant bindings on the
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

Each element wrapper guards writes to its DOM destinations. An unchanged displayed value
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
E.$("#profile", props);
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

Import the wrapper from `minibum` or its minified build from `minibum/min`.
Both export default `E`, `$signal`, and `$computed`. TypeScript declarations are
included; no separate type package is needed. This guide uses wrapper factories
throughout.
