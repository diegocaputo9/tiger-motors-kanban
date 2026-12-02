-- Run history. New, random fixture only; never touches an existing room. Rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; g uuid; k6 uuid; a jsonb; h jsonb; id1 uuid; n integer;
begin
 if kanban_private.validate_config(null)->>'pattern'<>'ATTATT' then raise exception 'Default pattern is not ATTATT'; end if;
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k6 from kanban_private.station_access where room_id=r.id and view='Station 6';
 g:=(r.state->>'generation')::uuid;
 begin perform kanban_private.production_action(r.id,k6,'label',gen_random_uuid(),g,null,'{"type":"lean","team":"tigers"}'); raise exception 'Station labelled the run';
 exception when raise_exception then if sqlerrm not like 'This link is restricted%' then raise; end if; end;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'label',gen_random_uuid(),g,null,'{"type":"lunch"}'); raise exception 'Bad type accepted';
 exception when raise_exception then if sqlerrm not like 'Choose the run type%' then raise; end if; end;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'saveRun',gen_random_uuid(),g,null,'{"type":"lean","team":"tigers"}'); raise exception 'Saved before start';
 exception when raise_exception then if sqlerrm not like 'Start the run%' then raise; end if; end;
 a:=kanban_private.production_action(r.id,r.instructor_key,'label',gen_random_uuid(),g,null,'{"type":"lean"}');
 if a->'state'->'label'<>'{"type":"lean"}' or a->'state'->'events'->0->>'type'<>'RUN_LABEL' then raise exception 'Label failed %',a->'state'->'label'; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 begin perform kanban_private.production_action(r.id,r.instructor_key,'saveRun',gen_random_uuid(),g,null,'{"type":"lean"}'); raise exception 'Saved without a group';
 exception when raise_exception then if sqlerrm not like 'Choose the run type%' then raise; end if; end;
 a:=kanban_private.production_action(r.id,r.instructor_key,'quality',gen_random_uuid(),g,null,'{"model":"T","result":"good"}');
 a:=kanban_private.production_action(r.id,r.instructor_key,'quality',gen_random_uuid(),g,null,'{"model":"A","result":"ng"}');
 -- Pretend the run started 10 minutes ago with one completion.
 update kanban_private.rooms set state=jsonb_set(jsonb_set(state,'{start}',to_jsonb((state->>'start')::bigint-600000)),'{completed}','1') where id=r.id;
 a:=kanban_private.production_action(r.id,r.instructor_key,'saveRun',gen_random_uuid(),g,null,'{"type":"lean","team":"tigers"}');
 id1:=(a->'state'->'saved'->>'id')::uuid;
 if id1 is null or a->'state'->'events'->0->>'type'<>'RUN_SAVED' then raise exception 'Save did not mark the run'; end if;
 select metrics into h from kanban_private.run_history where id=id1;
 if (h->>'inspected')::int<>2 or (h->>'good')::int<>1 or (h->>'Q')::numeric<>0.5 or (h->>'A')::numeric<>1 or (h->>'produced')::int<>1
    or abs((h->>'P')::numeric-0.1333)>0.001 or abs((h->>'oee')::numeric-0.0667)>0.001 or h->>'producedFrom'<>'station11' then
   raise exception 'Metrics wrong: %',h; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'saveRun',gen_random_uuid(),g,null,'{"type":"mass","team":"eagles"}');
 select count(*) into n from kanban_private.run_history where room_id=r.id;
 if n<>1 or (a->'state'->'saved'->>'id')::uuid<>id1 then raise exception 'Saving again made a second row'; end if;
 select metrics into h from kanban_private.run_history where id=id1;
 if (h->>'produced')::int<>2 or h->>'producedFrom'<>'station15' then raise exception 'Mass run should count Station 15 checks: %',h; end if;
 h:=kanban_private.run_history_action(r.id,r.instructor_key,'list');
 if jsonb_array_length(h->'runs')<>1 or h->'runs'->0->>'type'<>'mass' or h->'runs'->0->>'team'<>'eagles' or jsonb_array_length(h->'runs'->0->'quality')<>2 then raise exception 'List wrong %',h; end if;
 begin perform kanban_private.run_history_action(r.id,k6,'list'); raise exception 'Station read history';
 exception when raise_exception then if sqlerrm not like 'Instructor link required%' then raise; end if; end;
 h:=kanban_private.run_history_action(r.id,r.instructor_key,'update',id1,'{"type":"kaizen","team":"industry"}');
 if h->'runs'->0->>'type'<>'kaizen' or h->'runs'->0->>'team'<>'industry' then raise exception 'Update failed'; end if;
 begin perform kanban_private.run_history_action(r.id,r.instructor_key,'update',id1,'{"type":"kaizen","team":"x"}'); raise exception 'Bad group accepted';
 exception when raise_exception then if sqlerrm not like 'Choose the run type%' then raise; end if; end;
 h:=kanban_private.run_history_action(r.id,r.instructor_key,'detail',id1);
 if jsonb_array_length(h->'events')<3 or jsonb_array_length(h->'orders')<>30 then raise exception 'Detail missing'; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'timer',gen_random_uuid(),g,null,'{"show":false}');
 a:=kanban_private.production_action(r.id,r.instructor_key,'reset',gen_random_uuid(),g);
 if a->'state'->'label'<>'{"type":"mass","team":"eagles"}' or a->'state' ? 'saved' or a->'state'->>'hideTimer'<>'true' then raise exception 'Reset lost the label/switch or kept saved: %',a->'state'; end if;
 if a->'state'->'config'->>'pattern'<>'ATTATT' then raise exception 'Fresh room pattern %',a->'state'->'config'; end if;
 g:=(a->'state'->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'configure',gen_random_uuid(),g,null,'{"runMinutes":20,"tCount":10,"aCount":5,"pattern":"ATT"}');
 if a->'state'->'label'<>'{"type":"mass","team":"eagles"}' or a->'state'->>'hideTimer'<>'true' then raise exception 'Configure lost the label/switch'; end if;
 a:=kanban_private.production_action(r.id,k6,'sync');
 if a->'state' ? 'label' then raise exception 'Station snapshot leaks the label'; end if;
 h:=kanban_private.run_history_action(r.id,r.instructor_key,'delete',id1);
 if jsonb_array_length(h->'runs')<>0 then raise exception 'Delete failed'; end if;
end $$;
rollback;
select 'PASS: ATTATT default; label/save instructor-only and validated; metrics match oee.js (mass counts Station 15); saving again updates one row; list/update/delete/detail; label and timer switch survive reset and configure. Fixture rolled back.' as result;
