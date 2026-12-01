-- Conveyor fault. New, random fixture only; never touches an existing room. Rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; g uuid; k6 uuid; a jsonb; rel integer;
 now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
begin
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k6 from kanban_private.station_access where room_id=r.id and view='Station 6';
 g:=(r.state->>'generation')::uuid;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'fault',gen_random_uuid(),g); raise exception 'Fault on a stopped run';
 exception when raise_exception then if sqlerrm not like 'A conveyor fault can only start%' then raise; end if; end;
 a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 begin perform kanban_private.production_action(r.id,k6,'fault',gen_random_uuid(),g); raise exception 'Station started a fault';
 exception when raise_exception then if sqlerrm not like 'This link is restricted%' then raise; end if; end;
 a:=kanban_private.production_action(r.id,r.instructor_key,'fault',gen_random_uuid(),g);
 if (a->'state'->>'fault')::bigint<now_ms or a->'state'->>'attack'<>'false' or a->'state'->'events'->0->>'type'<>'CONVEYOR_FAULT' then raise exception 'Fault state wrong'; end if;
 a:=kanban_private.production_action(r.id,k6,'sync');
 if a->'state'->>'fault' is null then raise exception 'Station snapshot missing fault'; end if;
 begin perform kanban_private.production_action(r.id,k6,'complete6',gen_random_uuid(),g,'K1'); raise exception 'Station worked during fault';
 exception when raise_exception then if sqlerrm not like 'Conveyor fault%' then raise; end if; end;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'attack',gen_random_uuid(),g); raise exception 'Ransomware during fault';
 exception when raise_exception then if sqlerrm not like 'Clear the conveyor fault first%' then raise; end if; end;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'pause',gen_random_uuid(),g); raise exception 'Pause during fault';
 exception when raise_exception then if sqlerrm not like 'Clear the conveyor fault first%' then raise; end if; end;
 -- The run clock keeps going: the schedule still releases batches during a fault.
 rel:=(a->'state'->>'released')::integer;
 if (kanban_private.advance((select state from kanban_private.rooms where id=r.id),now_ms+3600000)->>'released')::integer<=rel then raise exception 'Releases stopped during fault'; end if;
 -- Fault lasted 90 s.
 update kanban_private.rooms set state=jsonb_set(state,'{fault}',to_jsonb(now_ms-90000)) where id=r.id;
 a:=kanban_private.production_action(r.id,r.instructor_key,'faultClear',gen_random_uuid(),g);
 if a->'state' ? 'fault' or a->'state'->'stops'->0->>'kind'<>'fault' or (a->'state'->'stops'->0->>'to')::bigint-(a->'state'->'stops'->0->>'from')::bigint<90000
   or (a->'state'->>'paused')::bigint<>0 or a->'state'->'events'->0->>'type'<>'CONVEYOR_RESTORED' then raise exception 'Fault clear wrong: %',a->'state'->'stops'; end if;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'faultClear',gen_random_uuid(),g); raise exception 'Cleared twice';
 exception when raise_exception then if sqlerrm not like 'There is no conveyor fault%' then raise; end if; end;
 a:=kanban_private.production_action(r.id,k6,'complete6',gen_random_uuid(),g,'K1');
 if a->'state'->>'stationDone'<>'1' then raise exception 'Station could not work after the fault'; end if;
 -- Reset during a fault starts clean.
 a:=kanban_private.production_action(r.id,r.instructor_key,'fault',gen_random_uuid(),g);
 a:=kanban_private.production_action(r.id,r.instructor_key,'reset',gen_random_uuid(),g);
 if a->'state' ? 'fault' or a->'state' ? 'stops' then raise exception 'Reset kept the fault'; end if;
end $$;
rollback;
select 'PASS: instructor-only conveyor fault while running; stations blocked; clock and releases continue; no ransomware/pause during it; clear logs a fault stop without touching paused; reset clears it. Fixture rolled back.' as result;
