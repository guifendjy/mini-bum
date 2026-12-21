# MiniBum DOM write lab

A standalone, local-only app for testing the DOM write guard. It has no runtime
package dependencies, external assets, backend, or imports from the library source.
The `vendor/` directory contains two frozen wrapper builds and their license.
`snapshot.json` records their hashes and the baseline commit. Editing or running this demo
does not modify the library. Python 3 is needed for the optional local server and offline packaging.

## Open without a server

Open `standalone.html` in a browser. It embeds the stylesheet, app, and frozen
library snapshots, so it works offline without installation or a running server.
After editing `index.html`, `style.css`, `app.js`, or the vendor build, regenerate
it with `python3 build_standalone.py` from this directory.

## Serve the editable files

Run from the repository root:

```sh
python3 demos/dom-write-guard/serve.py
```

Open <http://127.0.0.1:8767>. An optional port argument selects a different port.
The server binds only to loopback and serves this demo directory. Stop with Ctrl+C.
The editable `index.html` uses external ES modules and needs HTTP. Use
`standalone.html` when opening a file directly.

## Experiments

Both articles and their descendants exist in the original HTML. Each wrapper
adopts its article once with `E.$` and `$descendants`. Both receive the same
derived signals. The baseline is built from MiniBum 2.3.1 at `a898acb`.
There is no manual rendering loop or call to `updateProps`.

- **Background update** changes only the revision. Derived values stay equal,
  so both builds should record zero mutations.
- **100 updates** batches those changes into one source notification.
- **Switch ID type** alternates between the number 42 and the string "42".
  The ID signal fires, but both values produce the same text and data attribute.
  Expect two baseline mutations and zero guarded mutations.
- **Display name, role and availability** change visible values on both cards.
- **Run checks** exercises these cases, verifies element identity and compares
  both cards. It also edits the ID text externally and verifies that the next
  ID notification repairs it. An unrelated revision cannot trigger that repair.
- **Reset lab** restores the starting data and clears the counters.

Counters are real MutationObserver records inside each profile, excluding initial
rendering and the counters themselves. They are **not** setter-call counts or a
CPU/layout/paint benchmark. In particular, checkbox `checked` assignments are not
attribute mutations and are not included. The app is a focused interactive demo;
`tests/controllers.js` contains the broader native-control and lifecycle tests.

To test a newer library build, run `npm run build` from the repository root, copy
`dist/minibum.wrapper.js` into `vendor/`, and update `snapshot.json` accordingly.

## Order dashboard benchmark

Open `benchmark-standalone.html` offline, or serve `benchmark.html` over HTTP.
Both frozen versions adopt 200 existing order rows with `E.list.adopt` and
retain an editor and fallback with `E.cond.adopt`. The detail fields use
computed signals. The benchmark compares full API snapshots, sparse status
changes, stable projected list items, single-order edits, bulk recalculation
direct total bindings and conditional visibility changes.

Each benchmark run takes the median of five trials per version and workload.
A trial warms up for four updates and measures 16 updates, including signal
delivery, list reconciliation, property writes and synchronous style/layout.
Version order alternates between trials. MutationObserver counts are collected
in a separate pass. The measurements exclude initial adoption, asynchronous
paint and retained heap size. Each trial verifies original row identity,
displayed data, event closures, conditional selection and the retained draft.

### Observed results

Two runs of the expanded benchmark in the in-app Chromium browser on this
machine completed all 84 trials each before the lifecycle changes. The table
reports the second run.

| Workload | 2.3.1 ms/update | Guarded ms/update | 2.3.1 mutations/update | Guarded mutations/update |
| --- | ---: | ---: | ---: | ---: |
| Metadata-only poll | 6.706 | 3.106 | 1229 | 0 |
| Full poll, five status changes | 6.787 | 3.419 | 1234 | 10 |
| Full poll, five changes (projected) | 0.375 | 0.381 | 35.8 | 10 |
| Edit one order | 0.281 | 0.263 | 6.5 | 1.3 |
| All totals change | 6.700 | 4.606 | 1230 | 201 |
| Direct bindings, all totals change | 1.206 | 1.244 | 201 | 201 |
| Open/close details | 0.031 | 0.031 | 5 | 5 |

The full poll replaces every item object, so the list patches every row even
if only metadata changes. The projected variant reuses the previous view
object whenever displayed fields are unchanged, so the list already patches
only changed rows. This produces most of the speedup without the guard. The
guard still removes redundant writes during patches, particularly for
full server snapshots. With direct total signals, all 201 actual writes
were necessary. The guard was 3.1% slower in the second run and 9.1% slower in
the first. Conditional-only timings were almost identical. Together the two
runs show a tradeoff between inexpensive redundant-write suppression and
extra work when direct bindings already emit only changed values. A further
run after the lifecycle implementation completed all 84 trials with the
same mutation counts, including zero mutations on guarded metadata-only
polling.

## onMount visibility probe

Open `lifecycle-probe-standalone.html`, or serve `lifecycle-probe.html`.
The page scrolls two pairs of pre-rendered elements using each library's
actual `E.$` adoption hook. One side uses MiniBum 2.3.1 and the other uses
the viewport-capped lifecycle implementation.

The release hook observes thresholds 0 and 0.95, then evaluates
intersectionRatio > 0.8 when notified. Gradually scrolling a normal element
from 20% to 85% can leave it unmounted. For an element 250% of viewport height,
its greatest possible intersection ratio is 40%, so the old hook cannot mount.

The new threshold is 0.8 × min(target width, viewport width) ×
min(target height, viewport height) / target area. In the probe the updated
hook mounts both elements when 85% of their available area is visible.
The release mounts only the normal element after it reaches 100%.

Observers are shared by threshold and refreshed on size changes. Once-only
hooks stop tracking visibility after mounting. Replay hooks clean up after a
complete exit, confirmed with a fresh observation after a 100 ms delay.
Keyed moves preserve active hooks, and retained conditional detachment
preserves the registration so replay hooks can mount again.

The broader browser regressions live in `tests/lifecycle.html` and cover
ordinary, tall, wide and zero-area targets, target and viewport resizing,
rapid reentry, cleanup, list moves and retained branches. Run
`python3 tests/serve.py` from the repository root and open
`http://127.0.0.1:8766/tests/lifecycle.html` or append `?bundles` to exercise
the built bundles.
