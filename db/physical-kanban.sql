-- Physical kanban during the ransomware drill (2026-12-04).
-- The drill no longer pauses the run clock. Downtime runs from the attack until the instructor
-- marks the physical kanban as running (action 'manual', state.manualAt); from then the line is
-- up again, on paper. 'restore' returns to digital: releases catch up to the run clock and the
-- instructor enters how many cars Station 11 completed while the system was down
-- (p_config.built); those close the oldest released orders in sequence, with their spare tires.
-- Stops gain kind 'manual' (up time, shown on the OEE chart). Pause/Resume is unchanged.
-- Base: live definitions (production_action cdd77111… = db/skip-oee.sql, run_metrics b43df477… =
-- db/manual-runs.sql). Focused migration; do not replay older files.

create or replace function kanban_private.run_metrics(s jsonb, ms bigint) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare plan jsonb; st bigint:=(s->>'start')::bigint; stops jsonb:=coalesce(s->'stops','[]'::jsonb); x jsonb;
 pause_ms bigint:=0; ransom_ms bigint:=0; fault_ms bigint:=0; skip_ms bigint:=0; sk text; elapsed bigint; planned bigint; up bigint; total integer;
 takt numeric; produced integer; expected numeric; inspected integer; good integer; a numeric; p numeric; q numeric; mass boolean;
begin
 if st is null then return null; end if;
 plan:=kanban_private.plan_for(coalesce(s->'config','{}'::jsonb));
 total:=(plan->>'totalOrders')::integer;
 takt:=case when plan ? 'taktSeconds' then (plan->>'taktSeconds')::numeric*1000 else (plan->>'runMinutes')::numeric*60000/total end;
 if s->>'fault' is not null then
   stops:=stops||jsonb_build_array(jsonb_build_object('kind','fault','from',(s->>'fault')::bigint,
     'to',case when coalesce((s->>'attack')::boolean,false) then (s->>'attackStart')::bigint else ms end));
 end if;
 if coalesce((s->>'attack')::boolean,false) and s->>'attackStart' is not null then
   stops:=stops||jsonb_build_array(jsonb_build_object('kind',case when s->>'pauseKind'='pause' then 'pause' else 'ransom' end,
     'from',(s->>'attackStart')::bigint,
     'to',case when s->>'pauseKind' is distinct from 'pause' and s->>'manualAt' is not null then (s->>'manualAt')::bigint else ms end));
 end if;
 for x in select value from jsonb_array_elements(stops) loop
   if x->>'kind'='pause' then pause_ms:=pause_ms+greatest(0,(x->>'to')::bigint-(x->>'from')::bigint);
   elsif x->>'kind'='fault' then fault_ms:=fault_ms+greatest(0,(x->>'to')::bigint-(x->>'from')::bigint);
   elsif x->>'kind'='ransom' then ransom_ms:=ransom_ms+greatest(0,(x->>'to')::bigint-(x->>'from')::bigint); end if;
   -- 'manual' (physical kanban running) is up time: not a stop.
 end loop;
 -- Fast-forward jumps (state.skips) count as run time that passed. A jump made while a stop was
 -- open (e.g. during a conveyor fault) is that stop's time, so it counts against Availability.
 for x in select value from jsonb_array_elements(coalesce(s->'skips','[]'::jsonb)) loop
   if (x->>'at')::bigint<=ms then
     skip_ms:=skip_ms+greatest(0,(x->>'ms')::bigint);
     sk:=null;
     select y->>'kind' into sk from jsonb_array_elements(stops) y
      where (y->>'from')::bigint<=(x->>'at')::bigint and (x->>'at')::bigint<=(y->>'to')::bigint limit 1;
     if sk='pause' then pause_ms:=pause_ms+greatest(0,(x->>'ms')::bigint);
     elsif sk='fault' then fault_ms:=fault_ms+greatest(0,(x->>'ms')::bigint);
     elsif sk='ransom' then ransom_ms:=ransom_ms+greatest(0,(x->>'ms')::bigint); end if;
   end if;
 end loop;
 elapsed:=greatest(0,ms-st+skip_ms); planned:=greatest(0,elapsed-pause_ms); up:=greatest(0,planned-ransom_ms-fault_ms);
 select count(*),count(*) filter (where (v->>'ok')::boolean) into inspected,good from jsonb_array_elements(coalesce(s->'quality','[]'::jsonb)) v;
 mass:=s->'label'->>'type'='mass';
 produced:=case when mass then inspected else coalesce((s->>'completed')::integer,0) end;
 expected:=least(total::numeric,up/takt);
 a:=case when planned>0 then up::numeric/planned else 1 end;
 p:=case when expected>=1 then least(1,produced/expected) else null end;
 q:=case when inspected>0 then good::numeric/inspected else null end;
 return jsonb_build_object('oee',round(a*coalesce(p,1)*coalesce(q,1),4),'A',round(a,4),'P',round(p,4),'Q',round(q,4),
   'produced',produced,'expected',round(expected,2),'totalOrders',total,'inspected',inspected,'good',good,'ng',inspected-good,
   'elapsedMs',elapsed,'skippedMs',skip_ms,'plannedMs',planned,'upMs',up,'pauseMs',pause_ms,'ransomMs',ransom_ms,'faultMs',fault_ms,
   'taktMs',round(takt),'runMinutes',(plan->>'runMinutes')::integer,'producedFrom',case when mass then 'station15' else 'station11' end);
end;
$$;
revoke all on function kanban_private.run_metrics(jsonb,bigint) from public, anon, authenticated;

create or replace function kanban_private.production_action(
 p_room uuid, p_key uuid, p_action text default 'sync', p_request uuid default null,
 p_generation uuid default null, p_item text default null, p_config jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r kanban_private.rooms%rowtype; s jsonb; ms bigint;
 is_instructor boolean; i integer; idx integer; o jsonb; model text;
 stock integer; k integer; built integer; up_to bigint; nt integer:=0; na integer:=0; first_id text; last_id text; ns integer:=0; cell integer; kind text; detail text; assigned_view text; links jsonb; rem bigint; done_key text; keep jsonb; lab jsonb; run_id uuid;
begin
 ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
 if p_action='sync' then
   select * into r from kanban_private.rooms where id=p_room;
   if found and kanban_private.stamp_cycles(kanban_private.advance(r.state,ms),ms,null) is distinct from r.state then
     select * into r from kanban_private.rooms where id=p_room for update;
     ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
   end if;
 else
   select * into r from kanban_private.rooms where id=p_room for update;
   ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
 end if;
 if not found or p_key is null then
   raise exception 'Room link is invalid or has been replaced. Ask your instructor for an assigned station link';
 end if;
 is_instructor := p_key=r.instructor_key;
 if not is_instructor then
   select view into assigned_view from kanban_private.station_access
   where room_id=p_room and access_key=p_key;
   if assigned_view is null then
     raise exception 'Room link is invalid or has been replaced. Ask your instructor for an assigned station link';
   end if;
   if p_action is distinct from 'sync' and p_action is distinct from (case assigned_view
      when 'Station 11' then 'complete11' when 'Station 6' then 'complete6'
      when 'Station 1' then 'complete1' when 'Spare Tire' then 'completeSpare' else 'sync' end) then
     raise exception 'This link is restricted to %',assigned_view;
   end if;
 end if;
 s := kanban_private.advance(r.state,ms);
 if p_action is null or p_action not in ('sync','configure','start','reset','attack','manual','pause','restore','skip','fault','faultClear','quality','qualityUndo','timer','label','saveRun','complete11','complete6','complete1','completeSpare') then
   raise exception 'Unknown action';
 end if;
 if p_action<>'sync' and not (coalesce(p_request=any(r.receipts),false)) then
   if p_request is null then raise exception 'Missing request ID'; end if;
   if p_action in ('configure','start','reset','attack','manual','pause','restore','skip','fault','faultClear','quality','qualityUndo','timer','label','saveRun') and not is_instructor then
     raise exception 'Instructor link required';
   end if;
   if p_generation is distinct from (s->>'generation')::uuid then
     raise exception 'The run was reset. Refresh before trying again';
   end if;
   keep := jsonb_strip_nulls(jsonb_build_object('hideTimer',s->'hideTimer','label',s->'label'));
   if p_action='reset' then
     s := kanban_private.fresh_with_config(s->'config')||keep;
   elsif p_action='configure' then
     if s->>'start' is not null then raise exception 'Reset the run before changing its duration, mix or pattern'; end if;
     if p_config is null then raise exception 'Choose a model mix and pattern'; end if;
     if kanban_private.validate_config(p_config) is distinct from s->'config' then
       o:=s->'events';
       s:=kanban_private.fresh_with_config(p_config)||keep;
       s:=jsonb_set(s,'{events}',o);
       s:=kanban_private.add_event(s,'CONFIG_SAVED',
         (s->'config'->>'runMinutes')||' min; '||(s->'config'->>'tCount')||' T / '||(s->'config'->>'aCount')||' A; pattern '||(s->'config'->>'pattern'),ms);
     end if;
   elsif p_action='start' then
     if s->>'start' is not null then raise exception 'Run already started'; end if;
     if s->'config' is null then s:=kanban_private.fresh(); end if;
     s := jsonb_set(s,'{start}',to_jsonb(ms));
     s := jsonb_set(s,'{kanbans}',jsonb_build_array(
       jsonb_build_object('id','K1','cell',2,'model','T','status','open','startup',true),
       jsonb_build_object('id','K2','cell',1,'model','T','status','open','startup',true)));
     s := jsonb_set(s,'{nextK}','3');
     s := kanban_private.add_event(s,'STARTER_JOBS','One Model T starter at Station 6 and Station 1; paired initial replenishment',ms);
     s := kanban_private.add_event(s,'START','Timed run started',ms);
     s := kanban_private.advance(s,ms);
   elsif p_action='attack' then
     if s->>'start' is null or (s->>'attack')::boolean then raise exception 'Cannot trigger interruption now'; end if;
     if s->>'fault' is not null then raise exception 'Clear the conveyor fault first'; end if;
     s := jsonb_set(jsonb_set(s,'{attack}','true'),'{attackStart}',to_jsonb(ms))-'pauseKind';
     s := kanban_private.add_event(s,'CYBER_ATTACK','Simulated ransomware interruption',ms);
   elsif p_action='manual' then
     -- The Cell Leader has the physical kanban running: downtime ends, the line is producing on paper.
     if not coalesce((s->>'attack')::boolean,false) or s->>'pauseKind'='pause' then raise exception 'The physical kanban is only used during a ransomware drill'; end if;
     if s->>'manualAt' is not null then raise exception 'The physical kanban is already running'; end if;
     s := jsonb_set(s,'{manualAt}',to_jsonb(ms));
     s := kanban_private.add_event(s,'MANUAL_KANBAN','Physical kanban running after '||lpad(((ms-(s->>'attackStart')::bigint)/60000)::text,2,'0')||':'||lpad(((ms-(s->>'attackStart')::bigint)/1000%60)::text,2,'0')||' of downtime',ms);
   elsif p_action='pause' then
     if s->>'start' is null or (s->>'attack')::boolean then raise exception 'Production can only be paused while it is running'; end if;
     if s->>'fault' is not null then raise exception 'Clear the conveyor fault first'; end if;
     s := jsonb_set(jsonb_set(jsonb_set(s,'{attack}','true'),'{attackStart}',to_jsonb(ms)),'{pauseKind}','"pause"');
     s := kanban_private.add_event(s,'PAUSE','Production paused by the instructor',ms);
   elsif p_action='restore' then
     if (s->>'attack')::boolean and s->>'pauseKind'='pause' then
       s := jsonb_set(s,'{paused}',to_jsonb((s->>'paused')::bigint+ms-(s->>'attackStart')::bigint));
       s := jsonb_set(s,'{stops}',coalesce(s->'stops','[]'::jsonb)||jsonb_build_array(jsonb_build_object(
         'kind','pause','from',(s->>'attackStart')::bigint,'to',ms)));
       s := kanban_private.add_event(s,'RESUME','Production resumed',ms);
       s := jsonb_set(jsonb_set(s,'{attack}','false'),'{attackStart}','null')-'pauseKind';
     elsif (s->>'attack')::boolean then
       -- Back to digital after a ransomware drill. The run clock never stopped: downtime runs from the
       -- attack until the physical kanban was running; after that the line was up, on paper.
       -- p_config.built = cars completed at Station 11 while the system was down; they close the
       -- oldest released orders in Heijunka sequence (with their spare tires).
       if p_config is not null and p_config ? 'built' then
         if jsonb_typeof(p_config->'built')<>'number' then raise exception 'Enter the number of cars built as a whole number'; end if;
         if (p_config->>'built')::numeric<>floor((p_config->>'built')::numeric) or (p_config->>'built')::numeric<0 then
           raise exception 'Enter the number of cars built as a whole number';
         end if;
       end if;
       built := coalesce((p_config->>'built')::integer,0);
       up_to := coalesce((s->>'manualAt')::bigint,ms);
       s := jsonb_set(s,'{stops}',coalesce(s->'stops','[]'::jsonb)||jsonb_build_array(jsonb_build_object(
         'kind','ransom','from',(s->>'attackStart')::bigint,'to',up_to)));
       if s->>'manualAt' is not null then
         s := jsonb_set(s,'{stops}',(s->'stops')||jsonb_build_array(jsonb_build_object('kind','manual','from',up_to,'to',ms,'built',built)));
       end if;
       s := jsonb_set(jsonb_set(s,'{attack}','false'),'{attackStart}','null')-'pauseKind'-'manualAt';
       s := kanban_private.advance(s,ms);
       if built>(select count(*) from jsonb_array_elements(s->'orders') v where v->>'status'='released') then
         raise exception 'Only % released cars were waiting for Station 11. Check the count of cars built',
           (select count(*) from jsonb_array_elements(s->'orders') v where v->>'status'='released');
       end if;
       for i in 1..built loop
         select ord::integer-1, val into idx,o from jsonb_array_elements(s->'orders') with ordinality as x(val,ord)
         where val->>'status'='released' order by ord limit 1;
         s := jsonb_set(s,array['orders',idx::text,'status'],'"complete"');
         s := jsonb_set(s,array['orders',idx::text,'doneAt'],to_jsonb(ms));
         s := jsonb_set(s,array['orders',idx::text,'manual'],'true');
         if o->>'model'='T' then nt:=nt+1; else na:=na+1; end if;
         first_id := coalesce(first_id,o->>'id'); last_id := o->>'id';
         if (o->>'spare')::boolean then
           s := jsonb_set(s,array['orders',idx::text,'option'],'"ready"');
           for k in 0..jsonb_array_length(coalesce(s->'spares','[]'::jsonb))-1 loop
             if s->'spares'->k->>'id'=o->>'id' and s->'spares'->k->>'status'='open' then
               s := jsonb_set(s,array['spares',k::text,'status'],'"done"'); ns:=ns+1; exit;
             end if;
           end loop;
         end if;
       end loop;
       s := jsonb_set(s,'{completed}',to_jsonb(coalesce((s->>'completed')::integer,0)+built));
       s := kanban_private.add_event(s,'RESTORE','Back to digital: '||case when built=0 then 'no cars' else built||' car'||case when built=1 then '' else 's' end||
         ' built on the physical kanban ('||first_id||case when built>1 then '–'||last_id else '' end||'; '||nt||' T / '||na||' A'||
         case when ns>0 then '; '||ns||' spare tire'||case when ns=1 then '' else 's' end else '' end||')' end,ms);
       -- Every station's cycle timer starts again now.
       up_to := greatest(0,ms-(s->>'start')::bigint-(s->>'paused')::bigint);
       s := jsonb_set(s,'{cycle}',jsonb_build_object('11',up_to,'6',up_to,'1',up_to,'spare',up_to));
     end if;
   elsif p_action='fault' then
     if s->>'start' is null or (s->>'attack')::boolean or s->>'fault' is not null then
       raise exception 'A conveyor fault can only start while production is running';
     end if;
     s := jsonb_set(s,'{fault}',to_jsonb(ms));
     s := kanban_private.add_event(s,'CONVEYOR_FAULT','Conveyor down: stations stopped, run clock continues',ms);
   elsif p_action='faultClear' then
     if s->>'fault' is null then raise exception 'There is no conveyor fault to clear'; end if;
     s := jsonb_set(s,'{stops}',coalesce(s->'stops','[]'::jsonb)||jsonb_build_array(jsonb_build_object(
       'kind','fault','from',(s->>'fault')::bigint,'to',ms)));
     s := kanban_private.add_event(s,'CONVEYOR_RESTORED','Conveyor back up after '||lpad(((ms-(s->>'fault')::bigint)/60000)::text,2,'0')||':'||lpad(((ms-(s->>'fault')::bigint)/1000%60)::text,2,'0'),ms);
     s := s-'fault';
   elsif p_action='skip' then
     if s->>'start' is null or (s->>'attack')::boolean then raise exception 'Skipping is only possible while production is running'; end if;
     o := kanban_private.plan_for(coalesce(s->'config','{}'::jsonb));
     if (s->>'released')::integer >= (o->>'batchCount')::integer then raise exception 'All batches are already released'; end if;
     rem := (s->>'released')::bigint*coalesce((o->>'intervalMs')::bigint,(o->>'intervalSeconds')::bigint*1000)
            -(ms-(s->>'start')::bigint-(s->>'paused')::bigint);
     if rem>0 then
       s := jsonb_set(s,'{paused}',to_jsonb((s->>'paused')::bigint-rem));
       s := jsonb_set(s,'{skips}',coalesce(s->'skips','[]'::jsonb)||jsonb_build_array(jsonb_build_object('at',ms,'ms',rem)));
       s := kanban_private.add_event(s,'SKIP','Instructor skipped '||lpad((rem/60000)::text,2,'0')||':'||lpad((rem/1000%60)::text,2,'0')||' to the batch '||((s->>'released')::integer+1)||' release',ms);
     end if;
     s := kanban_private.advance(s,ms);
   elsif p_action='quality' then
     if s->>'start' is null then raise exception 'Start the run before logging Station 15 checks'; end if;
     if p_config is null or coalesce(p_config->>'model','') not in ('A','T') or coalesce(p_config->>'result','') not in ('good','ng')
        or jsonb_typeof(coalesce(p_config->'spare','false'::jsonb))<>'boolean' then
       raise exception 'Choose Model A or T and Good or NG';
     end if;
     if jsonb_array_length(coalesce(s->'quality','[]'::jsonb))>=500 then raise exception 'Station 15 log is full'; end if;
     i := jsonb_array_length(coalesce(s->'quality','[]'::jsonb))+1;
     s := jsonb_set(s,'{quality}',coalesce(s->'quality','[]'::jsonb)||jsonb_build_array(jsonb_build_object(
       'n',i,'model',p_config->>'model','spare',coalesce((p_config->>'spare')::boolean,false),'ok',p_config->>'result'='good','at',ms)));
     s := kanban_private.add_event(s,'ST15_CHECK','#'||i||' Model '||(p_config->>'model')||
       case when coalesce((p_config->>'spare')::boolean,false) then ' special' else '' end||': '||upper(p_config->>'result'),ms);
   elsif p_action='timer' then
     if p_config is null or jsonb_typeof(p_config->'show') is distinct from 'boolean' then raise exception 'Choose whether to show the station timers'; end if;
     if (p_config->>'show')::boolean then
       if s ? 'hideTimer' then s := kanban_private.add_event(s-'hideTimer','TIMER_SHOWN','Station cycle timers shown',ms); end if;
     elsif not (s ? 'hideTimer') then
       s := kanban_private.add_event(jsonb_set(s,'{hideTimer}','true'),'TIMER_HIDDEN','Station cycle timers hidden',ms);
     end if;
   elsif p_action in ('label','saveRun') then
     if p_config is null or jsonb_typeof(p_config)<>'object'
        or coalesce(p_config->>'type','mass') not in ('mass','lean','kaizen','training')
        or coalesce(p_config->>'team','tigers') not in ('tigers','jungle','eagles','industry') then
       raise exception 'Choose the run type and group';
     end if;
     lab := jsonb_strip_nulls(jsonb_build_object('type',p_config->>'type','team',p_config->>'team'));
     if p_action='saveRun' then
       if s->>'start' is null then raise exception 'Start the run before saving it'; end if;
       if not (lab ? 'type' and lab ? 'team') then raise exception 'Choose the run type and group'; end if;
     end if;
     if lab is distinct from coalesce(s->'label','{}'::jsonb) then
       s := jsonb_set(s,'{label}',lab);
       if p_action='label' then
         s := kanban_private.add_event(s,'RUN_LABEL','Run type '||coalesce(initcap(lab->>'type'),'not set')||' · group '||coalesce(initcap(lab->>'team'),'not set'),ms);
       end if;
     end if;
     if p_action='saveRun' then
       o := kanban_private.run_metrics(s,ms);
       insert into kanban_private.run_history as h(room_id,generation,run_type,team,started_at,ended_at,run_minutes,metrics,config,quality,detail)
       values(p_room,(s->>'generation')::uuid,lab->>'type',lab->>'team',to_timestamp((s->>'start')::bigint/1000.0),to_timestamp(ms/1000.0),
         (o->>'runMinutes')::integer,o,s->'config',coalesce(s->'quality','[]'::jsonb),
         jsonb_build_object('events',coalesce(s->'events','[]'::jsonb),'stops',coalesce(s->'stops','[]'::jsonb),
           'orders',coalesce((select jsonb_agg(jsonb_build_object('id',v->>'id','model',v->>'model','spare',v->'spare','doneAt',v->'doneAt'))
             from jsonb_array_elements(s->'orders') v),'[]'::jsonb)))
       on conflict (room_id,generation) do update set run_type=excluded.run_type,team=excluded.team,ended_at=excluded.ended_at,
         run_minutes=excluded.run_minutes,metrics=excluded.metrics,config=excluded.config,quality=excluded.quality,detail=excluded.detail,updated_at=now()
       returning h.id into run_id;
       s := jsonb_set(s,'{saved}',jsonb_build_object('id',run_id,'at',ms));
       s := kanban_private.add_event(s,'RUN_SAVED','Saved to history: '||initcap(lab->>'type')||' · '||initcap(lab->>'team')||' · OEE '||round((o->>'oee')::numeric*100)||'%',ms);
     end if;
   elsif p_action='qualityUndo' then
     i := jsonb_array_length(coalesce(s->'quality','[]'::jsonb));
     if i=0 then raise exception 'There is no Station 15 entry to undo'; end if;
     s := jsonb_set(s,'{quality}',(s->'quality')-(i-1));
     s := kanban_private.add_event(s,'ST15_UNDO','Removed Station 15 entry #'||i,ms);
   else
     if s->>'start' is null or (s->>'attack')::boolean then raise exception 'Production is stopped or paused'; end if;
     if s->>'fault' is not null then raise exception 'Conveyor fault: production is stopped until the conveyor is back up'; end if;
     idx := null;
     if p_action='complete11' then
       select ord::integer-1, val into idx,o from jsonb_array_elements(s->'orders') with ordinality as x(val,ord)
       where val->>'status'='released' order by ord limit 1;
     elsif p_action='completeSpare' then
       select ord::integer-1, val into idx,o from jsonb_array_elements(s->'spares') with ordinality as x(val,ord)
       where val->>'status'='open' order by ord limit 1;
     else
       cell := case when p_action='complete6' then 2 else 1 end;
       select ord::integer-1, val into idx,o from jsonb_array_elements(s->'kanbans') with ordinality as x(val,ord)
       where val->>'status'='open' and (val->>'cell')::integer=cell order by ord limit 1;
     end if;
     if idx is null then raise exception 'No open work at this station'; end if;
     if p_item is distinct from o->>'id' then raise exception 'This item was already completed. Review the next item'; end if;
     model := o->>'model';
     k := (s->>'nextK')::integer;
     if p_action='complete11' then
       stock := (s->'inventory'->'S2'->>model)::integer;
       if stock<=0 then raise exception 'Supermarket 2 stockout for Model %',model; end if;
       s := jsonb_set(s,array['inventory','S2',model],to_jsonb(stock-1));
       s := jsonb_set(s,array['orders',idx::text,'status'],'"complete"');
       s := jsonb_set(s,array['orders',idx::text,'doneAt'],to_jsonb(ms));
       s := jsonb_set(s,'{completed}',to_jsonb((s->>'completed')::integer+1));
       s := jsonb_set(s,'{kanbans}',(s->'kanbans')||jsonb_build_array(jsonb_build_object('id','K'||k,'cell',2,'model',model,'status','open')));
       s := jsonb_set(s,'{nextK}',to_jsonb(k+1));
       kind := 'ST11_WITHDRAW'; detail := (o->>'id')||' Model '||model||' -> Station 6 Kanban';
     elsif p_action='complete6' then
       stock := (s->'inventory'->'S1'->>model)::integer;
       if stock<=0 then raise exception 'Supermarket 1 stockout for Model %',model; end if;
       s := jsonb_set(s,array['inventory','S1',model],to_jsonb(stock-1));
       s := jsonb_set(s,array['inventory','S2',model],to_jsonb((s->'inventory'->'S2'->>model)::integer+1));
       s := jsonb_set(s,array['kanbans',idx::text,'status'],'"done"');
       if coalesce((o->>'startup')::boolean,false) then
         kind := 'ST6_STARTER_COMPLETE';
         detail := (o->>'id')||' Model T starter -> Supermarket 2 replenished; Station 1 starter already assigned';
       else
         s := jsonb_set(s,'{kanbans}',(s->'kanbans')||jsonb_build_array(jsonb_build_object('id','K'||k,'cell',1,'model',model,'status','open')));
         s := jsonb_set(s,'{nextK}',to_jsonb(k+1));
         kind := 'ST6_WITHDRAW_AND_CELL2_REPLENISH'; detail := (o->>'id')||' Model '||model||' -> Station 1 Kanban; Supermarket 2 replenished';
       end if;
     elsif p_action='complete1' then
       s := jsonb_set(s,array['inventory','S1',model],to_jsonb((s->'inventory'->'S1'->>model)::integer+1));
       s := jsonb_set(s,array['kanbans',idx::text,'status'],'"done"');
       kind := 'ST1_REPLENISH'; detail := (o->>'id')||' Model '||model;
     else
       s := jsonb_set(s,array['spares',idx::text,'status'],'"done"');
       for i in 0..jsonb_array_length(s->'orders')-1 loop
         if s->'orders'->i->>'id'=o->>'id' then s:=jsonb_set(s,array['orders',i::text,'option'],'"ready"'); exit; end if;
       end loop;
       kind := 'SPARE_READY'; detail := o->>'id';
     end if;
     s := kanban_private.add_event(s,kind,detail,ms);
     done_key := case p_action when 'complete11' then '11' when 'complete6' then '6' when 'complete1' then '1' else 'spare' end;
   end if;
   r.receipts := (array_prepend(p_request,r.receipts))[1:256];
 end if;
 s := kanban_private.stamp_cycles(s,ms,done_key);
 if s is distinct from r.state then
   r.revision := r.revision+1;
   update kanban_private.rooms set state=s,revision=r.revision,receipts=r.receipts where id=p_room;
   begin
     perform realtime.send(jsonb_build_object('revision',r.revision),'changed','kanban:'||r.station_key,false);
   exception when others then
     null;
   end;
 elsif p_action<>'sync' and r.receipts is distinct from (select receipts from kanban_private.rooms where id=p_room) then
   update kanban_private.rooms set receipts=r.receipts where id=p_room;
 end if;
 if is_instructor then
   select jsonb_object_agg(view,access_key) into links
   from kanban_private.station_access where room_id=p_room;
 end if;
 return jsonb_build_object('state',case when is_instructor then s else kanban_private.station_snapshot(s,assigned_view) end,
   'revision',r.revision,'serverTime',ms,'role',case when is_instructor then 'instructor' else 'station' end,
   'allowedTab',assigned_view,'stationLinks',links,'broadcastKey',r.station_key);
end;
$$;

