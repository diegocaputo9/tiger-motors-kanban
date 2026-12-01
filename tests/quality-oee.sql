-- Live OEE: Station 15 log, stop log and Station 11 finish times. New, random fixture only;
-- never touches an existing room. Rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; g uuid; k11 uuid; kh uuid; a jsonb; id11 text;
 now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
begin
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k11 from kanban_private.station_access where room_id=r.id and view='Station 11';
 select access_key into kh from kanban_private.station_access where room_id=r.id and view='Heijunka';
 g:=(r.state->>'generation')::uuid;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'quality',gen_random_uuid(),g,null,'{"model":"T","spare":false,"result":"good"}'); raise exception 'Logged before start';
 exception when raise_exception then if sqlerrm not like 'Start the run%' then raise; end if; end;
 a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 begin perform kanban_private.production_action(r.id,k11,'quality',gen_random_uuid(),g,null,'{"model":"T","spare":false,"result":"good"}'); raise exception 'Station logged quality';
 exception when raise_exception then if sqlerrm not like 'This link is restricted%' then raise; end if; end;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'quality',gen_random_uuid(),g,null,'{"model":"X","result":"good"}'); raise exception 'Bad model accepted';
 exception when raise_exception then if sqlerrm not like 'Choose Model A or T%' then raise; end if; end;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'quality',gen_random_uuid(),g,null,'{"result":"good"}'); raise exception 'Missing model accepted';
 exception when raise_exception then if sqlerrm not like 'Choose Model A or T%' then raise; end if; end;
 a:=kanban_private.production_action(r.id,r.instructor_key,'quality',gen_random_uuid(),g,null,'{"model":"T","spare":true,"result":"good"}');
 a:=kanban_private.production_action(r.id,r.instructor_key,'quality',gen_random_uuid(),g,null,'{"model":"A","spare":false,"result":"ng"}');
 if jsonb_array_length(a->'state'->'quality')<>2 or a->'state'->'quality'->1->>'ok'<>'false' or a->'state'->'quality'->0->>'spare'<>'true'
   or a->'state'->'quality'->1->>'n'<>'2' or a->'state'->'events'->0->>'type'<>'ST15_CHECK' then raise exception 'Quality log wrong: %',a->'state'->'quality'; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'qualityUndo',gen_random_uuid(),g);
 if jsonb_array_length(a->'state'->'quality')<>1 or a->'state'->'quality'->0->>'model'<>'T' then raise exception 'Undo wrong'; end if;
 -- Station snapshots do not carry the quality log.
 a:=kanban_private.production_action(r.id,kh,'sync');
 if a->'state' ? 'quality' then raise exception 'Station snapshot leaks quality log'; end if;
 -- Station 11 completion stamps doneAt.
 a:=kanban_private.production_action(r.id,r.instructor_key,'sync');
 select o->>'id' into id11 from jsonb_array_elements(a->'state'->'orders') o where o->>'status'='released' limit 1;
 a:=kanban_private.production_action(r.id,k11,'complete11',gen_random_uuid(),g,id11);
 a:=kanban_private.production_action(r.id,r.instructor_key,'sync');
 if not exists(select 1 from jsonb_array_elements(a->'state'->'orders') o where o->>'id'=id11 and (o->>'doneAt')::bigint>=now_ms) then raise exception 'doneAt missing'; end if;
 -- Pause then ransomware: each restore appends a stop with its kind.
 a:=kanban_private.production_action(r.id,r.instructor_key,'pause',gen_random_uuid(),g);
 a:=kanban_private.production_action(r.id,r.instructor_key,'quality',gen_random_uuid(),g,null,'{"model":"A","result":"good"}');
 a:=kanban_private.production_action(r.id,r.instructor_key,'restore',gen_random_uuid(),g);
 a:=kanban_private.production_action(r.id,r.instructor_key,'attack',gen_random_uuid(),g);
 a:=kanban_private.production_action(r.id,r.instructor_key,'restore',gen_random_uuid(),g);
 if jsonb_array_length(a->'state'->'stops')<>2 or a->'state'->'stops'->0->>'kind'<>'pause' or a->'state'->'stops'->1->>'kind'<>'ransom'
   or (a->'state'->'stops'->1->>'to')::bigint<(a->'state'->'stops'->1->>'from')::bigint then raise exception 'Stops wrong: %',a->'state'->'stops'; end if;
 if jsonb_array_length(a->'state'->'quality')<>2 then raise exception 'Logging during pause failed'; end if;
 -- Reset clears the log and the stops.
 a:=kanban_private.production_action(r.id,r.instructor_key,'reset',gen_random_uuid(),g);
 if a->'state' ? 'quality' or a->'state' ? 'stops' then raise exception 'Reset kept OEE data'; end if;
end $$;
rollback;
select 'PASS: instructor-only Station 15 log with validation and undo; not sent to stations; Station 11 doneAt; pause/ransom stop log; reset clears it. Fixture rolled back.' as result;
