const MODELS={"11": {"A": "assets/model_a_image.png", "T": "assets/img_11_t.png"}, "6": {"A": "assets/img_6_a.png", "T": "assets/img_6_t.png"}, "1": {"A": "assets/img_1_a.png", "T": "assets/img_1_t.png"}};
function ransom(){return '<div class="attack"><div style="font-size:65px">🔒</div><h1>YOUR PRODUCTION SYSTEM IS LOCKED</h1><h2 style="color:#ff5368">RANSOMWARE INCIDENT — ACCESS DENIED</h2><div class="amount">$100,000 USD in Bitcoin</div><h2 style="color:#ff5368;margin-top:26px">You have 10 days or your system and history will be wiped clean.</h2></div>'}
function dashboard(){
  const plan=currentPlan();
  const t=state.orders.filter(o=>o.model==='T').length,a=state.orders.length-t;
  const spares=state.orders.filter(o=>o.spare).length;
  const running=state.start!==null;
  const controls='<section class="panel"><h2>Instructor dashboard</h2><p>'+plan.runMinutes+'-minute run · '+plan.totalOrders+' vehicles · '+t+' T / '+a+' A · '+spares+' Model T spare tire options · '+(plan.runMinutes===20?'4 / 4 / 4 / 3':'6')+' orders every '+plan.intervalSeconds+' seconds</p>'+
    '<div class="control-groups"><div class="row" role="group" aria-label="Run controls">'+
    btn('START TIMED RUN','start()','primary',running)+btn('RESTORE PRODUCTION','restore()','success',!state.attack)+
    '</div><div class="row risk-controls" role="group" aria-label="Disruptive actions"><span class="risk-label">Disruptive</span>'+
    btn('TRIGGER RANSOMWARE','attack()','danger',state.attack||!running)+btn('RESET RUN','reset()','outline-danger')+
    '</div></div><p class="small muted">The ransomware display is a controlled simulation. It pauses the production clock and disables station transactions. The instructor can restore production from the dashboard.</p></section>';
  const metrics='<div class="grid">'+[['Batches released',state.released+'/'+plan.batchCount],['Vehicles processed',state.completed+'/'+plan.totalOrders],['Station 6 open',queueK(2).length],['Station 1 open',queueK(1).length],['Spare tires pending',state.spares.filter(x=>x.status==='open').length]].map(x=>'<div class="tile"><div>'+x[0]+'</div><div class="big">'+x[1]+'</div></div>').join('')+'</div>';
  const note='<p class="startup-note">Stations 6 and 1 each begin with one Model T starter job. After those starters, further work follows pacemaker pulls.</p>';
  // During a run the settings are locked, so show a one-line summary and keep live numbers near the controls.
  const c=state.config||{};
  const summary='<section class="panel settings-summary"><h2>Run settings</h2><p><b>'+plan.runMinutes+' min</b> · '+plan.totalOrders+' orders · '+
    escapeHTML(c.tCount??t)+' T / '+escapeHTML(c.aCount??a)+' A · pattern <b class="pattern-chip">'+escapeHTML(c.pattern||'—')+'</b></p>'+
    '<p class="small muted">Locked while production runs. Reset Run to change them; saved settings stay selected.</p></section>';
  return (state.attack?'<div class="incident" role="status"><b>SIMULATED RANSOMWARE ACTIVE</b> — All station work and the production clock are paused. Use Restore Production to resume.</div>':'')+
    (running?controls+metrics+summary+note:controls+settingsPanel()+note+metrics);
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
  return '<div class="done-counter" role="status" aria-label="'+label+': '+count+'"><span>'+label+'</span><strong>'+String(count).padStart(2,'0')+'</strong></div>';
}
function workActions(action,enabled,remaining,label='Remaining in queue'){
  const text=action==='completeSpare'?'COMPLETE SPARE / NEXT':'COMPLETE / NEXT';
  return '<footer class="work-actions"><p>'+label+': <strong>'+remaining+'</strong></p>'+
    '<button type="button" class="primary huge next-action" data-label="'+text+'" data-has-item="'+(enabled?1:0)+'" onclick="'+action+'()">'+text+'</button>'+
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
const STATION_TITLES={'Station 11':['STATION 11','Pacemaker'],'Station 6':['STATION 6','Cell 2 replenishment'],'Station 1':['STATION 1','Cell 1 replenishment'],'Spare Tire':['SPARE TIRE','Model T option station']};
function modelBadge(model){
  const m=model==='A'?'A':'T';
  return '<div class="build-model model-'+m.toLowerCase()+'"><span class="model-badge" aria-hidden="true">'+m+'</span>MODEL '+m+'</div>';
}
function station(n){
  const q=n==='11'?queue11():queueK(n==='6'?2:1),o=q[0];
  let work;
  if(o){
    const [width,height]=IMAGE_SIZE[n][o.model];
    work='<div class="station-work"><div class="build-details">'+
      '<p class="muted">NEXT '+(n==='11'?'VEHICLE':'KANBAN')+' · <span class="card-id">'+o.id+'</span></p>'+
      modelBadge(o.model)+doneCounter(n)+
      '<p class="build-option '+(n==='11'&&o.spare?'required':'')+'">'+
      (o.startup?'Initial Model T starter job':n==='11'&&o.spare?'<span class="spare-flag">⚠ SPARE TIRE REQUIRED</span>':'Standard build')+'</p></div>'+
      '<figure class="build-preview"><img alt="Model '+o.model+' subassembly" src="'+MODELS[n][o.model]+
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
  return '<div class="panel"><h2>Heijunka schedule</h2><p>'+scheduleHelp(plan)+'</p>'+Array.from({length:plan.batchCount},(_,b)=>'<div class="batch"><b>Batch '+(b+1)+' — Minute '+(b*plan.intervalSeconds/60)+' — '+(b<state.released?'RELEASED':'WAITING')+'</b><div class="orders">'+state.orders.slice(b*plan.batchSize,(b+1)*plan.batchSize).map(o=>'<div class="order '+(o.model==='T'?'t':'')+'">'+o.id+'<br><b>Model '+o.model+'</b><br>'+(o.spare?'SPARE':'Standard')+'</div>').join('')+'</div></div>').join('')+'</div>';
}
function inventory(){return '<div class="panel"><h2>Supermarket inventory</h2><table><tr><th>Location</th><th>Model A</th><th>Model T</th></tr>'+['S1','S2'].map(s=>'<tr><td>'+s+'</td><td>'+state.inventory[s].A+'</td><td>'+state.inventory[s].T+'</td></tr>').join('')+'</table><p>Starting inventory: eight units per model in each supermarket (illustrative).</p></div>'}
function spare(){
  const q=state.spares.find(x=>x.status==='open');
  const work=q?'<div class="station-work"><div class="build-details"><p class="muted">NEXT SPARE TIRE · <span class="card-id">'+q.id+'</span></p><div class="build-model">SPARE TIRE</div>'+
    doneCounter('Spare')+'<p class="build-option">Model T option order</p></div>'+
    '<figure class="build-preview"><img alt="Spare tire with black tread, blue rim and orange center" src="assets/spare-tire.png?v=640" width="640" height="640" decoding="async"></figure></div>':
    '<div class="station-work empty-work"><div><h3>Ready for the next spare</h3><p>Waiting for Model T option order</p>'+(state.start===null?'':doneCounter('Spare'))+'</div></div>';
  return '<section class="panel station-panel">'+work+
    workActions('completeSpare',!!q,state.spares.filter(x=>x.status==='open').length,'Pending spares')+'</section>';
}
function eventHistory(){return '<div class="panel"><h2>Event history</h2><table><tr><th>Time</th><th>Event</th><th>Details</th></tr>'+state.events.map(e=>'<tr><td>'+e.time+'</td><td>'+e.type+'</td><td>'+e.details+'</td></tr>').join('')+'</table></div>'}
let renderedContent='',renderedTabs='',renderedScheduleState='';
function render(){
  if(!state)return;
  const isStation=['Station 11','Station 6','Station 1','Spare Tire'].includes(tab);
  document.body.classList.toggle('station-screen',isStation);
  const h1=document.querySelector('header h1'),title=STATION_TITLES[tab];
  const headHTML=isStation?'<span class="station-tag">'+title[0]+'</span><span class="station-sub">'+title[1]+'</span>':'Tiger Motors | Digital Heijunka &amp; Kanban';
  if(h1.innerHTML!==headHTML)h1.innerHTML=headHTML;
  document.getElementById('share').hidden=role!=='instructor'||isStation;
  const nav=document.getElementById('tabs');
  nav.hidden=role!=='instructor';
  const views=role==='instructor'?TABS:[allowedTab];
  const navHTML=views.filter(Boolean).map(t=>btn(t,'setTab('+JSON.stringify(t)+')',tab===t?'active':'')).join('');
  if(navHTML!==renderedTabs){nav.innerHTML=navHTML;renderedTabs=navHTML;}
  // busy/online only disable the fieldset; keep the form (and the cursor) while typing.
  const scheduleState=JSON.stringify({state,tab,role});
  const form=document.getElementById('schedule-form');
  if(tab==='Dashboard'&&form&&scheduleState===renderedScheduleState){
    form.querySelector('fieldset').disabled=state.start!==null||busy||!online;return;
  }
  let h;
  if(state.attack&&(tab!=='Dashboard'||role!=='instructor'))h=ransom();
  else if(tab==='Dashboard')h=dashboard();
  else if(tab==='Heijunka')h=heijunka();
  else if(tab.startsWith('Station '))h=station(tab.slice(8));
  else if(tab==='Spare Tire')h=spare();
  else if(tab==='Inventory')h=inventory();
  else h=eventHistory();
  // Leave an unchanged station's DOM and image intact during background checks.
  if(h!==renderedContent){document.getElementById('app').innerHTML=h;renderedContent=h;}
  renderedScheduleState=scheduleState;
  updateNextButton();
}
function setTab(t){if(!TABS.includes(t)||(role!=='instructor'&&t!==allowedTab))return;tab=t;updateHash();render()}
