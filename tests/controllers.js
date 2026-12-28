const suffix = new URLSearchParams(location.search).has("min") ? ".min.js" : ".js";
const bundled = new URLSearchParams(location.search).has('bundles');
const { Element, Fragment, ListElement, ConditionalElement, $signal } = await import(bundled ? '../dist/minibum.core' + suffix : '../src/core/index.js');
const { default: E, $signal: wrapperSignal, $computed } = await import(bundled ? '../dist/minibum.wrapper' + suffix : '../src/wrapper/index.js');

const results = document.querySelector('#results');
const lines = [];
window.addEventListener('error', event => { failures++; lines.push(`ERROR ${event.message}`); results.textContent = lines.join('\n'); });
let failures = 0;
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
async function test(name, fn) {
  const host = document.createElement('div');
  document.body.append(host);
  try { await fn(host); lines.push(`PASS ${name}`); }
  catch (error) { failures++; lines.push(`FAIL ${name}: ${error.message}\n${error.stack}`); }
  finally { host.remove(); }
}
function observable(value) {
  const callbacks = new Set();
  return {
    value,
    get subscribers() { return callbacks.size; },
    bind(fn) { callbacks.add(fn); fn(this.value); return () => callbacks.delete(fn); },
    emit(value) { this.value = value; for (const fn of callbacks) fn(value); },
  };
}

for (const kind of ['list', 'conditional']) {
  await test(`${kind}: render once, latest update, destroy once`, async host => {
    const source = observable(kind === 'list' ? [1] : 1);
    let calls = 0;
    const create = value => { calls++; return new Element('span', { textContent: value }); };
    const controller = kind === 'list' ? new ListElement(source, create) : new ConditionalElement(source, create);
    controller.render();
    const anchor = controller.element;
    host.append(anchor);
    controller.render();
    assert(controller.element === anchor && source.subscribers === 1, 'render subscribed twice');
    source.emit(kind === 'list' ? [2] : 2);
    source.emit(kind === 'list' ? [3] : 3);
    await flush();
    assert(host.textContent === '3', 'did not render latest state');
    source.emit(kind === 'list' ? [4] : 4);
    controller.destroy();
    controller.destroy();
    const previousCalls = calls;
    await flush();
    source.emit(kind === 'list' ? [5] : 5);
    await flush();
    assert(source.subscribers === 0 && host.childNodes.length === 0, 'cleanup incomplete');
    assert(calls === previousCalls, 'updated after destruction');
  });
}
await test('conditional evaluates initial null and reads all dependencies', async host => {
  const a = $signal(null), b = $signal(1);
  const controller = new ConditionalElement([a, b], values => new Element('p', { textContent: JSON.stringify(values) })).render();
  host.append(controller.element);
  await flush();
  assert(host.textContent === '[null,1]', 'initial evaluation missing');
  a.value = 'x'; b.value = 2;
  await flush();
  assert(host.textContent === '["x",2]', 'dependencies stale');
  controller.destroy();
});

await test('list adopts rows, patches and reorders without replacing nodes', async host => {
  const before = document.createElement('header'), after = document.createElement('footer');
  const zero = document.createElement('input'), one = document.createElement('input');
  zero.dataset.id = '0'; one.dataset.id = '1'; zero.value = 'typed';
  host.append(before, zero, one, after);
  const source = $signal([{id:0, label:'zero'}, {id:1, label:'one'}]);
  let clicks = 0, adopted = 0;
  const props = item => ({title:item.label, onclick: () => clicks++});
  const controller = new ListElement(source, item => new Element('input', props(item)), {
    key: item => item.id, nodes: [zero,one], nodeKey: node => Number(node.dataset.id),
    adopt: (node,item) => { adopted++; return new Element(node,props(item)); },
  }).render();
  await flush();
  assert(host.children[1] === zero && host.children[2] === one, 'initial nodes replaced');
  source.value = [{id:1,label:'ONE'}, {id:0,label:'ZERO'}, {id:2,label:'two'}];
  await flush();
  assert(host.children[1] === one && host.children[2] === zero, 'reorder lost identity');
  assert(zero.value === 'typed' && zero.title === 'ZERO', 'state or patch lost');
  zero.click(); assert(clicks === 1 && adopted === 2, 'listeners duplicated or re-adopted');
  source.value = [{id:0,label:'last'}]; await flush();
  assert(!one.parentNode && zero.parentNode === host, 'remove failed');
  controller.destroy();
  zero.click(); assert(clicks === 1, 'listener survived destruction');
  assert(host.children.length === 2 && host.firstChild === before && host.lastChild === after, 'unrelated siblings changed');
});
await test('list supports empty adoption and rejects ambiguous initial keys before mutation', async host => {
  const source = $signal([]);
  const controller = new ListElement(source, item => new Element('p',{textContent:item.id}), {
    key:item => item.id, nodes:[], nodeKey:node => node.id, parent:host,
  }).render();
  source.value = [{id:'new'}]; await flush();
  assert(host.textContent === 'new', 'empty adoption did not grow'); controller.destroy();
  const node = document.createElement('p'); node.id = 'x'; host.append(node);
  for (const items of [[{id:'x'},{id:'x'}], [{id:'missing'}]]) {
    let threw = false;
    try { new ListElement($signal(items), item => new Element('p'), {
      key:item=>item.id, nodes:[node], nodeKey:node=>node.id,
    }).render(); } catch { threw = true; }
    assert(threw && host.childNodes.length === 1 && host.firstChild === node, 'invalid adoption mutated DOM');
  }
});
await test('list corrects rotations and index-dependent props', async host => {
  const items = [0,1,2,3].map(id=>({id}));
  const source = $signal(items);
  const controller = new ListElement(source, (item,index) => new Element('p',{textContent:`${item.id}:${index}`}), {key:item=>item.id}).render();
  host.append(controller.element); await flush();
  const original = Array.from(host.children);
  for (const order of [[3,0,1,2],[2,1,0,3],[1,3,2,0]]) {
    source.value = order.map(id=>items[id]); await flush();
    assert(Array.from(host.children).every((node,i)=>node===original[order[i]] && node.textContent===`${order[i]}:${i}`), 'rotation or index patch failed');
  }
  controller.destroy();
});

await test('conditional retains an initially hidden input and its bindings across toggles', async host => {
  const input = document.createElement('input'); input.value = 'typed';
  const sibling = document.createElement('p'); host.append(input,sibling);
  const visible = $signal(false), title = $signal('first');
  let clicks = 0;
  const wrapper = new Element(input,{title, onclick:()=>clicks++});
  const controller = new ConditionalElement(visible, value=>value, {node:wrapper}).render();
  const anchor = controller.element;
  controller.render(); await flush();
  assert(input.parentNode === null && host.firstChild === anchor, 'initial false did not detach');
  for (let i=0;i<3;i++) {
    visible.value = true; await flush();
    assert(anchor.nextSibling === input && input.value === 'typed', 'node identity or input value lost');
    input.click();
    visible.value = false; await flush();
  }
  assert(clicks === 3, 'listeners duplicated');
  title.value = 'hidden update'; await flush();
  assert(input.title === 'hidden update', 'retained binding stopped while detached');
  controller.destroy();
  title.value = 'after destroy'; await flush(); input.click();
  assert(input.title === 'hidden update' && clicks === 3 && host.firstChild === sibling, 'destroy leaked resources');
});
await test('conditional reuses the same instance and pending wrappers for the same node safely', async host => {
  const source = $signal(0), node = document.createElement('button');
  let clicks = 0;
  const stable = new Element(node,{onclick:()=>clicks++});
  const controller = new ConditionalElement(source, value => value < 2 ? stable : new Element(node,{title:'patched',onclick:()=>clicks++})).render();
  host.append(controller.element); await flush();
  source.value = 1; await flush(); node.click();
  source.value = 2; await flush(); node.click();
  assert(clicks===2 && node.parentNode===host && node.title==='patched', 'same-node reuse destroyed content or duplicated listeners');
  controller.destroy();
});
await test('conditional ordinary replacement destroys outgoing content', async host => {
  const source = $signal(true);
  let clicks = 0;
  const controller = new ConditionalElement(source,value=>value ? new Element('button',{onclick:()=>clicks++}) : null).render();
  host.append(controller.element); await flush(); const node = host.querySelector('button');
  source.value = false; await flush(); node.click();
  assert(node.parentNode===null && clicks===0,'outgoing content not destroyed');
  controller.destroy();
});

await test('wrapper README adoption examples and parent cleanup', async host => {
  const parent = document.createElement('ul');
  parent.innerHTML = '<li data-id="0">Apple</li><li data-id="1">Pear</li>';
  const input = document.createElement('input'); input.value = 'draft';
  host.append(parent,input);
  const original = Array.from(parent.children);
  const items = wrapperSignal([{id:0,name:'Apple'}, {id:1,name:'Pear'}]);
  const rowProps = item=>({textContent:item.name});
  const list = E.list(items,item=>E.li(rowProps(item)), {
    key:item=>item.id,nodes:parent.children,nodeKey:node=>Number(node.getAttribute('data-id')),
    adopt:(node,item)=>E.$(node,rowProps(item)),parent,
  }).render();
  const visible = wrapperSignal(false);
  const conditional = E.cond(visible,show=>show,{node:E.$(input)}).render();
  await flush();
  items.value = [{id:1,name:'Ripe pear'}, {id:0,name:'Apple'}];
  visible.value = true; await flush();
  assert(parent.children[0]===original[1] && parent.children[1]===original[0], 'wrapper list failed to adopt');
  assert(parent.textContent==='Ripe pearApple' && input.value==='draft' && input.parentNode===host,'wrapper example failed');
  list.destroy(); conditional.destroy();
  const source = observable([1]);
  const root = E.section({children:[E.list(source,item=>E.p({textContent:item}))]}).render(host);
  await flush(); root.destroy();
  assert(source.subscribers===0,'parent destruction did not unsubscribe child controller');
});
await test('list adoption handles a subset, detached nodes, and a supplied insertion position', async host => {
  const footer = document.createElement('footer'); host.append(footer);
  const row = document.createTextNode('existing');
  const source = $signal([{id:0,label:'zero'}, {id:1,label:'one'}]);
  const list = new ListElement(source,item=>new Element(document.createTextNode(''),{textContent:item.label}), {
    key:item=>item.id, nodes:[row], nodeKey:()=>1, parent:host,before:footer,
    adopt:(node,item)=>new Element(node,{textContent:item.label}),
  }).render();
  await flush();
  assert(host.textContent==='zeroone' && row.nextSibling===footer,'partial/detached adoption failed');
  list.destroy(); assert(host.firstChild===footer && host.childNodes.length===1,'destroy removed unrelated node');
});

await test('fragments move and patch whole keyed ranges including empty and nested rows', async host => {
  const data = $signal([{id:1,label:'a'}, {id:2,label:'b'}, {id:3,label:''}]);
  const row = item => new Fragment(item.label ? [new Element('span',{textContent:item.label}), new Fragment([new Element('em',{textContent:item.id})])] : []);
  const list = new ListElement(data,row,{key:item=>item.id}).render();
  host.append(list.element); await flush();
  const first = host.querySelector('span'), second = host.querySelectorAll('span')[1];
  data.value = [{id:3,label:'c'}, {id:2,label:'B'}, {id:1,label:'a'}]; await flush();
  assert(host.textContent==='c3B2a1','range reorder or empty-to-filled patch failed');
  assert(host.querySelectorAll('span')[1]===second && host.querySelectorAll('span')[2]===first,'keyed nodes replaced');
  data.value = [{id:2,label:''}]; await flush();
  assert(host.textContent==='' && host.childNodes.length===3,'empty range boundaries lost');
  list.destroy(); assert(host.childNodes.length===0,'fragment boundaries leaked');
});
await test('fragment retained conditional preserves all nodes and hidden subscriptions', async host => {
  const label = $signal('one'), show = $signal(false);
  const fragment = new Fragment([new Element('input'),new Element('span',{textContent:label})]);
  const conditional = new ConditionalElement(show,value=>value,{node:fragment,parent:host}).render();
  await flush(); assert(host.childNodes.length===1,'initially hidden range leaked nodes');
  label.value='two'; show.value=true; await flush();
  const input=host.querySelector('input'); input.value='draft';
  show.value=false; await flush(); label.value='three'; await flush();
  show.value=true; await flush();
  assert(host.querySelector('input')===input && input.value==='draft' && host.textContent==='three','retained range lost state');
  show.value=false; await flush(); conditional.destroy();
  assert(host.childNodes.length===0,'hidden destruction leaked boundary');
});
await test('explicit group adoption preserves identity and rejects ambiguous groups', async host => {
  host.innerHTML='<b data-id="a">A</b><i>detail A</i><b data-id="b">B</b><i>detail B</i><footer>outside</footer>';
  const original=Array.from(host.children), groups=[original.slice(0,2),original.slice(2,4)];
  const source=$signal([{id:'a',label:'A'},{id:'b',label:'B'}]);
  const bindings=item=>({'b':{textContent:item.label},'i':{textContent:'detail '+item.label}});
  const row=item=>new Fragment([new Element('b'),new Element('i')],{$descendants:bindings(item)});
  const list=new ListElement(source,row,{key:item=>item.id,groups,groupKey:nodes=>nodes[0].dataset.id,adoptGroup:(nodes,item)=>new Fragment(nodes,{$descendants:bindings(item)})}).render();
  await flush(); source.value=[{id:'b',label:'Bee'},{id:'a',label:'Ay'}]; await flush();
  assert(host.children[0]===original[2] && host.children[1]===original[3] && host.children[2]===original[0],'group identity/order lost');
  assert(host.textContent==='Beedetail BeeAydetail Ayoutside','group descendant patch failed');
  list.destroy(); assert(host.firstChild===original[4] && host.childNodes.length===1,'unrelated sibling removed');
  host.innerHTML='<b></b><i></i><b></b>';
  const before=host.innerHTML;
  let rejected=false;
  try { new ListElement(source,row,{key:item=>item.id,groups:[[host.firstChild,host.lastChild]],groupKey:()=> 'a'}).render(); } catch { rejected=true; }
  assert(rejected && host.innerHTML===before,'noncontiguous adoption mutated DOM');
});
await test('descendant adoption refreshes closures and signals, scopes matches, and releases bindings', async host => {
  host.innerHTML='<article><span class="name"></span><input><button>pick</button><button>pick</button></article><span class="name">outside</span>';
  const article=host.firstChild, input=article.querySelector('input'), buttons=article.querySelectorAll('button');
  const oldName=$signal('old'), newName=$signal('new'), oldValue=$signal('draft'), newValue=$signal('fresh');
  let selected='';
  const props=(name,value,id)=>({$descendants:{'.name':{textContent:name},'input':{$bind:value},'button':{onclick:()=>selected=id},'button:last-child':{title:id}}});
  const owner=new Element(article,props(oldName,oldValue,'old')).render();
  input.value='typed'; input.dispatchEvent(new Event('input')); await flush();
  assert(oldValue.value==='typed','two-way binding failed');
  owner.updateProps(new Element('article',props(newName,newValue,'new')));
  oldName.value='stale'; oldValue.value='stale'; await flush(); buttons[0].click();
  assert(article.querySelector('.name').textContent==='new' && input.value==='fresh' && selected==='new','stale subscription or handler remained');
  assert(host.lastChild.textContent==='outside' && buttons[1].title==='new','selector scope or merging failed');
  owner.updateProps(new Element('article',{}));
  newName.value='later'; newValue.value='later'; await flush(); selected=''; buttons[1].click();
  assert(article.querySelector('.name').textContent==='new' && input.value==='fresh' && selected==='','removed map kept bindings');
  assert(article.querySelector('input')===input,'removing bindings removed DOM');
  owner.destroy(); assert(newValue.value==='later','cleanup changed model');
});
await test('wrapper fragments and descendants work with nested controllers', async host => {
  const items=wrapperSignal([1,2]);
  const frag=E.fragment({children:[E.section({children:E.list(items,n=>E.b(String(n)))}),E.span({class:'label'})],$descendants:{'.label':{textContent:'tail'}}});
  frag.render(host); await flush();
  const other=document.createElement('div'); host.append(other); frag.render(other);
  items.value=[3]; await flush();
  assert(other.textContent==='3tail','nested controller range did not move');
  frag.destroy(); assert(other.childNodes.length===0,'nested cleanup leaked');
});

await test('adopted descendant rows keep fresh item closures after keyed patches', async host => {
  host.innerHTML='<li data-id="a"><span></span><button>pick</button><input></li><li data-id="b"><span></span><button>pick</button><input></li>';
  const originals=Array.from(host.children), input=originals[0].querySelector('input'); input.value='unbound draft';
  const source=$signal([{id:'a',name:'A'},{id:'b',name:'B'}]); let clicked='';
  const props=item=>({$descendants:{span:{textContent:item.name},button:{onclick:()=>clicked=item.name}}});
  const list=new ListElement(source,item=>new Element('li',props(item)),{key:item=>item.id,nodes:originals,nodeKey:n=>n.dataset.id,adopt:(node,item)=>new Element(node,props(item))}).render();
  await flush(); source.value=[{id:'b',name:'Bee'},{id:'a',name:'Ay'}]; await flush();
  originals[0].querySelector('button').click();
  assert(clicked==='Ay' && originals[0].querySelector('span').textContent==='Ay','adopted descendant description not patched');
  assert(host.children[1]===originals[0] && input.value==='unbound draft','adoption replaced descendants or uncontrolled value');
  list.destroy(); clicked=''; originals[0].querySelector('button').click(); assert(clicked==='','destroy retained descendant handler');
});
await test('retained fragment adopts attached siblings and empty groups validate selectors', async host => {
  host.innerHTML='<input><span class="label"></span><footer>outside</footer>';
  const input=host.firstChild, span=input.nextSibling, text=$signal('live'), visible=$signal(false);
  const group=new Fragment([input,span],{$descendants:{'.label':{textContent:text}}});
  const conditional=new ConditionalElement(visible,v=>v,{node:group}).render();
  await flush(); text.value='hidden update'; await flush(); visible.value=true; await flush();
  assert(host.querySelector('input')===input && span.textContent==='hidden update','attached fragment adoption/hidden binding failed');
  visible.value=false; await flush(); conditional.destroy(); text.value='disposed'; await flush();
  assert(span.textContent==='hidden update' && host.textContent==='outside','hidden descendant binding not disposed');
  let rejected=false; try { new Fragment([],{$descendants:{'[':{title:'bad'}}}).render(); } catch { rejected=true; }
  assert(rejected,'invalid selector accepted on empty range');
  const source=$signal([{id:'empty'}]);
  const list=new ListElement(source,()=>new Fragment([]),{key:item=>item.id,groups:[[]],groupKey:()=> 'empty',parent:host}).render();
  await flush(); assert(host.childNodes.length===4,'empty adopted group lost boundaries'); list.destroy();
  assert(host.childNodes.length===1,'empty group cleanup removed unrelated content');
});

await test('descendant refs, styles, classes and radio groups release without clearing models', async host => {
  host.innerHTML='<section><input type="radio" name="choice" value="a"><input type="radio" name="choice" value="b"><span></span></section>';
  const choice=$signal('a'), active=$signal(true), color=$signal('red'), ref=$signal(null);
  const owner=new Element(host.firstChild,{$descendants:{input:{$bindGroup:choice},span:{$ref:ref,class:{active},style:{color}}}}).render();
  const radios=host.querySelectorAll('input'), span=host.querySelector('span');
  assert(radios[0].checked && !radios[1].checked && ref.value===span,'initial group/ref binding failed');
  radios[1].click(); await flush(); assert(choice.value==='b','radio input did not update model');
  active.value=false; color.value='blue'; await flush();
  assert(!span.classList.contains('active') && span.style.color==='blue','nested class/style signal failed');
  owner.destroy(); active.value=true; color.value='red'; choice.value='a'; await flush();
  assert(ref.value===null && !span.classList.contains('active') && span.style.color==='blue' && radios[1].checked,'descendant teardown leaked subscriptions or ref');
});

for (const initial of [true, false]) await test(`retained fallback starts ${initial} and preserves both inputs`, async host => {
  host.innerHTML='<input value="primary"><aside>unrelated</aside><input value="fallback">';
  const a=host.firstChild, outside=a.nextSibling, b=host.lastChild, visible=$signal(initial);
  const controller=new ConditionalElement(visible,v=>v,{node:a,fallback:b}).render();
  await flush();
  assert(host.querySelector('input')===(initial?a:b) && host.querySelectorAll('input').length===1,'wrong initial branch');
  a.value='draft A'; b.value='draft B';
  for (const next of [!initial,initial,!initial]) { visible.value=next; await flush(); assert(controller.element.nextSibling===(next?a:b),'branch not at shared anchor'); }
  assert(a.value==='draft A' && b.value==='draft B' && outside.parentNode===host,'switch lost state or unrelated node');
  visible.value=initial; controller.destroy(); controller.destroy(); await flush();
  assert(host.childNodes.length===1 && host.firstChild===outside && !a.parentNode && !b.parentNode,'cleanup leaked branch or pending update');
});
await test('fallback fragments retain hidden bindings and nested controllers', async host => {
  const visible=wrapperSignal(false), label=wrapperSignal('first'), items=observable([1]);
  const a=E.fragment(E.input(),E.span({textContent:label}));
  const b=E.fragment(E.section({children:E.list(items,n=>E.b(String(n)))}));
  const controller=E.cond(visible,v=>v,{node:a,fallback:b,parent:host}).render();
  await flush(); assert(host.textContent==='1','initial fallback fragment absent');
  label.value='hidden'; visible.value=true; await flush();
  assert(host.textContent==='hidden','hidden primary binding stale');
  items.emit([2]); await flush(); visible.value=false; await flush();
  assert(host.textContent==='2','hidden fallback controller stopped');
  controller.destroy(); assert(host.childNodes.length===0 && items.subscribers===0,'hidden fragment/controller leaked');
});
await test('fallback validates ownership and placement before adoption', async host => {
  host.innerHTML='<section><input></section><footer></footer>';
  const root=host.firstChild, child=root.firstChild, footer=host.lastChild, visible=$signal(true);
  const cases=[{fallback:footer},{node:root,fallback:root},{node:root,fallback:child},{node:new Fragment([root]),fallback:root},{node:root,fallback:footer,before:document.createElement('div')}];
  for (const options of cases) {
    const before=Array.from(host.childNodes); let rejected=false;
    try { new ConditionalElement(visible,v=>v,options).render(); } catch { rejected=true; }
    assert(rejected && before.length===host.childNodes.length && before.every((node,i)=>node===host.childNodes[i]) && child.parentNode===root,'invalid adoption mutated DOM');
  }
  const a=document.createTextNode('A'), b=document.createComment('B');
  const controller=new ConditionalElement(visible,v=>v,{node:a,fallback:b,parent:host,before:footer}).render();
  await flush(); assert(a.nextSibling===footer,'explicit placement ignored');
  visible.value=false; await flush(); assert(b.nextSibling===footer && !a.parentNode,'text/comment fallback failed');
  controller.destroy(); assert(root.parentNode===host && footer.parentNode===host,'cleanup affected siblings');
});

await test('fallback rejects an anchor inside a rendered fragment', async host => {
  const fragment=new Fragment([new Element('span'),new Element('input')]).render(host);
  const alternate=document.createElement('p'); host.append(alternate);
  const before=Array.from(host.childNodes); let rejected=false;
  try { new ConditionalElement($signal(true),v=>v,{node:fragment,fallback:alternate,before:fragment.nodes()[1]}).render(); } catch { rejected=true; }
  assert(rejected && before.length===host.childNodes.length && before.every((node,i)=>node===host.childNodes[i]),'anchor inserted inside owned range');
  fragment.destroy();
});

for (const factory of [$signal, wrapperSignal]) await test(`descendant derived styles survive row patches (${factory === $signal ? 'core' : 'wrapper'} signal)`, async host => {
  host.innerHTML='<li data-id="a"><span class="name"></span><button>Open</button></li>';
  const selected=factory(null), items=$signal([{id:'a',name:'Ada'}]);
  let active=0; const bind=selected.bind.bind(selected);
  selected.bind=fn=>{active++; const stop=bind(fn); return ()=>{active--;stop();};};
  const props=item=>({$descendants:{'.name':{textContent:item.name,style:{textDecoration:selected.derived(v=>v===item.id && 'underline')}},button:{onclick:()=>selected.value=item.id}}});
  const list=new ListElement(items,item=>new Element('li',props(item),[new Element('span',{class:'name'}),new Element('button')]),{key:item=>item.id,nodes:host.children,nodeKey:node=>node.dataset.id,adopt:(node,item)=>new Element(node,props(item))}).render();
  const span=host.querySelector('span');
  for (let i=0;i<3;i++) {
    items.value=[{id:'a',name:`Ada ${i}`}]; await flush();
    host.querySelector('button').click(); await flush();
    assert(span.style.textDecoration==='underline','selection did not update style');
    assert(active===1,'row patch retained unused derived subscriptions');
    selected.value=null; await flush();
    assert(span.style.textDecoration==='','deselection did not clear style');
  }
  list.destroy(); selected.value='a'; await flush();
  assert(span.style.textDecoration==='' && active===0,'destroy left a subscription');
});
await test('style bindings preserve zero and clear camelCase, CSS names and custom properties', async host => {
  const value=$signal('underline'), opacity=$signal(0), custom=$signal('red');
  const owner=new Element('span',{style:{textDecoration:value,'background-color':custom,'--color':custom,opacity}}).render(host);
  assert(owner.element.style.opacity==='0' && owner.element.style.getPropertyValue('--color')==='red','zero or custom style lost');
  value.value=false; custom.value=null; await flush();
  assert(owner.element.style.textDecoration==='' && owner.element.style.backgroundColor==='' && owner.element.style.getPropertyValue('--color')==='','styles not cleared');
  owner.destroy();
});

await test('explicit factories reuse controllers and preserve adoption behavior', async host => {
  assert(E.list === E.list && E.cond === E.cond, 'factory identities unstable');
  for (const factory of [ListElement.adopt, E.list.adopt]) {
    const node = document.createElement('p'); node.dataset.id = 'a'; host.append(node);
    const items = $signal([{id:'a', label:'A'}]);
    const list = factory(items, {
      nodes: host.children, key: item=>item.id, nodeKey: node=>node.dataset.id,
      adopt: (node,item)=>new Element(node,{textContent:item.label}),
      render: item=>new Element('p',{textContent:item.label}),
    });
    assert(typeof list.destroy === 'function' && list.element === null, 'factory rendered eagerly');
    list.render(); await flush();
    items.value = [{id:'b',label:'B'},{id:'a',label:'AA'}]; await flush();
    assert(host.lastChild === node && node.textContent === 'AA' && host.textContent === 'BAA', 'adoption reconciliation failed');
    list.destroy(); assert(host.childNodes.length === 0, 'list cleanup failed');
  }
  for (const factory of [ConditionalElement.adopt, E.cond.adopt]) {
    const node = document.createElement('input'); node.value = 'draft'; host.append(node);
    const visible = $signal(false);
    const cond = factory(visible,{node});
    assert(typeof cond.destroy === 'function' && cond.element === null, 'conditional rendered eagerly');
    cond.render(); await flush(); assert(node.parentNode === null, 'initial branch visible');
    visible.value = true; await flush(); assert(node.parentNode === host && node.value === 'draft', 'retention failed');
    cond.destroy();
  }
  const node = document.createElement('p'); host.append(node);
  const a = $signal(1), b = $signal(2);
  const cond = E.cond.adopt([a,b],{node,when:([a,b])=>a<b}).render();
  await flush(); assert(node.parentNode === host, 'predicate failed');
  a.value = 3; await flush(); assert(node.parentNode === null, 'predicate dependencies stale');
  cond.destroy();
  const before = host.innerHTML;
  for (const create of [
    ()=>E.list.adopt($signal([]),{nodes:[],key:x=>x}),
    ()=>E.list.adopt($signal([]),{render:x=>new Element('p'),key:x=>x}),
    ()=>E.cond.adopt($signal(1),{node}),
    ()=>E.cond.adopt($signal(true),{}),
  ]) {
    let threw=false; try { create(); } catch { threw=true; }
    assert(threw && host.innerHTML === before, 'invalid factory mutated DOM');
  }
});


await test('explicit factories support fragment groups and retained fallback', async host => {
  const first = document.createElement('b'), second = document.createElement('i');
  first.dataset.id = 'a'; host.append(first,second);
  const items = $signal([{id:'a',label:'A'}]);
  const list = E.list.adopt(items,{
    groups:[[first,second]],key:item=>item.id,groupKey:nodes=>nodes[0].dataset.id,
    adoptGroup:(nodes,item)=>E.fragment({children:nodes,$descendants:{b:{textContent:item.label}}}),
    render:item=>E.fragment(E.b({textContent:item.label}),E.i()),
  }).render();
  await flush(); items.value=[{id:'a',label:'AA'}]; await flush();
  assert(first.parentNode===host && first.textContent==='AA' && first.nextSibling===second,'group patch lost identity');
  list.destroy();
  const primary=document.createElement('input'), alternate=document.createElement('input');
  host.append(primary,alternate); const visible=$signal(false);
  const cond=E.cond.adopt(visible,{node:primary,fallback:alternate}).render();
  await flush(); assert(primary.parentNode===null && alternate.parentNode===host,'fallback not shown');
  visible.value=true; await flush();
  assert(primary.parentNode===host && alternate.parentNode===null,'fallback toggle failed');
  cond.destroy(); assert(host.childNodes.length===0,'hidden branch cleanup failed');
});

await test('synchronous reads across bundles and one DOM update per batch', async host => {
  const source = $signal(0);
  const twice = source.derived(n => n * 2);
  const total = $computed((a,b) => a + b, [source, twice]);
  const output = E.output({textContent: total});
  output.render(host);
  await flush();
  const observer = new MutationObserver(() => {});
  observer.observe(host, {subtree:true, childList:true, characterData:true});
  source.value = 5;
  assert(total.value === 15 && twice.value === 10, 'stale read');
  source.value = 6;
  assert(total.value === 18, "second read stale");
  assert(host.textContent === "0", "synchronous DOM write: " + host.textContent);
  await Promise.resolve();
  assert(host.textContent === '18', 'wrong final DOM');
  assert(observer.takeRecords().length === 1, 'expected a single DOM write');
  observer.disconnect();
  output.destroy();
});

// Count real DOM mutations, including writes that preserve the visible result.
function watchWrites(node) {
  const records = [];
  const observer = new MutationObserver(batch => records.push(...batch));
  observer.observe(node, {subtree:true, attributes:true, childList:true, characterData:true});
  return {
    take() { records.push(...observer.takeRecords()); return records.splice(0); },
    stop() { observer.disconnect(); },
  };
}

await test('write guard skips unchanged row output but refreshes event closures', async host => {
  const items = $signal([{id:'a', name:'Ada', revision:0}]);
  let clicked;
  const props = item => ({title:item.name, $descendants:{span:{textContent:item.name},button:{onclick:()=>clicked=item.revision}}});
  const row = item => new Element('li',props(item),[new Element('span'),new Element('button',{textContent:'Open'})]);
  const list = new ListElement(items,row,{key:item=>item.id,parent:host}).render();
  await flush();
  const span = host.querySelector('span'), text = span.firstChild;
  const writes = watchWrites(host);
  items.value = [{id:'a',name:'Ada',revision:1}]; await flush();
  assert(writes.take().length===0 && span.firstChild===text,'unchanged row output mutated DOM');
  host.querySelector('button').click(); assert(clicked===1,'event closure stale');
  items.value = [{id:'a',name:'Grace',revision:2}]; await flush();
  assert(span.textContent==='Grace' && writes.take().length>0,'changed output skipped');
  writes.stop(); list.destroy();
});

await test('write guard avoids duplicate initialization of reactive class and normalized style', async host => {
  const node=document.createElement('div'); host.append(node);
  const color=$signal('rgb(255,0,0)'), active=$signal(true);
  const writes=watchWrites(node);
  const owner=new Element(node,{class:{active},style:{color}}).render();
  const initial=writes.take();
  assert(initial.filter(record=>record.attributeName==='style').length===1,'style initialized twice');
  assert(initial.filter(record=>record.attributeName==='class').length===1,'class initialized twice');
  owner.updateProps(new Element('div',{className:{active},style:{color}}));
  assert(writes.take().length===0,'rebinding normalized style wrote again');
  owner.updateProps(new Element('div',{class:'other',style:'color: blue'})); writes.take();
  owner.updateProps(new Element('div',{className:{active},style:{color}}));
  assert(node.classList.contains('active') && node.style.color==='rgb(255, 0, 0)','whole replacement left stale cache');
  node.style.color='green'; node.classList.remove('active'); writes.take();
  owner.updateProps(new Element('div',{class:{active},style:{color}}));
  assert(node.style.color==='rgb(255, 0, 0)' && node.classList.contains('active'),'external state was not repaired');
  writes.stop(); owner.destroy();
});

await test('write guard preserves content identity across patches and initializes adopted content', async host => {
  host.innerHTML='<p><b>Ada</b></p>';
  const node=host.firstChild;
  const owner=new Element(node,{textContent:'Ada'}).render();
  assert(node.firstChild.nodeType===3,'initial adoption failed to apply textContent');
  const text=node.firstChild, writes=watchWrites(node);
  owner.updateProps(new Element('p',{textContent:'Ada'}));
  assert(writes.take().length===0 && node.firstChild===text,'unchanged text replaced');
  node.append(document.createComment('outside')); writes.take();
  owner.updateProps(new Element('p',{textContent:'Ada'}));
  assert(node.childNodes.length===1 && writes.take().length>0,'content shape change ignored');
  if (globalThis.trustedTypes) {
    const policy = trustedTypes.createPolicy("test-fixed-break", {createHTML: () => "<br/>"});
    const innerHTML = policy.createHTML("");
    owner.updateProps(new Element('p',{innerHTML})); writes.take();
    const br=node.firstChild;
    owner.updateProps(new Element('p',{innerHTML}));
    assert(br.localName==="br" && node.firstChild===br && writes.take().length===0,'normalized HTML rewritten');
  }
  writes.stop(); owner.destroy();
});

await test('write guard handles attributes, removal, SVG, and external edits', async host => {
  const node=document.createElement('div'); host.append(node);
  const owner=new Element(node,{'aria-hidden':false,'data-count':0,hidden:true}).render();
  const writes=watchWrites(node);
  owner.updateProps(new Element('div',{'aria-hidden':'false','data-count':'0',hidden:true}));
  assert(writes.take().length===0,'serialized attributes rewritten');
  owner.updateProps(new Element('div',{'aria-hidden':null,hidden:false})); writes.take();
  owner.updateProps(new Element('div',{'aria-hidden':null,hidden:false}));
  assert(writes.take().length===0 && !node.hasAttribute('aria-hidden') && !node.hidden,'removal repeated');
  node.title='outside'; writes.take();
  owner.updateProps(new Element('div',{title:'model'}));
  assert(node.title==='model','property edit not repaired');
  const svg=document.createElementNS('http://www.w3.org/2000/svg','use'); host.append(svg);
  const svgOwner=new Element(svg,{'xlink:href':'#icon',class:{active:true}}).render();
  const svgWrites=watchWrites(svg);
  svgOwner.updateProps(new Element(svg,{'xlink:href':'#icon',className:{active:true}}));
  assert(svgWrites.take().length===0 && svg.getAttributeNS('http://www.w3.org/1999/xlink','href')==='#icon','SVG guard failed');
  svgWrites.stop();writes.stop();svgOwner.destroy();owner.destroy();
});

// Proxies count platform setter calls without replacing native descriptors.
// Keep nodes detached: DOM insertion APIs require the actual native node.
function setterProbe(node, property) {
  let calls=0;
  const proxy=new Proxy(node,{
    get(target,key) { const value=Reflect.get(target,key,target); return typeof value==='function' ? value.bind(target) : value; },
    set(target,key,value) { if(key===property) calls++; return Reflect.set(target,key,value,target); },
  });
  return {proxy, calls:()=>calls, reset:()=>{calls=0;}};
}

await test('write guard checks live input and group state per control', async () => {
  const checked=$signal(true), input=document.createElement('input'); input.type='checkbox';
  const probe=setterProbe(input,'checked');
  const owner=new Element(probe.proxy,{$bind:checked}).render(); probe.reset();
  owner.updateProps(new Element('input',{$bind:checked}));
  assert(probe.calls()===0,'boolean binding compares to string');
  input.checked=false;
  owner.updateProps(new Element('input',{$bind:checked}));
  assert(probe.calls()===1 && input.checked,'live checkbox state ignored');
  owner.destroy();
  const selected=$signal(['a']), row=document.createElement('input'); row.type='checkbox'; row.value='a';
  const group=setterProbe(row,'checked');
  const groupOwner=new Element(group.proxy,{$bindGroup:selected}).render(); group.reset();
  selected.value=['a','b']; await flush();
  assert(group.calls()===0 && row.checked,'unchanged group member assigned');
  selected.value=['b']; await flush();
  assert(group.calls()===1 && !row.checked,'changed group member skipped');
  groupOwner.destroy();
  const field=document.createElement('input'), value=$signal('Ada'), fieldProbe=setterProbe(field,'value');
  const fieldOwner=new Element(fieldProbe.proxy,{$bind:value}).render(); fieldProbe.reset();
  field.value='typed'; field.dispatchEvent(new Event('input')); await flush();
  assert(value.value==='typed' && fieldProbe.calls()===0,'input echo moved through setter');
  fieldOwner.destroy();
});

await test('write guard skips select assignments and restores selection after option changes', async () => {
  const select=document.createElement('select'); select.innerHTML='<option value="a">A</option><option value="b">B</option>';
  const value=$signal('b'), probe=setterProbe(select,'value');
  const owner=new Element(probe.proxy,{$bind:value}).render(); probe.reset();
  owner.updateProps(new Element('select',{$bind:value}));
  assert(probe.calls()===0,'unchanged select assigned');
  select.value='a'; owner.updateProps(new Element('select',{$bind:value}));
  assert(select.value==='b' && probe.calls()===1,'live select state ignored');
  value.value='missing'; await flush(); probe.reset();
  select.insertAdjacentHTML('beforeend','<option value="missing">Missing</option>');
  select.selectedIndex=-1;
  owner.updateProps(new Element('select',{$bind:value}));
  assert(select.value==='missing' && probe.calls()===1,'new option not selected');
  owner.destroy();
});

await test('write guard retains custom setter behavior', async host => {
  const node=document.createElement('div'); let calls=0, current='';
  Object.defineProperty(node,'title',{get:()=>current,set:value=>{calls++;current=value;},configurable:true});
  const owner=new Element(node,{title:'Ada'}).render(host);
  owner.updateProps(new Element('div',{title:'Ada'}));
  assert(calls===2,'user-defined setter suppressed');
  const name='minibum-guard-probe';
  if(!customElements.get(name)) customElements.define(name,class extends HTMLElement { set value(value) { this.calls=(this.calls||0)+1; this.current=value; } get value(){return this.current;} });
  const custom=document.createElement(name), customOwner=new Element(custom,{value:'Ada'}).render(host);
  customOwner.updateProps(new Element(name,{value:'Ada'}));
  assert(custom.calls===2,'custom element setter suppressed');
  customOwner.destroy(); owner.destroy();
});

await test('write guard works for wrapper adoption, hidden branches, and final batch values', async host => {
  const node=document.createElement('p');node.textContent='Ada';host.append(node);
  const state=wrapperSignal({name:'Ada',count:0}), name=state.derived(value=>value.name);
  const visible=wrapperSignal(false);
  const wrapper=E.$(node,{textContent:name});
  const cond=E.cond.adopt(visible,{node:wrapper}).render(); await flush();
  const text=node.firstChild, writes=watchWrites(node);
  wrapper.updateProps(E.p({textContent:name}));
  state.value={name:'Grace',count:1};state.value={name:'Ada',count:2};await flush();
  assert(writes.take().length===0 && node.firstChild===text,'unchanged hidden batch wrote');
  state.value={name:'Grace',count:3};await flush();
  assert(node.textContent==='Grace' && writes.take().length===1,'hidden changed value not applied once');
  visible.value=true;await flush();assert(node.parentNode===host,'retained branch not restored');
  writes.stop();cond.destroy();
  state.value={name:'after',count:4};await flush();assert(node.textContent==='Grace','binding survived destroy');
});

await test('write guard initializes empty reflected props and repeated null removal', async host => {
  const owner=new Element('div',{title:'',className:'',style:''}).render(host), node=owner.element;
  assert(node.hasAttribute('title') && node.hasAttribute('class') && node.hasAttribute('style'),'empty reflected props not initialized');
  const writes=watchWrites(node);
  owner.updateProps(new Element('div',{title:null,style:null}));writes.take();
  owner.updateProps(new Element('div',{title:null,style:null}));
  assert(writes.take().length===0 && !node.hasAttribute('title') && !node.hasAttribute('style'),'null property removal repeated');
  writes.stop();owner.destroy();
});

await test('write guard compares each radio and multiple-select option independently', async () => {
  const selected=$signal('a'), radio=document.createElement('input');radio.type='radio';radio.value='a';
  const probe=setterProbe(radio,'checked');
  const owner=new Element(probe.proxy,{$bindGroup:selected}).render();probe.reset();
  selected.value='b';await flush();assert(probe.calls()===1 && !radio.checked,'radio change skipped');
  selected.value='c';await flush();assert(probe.calls()===1,'unchanged radio assigned');
  radio.checked=true;owner.updateProps(new Element('input',{$bindGroup:selected}));
  assert(!radio.checked && probe.calls()===2,'external radio state not repaired');owner.destroy();
  const select=document.createElement('select');select.multiple=true;
  select.innerHTML='<option value="a">A</option><option value="b">B</option>';
  const first=setterProbe(select.options[0],'selected'), second=setterProbe(select.options[1],'selected');
  const proxy=new Proxy(select, {get(target,key){if(key==='options') return [first.proxy,second.proxy];const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
  const values=$signal(['a']), multi=new Element(proxy,{$bind:values}).render();first.reset();second.reset();
  values.value=['a','b'];await flush();
  assert(first.calls()===0 && second.calls()===1,'unaffected option was assigned');
  multi.destroy();
});

await test('write guard does not introduce layout-dependent text reads', async () => {
  const node=document.createElement('div');let reads=0,writes=0;
  const proxy=new Proxy(node,{
    get(target,key){if(key==='innerText') reads++;const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;},
    set(target,key,value){if(key==='innerText') writes++;return Reflect.set(target,key,value,target);},
  });
  const owner=new Element(proxy,{innerText:'Ada'}).render();
  owner.updateProps(new Element('div',{innerText:'Ada'}));
  assert(reads===0 && writes===2,'guard introduced a layout-dependent getter');
  owner.destroy();
});

await test('adopted select resolves empty and duplicate values like a native assignment', async host => {
  host.innerHTML='<select><option value="">None</option><option value="x">A</option><option value="x">B</option></select>';
  const node=host.firstChild;
  node.selectedIndex=-1;
  const value=wrapperSignal('');
  const owner=E.$(node,{$bind:value});
  assert(node.selectedIndex===0,'empty option was not selected');
  node.selectedIndex=2;
  value.value='x';
  await flush();
  assert(node.selectedIndex===1,'duplicate value did not select first match');
  owner.destroy();
});

await test('adopted link can switch from relative to absolute URL', async host => {
  host.innerHTML='<a>Link</a>';
  const node=host.firstChild, href=wrapperSignal('./page');
  const owner=E.$(node,{href});
  href.value=node.href;
  await flush();
  assert(node.getAttribute('href')===href.value,'relative URL was left in markup');
  owner.destroy();
});

for (const wrapper of [false,true]) {
  await test((wrapper?'wrapper':'core') + ': adopted bindings handle repeated serialized values and cleanup', async host => {
    host.innerHTML='<article><span>Server</span><input type="checkbox"></article>';
    const root=host.firstChild, label=root.firstChild, box=root.lastChild;
    const source=(wrapper?wrapperSignal:$signal)({id:7,active:true});
    const id=source.derived(row=>row.id), active=source.derived(row=>row.active);
    const props={'data-id':id,$descendants:{span:{textContent:id},input:{checked:active}}};
    const owner=wrapper?E.$(root,props):new Element(root,props).render();
    const text=label.firstChild;
    let records=[], calls=0;
    const stop=id.bind(()=>calls++);
    const observer=new MutationObserver(batch=>records.push(...batch));
    observer.observe(root,{subtree:true,childList:true,attributes:true,characterData:true});
    source.value={id:'7',active:false};
    await flush();
    assert(calls===2 && records.length===0 && label.firstChild===text && !box.checked,'equal serialized output was rewritten or checkbox skipped');
    source.value={id:8,active:true};
    await flush();
    assert(root===host.firstChild && root.firstChild===label && root.lastChild===box && label.textContent==='8' && root.dataset.id==='8' && box.checked,'binding lost or node replaced');
    observer.disconnect();
    stop();
    owner.disposeBindings();
    source.value={id:9,active:false};
    await flush();
    assert(label.textContent==='8' && root.dataset.id==='8' && box.checked,'disposed bindings still fired');
  });
}

await test("URL guards survive adoption, signal updates and cleanup", async host => {
  const link = document.createElement("a");
  host.append(link);
  const url = wrapperSignal("/start");
  const owner = E.$(link, {href:url, title:url});
  assert(link.getAttribute("href")==="/start", "safe URL missing");
  url.value="javascript:void(0)";
  await flush();
  assert(!link.hasAttribute("href") && link.title===url.value,"unsafe attribute retained");
  url.value="/back";
  await flush();
  assert(link.getAttribute("href")==="/back", "URL did not recover");
  owner.disposeBindings();
  url.value="/after";
  await flush();
  assert(link.getAttribute("href")==="/back", "disposed binding active");
  const svg = document.createElementNS("http://www.w3.org/2000/svg","use");
  const icon = new Element(svg,{"xlink:href":"#ok"}).render();
  icon.updateProps(new Element(svg,{"xlink:href":"data:text/html,example"}));
  assert(!svg.hasAttributeNS("http://www.w3.org/1999/xlink","href"),"unsafe SVG reference retained");
  icon.destroy();
});

await test("markup is text unless the caller supplies TrustedHTML", async host => {
  const value = wrapperSignal("<em>literal</em>");
  const owner = E.div(value).render(host);
  assert(!host.querySelector("em") && host.textContent===value.value, "child parsed as HTML");
  for (const props of [{innerHTML:value.value},{innerHTML:value},{outerHTML:"x"},{srcdoc:"x"},{ONCLICK:"x"},{onclick:"x"}]) {
    let rejected = false;
    try { new Element("div",props).render(host); } catch(e) { rejected=e instanceof TypeError; }
    assert(rejected,"unsafe prop accepted: "+Object.keys(props)[0]);
  }
  owner.destroy();
});

await test("migration example keeps literal text and restores the same link", async host => {
  const title = wrapperSignal("Read <more>");
  const path = wrapperSignal("/articles/42");
  const owner = E.a({ href: path, children: E.strong(title) }).render(host);
  const link = host.firstChild;
  assert(link.querySelector("strong").textContent === title.value, "text changed");
  path.value = "data:text/html,example";
  await flush();
  assert(!link.hasAttribute("href") && path.value === "data:text/html,example", "URL not isolated");
  path.value = "/articles/43";
  await flush();
  assert(link === host.firstChild && link.getAttribute("href") === path.value, "link not restored");
  owner.destroy();
});

await test("blocked tags fail during creation and adoption without changing the node", () => {
  for (const tag of ["script", "style", "base", "embed", "object", "animate", "animateMotion", "animateTransform", "set"]) {
    const node = document.createElement(tag);
    for (const create of [() => E[tag](), () => E.$(node, { title: "changed" })]) {
      let rejected = false;
      try { create(); } catch (error) { rejected = error instanceof TypeError; }
      assert(rejected && !node.hasAttribute("title"), "unexpected handling of " + tag);
    }
  }
});

await test("null clears ordinary and template markup during adoption", () => {
  for (const tag of ["div", "template"]) {
    const node = document.createElement(tag);
    const contents = node.content ?? node;
    contents.append(document.createElement("strong"));
    const owner = E.$(node, { innerHTML: null });
    assert(!contents.firstChild, tag + " retained markup after clearing");
    owner.destroy();
  }
});

results.textContent = `${lines.join('\n')}\n${lines.length - failures}/${lines.length} passed`;
document.title = failures ? 'FAIL regression tests' : 'PASS regression tests';
