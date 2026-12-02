'use strict';
const DEFAULT_SCHEDULE={runMinutes:40,tCount:20,aCount:10,pattern:'ATTATT'};
const SHORT_SCHEDULE={runMinutes:20,tCount:10,aCount:5,pattern:'ATTATT'};
// Advanced (beta) limits. Cycle time is fixed at 60 s until further notice.
const CYCLE_SECONDS=60,SPECIAL_GAP_SECONDS=225,ADV={minMinutes:5,maxMinutes:90,minOee:50,maxOee:100,minBatch:1,maxBatch:10};
let scheduleDraft=null,scheduleGeneration=null,advancedOpen=null;
const editedScheduleFields=new WeakSet();
function runPlan(minutes=40){
  return Number(minutes)===20?{runMinutes:20,totalOrders:15,batchSize:4,batchCount:4,intervalSeconds:300,spareCount:4}:
    {runMinutes:40,totalOrders:30,batchSize:6,batchCount:5,intervalSeconds:450,spareCount:8};
}
// Mirrors kanban_private.plan_for in the database exactly:
// takt = cycle time / OEE; orders = floor(run time / takt) so the line never overproduces;
// one Heijunka packet of batchSize cards is released every batchSize x takt.
function customPlan(minutes,oee,batchSize,special=null){
  const taktMs=Math.round(CYCLE_SECONDS*1000*100/oee),total=Math.floor(minutes*60000/taktMs),intervalMs=batchSize*taktMs;
  return {runMinutes:minutes,totalOrders:total,batchSize,batchCount:Math.ceil(total/batchSize),intervalMs,
    intervalSeconds:intervalMs/1000,spareCount:special??Math.floor(total*4/15),custom:true,oee,cycleSeconds:CYCLE_SECONDS,taktSeconds:taktMs/1000,
    specialGapSeconds:SPECIAL_GAP_SECONDS,specialGap:Math.ceil(SPECIAL_GAP_SECONDS*1000/taktMs)};
}
// Standard runs have no special orders unless the instructor ticks "Add special orders".
function planForConfig(c){
  if(c?.mode==='custom')return customPlan(Number(c.runMinutes),Number(c.oee),Number(c.batchSize),c.specialCount??null);
  const p=runPlan(c?.runMinutes);return c?.specials===true?p:{...p,spareCount:0};
}
// Special orders: mirrors kanban_private.special_slots. Order k aims at the middle of its share
// of the run, then takes the nearest eligible order (models A, T or both) at least `gap` orders
// after the previous special order; ties go to the earlier order. null when they do not fit.
function specialSlots(seq,models,n,gap){
  if(n<=0)return [];
  const total=seq.length,elig=[...seq].map((m,i)=>models.includes(m)?i:-1).filter(i=>i>=0),picks=[];let prev=null;
  for(let k=0;k<n;k++){
    const target=Math.floor((2*k+1)*total/(2*n)),lo=prev===null?0:prev+gap;
    const before=elig.filter(e=>e>=lo&&e<target).pop(),after=elig.find(e=>e>=Math.max(lo,target));
    if(before===undefined&&after===undefined)return null;
    prev=after===undefined||(before!==undefined&&target-before<=after-target)?before:after;picks.push(prev);
  }
  return picks;
}
function maxSpecial(seq,models,gap){
  for(let m=[...seq].filter(x=>models.includes(x)).length;m>=1;m--)if(specialSlots(seq,models,m,gap))return m;
  return 0;
}
// Special orders start at 0; the instructor adds them deliberately.
function defaultSpecial(){return 0;}
function intervalMsOf(plan){return plan.intervalMs??plan.intervalSeconds*1000;}
// The instructor's state carries the config: recompute from it (the stored schedule may predate a rule change).
function currentPlan(){return state?.config?planForConfig(state.config):state?.schedule||planForConfig(null);}
function fmtClock(ms){const s=Math.round(ms/1000);return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');}
function releaseLabel(ms){return ms%60000===0?'Minute '+ms/60000:'at '+fmtClock(ms);}
function batchSizes(plan){return Array.from({length:plan.batchCount},(_,b)=>Math.min(plan.batchSize,plan.totalOrders-b*plan.batchSize));}
function batchPreview(sequence,plan){return sequence.match(new RegExp('.{1,'+plan.batchSize+'}','g')).join(' · ');}
function savedSchedule(){
  if(state?.config)return {runMinutes:40,...state.config};
  const orders=state?.orders||[];
  if(orders.length!==30)return {...DEFAULT_SCHEDULE};
  const sequence=orders.map(o=>o.model).join('');
  const pattern=sequence.slice(0,6).repeat(5)===sequence?sequence.slice(0,6):sequence;
  const tCount=orders.filter(o=>o.model==='T').length;
  return {runMinutes:40,tCount,aCount:30-tCount,pattern};
}
function getScheduleDraft(){
  if(!scheduleDraft||scheduleGeneration!==state.generation){
    const c=savedSchedule(),custom=c.mode==='custom';
    scheduleDraft={runMinutes:custom?'40':String(c.runMinutes),tCount:String(c.tCount),aCount:String(c.aCount),pattern:c.pattern,
      custom,cMinutes:String(custom?c.runMinutes:40),oee:String(c.oee??75),batchSize:String(c.batchSize??6),
      specialCount:c.specialCount==null?'':String(c.specialCount),specialModels:c.specialModels||'T',specials:c.specials===true};
    scheduleGeneration=state.generation;scheduleEdited=false;
    if(advancedOpen===null)advancedOpen=custom;
  }
  return scheduleDraft;
}
function suggestedPattern(tCount,total=30,batchSize=6){
  // Prefer the familiar six-letter rhythm (ATTATT for a 2:1 mix), then the batch
  // size, then any length whose repetition gives exactly the chosen quantities.
  // Model A leads each group (ATT, not TTA), spread as evenly as possible.
  const spread=(length,t)=>Array.from({length},(_,i)=>Math.ceil((i+1)*(length-t)/length)>Math.ceil(i*(length-t)/length)?'A':'T').join('');
  const lengths=[6,batchSize,...Array.from({length:total},(_,i)=>i+1)];
  for(const length of lengths){
    if(length>total)continue;
    const pattern=spread(length,tCount*length/total);
    if([...pattern.repeat(total).slice(0,total)].filter(x=>x==='T').length===tCount)return pattern;
  }
  return spread(total,tCount);
}
function checkAdvanced(d){
  const whole=v=>/^\d+$/.test(String(v));
  if(!whole(d.cMinutes)||+d.cMinutes<ADV.minMinutes||+d.cMinutes>ADV.maxMinutes)
    return {field:'adv-minutes',error:'Run time must be a whole number from '+ADV.minMinutes+' to '+ADV.maxMinutes+' minutes (cycle time is fixed at 60 s).'};
  if(!whole(d.oee)||+d.oee<ADV.minOee||+d.oee>ADV.maxOee)
    return {field:'adv-oee',error:'OEE must be a whole number from '+ADV.minOee+'% to '+ADV.maxOee+'%.'};
  if(!whole(d.batchSize)||+d.batchSize<ADV.minBatch||+d.batchSize>ADV.maxBatch)
    return {field:'adv-batch',error:'Packet size must be from '+ADV.minBatch+' to '+ADV.maxBatch+' cards.'};
  const plan=customPlan(+d.cMinutes,+d.oee,+d.batchSize);
  if(plan.batchSize>plan.totalOrders)return {field:'adv-batch',error:'Packet size cannot be larger than the '+plan.totalOrders+' orders in this run.'};
  return {plan};
}
function draftPlan(d){
  if(!d.custom)return {plan:runPlan(d.runMinutes)};
  return checkAdvanced(d);
}
function checkSchedule(d=getScheduleDraft()){
  if(!d.custom&&!['20','40'].includes(String(d.runMinutes)))return {field:'run-40',error:'Choose a 20-minute or 40-minute run.'};
  const dp=draftPlan(d);if(dp.error)return dp;
  const plan=dp.plan,total=plan.totalOrders;
  if(!/^\d+$/.test(d.tCount)||Number(d.tCount)>total)return {field:'mix-t-count',error:'Enter a whole-number Model T quantity from 0 to '+total+'.'};
  if(!/^\d+$/.test(d.aCount)||Number(d.aCount)>total)return {field:'mix-a-count',error:'Enter a whole-number Model A quantity from 0 to '+total+'.'};
  const tCount=Number(d.tCount),aCount=Number(d.aCount);
  if(tCount+aCount!==total)return {field:'mix-t-count',error:'Model T and Model A quantities must total '+total+'.'};
  const pattern=d.pattern.toUpperCase().replace(/\s/g,'');
  if(!new RegExp('^[TA]{1,'+total+'}$').test(pattern))return {field:'mix-pattern',error:'Enter 1 to '+total+' letters using only T and A.'};
  const sequence=pattern.repeat(total).slice(0,total);
  const actualT=[...sequence].filter(x=>x==='T').length;
  if(actualT!==tCount)return {field:'mix-pattern',error:'This pattern produces '+actualT+' T and '+(total-actualT)+' A. Change it to match your chosen mix.'};
  if(!d.custom)return {config:{runMinutes:plan.runMinutes,tCount,aCount,pattern,...(d.specials?{specials:true}:{})},sequence,plan:d.specials?plan:{...plan,spareCount:0}};
  if(d.specialCount==='')d.specialCount=String(defaultSpecial(sequence,plan));
  if(!/^\d{1,2}$/.test(d.specialCount))return {field:'adv-special',error:'Enter a whole number of special orders.'};
  if(!['T','A','AT'].includes(d.specialModels))return {field:'adv-model-T',error:'Choose Model T, Model A or both for special orders.'};
  const special=Number(d.specialCount),fullPlan=customPlan(plan.runMinutes,plan.oee,plan.batchSize,special);
  if(!specialSlots(sequence,d.specialModels,special,fullPlan.specialGap))
    return {field:'adv-special',error:'Only '+maxSpecial(sequence,d.specialModels,fullPlan.specialGap)+' special orders fit '+SPECIAL_GAP_SECONDS+' s apart with this mix (at least '+fullPlan.specialGap+' orders apart).'};
  return {config:{mode:'custom',runMinutes:plan.runMinutes,oee:plan.oee,batchSize:plan.batchSize,tCount,aCount,pattern,specialCount:special,specialModels:d.specialModels},
    sequence,plan:fullPlan};
}
function scheduleIsDirty(){
  const result=checkSchedule(),saved=savedSchedule();
  if(!result.config)return true;
  const keys=new Set([...Object.keys(result.config),...Object.keys(saved)]);
  return [...keys].some(k=>result.config[k]!==saved[k]);
}
function scheduleHelp(plan){
  const sizes=batchSizes(plan),interval=intervalMsOf(plan);
  const times=sizes.map((_,b)=>b*interval);
  const list=a=>a.length>1?a.slice(0,-1).join(', ')+' and '+a[a.length-1]:String(a[0]);
  if(sizes.length<=6){
    const allMinutes=times.every(t=>t%60000===0);
    return plan.totalOrders+' vehicles, in batches of '+list(sizes)+(allMinutes?' at minutes '+list(times.map(t=>t/60000)):' at '+list(times.map(fmtClock)))+'.';
  }
  return plan.totalOrders+' vehicles in '+sizes.length+' packets of '+plan.batchSize+(sizes[sizes.length-1]!==plan.batchSize?' (last '+sizes[sizes.length-1]+')':'')+', one every '+fmtClock(interval)+'.';
}
function planFacts(plan){
  return plan.custom?' · OEE '+plan.oee+'% · takt '+(+plan.taktSeconds).toFixed(1).replace(/\.0$/,'')+' s · beta':'';
}
// Which T orders get a spare tire, using the same rule as fresh_with_config.
function spareFlags(sequence,plan,cfg){
  if(cfg?.mode==='custom'&&cfg.specialCount!=null){
    const slots=new Set(specialSlots(sequence,cfg.specialModels,cfg.specialCount,plan.specialGap)||[]);
    return [...sequence].map((_,i)=>slots.has(i));
  }
  const t=[...sequence].filter(x=>x==='T').length,sc=Math.min(plan.spareCount??0,t);let k=0;
  return [...sequence].map(m=>{if(m!=='T'||!t)return false;k++;return Math.floor(k*sc/t)>Math.floor((k-1)*sc/t);});
}
// Small Heijunka box: one row per packet with its release time and the cards in order.
function miniHeijunka(sequence,plan,cfg){
  const interval=intervalMsOf(plan),spares=spareFlags(sequence,plan,cfg);
  return '<div class="mini-heijunka" role="img" data-key="'+sequence+'|'+plan.batchSize+'|'+interval+'" aria-label="Heijunka preview: '+plan.batchCount+' packets">'+batchSizes(plan).map((n,b)=>
    '<div class="mini-batch"><span class="mini-time"><b>'+(b+1)+'</b> '+fmtClock(b*interval)+'</span><span class="mini-cards">'+
    [...sequence.slice(b*plan.batchSize,b*plan.batchSize+n)].map((m,i)=>'<i class="mini-card '+(m==='T'?'t':'a')+(spares[b*plan.batchSize+i]?' spare':'')+'">'+m+'</i>').join('')+
    '</span></div>').join('')+'</div>';
}
function advancedReadout(d){
  const r=checkAdvanced(d);
  if(r.error)return '<span class="adv-warn">'+escapeHTML(r.error)+'</span>';
  const p=r.plan;
  return '<dl class="adv-facts">'+
    '<div><dt>Cycle time</dt><dd>60 s <small>fixed</small></dd></div>'+
    '<div><dt>Takt time</dt><dd>'+(+p.taktSeconds).toFixed(1).replace(/\.0$/,'')+' s</dd></div>'+
    '<div><dt>Orders</dt><dd>'+p.totalOrders+'</dd></div>'+
    '<div><dt>Packets</dt><dd>'+p.batchCount+' × '+p.batchSize+'</dd></div>'+
    '<div><dt>Release every</dt><dd>'+fmtClock(p.intervalMs)+'</dd></div>'+specialFacts(d,p)+'</dl>';
}
function specialFacts(d,p){
  const seq=d.pattern.toUpperCase().replace(/\s/g,'').repeat(p.totalOrders).slice(0,p.totalOrders);
  if(!/^[TA]+$/.test(seq)||!['T','A','AT'].includes(d.specialModels))return '';
  const max=maxSpecial(seq,d.specialModels,p.specialGap);
  return '<div><dt>Special spacing</dt><dd>'+p.specialGap+'+ <small>orders · ≥'+SPECIAL_GAP_SECONDS+' s</small></dd></div>'+
    '<div><dt>Max special</dt><dd>'+max+'</dd></div>';
}
// When more special orders are asked for than fit, keep showing the preview with the
// maximum that fits, so the dots never disappear while the count is being changed.
function previewResult(result,d){
  if(result.sequence||result.field!=='adv-special'||!/^\d{1,2}$/.test(d.specialCount))return {result};
  const base=checkSchedule({...d,specialCount:'0'});if(!base.sequence)return {result};
  const max=maxSpecial(base.sequence,d.specialModels,base.plan.specialGap);
  return {result:checkSchedule({...d,specialCount:String(max)}),capped:max};
}
function previewHTML(result,d){
  const p=previewResult(result,d);
  if(!p.result.sequence)return '<p class="small muted">The Heijunka preview appears when the settings and mix agree.</p>';
  return (p.capped!=null?'<p class="preview-cap">Only '+p.capped+' special orders fit '+SPECIAL_GAP_SECONDS+' s apart. Showing '+p.capped+'.</p>':'')+
    miniHeijunka(p.result.sequence,p.result.plan,p.result.config);
}
function updatePreview(box,result,d){
  const html=previewHTML(result,d),fresh=new DOMParser().parseFromString('<div>'+html+'</div>','text/html').body.firstChild;
  const oldBox=box.querySelector('.mini-heijunka'),newBox=fresh.querySelector('.mini-heijunka');
  if(oldBox&&newBox&&oldBox.dataset.key===newBox.dataset.key){
    // Same cards in the same order: just move the red dots, so the change animates.
    const oldCards=oldBox.querySelectorAll('.mini-card'),newCards=newBox.querySelectorAll('.mini-card');
    newCards.forEach((c,i)=>oldCards[i].classList.toggle('spare',c.classList.contains('spare')));
    const oldCap=box.querySelector('.preview-cap'),newCap=fresh.querySelector('.preview-cap');
    if(newCap&&!oldCap)box.prepend(newCap);else if(!newCap&&oldCap)oldCap.remove();else if(newCap)oldCap.textContent=newCap.textContent;
    return;
  }
  box.innerHTML=html;
}
function settingsPanel(){
  const d=getScheduleDraft(),result=checkSchedule(d),dp=draftPlan(d),plan=dp.plan||runPlan(40),total=plan.totalOrders;
  const locked=state.start!==null||busy||!online;
  const preview=result.sequence?batchPreview(result.sequence,plan):'Preview appears when the mix and pattern agree.';
  const num=(id,label,val,min,max,unit)=>'<div><label for="'+id+'">'+label+'</label><div class="unit-input"><input id="'+id+'" type="number" min="'+min+'" max="'+max+'" step="1" inputmode="numeric" aria-invalid="false" aria-describedby="adv-help" value="'+escapeHTML(val)+'"><span>'+unit+'</span></div></div>';
  const mixBlock='<div class="mix-group">'+(advancedOpen?'<p class="adv-section-title">Demand mix</p>':'')+
    '<p id="mix-help" class="muted">'+scheduleHelp(plan)+' Changing a quantity suggests a matching pattern; you can edit it.</p>'+
      '<div class="schedule-fields">'+
      '<div><label for="mix-t-count">Model T quantity</label><input id="mix-t-count" name="tCount" type="number" min="0" max="'+total+'" step="1" inputmode="numeric" required aria-invalid="false" aria-describedby="mix-help" value="'+escapeHTML(d.tCount)+'"></div>'+
      '<div><label for="mix-a-count">Model A quantity</label><input id="mix-a-count" name="aCount" type="number" min="0" max="'+total+'" step="1" inputmode="numeric" required aria-invalid="false" aria-describedby="mix-help" value="'+escapeHTML(d.aCount)+'"></div>'+
      '<div class="pattern-field"><label for="mix-pattern">Repeating pattern</label><input id="mix-pattern" name="pattern" type="text" required maxlength="90" pattern="[TtAa\\s]+" autocapitalize="characters" autocorrect="off" spellcheck="false" aria-invalid="false" aria-describedby="pattern-help" value="'+escapeHTML(d.pattern)+'"></div></div>'+
      '<p id="pattern-help" class="small muted">Use T and A. The pattern repeats to fill '+total+' orders. You may also enter the full '+total+'-letter sequence.</p>'+'</div>';
  const batchPreviewBlock='<p class="schedule-preview-label">Batch preview</p><output id="mix-preview" class="sequence-preview">'+escapeHTML(preview)+'</output>';
  return '<section class="panel schedule-panel"><form id="schedule-form" method="post" aria-labelledby="schedule-heading">'+
    '<fieldset '+(locked?'disabled':'')+'><legend id="schedule-heading">Production run &amp; demand mix</legend>'+
    '<fieldset class="run-options" '+(d.custom?'disabled':'')+'><legend>Run length</legend>'+[40,20].map(m=>'<div class="run-choice"><input id="run-'+m+'" type="radio" name="runMinutes" value="'+m+'" '+(!d.custom&&Number(d.runMinutes)===m?'checked ':'')+'aria-describedby="run-help"><label for="run-'+m+'">'+m+' minutes'+(m===40?' · 30 orders (default)':' · 15 orders')+'</label></div>').join('')+
    (d.custom?'<span class="custom-badge">Advanced run active</span>':
      '<div class="specials-choice"><input type="checkbox" id="run-specials"'+(d.specials?' checked':'')+'><label for="run-specials">Add special orders (spare tire) to this run</label>'+
      '<small>'+(Number(d.runMinutes)===20?'4':'8')+' Model T orders, spread evenly · off by default</small></div>')+'</fieldset>'+
    '<p id="run-help" class="small muted">'+(d.custom?'Turn off advanced settings to choose a standard run length.':'Changing run length loads its default mix. You can then edit the quantities and pattern.')+'</p>'+
    // Advanced settings (beta): a quiet text link that expands the takt-based options.
    '<button type="button" id="adv-toggle" class="link-button" aria-expanded="'+(advancedOpen?'true':'false')+'" aria-controls="adv-panel" ><span class="link-text">Advanced settings</span><span class="beta-tag">BETA</span></button>'+
    '<div id="adv-panel" class="advanced-panel"'+(advancedOpen?'':' hidden')+'>'+
      '<label class="adv-switch"><input type="checkbox" id="adv-use"'+(d.custom?' checked':'')+'><span>Use advanced settings for this run'+(d.custom?'':' <small class="muted">· changing any setting below turns this on</small>')+'</span></label>'+
      '<div class="adv-fields">'+num('adv-minutes','Run time',d.cMinutes,ADV.minMinutes,ADV.maxMinutes,'min')+num('adv-oee','OEE',d.oee,ADV.minOee,ADV.maxOee,'%')+num('adv-batch','Packet size',d.batchSize,ADV.minBatch,ADV.maxBatch,'cards')+'</div>'+
      mixBlock+
      '<fieldset class="special-orders"><legend>Special orders <small>(spare tire)</small></legend>'+
        '<div class="special-row">'+num('adv-special','How many',d.specialCount===''?String(defaultSpecialFor(d)):d.specialCount,0,99,'orders')+
        '<div class="model-choice" role="radiogroup" aria-label="Models that can be special orders">'+[['T','Model T'],['A','Model A'],['AT','Both']].map(([v,l])=>
          '<label class="seg'+(d.specialModels===v?' on':'')+'"><input type="radio" name="specialModels" id="adv-model-'+v+'" value="'+v+'"'+(d.specialModels===v?' checked':'')+'><span>'+l+'</span></label>').join('')+
        '</div></div>'+
        '<p class="small muted">Spread evenly through the run, never closer than '+SPECIAL_GAP_SECONDS+' s apart (the cell\'s capability).</p></fieldset>'+
      '<div id="adv-readout" aria-live="polite">'+advancedReadout(d)+'</div>'+
      '<p id="adv-help" class="small muted">Cycle time is fixed at 60 s. Takt time = cycle time ÷ OEE (60 s at 80% → 75 s). Orders = run time ÷ takt time, rounded down, so the line never overproduces. Each Heijunka packet is released every packet size × takt time. Limits: '+ADV.minMinutes+'–'+ADV.maxMinutes+' min, OEE '+ADV.minOee+'–'+ADV.maxOee+'%, packets of '+ADV.minBatch+'–'+ADV.maxBatch+' cards.</p>'+
      '<p class="schedule-preview-label">Heijunka preview</p><div id="adv-preview">'+previewHTML(result,d)+'</div>'+
    '</div>'+
    (advancedOpen?'':mixBlock+batchPreviewBlock)+
    '<p id="mix-error" class="schedule-error" role="status" aria-live="polite"></p>'+
    '<div class="row"><button id="apply-schedule" type="submit" class="primary">APPLY SETTINGS</button><button id="schedule-defaults" type="button">'+(d.custom?'USE 2:1 T:A MIX':'USE '+(plan.runMinutes===20?'10T:5A':'20T:10A')+' DEFAULTS')+'</button></div>'+
    '</fieldset><p class="small muted schedule-lock-note">'+(state.start!==null?'Reset Run to change the duration or mix. Saved settings stay selected between runs.':'Apply settings, or press Start Timed Run to apply them and start production.')+'</p></form></section>';
}
const SCHEDULE_FIELD_HELP={'mix-t-count':'mix-help','mix-a-count':'mix-help','mix-pattern':'pattern-help','adv-minutes':'adv-help','adv-oee':'adv-help','adv-batch':'adv-help','adv-special':'adv-help'};
function defaultSpecialFor(d){const r=checkAdvanced(d);if(!r.plan)return 0;const seq=d.pattern.toUpperCase().replace(/\s/g,'').repeat(r.plan.totalOrders).slice(0,r.plan.totalOrders);return /^[TA]+$/.test(seq)?defaultSpecial(seq,r.plan):0;}
function clearScheduleErrors(){
  for(const id of ['run-40','run-20',...Object.keys(SCHEDULE_FIELD_HELP)]){
    const input=el(id);if(!input)continue;
    input.setCustomValidity('');input.setAttribute('aria-invalid','false');
    input.setAttribute('aria-describedby',id.startsWith('run-')?'run-help':SCHEDULE_FIELD_HELP[id]);
  }
  if(el('mix-error'))el('mix-error').textContent='';
}
function showScheduleError(result,focus=false){
  if(result.field.startsWith('adv-')&&!advancedOpen)toggleAdvanced(true);
  clearScheduleErrors();
  const input=el(result.field);if(!input)return;
  input.setCustomValidity(result.error);input.setAttribute('aria-invalid','true');
  input.setAttribute('aria-describedby',input.getAttribute('aria-describedby')+' mix-error');
  el('mix-error').textContent=result.error;
  if(focus){input.focus();input.reportValidity();}
}
// Update the dependent parts in place so the field being typed in keeps its cursor.
function refreshScheduleUI(){
  const d=getScheduleDraft(),result=checkSchedule(d),dp=draftPlan(d),plan=dp.plan;
  if(el('mix-preview'))el('mix-preview').textContent=result.sequence?batchPreview(result.sequence,result.plan):'Preview appears when the mix and pattern agree.';
  if(el('adv-readout'))el('adv-readout').innerHTML=advancedReadout(d);
  if(el('adv-preview'))updatePreview(el('adv-preview'),result,d);
  if(plan){
    el('mix-help').textContent=scheduleHelp(plan)+' Changing a quantity suggests a matching pattern; you can edit it.';
    el('pattern-help').textContent='Use T and A. The pattern repeats to fill '+plan.totalOrders+' orders. You may also enter the full '+plan.totalOrders+'-letter sequence.';
    el('mix-t-count').max=plan.totalOrders;el('mix-a-count').max=plan.totalOrders;
  }
}
const updateSchedulePreview=refreshScheduleUI;
function rerenderScheduleForm(focusId){
  // Replace only the form's contents so the rest of the dashboard stays in place.
  el('schedule-form').innerHTML=new DOMParser().parseFromString(settingsPanel(),'text/html').getElementById('schedule-form').innerHTML;
  clearScheduleErrors();
  if(focusId&&el(focusId))el(focusId).focus();
}
// Keep the T share when the custom total changes, and suggest a matching pattern.
function rebalanceMix(d,plan,share){
  const total=plan.totalOrders,t=Math.min(total,Math.max(0,Math.round(total*share)));
  d.tCount=String(t);d.aCount=String(total-t);d.pattern=suggestedPattern(t,total,plan.batchSize);
  const seq=d.pattern.repeat(total).slice(0,total),max=maxSpecial(seq,d.specialModels,plan.specialGap);
  d.specialCount=String(d.specialCount===''?defaultSpecial(seq,plan):Math.min(Number(d.specialCount)||0,max));
  if(el('adv-special'))el('adv-special').value=d.specialCount;
}
function currentTShare(d){const t=+d.tCount,a=+d.aCount;return t+a>0&&Number.isFinite(t/(t+a))?t/(t+a):2/3;}
// Editing anything in the advanced area means the instructor wants an advanced run, so
// switch it on; otherwise the preview would keep showing the standard (Model T-only) rule.
function ensureCustom(focusId){
  const d=getScheduleDraft();if(d.custom)return false;
  const share=currentTShare(d),models=d.specialModels,count=d.specialCount;
  d.custom=true;scheduleEdited=true;
  const r=checkAdvanced(d);if(r.plan)rebalanceMix(d,r.plan,share);
  d.specialModels=models;if(count!=='')d.specialCount=count;
  rerenderScheduleForm(focusId);return true;
}
function toggleAdvanced(open=!advancedOpen){
  advancedOpen=open;rerenderScheduleForm('adv-toggle');
}
function useScheduleDefaults(minutes){
  const c=Number(minutes)===20?SHORT_SCHEDULE:DEFAULT_SCHEDULE,d=getScheduleDraft();
  Object.assign(d,{runMinutes:String(c.runMinutes),tCount:String(c.tCount),aCount:String(c.aCount),pattern:c.pattern,custom:false});
  scheduleEdited=false;rerenderScheduleForm();
}
let scheduleEdited=false;
document.addEventListener('change',e=>{
  if(!e.target.closest?.('#schedule-form'))return;
  if(e.target.id==='adv-use'){
    const d=getScheduleDraft(),share=currentTShare(d);d.custom=e.target.checked;scheduleEdited=true;
    if(d.custom){const r=checkAdvanced(d);if(r.plan)rebalanceMix(d,r.plan,share);}
    else{const c=Number(d.runMinutes)===20?SHORT_SCHEDULE:DEFAULT_SCHEDULE;Object.assign(d,{tCount:String(c.tCount),aCount:String(c.aCount),pattern:c.pattern});}
    rerenderScheduleForm('adv-use');return;
  }
  if(e.target.id==='run-specials'){getScheduleDraft().specials=e.target.checked;scheduleEdited=true;return;}
  if(e.target.name==='specialModels'){
    const d=getScheduleDraft();d.specialModels=e.target.value;scheduleEdited=true;clearScheduleErrors();
    if(ensureCustom(e.target.id))return;
    document.querySelectorAll('.model-choice .seg').forEach(l=>l.classList.toggle('on',l.querySelector('input').checked));
    refreshScheduleUI();return;
  }
  if(e.target.name!=='runMinutes')return;
  // Switching length loads that mode's defaults; don't silently discard hand edits.
  if(scheduleEdited&&!confirm('Switch to the '+e.target.value+'-minute run?\n\nThis loads its default mix and replaces the quantities and pattern you edited.')){
    el('run-'+getScheduleDraft().runMinutes).checked=true;return;
  }
  useScheduleDefaults(e.target.value);el('run-'+e.target.value).focus();
});
document.addEventListener('input',e=>{
  const names={'mix-t-count':'tCount','mix-a-count':'aCount','mix-pattern':'pattern','adv-minutes':'cMinutes','adv-oee':'oee','adv-batch':'batchSize','adv-special':'specialCount'};
  const field=names[e.target.id];if(!field)return;
  const d=getScheduleDraft(),share=currentTShare(d);
  d[field]=e.target.value;editedScheduleFields.add(e.target);scheduleEdited=true;clearScheduleErrors();
  if(['cMinutes','oee','batchSize','specialCount'].includes(field)&&ensureCustom(e.target.id))return;
  if(field==='specialCount'){refreshScheduleUI();return;}
  if(['cMinutes','oee','batchSize'].includes(field)){
    // A new run time, OEE or packet size changes the order count: keep the T:A share.
    const r=checkAdvanced(d);
    if(d.custom&&r.plan){rebalanceMix(d,r.plan,share);el('mix-t-count').value=d.tCount;el('mix-a-count').value=d.aCount;el('mix-pattern').value=d.pattern;}
    refreshScheduleUI();return;
  }
  const plan=draftPlan(d).plan;
  if(plan&&field!=='pattern'&&/^\d+$/.test(e.target.value)&&Number(e.target.value)<=plan.totalOrders){
    const total=plan.totalOrders,n=Number(e.target.value),other=field==='tCount'?'aCount':'tCount';
    d[other]=String(total-n);d.pattern=suggestedPattern(Number(d.tCount),total,plan.batchSize);
    el(other==='tCount'?'mix-t-count':'mix-a-count').value=d[other];el('mix-pattern').value=d.pattern;
  }
  refreshScheduleUI();
});
document.addEventListener('focusout',e=>{
  if(!e.target.closest?.('#schedule-form')||!editedScheduleFields.has(e.target))return;
  const result=checkSchedule();if(result.error)showScheduleError(result);
});
document.addEventListener('invalid',e=>{
  if(!e.target.closest?.('#schedule-form'))return;
  e.target.setAttribute('aria-invalid','true');
  e.target.setAttribute('aria-describedby',(SCHEDULE_FIELD_HELP[e.target.id]||'mix-help')+' mix-error');
  el('mix-error').textContent=e.target.validationMessage;
},true);
document.addEventListener('submit',e=>{if(e.target.id==='schedule-form'){e.preventDefault();applySchedule();}});
document.addEventListener('click',e=>{
  if(e.target.closest?.('#adv-toggle')){toggleAdvanced();return;}
  if(e.target.id!=='schedule-defaults')return;
  const d=getScheduleDraft();
  if(d.custom){const r=checkAdvanced(d);if(r.plan){rebalanceMix(d,r.plan,2/3);rerenderScheduleForm('schedule-defaults');}return;}
  useScheduleDefaults(d.runMinutes);
});
async function applySchedule(){
  if(role!=='instructor'||state.start!==null||busy||!online)return false;
  const result=checkSchedule();
  if(result.error){showScheduleError(result,true);return false;}
  if(!el('schedule-form').reportValidity())return false;
  const ok=await command('configure',result.config);
  if(ok)message(result.config.mode==='custom'?'Advanced (beta) run saved: '+result.plan.totalOrders+' orders, takt '+result.plan.taktSeconds+' s, '+result.config.specialCount+' special orders.':'Production duration, mix and pattern saved.');
  return ok;
}
