const suffix = new URLSearchParams(location.search).has("min") ? ".min.js" : ".js";
const bundled = new URLSearchParams(location.search).has("bundles");
const { Element, ListElement, ConditionalElement, Fragment, $signal } = await import(
  bundled ? "../dist/minibum.core" + suffix : "../src/core/index.js"
);
const { default: E, $signal: wrapperSignal } = await import(
  bundled ? "../dist/minibum.wrapper" + suffix : "../src/wrapper/index.js"
);

const results = document.querySelector("#results");
const lines = [];
let failures = 0;
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const settle = () => sleep(150);
const viewport = () => ({
  width: document.documentElement.clientWidth,
  height: document.documentElement.clientHeight,
});

async function until(condition, message) {
  const deadline = performance.now() + 2500;
  while (!condition() && performance.now() < deadline) await sleep(20);
  assert(condition(), message);
}

async function test(name, fn) {
  const host = document.createElement("div");
  const cleanup = [];
  document.body.append(host);
  try {
    await fn(host, value => { cleanup.push(value); return value; });
    lines.push("PASS " + name);
  } catch (error) {
    failures++;
    lines.push("FAIL " + name + ": " + error.message + "\n" + error.stack);
  } finally {
    for (const owner of cleanup.reverse()) owner.destroy();
    host.remove();
    await sleep(0);
    results.textContent = lines.join("\n");
  }
}

function positioned(host, width, height, left, top) {
  const node = document.createElement("div");
  Object.assign(node.style, { position: "fixed", width: width + "px", height: height + "px",
    left: left + "px", top: top + "px", background: "#abcdef" });
  host.append(node);
  return node;
}

function counter(replayOnVisible = false) {
  const counts = { mounts: 0, cleanups: 0 };
  return { counts, props: { replayOnVisible, onMount: () => {
    counts.mounts++;
    return () => { counts.cleanups++; };
  } } };
}

await test("ordinary element mounts at 80% during gradual entry and only once", async (host, own) => {
  const { height } = viewport();
  const node = positioned(host, 100, 100, 12, height - 20);
  const { counts, props } = counter();
  const owner = own(new Element(node, props).render());
  await settle();
  assert(counts.mounts === 0, "mounted at 20%");
  node.style.top = height - 80 + "px";
  await until(() => counts.mounts === 1, "did not mount at 80%");
  node.style.top = height * 2 + "px";
  await settle();
  assert(counts.cleanups === 0, "once-only hook cleaned up when offscreen");
  node.style.top = "0px";
  await settle();
  assert(counts.mounts === 1, "once-only hook replayed");
  owner.destroy();
  assert(counts.cleanups === 1, "destroy did not clean up");
});

await test("tall adopted element mounts after filling 80% of the viewport", async (host, own) => {
  const { height } = viewport();
  const node = positioned(host, 100, height * 2.5, 12, height * 0.8);
  const { counts, props } = counter();
  own(E.$(node, props));
  await settle();
  assert(counts.mounts === 0, "mounted with only 20% of viewport visible");
  node.style.top = height * 0.25 + "px";
  await settle();
  assert(counts.mounts === 0, "mounted below 80% of available area");
  node.style.top = height * 0.15 + "px";
  await until(() => counts.mounts === 1, "oversized element never mounted");
});

await test("wide element must fill the available horizontal area", async (host, own) => {
  const { width } = viewport();
  const node = positioned(host, width * 2.5, 80, width * 0.6, 12);
  const { counts, props } = counter();
  own(new Element(node, props).render());
  await settle();
  assert(counts.mounts === 0, "wide element mounted with 40% available width");
  node.style.left = width * 0.15 + "px";
  await until(() => counts.mounts === 1, "wide element failed to mount");
});

await test("zero-area targets wait for real visible size", async (host, own) => {
  const node = positioned(host, 0, 0, 10, 10);
  const { counts, props } = counter();
  own(E.$(node, props));
  await settle();
  assert(counts.mounts === 0, "zero-area node mounted");
  node.style.width = "50px";
  node.style.height = "50px";
  await until(() => counts.mounts === 1, "positive-area target did not mount");
});

await test("resize from ordinary to tall recomputes the observer threshold", async (host, own) => {
  const { height } = viewport();
  const node = positioned(host, 100, height / 2, 10, -height * 0.35);
  const { counts, props } = counter();
  own(E.$(node, props));
  await settle();
  assert(counts.mounts === 0, "ordinary target mounted while clipped");
  node.style.height = height * 2.5 + "px";
  await until(() => counts.mounts === 1, "target resize left the old threshold active");
});

await test("viewport resize updates the achievable area of an unchanged target", async host => {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;left:0;top:0;width:200px;height:400px;border:0";
  frame.src = "./lifecycle-frame.html" + location.search;
  host.append(frame);
  const mounts = () => frame.contentDocument?.body?.dataset.mounts;
  await until(() => mounts() === "0", "viewport fixture did not initialize");
  await settle();
  assert(mounts() === "0", "partially visible target mounted too soon");
  frame.style.height = "150px";
  await until(() => mounts() === "1", "viewport resize left the old threshold active");
});

await test("replay cancels pending exit on partial reentry, then remounts at the threshold", async (host, own) => {
  const { height } = viewport();
  const node = positioned(host, 100, 100, 10, 0);
  const { counts, props } = counter(true);
  const owner = own(E.$(node, props));
  await until(() => counts.mounts === 1, "initial mount missing");
  let exited = false;
  const witness = new IntersectionObserver(entries => {
    exited = !entries[entries.length - 1].isIntersecting;
  });
  witness.observe(node);
  try {
    node.style.top = height * 2 + "px";
    await until(() => exited, "test node did not exit");
    // Reenter by 20 pixels, below the mounting threshold.
    node.style.top = height - 20 + "px";
    await until(() => !exited, "test node did not reenter");
    await settle();
    assert(counts.mounts === 1 && counts.cleanups === 0, "stale exit timer cleaned up a visible node");
    node.style.top = height * 2 + "px";
    await until(() => counts.cleanups === 1, "complete exit did not clean up");
    node.style.top = height - 20 + "px";
    await settle();
    assert(counts.mounts === 1, "replayed before reaching the visibility threshold");
    node.style.top = "0px";
    await until(() => counts.mounts === 2, "replay did not mount again");
    owner.destroy();
    await settle();
    assert(counts.cleanups === 2, "destroy leaked or repeated replay cleanup");
  } finally { witness.disconnect(); }
});

await test("destruction during a pending visibility exit cleans up once", async (host, own) => {
  const node = positioned(host, 60, 60, 10, 10);
  const { counts, props } = counter(true);
  const owner = own(E.$(node, props));
  await until(() => counts.mounts === 1, "initial mount missing");
  let exited = false;
  const witness = new IntersectionObserver(entries => {
    exited = !entries[entries.length - 1].isIntersecting;
  });
  witness.observe(node);
  try {
    node.style.top = viewport().height * 2 + "px";
    await until(() => exited, "test node did not exit");
    owner.destroy();
    await settle();
    assert(counts.cleanups === 1, "pending timer repeated cleanup after destroy");
  } finally { witness.disconnect(); }
});

await test("removing an ancestor cleans up separately adopted descendants", async (host, own) => {
  const node = positioned(host, 60, 60, 10, 10);
  const { counts, props } = counter();
  const owner = own(E.$(node, props));
  await until(() => counts.mounts === 1, "initial mount missing");
  host.remove();
  await until(() => counts.cleanups === 1, "ancestor removal did not clean up");
  owner.destroy();
  assert(counts.cleanups === 1, "cleanup ran twice");
});

await test("keyed list moves preserve mounted node and descendant hooks", async (host, own) => {
  host.style.cssText = "position:fixed;left:0;top:0";
  host.innerHTML = "<div data-id='1'><span>First</span></div><div data-id='2'><span>Second</span></div>";
  const rows = [...host.children];
  const rootCounts = counter(true), childCounts = counter(true);
  const source = $signal([{ id: 1 }, { id: 2 }]);
  const rowProps = item => ({ ...rootCounts.props, title: item.id, $descendants: { span: childCounts.props } });
  const list = own(ListElement.adopt(source, {
    key: item => item.id, nodes: rows, nodeKey: node => Number(node.dataset.id),
    adopt: (node, item) => new Element(node, rowProps(item)),
    render: item => new Element("div", rowProps(item), new Element("span", {}, "New")),
  }).render());
  await until(() => rootCounts.counts.mounts === 2 && childCounts.counts.mounts === 2, "list hooks did not mount");
  source.value = [{ id: 2 }, { id: 1 }];
  await settle();
  assert(host.children[0] === rows[1] && host.children[1] === rows[0], "row identity changed");
  assert(rootCounts.counts.cleanups === 0 && childCounts.counts.cleanups === 0 &&
    rootCounts.counts.mounts === 2 && childCounts.counts.mounts === 2, "keyed move replayed hooks");
  list.destroy();
  assert(rootCounts.counts.cleanups === 2 && childCounts.counts.cleanups === 2, "list destruction leaked hooks");
});

await test("retained conditional replays opted-in hooks and preserves once-only hooks", async (host, own) => {
  const node = positioned(host, 120, 60, 10, 10);
  node.innerHTML = "<span>Detail</span>";
  const once = counter(), replay = counter(true);
  const visible = wrapperSignal(false);
  const owner = E.$(node, { ...once.props, $descendants: { span: replay.props } });
  const conditional = own(E.cond.adopt(visible, { node: owner, parent: host }).render());
  await settle();
  assert(once.counts.mounts === 0 && replay.counts.mounts === 0 && !node.isConnected, "initially hidden branch mounted");
  visible.value = true;
  await until(() => once.counts.mounts === 1 && replay.counts.mounts === 1, "retained hooks did not first mount");
  visible.value = false;
  await until(() => once.counts.cleanups === 1 && replay.counts.cleanups === 1, "detachment did not clean up");
  visible.value = true;
  await until(() => replay.counts.mounts === 2, "retained hook did not replay");
  assert(once.counts.mounts === 1 && node.isConnected, "once-only hook replayed or node replaced");
  visible.value = false;
  await until(() => replay.counts.cleanups === 2, "second detachment leaked cleanup");
  conditional.destroy();
  assert(once.counts.cleanups === 1 && replay.counts.cleanups === 2, "hidden destruction repeated cleanup");
});

await test("retained fragment restores all hooks across hide/show", async (host, own) => {
  const a = positioned(host, 50, 50, 10, 10), b = positioned(host, 50, 50, 70, 10);
  const counts = counter(true);
  const fragment = new Fragment([new Element(a, counts.props), new Element(b, counts.props)]);
  const visible = $signal(true);
  const conditional = own(ConditionalElement.adopt(visible, { node: fragment, parent: host }).render());
  await until(() => counts.counts.mounts === 2, "fragment hooks did not mount");
  visible.value = false;
  await until(() => counts.counts.cleanups === 2, "fragment detachment did not clean up");
  visible.value = true;
  await until(() => counts.counts.mounts === 4, "fragment hooks did not replay");
  assert(a.isConnected && b.isConnected, "fragment nodes were not restored");
  conditional.destroy();
  assert(counts.counts.cleanups === 4, "fragment disposal leaked cleanup");
});

await test("initial active fragment adoption preserves already mounted hooks", async (host, own) => {
  const a = positioned(host, 50, 50, 10, 10), b = positioned(host, 50, 50, 70, 10);
  const once = counter(), replay = counter(true);
  const first = own(new Element(a, once.props).render());
  const second = own(new Element(b, replay.props).render());
  await until(() => once.counts.mounts === 1 && replay.counts.mounts === 1, "initial hooks did not mount");
  const fragment = new Fragment([first, second]);
  const visible = $signal(true);
  const conditional = own(ConditionalElement.adopt(visible, { node: fragment, parent: host }).render());
  await settle();
  assert(once.counts.cleanups === 0 && replay.counts.cleanups === 0 &&
    once.counts.mounts === 1 && replay.counts.mounts === 1, "initial fragment move interrupted mounted hooks");
  visible.value = false;
  await until(() => once.counts.cleanups === 1 && replay.counts.cleanups === 1, "later detachment missed cleanup");
  visible.value = true;
  await until(() => replay.counts.mounts === 2, "replay was lost after initial fragment adoption");
  assert(once.counts.mounts === 1, "once-only hook was repeated");
  conditional.destroy();
});

await test("nested retained branches can toggle while their ancestor is detached", async (host, own) => {
  const outerNode = positioned(host, 150, 80, 10, 10);
  const innerNode = document.createElement("span");
  innerNode.textContent = "Nested details";
  outerNode.append(innerNode);
  const { counts, props } = counter(true);
  const innerVisible = wrapperSignal(true);
  const inner = own(E.cond.adopt(innerVisible, { node: E.$(innerNode, props), parent: outerNode }).render());
  const outerVisible = wrapperSignal(true);
  const outer = own(E.cond.adopt(outerVisible, { node: outerNode, parent: host }).render());
  await until(() => counts.mounts === 1, "initial nested mount missing");
  outerVisible.value = false;
  await until(() => counts.cleanups === 1, "ancestor hide did not clean up");
  innerVisible.value = false;
  await sleep(0);
  innerVisible.value = true;
  await settle();
  assert(counts.mounts === 1 && !innerNode.isConnected, "nested hook replayed in a detached ancestor");
  outerVisible.value = true;
  await until(() => counts.mounts === 2, "nested hook did not replay when ancestor returned");
  inner.destroy();
  outer.destroy();
  assert(counts.cleanups === 2, "nested branch disposal leaked cleanup");
});

await test("disposing during onMount runs the returned cleanup exactly once", async (host, own) => {
  const node = positioned(host, 60, 60, 10, 10);
  let cleanups = 0, owner;
  owner = own(E.$(node, { onMount() {
    owner.destroy();
    return () => { cleanups++; };
  } }));
  await until(() => cleanups === 1, "cleanup returned after disposal was lost");
  await settle();
  assert(cleanups === 1 && !node.isConnected, "cleanup was repeated or node remained");
});

results.textContent = lines.join("\n") + "\n" + (lines.length - failures) + "/" + lines.length + " passed";
document.title = failures ? "FAIL lifecycle tests" : "PASS lifecycle tests";
