# MiniBum Core

`minibum/core` provides signal-based reactivity and class-based DOM management.

```sh
npm install minibum
```

```js
import { Element, ListElement, ConditionalElement, Fragment, $signal, $computed } from "minibum/core";
```

The examples below use these imports. Use `minibum/core.min` for the minified
build. Both entry points include TypeScript declarations.

- [Signals](#signals)
- [Element](#element)
- [Fragment](#fragment)
- [ListElement](#listelement)
- [ConditionalElement](#conditionalelement)
- [Controller lifecycle](#controller-lifecycle)

## Signals

| API | Purpose |
| --- | --- |
| `$signal(initialValue)` | Create writable state. An initializer function runs once. |
| `signal.value` | Read or assign the current value. |
| `signal.bind(callback)` | Subscribe to changes. Immediately calls the callback and returns an unsubscribe function. |
| `signal.derived(callback)` | Derive a signal from one dependency. The callback receives its current value. |
| `$computed(callback, dependencies)` | Derive a signal from multiple explicit dependencies. The callback receives their values in array order. |

```js
const quantity = $signal(2);
const price = $signal(10);
const subtotal = $computed((q, p) => q * p, [quantity, price]);
const label = subtotal.derived((value) => '$' + value);
const stop = label.bind(console.log); // "$20"

quantity.value = 3;
console.log(subtotal.value); // 30, immediately
quantity.value = 4;
await Promise.resolve(); // The subscriber receives "$40".
stop();
```

Signal reads, including derived and computed reads, reflect earlier writes in the
same synchronous task. Later subscriber notifications and DOM updates are
batched in microtasks. Assign fresh arrays and objects and reuse unchanged item
references. Signals compare values shallowly. Keep computations pure and treat
derived/computed signals as read-only results. Their upstream subscriptions are
released when the last subscriber unsubscribes.

Pass a signal itself to establish a live DOM binding. Pass `.value` to capture
the current value.

## Element

`new Element(type, props?, children?)` manages one DOM node. A tag name creates a
node when rendered. An existing native node is adopted when rendered.

| Member | Purpose |
| --- | --- |
| `render(parent?)` | Initialize props, bindings, listeners and children. Optionally append or move the node into a parent. Returns the instance. |
| `element` | Native DOM node, or `null` before rendering and after destruction. |
| `rawProps` | Current props description. |
| `children` | Normalized child instances managed by this element. |
| `updateProps(description)` | Apply props, refresh listeners and subscriptions, and patch existing child positions using another unrendered Element description. |
| `destroy()` | Release bindings, lifecycle hooks and managed children, and remove the node. |

Children accept Element instances, fragments, list or conditional controllers,
native nodes, signals, strings, numbers, booleans and nested arrays. Signal
children become reactive text. `null`, `undefined` and `false` are omitted as
literal children.

```js
const count = $signal(0);

new Element("button", {
  type: "button",
  onclick: () => count.value++,
}, ["Count: ", count]).render(document.body);
```

### Props

Use native DOM property or attribute names directly. Values can be static or
signals. Event names such as `onclick` and `oninput` take a handler function.

| Prop | Supported values |
| --- | --- |
| Native properties and attributes | Examples include `id`, `title`, `value`, `checked`, `disabled`, `data-*` and `aria-*`. |
| `textContent`, `innerHTML` | Use `textContent` for strings and signals. `innerHTML` accepts static native `TrustedHTML` or `null` to clear. Both can replace descendants. |
| `class`, `className` | Class string, signal, or map of class names to boolean values/signals. `$static` adds always-enabled classes within a map. |
| `style` | CSS string or, for HTML elements, a property map with static values or signals. Supports CSS custom properties such as `--accent`. |
| `on<event>` | Native event handler, using the browser event name (e.g. `onclick`). |
| `$descendants` | Selector-to-props map for existing descendants. |
| `$ref` | Signal receiving the rendered native node and `null` when its binding is released. |
| `$bind` | Two-way binding to a control. |
| `$bindGroup` | Two-way selection binding for radio or checkbox groups. |
| `onMount` | Visibility-based lifecycle callback, optionally returning cleanup. |
| `replayOnVisible` | Boolean, defaults to `false`. Enables repeated lifecycle hooks. |

See the [3.0 migration guide](../../README.md#migrating-from-232-to-30)
for blocked elements, event listener requirements and URL rules. These
checks apply when creating and adopting elements and when updating props.
A rejected URL removes the attribute. A later valid signal value restores
it. MiniBum does not sanitize the rest of an adopted DOM tree.

HTML property aliases include `for`/`htmlFor`, `tabindex`/`tabIndex`,
`readonly`/`readOnly`, `colspan`/`colSpan` and `rowspan`/`rowSpan`.
Use boolean values for native boolean properties. `data-*` and `aria-*` values
are serialized as strings. `null` or `undefined` clears an attribute and resets
its corresponding property where supported.

```js
const active = $signal(true);
const color = $signal("royalblue");

new Element("div", {
  class: { $static: "card", "selected highlighted": active },
  style: { color, "--accent": color, opacity: 0 },
  "aria-pressed": active,
  onclick: () => active.value = !active.value,
  textContent: "Select",
}).render(document.body);
```

Class maps toggle their specified tokens and preserve unrelated classes. A class
string replaces the class value. Style maps set individual properties, including
custom properties. Use `null`, `false` or an empty string to clear a style entry.
Numeric zero is preserved. A CSS string or `style: { cssText: ... }` replaces
the whole inline declaration. SVG tag names create SVG elements. Use SVG attribute names,
such as `viewBox` and `stroke-width`, and a CSS string for SVG inline style.
Supply SVG text through children.

### Adopt a node and bind descendants

Adoption preserves the existing node. Supply explicit props and bindings to
initialize it. Existing children remain unless content props replace them or
explicit children are appended.

```html
<section id="profile">
  <h2>Ada</h2>
  <input value="Ada">
</section>
```

```js
const node = document.querySelector("#profile");
const name = $signal(node.querySelector("input").value);

const profile = new Element(node, {
  $descendants: {
    h2: { textContent: name },
    input: { $bind: name },
  },
}).render();
```

`$descendants` matches all descendants within the owner, excluding its root.
Use ordinary props, including directives and events, in each entry. Missing
matches are ignored and invalid selectors throw. Overlapping entries merge in
order, with later properties winning. Matches refresh on render or prop patch.
Entries cannot include `children` or nested `$descendants`. Removing a selector
releases its bindings while preserving the node and its last values.

Give each DOM node one owner. `destroy()` removes adopted nodes as well as
created nodes. Seed a signal from an existing form control before adopting it
when its current value should be preserved.

### Form bindings

`$bind` initializes the control from a writable signal and updates it when the
user changes the control.

| Control | Property | Recommended signal value |
| --- | --- | --- |
| Text input, textarea | `value` | String or number |
| Checkbox or individual radio | `checked` | Boolean |
| Single select | `value` | String |
| Multiple select | Selected option values | Array of strings |
| Details | `open` | Boolean |

Numeric input signals convert empty or invalid input to `0`. Single and multiple
selects return string values. For `$bindGroup`, use one primitive signal for radio
selection or one array of selected values for checkboxes. Supply a `value` for each input and a shared `name` for native radio grouping.

```js
const name = $signal("");
const enabled = $signal(false);
const role = $signal("viewer");
const permissions = $signal([]);
const inputRef = $signal(null);

new Element("div", {}, [
  new Element("input", { $bind: name, $ref: inputRef }),
  new Element("input", { type: "checkbox", $bind: enabled }),
  new Element("input", { type: "radio", name: "role", value: "viewer", $bindGroup: role }),
  new Element("input", { type: "radio", name: "role", value: "editor", $bindGroup: role }),
  new Element("input", { type: "checkbox", value: "read", $bindGroup: permissions }),
  new Element("input", { type: "checkbox", value: "write", $bindGroup: permissions }),
]).render(document.body);
```

### Visibility lifecycle

Firefox can report the first intersection with a frame timestamp earlier
than registration. MiniBum accepts that entry and ignores stale entries
from prior registrations. No timer or manual replay is needed.

`onMount(el)` runs at 80% of the maximum geometrically visible area. For
an ordinary element this is 80% of its area. The available width and height of
an oversized element are capped at the viewport dimensions. For example, a
2,000px-tall section in an 800px viewport can mount when 640px of its height is
visible and its width is fully visible. The threshold adjusts on resize.
Intersection geometry accounts for ancestor clipping, and zero-area nodes
wait until they have visible dimensions.

```js
new Element("section", {
  replayOnVisible: true,
  onMount(el) {
    const timer = setInterval(() => console.log(el.id), 1000);
    return () => clearInterval(timer);
  },
}, "Visible section").render(document.body);
```

With the default `replayOnVisible: false`, the hook runs once and cleanup runs
on destruction or actual DOM removal. With `true`, cleanup also runs after
roughly 100 ms of complete viewport exit. Reentry cancels pending cleanup and
the hook can run again at the mounting threshold. Moves within the document
preserve mounted hooks. Retained conditional detachment runs cleanup, and
restoration can mount replay-enabled hooks or hooks that have never mounted.

### Patching and DOM writes

`updateProps()` preserves the managed node. Supply the next props and a
compatible child structure. Omitted ordinary props retain their last DOM
values, while old listeners and signal bindings are released. The write guard
skips redundant property, attribute, class and style mutations when possible.
Initial content bindings and changed values still apply. Live form controls
are compared against their current state. Custom setters and layout-dependent
text properties retain their assignment behavior.

```js
const row = new Element("p", { textContent: "Ada", title: "Profile" }).render(document.body);
row.updateProps(new Element("p", { textContent: "Grace", title: "Profile" }));
```

## Fragment

`new Fragment(children?, props?)` manages a range of siblings without adding a
wrapper element. The sole fragment prop is `$descendants`, whose selectors match
top-level elements and their descendants inside the range.

```js
const pair = new Fragment([
  new Element("strong", {}, "Name: "),
  new Element("span"),
], {
  $descendants: { span: { textContent: $signal("Ada") } },
});
pair.render(document.body);
```

| Member | Purpose |
| --- | --- |
| `render(parent?)` | Initialize the range; optionally move all nodes into a parent. |
| `element`, `end` | Start and end comment boundaries. |
| `nodes()` | Snapshot content nodes between the boundaries. |
| `updateProps(fragment)` | Patch matching child positions, add or remove children, and refresh descendant bindings. |
| `destroy()` | Release owned bindings and remove the entire range. |

Use fragments as children, rows or conditional branches, or call `render(parent)`.
Appending only `.element` moves the start boundary alone. Empty and nested
fragments are supported.

## ListElement

`new ListElement(signal, render, options?)` manages items in an array signal.
`render(item, index)` returns an unrendered Element or Fragment description.

```js
const items = $signal([{ id: "a", name: "Apple" }, { id: "b", name: "Pear" }]);
const list = new ListElement(items, (item, index) =>
  new Element("li", { textContent: (index + 1) + ". " + item.name }),
  { key: (item) => item.id },
);
new Element("ul", {}, [list]).render(document.body);
items.value = [{ id: "b", name: "Ripe pear" }, items.value[0]];
```

| Option | Purpose |
| --- | --- |
| `key(item, index)` | Stable unique string or finite number. |
| `parent` | Optional native parent for the controller anchor. |
| `before` | Optional child of `parent`. Use `null` to append. |

Without a key callback, objects with IDs use those IDs, other objects and
matrix rows use position, and primitives use value plus position. Duplicate
implicit keys match by occurrence. Explicit duplicate keys throw. `0` and
`""` are allowed and numeric/string keys are distinct. Stable keys preserve
nodes during reorder. Changed item references or indices trigger prop patches.
Removed keys are destroyed and new keys create rows. Keep the tag and child
structure compatible for retained keys.

### ListElement.adopt

`ListElement.adopt(signal, options)` seeds the list from existing DOM.

| Option | Purpose |
| --- | --- |
| `key(item, index)` | Required stable item key. |
| `render(item, index)` | Required row description for new items and later patches. |
| `nodes` | Existing distinct element, text or comment nodes in DOM order. Accepts an iterable or array-like collection. |
| `nodeKey(node, index)` | Required with `nodes`. Returns the matching item key. |
| `adopt(node, item, index)` | Optional initializer returning an Element that owns exactly the supplied node. |
| `groups` | Iterable of existing contiguous sibling groups, one per item. Use instead of `nodes`. |
| `groupKey(nodes, index)` | Required with `groups`. Returns the matching item key. |
| `adoptGroup(nodes, item, index)` | Optional initializer returning a Fragment containing exactly the supplied nodes. |
| `parent` | Required for an empty set or when the first supplied node is detached. Otherwise inferred. |
| `before` | Child of the inferred or supplied parent. Defaults to the first attached adopted node, or the end of the parent. `null` appends. |

Provide either `nodes` or `groups`, with the corresponding key callback.
Collections are read once. Keys must match current items, and attached nodes
must share a parent. Missing DOM rows are created by `render`. Without an
adoption initializer, existing markup initially keeps its values.

```html
<ul id="fruit"><li data-id="a"><span>Apple</span><button>Pick</button></li></ul>
```

```js
const parent = document.querySelector("#fruit");
const items = $signal([{ id: "a", name: "Apple" }]);
const selected = $signal(null);
const rowProps = (item) => ({
  "data-id": item.id,
  $descendants: {
    span: { textContent: item.name },
    button: { onclick: () => selected.value = item.id },
  },
});

const list = ListElement.adopt(items, {
  key: (item) => item.id,
  nodes: parent.querySelectorAll("li"),
  nodeKey: (node) => node.dataset.id,
  adopt: (node, item) => new Element(node, rowProps(item)),
  render: (item) => new Element("li", rowProps(item), [
    new Element("span"), new Element("button", {}, "Pick"),
  ]),
  parent,
}).render();

items.value = [{ id: "a", name: "Green apple" }, { id: "b", name: "Pear" }];
```

Share the props factory between adoption and render callbacks to keep
descendant bindings and event closures current when rows patch. Adoption runs
once per supplied row and subsequent reconciliation handles additions and moves.

For sibling groups, include intervening text or comment nodes so each group is
contiguous. An empty group needs a key independent of its contents.

```html
<dl id="facts"><dt data-id="name">Name</dt><dd>Ada</dd></dl>
```

```js
const parent = document.querySelector("#facts");
const items = $signal([{ id: "name", term: "Name", detail: "Ada" }]);
const props = (item) => ({
  $descendants: { dt: { textContent: item.term }, dd: { textContent: item.detail } },
});
const list = ListElement.adopt(items, {
  key: (item) => item.id,
  groups: [[parent.firstChild, parent.lastChild]],
  groupKey: (nodes) => nodes[0].dataset.id,
  adoptGroup: (nodes, item) => new Fragment(nodes, props(item)),
  render: (item) => new Fragment([new Element("dt"), new Element("dd")], props(item)),
  parent,
}).render();
```

## ConditionalElement

`new ConditionalElement(signals, render, options?)` renders or replaces a
branch according to a signal or an array of signals. The callback receives
the value of one signal or a values array, and returns an Element, Fragment
or `null` to show nothing. Replacing a branch destroys the previous instance.

```js
const ready = $signal(true);
const permitted = $signal(false);
const view = new ConditionalElement([ready, permitted], ([isReady, allowed]) =>
  isReady && allowed ? new Element("p", {}, "Welcome") : null,
  { parent: document.body },
).render();
permitted.value = true;
```

Equal signal values suppress reevaluation. The placement options are
`parent` and `before` as for ListElement.

### ConditionalElement.adopt

`ConditionalElement.adopt(signals, options)` toggles existing content while
preserving its node identity and state.

| Option | Purpose |
| --- | --- |
| `node` | Required primary existing element, text or comment node, or an Element/Fragment owning existing content. |
| `fallback` | Optional second retained branch for false. |
| `when(values)` | Boolean predicate. Optional for a single boolean signal, required for other values or signal arrays. |
| `parent` | Required when neither branch is attached. Otherwise inferred. |
| `before` | Optional child of the parent. Defaults to the first attached primary root, then the fallback root, else the end. `null` appends. |

True shows `node`. False shows `fallback` or detaches the primary without
showing another branch. Both branches retain subscriptions, input state, listeners
and nested controllers while hidden. For two signals, a predicate can be
`when: ([ready, permitted]) => ready && permitted`. Use [visibility lifecycle](#visibility-lifecycle)
for cleanup and replay behavior.

```html
<input id="editor" value="Keep the draft">
<p id="preview">Preview</p>
```

```js
const editing = $signal(true);
const input = document.querySelector("#editor");
const draft = $signal(input.value);
const view = ConditionalElement.adopt(editing, {
  node: new Element(input, { $bind: draft }),
  fallback: document.querySelector("#preview"),
}).render();

editing.value = false; // Retain the editor off-page.
```

Branches must be distinct, must not share or contain one another, and attached
roots must share the selected parent. `before` cannot point inside a managed
fragment range. Only the active branch remains at the anchor.

## Controller lifecycle

Both ListElement and ConditionalElement expose these members.

| Member | Purpose |
| --- | --- |
| `render()` | Initialize the controller and queue the first DOM update. Returns the controller. Repeated calls on a live controller reuse it. |
| `element` | Comment anchor, or `null` before rendering and after destruction. |
| `destroy()` | Unsubscribe and remove all owned nodes and the anchor, including retained hidden branches. Safe to repeat. |

A newly created controller can be nested as a child, rendered with
`{ parent, before }` options, or have its anchor appended synchronously after
`render()`. Adoption automatically places the anchor. Initial and subsequent
updates are queued, and destroying an owner destroys its managed child
controllers. Adopted nodes are owned by the controller and their original
positions are not restored.

### TypeScript

Public types include `Signal<T>`, `ElementProps`, `FragmentProps`,
`ListOptions<T>`, `ListAdoptionOptions<T>`, `ConditionalOptions`,
`ConditionalAdoptionOptions<S>` and `SignalValues<S>`. Import types with
`import type` from `minibum/core`. See the [project license](../../LICENSE).
