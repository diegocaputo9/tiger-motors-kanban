-- Station cycle timers. New, random fixture only; never touches an existing room. Rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; g uuid; k11 uuid; a jsonb; c jsonb; item text; rev bigint; iv bigint; n integer;
begin
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k11 from kanban_private.station_access where room_id=r.id and view='Station 11';
 g:=(r.state->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'sync');
 if a->'state' ? 'cycle' then raise exception 'Cycle stamped before start'; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 c:=a->'state'->'cycle';
 if c->>'11'<>'0' or c->>'6'<>'0' or c->>'1'<>'0' or jsonb_typeof(c->'spare')<>'null' then raise exception 'Start stamps wrong: %',c; end if;
 -- 30 s into the run, Station 11 completes: its timer restarts at ~30 s; Station 6 keeps 0.
 update kanban_private.rooms set state=jsonb_set(state,'{start}',to_jsonb((state->>'start')::bigint-30000)) where id=r.id;
 a:=kanban_private.production_action(r.id,k11,'sync');
 if (a->'state'->'cycle'->>'11')::bigint<>0 then raise exception 'Station snapshot missing cycle: %',a->'state'; end if;
 item:=a->'state'->'orders'->0->>'id';
 a:=kanban_private.production_action(r.id,k11,'complete11',gen_random_uuid(),g,item);
 c:=a->'state'->'cycle';
 if (c->>'11')::bigint not between 30000 and 35000 then raise exception 'Completion did not restart Station 11: %',c; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'sync');
 if a->'state'->'cycle'->>'6'<>'0' then raise exception 'Station 6 restarted by another station: %',a->'state'->'cycle'; end if;
 -- Plain syncs do not rewrite anything.
 rev:=(a->>'revision')::bigint;
 a:=kanban_private.production_action(r.id,r.instructor_key,'sync');
 a:=kanban_private.production_action(r.id,k11,'sync');
 if (a->>'revision')::bigint<>rev then raise exception 'Sync rewrote the room'; end if;
 -- Finish batch 1 at Station 11: timer clears while it waits.
 loop
   a:=kanban_private.production_action(r.id,k11,'sync');
   exit when jsonb_array_length(a->'state'->'orders')=0;
   a:=kanban_private.production_action(r.id,k11,'complete11',gen_random_uuid(),g,a->'state'->'orders'->0->>'id');
 end loop;
 a:=kanban_private.production_action(r.id,r.instructor_key,'sync');
 if jsonb_typeof(a->'state'->'cycle'->'11')<>'null' then raise exception 'Idle Station 11 still timing: %',a->'state'->'cycle'; end if;
 -- Jump 20 s past the batch 2 release: the new job counts from the release, not the poll.
 c:=kanban_private.plan_for(coalesce(a->'state'->'config','{}'::jsonb));
 iv:=coalesce((c->>'intervalMs')::bigint,(c->>'intervalSeconds')::bigint*1000);
 update kanban_private.rooms set state=jsonb_set(state,'{start}',to_jsonb(floor(extract(epoch from clock_timestamp())*1000)::bigint-iv-20000)) where id=r.id;
 a:=kanban_private.production_action(r.id,k11,'sync');
 if (a->'state'->>'released')::integer<>2 or (a->'state'->'cycle'->>'11')::bigint<>iv then raise exception 'Release stamp wrong: % (interval %)',a->'state'->'cycle',iv; end if;
 -- Pause freezes the production clock used for stamps.
 a:=kanban_private.production_action(r.id,r.instructor_key,'pause',gen_random_uuid(),g);
 update kanban_private.rooms set state=jsonb_set(state,'{attackStart}',to_jsonb((state->>'attackStart')::bigint-60000)) where id=r.id;
 if (kanban_private.stamp_cycles((select state from kanban_private.rooms where id=r.id),floor(extract(epoch from clock_timestamp())*1000)::bigint,'11')->'cycle'->>'11')::bigint>iv+20000-55000 then
   raise exception 'Pause did not freeze the stamp clock'; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'reset',gen_random_uuid(),g);
 if a->'state' ? 'cycle' then raise exception 'Reset kept cycle stamps'; end if;
end $$;
rollback;
select 'PASS: stamps at start, restart on completion, clear when idle, release-time stamp, station snapshot carries cycle, syncs idempotent, pause freezes, reset clears. Fixture rolled back.' as result;
