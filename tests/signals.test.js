import test from "node:test";
import assert from "node:assert/strict";
import { $signal, $computed } from "../src/signal/Signal_instance.js";
const flush = () => new Promise((resolve) => queueMicrotask(resolve));
test("derived subscriptions release upstream and refresh on reuse", async () => {
  const source = $signal(1);
  let active = 0;
  const bind = source.bind.bind(source);
  source.bind = (fn) => {
    active++;
    const stop = bind(fn);
    return () => {
      active--;
      stop();
    };
  };
  const derived = source.derived((v) => v * 2);
  assert.equal(active, 0);
  const values = [];
  const stop = derived.bind((v) => values.push(v));
  const stopOther = derived.bind(() => {});
  assert.equal(active, 1);
  source.value = 2;
  await flush();
  assert.equal(values.at(-1), 4);
  stop();
  assert.equal(active, 1);
  stopOther();
  assert.equal(active, 0);
  source.value = 3;
  await flush();
  assert.equal(derived.value, 6);
  const stopAgain = derived.bind((v) => values.push(v));
  assert.equal(values.at(-1), 6);
  source.value = 4;
  await flush();
  assert.equal(values.at(-1), 8);
  stopAgain();
  assert.equal(active, 0);
});
test("computed chains refresh while unobserved and propagate while observed", async () => {
  const a = $signal(1),
    b = $signal(2),
    sum = $computed((x, y) => x + y, [a, b]),
    doubled = sum.derived((v) => v * 2);
  a.value = 3;
  await flush();
  assert.equal(doubled.value, 10);
  const values = [];
  const stop = doubled.bind((v) => values.push(v));
  b.value = 4;
  await flush();
  assert.equal(values.at(-1), 14);
  stop();
  a.value = 5;
  await flush();
  assert.equal(doubled.value, 18);
});

test("a subscribed diamond reads synchronously while notifications stay batched", async () => {
  const count = $signal(0);
  const twice = count.derived((n) => n * 2);
  const sum = $computed((a, b) => a + b, [count, twice]);
  const values = [],
    doubles = [];
  const stop = sum.bind((v) => values.push(v));
  const unbind = twice.bind((v) => doubles.push(v));
  count.value = 5;
  assert.equal(sum.value, 15);
  assert.equal(twice.value, 10);
  count.value++;
  assert.equal(sum.value, 18);
  assert.deepEqual(values, [0]);
  assert.deepEqual(doubles, [0]);
  await flush();
  assert.deepEqual(values, [0, 18]);
  assert.deepEqual(doubles, [0, 12]);
  stop();
  count.value = 7;
  assert.equal(sum.value, 21);
  unbind();
});

test("reads before delivery do not swallow updates or repeat a computation", async () => {
  const n = $signal(0);
  let calls = 0;
  const parity = n.derived((v) => {
    calls++;
    return v % 2;
  });
  const values = [];
  const stop = parity.bind((v) => values.push(v));
  calls = 0;
  n.value = 2;
  n.value = 3;
  assert.equal(calls, 0);
  assert.equal(parity.value, 1);
  assert.equal(parity.value, 1);
  await flush();
  assert.equal(calls, 1);
  n.value = 5;
  await flush();
  assert.deepEqual(values, [0, 1]);
  stop();
});

test("reads from a source observer see the whole chain before downstream delivery", async () => {
  const n = $signal(1);
  const chain = n.derived((x) => x * 2).derived((x) => x + 1);
  const seen = [];
  const off = n.bind(() => seen.push(chain.value));
  const stop = chain.bind(() => {});
  n.value = 4;
  await flush();
  assert.deepEqual(seen, [3, 9]);
  stop();
  off();
});

test("unbound computed reads a bound dependency immediately after restore", async () => {
  const count = $signal(0);
  const twice = count.derived((n) => n * 2);
  const sum = $computed((a, b) => a + b, [count, twice]);
  const values = [];
  const stop = twice.bind((value) => values.push(value));
  count.value = 5;
  assert.deepEqual([count.value, twice.value, sum.value], [5, 10, 15]);
  assert.deepEqual(values, [0]);
  await flush();
  assert.deepEqual(values, [0, 10]);
  stop();
});

test("duplicate inputs and multiple writes propagate the final value once", async () => {
  const a = $signal(1),
    b = $signal(2);
  const sum = $computed((x, y, z) => x + y + z, [a, b, a]);
  const values = [];
  const stop = sum.bind((v) => values.push(v));
  b.value = 10;
  assert.equal(sum.value, 12);
  a.value = 2;
  await flush();
  assert.deepEqual(values, [4, 14]);
  stop();
  a.value = 3;
  assert.equal(sum.value, 16);
});

test("unchanged intermediate value does not block the next update", async () => {
  const n = $signal(0);
  const label = n.derived((x) => x % 2).derived((x) => (x ? "odd" : "even"));
  const values = [];
  const stop = label.bind((v) => values.push(v));
  n.value = 2;
  await flush();
  n.value = 3;
  assert.equal(label.value, "odd");
  await flush();
  assert.deepEqual(values, ["even", "odd"]);
  stop();
});
