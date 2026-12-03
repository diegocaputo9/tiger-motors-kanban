-- Fast-forward counts in Live OEE. New, random fixture only; never touches an existing room.
-- Run after db/skip-oee.sql inside a transaction; rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; g uuid; k6 uuid; a jsonb; m jsonb; rem bigint; now_ms bigint;
begin
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k6 from kanban_private.station_access where room_id=r.id and view='Station 6';
 g:=(r.state->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'label',gen_random_uuid(),g,null,'{"type":"mass","team":"tigers"}');
 a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 -- Pretend the run started 60 s ago; batch 1 is out, the next release is at 7:30.
 update kanban_private.rooms set state=jsonb_set(state,'{start}',to_jsonb((state->>'start')::bigint-60000)) where id=r.id;
 a:=kanban_private.production_action(r.id,r.instructor_key,'quality',gen_random_uuid(),g,null,'{"model":"T","result":"good"}');
 now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 m:=kanban_private.run_metrics(a->'state',now_ms);
 if (m->>'skippedMs')::bigint<>0 or abs((m->>'elapsedMs')::bigint-60000)>2000 then raise exception 'Before skip: %',m; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'skip',gen_random_uuid(),g);
 if jsonb_array_length(coalesce(a->'state'->'skips','[]'))<>1 then raise exception 'Skip not recorded: %',a->'state'->'skips'; end if;
 rem:=(a->'state'->'skips'->0->>'ms')::bigint;
 if abs(rem-390000)>2000 then raise exception 'Skip length %',rem; end if;
 now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 m:=kanban_private.run_metrics(a->'state',now_ms);
 -- 7:30 of run time has now passed: A stays 100 %, the takt target rises (40 min / 30 = 80 s takt).
 if abs((m->>'elapsedMs')::bigint-450000)>2000 or (m->>'skippedMs')::bigint<>rem or (m->>'A')::numeric<>1 then raise exception 'After skip: %',m; end if;
 if abs((m->>'expected')::numeric-5.625)>0.05 or abs((m->>'P')::numeric-1/5.625)>0.01 then raise exception 'Performance after skip: %',m; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'saveRun',gen_random_uuid(),g,null,'{"type":"mass","team":"tigers"}');
 select metrics into m from kanban_private.run_history where id=(a->'state'->'saved'->>'id')::uuid;
 if (m->>'skippedMs')::bigint<>rem then raise exception 'Saved run missing skip: %',m; end if;
 a:=kanban_private.production_action(r.id,k6,'sync');
 if a->'state' ? 'skips' then raise exception 'Station snapshot leaks skips'; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'reset',gen_random_uuid(),g);
 if a->'state' ? 'skips' then raise exception 'Reset kept the skips'; end if;
end $$;
rollback;
