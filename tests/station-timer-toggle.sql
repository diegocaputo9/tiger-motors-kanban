-- Station timer switch. New, random fixture only; never touches an existing room. Rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; g uuid; k6 uuid; a jsonb;
begin
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k6 from kanban_private.station_access where room_id=r.id and view='Station 6';
 g:=(r.state->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,k6,'sync');
 if a->'state'->'hideTimer' <> 'null'::jsonb then raise exception 'Timers hidden by default'; end if;
 begin perform kanban_private.production_action(r.id,k6,'timer',gen_random_uuid(),g,null,'{"show":false}'); raise exception 'Station toggled timers';
 exception when raise_exception then if sqlerrm not like 'This link is restricted%' then raise; end if; end;
 begin perform kanban_private.production_action(r.id,r.instructor_key,'timer',gen_random_uuid(),g,null,'{"show":"no"}'); raise exception 'Bad value accepted';
 exception when raise_exception then if sqlerrm not like 'Choose whether%' then raise; end if; end;
 a:=kanban_private.production_action(r.id,r.instructor_key,'timer',gen_random_uuid(),g,null,'{"show":false}');
 if a->'state'->>'hideTimer'<>'true' or a->'state'->'events'->0->>'type'<>'TIMER_HIDDEN' then raise exception 'Hide failed'; end if;
 a:=kanban_private.production_action(r.id,k6,'sync');
 if a->'state'->>'hideTimer'<>'true' then raise exception 'Station snapshot missing hideTimer'; end if;
 a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 a:=kanban_private.production_action(r.id,r.instructor_key,'reset',gen_random_uuid(),g);
 if a->'state'->>'hideTimer'<>'true' then raise exception 'Reset dropped the switch'; end if;
 g:=(a->'state'->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'configure',gen_random_uuid(),g,null,'{"runMinutes":20,"tCount":10,"aCount":5,"pattern":"TTATTA"}');
 if a->'state'->>'hideTimer'<>'true' then raise exception 'Configure dropped the switch: %',a->'state'->'config'; end if;
 g:=(a->'state'->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'timer',gen_random_uuid(),g,null,'{"show":true}');
 if a->'state' ? 'hideTimer' or a->'state'->'events'->0->>'type'<>'TIMER_SHOWN' then raise exception 'Show failed'; end if;
end $$;
rollback;
select 'PASS: timers shown by default; only the instructor can switch them; value validated; stations see the switch; it survives reset and configure. Fixture rolled back.' as result;
