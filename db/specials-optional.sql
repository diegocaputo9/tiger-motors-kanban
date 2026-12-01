-- Standard runs: special orders are optional (off unless config.specials = true) and the
-- 40-minute run releases a packet every 7.5 minutes (450 s) instead of 8. Advanced runs keep
-- their explicit specialCount. Same signatures and grants. Applied 2026-12-01.
create or replace function kanban_private.run_plan(p_minutes integer default 40) returns jsonb
language plpgsql immutable set search_path = '' as $$
begin
 if p_minutes not in (20,40) or p_minutes is null then raise exception 'Choose a 20-minute or 40-minute run'; end if;
 return case when p_minutes=20 then
   '{"runMinutes":20,"totalOrders":15,"batchSize":4,"batchCount":4,"intervalSeconds":300,"spareCount":4}'::jsonb
 else '{"runMinutes":40,"totalOrders":30,"batchSize":6,"batchCount":5,"intervalSeconds":450,"spareCount":8}'::jsonb end;
end;
$$;

create or replace function kanban_private.plan_for(c jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
-- Presets (40 / 20 minutes): special orders only when config.specials is true.
-- An advanced (beta) run is planned from takt time:
--   cycle time is fixed at 60 s; takt time = cycle time / OEE;
--   orders = floor(run time / takt time), so the line is never scheduled to overproduce;
--   one Heijunka packet of batchSize cards is released every batchSize x takt time;
--   special orders are at least 225 s apart (the cell's capability) = ceil(225 s / takt) orders.
declare minutes integer; oee integer; bs integer; takt_ms bigint; total integer; special integer; p jsonb;
begin
 if coalesce(c->>'mode','')<>'custom' then
   p:=kanban_private.run_plan(coalesce(c->>'runMinutes','40')::integer);
   if coalesce(c->>'specials','false')<>'true' then p:=jsonb_set(p,'{spareCount}','0'); end if;
   return p;
 end if;
 if coalesce(c->>'runMinutes','')!~'^[0-9]{1,3}$' or coalesce(c->>'oee','')!~'^[0-9]{1,3}$'
    or coalesce(c->>'batchSize','')!~'^[0-9]{1,2}$' then
   raise exception 'Advanced settings need whole numbers for run time, OEE and packet size';
 end if;
 minutes:=(c->>'runMinutes')::integer; oee:=(c->>'oee')::integer; bs:=(c->>'batchSize')::integer;
 if minutes<5 or minutes>90 then raise exception 'Custom run time must be 5 to 90 minutes'; end if;
 if oee<50 or oee>100 then raise exception 'OEE must be 50 to 100 percent'; end if;
 if bs<1 or bs>10 then raise exception 'Packet size must be 1 to 10 cards'; end if;
 takt_ms:=round(6000000.0/oee);
 total:=(minutes*60000)/takt_ms;
 if bs>total then raise exception 'Packet size cannot be larger than the % orders in this run',total; end if;
 if c ? 'specialCount' then
   if coalesce(c->>'specialCount','')!~'^[0-9]{1,2}$' then raise exception 'Use a whole number of special orders'; end if;
   special:=(c->>'specialCount')::integer;
 else special:=(total*4)/15; end if;
 return jsonb_build_object('runMinutes',minutes,'totalOrders',total,'batchSize',bs,
   'batchCount',(total+bs-1)/bs,'intervalMs',bs*takt_ms,'intervalSeconds',round(bs*takt_ms/1000.0,3),
   'spareCount',special,'custom',true,'oee',oee,'cycleSeconds',60,'taktSeconds',round(takt_ms/1000.0,3),
   'specialGapSeconds',225,'specialGap',ceil(225000.0/takt_ms)::integer);
end;
$$;

create or replace function kanban_private.validate_config(p_config jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare c jsonb:=coalesce(p_config,'{"runMinutes":40,"tCount":20,"aCount":10,"pattern":"TTATTA"}'::jsonb);
 t integer; a integer; total integer; pattern text; sequence text; plan jsonb; custom boolean; special integer; models text; fit integer;
begin
 if jsonb_typeof(c)<>'object' or coalesce(c->>'tCount','')!~'^[0-9]{1,2}$'
    or coalesce(c->>'aCount','')!~'^[0-9]{1,2}$' then
   raise exception 'Use whole-number Model T and Model A quantities';
 end if;
 if c ? 'specials' and jsonb_typeof(c->'specials')<>'boolean' then raise exception 'Special orders must be on or off'; end if;
 custom:=coalesce(c->>'mode','')='custom';
 if not custom and coalesce(c->>'runMinutes','40') not in ('20','40') then raise exception 'Choose a 20-minute or 40-minute run'; end if;
 plan:=kanban_private.plan_for(c);
 total:=(plan->>'totalOrders')::integer;
 t:=(c->>'tCount')::integer; a:=(c->>'aCount')::integer;
 if t<0 or a<0 or t>total or a>total or t+a<>total then
   raise exception 'The Model T and Model A quantities must total %',total;
 end if;
 pattern:=upper(regexp_replace(coalesce(c->>'pattern',''),'[[:space:]]+','','g'));
 if length(pattern)<1 or length(pattern)>total or pattern!~'^[TA]+$' then
   raise exception 'Use 1 to % letters, T or A, for the production pattern',total;
 end if;
 sequence:=left(repeat(pattern,total),total);
 if length(sequence)-length(replace(sequence,'T',''))<>t then
   raise exception 'The repeated pattern does not match the chosen Model T / Model A quantities';
 end if;
 if custom and c ? 'specialCount' then
   special:=(plan->>'spareCount')::integer; models:=coalesce(c->>'specialModels','');
   if models not in ('T','A','AT') then raise exception 'Choose Model T, Model A or both for special orders'; end if;
   if kanban_private.special_slots(sequence,models,special,(plan->>'specialGap')::integer) is null then
     fit:=kanban_private.max_special(sequence,models,(plan->>'specialGap')::integer);
     raise exception 'Only % special orders fit 225 seconds apart with this mix (at least % orders apart)',fit,(plan->>'specialGap')::integer;
   end if;
   return jsonb_build_object('mode','custom','runMinutes',(plan->>'runMinutes')::integer,'oee',(plan->>'oee')::integer,
     'batchSize',(plan->>'batchSize')::integer,'tCount',t,'aCount',a,'pattern',pattern,'specialCount',special,'specialModels',models);
 end if;
 if custom then
   return jsonb_build_object('mode','custom','runMinutes',(plan->>'runMinutes')::integer,'oee',(plan->>'oee')::integer,
     'batchSize',(plan->>'batchSize')::integer,'tCount',t,'aCount',a,'pattern',pattern);
 end if;
 return jsonb_build_object('runMinutes',(plan->>'runMinutes')::integer,'tCount',t,'aCount',a,'pattern',pattern)
   ||case when c->>'specials'='true' then '{"specials":true}'::jsonb else '{}'::jsonb end;
end;
$$;
