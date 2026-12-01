-- New, random fixture only; never touches an existing room. Everything rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; k6 uuid; out jsonb; rev integer; rec uuid[];
 now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
begin
 insert into kanban_private.rooms(id,instructor_key,station_key,state)
 values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),kanban_private.fresh_with_config(null)) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k6 from kanban_private.station_access where room_id=r.id and view='Station 6';
 -- Start the fixture run, then sync with nothing to advance: no write, same revision.
 out:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),(r.state->>'generation')::uuid);
 select revision,receipts into rev,rec from kanban_private.rooms where id=r.id;
 out:=kanban_private.production_action(r.id,k6,'sync');
 if (select revision from kanban_private.rooms where id=r.id)<>rev then raise exception 'No-change sync wrote'; end if;
 if (select receipts from kanban_private.rooms where id=r.id) is distinct from rec then raise exception 'Sync changed receipts'; end if;
 if out->'state'->'stationDone' is null or (out->'state'->>'released')::integer<>1 then raise exception 'Sync snapshot wrong'; end if;
 -- Move the fixture start back past the next boundary: sync must lock, release and write once.
 update kanban_private.rooms set state=jsonb_set(state,'{start}',to_jsonb(now_ms-480000-1000)) where id=r.id;
 select revision into rev from kanban_private.rooms where id=r.id;
 out:=kanban_private.production_action(r.id,k6,'sync');
 if (out->'state'->>'released')::integer<>2 then raise exception 'Boundary sync did not release'; end if;
 if (select revision from kanban_private.rooms where id=r.id)<>rev+1 then raise exception 'Boundary sync revision wrong'; end if;
 out:=kanban_private.production_action(r.id,k6,'sync');
 if (select revision from kanban_private.rooms where id=r.id)<>rev+1 then raise exception 'Second sync wrote again'; end if;
 -- Station keys still cannot run other actions; instructor sync still returns links.
 begin perform kanban_private.production_action(r.id,k6,'reset',gen_random_uuid(),(r.state->>'generation')::uuid); raise exception 'Station reset allowed';
 exception when others then if sqlerrm not like 'This link is restricted%' then raise; end if; end;
 out:=kanban_private.production_action(r.id,r.instructor_key,'sync');
 if out->'stationLinks' is null or out->>'role'<>'instructor' then raise exception 'Instructor sync wrong'; end if;
end $$;
rollback;
select 'PASS: no-change sync does not write or touch receipts; boundary sync releases once; permissions unchanged. Fixture rolled back.' as result;
