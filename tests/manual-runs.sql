-- Manual saved runs + fast-forward during a stop. New, random fixture only; never touches an
-- existing room. Run after db/manual-runs.sql inside a transaction; rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; g uuid; k6 uuid; a jsonb; m jsonb; h jsonb; rem bigint; now_ms bigint; t0 bigint;
begin
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k6 from kanban_private.station_access where room_id=r.id and view='Station 6';
 g:=(r.state->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 update kanban_private.rooms set state=jsonb_set(state,'{start}',to_jsonb((state->>'start')::bigint-60000)) where id=r.id;
 -- Conveyor fault, fast-forward to the next batch, fault cleared: the skipped time is fault time.
 a:=kanban_private.production_action(r.id,r.instructor_key,'fault',gen_random_uuid(),g);
 a:=kanban_private.production_action(r.id,r.instructor_key,'skip',gen_random_uuid(),g);
 rem:=(a->'state'->'skips'->0->>'ms')::bigint;
 now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 m:=kanban_private.run_metrics(a->'state',now_ms);
 if (m->>'faultMs')::bigint<rem or (m->>'faultMs')::bigint>rem+2000 or abs((m->>'upMs')::bigint-60000)>2000 then raise exception 'Open fault + skip: %',m; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'faultClear',gen_random_uuid(),g);
 now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 m:=kanban_private.run_metrics(a->'state',now_ms);
 if (m->>'faultMs')::bigint<rem or abs((m->>'upMs')::bigint-60000)>2000 or (m->>'A')::numeric>0.2 then raise exception 'Cleared fault + skip: %',m; end if;
 -- Manual entry.
 t0:=floor(extract(epoch from now()-interval '30 days')*1000)::bigint;
 begin perform kanban_private.run_history_action(r.id,k6,'add',null,jsonb_build_object('type','lean','team','tigers','start',t0,'minutes',40,'A',.9,'P',.8,'Q',.95)); raise exception 'Station added a run';
 exception when raise_exception then if sqlerrm not like 'Instructor link required%' then raise; end if; end;
 begin perform kanban_private.run_history_action(r.id,r.instructor_key,'add',null,jsonb_build_object('type','lean','team','tigers','start',t0,'minutes',40,'A',1.5,'P',.8,'Q',.95)); raise exception 'A over 100%% accepted';
 exception when raise_exception then if sqlerrm not like 'Enter OEE%' then raise; end if; end;
 begin perform kanban_private.run_history_action(r.id,r.instructor_key,'add',null,jsonb_build_object('type','lean','team','tigers','start',t0,'minutes',0,'A',.9,'P',.8,'Q',.95)); raise exception 'Zero minutes accepted';
 exception when raise_exception then if sqlerrm not like 'Run length%' then raise; end if; end;
 begin perform kanban_private.run_history_action(r.id,r.instructor_key,'add',null,jsonb_build_object('type','lean','team','tigers','start',1500000000000,'minutes',40,'A',.9,'P',.8,'Q',.95)); raise exception 'Old date accepted';
 exception when raise_exception then if sqlerrm not like 'Choose a date%' then raise; end if; end;
 begin perform kanban_private.run_history_action(r.id,r.instructor_key,'add',null,jsonb_build_object('type','lunch','team','tigers','start',t0,'minutes',40,'A',.9,'P',.8,'Q',.95)); raise exception 'Bad type accepted';
 exception when raise_exception then if sqlerrm not like 'Choose the run type%' then raise; end if; end;
 h:=kanban_private.run_history_action(r.id,r.instructor_key,'add',null,jsonb_build_object('type','kaizen','team','jungle','start',t0,'minutes',40,'A',.9,'P',.8,'Q',.95,'note','  Re-entered from paper log  '));
 if jsonb_array_length(h->'runs')<>1 then raise exception 'Manual run not listed: %',h; end if;
 m:=h->'runs'->0;
 if m->>'type'<>'kaizen' or m->>'team'<>'jungle' or (m->>'runMinutes')::int<>40 or (m->>'end')::bigint-(m->>'start')::bigint<>2400000
    or abs((m->'metrics'->>'oee')::numeric-0.684)>0.0001 or (m->'metrics'->>'manual')::boolean is not true or m->'metrics'->>'note'<>'Re-entered from paper log' then
   raise exception 'Manual run wrong: %',m; end if;
 h:=kanban_private.run_history_action(r.id,r.instructor_key,'add',null,jsonb_build_object('type','mass','team','eagles','start',t0+86400000,'minutes',20,'A',1,'P',.5,'Q',1,'oee',.49));
 if jsonb_array_length(h->'runs')<>2 or (h->'runs'->0->'metrics'->>'oee')::numeric<>0.49 then raise exception 'Typed OEE not kept: %',h->'runs'->0; end if;
 h:=kanban_private.run_history_action(r.id,r.instructor_key,'update',(h->'runs'->0->>'id')::uuid,'{"type":"lean","team":"eagles"}');
 if h->'runs'->0->>'type'<>'lean' then raise exception 'Manual run not editable'; end if;
end $$;
rollback;
