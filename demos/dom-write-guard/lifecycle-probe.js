import Release from './vendor/release.js';
import Current from './vendor/minibum.wrapper.js';

const button = document.querySelector('#probe');
const output = document.querySelector('#output');
const wait = () => new Promise(resolve => setTimeout(resolve, 200));
const format = number => (number * 100).toFixed(1) + '%';

async function probe() {
  button.disabled = true;
  const records = [];
  const owners = [];
  const pairs = ['normal', 'tall'].map(id => document.getElementById(id));
  const mounted = new Map();
  const height = document.documentElement.clientHeight;
  try {
    window.scrollTo(0, 0);
    for (const pair of pairs) {
      for (const [version, library] of [['release', Release], ['current', Current]]) {
        const node = pair.querySelector('[data-' + version + ']');
        mounted.set(node, 0);
        owners.push(library.$(node, { onMount: () => { mounted.set(node, mounted.get(node) + 1); } }));
      }
    }
    await wait();

    async function position(pair, fraction, expectedRelease, expectedCurrent) {
      const target = pair.querySelector('[data-current]');
      const rect = target.getBoundingClientRect();
      const visibleHeight = Math.min(rect.height, height) * fraction;
      window.scrollTo(0, window.scrollY + rect.top - height + visibleHeight);
      await wait();
      const current = target.getBoundingClientRect();
      const overlapHeight = Math.max(0, Math.min(height, current.bottom) - Math.max(0, current.top));
      const targetRatio = overlapHeight / current.height;
      const cappedRatio = overlapHeight / Math.min(current.height, height);
      const releaseMounts = mounted.get(pair.querySelector('[data-release]'));
      const currentMounts = mounted.get(target);
      records.push(`${pair.id} at ${format(fraction)} available: element ${format(targetRatio)}, capped ${format(cappedRatio)}, release mounts ${releaseMounts}, updated mounts ${currentMounts}`);
      output.textContent = records.join('\n');
      if (releaseMounts !== expectedRelease || currentMounts !== expectedCurrent)
        throw new Error('Unexpected lifecycle count for ' + pair.id);
    }

    await position(pairs[0], 0.2, 0, 0);
    await position(pairs[0], 0.85, 0, 1);
    await position(pairs[0], 1, 1, 1);
    await position(pairs[1], 0.2, 0, 0);
    await position(pairs[1], 0.85, 0, 1);
    await position(pairs[1], 1, 0, 1);
    output.textContent = records.join('\n') + '\nPASS — both normal and tall elements mount once sufficient area is visible.';
  } catch (error) {
    output.textContent = records.join('\n') + '\nFAIL — ' + error.message;
  } finally {
    owners.forEach(owner => owner.disposeBindings());
    button.disabled = false;
  }
}
button.addEventListener('click', probe);
