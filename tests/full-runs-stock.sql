-- New, random fixture only; never touches an existing room. Everything rolls back.
-- Full 15- and 30-order runs through the normal pull chain with 2 A / 5 T starting stock.
begin;
do $$
declare a jsonb; c jsonb; r kanban_private.rooms%rowtype; g uuid; k11 uuid; k6 uuid; k1 uuid;
 i integer; now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint; item text; before_keys text;
begin
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k11 from kanban_private.station_access where room_id=r.id and view='Station 11';
 select access_key into k6 from kanban_private.station_access where room_id=r.id and view='Station 6';
 select access_key into k1 from kanban_private.station_access where room_id=r.id and view='Station 1';
 select md5(jsonb_object_agg(view,access_key)::text) into before_keys from kanban_private.station_access where room_id=r.id;
 g:=(r.state->>'generation')::uuid;
 foreach c in array array['{"runMinutes":20,"tCount":10,"aCount":5,"pattern":"TTATTA"}'::jsonb,'{"runMinutes":40,"tCount":20,"aCount":10,"pattern":"TTATTA"}'::jsonb] loop
   a:=kanban_private.production_action(r.id,r.instructor_key,'configure',gen_random_uuid(),g,null,c);
   g:=(a->'state'->>'generation')::uuid;
   if a->'state'->'inventory'<>'{"S1":{"A":2,"T":5},"S2":{"A":2,"T":5}}'::jsonb then raise exception 'Configured run stock wrong'; end if;
   a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
   a:=kanban_private.room_action(r.id,k6,'complete6',gen_random_uuid(),g,'K1');
   a:=kanban_private.room_action(r.id,k1,'complete1',gen_random_uuid(),g,'K2');
   update kanban_private.rooms set state=jsonb_set(state,'{start}',to_jsonb(now_ms-3000000)) where id=r.id;
   a:=kanban_private.room_action(r.id,r.instructor_key);
   for i in 1..jsonb_array_length(a->'state'->'orders') loop
     perform kanban_private.room_action(r.id,k11,'complete11',gen_random_uuid(),g,'TM-'||lpad(i::text,3,'0'));
     a:=kanban_private.room_action(r.id,k6); item:=a->'state'->'kanbans'->0->>'id';
     perform kanban_private.room_action(r.id,k6,'complete6',gen_random_uuid(),g,item);
     a:=kanban_private.room_action(r.id,k1); item:=a->'state'->'kanbans'->0->>'id';
     perform kanban_private.room_action(r.id,k1,'complete1',gen_random_uuid(),g,item);
   end loop;
   a:=kanban_private.room_action(r.id,r.instructor_key);
   if (a->'state'->>'completed')::integer<>jsonb_array_length(a->'state'->'orders') then raise exception 'Full run incomplete for %',c; end if;
   if a->'state'->'inventory'<>'{"S1":{"A":2,"T":5},"S2":{"A":2,"T":6}}'::jsonb then raise exception 'End stock unexpected: %',a->'state'->'inventory'; end if;
   a:=kanban_private.room_action(r.id,r.instructor_key,'reset',gen_random_uuid(),g); g:=(a->'state'->>'generation')::uuid;
 end loop;
 if before_keys<>(select md5(jsonb_object_agg(view,access_key)::text) from kanban_private.station_access where room_id=r.id) then raise exception 'Links changed'; end if;
end $$;
rollback;
select 'PASS: full 15- and 30-order runs with 2A/5T starting stock; no stock-outs; links unchanged. Fixture rolled back.' as result;
