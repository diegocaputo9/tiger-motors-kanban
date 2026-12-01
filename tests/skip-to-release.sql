-- Skip to the next batch release. New, random fixture only; never touches an existing room. Rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; g uuid; k6 uuid; a jsonb; n integer; total integer;
begin
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k6 from kanban_private.station_access where room_id=r.id and view='Station 6';
 g:=(r.state->>'generation')::uuid;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'skip',gen_random_uuid(),g); raise exception 'Skipped a stopped run';
 exception when raise_exception then if sqlerrm not like 'Skipping is only possible%' then raise; end if; end;
 a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 if a->'state'->>'released'<>'1' then raise exception 'Start did not release batch 1'; end if;
 begin perform kanban_private.production_action(r.id,k6,'skip',gen_random_uuid(),g); raise exception 'Station skipped';
 exception when raise_exception then if sqlerrm not like 'This link is restricted%' then raise; end if; end;
 a:=kanban_private.production_action(r.id,r.instructor_key,'skip',gen_random_uuid(),g);
 if a->'state'->>'released'<>'2' or (a->'state'->>'paused')::bigint>=0 then raise exception 'Skip wrong: released %, paused %',a->'state'->>'released',a->'state'->>'paused'; end if;
 if a->'state'->'events'->0->>'type'<>'BATCH_RELEASE' or a->'state'->'events'->1->>'type'<>'SKIP' then raise exception 'Skip events wrong'; end if;
 if (select count(*) from jsonb_array_elements(a->'state'->'orders') o where o->>'status'='released')<>12 then raise exception 'Batch 2 orders not released'; end if;
 -- Station work continues normally after a skip.
 a:=kanban_private.production_action(r.id,k6,'complete6',gen_random_uuid(),g,'K1');
 if a->'state'->>'stationDone'<>'1' then raise exception 'Station could not work after skip'; end if;
 -- Not while paused.
 a:=kanban_private.production_action(r.id,r.instructor_key,'pause',gen_random_uuid(),g);
 begin perform kanban_private.production_action(r.id,r.instructor_key,'skip',gen_random_uuid(),g); raise exception 'Skipped while paused';
 exception when raise_exception then if sqlerrm not like 'Skipping is only possible%' then raise; end if; end;
 a:=kanban_private.production_action(r.id,r.instructor_key,'restore',gen_random_uuid(),g);
 -- Skip through the remaining batches, then it refuses.
 total:=(kanban_private.plan_for(a->'state'->'config')->>'batchCount')::integer;
 for n in 3..total loop a:=kanban_private.production_action(r.id,r.instructor_key,'skip',gen_random_uuid(),g); end loop;
 if (a->'state'->>'released')::integer<>total then raise exception 'Not all batches released'; end if;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'skip',gen_random_uuid(),g); raise exception 'Skipped past the last batch';
 exception when raise_exception then if sqlerrm not like 'All batches are already released%' then raise; end if; end;
end $$;
rollback;
select 'PASS: instructor-only skip while running; releases exactly the next batch; run clock offset moved; not while stopped or paused; refuses after the last batch; stations keep working. Fixture rolled back.' as result;
