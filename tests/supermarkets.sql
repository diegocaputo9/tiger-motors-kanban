-- New, random fixture only; never touches an existing room. Everything rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; k11 uuid; kinv uuid; out jsonb; g uuid; s jsonb;
begin
 s:=kanban_private.fresh_with_config(null);
 if s->'inventory'<>'{"S1":{"A":2,"T":5},"S2":{"A":2,"T":5}}'::jsonb then raise exception 'Starting stock wrong'; end if;
 s:=kanban_private.fresh_with_config('{"runMinutes":20,"tCount":10,"aCount":5,"pattern":"TTATTA"}');
 if s->'inventory'<>'{"S1":{"A":2,"T":5},"S2":{"A":2,"T":5}}'::jsonb then raise exception 'Short-run starting stock wrong'; end if;
 insert into kanban_private.rooms(id,instructor_key,station_key,state)
 values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),kanban_private.fresh_with_config(null)) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k11 from kanban_private.station_access where room_id=r.id and view='Station 11';
 select access_key into kinv from kanban_private.station_access where room_id=r.id and view='Inventory';
 g:=(r.state->>'generation')::uuid;
 out:=kanban_private.production_action(r.id,kinv,'sync');
 if out->'state'->'inventory'->'FG'<>'{"A":0,"T":0}'::jsonb then raise exception 'Finished goods should start at 0'; end if;
 if out->'state'->'orders'<>'[]'::jsonb then raise exception 'Supermarkets screen must not receive orders'; end if;
 perform kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 perform kanban_private.production_action(r.id,k11,'complete11',gen_random_uuid(),g,'TM-001');
 perform kanban_private.production_action(r.id,k11,'complete11',gen_random_uuid(),g,'TM-002');
 perform kanban_private.production_action(r.id,k11,'complete11',gen_random_uuid(),g,'TM-003');
 out:=kanban_private.production_action(r.id,kinv,'sync');
 if out->'state'->'inventory'->'FG'<>'{"A":1,"T":2}'::jsonb then raise exception 'Finished goods count wrong: %',out->'state'->'inventory'->'FG'; end if;
 if out->'state'->'inventory'->'S2'<>'{"A":1,"T":3}'::jsonb then raise exception 'S2 after withdrawals wrong: %',out->'state'->'inventory'->'S2'; end if;
end $$;
rollback;
select 'PASS: 2 A / 5 T starting stock in both run lengths; finished goods start at 0 and count Station 11 completions by model; Supermarkets screen still gets no orders. Fixture rolled back.' as result;
