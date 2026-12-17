const MODELS={"11": {"A": "assets/model_a_image.png", "T": "assets/img_11_t.png"}, "6": {"A": "assets/img_6_a.png", "T": "assets/img_6_t.png"}, "1": {"A": "assets/img_1_a.png", "T": "assets/img_1_t.png"}};
// Every value that comes from the database goes through escapeHTML (esc) before reaching innerHTML.
const esc=escapeHTML;
// Ransomware drill screen. Written the way real ransom notes read (victim ID, Tor contact,
// countdown, stolen-data threat, Monero, "do not" rules), for a made-up gang, KILNLOCK. The Tor
// address fails Tor's own checksum, so it can never point anywhere. On station links it covers
// the whole screen; the instructor sees it inside the station tab so the tabs stay usable.
const RANSOM_ONION='kilnl5qqnyzvcfiphgqunmprrt23jc6djc6xvnyliqfrjruv2ytgi5yr.onion';
const RANSOM_HOURS=24;
function ransomId(){const g=String(state.generation||'').replace(/[^0-9a-f]/gi,'').toUpperCase().slice(0,16).padEnd(16,'0');return g.match(/.{4}/g).join('-');}
function ransomLeft(){
  if(!state?.attackStart)return RANSOM_HOURS+':00:00';
  const left=Math.max(0,RANSOM_HOURS*3600000-(beatNow()-onBeat(state.attackStart))),sec=Math.floor(left/1000);
  return [Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60].map(n=>String(n).padStart(2,'0')).join(':');
}
function updateRansomTimer(){const t=document.getElementById('ransom-timer');if(t&&state){setText(t,ransomLeft());startTerm();}}
// Live "typing" in the ransom note, as if the attacker is typing on another computer. The whole
// script is worked out from the drill's start time with a seeded random generator, so every screen
// types the same character at the same moment, and a screen that reloads mid-drill catches up.
// Human timing: uneven keystrokes, pauses between words and after punctuation, the odd hesitation,
// and occasional typos that are backspaced and corrected. Older lines scroll up and fade.
const TERM_LINES=['hello tiger motors','your line just stopped. that was us','every minute you are down costs you money',
  'we can see all your stations.....we have access to your labs cameras','backups? we deleted them last week','your drawings are already on our server',
  'your customers will not get their cars','talk to us before the timer runs out','we did this to bigger companies than you',
  'we are patient. are you?','the price only goes up from here'];
const TERM_PINGS=['still waiting','tick tock','HAHAHAHAHA','does your plant manager know yet?','...','we are not going anywhere','clock is running','we see you walking around','nice try. that will not work','your IT guy cannot help you','we are still inside','every car you do not build is on you','we read your emails too','turning it off and on again? cute','who has the decryptor? we do','we have all the time in the world. you do not'];
const TERM_ROWS=4;
const KEY_ROWS=['qwertyuiop','asdfghjkl','zxcvbnm'];
function nearKey(ch,rnd){
  for(let r=0;r<3;r++){const i=KEY_ROWS[r].indexOf(ch);if(i<0)continue;
    const opts=[KEY_ROWS[r][i-1],KEY_ROWS[r][i+1],KEY_ROWS[r-1]?.[i],KEY_ROWS[r+1]?.[i]].filter(Boolean);
    return opts[Math.floor(rnd()*opts.length)];}
  return ch;
}
function seededRandom(seed){let a=seed>>>0;return()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};}
function typeLine(text,rnd){
  const ev=[];let t=0,out='';
  for(let i=0;i<text.length;i++){
    const ch=text[i],prev=text[i-1];
    let d=55+rnd()*85+(rnd()<.18?60+rnd()*160:0);              // uneven keystrokes, some slower
    if(prev===' ')d+=30+rnd()*140;                              // starting a new word
    if(prev&&'.,?!'.includes(prev))d+=220+rnd()*520;            // after punctuation
    if(rnd()<.035)d+=450+rnd()*1100;                            // a moment to think
    t+=d;
    if(/[a-z]/.test(ch)&&i>1&&rnd()<.04){                       // typo, noticed, backspaced, fixed
      out+=nearKey(ch,rnd);ev.push({t,s:out});
      if(rnd()<.35&&i<text.length-1){t+=60+rnd()*90;out+=text[i+1];ev.push({t,s:out});}
      t+=170+rnd()*320;
      while(out.length>i){out=out.slice(0,-1);t+=70+rnd()*60;ev.push({t,s:out});}
      t+=60+rnd()*110;
    }
    out+=ch;ev.push({t,s:out});
  }
  return ev;
}
let termPlanKey='',termPlanCache=[];
function termPlan(){
  const key=state.generation+':'+state.attackStart;
  if(key===termPlanKey)return termPlanCache;
  let h=2166136261;for(const c of key){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}
  const rnd=seededRandom(h),plan=[];let t=1600;               // the note appears, then the typing starts
  const add=(text,gap)=>{const ev=typeLine(text,rnd);plan.push({start:t,ev,end:t+ev[ev.length-1].t});t=plan[plan.length-1].end+gap;};
  TERM_LINES.forEach((x,i)=>add(x,i===0?2500+rnd()*1500:6500+rnd()*9500));
  // The first pings are always tick tock, the laugh and still waiting (in a random order); then random.
  const first=['tick tock','HAHAHAHAHA','still waiting'].sort(()=>rnd()-.5);
  for(let i=0;t<3*3600000&&i<400;i++)add(i<first.length?first[i]:TERM_PINGS[Math.floor(rnd()*TERM_PINGS.length)],35000+rnd()*40000);
  termPlanKey=key;termPlanCache=plan;return plan;
}
let termShown='',termLoop=0;
const termReduced=matchMedia('(prefers-reduced-motion: reduce)');
// Draws the terminal for this moment. Runs every animation frame while the note is up, and also
// from the clock tick, so it still fills if the browser pauses animation frames.
function termUpdate(){
  const box=document.getElementById('rw-term');
  if(!box||!state?.attack||!state.attackStart)return false;
  const e=serverNow()-state.attackStart,plan=termPlan(),rows=[];let typing=false;
  for(const l of plan){
    if(l.start>e)break;
    let s='',last=-1e9;
    if(e>=l.end||termReduced.matches)s=l.ev[l.ev.length-1].s;
    else for(const k of l.ev){if(l.start+k.t>e)break;s=k.s;last=l.start+k.t;}
    if(e-last<450)typing=true;
    rows.push(s);
  }
  const keep=rows.slice(-TERM_ROWS),html=(keep.length?keep:['']).map((x,i,a)=>'<div class="rw-line">'+esc(x)+(i===a.length-1?'<i class="rw-caret"></i>':'')+'</div>').join('');
  const sig=rows.length+'|'+html+'|'+typing;
  if(sig!==termShown){
    const grew=termShown&&rows.length>+termShown.split('|')[0];
    const inner=box.firstElementChild;inner.innerHTML=html;
    box.classList.toggle('typing',typing);
    if(grew){inner.classList.remove('shift');void inner.offsetWidth;inner.classList.add('shift');}
    termShown=sig;
  }
  return true;
}
function termTick(){termLoop=0;if(termUpdate())termLoop=requestAnimationFrame(termTick);}
function startTerm(){
  const box=document.getElementById('rw-term');
  if(!box){termShown='';return;}
  if(!box.firstElementChild.childElementCount)termShown='';
  termUpdate();
  if(!termLoop)termLoop=requestAnimationFrame(termTick);
}
function ransom(){
  return '<section class="rw'+(role==='station'?' rw-full':'')+'" role="alert" aria-label="Production system locked by ransomware (training drill)">'+
    '<header class="rw-bar"><span class="rw-brand">KILNLOCK</span><span class="rw-id">ID '+esc(ransomId())+'</span></header>'+
    '<div class="rw-body"><div class="rw-main">'+
      '<div class="rw-term" id="rw-term" aria-hidden="true"><div class="rw-term-in"></div></div>'+
      '<h1 class="rw-title">YOUR NETWORK HAS BEEN BREACHED</h1>'+
      '<p>Your production system, ERP and backups are encrypted. Nothing on this line works without our decryptor. Your files are not damaged, only locked.</p>'+
      '<p>Before encryption we downloaded <b>418 GB</b> of your data: engineering drawings, supplier contracts, payroll, customer orders. If you ignore us, all of it goes on our blog.</p>'+
      '<ul class="rw-dont"><li>do not rename or modify encrypted files</li><li>do not restart or shut down machines</li><li>do not call police or &quot;recovery&quot; companies</li></ul>'+
    '</div><div class="rw-side">'+
      '<div class="rw-price"><span>price</span><b>$100,000</b><em>in Monero (XMR)</em></div>'+
      '<div class="rw-clock"><span>price doubles and your data is published in</span><b id="ransom-timer">'+RANSOM_HOURS+':00:00</b></div>'+
      '<ol class="rw-steps"><li>Download Tor Browser</li><li>Open <code>http://'+RANSOM_ONION+'</code></li><li>Enter your ID</li></ol>'+
      '<p class="rw-proof">Send us 2 files, we decrypt them as proof.</p>'+
    '</div></div></section>';
}
const isPaused=()=>state.attack&&state.pauseKind==='pause';
// Conveyor fault: unplanned downtime. The run clock and Heijunka releases keep going,
// but no station can complete work until the instructor marks the conveyor back up.
const hasFault=()=>!!state&&state.fault!=null&&!state.attack;
function faultScreen(){return '<div class="fault-screen" role="status"><div class="fault-icon" aria-hidden="true"><i></i><i></i><i></i></div><h1>CONVEYOR FAULT</h1><p>The conveyor is down for maintenance. Hold your current work; production restarts when the line is back up.</p></div>';}
function pausedScreen(){return '<div class="paused-screen" role="status"><div class="pause-icon" aria-hidden="true"><i></i><i></i></div><h1>PRODUCTION PAUSED</h1><p>Hold your current work. The instructor will resume production shortly.</p></div>';}
function tile(label,value,warn=false){
  return '<div class="tile'+(warn?' warn':'')+'"><div>'+label+'</div><div class="big">'+esc(value)+'</div>'+(warn?'<div class="tile-note">Queue building up</div>':'')+'</div>';
}
// Instructor switch: show or hide the cycle/takt timer on every station screen (on by default).
function timerSwitch(){
  const on=!state.hideTimer;
  return '<div class="timer-switch-row">'+btn('<span class="sw" aria-hidden="true"><i></i></span>Station cycle timers <b>'+(on?'On':'Off')+'</b>','timerToggle()','timer-switch'+(on?' on':''))+
    '<span class="small muted">'+(on?'Every station shows its cycle / takt countdown.':'Hidden on every station screen. The run itself is not affected.')+'</span></div>';
}
function dashboard(){
  const plan=currentPlan();
  const t=state.orders.filter(o=>o.model==='T').length,a=state.orders.length-t;
  const spares=state.orders.filter(o=>o.spare).length;
  const running=state.start!==null;
  const ransomActive=state.attack&&!isPaused();
  const facts=[['',plan.runMinutes+' min'],['',plan.totalOrders+' vehicles'],['',t+' T / '+a+' A'],...(spares?[['',spares+' special']]:[]),['',plan.batchSize+' cards every '+fmtClock(intervalMsOf(plan))]];
  if(plan.custom)facts.push(['beta','OEE '+plan.oee+'% · takt '+(+plan.taktSeconds).toFixed(1).replace(/\.0$/,'')+' s']);
  const controls='<section class="panel run-panel"><div class="run-head"><h2>Instructor dashboard</h2><ul class="run-facts" aria-label="Run plan">'+
    facts.map(([cls,f])=>'<li'+(cls?' class="'+cls+'"':'')+'>'+f+'</li>').join('')+'</ul></div>'+
    '<div class="toolbar" role="toolbar" aria-label="Run controls">'+
    btn('Start run','start()','primary icon-play',running)+
    // During a ransomware drill the Pause / Resume slots become the physical kanban steps.
    (ransomActive?btn(state.manualAt?'Physical kanban running':'Physical kanban is running','manualUp()','manual-button icon-cards'+(state.manualAt?' on':''),!!state.manualAt)+
      btn('Restore to digital','restore()','success icon-resume'):
      btn('Pause','pause()','pause-button icon-pause',!running||state.attack||hasFault())+btn('Resume','restore()','success icon-resume',!state.attack))+
    '<span class="toolbar-gap" aria-hidden="true"></span>'+
    btn('Ransomware drill','attack()','danger icon-lock',state.attack||!running||hasFault())+btn('Reset run','reset()','outline-danger icon-reset')+
    '</div>'+timerSwitch()+runLabel()+'<p class="toolbar-hint"><b>Pause</b> stops the run timer, batch releases and every station pad until you press <b>Resume</b>; paused time does not count toward the run. '+
    'The <b>ransomware drill</b> locks every station while the run clock keeps going. It is downtime until the Cell Leader has the <b>physical kanban</b> running; '+
    'then press <b>Physical kanban is running</b>. Press <b>Restore to digital</b> when the system is back and enter the cars built on paper.</p></section>';
  // A queue above three cards is highlighted so a bottleneck stands out during the run.
  const q11=queue11().length,q6=queueK(2).length,q1=queueK(1).length;
  const sparesOpen=state.spares.filter(x=>x.status==='open').length,sparesDone=state.spares.filter(x=>x.status==='done').length;
  const metrics='<div class="grid tiles">'+
    tile('Batches released',state.released+'/'+plan.batchCount)+tile('Vehicles completed',state.completed+'/'+plan.totalOrders)+
    tile('Station 11 queue',q11,q11>3)+tile('Station 6 open',q6,q6>3)+tile('Station 1 open',q1,q1>3)+
    tile('Spares pending',sparesOpen,sparesOpen>3)+tile('Spares completed',sparesDone+'/'+spares)+
    (running?'<button type="button" class="tile tile-link" data-action="setTab" data-arg="OEE"><div>Live OEE</div><div class="big">'+oeePercent()+'</div><div class="tile-more">Open dashboard →</div></button>':'')+'</div>';
  const note='<p class="startup-note">Stations 6 and 1 each begin with one Model T starter job. After those starters, further work follows pacemaker pulls.</p>';
  // During a run the settings are locked, so show a one-line summary and keep live numbers near the controls.
  const c=state.config||{};
  const summary='<section class="panel settings-summary"><h2>Run settings'+(plan.custom?' <span class="beta-tag">ADVANCED · BETA</span>':'')+'</h2><p><b>'+plan.runMinutes+' min</b> · '+plan.totalOrders+' orders'+planFacts(plan).replace(' · beta','')+' · packets of '+plan.batchSize+' every '+fmtClock(intervalMsOf(plan))+' · '+
    esc(c.tCount??t)+' T / '+esc(c.aCount??a)+' A · pattern <b class="pattern-chip">'+esc(c.pattern||'—')+'</b></p>'+
    '<p class="small muted">Locked while production runs. Reset Run to change them; saved settings stay selected.</p></section>';
  return (isPaused()?'<div class="incident paused-banner" role="status"><b>Production paused.</b> The run timer, batch releases and all station pads are stopped. Press Resume to continue.</div>':
    state.attack?drillBanner():
    hasFault()?'<div class="incident fault-banner" role="status"><b>Conveyor fault.</b> Stations are stopped while the run clock keeps going; this counts as downtime. Clear it from the Availability card in Live OEE.</div>':'')+
    saveBanner()+(running?controls+metrics+summary+note:controls+settingsPanel()+note+metrics);
}
// Ransomware drill banner (dashboard and Live OEE): downtime until the physical kanban runs, then up time on paper.
function drillBanner(){
  if(state.manualAt)return '<div class="incident manual-banner" role="status"><b>Physical kanban running since '+formatMMSS(Math.max(0,state.manualAt-state.start))+
    '</b> (down '+formatMMSS(Math.max(0,state.manualAt-state.attackStart))+'). The line is up again on paper cards; this counts as up time. '+
    'When the system is back, press <b>Restore to digital</b> and enter the cars built.</div>';
  return '<div class="incident" role="status"><b>Ransomware drill since '+formatMMSS(Math.max(0,state.attackStart-state.start))+'.</b> Stations are locked and the run clock keeps going; '+
    'this is downtime until the Cell Leader has the physical kanban running. Then press <b>Physical kanban is running</b>.</div>';
}
const IMAGE_SIZE={
  '11':{A:[704,609],T:[746,531]},
  '6':{A:[754,540],T:[754,464]},
  '1':{A:[582,409],T:[695,349]}
};
function stationDone(n){
  if(Number.isInteger(state.stationDone))return state.stationDone;
  if(n==='11')return state.completed||0;
  if(n==='Spare')return state.spares.filter(x=>x.status==='done').length;
  return state.kanbans.filter(k=>k.cell===(n==='6'?2:1)&&k.status==='done').length;
}
function doneCounter(n){
  const count=stationDone(n),label=n==='Spare'?'Completed spares':'Completed models';
  return '<div class="done-counter" aria-label="'+label+': '+count+'"><span>'+label+'</span><strong>'+String(count).padStart(2,'0')+'</strong></div>';
}
function workActions(action,enabled,remaining,label='Remaining in queue'){
  const text=action==='completeSpare'?'COMPLETE SPARE / NEXT':'COMPLETE / NEXT';
  return '<footer class="work-actions"><p>'+label+': <strong>'+remaining+'</strong></p>'+
    '<button type="button" class="primary huge next-action" data-label="'+text+'" data-has-item="'+(enabled?1:0)+'" data-action="'+action+'">'+text+'</button>'+
    '</footer>';
}
function updateNextButton(){
  // Busy/offline changes only touch the button, so the card and its image are not rebuilt.
  const b=document.querySelector('.next-action');if(!b)return;
  const hasItem=b.dataset.hasItem==='1';
  const [text,mode]=!online?['RECONNECTING… PLEASE WAIT','offline']:busy?['SAVING…','saving']:
    !hasItem?[state.start===null?'WAITING FOR START':'WAITING FOR WORK','idle']:[b.dataset.label,''];
  if(b.textContent!==text)b.textContent=text;
  b.disabled=mode!=='';
  b.classList.toggle('is-offline',mode==='offline');b.classList.toggle('is-saving',mode==='saving');b.classList.toggle('is-idle',mode==='idle');
}
// Cycle/takt timer on the station cards. Counts down the cycle time, then the allowance
// (takt − cycle), then turns red and counts up past takt. It runs on the production clock,
// so pauses and ransomware drills freeze it; it restarts whenever a new job reaches the card.
const SPARE_TIMES={cycle:225,takt:265};
const mss=ms=>{const s=Math.max(0,Math.floor(ms/1000));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');};
function taktTimes(kind){
  if(kind==='spare')return SPARE_TIMES;
  return {cycle:60,takt:Math.max(60,Math.round(taktMsOf(currentPlan())/1000))};
}
const TAKT_WORDS={
  line:['On pace','Allowance · finish this car','Over takt · call Cell Leader (andon)'],
  cell:['On pace','Allowance · finish this kit','Over takt · call Cell Leader (andon)'],
  spare:['On pace','Allowance · finish this spare','Over takt · call Cell Leader (andon)']};
function taktTimer(kind,station){
  const t=taktTimes(kind),max=t.takt*1.2,at=v=>(v/max*100).toFixed(2)+'%';
  return '<div class="takt-timer" id="takt-timer" data-kind="'+kind+'" data-station="'+station+'" data-cycle="'+t.cycle+'" data-takt="'+t.takt+'" role="timer" aria-live="off">'+
    '<div class="tt-top"><span class="tt-phase"></span><span class="tt-num"></span></div>'+
    '<div class="tt-track"><div class="tt-fill"></div><i class="tt-mark tt-cycle" style-left="'+at(t.cycle)+'"></i><i class="tt-mark tt-takt" style-left="'+at(t.takt)+'"></i></div>'+
    '<div class="tt-labels"><span class="tt-l-cycle" style-left="'+at(t.cycle)+'">Cycle '+mss(t.cycle*1000)+'</span><span class="tt-l-takt" style-left="'+at(t.takt)+'">Takt '+mss(t.takt*1000)+'</span></div>'+
    '<p class="tt-alert"></p></div>';
}
// Production-clock time (ms since start, excluding pauses and drills).
// Only a Pause freezes it: during a ransomware drill the run clock keeps going (the physical kanban takes over).
function activeRunMs(){return state.start===null?0:(isPaused()?onBeat(state.attackStart):beatNow())-onBeat(state.paused+state.start);}
// The server stamps when each station's current job started (state.cycle, production-clock ms),
// so every screen shows the same count and switching tabs never restarts it.
const cycleSeen={};
function cycleStart(station){
  const v=state.cycle?.[station];
  if(typeof v==='number')return onBeat(v);
  const key=state.start+':'+station;
  if(cycleSeen[key]==null)cycleSeen[key]=activeRunMs();
  return cycleSeen[key];
}
function placeTaktLabels(box){
  box.querySelectorAll('[style-left]').forEach(n=>{n.style.left=n.getAttribute('style-left');});
  // Labels sit centred under their lines; if the two would touch, the takt label drops a row.
  const row=box.querySelector('.tt-labels'),c=box.querySelector('.tt-l-cycle').getBoundingClientRect(),t=box.querySelector('.tt-l-takt').getBoundingClientRect();
  row.classList.toggle('stagger',c.width>0&&c.right+8>t.left);
}
function updateTaktTimer(){
  const box=document.getElementById('takt-timer');
  if(!box||!state||state.start===null)return;
  if(!box.dataset.placed){box.dataset.placed='1';placeTaktLabels(box);}
  const e=Math.max(0,(activeRunMs()-cycleStart(box.dataset.station))/1000),cycle=+box.dataset.cycle,takt=+box.dataset.takt;
  const phase=e<cycle?0:e<takt?1:2;
  const num=phase===0?mss((cycle-e)*1000+999):phase===1?mss((takt-e)*1000+999):'+'+mss((e-takt)*1000);
  const label=['Cycle time left','Allowance left','Over takt'][phase];
  const cls='takt-timer phase-'+['cycle','allow','over'][phase]+(box.dataset.kind==='line'?' is-line':'');
  if(box.className!==cls)box.className=cls;
  const set=(sel,v)=>{const n=box.querySelector(sel);if(n.textContent!==v)n.textContent=v;};
  set('.tt-phase',label);set('.tt-num',num);set('.tt-alert',TAKT_WORDS[box.dataset.kind][phase]);
  box.querySelector('.tt-fill').style.width=Math.min(100,e/(takt*1.2)*100).toFixed(2)+'%';
}
const STATION_TABS=['Station 11','Station 6','Station 1','Spare Tire'];
const STATION_TITLES={'Station 11':['STATION 11','Pacemaker'],'Station 6':['STATION 6','Cell 2 replenishment'],'Station 1':['STATION 1','Cell 1 replenishment'],'Spare Tire':['SPARE TIRE','Model T option station']};
function modelBadge(model){
  const m=model==='A'?'A':'T';
  return '<div class="build-model model-'+m.toLowerCase()+'"><span class="model-badge" aria-hidden="true">'+m+'</span>MODEL '+m+'</div>';
}
function station(n){
  const q=n==='11'?queue11():queueK(n==='6'?2:1),o=q[0];
  let work;
  if(o){
    const m=o.model==='A'?'A':'T';
    const [width,height]=IMAGE_SIZE[n][m];
    work='<div class="station-work"><div class="build-details">'+
      '<p class="muted">'+(n==='11'?'NOW BUILDING':'CURRENT KANBAN')+'</p>'+
      modelBadge(m)+doneCounter(n)+
      '<p class="build-option '+(n==='11'&&o.spare?'required':'')+'">'+
      (o.startup?'Initial Model T starter job':n==='11'&&o.spare?'<span class="spare-flag">⚠ SPARE TIRE REQUIRED</span>':'Standard build')+'</p>'+
      (state.start!==null&&!state.hideTimer?taktTimer(n==='11'?'line':'cell',n):'')+'</div>'+
      '<figure class="build-preview"><img alt="Model '+m+' subassembly" src="'+MODELS[n][m]+
      '" width="'+width+'" height="'+height+'" decoding="async"></figure></div>';
  }else if(n==='11'&&state.start!==null&&state.released<currentPlan().batchCount){
    // Pacemaker caught up: show the time left before the next batch, large and centered.
    // The digits are filled in by updateClocks() so the card is not rebuilt every second.
    work='<div class="station-work empty-work batch-wait"><div><p class="batch-wait-label">Batch '+state.released+' complete · next batch in</p>'+
      '<div id="station-countdown" class="batch-countdown" role="timer" aria-live="off"></div>'+
      '<p>Batch '+(state.released+1)+' of '+currentPlan().batchCount+' will appear here automatically</p>'+doneCounter(n)+'</div></div>';
  }else work='<div class="station-work empty-work"><div><h3>Ready for the next job</h3><p>'+
    (state.start===null?'Waiting for the instructor to start production':n==='11'?'Waiting for next scheduled batch':'Waiting for replenishment Kanban')+
    '</p>'+(state.start===null?'':doneCounter(n))+'</div></div>';
  return '<section class="panel station-panel">'+work+
    workActions('complete'+n,!!o,q.length)+'</section>';
}
function heijunka(){
  const plan=currentPlan();
  const legend='<p class="heijunka-legend"><span class="order-key a">A</span> Model A <span class="order-key t">T</span> Model T <span class="order-key released">◻</span> Released, in progress <span class="order-key done">✓</span> Completed at Station 11</p>';
  return '<div class="panel"><h2>Heijunka schedule'+(plan.custom?' <span class="beta-tag">ADVANCED · BETA</span>':'')+'</h2><p>'+scheduleHelp(plan)+planFacts(plan).replace(' · beta','')+'</p>'+legend+Array.from({length:plan.batchCount},(_,b)=>{
    const orders=state.orders.slice(b*plan.batchSize,(b+1)*plan.batchSize);
    const done=orders.filter(o=>o.status==='complete').length;
    const status=b<state.released?(done===orders.length?'COMPLETE':'RELEASED · '+done+'/'+orders.length+' done'):b===state.released&&state.start!==null?'NEXT':'WAITING';
    return '<div class="batch'+(b===state.released&&state.start!==null?' next-batch':'')+'"><b>Batch '+(b+1)+' — '+releaseLabel(b*intervalMsOf(plan))+' — '+status+'</b><div class="orders">'+
      orders.map(o=>'<div class="order '+(o.model==='T'?'t ':'')+(o.status==='complete'?'done':o.status==='released'?'released':'')+'">'+
        (o.status==='complete'?'<span class="order-check" aria-label="completed">✓</span>':'')+esc(o.id)+'<br><b>Model '+esc(o.model)+'</b><br>'+
        (o.spare?'SPARE'+(o.option==='ready'?' ✓':''):'Standard')+'</div>').join('')+'</div></div>';
  }).join('')+'</div>';
}
function finishedGoods(){
  // Vehicles completed at Station 11 (the pacemaker), by model. The Supermarkets screen
  // receives this from the server; the instructor computes it from the full order list.
  if(state.inventory?.FG)return state.inventory.FG;
  const done=state.orders.filter(o=>o.status==='complete');
  return {A:done.filter(o=>o.model==='A').length,T:done.filter(o=>o.model==='T').length};
}
function inventory(){
  const fg=finishedGoods(),row=(name,v,cls='')=>'<tr class="'+cls+'"><th scope="row">'+name+'</th><td class="num">'+esc(v.A)+'</td><td class="num">'+esc(v.T)+'</td></tr>';
  return '<div class="panel"><h2>Supermarkets <span class="beta-tag">BETA</span></h2>'+
    '<p class="beta-note"><b>These counts are calculated, not measured.</b> Until the app is connected to the scanners it cannot see when a part actually leaves a supermarket '+
    '(the moment a Station 6 or Station 11 cycle starts), and it cannot confirm that a vehicle completed at Station 11 has reached Finished goods. Use the numbers as a guide, not a physical count.</p><table class="stock-table"><caption class="visually-hidden">Units in each supermarket and finished goods</caption>'+
    '<thead><tr><th scope="col">Location</th><th scope="col"><span class="model-dot a"></span>Model A</th><th scope="col"><span class="model-dot t"></span>Model T</th></tr></thead><tbody>'+
    row('S1',state.inventory.S1)+row('S2',state.inventory.S2)+row('Finished goods',fg,'fg-row')+'</tbody></table>'+
    '<p>Each run starts with 2 Model A and 5 Model T in S1 and in S2. Finished goods start at 0 and count vehicles completed at Station 11.</p></div>';
}
function spare(){
  const q=state.spares.find(x=>x.status==='open');
  const work=q?'<div class="station-work"><div class="build-details"><p class="muted">CURRENT SPARE</p><div class="build-model">SPARE TIRE</div>'+
    doneCounter('Spare')+'<p class="build-option">Model '+(q.model==='A'?'A':'T')+' special order</p>'+(state.start!==null&&!state.hideTimer?taktTimer('spare','spare'):'')+'</div>'+
    '<figure class="build-preview"><img alt="Spare tire with black tread, blue rim and orange center" src="assets/spare-tire.png?v=640" width="640" height="640" decoding="async"></figure></div>':
    '<div class="station-work empty-work"><div><h3>Ready for the next spare</h3><p>Waiting for Model T option order</p>'+(state.start===null?'':doneCounter('Spare'))+'</div></div>';
  return '<section class="panel station-panel">'+work+
    workActions('completeSpare',!!q,state.spares.filter(x=>x.status==='open').length,'Pending spares')+'</section>';
}
const chicagoTime=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
function eventTime(t){
  // Events are stored as "HH:MM:SS UTC"; show them in Chicago time like the header clock.
  const m=/^(\d{2}):(\d{2}):(\d{2}) UTC$/.exec(t||'');
  if(!m)return t;
  const d=new Date(serverNow());
  return chicagoTime.format(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate(),+m[1],+m[2],+m[3]));
}
// Event groups for the history filter. Anything unknown still shows under "All".
const EVENT_GROUPS=[
  ['all','All',()=>true],
  ['release','Releases',t=>/^(BATCH_RELEASE|SKIP|STARTER_JOBS)$/.test(t)],
  ['withdraw','Withdrawals',t=>/^(ST11_|ST6_|ST1_|SPARE_)/.test(t)],
  ['st15','Station 15 checks',t=>/^ST15_/.test(t)],
  ['down','Downtime',t=>/^(CYBER_ATTACK|MANUAL_KANBAN|RESTORE|CONVEYOR_)/.test(t)],
  ['run','Run control',t=>/^(START|PAUSE|RESUME|CONFIG_SAVED|RESET|TIMER_|RUN_)/.test(t)]];
const hist={group:'all',oldest:false};
const EVENT_LABELS={BATCH_RELEASE:'Batch release',SKIP:'Skipped to release',STARTER_JOBS:'Starter jobs',ST11_WITHDRAW:'Station 11 withdrawal',
  ST6_WITHDRAW_AND_CELL2_REPLENISH:'Station 6 withdrawal',ST6_STARTER_COMPLETE:'Station 6 starter done',ST1_REPLENISH:'Station 1 replenish',
  SPARE_READY:'Spare tire ready',ST15_CHECK:'Station 15 check',ST15_UNDO:'Station 15 undo',CYBER_ATTACK:'Ransomware drill',MANUAL_KANBAN:'Physical kanban running',RESTORE:'Back to digital',
  CONVEYOR_FAULT:'Conveyor fault',CONVEYOR_RESTORED:'Conveyor back up',START:'Run started',PAUSE:'Paused',RESUME:'Resumed',CONFIG_SAVED:'Settings saved',TIMER_SHOWN:'Station timers on',TIMER_HIDDEN:'Station timers off',RUN_LABEL:'Run type / group',RUN_SAVED:'Saved to history'};
const eventLabel=t=>EVENT_LABELS[t]||String(t||'');
function eventHistory(){
  const all=state.events||[],group=EVENT_GROUPS.find(g=>g[0]===hist.group)||EVENT_GROUPS[0];
  let rows=all.filter(ev=>group[2](ev.type));
  if(hist.oldest)rows=rows.slice().reverse();
  const chips=EVENT_GROUPS.map(([k,label,f])=>'<button type="button" class="hist-chip'+(hist.group===k?' on':'')+'" data-action="histGroup" data-arg="'+k+'" aria-pressed="'+(hist.group===k)+'">'+
    label+' <span class="hist-count">'+all.filter(ev=>f(ev.type)).length+'</span></button>').join('');
  return '<div class="panel"><div class="hist-head"><div><h2>Event log · current run</h2><p class="small muted">Chicago time · '+rows.length+' of '+all.length+' events</p></div>'+
    '<button type="button" class="hist-sort" data-action="histSort" aria-label="Sort by time, currently '+(hist.oldest?'oldest':'newest')+' first">'+
    '<span class="hist-arrow'+(hist.oldest?' up':'')+'" aria-hidden="true"></span>'+(hist.oldest?'Oldest first':'Newest first')+'</button></div>'+
    '<div class="hist-chips" role="group" aria-label="Filter events">'+chips+'</div>'+
    '<div class="history-scroll"><table><caption class="visually-hidden">Production events, '+(hist.oldest?'oldest':'newest')+' first</caption>'+
    '<thead><tr><th scope="col">Time</th><th scope="col">Event</th><th scope="col">Details</th></tr></thead><tbody>'+
    (rows.length?rows.map(ev=>'<tr><td class="num">'+esc(eventTime(ev.time))+'</td><td><span class="ev-tag ev-'+(EVENT_GROUPS.slice(1).find(g=>g[2](ev.type))?.[0]||'other')+'">'+esc(eventLabel(ev.type))+'</span></td><td>'+
      esc(String(ev.details||'').replace(/: GOOD$/,': Good'))+'</td></tr>').join(''):
      '<tr><td colspan="3" class="muted">'+(all.length?'No '+esc(group[1].toLowerCase())+' events in this run yet.':'No events yet in this run.')+'</td></tr>')+
    '</tbody></table></div></div>';
}
function announce(text){const live=document.getElementById('sr-live');if(live&&live.textContent!==text)live.textContent=text;}
let renderedContent='',renderedTabs='',renderedScheduleState='',refit=false;
function render(){
  if(!state)return;
  const isStation=['Station 11','Station 6','Station 1','Spare Tire'].includes(tab);
  document.body.classList.toggle('station-screen',isStation);
  document.body.classList.toggle('ransom-takeover',role==='station'&&!!state.attack&&!isPaused());
  const h1=document.querySelector('header h1'),title=STATION_TITLES[tab];
  const headHTML=isStation?'<span class="station-tag">'+title[0]+'</span><span class="station-sub">'+title[1]+'</span>':'Tiger Motors | Digital Heijunka &amp; Kanban';
  if(h1.innerHTML!==headHTML)h1.innerHTML=headHTML;
  paintTeamMark(isStation);
  document.getElementById('share').hidden=role!=='instructor'||isStation;
  const nav=document.getElementById('tabs');
  nav.hidden=role!=='instructor';
  const views=role==='instructor'?TABS:[allowedTab];
  const navHTML=views.filter(Boolean).map(t=>'<button type="button" class="'+(tab===t?'active':'')+'" data-action="setTab" data-arg="'+esc(t)+'"'+(tab===t?' aria-current="page"':'')+'>'+esc(viewLabel(t))+(t==='OEE'||t==='Inventory'?'<span class="tab-beta" aria-label="beta">BETA</span>':'')+'</button>').join('');
  if(navHTML!==renderedTabs){nav.innerHTML=navHTML;renderedTabs=navHTML;}
  // busy/online only disable the fieldset; keep the form (and the cursor) while typing.
  const scheduleState=JSON.stringify({state,tab,role});
  const form=document.getElementById('schedule-form');
  if(tab==='Dashboard'&&form&&scheduleState===renderedScheduleState){
    form.querySelector('fieldset').disabled=state.start!==null||busy||!online;updateActionButtons();return;
  }
  if(tab==='OEE'&&role==='instructor'&&renderedContent.startsWith('<div class="oee-layout">')&&patchOee()){
    renderedScheduleState=scheduleState;updateActionButtons();return;
  }
  let h;
  if(state.attack&&(!['Dashboard','OEE'].includes(tab)||role!=='instructor'))h=isPaused()?pausedScreen():ransom();
  else if(hasFault()&&isStation)h=faultScreen();
  else if(tab==='Dashboard')h=dashboard();
  else if(tab==='OEE')h=oeeView();
  else if(tab==='Heijunka')h=heijunka();
  else if(tab.startsWith('Station '))h=station(tab.slice(8));
  else if(tab==='Spare Tire')h=spare();
  else if(tab==='Inventory')h=inventory();
  else h=savedRuns()+eventHistory();
  // Leave an unchanged station's DOM and image intact during background checks.
  if(h!==renderedContent){
    // Keep keyboard focus on the same control when the view is rebuilt.
    const app=document.getElementById('app'),active=document.activeElement;
    const focusKey=app.contains(active)?(active.id?'#'+CSS.escape(active.id):active.dataset.action?'[data-action="'+active.dataset.action+'"]':null):null;
    app.innerHTML=h;renderedContent=h;
    if(tab==='OEE')patchOee();
    refit=true;
    if(focusKey){const again=app.querySelector(focusKey);if(again&&!again.disabled)again.focus({preventScroll:true});}
    if(isStation)announce(isPaused()?'Production paused by the instructor.':hasFault()?'Conveyor fault. Production stopped.':state.attack?'Production locked by the simulated ransomware incident.':
      (app.querySelector('.build-details')?.innerText||app.querySelector('.empty-work h3, .batch-wait-label')?.innerText||'').replace(/\s+/g,' ').trim());
  }
  renderedScheduleState=scheduleState;
  updateNextButton();updateActionButtons();updateTaktTimer();updateRansomTimer();startTerm();
  if(refit){refit=false;fitStation();fitRansom();
    // Fit again once the picture, fonts and timer labels have settled.
    clearTimeout(render.refitT);render.refitT=setTimeout(()=>{fitStation();fitRansom();},700);
    document.querySelector('.build-preview img')?.addEventListener('load',()=>fitStation(),{once:true});}
}
// Short laptop/desktop windows: when the left column (model, counter, timer) does not fit next to
// the picture, compact it in steps (fit-1..3) instead of letting it run into the Next row. Each
// step only touches the left column, never the footer, so the Next button stays where it is.
// iPad 11-inch layouts fit without any step and are unchanged.
// Instructor's station tab during the drill: the note gets a shorter box (header, clocks and tabs
// stay), so scale it down in steps until it fits. Station iPads use the full-screen note instead.
function fitRansom(){
  const rw=document.querySelector('.rw'),body=rw?.querySelector('.rw-body');
  if(!body)return;
  // Shrinks until the whole note fits (station links never scroll), smallest steps only on tiny windows.
  const steps=[1,.92,.85,.78,.72,.66,.6,.55,.5];
  for(const z of steps){body.style.zoom=z===1?'':String(z);if(body.scrollHeight<=body.clientHeight+1)break;}
}
function fitStation(){
  const b=document.body,steps=['fit-1','fit-2','fit-3'];
  b.classList.remove(...steps,'phone-zoom');b.style.removeProperty('--pz');
  if(!b.classList.contains('station-screen'))return;
  const work=document.querySelector('.station-work'),det=document.querySelector('.build-details');
  // Station pages never scroll: the page must fit the window and the details must fit their card.
  const pageOver=()=>document.documentElement.scrollHeight>innerHeight+1||document.documentElement.scrollWidth>innerWidth+1;
  const over=()=>pageOver()||(work&&det&&det.getBoundingClientRect().height>work.getBoundingClientRect().height+1);
  // The card's entry animation moves it while it starts; measure without it, then let it play.
  if(work)work.style.animation='none';
  if(work&&det)for(const c of steps){if(!over())break;b.classList.add(c);}
  // Last resort (very small windows): scale the whole work card down until it fits.
  if(over()){
    b.classList.add('phone-zoom');
    for(const z of [.94,.88,.82,.76,.7,.64,.58]){b.style.setProperty('--pz',z);if(!over())break;}
  }
  if(work)work.style.animation='';
}
function setTab(t){if(!TABS.includes(t)||(role!=='instructor'&&t!==allowedTab))return;tab=t;updateHash();render()}
document.fonts?.ready.then(()=>{fitStation();fitRansom();});
document.fonts?.addEventListener?.('loadingdone',()=>fitRansom());
window.addEventListener('resize',()=>{fitStation();fitRansom();const b=document.getElementById('takt-timer');if(b)placeTaktLabels(b);});
