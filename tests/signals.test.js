import test from 'node:test';
import assert from 'node:assert/strict';
import { $signal, $computed } from '../src/signal/Signal_instance.js';
const flush = () => new Promise(resolve => queueMicrotask(resolve));
test('derived subscriptions release upstream and refresh on reuse', async () => {
  const source=$signal(1); let active=0;
  const bind=source.bind.bind(source);
  source.bind=fn=>{active++; const stop=bind(fn); return ()=>{active--;stop();};};
  const derived=source.derived(v=>v*2);
  assert.equal(active,0);
  const values=[]; const stop=derived.bind(v=>values.push(v));
  const stopOther=derived.bind(()=>{});
  assert.equal(active,1);
  source.value=2; await flush(); assert.equal(values.at(-1),4);
  stop(); assert.equal(active,1); stopOther(); assert.equal(active,0);
  source.value=3; await flush(); assert.equal(derived.value,6);
  const stopAgain=derived.bind(v=>values.push(v));
  assert.equal(values.at(-1),6); source.value=4; await flush();
  assert.equal(values.at(-1),8); stopAgain(); assert.equal(active,0);
});
test('computed chains refresh while unobserved and propagate while observed', async () => {
  const a=$signal(1), b=$signal(2), sum=$computed((x,y)=>x+y,[a,b]), doubled=sum.derived(v=>v*2);
  a.value=3; await flush(); assert.equal(doubled.value,10);
  const values=[]; const stop=doubled.bind(v=>values.push(v));
  b.value=4; await flush(); assert.equal(values.at(-1),14);
  stop(); a.value=5; await flush(); assert.equal(doubled.value,18);
});
