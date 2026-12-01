-- Instructor Pause / Resume. New, random fixture only; never touches an existing room. Rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; g uuid; k6 uuid; kh uuid; a jsonb; st jsonb; before_paused bigint;
 now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
begin
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k6 from kanban_private.station_access where room_id=r.id and view='Station 6';
 select access_key into kh from kanban_private.station_access where room_id=r.id and view='Heijunka';
 g:=(r.state->>'generation')::uuid;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'pause',gen_random_uuid(),g); raise exception 'Paused a stopped run';
 exception when raise_exception then if sqlerrm not like 'Production can only be paused%' then raise; end if; end;
 a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 begin perform kanban_private.production_action(r.id,k6,'pause',gen_random_uuid(),g); raise exception 'Station paused';
 exception when raise_exception then if sqlerrm not like 'This link is restricted%' then raise; end if; end;
 -- Start 10 s ago so the pause has a measurable length.
 update kanban_private.rooms set state=jsonb_set(state,'{start}',to_jsonb(now_ms-10000)) where id=r.id;
 a:=kanban_private.production_action(r.id,r.instructor_key,'pause',gen_random_uuid(),g);
 if a->'state'->>'pauseKind'<>'pause' or a->'state'->>'attack'<>'true' then raise exception 'Pause state wrong'; end if;
 a:=kanban_private.production_action(r.id,kh,'sync');
 if a->'state'->>'pauseKind'<>'pause' then raise exception 'Station snapshot missing pauseKind'; end if;
 begin perform kanban_private.production_action(r.id,k6,'complete6',gen_random_uuid(),g,'K1'); raise exception 'Station worked while paused';
 exception when raise_exception then if sqlerrm not like 'Production is stopped or paused%' then raise; end if; end;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'attack',gen_random_uuid(),g); raise exception 'Ransomware during pause';
 exception when raise_exception then if sqlerrm not like 'Cannot trigger interruption now%' then raise; end if; end;
 -- No batch is released while paused, however long it lasts.
 st:=(select state from kanban_private.rooms where id=r.id);
 if kanban_private.advance(st,now_ms+3600000)->>'released'<>st->>'released' then raise exception 'Released while paused'; end if;
 -- Pause lasted 60 s: resume adds it to the paused total.
 update kanban_private.rooms set state=jsonb_set(state,'{attackStart}',to_jsonb(now_ms-60000)) where id=r.id;
 before_paused:=(select (state->>'paused')::bigint from kanban_private.rooms where id=r.id);
 a:=kanban_private.production_action(r.id,r.instructor_key,'restore',gen_random_uuid(),g);
 if a->'state' ? 'pauseKind' or a->'state'->>'attack'<>'false' then raise exception 'Resume state wrong'; end if;
 if (a->'state'->>'paused')::bigint-before_paused<60000 then raise exception 'Pause time not compensated'; end if;
 if a->'state'->'events'->0->>'type'<>'RESUME' or not exists(select 1 from jsonb_array_elements(a->'state'->'events') e where e->>'type'='PAUSE') then raise exception 'Pause events missing'; end if;
 a:=kanban_private.production_action(r.id,k6,'complete6',gen_random_uuid(),g,'K1');
 if a->'state'->>'stationDone'<>'1' then raise exception 'Station could not work after resume'; end if;
 -- The ransomware drill still behaves as before.
 a:=kanban_private.production_action(r.id,r.instructor_key,'attack',gen_random_uuid(),g);
 if a->'state' ? 'pauseKind' then raise exception 'Ransomware marked as pause'; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'restore',gen_random_uuid(),g);
 if a->'state'->'events'->0->>'type'<>'RESTORE' then raise exception 'Ransomware restore event wrong'; end if;
end $$;
rollback;
select 'PASS: instructor-only pause while running; stations blocked and no releases while paused; pause time compensated; Resume / Restore events; ransomware drill unchanged. Fixture rolled back.' as result;
