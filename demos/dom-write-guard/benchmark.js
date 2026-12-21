import Release, { $signal as releaseSignal, $computed as releaseComputed } from './vendor/release.js';
import Guarded, { $signal as guardedSignal, $computed as guardedComputed } from './vendor/minibum.wrapper.js';

const root = document.querySelector('#workbench');
const status = document.querySelector('#status');
const results = document.querySelector('#results');
const verification = document.querySelector('#verification');
const run = document.querySelector('#run');
const ROWS = 200;
const TRIALS = 5;
const UPDATES = 16;
const versions = [
  { name: '2.3.1', E: Release, signal: releaseSignal, computed: releaseComputed },
  { name: 'guarded', E: Guarded, signal: guardedSignal, computed: guardedComputed },
];

const initialOrders = () => Array.from({ length: ROWS }, (_, i) => ({
  id: i + 1,
  customer: ['Acme', 'River', 'West', 'North'][i % 4] + ' ' + (i + 1),
  total: 25 + i * 3,
  status: i % 4 === 0 ? 'Packed' : 'Pending',
  priority: i % 7 === 0,
  revision: 0,
}));
const price = total => '$' + total.toFixed(2);
const color = state => state === 'Packed' ? '#a6e3aa' : '#f8cf8d';
const nextStatus = state => state === 'Packed' ? 'Pending' : 'Packed';

// Pre-render the server response before MiniBum ever sees it.
function markup(orders) {
  return `<h2>Orders</h2><div class="orders"><table>
    <thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Status</th><th></th></tr></thead>
    <tbody>${orders.map(order => `<tr data-id="${order.id}">
      <td>${order.id}</td><td>${order.customer}</td><td>${price(order.total)}</td>
      <td>${order.status}</td><td><button class="order-action">Details</button></td>
    </tr>`).join('')}</tbody>
  </table></div><section class="detail"><h3>Order details</h3>
    <p data-detail-name></p><p data-detail-total></p><p data-detail-status></p>
    <label>Dispatch note <input value=""></label></section>
    <p class="empty">Select an order to see details.</p>`;
}

const workloads = [
  { name: 'Metadata-only poll', change: (orders, step) =>
    orders.map(order => ({ ...order, revision: step })) },
  { name: 'Full poll, 5 status changes', change: (orders, step) =>
    orders.map((order, i) => ({ ...order, revision: step,
      status: (i + step) % 40 === 0 ? nextStatus(order.status) : order.status })) },
  { name: 'Full poll, 5 changes (projected)', projected: true, change: (orders, step) =>
    orders.map((order, i) => ({ ...order, revision: step,
      status: (i + step) % 40 === 0 ? nextStatus(order.status) : order.status })) },
  { name: 'Edit one order', change: (orders, step) =>
    orders.map((order, i) => i === (step % 5) ? { ...order, total: order.total + 1 } : order) },
  { name: 'All totals change', change: orders =>
    orders.map(order => ({ ...order, total: order.total + 1 })) },
  { name: 'Direct bindings, all totals change', direct: true, change: orders =>
    orders.map(order => ({ ...order, total: order.total + 1 })) },
  { name: 'Open/close details', conditional: true, change: orders => orders },
];

// Microtask delivery can enqueue the list and conditional reconciliation.
async function flush() {
  for (let i = 0; i < 4; i++) await Promise.resolve();
}

function mount({ E, signal, computed }, workload) {
  const initial = initialOrders();
  root.innerHTML = markup(initial);
  const parent = root.querySelector('tbody');
  const orders = signal(initial);
  const selected = signal(1);
  const detailNode = root.querySelector('.detail');
  const emptyNode = root.querySelector('.empty');
  const editor = detailNode.querySelector('input');
  const original = [...parent.rows];
  let lastClicked = null;
  let adopted = 0;
  // Stable view objects keep metadata-only updates out of list reconciliation.
  const previous = new Map();
  const rows = workload.direct ? signal(initial) :
    workload.projected ? orders.derived(items => items.map(order => {
    const old = previous.get(order.id);
    if (old && old.customer === order.customer && old.total === order.total &&
        old.status === order.status && old.priority === order.priority) return old;
    const view = { id: order.id, customer: order.customer, total: order.total,
      status: order.status, priority: order.priority };
    previous.set(order.id, view);
    return view;
  })) : orders;
  // This workload keeps list membership stable and subscribes each total cell
  // directly to its own derived value. Every one of those bindings changes.
  const totals = new Map(workload.direct ? initial.map((order, index) =>
    [order.id, orders.derived(items => price(items[index].total))]) : []);
  function rowProps(order) {
    return {
      'data-id': order.id,
      title: 'Order ' + order.id,
      class: { priority: order.priority },
      $descendants: {
        'td:nth-child(1)': { textContent: order.id },
        'td:nth-child(2)': { textContent: order.customer },
        'td:nth-child(3)': { textContent: totals.get(order.id) ?? price(order.total) },
        'td:nth-child(4)': { textContent: order.status, style: { color: color(order.status) } },
        button: { onclick: () => { lastClicked = workload.direct ? orders.value[order.id - 1].total : order.total; selected.value = order.id; } },
      },
    };
  }
  // Both callbacks use the same row props. Existing rows retain their nodes.
  const list = E.list.adopt(rows, {
    nodes: parent.querySelectorAll('tr'),
    nodeKey: node => Number(node.dataset.id),
    key: order => order.id,
    parent,
    adopt: (node, order) => { adopted++; return E.$(node, rowProps(order)); },
    render: order => E.tr({
      ...rowProps(order),
      children: [E.td(), E.td(), E.td(), E.td(),
        E.td(E.button({ class: 'order-action', children: 'Details' }))],
    }),
  }).render();

  const current = E.$(detailNode, {
    $descendants: {
      '[data-detail-name]': { textContent: computed((items, id) => items.find(order => order.id === id)?.customer ?? '', [orders, selected]) },
      '[data-detail-total]': { textContent: computed((items, id) => price(items.find(order => order.id === id)?.total ?? 0), [orders, selected]) },
      '[data-detail-status]': { textContent: computed((items, id) => items.find(order => order.id === id)?.status ?? '', [orders, selected]) },
    },
  });
  // A retained conditional preserves the editor and its draft during toggling.
  const visible = selected.derived(id => id !== 0);
  const conditional = E.cond.adopt(visible, { node: current, fallback: emptyNode }).render();
  editor.value = 'Keep this dispatch note';

  return {
    detailNode,
    emptyNode,
    update(step) {
      if (workload.conditional) selected.value = step % 2 === 0 ? 1 : 0;
      else orders.value = workload.change(orders.value, step);
    },
    verify() {
      if (adopted !== ROWS || parent.rows.length !== ROWS || editor.value !== 'Keep this dispatch note')
        throw new Error('Adoption count, row count or retained draft changed.');
      const expected = orders.value;
      for (let i = 0; i < expected.length; i++) {
        const order = expected[i], row = parent.rows[i];
        if (row !== original[i] || row.dataset.id !== String(order.id) ||
            row.cells[1].textContent !== order.customer ||
            row.cells[2].textContent !== price(order.total) ||
            row.cells[3].textContent !== order.status ||
            row.classList.contains('priority') !== order.priority)
          throw new Error('Row identity or visible data mismatch: ' + order.id);
      }
      if (detailNode.isConnected !== (selected.value !== 0) ||
          emptyNode.isConnected !== (selected.value === 0))
        throw new Error('Conditional branch mismatch.');
      const order = expected.find(item => item.id === selected.value);
      if (order && (detailNode.querySelector('[data-detail-name]').textContent !== order.customer ||
          detailNode.querySelector('[data-detail-total]').textContent !== price(order.total) ||
          detailNode.querySelector('[data-detail-status]').textContent !== order.status))
        throw new Error('Detail content is stale.');
    },
    async verifyClick() {
      parent.rows[0].querySelector('button').click();
      await flush();
      if (lastClicked !== orders.value[0].total || !detailNode.isConnected || editor.value !== 'Keep this dispatch note')
        throw new Error('Click result: ' + lastClicked + ' expected ' + orders.value[0].total + ', details connected ' + detailNode.isConnected + ', draft ' + editor.value);
    },
    destroy() { conditional.destroy(); list.destroy(); root.replaceChildren(); },
  };
}

async function sample(version, workload, observe) {
  const trial = mount(version, workload);
  let observer, records = 0;
  try {
    await flush();
    for (let step = 1; step <= 4; step++) {
      trial.update(step);
      await flush();
      void root.offsetHeight;
    }
    if (observe) {
      // Include disconnected retained branches by observing their own roots.
      observer = new MutationObserver(batch => { records += batch.length; });
      const options = { subtree: true, childList: true, attributes: true, characterData: true };
      observer.observe(root, options);
      observer.observe(trial.detailNode, options);
      observer.observe(trial.emptyNode, options);
    }
    const start = performance.now();
    for (let step = 5; step < 5 + UPDATES; step++) {
      trial.update(step);
      await flush();
      void root.offsetHeight;
      if (observe) trial.verify();
    }
    const elapsed = performance.now() - start;
    if (observer) { records += observer.takeRecords().length; observer.disconnect(); }
    trial.verify();
    await trial.verifyClick();
    return observe ? records / UPDATES : elapsed / UPDATES;
  } finally {
    observer?.disconnect();
    trial.destroy();
    await flush();
  }
}

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const nextTask = () => new Promise(resolve => setTimeout(resolve, 0));
const fmt = n => n.toFixed(3);

async function benchmark() {
  run.disabled = true;
  results.replaceChildren();
  verification.textContent = '';
  const report = [];
  try {
    for (const workload of workloads) {
      const samples = [[], []];
      for (let trial = 0; trial < TRIALS; trial++) {
        for (const index of trial % 2 ? [1, 0] : [0, 1]) {
          status.textContent = workload.name + ' · trial ' + (trial + 1) + '/' + TRIALS + ' · ' + versions[index].name;
          await nextTask();
          samples[index].push(await sample(versions[index], workload, false));
        }
      }
      const mutations = [];
      for (const version of versions) mutations.push(await sample(version, workload, true));
      const times = samples.map(median);
      const percent = (times[1] / times[0] - 1) * 100;
      const row = document.createElement('tr');
      for (const value of [workload.name, ...times.map(fmt), percent.toFixed(1) + '%', ...mutations.map(n => n.toFixed(1))]) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      }
      results.append(row);
      report.push(workload.name + '\n  samples (ms/update) ' + samples.map(list => list.map(fmt).join(', ')).join(' | '));
    }
    status.textContent = 'Complete. All trials verified row identity, data, current event closures and retained editor state.';
    verification.textContent = report.join('\n') + '\n\nPASS — all ' + (workloads.length * versions.length * (TRIALS + 1)) + ' trials (including mutation passes).';
  } catch (error) {
    status.textContent = 'Failed: ' + error.message;
    verification.textContent = error.stack;
    console.error(error);
  } finally {
    run.disabled = false;
  }
}
run.addEventListener('click', benchmark);
