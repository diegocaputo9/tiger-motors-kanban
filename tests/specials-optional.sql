-- Optional special orders on standard runs and 7.5-minute releases. New, random fixture only. Rolls back.
begin;
do $$
declare r kanban_private.rooms%rowtype; g uuid; a jsonb; n integer;
begin
 if kanban_private.plan_for('{"runMinutes":40}')->>'intervalSeconds'<>'450' then raise exception '40-min interval not 450 s'; end if;
 if kanban_private.plan_for('{"runMinutes":20}')->>'intervalSeconds'<>'300' then raise exception '20-min interval changed'; end if;
 if kanban_private.plan_for('{}')->>'spareCount'<>'0' or kanban_private.plan_for('{"runMinutes":40,"specials":true}')->>'spareCount'<>'8'
   or kanban_private.plan_for('{"runMinutes":20,"specials":true}')->>'spareCount'<>'4' then raise exception 'Preset special counts wrong'; end if;
 if kanban_private.plan_for('{"mode":"custom","runMinutes":40,"oee":80,"batchSize":6,"specialCount":5}')->>'spareCount'<>'5' then raise exception 'Advanced count changed'; end if;
 begin perform kanban_private.validate_config('{"runMinutes":40,"tCount":20,"aCount":10,"pattern":"TTATTA","specials":"yes"}'); raise exception 'Bad specials accepted';
 exception when raise_exception then if sqlerrm not like 'Special orders must be on or off%' then raise; end if; end;
 if kanban_private.validate_config('{"runMinutes":40,"tCount":20,"aCount":10,"pattern":"TTATTA","specials":false}') ? 'specials' then raise exception 'specials:false kept'; end if;
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 g:=(r.state->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'reset',gen_random_uuid(),g);
 select count(*) into n from jsonb_array_elements(a->'state'->'orders') o where (o->>'spare')::boolean;
 if n<>0 then raise exception 'Default run has % special orders',n; end if;
 g:=(a->'state'->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'configure',gen_random_uuid(),g,null,'{"runMinutes":40,"tCount":20,"aCount":10,"pattern":"TTATTA","specials":true}');
 select count(*) into n from jsonb_array_elements(a->'state'->'orders') o where (o->>'spare')::boolean;
 if n<>8 or a->'state'->'config'->>'specials'<>'true' then raise exception 'Specials on: % special orders',n; end if;
 g:=(a->'state'->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'configure',gen_random_uuid(),g,null,'{"runMinutes":20,"tCount":10,"aCount":5,"pattern":"TTATTA"}');
 select count(*) into n from jsonb_array_elements(a->'state'->'orders') o where (o->>'spare')::boolean;
 if n<>0 then raise exception '20-min default has % special orders',n; end if;
end $$;
rollback;
select 'PASS: 40-min packets every 450 s (20-min unchanged); standard runs have no special orders unless specials=true (8 / 4); advanced count unchanged. Fixture rolled back.' as result;
