# Historical synchronous-read benchmark

Recorded during MiniBum 2.3.1 preparation on December 17, 2026. Current usage is covered in the [core](../../docs/core/README.md) and [wrapper](../../docs/wrapper/README.md) guides.

The subscribed sum of a count and its double returned 0 immediately after
assigning 5 in the 2.3.0 baseline. A source observer also read 3 instead of
9 from a two-step chain. These cases and a repeated-read check failed
before the change. See [signal tests](../../tests/signals.test.js).

An active calculation now marks its dependents stale when an input changes.
A read pulls current values through stale dependencies. Normal scheduled
delivery refreshes any remaining stale computation. Refreshing uses the
same equality check and notification queue as a normal write. Binding still
fires immediately on registration. The last unsubscribe releases upstream
subscriptions. Unobserved calculations continue to evaluate on read.
Independently built current entry points share the invalidation symbol.
Older dependencies that only provide bind retain deferred notification.

## Browser verification

Run `npm run build` and `python3 tests/serve.py` from the runtime checkout.
Open `http://127.0.0.1:8766/tests/controllers.html` with and without
`?bundles`. Both runs in Chrome passed 30/30 tests. The counter test
combines core and wrapper signals. A MutationObserver confirms that
two synchronous assignments and intermediate reads produce one DOM
mutation after the batch, with the original text still present during it.

The SSR starter used the locally packed runtime, SHA-256
`d13f965b990f381c78b1a212074ddd000085ab2e4b4fc18854723e18f9b40aa4`.
The local working copy had a saved-count counter. To reproduce, use
`minibum-compiler` pages mode and the following component with a saved
value of 5 in local storage under `minibum.count`.

```jsx
import { $signal, $computed } from "minibum";

export default function Counter() {
  const count = $signal(0);
  const twice = count.derived((n) => n * 2);
  const sum = $computed((a, b) => a + b, [count, twice]);
  return (
    <section
      onMount={() => {
        count.value = Number(localStorage.getItem("minibum.count"));
        console.log(count.value, twice.value, sum.value);
      }}
    >
      <button
        onclick={() => {
          count.value++;
        }}
      >
        Increment
      </button>
      <output>{twice}</output>
    </section>
  );
}
```

The actual app used a static browser helper for the storage read.
Chrome logged `5 10 15` on mount in Vite development and the production
Node server. The double displayed 10 and then 12 on the next click.
Saving wrote 6. No delay or microtask was needed in the mount callback.

## Alternating production builds

The baseline uses registry MiniBum 2.3.0. The candidate uses the local
tarball. Both use the same benchmark checkout, compiler, seeded data and
production settings. Five warm-ups per build preceded 30 measured visits
per build in alternating batches on localhost. Values are medians. Both
handled 30/30 immediate clicks with no initial fetch/XHR. The candidate
added 317 transferred bytes. The 2 ms increase in median LCP and small
timing differences are observations from one run.

| Metric                | Registry 2.3.0 | Candidate | Change |
| --------------------- | -------------: | --------: | -----: |
| LCP (ms)              |          26.00 |     28.00 |  +7.7% |
| TTFB (ms)             |           1.90 |      1.80 |  -5.3% |
| First click (ms)      |          11.80 |     11.65 |  -1.3% |
| Main-thread CPU (ms)  |          10.20 |     10.15 |  -0.4% |
| Transfer (bytes)      |      78,441.00 | 78,758.00 |  +0.4% |
| Peak server RSS (MiB) |          58.14 |     58.07 |  -0.1% |

## Active use with 1,000 tasks

| Metric               | Registry 2.3.0 | Candidate | Change |
| -------------------- | -------------: | --------: | -----: |
| Main-thread CPU (ms) |          65.70 |     64.51 |  -1.8% |
| First append (ms)    |          44.30 |     44.55 |  +0.6% |
| Later appends (ms)   |           6.43 |      5.95 |  -7.4% |
| GPU process CPU (ms) |          22.11 |     20.94 |  -5.3% |

Eight sessions per build each performed 12 increments and three appends.
GPU process CPU is not GPU utilization. The [separate list check](large.json)
preserved the first row, handled both early clicks, appended one task with
one mutation and one refresh, and restored browser history. These benchmarks
measure common interactions. They do not require immediate programmatic
reads after every write. The signal and DOM tests cover that guarantee.

## Four-framework comparison
| Framework | Initial-load score | First-interaction score | Resource-use score¹ | Early clicks |
|---|---:|---:|---:|---:|
| minibum | 100.0 | 100.0 | 100.0 | 30/30 |
| next | 87.5 | Incomplete | 35.0 | 0/30 |
| svelte | 77.8 | Incomplete | 77.0 | 0/30 |
| qwik | 100.0 | Incomplete | 89.8 | 0/30 |

| Framework | LCP median / p95 (ms) | TTFB median / p95 (ms) | HTML + CSS + JS (bytes) | Main-thread CPU (ms) | Peak RSS (MiB) | JS requested after click (bytes) |
|---|---:|---:|---:|---:|---:|---:|
| minibum | 28.00 / 36.00 | 1.70 / 3.30 | 78,758 | 9.91 | 59.41 | 604 |
| next | 32.00 / 56.00 | 5.00 / 9.90 | 462,141 | 32.06 | 103.88 | 0 |
| svelte | 36.00 / 56.00 | 1.80 / 5.10 | 104,064 | 16.09 | 63.32 | 602 |
| qwik | 28.00 / 44.00 | 2.20 / 5.50 | 88,553 | 9.93 | 73.70 | 25,991 |

¹ The resource window ends at the observed update or the one-second deadline for a missed click. For misses this describes the cost of attempting the first interaction. A cost through a successful first interaction is unavailable.

Early clicks were dispatched as soon as the button appeared. An incomplete
score means at least one click missed the one-second deadline. The runner
separately verifies interactions after startup. See [machine](machine.json),
[visits](visits.jsonl) and [alternating visits](pair/visits.jsonl).
A single machine and browser do not establish performance on other devices.

## Reproduction

Use Node 24.18.0, macOS and Chrome with sibling checkouts of the runtime
and MiniBum SSR compiler. The benchmark apps and scripts are from compiler
commit `d019512796248a7dc4c82445e4443f3469c4c56a`. The compiler archive
inside its benchmark fixture was held constant. Run from the runtime root
with development dependencies installed. The runtime dependency is the
only intentional change between the two MiniBum builds.

```sh
set -e
npm test
npm run build
npm run test:types
npm run test:package
tmp=$(mktemp -d)
npm pack --pack-destination "$tmp"
git -C ../minibum-ssr archive d019512 benchmarks/ssr | tar -x -C "$tmp"
cd "$tmp/benchmarks/ssr"
npm ci
cp -R minibum before
mkdir pair
ln -s ../before pair/before
ln -s ../minibum pair/after
for app in before minibum next qwik svelte; do
  (
    cd "$app"
    if [ "$app" = minibum ]; then
      cp "$tmp/minibum-2.3.0.tgz" vendor/
      npm install --save-exact ./vendor/minibum-2.3.0.tgz
    else
      npm ci
    fi
    NEXT_TELEMETRY_DISABLED=1 npm run build
  )
done
(cd pair && node ../run.mjs --compare-minibum)
node experiments/compact-cpu/active.mjs ./before ./minibum active.json
node experiments/compact-lists/verify-compact-list.mjs ./minibum large.json
mkdir comparison
for app in minibum next qwik svelte; do ln -s "../$app" "comparison/$app"; done
(cd comparison && node ../run.mjs && python3 ../summarize.py)
```

Run `python3 stats.py` in this report directory to recompute the paired
and active-use medians. The original comparison ran in a clean directory
without pre-existing results. The commands use a separate comparison
directory to preserve historical samples.

## Final checks

On December 17, 2026, `npm test` passed all 12 runtime tests and the
build, type and package checks above passed. A fresh compiler checkout
at d019512 with the local runtime installed passed all 427 tests via
`npm run test:ci`, then `npm run build`, `npm run build:routes` and
`npm run build:tasks`. Repacking after rebuilding produced the same bytes.

The starter passed `npm ci` and `npm run build` in the original folder
and a clean staged copy. From the compiler repository,
`node benchmarks/ssr/check-starter.mjs /path/to/clean-starter` passed
development and production checks including the early click, append,
refresh, storage, Back and DOM identity. The working copy's saved-count
example was checked separately as described above. No npm publication.
