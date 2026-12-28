# MiniBum 3.0.0 release preparation

**Recommended bump from 2.3.2 is major.** The [migration guide](../README.md#migrating-from-232-to-30)
covers changes to existing calls. The stricter DOM policy can throw on
previously accepted props or remove a destination. This is incompatible
under [Semantic Versioning](https://semver.org/). The observer fix alone
would qualify as a patch.

## Audit findings

- Compared the runtime with the 2.3.2 release commit `6f3e528`. The four
  export paths remain unchanged. The DOM checks cover initial props,
  adoption, patches and reactive writes. Applications must still control
  allowed hosts, CSS, custom setters, existing markup and direct DOM writes.
- The [native TrustedHTML check](https://developer.mozilla.org/en-US/docs/Web/API/TrustedTypePolicyFactory/isHTML)
  identifies the value type. The application owns sanitization. Clearing
  a template originally left its fragment intact in all three Chrome
  variants. The writer now clears and tracks the fragment itself.
- Firefox can deliver a valid first intersection timestamped before
  registration. Registration tracking preserves those events and rejects
  stale ones. Tests cover queued records and re-registration by another
  hook in the same delivery batch.

## Verification before release

On macOS with Node 24.18.0, ran `npm ci`, `npm test` (21 passed),
`npm run build`, `npm run test:types`, `npm run test:package` and
`npm run test:browser`. Chrome 159, Firefox 162 and WebKit 27.2 passed
50 controller and 15 lifecycle cases each against source, bundled and
minified modules. Branded Safari and mobile devices were not tested.

In a separate copy, set 3.0.0 without tagging, rebuilt, ran the package
consumer test and inspected the packed files. The four JS builds and
both declarations matched the tested builds byte for byte.

## Release coordination

Leave versioning and tagging to the release tool. A version range of
`^2.3.2` excludes 3.0.0. After publication, explicitly update the SSR
compiler and boilerplate dependencies and lockfiles. Remove the compiler
CI override for Firefox once the lockfile contains the fix. Repeat the
three-engine compiler suite and authenticated boilerplate checks against
the published package before claiming downstream compatibility.
