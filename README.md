# MiniBum JS

MiniBum is a lightweight, signal-based DOM micro-library for building reactive
interfaces with native JavaScript and existing HTML. It supports DOM creation and
adoption, signals, keyed lists, conditional rendering and visibility lifecycle
hooks.

## Installation

```sh
npm install minibum
```

## Documentation

| Entry point | API reference |
| --- | --- |
| `minibum/core` | [Core guide](docs/core/README.md) — class-based elements, lists, conditionals, fragments and signals. |
| `minibum` | [Wrapper guide](docs/wrapper/README.md) — factory syntax, adoption and signals. |

Both entry points include TypeScript declarations and have minified builds.

## Migrating from 2.3.2 to 3.0

These changes apply to the 3.x runtime, including both minified entry
points. An installation of 2.3.2 does not include them.

| Existing use | Upgrade |
| --- | --- |
| HTML strings in `innerHTML` | Render text as a child or use `textContent`. Build formatting with elements. A signal bound to `innerHTML` now throws, even if it holds trusted markup. |
| Dynamic URLs | Review links, forms, SVG references and image candidates against the rules below. Rejected values remove the attribute without changing the signal. |
| String event props | Use a function or an object with a callable `handleEvent` method. Use the native event spelling, e.g. `onclick`. |
| Blocked element types or props | Move trusted scripts and styles to the document shell. Check creation, adoption and descendant bindings. Unsupported element types and prohibited props throw `TypeError`. |

For example, keep formatting under application control and bind data
only to the text and link destination.

```js
import E, { $signal } from "minibum";

const title = $signal("Read <more>");
const path = $signal("/articles/42");
E.a({ href: path, children: E.strong(title) }).render(document.body);
```

The link shows the literal angle brackets in bold. Updating `path` to a
rejected scheme removes the link destination. Setting a valid path again
restores it on the same element.

The Firefox fix needs no application changes. A valid visibility event
can carry a timestamp earlier than the call to observe the element.
MiniBum now tracks each registration so an old event cannot mount a
newly registered element. The 80% visibility threshold, once-only default,
`replayOnVisible` and cleanup behavior are unchanged.

## Rendering API data

Use a string child or `textContent` for user input. This version rejects
plain strings passed to [innerHTML](https://developer.mozilla.org/en-US/docs/Web/API/Element/innerHTML),
including signal updates. Only use native `TrustedHTML` from an audited
sanitizing policy. The browser brand alone does not sanitize content.
Pass `null` to clear, including the contents of a `template`. Where Trusted Types are unavailable, build elements
or render text instead.

URL props such as `href`, `src`, `action`, `formAction`, `poster` and SVG
links accept relative paths, fragments and HTTP(S). Links on `a` and `area`
also accept `mailto:`, `tel:` and `sms:`. Use explicit HTTPS instead of
`//host`. Other schemes (including data and blob), backslashes and embedded
ASCII controls are rejected. One rejected candidate drops the whole
`srcset` or `imagesrcset`. Use simple candidates without embedded commas.
A rejected URL removes the attribute. A later valid signal value restores
it. Removing a form action can submit to the current page, so disable
submission separately when the destination is invalid.

Choose allowed hosts and paths in application code. Keep element and
property names, CSS, custom setters, event callbacks and DOM nodes under
developer control. These checks do not sanitize CSS or direct DOM calls.
Use callbacks for events. Component elements exclude `script`, `style`,
`base`, `object`, `embed` and SVG `animate`, `animateMotion`,
`animateTransform` and `set`. Keep trusted scripts and styles in the
document shell. Props cannot set `srcdoc`, `outerHTML` or `http-equiv`.

## Development

```sh
npm ci
npm run build
npm test
npm run test:types
npm run test:package
```

For automated DOM checks, install Python 3 and Chrome, then run the
following after building. Playwright is a development dependency.

```sh
npx playwright-core install firefox webkit
npm run test:browser
```

Pass `-- firefox webkit` to select engines. Each engine runs the controller
and lifecycle pages against source, built and minified modules. The tests
check URL removal and recovery, literal text, rejected HTML props, and
native TrustedHTML when available. Lifecycle checks include resizing,
retained nodes and replay. Firefox can report a frame time earlier than
observer registration, so the runtime identifies stale entries by their
registration. This prevents a valid first visibility event from being lost.

Verified with Chrome 159, Firefox 162 and Playwright WebKit 27.2.
The browser suites cover all three module variants. Safari and mobile devices were not tested.

### Continuous integration

GitHub Actions runs on pull requests, pushes to `main` and manual dispatch.
The `verify` job runs the Node tests, builds the package, checks types and
packed exports, then runs the browser suites in Chrome. Firefox and WebKit
each run the same browser suites in a separate job after a clean install
and build. A failure in one browser leaves the others running.

For manual DOM tests, run `python3 tests/serve.py`, then open
`http://127.0.0.1:8766/tests/controllers.html` and
`http://127.0.0.1:8766/tests/lifecycle.html`. Append `?bundles` to test
the built entry points or `?bundles&min` for minified bundles.

## License

[MIT](LICENSE) © 2025 Dads Guifendjy Paul.
