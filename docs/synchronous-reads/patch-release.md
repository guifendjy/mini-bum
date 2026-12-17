# MiniBum 2.3.1 patch preparation

Prepared December 17, 2026. The runtime fix is in `8563acd`. Reads of
`.derived()` and `$computed()` now see writes immediately, including
when the result drives an element. Observer delivery and DOM updates
remain batched. See the [usage example](../wrapper/README.md#reading-values-in-a-handler).

The only remaining edit at the start of the audit was wrapper guide
formatting. All 17 JavaScript examples were equivalent before the guide
update. The npm package now includes the two guides linked from its README.
The lockfile root version was stale at 2.1.0. It now matches the 2.3.0
manifest. Updating the locked build dependencies serialize-javascript to
7.1.5 and terser to 5.51.4 cleared one low and one moderate advisory.

## Verification

On macOS with Node 24.18.0 and npm 12.2.0, the following checks passed
in the runtime checkout. The audit reported zero known vulnerabilities.

```sh
npm ci
npm audit
npm test
npm run build
npm run test:types
npm run test:package
```

In an isolated copy of the staged files, `npm version 2.3.1 --no-git-tag-version --ignore-scripts`
was followed by a clean install, the same tests and build, and `npm pack`.
All 12 runtime tests passed. The extracted archive passed TypeScript
consumer checks and synchronous reads with batched callbacks through
all four public entry points. Its 13 files included both guides.

Chrome passed 30/30 tests on each of `tests/controllers.html` and
`tests/controllers.html?bundles`. The wrapper guide example also passed
against both wrapper builds. The README and core guide examples produced
the documented results under Node. Other browsers were not tested.

The registry reported latest 2.3.0 during preparation. The original
checkout retains that version for the publisher's patch bump. No release
command, registry write, Git tag or push was part of this rehearsal.
