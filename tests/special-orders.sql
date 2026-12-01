-- Advanced (beta) special orders. New, random fixture only; never touches an existing room. Rolls back.
begin;
do $$
declare seq text:=repeat('TTATTA',4); p integer[]; c jsonb; a jsonb; r kanban_private.rooms%rowtype; g uuid;
 k11 uuid; kt uuid; now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 i integer; j integer; n integer; gap integer; models text; s text; spares text;
begin
 -- 24 orders at 75 s takt: specials at least ceil(225/75)=3 orders apart (placement cases below pass explicit gaps).
 if (kanban_private.plan_for('{"mode":"custom","runMinutes":30,"oee":80,"batchSize":5}')->>'specialGap')<>'3' then raise exception 'Gap wrong'; end if;
 if kanban_private.special_slots(seq,'T',5,4)<>'{1,7,12,16,21}' then raise exception 'T placement: %',kanban_private.special_slots(seq,'T',5,4); end if;
 if kanban_private.special_slots(seq,'T',6,4) is not null or kanban_private.max_special(seq,'T',4)<>5 then raise exception 'T max wrong'; end if;
 if kanban_private.special_slots(seq,'A',4,4)<>'{2,8,14,20}' then raise exception 'A placement: %',kanban_private.special_slots(seq,'A',4,4); end if;
 if kanban_private.special_slots(seq,'AT',6,4)<>'{2,6,10,14,18,22}' then raise exception 'A+T placement: %',kanban_private.special_slots(seq,'AT',6,4); end if;
 if kanban_private.special_slots(seq,'T',0,4)<>'{}' then raise exception 'Zero specials wrong'; end if;
 -- Property check over many mixes: right count, eligible models only, never closer than the gap.
 foreach s in array array[repeat('TTATTA',15),repeat('TA',45),repeat('TTTA',20),repeat('ATTTTT',12),repeat('AATAAT',10)] loop
   foreach models in array array['T','A','AT'] loop
     for gap in 1..8 loop
       n:=kanban_private.max_special(s,models,gap);
       p:=kanban_private.special_slots(s,models,n,gap);
       if n>0 and (p is null or cardinality(p)<>n) then raise exception 'Max not placeable % % %',s,models,gap; end if;
       for i in 1..coalesce(cardinality(p),0) loop
         if position(substr(s,p[i]+1,1) in models)=0 then raise exception 'Ineligible model chosen'; end if;
         if i>1 and p[i]-p[i-1]<gap then raise exception 'Specials too close: % %',p,gap; end if;
       end loop;
     end loop;
   end loop;
 end loop;
 -- Validation and saved config.
 begin perform kanban_private.validate_config('{"mode":"custom","runMinutes":30,"oee":80,"batchSize":5,"tCount":16,"aCount":8,"pattern":"TTATTA","specialCount":9,"specialModels":"T"}'); raise exception 'Too many accepted';
 exception when raise_exception then if sqlerrm not like 'Only 8 special orders fit 225 seconds apart%' then raise; end if; end;
 begin perform kanban_private.validate_config('{"mode":"custom","runMinutes":30,"oee":80,"batchSize":5,"tCount":16,"aCount":8,"pattern":"TTATTA","specialCount":2,"specialModels":"X"}'); raise exception 'Bad models accepted';
 exception when raise_exception then if sqlerrm not like 'Choose Model T, Model A or both%' then raise; end if; end;
 -- Earlier advanced configs (no special fields) keep the old T-only rule.
 a:=kanban_private.fresh_with_config('{"mode":"custom","runMinutes":30,"oee":80,"batchSize":5,"tCount":16,"aCount":8,"pattern":"TTATTA"}');
 if (select count(*) from jsonb_array_elements(a->'orders') o where (o->>'spare')::boolean)<>6 then raise exception 'Legacy advanced spares changed'; end if;
 -- Presets unchanged.
 a:=kanban_private.fresh_with_config(null);
 if (select count(*) from jsonb_array_elements(a->'orders') o where (o->>'spare')::boolean)<>8 or exists(select 1 from jsonb_array_elements(a->'orders') o where (o->>'spare')::boolean and o->>'model'<>'T') then raise exception 'Preset spares changed'; end if;
 -- Full flow with Model A special orders through capability-checked actions.
 c:='{"mode":"custom","runMinutes":30,"oee":80,"batchSize":5,"tCount":16,"aCount":8,"pattern":"TTATTA","specialCount":4,"specialModels":"A"}';
 insert into kanban_private.rooms(id,instructor_key,station_key) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()) returning * into r;
 perform kanban_private.ensure_station_access(r.id);
 select access_key into k11 from kanban_private.station_access where room_id=r.id and view='Station 11';
 select access_key into kt from kanban_private.station_access where room_id=r.id and view='Spare Tire';
 g:=(r.state->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'configure',gen_random_uuid(),g,null,c);
 if a->'state'->'config'<>c then raise exception 'Special config not saved: %',a->'state'->'config'; end if;
 select string_agg(o->>'id',',' order by ord) into spares from jsonb_array_elements(a->'state'->'orders') with ordinality x(o,ord) where (o->>'spare')::boolean;
 if spares<>'TM-003,TM-009,TM-015,TM-021' then raise exception 'Special order ids wrong: %',spares; end if;
 g:=(a->'state'->>'generation')::uuid;
 a:=kanban_private.production_action(r.id,r.instructor_key,'start',gen_random_uuid(),g);
 update kanban_private.rooms set state=jsonb_set(state,'{start}',to_jsonb(now_ms-1800000)) where id=r.id;
 a:=kanban_private.production_action(r.id,kt,'sync');
 if jsonb_array_length(a->'state'->'spares')<>4 or exists(select 1 from jsonb_array_elements(a->'state'->'spares') x where x->>'model'<>'A') then raise exception 'Spare queue wrong: %',a->'state'->'spares'; end if;
 for i in 1..4 loop
   select x->>'id' into s from jsonb_array_elements(a->'state'->'spares') x where x->>'status'='open' limit 1;
   a:=kanban_private.production_action(r.id,kt,'completeSpare',gen_random_uuid(),g,s);
 end loop;
 if a->'state'->>'stationDone'<>'4' then raise exception 'Spare completions wrong'; end if;
 a:=kanban_private.room_action(r.id,r.instructor_key,'reset',gen_random_uuid(),g);
 if a->'state'->'config'<>c then raise exception 'Reset lost special settings'; end if;
end $$;
rollback;
select 'PASS: even special-order placement for T, A and both; 225 s spacing never violated (5 mixes x 3 model choices x 8 gaps); max count; validation; earlier advanced and preset spares unchanged; Model A specials through Spare Tire; kept on reset. Fixture rolled back.' as result;
