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
