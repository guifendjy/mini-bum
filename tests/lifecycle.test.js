import test from "node:test";
import assert from "node:assert/strict";
import { mountThreshold } from "../src/core/utils/LIFE_CYCLE_REGISTRY.js";

const viewport = { width: 1000, height: 800 };

test("ordinary and oversized targets require 80% of their achievable area", () => {
  assert.equal(mountThreshold({ width: 400, height: 200 }, viewport), 0.8);
  assert.ok(Math.abs(mountThreshold({ width: 400, height: 2000 }, viewport) - 0.32) < 1e-12);
  assert.equal(mountThreshold({ width: 2000, height: 400 }, viewport), 0.4);
  assert.equal(mountThreshold({ width: 2000, height: 1600 }, viewport), 0.2);
  assert.equal(mountThreshold({ width: 0, height: 400 }, viewport), null);
  assert.equal(mountThreshold({ width: 400, height: 400 }, { width: 0, height: 800 }), null);
});

test("pooled visibility accepts earlier frame times but ignores entries from prior registrations", async (t) => {
  const { default: registry } = await import("../src/core/utils/LIFE_CYCLE_REGISTRY.js");
  const pool = { ...registry, groups: new Map(), registry: new WeakMap(), viewport };
  class Observer {
    pending = [];
    constructor(deliver) { this.deliver = deliver; }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() { return this.pending.splice(0); }
  }
  globalThis.IntersectionObserver = Observer;
  t.after(() => { delete globalThis.IntersectionObserver; });
  function watch() {
    const element = { isConnected: true };
    const record = { element, replayOnVisible: true, onMount: t.mock.fn() };
    pool.registry.set(element, record);
    pool.observe(record, 0.8);
    return record;
  }
  const entry = ({element}) => ({
    target: element, time: 0, boundingClientRect: viewport,
    intersectionRect: viewport, isIntersecting: true, intersectionRatio: 1,
  });
  const first = watch(), peer = watch();
  const observer = first.group.observer;
  observer.pending.push(entry(first), entry(peer));
  pool.unobserve(first);
  pool.observe(first, 0.8);
  await Promise.resolve();
  assert.equal(first.onMount.mock.callCount(), 0);
  assert.equal(peer.onMount.mock.callCount(), 1);
  observer.deliver([entry(first)]);
  assert.equal(first.onMount.mock.callCount(), 1);

  // A hook can re-register a peer while the same native batch is delivered.
  const trigger = watch(), moved = watch();
  trigger.onMount = () => {
    pool.unobserve(moved);
    pool.observe(moved, 0.8);
  };
  observer.deliver([entry(trigger), entry(moved)]);
  assert.equal(moved.onMount.mock.callCount(), 0);
  observer.deliver([entry(moved)]);
  assert.equal(moved.onMount.mock.callCount(), 1);
});
