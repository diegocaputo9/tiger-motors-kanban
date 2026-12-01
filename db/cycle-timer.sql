-- Station cycle timers, stamped on the server so every screen shows the same count.
-- s.cycle = {"11","6","1","spare"}: production-clock ms (ms since start, excluding pauses
-- and drills) when the station's current job started, or null while it has no work.
--  * start of run: every station with work starts at 0;
--  * a completion restarts that station's timer (null if its queue is now empty);
--  * work arriving at an empty station starts it then (a batch release counts from the
--    release time, not from the poll that noticed it).
-- Built on conveyor-fault.sql (live definition verified identical first). Applied 2026-12-01.
create or replace function kanban_private.stamp_cycles(s jsonb, ms bigint, done text) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare c jsonb; active bigint; rel bigint; plan jsonb; key text; has boolean; v bigint;
begin
 if s->>'start' is null then return s; end if;
 active := greatest(0,(case when (s->>'attack')::boolean then (s->>'attackStart')::bigint else ms end)
           -(s->>'start')::bigint-(s->>'paused')::bigint);
 plan := kanban_private.plan_for(coalesce(s->'config','{}'::jsonb));
 rel := greatest(0,((s->>'released')::bigint-1)*coalesce((plan->>'intervalMs')::bigint,(plan->>'intervalSeconds')::bigint*1000));
 c := coalesce(s->'cycle','{}'::jsonb);
 foreach key in array array['11','6','1','spare'] loop
   has := case key
     when '11' then exists(select 1 from jsonb_array_elements(coalesce(s->'orders','[]'::jsonb)) o where o->>'status'='released')
     when 'spare' then exists(select 1 from jsonb_array_elements(coalesce(s->'spares','[]'::jsonb)) x where x->>'status'='open')
     else exists(select 1 from jsonb_array_elements(coalesce(s->'kanbans','[]'::jsonb)) k
                 where k->>'status'='open' and (k->>'cell')::integer=case when key='6' then 2 else 1 end) end;
   if not has then
     c := c||jsonb_build_object(key,null);
   elsif key=done or jsonb_typeof(c->key) is distinct from 'number' then
     v := case when key=done then active when key in ('11','spare') then least(active,rel) else active end;
     c := c||jsonb_build_object(key,v);
   end if;
 end loop;
 return jsonb_set(s,'{cycle}',c);
end;
$$;
revoke all on function kanban_private.stamp_cycles(jsonb,bigint,text) from public, anon, authenticated;

create or replace function kanban_private.production_action(
 p_room uuid, p_key uuid, p_action text default 'sync', p_request uuid default null,
 p_generation uuid default null, p_item text default null, p_config jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r kanban_private.rooms%rowtype; s jsonb; ms bigint;
 is_instructor boolean; i integer; idx integer; o jsonb; model text;
 stock integer; k integer; cell integer; kind text; detail text; assigned_view text; links jsonb; rem bigint; done_key text;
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
 if p_action is null or p_action not in ('sync','configure','start','reset','attack','pause','restore','skip','fault','faultClear','quality','qualityUndo','complete11','complete6','complete1','completeSpare') then
   raise exception 'Unknown action';
 end if;
 if p_action<>'sync' and not (coalesce(p_request=any(r.receipts),false)) then
   if p_request is null then raise exception 'Missing request ID'; end if;
   if p_action in ('configure','start','reset','attack','pause','restore','skip','fault','faultClear','quality','qualityUndo') and not is_instructor then
     raise exception 'Instructor link required';
   end if;
   if p_generation is distinct from (s->>'generation')::uuid then
     raise exception 'The run was reset. Refresh before trying again';
   end if;
   if p_action='reset' then
     s := kanban_private.fresh_with_config(s->'config');
   elsif p_action='configure' then
     if s->>'start' is not null then raise exception 'Reset the run before changing its duration, mix or pattern'; end if;
     if p_config is null then raise exception 'Choose a model mix and pattern'; end if;
     if kanban_private.validate_config(p_config) is distinct from s->'config' then
       o:=s->'events';
       s:=kanban_private.fresh_with_config(p_config);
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
   elsif p_action='pause' then
     if s->>'start' is null or (s->>'attack')::boolean then raise exception 'Production can only be paused while it is running'; end if;
     if s->>'fault' is not null then raise exception 'Clear the conveyor fault first'; end if;
     s := jsonb_set(jsonb_set(jsonb_set(s,'{attack}','true'),'{attackStart}',to_jsonb(ms)),'{pauseKind}','"pause"');
     s := kanban_private.add_event(s,'PAUSE','Production paused by the instructor',ms);
   elsif p_action='restore' then
     if (s->>'attack')::boolean then
       s := jsonb_set(s,'{paused}',to_jsonb((s->>'paused')::bigint+ms-(s->>'attackStart')::bigint));
       s := jsonb_set(s,'{stops}',coalesce(s->'stops','[]'::jsonb)||jsonb_build_array(jsonb_build_object(
         'kind',case when s->>'pauseKind'='pause' then 'pause' else 'ransom' end,'from',(s->>'attackStart')::bigint,'to',ms)));
       if s->>'pauseKind'='pause' then
         s := kanban_private.add_event(s,'RESUME','Production resumed',ms);
       else
         s := kanban_private.add_event(s,'RESTORE','Production restored',ms);
       end if;
       s := jsonb_set(jsonb_set(s,'{attack}','false'),'{attackStart}','null')-'pauseKind';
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

create or replace function kanban_private.station_snapshot(s jsonb, view text) returns jsonb
language sql immutable set search_path = '' as $$
 select jsonb_build_object(
   'generation',s->'generation','start',s->'start','attack',s->'attack',
   'attackStart',s->'attackStart','paused',s->'paused','released',s->'released','pauseKind',s->'pauseKind','fault',s->'fault','cycle',s->'cycle',
   'schedule',kanban_private.plan_for(coalesce(s->'config','{}'::jsonb)),
   'orders',case when view='Heijunka' then s->'orders' when view='Station 11' then
     (select coalesce(jsonb_agg(o),'[]'::jsonb) from jsonb_array_elements(s->'orders') o where o->>'status'='released') else '[]'::jsonb end,
   'kanbans',case when view in ('Station 1','Station 6') then
     (select coalesce(jsonb_agg(k),'[]'::jsonb) from jsonb_array_elements(s->'kanbans') k
      where (k->>'cell')::integer=case when view='Station 6' then 2 else 1 end and k->>'status'='open') else '[]'::jsonb end,
   'spares',case when view='Spare Tire' then s->'spares' else '[]'::jsonb end,
   'inventory',case when view='Inventory' then coalesce(s->'inventory','{}'::jsonb)||jsonb_build_object('FG',jsonb_build_object(
       'A',(select count(*) from jsonb_array_elements(coalesce(s->'orders','[]'::jsonb)) o where o->>'status'='complete' and o->>'model'='A'),
       'T',(select count(*) from jsonb_array_elements(coalesce(s->'orders','[]'::jsonb)) o where o->>'status'='complete' and o->>'model'='T')))
     else '{}'::jsonb end,
   'events',case when view='History' then s->'events' else '[]'::jsonb end,
   'stationDone',case
     when view='Station 11' then coalesce((s->>'completed')::integer,0)
     when view in ('Station 1','Station 6') then
       (select count(*)::integer from jsonb_array_elements(coalesce(s->'kanbans','[]'::jsonb)) k
        where (k->>'cell')::integer=case when view='Station 6' then 2 else 1 end and k->>'status'='done')
     when view='Spare Tire' then
       (select count(*)::integer from jsonb_array_elements(coalesce(s->'spares','[]'::jsonb)) x where x->>'status'='done')
     else null end
 );
$$;
