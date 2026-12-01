-- Advanced (beta) runs. New, random fixture only; never touches an existing room. Rolls back.
begin;
do $$
declare p jsonb; c jsonb; a jsonb; r kanban_private.rooms%rowtype; g uuid; k11 uuid; k6 uuid; k1 uuid; kh uuid;
 now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint; i integer; item text; s jsonb; oee integer; tot integer;
begin
 -- Rule: takt = 60 s / OEE; orders = floor(run / takt); release every packet x takt.
 p:=kanban_private.plan_for('{"mode":"custom","runMinutes":40,"oee":75,"batchSize":6}');
 if p->>'totalOrders'<>'30' or p->>'intervalMs'<>'480000' or p->>'taktSeconds'<>'80.000' or p->>'batchCount'<>'5' or p->>'spareCount'<>'8' then raise exception 'Baseline custom plan wrong: %',p; end if;
 p:=kanban_private.plan_for('{"mode":"custom","runMinutes":30,"oee":80,"batchSize":5}');
 if p->>'totalOrders'<>'24' or p->>'intervalMs'<>'375000' or p->>'taktSeconds'<>'75.000' or p->>'batchCount'<>'5' then raise exception '80%% OEE plan wrong: %',p; end if;
 p:=kanban_private.plan_for('{"mode":"custom","runMinutes":25,"oee":83,"batchSize":4}');
 if p->>'totalOrders'<>'20' or p->>'intervalMs'<>'289156' then raise exception 'Fractional takt plan wrong: %',p; end if;
 -- Never overproduce: every order fits in the run at takt pace, and the last release is inside the run.
 for i in 5..90 loop
   oee:=50+(i*7)%51; tot:=floor((i*60000)/round(6000000.0/oee));
   p:=kanban_private.plan_for(jsonb_build_object('mode','custom','runMinutes',i,'oee',oee,'batchSize',least(1+i%10,tot)));
   if (p->>'totalOrders')::bigint*round(6000000.0/(p->>'oee')::integer)>i*60000 then raise exception 'Overproduction at % min',i; end if;
   if ((p->>'totalOrders')::bigint+1)*round(6000000.0/(p->>'oee')::integer)<=i*60000 then raise exception 'Under-planned at % min',i; end if;
   if ((p->>'batchCount')::integer-1)*(p->>'intervalMs')::bigint>=i*60000 then raise exception 'Release after run end at % min',i; end if;
 end loop;
 -- Limits.
 begin perform kanban_private.plan_for('{"mode":"custom","runMinutes":1,"oee":80,"batchSize":4}'); raise exception 'Allowed 1 minute';
 exception when raise_exception then if sqlerrm not like 'Custom run time must be 5 to 90%' then raise; end if; end;
 begin perform kanban_private.plan_for('{"mode":"custom","runMinutes":40,"oee":120,"batchSize":4}'); raise exception 'Allowed OEE 120';
 exception when raise_exception then if sqlerrm not like 'OEE must be 50 to 100%' then raise; end if; end;
 begin perform kanban_private.plan_for('{"mode":"custom","runMinutes":5,"oee":50,"batchSize":10}'); raise exception 'Allowed packet over total';
 exception when raise_exception then if sqlerrm not like 'Packet size cannot be larger%' then raise; end if; end;
 begin perform kanban_private.validate_config('{"mode":"custom","runMinutes":30,"oee":80,"batchSize":5,"tCount":20,"aCount":10,"pattern":"TTATTA"}'); raise exception 'Wrong total accepted';
 exception when raise_exception then if sqlerrm not like 'The Model T and Model A quantities must total 24%' then raise; end if; end;
 -- Presets are unchanged.
 if kanban_private.plan_for('{"runMinutes":40}')<>kanban_private.run_plan(40) or kanban_private.plan_for('{"runMinutes":20}')<>kanban_private.run_plan(20) or kanban_private.plan_for('{}')<>kanban_private.run_plan(40) then raise exception 'Preset plan changed'; end if;
 if kanban_private.validate_config(null)<>'{"runMinutes":40,"tCount":20,"aCount":10,"pattern":"TTATTA"}'::jsonb then raise exception 'Default config changed'; end if;
 -- Full custom run through capability-checked actions on a new fixture.
 c:='{"mode":"custom","runMinutes":30,"oee":80,"batchSize":5,"tCount":16,"aCount":8,"pattern":"TTATTA"}';
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k11 from kanban_private.station_access where room_id=r.id and view='Station 11';
 select access_key into k6 from kanban_private.station_access where room_id=r.id and view='Station 6';
 select access_key into k1 from kanban_private.station_access where room_id=r.id and view='Station 1';
 select access_key into kh from kanban_private.station_access where room_id=r.id and view='Heijunka';
 g:=(r.state->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'configure',gen_random_uuid(),g,null,c);
 if a->'state'->'config'<>'{"mode":"custom","runMinutes":30,"oee":80,"batchSize":5,"tCount":16,"aCount":8,"pattern":"TTATTA"}'::jsonb then raise exception 'Custom config not saved: %',a->'state'->'config'; end if;
 if jsonb_array_length(a->'state'->'orders')<>24 then raise exception 'Custom order count wrong'; end if;
 g:=(a->'state'->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 if a->'state'->>'released'<>'1' or (select count(*) from jsonb_array_elements(a->'state'->'orders') o where o->>'status'='released')<>5 then raise exception 'First custom packet wrong'; end if;
 a:=kanban_private.production_action(r.id,kh,'sync');
 if a->'state'->'schedule'->>'intervalMs'<>'375000' then raise exception 'Station schedule not custom'; end if;
 -- Release boundaries at 375 s.
 s:=a->'state';
 if kanban_private.advance(jsonb_set((select state from kanban_private.rooms where id=r.id),'{start}',to_jsonb(now_ms-374999)),now_ms)->>'released'<>'1' then raise exception 'Released early'; end if;
 if kanban_private.advance(jsonb_set((select state from kanban_private.rooms where id=r.id),'{start}',to_jsonb(now_ms-375000)),now_ms)->>'released'<>'2' then raise exception 'Boundary release failed'; end if;
 a:=kanban_private.room_action(r.id,k6,'complete6',gen_random_uuid(),g,'K1');
 a:=kanban_private.room_action(r.id,k1,'complete1',gen_random_uuid(),g,'K2');
 update kanban_private.rooms set state=jsonb_set(state,'{start}',to_jsonb(now_ms-1800000)) where id=r.id;
 a:=kanban_private.room_action(r.id,r.instructor_key);
 if a->'state'->>'released'<>'5' then raise exception 'All five packets should be released'; end if;
 for i in 1..24 loop
   perform kanban_private.room_action(r.id,k11,'complete11',gen_random_uuid(),g,'TM-'||lpad(i::text,3,'0'));
   a:=kanban_private.room_action(r.id,k6); item:=a->'state'->'kanbans'->0->>'id';
   perform kanban_private.room_action(r.id,k6,'complete6',gen_random_uuid(),g,item);
   a:=kanban_private.room_action(r.id,k1); item:=a->'state'->'kanbans'->0->>'id';
   perform kanban_private.room_action(r.id,k1,'complete1',gen_random_uuid(),g,item);
 end loop;
 a:=kanban_private.room_action(r.id,r.instructor_key);
 if a->>'revision' is null or a->'state'->>'completed'<>'24' then raise exception 'Custom run incomplete'; end if;
 a:=kanban_private.room_action(r.id,r.instructor_key,'reset',gen_random_uuid(),g);
 if a->'state'->'config'<>c then raise exception 'Reset lost custom settings'; end if;
end $$;
rollback;
select 'PASS: takt-based plans (80/75/fractional takt), no overproduction for 86 run lengths, limits, presets unchanged, full 24-order custom run, custom packet timing, settings kept on reset. Fixture rolled back.' as result;
