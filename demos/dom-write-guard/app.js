import E, { $signal } from './vendor/minibum.wrapper.js';

import Release from './vendor/release.js';

const $ = selector => document.querySelector(selector);
const initial = () => ({id:42,name:'Ada Rivera',role:'Engineer',active:true,revision:0});
const state = $signal(initial());
const colors = {Engineer:'#9bbcf3',Designer:'#c5a7f0'};
const guardedNode = $('#guard-root article');
const baselineNode = $('#baseline-root article');
const id = state.derived(item => item.id);
const name = state.derived(item => item.name);
const role = state.derived(item => item.role);
const active = state.derived(item => item.active);
const color = role.derived(value => colors[value]);
const availability = active.derived(value => value ? 'Available' : 'Unavailable');

// Both builds adopt existing markup once and subscribe to the same signals.
const props = () => ({
  title: name,
  'data-profile-id': id,
  $descendants: {
    '[data-id]': {textContent: id},
    '[data-name]': {textContent: name},
    '[data-role]': {textContent: role, style: {color}},
    '[data-badge]': {class: {'is-active': active}, textContent: availability},
    '[data-check]': {checked: active},
  },
});
const originalNodes = [guardedNode, ...guardedNode.querySelectorAll('*')];
const guarded = E.$(guardedNode, props());
const baseline = Release.$(baselineNode, props());
let notifications = 0, idNotifications = 0;
const unsubscribe = state.bind(() => notifications++);
const stopId = id.bind(() => idNotifications++);
// Begin measurement after both initial render and bind's immediate callback.
notifications=0;
let guardCount=0, baselineCount=0;
function paintMetrics() {
  $('#guard-count').textContent=guardCount;
  $('#baseline-count').textContent=baselineCount;
  $('#notifications').textContent=notifications;
  $('#revision').textContent=state.value.revision;
}
const guardObserver=new MutationObserver(records=>{guardCount+=records.length;paintMetrics();});
const baselineObserver=new MutationObserver(records=>{baselineCount+=records.length;paintMetrics();});
const observeOptions={subtree:true,childList:true,characterData:true,attributes:true};
guardObserver.observe(guardedNode,observeOptions);
baselineObserver.observe(baselineNode,observeOptions);
const settle=()=>new Promise(resolve=>setTimeout(resolve,0));
let busy=false;
function disable(disabled){document.querySelectorAll('button,.controls input,.controls select').forEach(node=>{node.disabled=disabled;});}
function syncControls(){ $('#name').value=state.value.name;$('#role').value=state.value.role;$('#active').checked=state.value.active; }
function log(label,guard,baseline){
  const row=document.createElement('li');
  const action=document.createElement('span');action.textContent=label;
  const counts=document.createElement('span');counts.textContent=`${guard} guarded / ${baseline} baseline`;
  row.append(action,counts);$('#history').prepend(row);
  while($('#history').children.length>6) $('#history').lastChild.remove();
}
async function change(label,update){
  const before={guard:guardCount,baseline:baselineCount,notifications};
  update();await settle();paintMetrics();syncControls();
  const delta={guard:guardCount-before.guard,baseline:baselineCount-before.baseline,notifications:notifications-before.notifications};
  $('#last-update').textContent=label;
  $('#status').textContent=`${label}: ${delta.notifications} source notification${delta.notifications===1?'':'s'}, ${delta.guard} guarded DOM mutation${delta.guard===1?'':'s'}, ${delta.baseline} baseline.`;
  log(label,delta.guard,delta.baseline);return delta;
}
async function perform(label,update){
  if(busy)return;busy=true;disable(true);
  try{await change(label,update);}finally{busy=false;disable(false);}
}
const patch=values=>{state.value={...state.value,...values,revision:state.value.revision+1};};
const convert = () => patch({id: typeof state.value.id === 'number' ? '42' : 42});
$('#convert').addEventListener('click',()=>perform('ID type changed',convert));
$('#noise').addEventListener('click',()=>perform('Background update',()=>patch({})));
$('#burst').addEventListener('click',()=>perform('100 background updates',()=>{for(let i=0;i<100;i++)patch({});}));
$('#name').addEventListener('change',event=>{const name=event.target.value;perform('Name changed',()=>patch({name}));});
$('#role').addEventListener('change',event=>{const role=event.target.value;perform('Role changed',()=>patch({role}));});
$('#active').addEventListener('change',event=>{const active=event.target.checked;perform('Availability changed',()=>patch({active}));});
$('#reset').addEventListener('click',async()=>{
  if(busy)return;busy=true;disable(true);
  try{
    state.value=initial();await settle();guardCount=0;baselineCount=0;notifications=0;
    $('#history').replaceChildren();$('#check-results').textContent='';$('#last-update').textContent='Ready';
    $('#status').textContent='Counters reset. Try a background update.';syncControls();paintMetrics();
  }finally{busy=false;disable(false);}
});
$('#checks').addEventListener('click',async()=>{
  if(busy)return;busy=true;disable(true);$('#check-results').textContent='Running checks…';
  const results=[];
  const check=(label,condition)=>{results.push(`${condition?'PASS':'FAIL'}  ${label}`);$('#check-results').textContent=results.join('\n');};
  try{
    let result=await change('Check: background update',()=>patch({}));
    check('Unchanged profile: zero guarded mutations',result.guard===0&&result.baseline===0&&result.notifications===1);
    result=await change('Check: 100 background updates',()=>{for(let i=0;i<100;i++)patch({});});
    check('100 writes batch into one notification',result.guard===0&&result.notifications===1&&result.baseline===0);
    result=await change('Check: name changed',()=>patch({name:state.value.name==='Ada Rivera'?'Grace Chen':'Ada Rivera'}));
    check('Changed name updates the title and text only',result.guard===2&&guardedNode.querySelector('[data-name]').textContent===state.value.name);
    result=await change('Check: role changed',()=>patch({role:state.value.role==='Engineer'?'Designer':'Engineer'}));
    check('Changed role updates text and color only',result.guard===2&&guardedNode.querySelector('[data-role]').textContent===state.value.role);
    result=await change('Check: availability',()=>patch({active:!state.value.active}));
    check('Availability updates the live checkbox and badge',guardedNode.querySelector('[data-check]').checked===state.value.active &&
      guardedNode.querySelector('[data-badge]').classList.contains('is-active')===state.value.active);
    const originalText=guardedNode.querySelector('[data-id]').firstChild;
    const before=idNotifications;
    result=await change('Check: ID type changed',convert);
    check('ID signal fired with identical DOM output',idNotifications===before+1 && result.guard===0 && result.baseline===2 &&
      guardedNode.querySelector('[data-id]').firstChild===originalText);
    for (const node of [guardedNode,baselineNode]) node.querySelector('[data-id]').textContent='Outside edit';
    await settle();
    result=await change('Check: repair external edit',convert);
    check('Next ID notification repairs external text',result.guard===1 && guardedNode.querySelector('[data-id]').textContent==='42');
    check('Original elements retained and both builds agree',originalNodes.every(node=>node.isConnected) &&
      guardedNode.isEqualNode(baselineNode) && guardedNode.querySelector('[data-check]').checked===baselineNode.querySelector('[data-check]').checked);
    $('#status').textContent=results.every(line=>line.startsWith('PASS'))?'All 8 checks passed. Change any field or reset the lab to experiment.':'A check failed. See the results below.';
  }catch(error){check(`Unexpected error: ${error.message}`,false);console.error(error);}
  finally{busy=false;disable(false);syncControls();}
});
paintMetrics();
window.addEventListener('pagehide',event=>{if(event.persisted)return;guardObserver.disconnect();baselineObserver.disconnect();unsubscribe();stopId();guarded.disposeBindings();baseline.disposeBindings();});
