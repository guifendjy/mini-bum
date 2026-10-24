import test from 'node:test';
import assert from 'node:assert/strict';
import Diff from '../src/core/utils/diffing.js';
const engine = new Diff();
const entries = items => engine.createEntries(items, item => item.id);

test('unique identity keys survive reorder, distinguish types, and accept falsy IDs', () => {
  const old = entries([{id: 0}, {id: ''}, {id: '0'}, {id: 'a@1'}]);
  const next = entries(old.map(e => e.item).reverse());
  assert.deepEqual(next.map(e => e.entryKey), old.map(e => e.entryKey).reverse());
  assert.equal(new Set(next.map(e => e.entryKey)).size, 4);
  const {changes, nextEntries} = engine.diff(old, next);
  assert.equal(nextEntries, next);
  assert.ok([...changes.values()].every(c => ['keep', 'move'].includes(c.type)));
});
test('duplicates match by occurrence, not reference', () => {
  const a = {id:'x'}, b = {id:'x'};
  const old = entries([a,b]);
  const next = entries([b]);
  assert.equal(next[0].entryKey, old[0].entryKey);
  assert.equal(engine.diff(old,next).changes.get(old[1].entryKey).type, 'remove');
});
test('explicit snapshots seed existing items without hidden history', () => {
  const old = entries([{id:1}]);
  assert.equal(engine.diff(old, old).changes.get(old[0].entryKey).type,'keep');
  assert.equal(engine.diff([], old).changes.get(old[0].entryKey).type,'add');
  assert.equal(engine.diff(old, []).changes.get(old[0].entryKey).type,'remove');
});
test('invalid keys fail rather than silently sharing an undefined identity', () => {
  for (const id of [undefined, null, {}, NaN, Infinity]) assert.throws(() => entries([{id}]), TypeError);
});
