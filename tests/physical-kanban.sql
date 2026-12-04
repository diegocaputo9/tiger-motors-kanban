-- Physical kanban during the ransomware drill. New, random fixture only; never touches an existing room. Rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; g uuid; k11 uuid; a jsonb; m jsonb; st jsonb;
 now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
begin
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k11 from kanban_private.station_access where room_id=r.id and view='Station 11';
 g:=(r.state->>'generation')::uuid;
 -- Standard 40-minute run with special orders: spare tires on cars 5, 8, 12, 15, 20, 23, 27, 30.
 a:=kanban_private.production_action(r.id,r.instructor_key,'configure',gen_random_uuid(),g,null,
   '{"runMinutes":40,"tCount":20,"aCount":10,"pattern":"ATTATT","specials":true}'::jsonb);
 g:=(a->'state'->>'generation')::uuid;
 if (select string_agg(ord::text,',' order by ord) from jsonb_array_elements(a->'state'->'orders') with ordinality x(v,ord) where (v->>'spare')::boolean)
    <>'5,8,12,15,20,23,27,30' then raise exception 'Spare positions changed'; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 begin perform kanban_private.production_action(r.id,r.instructor_key,'manual',gen_random_uuid(),g); raise exception 'Manual without a drill';
 exception when raise_exception then if sqlerrm not like 'The physical kanban is only used%' then raise; end if; end;
 begin perform kanban_private.production_action(r.id,k11,'manual',gen_random_uuid(),g); raise exception 'Station went manual';
 exception when raise_exception then if sqlerrm not like 'This link is restricted%' then raise; end if; end;
 -- Run started 5 min ago; attack now.
 update kanban_private.rooms set state=jsonb_set(state,'{start}',to_jsonb(now_ms-300000)) where id=r.id;
 a:=kanban_private.production_action(r.id,r.instructor_key,'attack',gen_random_uuid(),g);
 if a->'state'->>'released'<>'1' then raise exception 'Expected one batch before the drill: %',a->'state'->>'released'; end if;
 -- Shift the drill: attack 10 min ago (minute 5), physical kanban running after 4 min.
 update kanban_private.rooms set state=jsonb_set(jsonb_set(state,'{start}',to_jsonb(now_ms-900000)),'{attackStart}',to_jsonb(now_ms-600000)) where id=r.id;
 a:=kanban_private.production_action(r.id,r.instructor_key,'manual',gen_random_uuid(),g);
 if a->'state'->>'manualAt' is null or a->'state'->'events'->0->>'type'<>'MANUAL_KANBAN' then raise exception 'Manual state wrong'; end if;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'manual',gen_random_uuid(),g); raise exception 'Manual twice';
 exception when raise_exception then if sqlerrm not like 'The physical kanban is already running%' then raise; end if; end;
 update kanban_private.rooms set state=jsonb_set(state,'{manualAt}',to_jsonb(now_ms-360000)) where id=r.id;
 -- Downtime stops at manualAt while the drill is still open.
 m:=kanban_private.run_metrics((select state from kanban_private.rooms where id=r.id),now_ms);
 if (m->>'ransomMs')::bigint<>240000 then raise exception 'Open drill downtime wrong: %',m->>'ransomMs'; end if;
 -- Stations stay locked; releases wait for the return to digital.
 begin perform kanban_private.production_action(r.id,k11,'complete11',gen_random_uuid(),g,'TM-001'); raise exception 'Station worked during the drill';
 exception when raise_exception then if sqlerrm not like 'Production is stopped or paused%' then raise; end if; end;
 -- Bad counts.
 begin perform kanban_private.production_action(r.id,r.instructor_key,'restore',gen_random_uuid(),g,null,'{"built":-1}'); raise exception 'Negative count';
 exception when raise_exception then if sqlerrm not like 'Enter the number of cars built%' then raise; end if; end;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'restore',gen_random_uuid(),g,null,'{"built":2.5}'); raise exception 'Fraction';
 exception when raise_exception then if sqlerrm not like 'Enter the number of cars built%' then raise; end if; end;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'restore',gen_random_uuid(),g,null,'{"built":"5"}'); raise exception 'Text count';
 exception when raise_exception then if sqlerrm not like 'Enter the number of cars built%' then raise; end if; end;
 -- At minute 15 three batches are due (0, 7.5, 15): 18 cars released, so 19 is too many.
 begin perform kanban_private.production_action(r.id,r.instructor_key,'restore',gen_random_uuid(),g,null,'{"built":19}'); raise exception 'Too many';
 exception when raise_exception then if sqlerrm not like 'Only 18 released cars%' then raise; end if; end;
 if (select state->>'attack' from kanban_private.rooms where id=r.id)<>'true' then raise exception 'Failed restore changed state'; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'restore',gen_random_uuid(),g,null,'{"built":8}');
 st:=a->'state';
 if st->>'attack'<>'false' or st ? 'manualAt' or (st->>'paused')::bigint<>0 then raise exception 'Clock was compensated or drill still open: %',st->>'paused'; end if;
 if st->>'released'<>'3' or st->>'completed'<>'8' then raise exception 'Catch-up wrong: released % completed %',st->>'released',st->>'completed'; end if;
 if (select count(*) from jsonb_array_elements(st->'orders') v where v->>'status'='complete' and (v->>'manual')::boolean)<>8
    or (select max(ord) from jsonb_array_elements(st->'orders') with ordinality x(v,ord) where v->>'status'='complete')<>8 then raise exception 'Wrong orders closed'; end if;
 if (select count(*) from jsonb_array_elements(st->'spares') v where v->>'status'='done')<>2
    or (select count(*) from jsonb_array_elements(st->'spares') v where v->>'status'='open')<>2 then raise exception 'Spare tires wrong: %',st->'spares'; end if;
 if st->'events'->0->>'detail' not like 'Back to digital: 8 cars built on the physical kanban (TM-001–TM-008; 5 T / 3 A; 2 spare tires)'
    then raise exception 'Event wrong: %',st->'events'->0->>'detail'; end if;
 if jsonb_array_length(st->'stops')<>2 or st->'stops'->0->>'kind'<>'ransom' or st->'stops'->1->>'kind'<>'manual'
    or (st->'stops'->0->>'to')::bigint-(st->'stops'->0->>'from')::bigint<>240000 then raise exception 'Stops wrong: %',st->'stops'; end if;
 -- Station 11 picks up at car 9 with a fresh cycle timer.
 if (st->'cycle'->>'11')::bigint<899000 then raise exception 'Cycle timer not restarted: %',st->'cycle'; end if;
 a:=kanban_private.production_action(r.id,k11,'complete11',gen_random_uuid(),g,'TM-009');
 if a->'state'->>'stationDone'<>'9' then raise exception 'Station 11 could not continue: %',a->'state'->>'stationDone'; end if;
 m:=kanban_private.run_metrics((select state from kanban_private.rooms where id=r.id),now_ms+1000);
 if (m->>'ransomMs')::bigint<>240000 or (m->>'produced')::integer<>9 then raise exception 'Metrics wrong: %',m; end if;
 -- A drill restored without the physical kanban: all of it is downtime, no cars.
 a:=kanban_private.production_action(r.id,r.instructor_key,'attack',gen_random_uuid(),g);
 a:=kanban_private.production_action(r.id,r.instructor_key,'restore',gen_random_uuid(),g);
 if a->'state'->'stops'->2->>'kind'<>'ransom' or jsonb_array_length(a->'state'->'stops')<>3 or a->'state'->>'completed'<>'9'
    or a->'state'->'events'->0->>'detail'<>'Back to digital: no cars built on the physical kanban' then raise exception 'Plain restore wrong'; end if;
 -- Pause / Resume still stops the clock.
 a:=kanban_private.production_action(r.id,r.instructor_key,'pause',gen_random_uuid(),g);
 begin perform kanban_private.production_action(r.id,r.instructor_key,'manual',gen_random_uuid(),g); raise exception 'Manual during pause';
 exception when raise_exception then if sqlerrm not like 'The physical kanban is only used%' then raise; end if; end;
 update kanban_private.rooms set state=jsonb_set(state,'{attackStart}',to_jsonb(now_ms-60000)) where id=r.id;
 a:=kanban_private.production_action(r.id,r.instructor_key,'restore',gen_random_uuid(),g);
 if (a->'state'->>'paused')::bigint<60000 or a->'state'->'events'->0->>'type'<>'RESUME' then raise exception 'Resume wrong'; end if;
 raise notice 'physical-kanban: all checks passed';
end $$;
rollback;
