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

## Development

```sh
npm ci
npm run build
npm test
npm run test:types
npm run test:package
```

For native DOM tests, run `python3 tests/serve.py`, then open
`http://127.0.0.1:8766/tests/controllers.html` and
`http://127.0.0.1:8766/tests/lifecycle.html`. Append `?bundles` to test
the built entry points.

## License

[MIT](LICENSE) © 2025 Dads Guifendjy Paul.
