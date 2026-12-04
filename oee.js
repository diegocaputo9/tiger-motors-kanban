'use strict';
// Live OEE (instructor only).
//  Availability = up time ÷ planned time. Instructor pauses are planned and excluded;
//                 a ransomware drill is unplanned downtime until the physical kanban is running;
//                 after that the line is up again, on paper.
//  Performance  = vehicles completed at Station 11 ÷ vehicles that should have been
//                 completed at takt time during the up time.
//  Quality      = Good ÷ inspected, from the Station 15 log the instructor keeps here.
//  OEE          = A × P × Q.
const pct=v=>v==null?'—':Math.round(v*100)+'%';
function taktMsOf(plan){return plan.taktSeconds?plan.taktSeconds*1000:plan.runMinutes*60000/plan.totalOrders;}
function oeeStops(now){
  const list=(state.stops||[]).map(x=>({kind:['pause','fault','manual'].includes(x.kind)?x.kind:'ransom',from:+x.from,to:+x.to}));
  if(state.fault!=null)list.push({kind:'fault',from:+state.fault,to:state.attack?+state.attackStart:now,open:true});
  if(state.attack&&state.attackStart){
    const manual=!isPaused()&&state.manualAt!=null;
    list.push({kind:isPaused()?'pause':'ransom',from:+state.attackStart,to:manual?+state.manualAt:now,open:!manual});
    if(manual)list.push({kind:'manual',from:+state.manualAt,to:now,open:true});
  }
  return list;
}
// In a mass production run the students do not use the Kanban screens: Performance counts the
// vehicles checked at Station 15 instead of Station 11 completions (kanban_private.run_metrics agrees).
// Fast-forward (instructor skip-ahead) jumps the run clock; the server records each jump in
// state.skips [{at, ms}]. Live OEE counts that time as run time that passed: it raises planned and
// up time (Availability) and the takt target (Performance). runT(t) = run time at wall time t;
// elapsed counts every recorded skip (the client clock can trail the server's skip stamp by a few ms).
const skippedBefore=t=>(state?.skips||[]).reduce((n,x)=>n+(+x.at<=t?Math.max(0,+x.ms):0),0);
const runT=t=>t-state.start+skippedBefore(t);
const isMassRun=(type=state?.label?.type)=>type==='mass';
function oeeStats(now=serverNow(),type=state?.label?.type){
  if(!state)return null;
  const plan=currentPlan(),takt=taktMsOf(plan);
  // Before the run starts, return an empty frame so the dashboard still shows its layout.
  if(state.start===null)return {idle:true,plan,takt,stops:[],now,elapsed:0,planned:0,up:0,downMs:0,ransomMs:0,faultMs:0,pauseMs:0,
    produced:0,expected:0,inspected:0,good:0,ng:0,A:null,P:null,Q:null,oee:null,quality:[]};
  const stops=oeeStops(now);
  // A fast-forward made while a stop was open (e.g. during a conveyor fault) is that stop's time:
  // the line was down for the skipped minutes too, so it counts against Availability.
  const skipKind=x=>stops.find(p=>p.from<=+x.at&&(+x.at<=p.to||p.open))?.kind;
  const sum=k=>stops.filter(x=>x.kind===k).reduce((n,x)=>n+Math.max(0,x.to-x.from),0)+
    (state.skips||[]).filter(x=>skipKind(x)===k).reduce((n,x)=>n+Math.max(0,+x.ms),0);
  const manualMs=sum('manual'),pauseMs=sum('pause'),ransomMs=sum('ransom'),faultMs=sum('fault'),downMs=ransomMs+faultMs,elapsed=Math.max(0,now-state.start+skippedBefore(Infinity));
  const planned=Math.max(0,elapsed-pauseMs),up=Math.max(0,planned-downMs);
  const q=state.quality||[],good=q.filter(x=>x.ok).length,mass=isMassRun(type);
  const produced=mass?q.length:state.completed||0,expected=Math.min(plan.totalOrders,up/takt);
  const A=planned>0?up/planned:1,P=expected>=1?Math.min(1,produced/expected):null,Q=q.length?good/q.length:null;
  return {plan,takt,stops,now,elapsed,planned,up,downMs,manualMs,ransomMs,faultMs,pauseMs,produced,expected,inspected:q.length,good,ng:q.length-good,A,P,Q,oee:A*(P??1)*(Q??1),quality:q,mass};
}
function oeePercent(){return pct(oeeStats()?.oee);}
const toneOf=v=>v==null?'none':v>=.85?'good':v>=.6?'fair':'poor';
const mmss=ms=>formatMMSS(Math.max(0,ms));
function gauge(label,v,sub,main=false,extra=''){
  const c=2*Math.PI*42,val=v==null?0:Math.max(0,Math.min(1,v));
  return '<div class="gauge tone-'+toneOf(v)+(main?' gauge-main':'')+'"><div class="gauge-dial"><svg viewBox="0 0 100 100" aria-hidden="true">'+
    '<circle class="g-track" cx="50" cy="50" r="42"/><circle class="g-val" cx="50" cy="50" r="42" stroke-dasharray="'+(val*c).toFixed(1)+' '+c.toFixed(1)+'" transform="rotate(-90 50 50)"/></svg>'+
    '<div class="g-num">'+pct(v)+'</div></div><div class="g-text"><div class="g-label">'+label+'</div><div class="g-sub" title="'+esc(sub)+'">'+sub+'</div></div>'+extra+'</div>';
}
// Cumulative vehicles at Station 11 against the takt-time target. The target line stays
// flat during instructor pauses and keeps rising through ransomware downtime (that is the loss).
function paceChart(s){
  const W=720,H=270,L=44,R=14,T=14,B=34,total=s.plan.totalOrders;
  const xMax=Math.max(s.plan.runMinutes*60000+s.pauseMs,s.elapsed,60000);
  const x=t=>L+(W-L-R)*Math.min(1,t/xMax),y=n=>T+(H-T-B)*(1-n/total);
  const pausedBefore=t=>s.stops.filter(p=>p.kind==='pause').reduce((n,p)=>n+Math.max(0,Math.min(t,runT(p.to))-runT(p.from)),0);
  const target=t=>Math.min(total,Math.max(0,t-pausedBefore(t))/s.takt);
  const pts=n=>Array.from({length:n+1},(_,i)=>xMax*i/n);
  const line=ts=>ts.map((t,i)=>(i?'L':'M')+x(t).toFixed(1)+' '+y(target(t)).toFixed(1)).join(' ');
  const past=pts(120).filter(t=>t<=s.elapsed).concat(s.elapsed),future=[s.elapsed].concat(pts(120).filter(t=>t>s.elapsed));
  const done=s.idle?[]:s.mass?s.quality.map(q=>runT(+q.at)).sort((a,b)=>a-b):(state.orders||[]).filter(o=>o.status==='complete'&&o.doneAt).map(o=>runT(+o.doneAt)).sort((a,b)=>a-b);
  let path='M'+x(0)+' '+y(0),n=0;
  for(const t of done){path+=' H'+x(t).toFixed(1)+' V'+y(++n).toFixed(1);}
  path+=' H'+x(s.elapsed).toFixed(1);
  const step=s.plan.runMinutes>30?10:5,ticks=[];
  for(let m=0;m*60000<=xMax;m+=step)ticks.push(m);
  const yTicks=[0,Math.round(total/2),total];
  return '<svg class="pace-chart" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Vehicles completed: '+s.produced+'; target now: '+Math.floor(s.expected)+'">'+
    s.stops.map(p=>'<rect class="band-'+p.kind+'" x="'+x(runT(p.from)).toFixed(1)+'" y="'+T+'" width="'+Math.max(1.5,x(runT(p.to))-x(runT(p.from))).toFixed(1)+'" height="'+(H-T-B)+'"/>').join('')+
    yTicks.map(v=>'<line class="grid-line" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text class="axis" x="'+(L-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+v+'</text>').join('')+
    ticks.map(m=>'<text class="axis" x="'+x(m*60000)+'" y="'+(H-10)+'" text-anchor="middle">'+m+'′</text>').join('')+
    '<path class="target-line" d="'+line(past)+'"/><path class="target-line future" d="'+line(future)+'"/>'+
    '<path class="actual-line" d="'+path+'"/>'+
    (s.idle?'':'<line class="now-line" x1="'+x(s.elapsed)+'" x2="'+x(s.elapsed)+'" y1="'+T+'" y2="'+(H-B)+'"/>'+
    '<circle class="actual-dot" cx="'+x(s.elapsed)+'" cy="'+y(s.produced)+'" r="5"/>')+'</svg>';
}
function uptimeBar(s){
  const W=720,H=26,span=Math.max(s.elapsed,1),x=t=>W*Math.min(1,Math.max(0,t)/span);
  return '<svg class="uptime-bar" viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="none" aria-hidden="true"><rect class="seg-up" x="0" y="0" width="'+W+'" height="'+H+'" rx="6"/>'+
    s.stops.map(p=>'<rect class="seg-'+p.kind+'" x="'+x(runT(p.from)).toFixed(1)+'" y="0" width="'+Math.max(2,x(runT(p.to))-x(runT(p.from))).toFixed(1)+'" height="'+H+'"/>').join('')+'</svg>';
}
function qualityBars(s){
  const rows=['A','T'].map(m=>{const e=s.quality.filter(q=>q.model===m);return [m,e.filter(q=>q.ok).length,e.filter(q=>!q.ok).length];});
  const max=Math.max(1,...rows.map(r=>r[1]+r[2])),W=300;
  return '<div class="q-bars">'+rows.map(([m,g,b])=>'<div class="q-row"><span class="model-dot '+m.toLowerCase()+'"></span><b>Model '+m+'</b>'+
    '<svg viewBox="0 0 '+W+' 18" preserveAspectRatio="none" aria-hidden="true"><rect class="q-track" width="'+W+'" height="18" rx="5"/>'+
    '<rect class="q-good" width="'+(W*g/max).toFixed(1)+'" height="18"/><rect class="q-ng" x="'+(W*g/max).toFixed(1)+'" width="'+(W*b/max).toFixed(1)+'" height="18"/></svg>'+
    '<span class="q-count">'+g+' Good · '+b+' NG</span></div>').join('')+'</div>';
}
function oeeLive(){
  const s=oeeStats();
  if(!s)return '';
  const idle=!!s.idle;
  const banner=idle?'':isPaused()?'<div class="incident paused-banner" role="status"><b>Production paused.</b> Planned stop — not counted against availability.</div>':
    state.attack?drillBanner():
    hasFault()?'<div class="incident fault-banner" role="status"><b>Conveyor fault — line down '+mmss(s.now-state.fault)+'.</b> The run clock keeps going; stations are stopped. This counts as downtime.</div>':'';
  // The slot keeps its height during a ransomware drill so the card never resizes.
  const faultBtn=idle?btn('Conveyor fault','fault()','fault-button',true):state.attack?'<span class="fault-slot" aria-hidden="true"></span>':hasFault()?
    btn('Conveyor back up','faultClear()','fault-button fault-on'):btn('Conveyor fault','fault()','fault-button');
  const specials=s.quality.filter(q=>q.spare).length;
  return banner+'<section class="panel oee-head"><div class="oee-title"><h2>Live OEE '+(idle?'<span class="idle-pill">Waiting for start</span>':'<span class="live-dot" aria-hidden="true"></span>')+'</h2>'+
    '<p class="oee-formula">'+(idle?'<span class="muted">Every card fills in live when you press Start run · world class ≈ 85%</span>':
    'A '+pct(s.A)+' × P '+pct(s.P)+' × Q '+pct(s.Q)+' = <b>'+pct(s.oee)+'</b><span class="muted"> · world class ≈ 85%</span>')+'</p></div>'+
    '<div class="gauges">'+gauge('OEE',s.oee,'Overall equipment effectiveness',true)+
    gauge('Availability',s.A,idle?'Up time vs planned time':'Up '+mmss(s.up)+' of '+mmss(s.planned)+' planned',false,faultBtn)+
    gauge('Performance',s.P,idle?'Built vs target at takt '+Math.round(s.takt/1000)+' s':s.P==null?'Starts after the first takt ('+Math.round(s.takt/1000)+' s)':s.produced+(s.mass?' checked':' built')+' vs '+s.expected.toFixed(1)+' at takt')+
    gauge('Quality',s.Q,s.inspected?s.good+' Good of '+s.inspected+' inspected':'No Station 15 checks yet')+'</div></section>'+
    '<section class="panel"><div class="chart-head"><h3>Production vs target</h3><ul class="chart-legend"><li class="lg-actual">'+(s.mass?'Checked at Station 15 (mass production)':'Completed at Station 11')+'</li><li class="lg-target">Target at takt '+Math.round(s.takt/1000)+' s</li><li class="lg-ransom">Ransomware</li><li class="lg-manual">Physical kanban</li><li class="lg-fault">Conveyor fault</li><li class="lg-pause">Paused</li></ul></div>'+
    paceChart(s)+(idle?'<p class="pace-note">Target: <b>'+s.plan.totalOrders+'</b> vehicles in '+s.plan.runMinutes+' min · one every '+Math.round(s.takt/1000)+' s</p>':'<p class="pace-note"><b>'+s.produced+'</b> '+(s.mass?'checked':'built')+' · should be <b>'+Math.floor(s.expected)+'</b> by now · '+
    (s.produced-Math.floor(s.expected)>=0?'<span class="ahead">on pace</span>':'<span class="behind">'+(Math.floor(s.expected)-s.produced)+' behind</span>')+'</p>')+
    '<h3>Uptime</h3>'+uptimeBar(s)+'<p class="uptime-legend"><span class="lg-up">Up '+mmss(s.up)+'</span><span class="lg-ransom">Ransomware '+mmss(s.ransomMs)+'</span>'+(s.manualMs?'<span class="lg-manual">Physical kanban '+mmss(s.manualMs)+' (up)</span>':'')+'<span class="lg-fault">Conveyor fault '+mmss(s.faultMs)+'</span><span class="lg-pause">Paused '+mmss(s.pauseMs)+'</span></p></section>'+
    '<section class="panel"><h3>Quality at Station 15</h3>'+qualityBars(s)+'<p class="small muted">'+s.inspected+' inspected · '+specials+' special orders · first-pass yield '+pct(s.Q)+'</p></section>';
}
function qcPanel(){
  const log=(state.quality||[]).slice().reverse(),open=state.start!==null;
  const seg=m=>'<button type="button" class="seg-btn'+(qc.model===m?' on':'')+(qc.model?'':' needs-pick')+'" data-action="qcModel" data-arg="'+m+'" aria-pressed="'+(qc.model===m)+'"><span class="model-dot '+m.toLowerCase()+'"></span>Model '+m+'</button>';
  return '<section class="panel qc-panel"><h2>Station 15 check</h2><p class="small muted">Tag each vehicle as it leaves Station 15. This log sets the Quality KPI.</p>'+
    '<div class="seg-group'+(qc.model?'':' unpicked')+'" role="group" aria-label="Model">'+seg('A')+seg('T')+'</div>'+
    '<p class="qc-hint small'+(qc.model?'':' on')+'">'+(qc.model?'Model '+qc.model+' selected':'Pick the model for this vehicle')+'</p>'+
    '<button type="button" class="chip-toggle'+(qc.spare?' on':'')+'" data-action="qcSpare" aria-pressed="'+qc.spare+'">'+(qc.spare?'✓ ':'')+'Special order (spare tire)</button>'+
    '<div class="qc-actions">'+btn('✓ Good','qcGood()','qc-good',!open||!qc.model)+btn('✕ NG','qcNG()','qc-ng',!open||!qc.model)+'</div>'+
    (open?'':'<p class="small muted">Logging opens when the run starts.</p>')+
    '<div class="qc-log-head"><h3>Log <span class="muted">('+log.length+')</span></h3>'+(log.length?btn('Undo last','qcUndo()','qc-undo'):'')+'</div>'+
    '<ol class="qc-log">'+(log.length?log.slice(0,12).map(q=>'<li class="'+(q.ok?'ok':'ng')+'"><span class="qc-n">#'+esc(q.n)+'</span><span class="model-dot '+(q.model==='A'?'a':'t')+'"></span>Model '+(q.model==='A'?'A':'T')+
      (q.spare?' <em>special</em>':'')+'<span class="qc-time">'+esc(chicagoTime.format(+q.at))+'</span><b>'+(q.ok?'Good':'NG')+'</b></li>').join(''):'<li class="empty">No vehicles logged yet.</li>')+'</ol>'+
    (log.length>12?'<p class="small muted">Showing the latest 12 of '+log.length+'.</p>':'')+'</section>';
}
function oeeView(){return '<div class="oee-layout"><div id="oee-live">'+oeeLive()+'</div><div id="oee-side">'+qcPanel()+'</div></div>';}
// Redraw only the part that changed, so a tap on the Station 15 buttons is never lost to the
// once-a-second chart refresh.
function patchOee(){
  const live=document.getElementById('oee-live'),side=document.getElementById('oee-side');
  if(!live||!side)return false;
  const a=oeeLive(),b=qcPanel();
  // Never swap the buttons out from under a press in progress (the click would be lost).
  if(live.dataset.html!==a&&!(pointerHeld&&live.contains(pointerHeld))){live.innerHTML=a;live.dataset.html=a;}
  if(side.dataset.html!==b){side.innerHTML=b;side.dataset.html=b;}
  return true;
}
