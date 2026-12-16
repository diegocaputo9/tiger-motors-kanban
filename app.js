'use strict';
const TABS=['Dashboard','OEE','Heijunka','Station 11','Station 6','Station 1','Spare Tire','Inventory','History'];
const VIEW_LABELS={Inventory:'Supermarkets',OEE:'Live OEE'};
const viewLabel=v=>VIEW_LABELS[v]||v;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEVICE_ACCESS='tm-permanent-device-v1';
let tab='Dashboard',state=null,room=null,key=null,role=null,broadcastKey=null;
let allowedTab=null,stationLinks={};
let revision=-1,busy=false,online=false,lastContact=0,starting=false;
let serverEpoch=Date.now(),clockAnchor=performance.now();
let channel=null,realtimeReady=false,refreshing=null,refreshAgain=false,pending=null;
let accessToOpen=null,joining=false,announcedOnline=null;
const db=window.supabase.createClient(KANBAN_CONFIG.url,KANBAN_CONFIG.publishableKey,{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
  global:{fetch:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(12000)})}
});
const el=id=>document.getElementById(id);
const escapeHTML=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function message(text=''){el('messages').textContent=text;}
function status(){
  const label=role==='instructor'?'Instructor':'Station';
  el('connection').textContent=!key?'Open your permanent instructor or station link.':!online?
    'CONNECTION LOST — controls paused. Reconnecting…':
    `${realtimeReady?'LIVE':'CONNECTED'} — ${allowedTab?viewLabel(allowedTab):label} · ${busy?'Saving…':'production synchronized'}`;
  el('connection').classList.toggle('disconnected',!!room&&!online);
  if(room&&online!==announcedOnline){announcedOnline=online;const live=el('sr-live');if(live)live.textContent=online?'Connection restored.':'Connection lost. Controls paused while reconnecting.';}
}
function repaint(){if(state)render();status();updateClocks();}
// Read-only fallback: tabs opened under the short-lived "hidden instructor key" version
// kept the key only here. Reading it lets those tabs recover on refresh.
const INSTRUCTOR_TAB_ACCESS='tm-instructor-tab-v1';
function updateHash(){
  // Every device, instructor included, keeps its link in the address bar and remembers
  // it in this browser, so a refresh or reopening the site never asks for the link again.
  const p=new URLSearchParams({key,tab});
  window.history.replaceState(null,'','#'+p);
  if(role)try{localStorage.setItem(DEVICE_ACCESS,JSON.stringify({key,tab}));}catch{}
}
function makeLink(access,view){
  const url=new URL(KANBAN_CONFIG.siteUrl||location.href);url.search='';url.hash=new URLSearchParams({key:access,tab:view});return url.href;
}
function showLinks(){
  el('share').hidden=role!=='instructor';
  if(role!=='instructor'){el('device-links').replaceChildren();return;}
  el('room-name').textContent='One permanent production line · reuse these links for every run';
  el('access-note').textContent=role==='instructor'?
    'Bookmark the instructor link and send each station link once. Reset Run starts over without changing any links.':
    'This device can complete station work. The instructor controls Start, Reset, the interruption and Restore.';
  const entries=role==='instructor'?[['Instructor',key,'Dashboard']]:[];
  for(const view of TABS.filter(t=>t!=='Dashboard')){
    if(stationLinks[view])entries.push([view,stationLinks[view],view]);
  }
  el('device-links').replaceChildren(...entries.map(([label,access,view])=>{
    const row=document.createElement('div');row.className='device-link';
    const a=document.createElement('a');a.textContent=viewLabel(label);a.href=makeLink(access,view);
    const button=document.createElement('button');button.type='button';button.textContent='Copy link';
    button.setAttribute('aria-label','Copy '+viewLabel(label)+' link');
    button.addEventListener('click',async()=>{
      try{await navigator.clipboard.writeText(a.href);button.textContent='Copied';setTimeout(()=>button.textContent='Copy link',1800);}
      catch{window.prompt('Copy this '+label+' link:',a.href);}
    });
    const qr=document.createElement('button');qr.type='button';qr.className='qr-button';qr.textContent='QR code';
    qr.setAttribute('aria-label','Show QR code for '+viewLabel(label));
    qr.addEventListener('click',()=>showQR(viewLabel(label),a.href));
    const actions=document.createElement('div');actions.className='link-actions';actions.append(qr,button);
    row.append(a,actions);return row;
  }));
}
function showQR(label,href){
  // Drawn locally by qr.js from the live link; nothing is sent to another service.
  const dialog=el('qr-dialog');
  el('qr-title').textContent=label;
  el('qr-code').innerHTML=QR.svg(href,'QR code for the '+escapeHTML(label)+' link');
  el('qr-note').textContent=label==='Instructor'?'Instructor link: share only with instructors.':'Scan with the iPad camera, open the link, then bookmark it on this device.';
  if(!dialog.open)dialog.showModal();
}
let staleAnswers=0,bestRtt=Infinity,clockSet=false;
function syncClock(serverTime,sentAt){
  // Monotonic timing; the device wall clock can jump. Low-latency answers are trusted
  // most and small corrections are blended in, so displayed seconds never skip or repeat.
  const nowPerf=performance.now(),rtt=Math.max(0,nowPerf-sentAt);
  const offset=serverTime+rtt/2-nowPerf,current=serverEpoch-clockAnchor;
  bestRtt=Math.min(bestRtt*1.02,rtt);
  if(!clockSet||Math.abs(offset-current)>1500){serverEpoch=offset;clockSet=true;}
  // Gentle corrections keep the tick rhythm steady; network jitter of a few tens of ms is ignored.
  else if(Math.abs(offset-current)>15)serverEpoch=current+(offset-current)*(rtt<=bestRtt*1.25?0.25:0.05);
  clockAnchor=0;
}
function applySnapshot(data,sentAt){
  lastContact=Date.now();online=true;
  syncClock(data.serverTime,sentAt);
  // Normally only newer revisions are accepted. If the server keeps answering with a
  // lower revision (e.g. a restored database), accept it after three answers in a row.
  if(data.revision>=revision||++staleAnswers>=3){state=data.state;revision=data.revision;staleAnswers=0;}
  const first=role===null;role=data.role;broadcastKey=data.broadcastKey;
  allowedTab=data.allowedTab;stationLinks=data.stationLinks||{};
  if(role!=='instructor'&&allowedTab&&tab!==allowedTab){tab=allowedTab;updateHash();}
  if(first){message();el('setup').hidden=true;showLinks();subscribe();}
  updateHash();
  repaint();
}
async function rpc(name,args){
  const {data,error}=await db.rpc(name,args);
  if(error){const e=new Error(error.message);e.uncertain=!error.code||error.code==='PGRST000';throw e;}
  return data;
}
async function refresh(){
  if(!room||!key)return;
  if(refreshing){refreshAgain=true;return refreshing;}
  refreshing=(async()=>{
    try{const sent=performance.now();const data=await rpc('kanban_room_action',{p_room:room,p_key:key});applySnapshot(data,sent);}
    catch(e){online=false;repaint();if(!state){console.warn('Kanban refresh error:',e.message);message('Unable to open this screen. Check the internet connection and your permanent link. If it keeps happening, the instructor should check the database.');}}
    finally{refreshing=null;}
  })();
  await refreshing;
  if(refreshAgain){refreshAgain=false;setTimeout(refresh,100);}
}
let lastHint=0,hintTimer=null;
function onChangeHint(){
  // A real change refreshes immediately; a burst of hints (forged or not) is limited
  // to one refresh per 300 ms, with one trailing refresh so nothing is missed.
  const now=performance.now();
  if(now-lastHint>=300){lastHint=now;refresh();return;}
  if(!hintTimer)hintTimer=setTimeout(()=>{hintTimer=null;lastHint=performance.now();refresh();},300-(now-lastHint));
}
function subscribe(){
  channel=db.channel('kanban:'+broadcastKey)
    .on('broadcast',{event:'changed'},onChangeHint)
    .subscribe(s=>{realtimeReady=s==='SUBSCRIBED';status();if(realtimeReady)refresh();});
}
async function join(params){
  if(!UUID.test(params.get('key')||''))throw new Error('Open a complete instructor or station link.');
  accessToOpen=new URLSearchParams(params);
  key=params.get('key');
  if(joining)return;
  joining=true;
  try{
    if(!room){const info=await rpc('kanban_session_info',{});if(!UUID.test(info.sessionId||''))throw new Error('The production line is not configured.');room=info.sessionId;}
    tab=TABS.includes(params.get('tab'))?params.get('tab'):'Dashboard';
    updateHash();status();await refresh();
  }finally{joining=false;}
}
function queue11(){return state.orders.filter(o=>o.status==='released');}
function queueK(cell){return state.kanbans.filter(k=>k.cell===cell&&k.status==='open');}
function countdown(){
  if(!online)return 'Waiting for connection';
  if(state.start===null)return 'STOPPED — waiting for instructor to start';
  if(isPaused())return 'Production clock paused';
  if(state.attack)return state.manualAt?'Physical kanban running':'Ransomware drill · releases on paper';
  const plan=currentPlan();
  if(state.released>=plan.batchCount)return 'All batches released';
  return 'Next batch in '+formatMMSS(nextBatchMs());
}
function nextBatchMs(){
  const plan=currentPlan(),now=isPaused()?onBeat(state.attackStart):beatNow();
  return Math.max(0,state.released*intervalMsOf(plan)-(now-onBeat(state.start+state.paused)));
}
function formatMMSS(ms){return String(Math.floor(ms/60000)).padStart(2,'0')+':'+String(Math.floor(ms%60000/1000)).padStart(2,'0');}
function serverNow(){return serverEpoch+performance.now()-clockAnchor;}
// One shared beat for everything shown in seconds: the current server second, and moments
// snapped to it. Clocks, countdowns and station timers then all flip together once a second
// (within half a second of the exact value) instead of each on its own phase.
const beatNow=()=>Math.floor(serverNow()/1000)*1000;
const onBeat=t=>Math.round(t/1000)*1000;
const setText=(node,v)=>{if(node&&node.textContent!==v)node.textContent=v;};
const wallClockFormat=new Intl.DateTimeFormat('en-US',{
  timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false,timeZoneName:'short'
});
const durationFormat=typeof Intl.DurationFormat==='function'?
  new Intl.DurationFormat('en-US',{style:'digital',hoursDisplay:'always'}):null;
function formatElapsed(start,end){
  const endMs=Math.max(start,Math.trunc(end));
  let duration;
  if(globalThis.Temporal?.Instant){
    duration=Temporal.Instant.fromEpochMilliseconds(endMs).since(
      Temporal.Instant.fromEpochMilliseconds(start),{largestUnit:'hours',smallestUnit:'seconds',roundingMode:'floor'});
  }else{
    // Fixed elapsed seconds, not calendar arithmetic; works on older tablet browsers.
    const seconds=Math.floor((endMs-start)/1000);
    duration={hours:Math.floor(seconds/3600),minutes:Math.floor(seconds/60)%60,seconds:seconds%60};
  }
  if(durationFormat)return durationFormat.format(duration);
  return [duration.hours,duration.minutes,duration.seconds].map(n=>String(n).padStart(2,'0')).join(':');
}
let lastOeeSecond=0;
function updateClocks(){
  const now=serverNow(),beat=beatNow(),wall=el('wall-clock');
  // Only touch the text when it changes: fewer repaints, steadier text on large displays.
  setText(wall,wallClockFormat.format(beat));
  if(wall.dateTime.slice(0,19)!==new Date(beat).toISOString().slice(0,19))wall.dateTime=new Date(beat).toISOString();
  const runEnd=state&&state.start!==null?(isPaused()?onBeat(state.attackStart):beat):0,runBase=state&&state.start!==null?onBeat(state.start+state.paused):0;
  setText(el('run-clock'),!state?'00:00:00':!online?'Waiting for connection':state.start===null?'00:00:00':formatElapsed(runBase,runEnd));
  // Past the target duration the run clock turns red; the run itself keeps going.
  const target=state?currentPlan().runMinutes*60000:0;
  const elapsed=state&&state.start!==null?runEnd-runBase:0;
  const over=!!state&&online&&state.start!==null&&elapsed>=target;
  el('run-clock').closest('.clock-chip').classList.toggle('overtime',over);
  setText(el('run-clock-label'),'Run time'+(state?(over?' · past '+currentPlan().runMinutes+' min target':' · '+currentPlan().runMinutes+' min target'):'')+(state&&isPaused()?' · paused':state?.attack?' · ransomware drill':''));
  setText(el('batch-clock'),state?countdown():'Waiting for production');
  // Live OEE redraws once a second (availability and the target line move with time).
  const sec=Math.floor(now/1000);
  if(tab==='OEE'&&state&&sec!==lastOeeSecond){lastOeeSecond=sec;render();}
  const skip=el('skip-batch');
  if(skip){skip.hidden=!canSkip();skip.disabled=busy||!online;}
  updateTaktTimer();updateRansomTimer();
  runSaveTick();
  const big=el('station-countdown');
  if(big&&state){
    const ms=nextBatchMs(),text=!online?'--:--':formatMMSS(ms);
    if(big.textContent!==text)big.textContent=text;
    big.classList.toggle('soon',ms<=30000);
  }
}
function btn(label,action,cls='',disabled=false){
  const admin=/^(start|attack|manualUp|restore|reset|pause|skipBatch|fault|faultClear|qcGood|qcNG|qcUndo|timerToggle|runSave)\(/.test(action);
  if(admin&&role!=='instructor')return '';
  const mutation=admin||/^complete/.test(action);
  const blocked=disabled||(mutation&&(!online||busy));
  // No inline handlers (they would block a strict Content-Security-Policy); a single
  // delegated listener runs only the allow-listed actions below.
  const [,name,arg]=/^(\w+)\((.*)\)$/.exec(action);
  // data-base keeps the button's own reason to be disabled; updateActionButtons() adds the
  // temporary saving/offline lock without rebuilding the dashboard (so nothing stays grey).
  return '<button type="button" class="'+cls+'" data-action="'+name+'"'+(arg?' data-arg="'+escapeHTML(JSON.parse(arg))+'"':'')+
    (mutation?' data-mutation="1" data-base="'+(disabled?1:0)+'"':'')+(blocked?' disabled':'')+'>'+label+'</button>';
}
function updateActionButtons(){
  document.querySelectorAll('#app button[data-mutation="1"]').forEach(b=>{b.disabled=b.dataset.base==='1'||!online||busy;});
}
function currentItem(action){
  if(action==='complete11')return queue11()[0]?.id;
  if(action==='complete6')return queueK(2)[0]?.id;
  if(action==='complete1')return queueK(1)[0]?.id;
  if(action==='completeSpare')return state.spares.find(x=>x.status==='open')?.id;
  return null;
}
async function command(action,config=null){
  if(busy||!online||!state||(celebrating&&/^complete/.test(action)))return false;
  if(pending){message('Resolve the previous action before sending another.');return false;}
  pending={p_room:room,p_key:key,p_action:action,p_request:crypto.randomUUID(),p_generation:state.generation,p_item:currentItem(action)||null,p_config:config};
  return await sendPending();
}
let celebrating=false;
function celebrate(action){
  // Confirmation for the operator: the server has registered the completion.
  const spare=action==='completeSpare';
  const overlay=document.createElement('div');overlay.className='done-overlay';overlay.setAttribute('role','status');
  overlay.innerHTML='<div class="done-badge"><svg viewBox="0 0 64 64" aria-hidden="true"><path d="M14 34 L27 47 L51 19"/></svg></div>'+
    '<p>'+(spare?'SPARE COMPLETED':'COMPLETED')+'<small>'+(spare?'Next spare is up':'Next Kanban card is up')+'</small></p>';
  celebrating=true;document.body.append(overlay);
  const work=document.querySelector('.station-work');
  if(work){work.classList.remove('card-enter');void work.offsetWidth;work.classList.add('card-enter');}
  const counter=document.querySelector('.done-counter');
  if(counter){counter.classList.remove('bump');void counter.offsetWidth;counter.classList.add('bump');}
  // The overlay also absorbs an accidental double tap until the next card is shown.
  setTimeout(()=>{overlay.remove();celebrating=false;},1150);
}
function friendlyError(raw){
  // Operators get plain instructions; the instructor also sees the original text.
  const rules=[
    [/already completed/i,'That card was already completed on another screen. This screen is now up to date.'],
    [/run was reset/i,'The run was reset by the instructor. This screen is now up to date.'],
    [/stopped or paused/i,'Production is stopped or paused. Wait for the instructor.'],
    [/conveyor fault/i,'The conveyor is down. Wait until the line is back up.'],
    [/no open work/i,'There is no open work at this station right now.'],
    [/restricted to/i,'This screen can only complete its own station\'s work.'],
  ];
  const stock=/Supermarket (\d) stockout for Model (\w)/i.exec(raw);
  if(stock)return 'Supermarket '+stock[1]+' is out of Model '+stock[2]+'. Tell the instructor.';
  const hit=rules.find(([re])=>re.test(raw));
  console.warn('Kanban action error:',raw);
  if(hit)return hit[1];
  return role==='instructor'?raw:'That action did not go through. This screen has been refreshed — please try again.';
}
async function sendPending(){
  busy=true;message();repaint();
  let completed=null;
  try{const sent=performance.now();const action=pending.p_action;const data=await rpc('kanban_production_action',pending);pending=null;applySnapshot(data,sent);
    if(/^complete/.test(action))completed=action;
    return true;}
  catch(e){
    if(e.uncertain){online=false;message('The action could not be confirmed. Reconnecting and checking the same request…');}
    else{pending=null;message(friendlyError(e.message));await refresh();}
    return false;
  }finally{
    busy=false;repaint();
    // After the final repaint, so the reveal animation runs on the card that stays.
    if(completed&&document.body.classList.contains('station-screen'))celebrate(completed);
  }
}
async function start(){
  if(starting||busy||!online||role!=='instructor')return;
  starting=true;
  try{if(scheduleIsDirty()&&!await applySchedule())return;await command('start');}
  finally{starting=false;}
}
function reset(){if(needsSavePrompt())return openRunDialog('reset');if(confirm('Reset the shared run on ALL connected devices?\n\nThis clears completed work, inventory and history for the current run. Station links and saved settings stay the same.'))return command('reset');}
function attack(){if(confirm('Trigger the ransomware simulation on ALL connected screens?\n\nEvery station locks and the run clock keeps going. It counts as downtime until you press Physical kanban is running.'))return command('attack');}
function manualUp(){if(confirm('Is the physical kanban running?\n\nDowntime stops here; from now the line counts as up, on paper cards.'))return command('manual');}
// Pause → Resume. Ransomware drill → Restore to digital, which asks how many cars were built on paper.
function restore(){return state.attack&&!isPaused()?openRestoreDialog():command('restore');}
function pause(){if(confirm('Pause production on ALL screens?\n\nThe run timer, batch releases and every station pad stop until you press Resume Production.'))return command('pause');}
// Station 15 quality log (instructor). The entry choices live here so the live OEE view can redraw every second.
// No model is preselected: the instructor picks one for every vehicle, so a run of the same
// model can't be logged by tapping Good/NG over and over.
const qc={model:null,spare:false};
async function logQuality(result){
  if(!qc.model)return;
  if(await command('quality',{model:qc.model,spare:qc.spare,result})){qc.model=null;qc.spare=false;}
  render();
}
function qcUndo(){const last=(state.quality||[]).at(-1);if(last&&confirm('Remove the last Station 15 entry (#'+last.n+', Model '+last.model+', '+(last.ok?'Good':'NG')+')?'))return command('qualityUndo');}
function fault(){return command('fault');}
function faultClear(){return command('faultClear');}
let pointerHeld=null;
document.addEventListener('pointerdown',e=>{pointerHeld=e.target;},true);
for(const t of ['pointerup','pointercancel'])document.addEventListener(t,()=>{setTimeout(()=>{pointerHeld=null;},0);},true);
function canSkip(){return role==='instructor'&&!STATION_TABS.includes(tab)&&!!state&&state.start!==null&&!state.attack&&state.released<currentPlan().batchCount;}
function skipBatch(){
  if(!canSkip()||busy||!online)return;
  const ms=nextBatchMs(),n=state.released+1;
  if(confirm('Skip ahead to batch '+n+'?\n\nThis jumps the run clock forward '+formatMMSS(ms)+' and releases batch '+n+' on every screen right now. '+
    'Stations keep their current work.\n\nFor demos and testing only: do not use it during a live production run with participants, because it changes the run timing and the results.'))
    return command('skip');
}
function complete11(){return command('complete11');}
function complete6(){return command('complete6');}
function complete1(){return command('complete1');}
function completeSpare(){return command('completeSpare');}
const ACTIONS={start,attack,manualUp,restore,rsStep:d=>restoreStep(+d),rsCancel:()=>el('restore-dialog')?.close(),rsSave:saveRestore,reset,pause,skipBatch,fault,faultClear,complete11,complete6,complete1,completeSpare,setTab:t=>setTab(t),
  qcModel:m=>{qc.model=m==='A'?'A':'T';render();},qcSpare:()=>{qc.spare=!qc.spare;render();},qcGood:()=>logQuality('good'),qcNG:()=>logQuality('ng'),qcUndo,timerToggle:()=>command('timer',{show:!!state.hideTimer}),
  histGroup:g=>{if(EVENT_GROUPS.some(x=>x[0]===g))hist.group=g;render();},histSort:()=>{hist.oldest=!hist.oldest;render();}};
document.addEventListener('click',e=>{
  const b=e.target.closest('button[data-action]');
  if(!b||b.disabled||!Object.prototype.hasOwnProperty.call(ACTIONS,b.dataset.action))return;
  ACTIONS[b.dataset.action](b.dataset.arg);
});
document.addEventListener('keydown',e=>{
  if(e.key!=='Enter'||e.repeat||!state||state.attack||state.fault!=null||e.target.closest('button,input,textarea,select,summary,a'))return;
  const f={'Station 11':complete11,'Station 6':complete6,'Station 1':complete1,'Spare Tire':completeSpare}[tab];
  if(f){e.preventDefault();f();}
});
el('join-room').addEventListener('submit',async e=>{
  e.preventDefault();message();
  try{const url=new URL(el('room-link').value);const p=new URLSearchParams(url.hash.slice(1));
    if(!UUID.test(p.get('key')||''))throw new Error('Paste a complete instructor or station link.');
    // Reload clears the previous room subscription and any in-flight requests.
    const target=new URL(location.href);target.hash=p;location.replace(target);location.reload();
  }catch(err){message(err.message);}
});
el('qr-print').addEventListener('click',()=>window.print());
el('qr-dialog').addEventListener('click',e=>{if(e.target===el('qr-dialog'))el('qr-dialog').close();});
window.addEventListener('online',()=>refresh());
window.addEventListener('offline',()=>{online=false;repaint();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
window.addEventListener('pageshow',()=>{if(room)refresh();});
window.addEventListener('hashchange',()=>location.reload());
setInterval(async()=>{
  if(!room&&accessToOpen&&!joining){join(accessToOpen).catch(e=>message(e.message));return;}
  if(room&&key&&Date.now()-lastContact>6000){online=false;repaint();}
  if(pending&&!busy){await sendPending();return;}
  await refresh();
},2000);
// Clock ticks are lined up with the shared server second (every quarter second, just after the
// boundary), so every clock and countdown flips together exactly once a second. A free-running
// 250 ms timer made seconds last 0.75-1.25 s, which looked jumpy on large screens.
function scheduleClocks(){
  let wait=250-((serverNow()%250)+250)%250+8;
  if(!Number.isFinite(wait)||wait<20||wait>260)wait=250;
  setTimeout(()=>{try{updateClocks();}finally{scheduleClocks();}},wait);
}
scheduleClocks();
document.addEventListener('DOMContentLoaded',()=>{
  updateClocks();
  let params=new URLSearchParams(location.hash.slice(1));
  if(!params.get('key'))try{
    const saved=JSON.parse(sessionStorage.getItem(INSTRUCTOR_TAB_ACCESS)||'null')||JSON.parse(localStorage.getItem(DEVICE_ACCESS)||'null');
    if(saved?.key)params=new URLSearchParams({key:saved.key,tab:params.get('tab')||saved.tab||'Dashboard'});
  }catch{}
  if(params.get('key'))join(params).catch(e=>message(e.message));
});

// ---- Restore to digital (instructor, after a ransomware drill) ----------------------------------
// The Cell Leader reports how many cars Station 11 completed on the physical kanban. They close the
// oldest released orders in Heijunka sequence (with their spare tires); the server checks the count.
const rs={built:0,busy:false,error:''};
function restoreCandidates(){
  const plan=currentPlan(),interval=intervalMsOf(plan);
  const due=Math.min(plan.batchCount,Math.floor(Math.max(0,serverNow()-state.start-state.paused)/interval)+1);
  return state.orders.slice(0,Math.min(state.orders.length,due*plan.batchSize)).filter(o=>o.status!=='complete');
}
function restoreDialogHTML(){
  const c=restoreCandidates(),n=Math.min(rs.built,c.length),pick=c.slice(0,n);
  const t=pick.filter(o=>o.model==='T').length,sp=pick.filter(o=>o.spare).length;
  const down=state.manualAt?formatMMSS(state.manualAt-state.attackStart):formatMMSS(serverNow()-state.attackStart);
  return '<div class="run-sheet restore-sheet"><h2 id="restore-dialog-title">Restore to digital</h2>'+
    '<p class="rd-when">'+(state.manualAt?'Downtime '+down+', then physical kanban for '+formatMMSS(serverNow()-state.manualAt)+'.':'Downtime '+down+'. The physical kanban was not marked as running, so all of it counts as downtime.')+'</p>'+
    '<label class="rs-label" for="rs-built">Cars completed at Station 11 on the physical kanban</label>'+
    '<div class="rs-stepper"><button type="button" data-action="rsStep" data-arg="-1" aria-label="One fewer"'+(rs.busy||n<=0?' disabled':'')+'>−</button>'+
    '<input id="rs-built" name="built" type="number" inputmode="numeric" min="0" max="'+c.length+'" step="1" value="'+n+'"'+(rs.busy?' disabled':'')+'>'+
    '<button type="button" data-action="rsStep" data-arg="1" aria-label="One more"'+(rs.busy||n>=c.length?' disabled':'')+'>+</button></div>'+
    '<p class="rs-preview">'+(n?'<b>'+esc(pick[0].id)+(n>1?' – '+esc(pick[n-1].id):'')+'</b> · '+t+' T / '+(n-t)+' A'+(sp?' · '+sp+' spare tire'+(sp>1?'s':''):''):'No cars: Station 11 starts again at <b>'+esc(c[0]?.id||'—')+'</b>.')+
      '<span class="small muted"> Up to '+c.length+' released cars, in Heijunka order.</span></p>'+
    '<p class="small muted">Stations unlock and the next batch follows the run clock. Supermarket counts stay as they were.</p>'+
    (rs.error?'<p class="rd-error" role="alert">'+esc(rs.error)+'</p>':'')+
    '<div class="rd-actions"><button type="button" data-action="rsCancel"'+(rs.busy?' disabled':'')+'>Cancel</button>'+
    '<button type="button" class="success" data-action="rsSave"'+(rs.busy||!online?' disabled':'')+'>'+(rs.busy?'Restoring…':'Restore to digital')+'</button></div></div>';
}
function paintRestore(){const d=el('restore-dialog');if(d?.open){d.innerHTML=restoreDialogHTML();}}
function openRestoreDialog(){
  let d=el('restore-dialog');
  if(!d){
    d=document.createElement('dialog');d.id='restore-dialog';d.setAttribute('aria-labelledby','restore-dialog-title');document.body.append(d);
    d.addEventListener('input',e=>{if(e.target.name==='built'){const v=Math.floor(Number(e.target.value));rs.built=Number.isFinite(v)?Math.max(0,v):0;rs.error='';
      const p=d.querySelector('.rs-preview'),tmp=document.createElement('div');tmp.innerHTML=restoreDialogHTML();p.replaceWith(tmp.querySelector('.rs-preview'));}});
    d.addEventListener('change',paintRestore);
  }
  Object.assign(rs,{built:0,busy:false,error:''});
  d.innerHTML=restoreDialogHTML();
  if(!d.open)d.showModal();
  d.querySelector('#rs-built')?.focus();
}
function restoreStep(delta){rs.built=Math.max(0,Math.min(restoreCandidates().length,rs.built+delta));rs.error='';paintRestore();}
async function saveRestore(){
  const max=restoreCandidates().length;
  if(!Number.isInteger(rs.built)||rs.built<0||rs.built>max){rs.error='Enter a whole number from 0 to '+max+'.';paintRestore();return;}
  rs.busy=true;rs.error='';paintRestore();
  const ok=await command('restore',{built:rs.built});
  rs.busy=false;
  if(ok&&!state.attack){el('restore-dialog')?.close();return;}
  rs.error=el('messages')?.textContent||'Not restored yet. Check the count and try again.';paintRestore();
}
