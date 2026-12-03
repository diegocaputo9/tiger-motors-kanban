-- Manual saved runs + fast-forward during a stop (2026-12-03).
--  * run_metrics: a fast-forward made while a stop was open (conveyor fault, ransomware, pause)
--    is counted as that stop's time, so Availability goes down for the skipped minutes, matching
--    the chart (oee.js does the same). Works for skips already recorded.
--  * run_history_action 'add' (instructor only): add a run by hand with date, start time, group,
--    run type, length and OEE / A / P / Q (+ optional note), e.g. a run that was not saved or was
--    deleted by mistake. Stored as metrics.manual = true.
-- Base: live run_metrics 791f6ebe… (db/skip-oee.sql) and run_history_action 4204537e…
-- (db/run-history.sql). Focused migration; do not replay older files.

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
     'from',(s->>'attackStart')::bigint,'to',ms));
 end if;
 for x in select value from jsonb_array_elements(stops) loop
   if x->>'kind'='pause' then pause_ms:=pause_ms+greatest(0,(x->>'to')::bigint-(x->>'from')::bigint);
   elsif x->>'kind'='fault' then fault_ms:=fault_ms+greatest(0,(x->>'to')::bigint-(x->>'from')::bigint);
   else ransom_ms:=ransom_ms+greatest(0,(x->>'to')::bigint-(x->>'from')::bigint); end if;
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
     elsif sk is not null then ransom_ms:=ransom_ms+greatest(0,(x->>'ms')::bigint); end if;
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

create or replace function kanban_private.run_history_action(p_room uuid, p_key uuid, p_action text default 'list',
 p_id uuid default null, p_data jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r kanban_private.rooms%rowtype; d jsonb; a numeric; p numeric; q numeric; o numeric; st_ms bigint; run_min integer; note text;
begin
 select * into r from kanban_private.rooms where id=p_room;
 if not found or p_key is null or p_key is distinct from r.instructor_key then raise exception 'Instructor link required'; end if;
 if p_action is null or p_action not in ('list','update','delete','detail','add') then raise exception 'Unknown action'; end if;
 if p_action='detail' then
   select detail into d from kanban_private.run_history where id=p_id and room_id=p_room;
   if d is null then raise exception 'That saved run no longer exists'; end if;
   return d;
 end if;
 if p_action='update' then
   if p_data is null or coalesce(p_data->>'type','') not in ('mass','lean','kaizen','training')
      or coalesce(p_data->>'team','') not in ('tigers','jungle','eagles','industry') then
     raise exception 'Choose the run type and group';
   end if;
   update kanban_private.run_history set run_type=p_data->>'type',team=p_data->>'team',updated_at=now()
   where id=p_id and room_id=p_room;
   if not found then raise exception 'That saved run no longer exists'; end if;
 elsif p_action='add' then
   -- Manual entry by the instructor (a run that was not saved, or was deleted by mistake).
   if p_data is null or jsonb_typeof(p_data)<>'object' or coalesce(p_data->>'type','') not in ('mass','lean','kaizen','training')
      or coalesce(p_data->>'team','') not in ('tigers','jungle','eagles','industry') then
     raise exception 'Choose the run type and group';
   end if;
   if jsonb_typeof(p_data->'start') is distinct from 'number' or jsonb_typeof(p_data->'minutes') is distinct from 'number' then
     raise exception 'Enter the date, start time and run length';
   end if;
   st_ms:=floor((p_data->>'start')::numeric)::bigint; run_min:=round((p_data->>'minutes')::numeric)::integer;
   if run_min<1 or run_min>600 then raise exception 'Run length must be between 1 and 600 minutes'; end if;
   if to_timestamp(st_ms/1000.0)<'2020-01-01'::timestamptz or to_timestamp(st_ms/1000.0)>now()+interval '1 day' then
     raise exception 'Choose a date between 2020 and today';
   end if;
   if jsonb_typeof(p_data->'A') is distinct from 'number' or jsonb_typeof(p_data->'P') is distinct from 'number' or jsonb_typeof(p_data->'Q') is distinct from 'number'
      or (p_data ? 'oee' and jsonb_typeof(p_data->'oee') is distinct from 'number') then
     raise exception 'Enter OEE, availability, performance and quality between 0 and 100%%';
   end if;
   a:=(p_data->>'A')::numeric; p:=(p_data->>'P')::numeric; q:=(p_data->>'Q')::numeric;
   o:=coalesce((p_data->>'oee')::numeric,a*p*q);
   if least(a,p,q,o)<0 or greatest(a,p,q,o)>1 then raise exception 'Enter OEE, availability, performance and quality between 0 and 100%%'; end if;
   note:=nullif(left(btrim(coalesce(p_data->>'note','')),300),'');
   insert into kanban_private.run_history(room_id,generation,run_type,team,started_at,ended_at,run_minutes,metrics,config,quality,detail)
   values(p_room,gen_random_uuid(),p_data->>'type',p_data->>'team',to_timestamp(st_ms/1000.0),to_timestamp(st_ms/1000.0)+make_interval(mins=>run_min),run_min,
     jsonb_strip_nulls(jsonb_build_object('oee',round(o,4),'A',round(a,4),'P',round(p,4),'Q',round(q,4),'runMinutes',run_min,'manual',true,'note',note,'producedFrom','manual')),
     null,'[]'::jsonb,jsonb_strip_nulls(jsonb_build_object('manual',true,'note',note)));
 elsif p_action='delete' then
   delete from kanban_private.run_history where id=p_id and room_id=p_room;
   if not found then raise exception 'That saved run no longer exists'; end if;
 end if;
 return jsonb_build_object('runs',coalesce((select jsonb_agg(jsonb_build_object('id',h.id,'generation',h.generation,'type',h.run_type,'team',h.team,
   'start',floor(extract(epoch from h.started_at)*1000)::bigint,'end',floor(extract(epoch from h.ended_at)*1000)::bigint,
   'runMinutes',h.run_minutes,'metrics',h.metrics,'config',h.config,'quality',h.quality,
   'savedAt',floor(extract(epoch from h.saved_at)*1000)::bigint,'updatedAt',floor(extract(epoch from h.updated_at)*1000)::bigint)
   order by h.started_at desc) from kanban_private.run_history h where h.room_id=p_room),'[]'::jsonb));
end;
$$;
