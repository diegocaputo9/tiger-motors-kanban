'use strict';
// Production run history (instructor only).
//  * Dashboard: pick the run type (Mass / Lean / Kaizen / Training) and group (Tigers / Jungle /
//    Eagles / Industry). The choice is kept across Reset run, so the next run starts with it.
//  * From 80 % of the run time the dashboard offers "Finish & save run"; at 100 % it asks once.
//    Reset run past 80 % asks too. Saving snapshots OEE, A, P, Q and the Station 15 tags on the
//    server (kanban_run_history); saving again updates the same entry.
//  * History tab: every saved run (kept until the instructor deletes it), a class comparison by
//    group and run type per semester (Industry runs are listed but left out), edit and delete.
const RUN_TYPES=[['mass','Mass production','Mass'],['lean','Lean production','Lean'],['kaizen','Kaizen production','Kaizen'],['training','Training run','Training']];
const TEAMS=[['tigers','Tigers','Mon'],['jungle','Jungle','Tue'],['eagles','Eagles','Wed'],['industry','Industry','Guests']];
const CLASS_TEAMS=TEAMS.filter(t=>t[0]!=='industry');
const typeName=k=>RUN_TYPES.find(x=>x[0]===k)?.[2]||'Not set';
const typeLong=k=>RUN_TYPES.find(x=>x[0]===k)?.[1]||'Not set';
const teamName=k=>TEAMS.find(x=>x[0]===k)?.[1]||'Not set';
// Group logos (assets/teams, background removed, cropped to the mark). Heights in styles.css
// are matched by area so the tall tiger and the wide wordmark/eagle read as the same size.
const TEAM_LOGOS=new Set(['tigers','jungle','eagles']);
const teamLogo=(k,cls='')=>TEAM_LOGOS.has(k)?'<img class="team-logo tl-'+k+(cls?' '+cls:'')+'" src="assets/teams/'+k+'.png" alt="" draggable="false">':'';
// The selected group's logo: on Live OEE a badge in the header plus a faint watermark; on the
// station screens a group card in the time row. Stations get only the group (state.team).
let paintedMark='';
function paintTeamMark(isStation){
  const k=role==='instructor'?state.label?.team:state.team,has=TEAM_LOGOS.has(k);
  const oee=has&&!isStation&&tab==='OEE',st=has&&isStation,key=oee?k+'|o':st?k+'|s':'';
  if(key===paintedMark)return;
  paintedMark=key;
  const badge=document.getElementById('team-badge'),chip=document.getElementById('group-chip');
  badge.innerHTML=oee?teamLogo(k)+'<span>'+esc(teamName(k))+'</span>':'';badge.hidden=!oee;
  chip.innerHTML=st?teamLogo(k)+'<b>'+esc(teamName(k))+'</b>':'';chip.hidden=!st;
  for(const [el,on] of [[badge,oee],[chip,st]])if(on)el.setAttribute('aria-label','Group: '+teamName(k));else el.removeAttribute('aria-label');
  if(oee)document.body.dataset.team=k;else delete document.body.dataset.team;
}
const SAVE_AT=.8;
const runDateFmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',weekday:'short',month:'short',day:'numeric',year:'numeric'});
const runTimeFmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'});
const runPartsFmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'numeric',day:'numeric'});
function runProgress(){return !state||state.start===null?0:activeRunMs()/(currentPlan().runMinutes*60000);}
// Spring = January–May, Summer = June–July, Fall = August–December (Chicago dates).
function termOf(ms){
  const p=Object.fromEntries(runPartsFmt.formatToParts(new Date(ms)).map(x=>[x.type,x.value])),m=+p.month;
  return (m<=5?'Spring':m<=7?'Summer':'Fall')+' '+p.year;
}
function segButton(action,arg,label,on){
  return '<button type="button" class="seg-btn'+(on?' on':'')+'" data-action="'+action+'" data-arg="'+esc(arg)+'" data-mutation="1" data-base="0" aria-pressed="'+on+'"'+
    (busy||!online?' disabled':'')+'>'+label+'</button>';
}

// ---- Dashboard: label the run and offer to save it -----------------------------------------
function runLabel(){
  const l=state.label||{};
  const hint=!l.type||!l.team?'Pick the run type and group so this run can be saved to History.':
    l.type==='mass'?'<b>Mass production:</b> students do not use the Kanban screens. Log every vehicle at Station 15 (Live OEE); Performance counts those checks.':
    '<b>'+typeLong(l.type)+':</b> the full Kanban system is used. Performance counts Station 11 completions.';
  return '<div class="run-label"><div class="run-label-row"><span class="run-label-name">Run type</span><div class="seg-group run-seg" role="group" aria-label="Run type">'+
    RUN_TYPES.map(([k,,short])=>segButton('runType',k,short,l.type===k)).join('')+'</div></div>'+
    '<div class="run-label-row"><span class="run-label-name">Group</span><div class="seg-group run-seg" role="group" aria-label="Group">'+
    TEAMS.map(([k,name,day])=>segButton('runTeam',k,teamLogo(k)+name+'<small>'+day+'</small>',l.team===k)).join('')+'</div></div>'+
    '<p class="small muted run-label-hint'+(!l.type||!l.team?' needs':'')+'">'+hint+(l.team==='industry'?' Industry runs are kept in History but left out of the class comparison.':'')+'</p></div>';
}
function savedStillListed(){return !!state.saved&&(!runs.list||runs.list.some(r=>r.id===state.saved.id));}
function saveBanner(){
  if(state.start===null||role!=='instructor')return '';
  const l=state.label||{},p=runProgress();
  if(savedStillListed())return '<div class="save-banner saved" role="status"><span class="sb-check" aria-hidden="true"></span><div class="sb-text"><b>Saved to History</b> at '+
    esc(runTimeFmt.format(+state.saved.at))+' · '+esc(teamName(l.team))+' · '+esc(typeLong(l.type))+
    '<span class="small">Still running? Save again to update the same entry, then reset the run when you are done.</span></div>'+btn('Update saved run','runSave()','outline sb-btn')+'</div>';
  if(p<SAVE_AT)return '';
  return '<div class="save-banner" role="status"><span class="sb-flag" aria-hidden="true"></span><div class="sb-text"><b>'+(p>=1?'Run time reached.':'The run is over 80% complete.')+'</b>'+
    '<span class="small">Save the date, time, OEE, availability, performance, quality and Station 15 tags to History.</span></div>'+btn('Finish &amp; save run…','runSave()','primary sb-btn')+'</div>';
}
function needsSavePrompt(){return role==='instructor'&&!!state&&state.start!==null&&!savedStillListed()&&runProgress()>=SAVE_AT;}
// Re-render the dashboard when the save offer changes, and ask once when the run time is reached.
let saveKey='';
function runSaveTick(){
  if(role!=='instructor'||!state)return;
  const p=runProgress(),k=state.start===null?'':savedStillListed()?'s'+state.saved.at:p>=1?'end':p>=SAVE_AT?'80':'';
  if(k!==saveKey){saveKey=k;if(tab==='Dashboard')render();}
  if(k!=='end'||document.hidden||STATION_TABS.includes(tab)||el('run-dialog')?.open||el('qr-dialog')?.open)return;
  let asked=[];try{asked=JSON.parse(sessionStorage.getItem('tm-save-asked')||'[]');}catch{}
  if(asked.includes(state.generation))return;
  try{sessionStorage.setItem('tm-save-asked',JSON.stringify(asked.concat(state.generation).slice(-20)));}catch{}
  openRunDialog('save');
}

// ---- Save / edit dialog ------------------------------------------------------------------------
const dlg={mode:null,run:null,type:null,team:null,busy:false,error:''};
function runDialogEl(){
  let d=el('run-dialog');
  if(!d){
    d=document.createElement('dialog');d.id='run-dialog';d.setAttribute('aria-labelledby','run-dialog-title');document.body.append(d);
    d.addEventListener('close',()=>{dlg.mode=null;dlg.run=null;});
    d.addEventListener('click',e=>{if(e.target===d&&!dlg.busy&&dlg.mode!=='add')d.close();});
  }
  return d;
}
// ---- Manual entry (instructor): a run that was not saved, or was deleted by mistake ------------
// Date and start time are Chicago time, like the rest of History. OEE fills in as A × P × Q until
// the instructor types a value of their own.
const chicagoParts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function chicagoMs(date,time){
  const [y,mo,d]=date.split('-').map(Number),[h,mi]=time.split(':').map(Number),want=Date.UTC(y,mo-1,d,h,mi);
  let t=want;
  for(let i=0;i<3;i++){const p=Object.fromEntries(chicagoParts.formatToParts(new Date(t)).map(x=>[x.type,+x.value]));
    t+=want-Date.UTC(p.year,p.month-1,p.day,p.hour%24,p.minute);}
  return t;
}
function chicagoToday(){const p=Object.fromEntries(chicagoParts.formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;}
const pctIn=v=>{if(v===''||v==null)return null;const n=Number(v);return Number.isFinite(n)&&n>=0&&n<=100?n:NaN;};
function addFormState(){
  const f=dlg.form,A=pctIn(f.A),P=pctIn(f.P),Q=pctIn(f.Q),O=pctIn(f.oee),min=Number(f.minutes);
  const errs=[];
  if(!f.date||!f.time)errs.push(!f.date?'the date and start time':'the start time');
  if(!(Number.isInteger(min)&&min>=1&&min<=600))errs.push('a run length of 1–600 min');
  if([A,P,Q].some(v=>v==null||Number.isNaN(v))||Number.isNaN(O))errs.push('availability, performance and quality (0–100%; OEE too if you type it)');
  if(f.date&&f.date>chicagoToday())errs.push('a date that is not in the future');
  return {ok:!errs.length&&!!dlg.type&&!!dlg.team,errs,A,P,Q,O,min};
}
function autoOee(){const f=dlg.form,A=pctIn(f.A),P=pctIn(f.P),Q=pctIn(f.Q);
  return [A,P,Q].every(v=>v!=null&&!Number.isNaN(v))?String(Math.round(A*P*Q/1e4*10)/10):'';}
function addFormHTML(){
  const f=dlg.form,st=addFormState(),field=(name,label,attrs,unit='')=>'<label class="af-field"><span>'+label+'</span><span class="af-input">'+
    '<input name="'+name+'" value="'+esc(f[name])+'" '+attrs+(dlg.busy?' disabled':'')+'>'+(unit?'<i>'+unit+'</i>':'')+'</span></label>';
  const pctAttrs='type="number" inputmode="decimal" min="0" max="100" step="0.1" placeholder="0–100"';
  return '<div class="af-grid af-when">'+field('date','Date','type="date" required max="'+chicagoToday()+'" min="2020-01-01"')+field('time','Start time','type="time" required')+
      field('minutes','Run length','type="number" inputmode="numeric" min="1" max="600" step="1" required','min')+'</div>'+
    '<div class="af-grid af-kpis">'+field('oee','OEE',pctAttrs+' aria-describedby="af-oee-hint"','%')+field('A','Availability',pctAttrs+' required','%')+
      field('P','Performance',pctAttrs+' required','%')+field('Q','Quality',pctAttrs+' required','%')+'</div>'+
    '<p class="small muted af-hint" id="af-oee-hint">OEE fills in as A × P × Q; type your own value to override it.</p>'+
    '<label class="af-field af-note"><span>Note <small>(optional)</small></span><span class="af-input"><input name="note" maxlength="300" value="'+esc(f.note)+'" placeholder="e.g. Re-entered from the paper log"'+(dlg.busy?' disabled':'')+'></span></label>'+
    (st.errs.length&&dlg.tried?'<p class="rd-need">Please enter '+esc(st.errs.join(' · '))+'.</p>':'');
}
document.addEventListener('input',e=>{
  const i=e.target;
  if(dlg.mode!=='add'||!i.name||!i.closest('#run-dialog'))return;
  dlg.form[i.name]=i.value;
  if(i.name==='oee')dlg.oeeTyped=i.value!=='';
  if(['A','P','Q'].includes(i.name)&&!dlg.oeeTyped){const v=autoOee(),o=el('run-dialog').querySelector('input[name="oee"]');dlg.form.oee=v;if(o)o.value=v;}
});
function openRunDialog(mode,run=null){
  const l=run?{type:run.type,team:run.team}:(state.label||{});
  Object.assign(dlg,{mode,run,type:l.type||null,team:l.team||null,busy:false,error:'',tried:false});
  if(mode==='add'){dlg.type=null;dlg.team=null;dlg.form={date:chicagoToday(),time:'',minutes:'40',oee:'',A:'',P:'',Q:'',note:''};dlg.oeeTyped=false;}
  const d=runDialogEl();d.innerHTML=runDialogHTML();
  if(!d.open)d.showModal();
}
function paintRunDialog(){const d=el('run-dialog');if(d?.open&&dlg.mode)d.innerHTML=runDialogHTML();}
function statPills(m){
  return '<div class="rd-stats">'+[['OEE',m.oee],['Availability',m.A],['Performance',m.P],['Quality',m.Q]].map(([n,v],i)=>
    '<div class="rd-stat tone-'+toneOf(v)+(i?'':' main')+'"><span>'+n+'</span><b>'+pct(v)+'</b></div>').join('')+'</div>';
}
function runDialogHTML(){
  if(dlg.mode==='add')return addDialogHTML();
  const edit=dlg.mode==='edit',r=dlg.run;
  let when,stats,s15;
  if(edit){when=r.start;stats=r.metrics;s15=r.metrics;}
  else{const s=oeeStats(serverNow(),dlg.type);when=state.start;stats=s;s15=s;}
  const end=edit?r.end:serverNow(),ready=!!dlg.type&&!!dlg.team;
  const title=edit?'Edit saved run':dlg.mode==='reset'?'Save this run before resetting?':'Save this run to History';
  const typeSeg=RUN_TYPES.map(([k,,short])=>'<button type="button" class="seg-btn'+(dlg.type===k?' on':'')+'" data-action="dlgType" data-arg="'+k+'" aria-pressed="'+(dlg.type===k)+'">'+short+'</button>').join('');
  const teamSeg=TEAMS.map(([k,name,day])=>'<button type="button" class="seg-btn'+(dlg.team===k?' on':'')+'" data-action="dlgTeam" data-arg="'+k+'" aria-pressed="'+(dlg.team===k)+'">'+teamLogo(k)+name+'<small>'+day+'</small></button>').join('');
  const go=edit?'Save changes':dlg.mode==='reset'?'Save &amp; reset':'Save to History';
  return '<div class="run-sheet"><h2 id="run-dialog-title">'+title+'</h2>'+
    '<p class="rd-when">'+esc(runDateFmt.format(+when))+' · '+esc(runTimeFmt.format(+when))+' – '+esc(runTimeFmt.format(+end))+(edit?' · '+esc(r.runMinutes)+' min run':'')+'</p>'+
    statPills(stats)+(edit&&r.metrics?.manual?'<p class="small muted rd-s15">Entered manually'+(r.metrics.note?' · '+esc(r.metrics.note):'')+'</p>':
    '<p class="small muted rd-s15">Station 15: '+esc(s15.good)+' Good · '+esc(s15.ng)+' NG of '+esc(s15.inspected)+' inspected'+
    (edit?'':' · values as of now; saving again later updates them')+'</p>')+
    '<div class="rd-field"><span class="run-label-name">Run type</span><div class="seg-group run-seg" role="group" aria-label="Run type">'+typeSeg+'</div></div>'+
    '<div class="rd-field"><span class="run-label-name">Group</span><div class="seg-group run-seg" role="group" aria-label="Group">'+teamSeg+'</div></div>'+
    (ready?'':'<p class="rd-need">Choose the run type and group.</p>')+
    (dlg.error?'<p class="rd-error" role="alert">'+esc(dlg.error)+'</p>':'')+
    '<div class="rd-actions"><button type="button" data-action="dlgCancel"'+(dlg.busy?' disabled':'')+'>Cancel</button>'+
    (dlg.mode==='reset'?'<button type="button" class="outline-danger" data-action="dlgResetOnly"'+(dlg.busy?' disabled':'')+'>Reset without saving</button>':'')+
    '<button type="button" class="primary" data-action="dlgSave"'+(!ready||dlg.busy||(!edit&&!online)?' disabled':'')+'>'+(dlg.busy?'Saving…':go)+'</button></div></div>';
}
function segsHTML(){
  return '<div class="rd-field"><span class="run-label-name">Run type</span><div class="seg-group run-seg" role="group" aria-label="Run type">'+
      RUN_TYPES.map(([k,,short])=>'<button type="button" class="seg-btn'+(dlg.type===k?' on':'')+'" data-action="dlgType" data-arg="'+k+'" aria-pressed="'+(dlg.type===k)+'">'+short+'</button>').join('')+'</div></div>'+
    '<div class="rd-field"><span class="run-label-name">Group</span><div class="seg-group run-seg" role="group" aria-label="Group">'+
      TEAMS.map(([k,name,day])=>'<button type="button" class="seg-btn'+(dlg.team===k?' on':'')+'" data-action="dlgTeam" data-arg="'+k+'" aria-pressed="'+(dlg.team===k)+'">'+teamLogo(k)+name+'<small>'+day+'</small></button>').join('')+'</div></div>';
}
function addDialogHTML(){
  return '<div class="run-sheet add-sheet"><h2 id="run-dialog-title">Add a run manually</h2>'+
    '<p class="rd-when">For a run that was not saved or was deleted. Chicago time.</p>'+addFormHTML()+segsHTML()+
    (dlg.tried&&(!dlg.type||!dlg.team)?'<p class="rd-need">Choose the run type and group.</p>':'')+
    (dlg.error?'<p class="rd-error" role="alert">'+esc(dlg.error)+'</p>':'')+
    '<div class="rd-actions"><button type="button" data-action="dlgCancel"'+(dlg.busy?' disabled':'')+'>Cancel</button>'+
    '<button type="button" class="primary" data-action="dlgSave"'+(dlg.busy||!online?' disabled':'')+'>'+(dlg.busy?'Adding…':'Add to History')+'</button></div></div>';
}
async function dlgAdd(){
  const st=addFormState();dlg.tried=true;
  if(!st.ok){paintRunDialog();return;}
  const f=dlg.form,start=chicagoMs(f.date,f.time);
  dlg.busy=true;dlg.error='';paintRunDialog();
  try{
    const data=await rpc('kanban_run_history',{p_room:room,p_key:key,p_action:'add',p_data:{type:dlg.type,team:dlg.team,start,minutes:st.min,
      A:st.A/100,P:st.P/100,Q:st.Q/100,oee:(st.O??Math.round(st.A*st.P*st.Q/1e4*10)/10)/100,note:f.note.trim()}});
    runs.list=data.runs||[];dlg.busy=false;runDialogEl().close();render();
  }catch(e){dlg.error=e.message;dlg.busy=false;paintRunDialog();}
}
async function dlgSave(){
  if(dlg.mode==='add'){if(!dlg.busy)dlgAdd();return;}
  if(dlg.busy||!dlg.type||!dlg.team||!dlg.mode)return;
  const mode=dlg.mode,d=runDialogEl();
  dlg.busy=true;dlg.error='';paintRunDialog();
  try{
    if(mode==='edit'){
      const data=await rpc('kanban_run_history',{p_room:room,p_key:key,p_action:'update',p_id:dlg.run.id,p_data:{type:dlg.type,team:dlg.team}});
      runs.list=data.runs||[];d.close();render();return;
    }
    if(!await command('saveRun',{type:dlg.type,team:dlg.team})){dlg.error='The run was not saved. Check the message on the page and try again.';return;}
    runs.list=null;d.close();
    if(mode==='reset')await command('reset');
    if(tab==='History')loadRuns();
  }catch(e){dlg.error=e.message;}
  finally{dlg.busy=false;paintRunDialog();}
}
async function dlgResetOnly(){
  if(dlg.busy)return;
  if(!confirm('Reset without saving?\n\nThe results of this run will not be kept in History.'))return;
  runDialogEl().close();await command('reset');
}

// ---- History tab: saved runs --------------------------------------------------------------------
const runs={list:null,loading:false,error:'',group:'all',type:'all',term:null,open:new Set()};
async function loadRuns(){
  if(runs.loading||role!=='instructor'||!room)return;
  runs.loading=true;runs.error='';
  try{runs.list=(await rpc('kanban_run_history',{p_room:room,p_key:key,p_action:'list'})).runs||[];}
  catch(e){runs.error=e.message;}
  finally{runs.loading=false;if(tab==='History'||tab==='Dashboard')render();}
}
async function runDelete(id){
  const r=runs.list?.find(x=>x.id===id);if(!r)return;
  if(!confirm('Delete the saved run from '+runDateFmt.format(+r.start)+' ('+teamName(r.team)+' · '+typeLong(r.type)+')?\n\nThis permanently removes it from History and cannot be undone.'))return;
  try{runs.list=(await rpc('kanban_run_history',{p_room:room,p_key:key,p_action:'delete',p_id:id})).runs||[];}
  catch(e){message(e.message);}
  render();
}
const avg=a=>a.length?a.reduce((n,x)=>n+x,0)/a.length:null;
function compareTable(list){
  const terms=[...new Set(list.map(r=>termOf(r.start)))];
  if(!terms.length)return '';
  const term=terms.includes(runs.term)?runs.term:terms[0];
  const inTerm=list.filter(r=>termOf(r.start)===term&&r.team!=='industry');
  const cell=(team,type)=>{
    const v=inTerm.filter(r=>r.team===team&&r.type===type).map(r=>+r.metrics.oee);
    const o=avg(v);
    return '<td class="cmp-cell tone-'+toneOf(o)+'">'+(o==null?'<span class="muted">—</span>':'<b>'+pct(o)+'</b>'+(v.length>1?'<small>avg of '+v.length+'</small>':''))+'</td>';
  };
  const delta=team=>{
    const m=avg(inTerm.filter(r=>r.team===team&&r.type==='mass').map(r=>+r.metrics.oee)),k=avg(inTerm.filter(r=>r.team===team&&r.type==='kaizen').map(r=>+r.metrics.oee));
    if(m==null||k==null)return '<td class="cmp-delta muted">—</td>';
    const d=Math.round((k-m)*100);
    return '<td class="cmp-delta '+(d>=0?'up':'down')+'"><b>'+(d>=0?'+':'')+d+'</b> pts</td>';
  };
  return '<div class="cmp"><div class="cmp-head"><h3>OEE by group</h3>'+(terms.length>1?'<div class="hist-chips" role="group" aria-label="Semester">'+terms.map(t=>
      '<button type="button" class="hist-chip'+(t===term?' on':'')+'" data-action="runsTerm" data-arg="'+esc(t)+'" aria-pressed="'+(t===term)+'">'+esc(t)+'</button>').join('')+'</div>':'<span class="cmp-term">'+esc(term)+'</span>')+'</div>'+
    '<div class="history-scroll"><table class="cmp-table"><caption class="visually-hidden">Average OEE by group and run type, '+esc(term)+'</caption><thead><tr><th scope="col">Group</th>'+
    RUN_TYPES.map(([,,short])=>'<th scope="col">'+short+'</th>').join('')+'<th scope="col">Mass → Kaizen</th></tr></thead><tbody>'+
    CLASS_TEAMS.map(([k,name,day])=>'<tr><th scope="row"><span class="team-tag t-'+k+'">'+name+'</span><small>'+day+'</small></th>'+RUN_TYPES.map(([t])=>cell(k,t)).join('')+delta(k)+'</tr>').join('')+
    '</tbody></table></div><p class="small muted">Average OEE of the saved runs in '+esc(term)+'. Industry runs are not included.</p></div>';
}
function tagList(q){
  if(!q.length)return '<p class="small muted">No Station 15 checks were logged in this run.</p>';
  return '<ol class="tag-list">'+q.map(x=>'<li class="'+(x.ok?'ok':'ng')+'"><span class="qc-n">#'+esc(x.n)+'</span><span class="model-dot '+(x.model==='A'?'a':'t')+'"></span>'+
    (x.model==='A'?'A':'T')+(x.spare?' <em>special</em>':'')+'<b>'+(x.ok?'Good':'NG')+'</b><span class="tag-time">'+esc(runTimeFmt.format(+x.at))+'</span></li>').join('')+'</ol>';
}
function runRow(r){
  const m=r.metrics||{},q=r.quality||[],open=runs.open.has(r.id);
  const byModel=['A','T'].map(md=>{const e=q.filter(x=>x.model===md);return e.length?md+' '+e.filter(x=>x.ok).length+'/'+e.length:'';}).filter(Boolean).join(' · ');
  return '<tr class="run-row'+(r.team==='industry'?' industry':'')+'"><td><b>'+esc(runDateFmt.format(+r.start))+'</b><small>'+esc(runTimeFmt.format(+r.start))+' – '+esc(runTimeFmt.format(+r.end))+' · '+esc(r.runMinutes)+' min</small></td>'+
    '<td><span class="team-tag t-'+esc(r.team)+'">'+esc(teamName(r.team))+'</span></td><td><span class="type-tag y-'+esc(r.type)+'">'+esc(typeName(r.type))+'</span></td>'+
    '<td class="num oee-cell tone-'+toneOf(m.oee)+'"><b>'+pct(m.oee)+'</b></td><td class="num">'+pct(m.A)+'</td><td class="num">'+pct(m.P)+'</td><td class="num">'+pct(m.Q)+'</td>'+
    (m.manual?'<td><span class="manual-tag" title="Added by hand">Entered manually</span>'+(m.note?'<small class="manual-note">'+esc(m.note)+'</small>':'')+'</td>':
    '<td><button type="button" class="tags-btn'+(open?' on':'')+'" data-action="runTags" data-arg="'+esc(r.id)+'" aria-expanded="'+open+'">'+esc(m.good??0)+' Good · '+esc(m.ng??0)+' NG<span class="tags-caret" aria-hidden="true"></span></button>'+
    (byModel?'<small>'+esc(byModel)+' Good</small>':'')+'</td>')+
    '<td class="run-actions"><button type="button" class="mini" data-action="runEdit" data-arg="'+esc(r.id)+'">Edit</button><button type="button" class="mini danger-text" data-action="runDelete" data-arg="'+esc(r.id)+'">Delete</button></td></tr>'+
    (open&&!m.manual?'<tr class="tags-row"><td colspan="9">'+tagList(q)+'<p class="small muted">Built '+esc(m.produced??'—')+' of '+esc(m.totalOrders??'—')+' planned'+(m.producedFrom==='station15'?' (counted at Station 15, mass production)':' (Station 11)')+
      ' · up '+mmss(m.upMs||0)+' of '+mmss(m.plannedMs||0)+' planned · paused '+mmss(m.pauseMs||0)+' · ransomware '+mmss(m.ransomMs||0)+' · conveyor fault '+mmss(m.faultMs||0)+'</p></td></tr>':'');
}
function csvCell(v){v=v==null?'':String(v);return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;}
function runsCsv(){
  const head=['date','start','end','semester','group','run_type','run_minutes','oee','availability','performance','quality','built','planned_orders','inspected','good','ng','good_A','ng_A','good_T','ng_T','up_min','planned_min','paused_min','ransomware_min','fault_min','station15_tags','source','note'];
  const iso=ms=>new Date(+ms).toISOString();
  const rows=(runs.list||[]).map(r=>{const m=r.metrics||{},q=r.quality||[],c=(md,ok)=>q.filter(x=>x.model===md&&x.ok===ok).length,min=v=>v==null?'':(v/60000).toFixed(2);
    return [runDateFmt.format(+r.start),iso(r.start),iso(r.end),termOf(r.start),teamName(r.team),typeLong(r.type),r.runMinutes,m.oee,m.A,m.P,m.Q,m.produced,m.totalOrders,m.inspected,m.good,m.ng,
      c('A',true),c('A',false),c('T',true),c('T',false),min(m.upMs),min(m.plannedMs),min(m.pauseMs),min(m.ransomMs),min(m.faultMs),
      q.map(x=>'#'+x.n+' '+x.model+(x.spare?' special':'')+' '+(x.ok?'Good':'NG')).join('; '),m.manual?'manual':'saved',m.note||''];});
  return [head,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n');
}
function runsDownload(){
  if(!runs.list?.length)return;
  const url=URL.createObjectURL(new Blob([runsCsv()],{type:'text/csv'})),a=document.createElement('a');
  a.href=url;a.download='tiger-motors-runs-'+new Date().toISOString().slice(0,10)+'.csv';document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function savedRuns(){
  if(role!=='instructor')return '';
  if(runs.list===null&&!runs.loading&&!runs.error)setTimeout(loadRuns,0);
  const head='<div class="hist-head"><div><h2>Saved production runs</h2><p class="small muted">Kept until you delete them · Chicago time</p></div><div class="hist-tools">'+
    (runs.list?.length?'<button type="button" class="hist-sort" data-action="runsDownload">Download CSV</button>':'')+
    '<button type="button" class="add-run" data-action="runAdd" aria-label="Add a run manually" title="Add a run manually"><span aria-hidden="true"></span></button></div></div>';
  if(runs.error)return '<div class="panel runs-panel">'+head+'<p class="rd-error">Saved runs could not be loaded: '+esc(runs.error)+'</p><button type="button" data-action="runsRetry">Try again</button></div>';
  if(runs.list===null)return '<div class="panel runs-panel">'+head+'<p class="muted">Loading saved runs…</p></div>';
  const list=runs.list;
  if(!list.length)return '<div class="panel runs-panel">'+head+'<p class="muted">No runs saved yet. When a run is past 80% of its time, use <b>Finish &amp; save run</b> on the dashboard.</p></div>';
  const chips=(action,cur,items)=>'<div class="hist-chips" role="group">'+[['all','All']].concat(items).map(([k,label])=>
    '<button type="button" class="hist-chip'+(cur===k?' on':'')+'" data-action="'+action+'" data-arg="'+k+'" aria-pressed="'+(cur===k)+'">'+label+'</button>').join('')+'</div>';
  const rows=list.filter(r=>(runs.group==='all'||r.team===runs.group)&&(runs.type==='all'||r.type===runs.type));
  return '<div class="panel runs-panel">'+head+compareTable(list)+
    '<h3 class="runs-title">All saved runs <span class="muted">('+rows.length+' of '+list.length+')</span></h3>'+
    '<div class="runs-filters">'+chips('runsGroup',runs.group,TEAMS.map(t=>[t[0],t[1]]))+chips('runsType',runs.type,RUN_TYPES.map(t=>[t[0],t[2]]))+'</div>'+
    '<div class="history-scroll"><table class="runs-table"><caption class="visually-hidden">Saved production runs, newest first</caption><thead><tr><th scope="col">Date</th><th scope="col">Group</th><th scope="col">Run</th>'+
    '<th scope="col" class="num">OEE</th><th scope="col" class="num">A</th><th scope="col" class="num">P</th><th scope="col" class="num">Q</th><th scope="col">Station 15</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead><tbody>'+
    (rows.length?rows.map(runRow).join(''):'<tr><td colspan="9" class="muted">No saved runs match these filters.</td></tr>')+'</tbody></table></div></div>';
}
Object.assign(ACTIONS,{
  runType:k=>{if(RUN_TYPES.some(x=>x[0]===k))command('label',{type:k,team:state.label?.team??null});},
  runTeam:k=>{if(TEAMS.some(x=>x[0]===k))command('label',{type:state.label?.type??null,team:k});},
  runSave:()=>{if(role==='instructor'&&state?.start!==null)openRunDialog('save');},
  dlgType:k=>{if(!dlg.busy&&RUN_TYPES.some(x=>x[0]===k)){dlg.type=k;paintRunDialog();}},
  dlgTeam:k=>{if(!dlg.busy&&TEAMS.some(x=>x[0]===k)){dlg.team=k;paintRunDialog();}},
  dlgCancel:()=>{if(!dlg.busy)runDialogEl().close();},
  dlgSave,dlgResetOnly,
  runAdd:()=>{if(role==='instructor')openRunDialog('add');},
  runEdit:id=>{const r=runs.list?.find(x=>x.id===id);if(r)openRunDialog('edit',r);},
  runDelete,
  runTags:id=>{if(runs.open.has(id))runs.open.delete(id);else runs.open.add(id);render();},
  runsGroup:g=>{if(g==='all'||TEAMS.some(x=>x[0]===g))runs.group=g;render();},
  runsType:t=>{if(t==='all'||RUN_TYPES.some(x=>x[0]===t))runs.type=t;render();},
  runsTerm:t=>{runs.term=t;render();},
  runsRetry:()=>{runs.error='';loadRuns();},
  runsDownload
});
