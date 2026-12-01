-- Advanced (beta) special orders: count, eligible models (T, A or both), even spread with
-- at least 240 s between special orders. Presets and earlier advanced configs unchanged.
-- New private helpers special_slots and max_special. Same signatures and grants. 2026-12-01.
create or replace function kanban_private.special_slots(seq text, models text, n integer, gap integer) returns integer[]
language plpgsql immutable set search_path = '' as $$
-- Even spread with a minimum distance: special order k aims at the middle of its share of
-- the run, then takes the nearest eligible order (A, T or both) at least `gap` orders after
-- the previous special order (ties go to the earlier order). NULL when they do not fit.
declare total integer:=length(seq); elig integer[]:='{}'; picks integer[]:='{}';
 k integer; i integer; prev integer:=null; target integer; lo integer; before integer; after integer;
begin
 if n<=0 then return picks; end if;
 for i in 0..total-1 loop
   if position(substr(seq,i+1,1) in models)>0 then elig:=elig||i; end if;
 end loop;
 for k in 0..n-1 loop
   target:=((2*k+1)*total)/(2*n);
   lo:=case when prev is null then 0 else prev+gap end;
   select max(e) into before from unnest(elig) e where e>=lo and e<target;
   select min(e) into after from unnest(elig) e where e>=greatest(lo,target);
   if before is null and after is null then return null; end if;
   if after is null or (before is not null and target-before<=after-target) then prev:=before; else prev:=after; end if;
   picks:=picks||prev;
 end loop;
 return picks;
end;
$$;

create or replace function kanban_private.max_special(seq text, models text, gap integer) returns integer
language plpgsql immutable set search_path = '' as $$
declare m integer;
begin
 for m in reverse length(seq)-length(regexp_replace(seq,'['||models||']','','g'))..1 loop
   if kanban_private.special_slots(seq,models,m,gap) is not null then return m; end if;
 end loop;
 return 0;
end;
$$;

revoke all on function kanban_private.special_slots(text,text,integer,integer) from public,anon,authenticated;
revoke all on function kanban_private.max_special(text,text,integer) from public,anon,authenticated;

create or replace function kanban_private.plan_for(c jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
-- Presets (40 / 20 minutes) are unchanged. An advanced (beta) run is planned from takt time:
--   cycle time is fixed at 60 s; takt time = cycle time / OEE;
--   orders = floor(run time / takt time), so the line is never scheduled to overproduce;
--   one Heijunka packet of batchSize cards is released every batchSize x takt time;
--   special orders are at least 240 s apart (the cell's capability) = ceil(240 s / takt) orders.
declare minutes integer; oee integer; bs integer; takt_ms bigint; total integer; special integer;
begin
 if coalesce(c->>'mode','')<>'custom' then
   return kanban_private.run_plan(coalesce(c->>'runMinutes','40')::integer);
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
   'specialGapSeconds',240,'specialGap',ceil(240000.0/takt_ms)::integer);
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
     raise exception 'Only % special orders fit 240 seconds apart with this mix (at least % orders apart)',fit,(plan->>'specialGap')::integer;
   end if;
   return jsonb_build_object('mode','custom','runMinutes',(plan->>'runMinutes')::integer,'oee',(plan->>'oee')::integer,
     'batchSize',(plan->>'batchSize')::integer,'tCount',t,'aCount',a,'pattern',pattern,'specialCount',special,'specialModels',models);
 end if;
 if custom then
   return jsonb_build_object('mode','custom','runMinutes',(plan->>'runMinutes')::integer,'oee',(plan->>'oee')::integer,
     'batchSize',(plan->>'batchSize')::integer,'tCount',t,'aCount',a,'pattern',pattern);
 end if;
 return jsonb_build_object('runMinutes',(plan->>'runMinutes')::integer,'tCount',t,'aCount',a,'pattern',pattern);
end;
$$;

create or replace function kanban_private.fresh_with_config(p_config jsonb) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare c jsonb:=kanban_private.validate_config(p_config); orders jsonb:='[]'; plan jsonb;
 sequence text; t integer; spare_count integer; total integer; t_ordinal integer:=0;
 i integer; model text; has_spare boolean; slots integer[];
begin
 plan:=kanban_private.plan_for(c); total:=(plan->>'totalOrders')::integer;
 sequence:=left(repeat(c->>'pattern',total),total);
 t:=(c->>'tCount')::integer; spare_count:=least((plan->>'spareCount')::integer,t);
 if c ? 'specialCount' then
   slots:=kanban_private.special_slots(sequence,c->>'specialModels',(c->>'specialCount')::integer,(plan->>'specialGap')::integer);
 end if;
 for i in 1..total loop
   model:=substr(sequence,i,1); has_spare:=false;
   if slots is not null then
     has_spare:=(i-1)=any(slots);
   elsif model='T' then
     t_ordinal:=t_ordinal+1;
     has_spare:=(t_ordinal*spare_count)/t>((t_ordinal-1)*spare_count)/t;
   end if;
   orders:=orders||jsonb_build_array(jsonb_build_object('id','TM-'||lpad(i::text,3,'0'),
     'model',model,'spare',has_spare,'status','planned','option','none'));
 end loop;
 return jsonb_build_object('generation',gen_random_uuid(),'config',c,'schedule',plan,'orders',orders,
   'released',0,'start',null,'attack',false,'attackStart',null,'paused',0,
   'inventory','{"S1":{"A":2,"T":5},"S2":{"A":2,"T":5}}'::jsonb,
   'kanbans','[]'::jsonb,'nextK',1,'spares','[]'::jsonb,'events','[]'::jsonb,'completed',0);
end;
$$;

create or replace function kanban_private.advance(s jsonb, ms bigint) returns jsonb
language plpgsql set search_path = '' as $$
declare plan jsonb; target integer; b integer; i integer; o jsonb; batch_size integer;
 total integer; interval_ms bigint;
begin
 if s->>'start' is null or (s->>'attack')::boolean then return s; end if;
 plan:=kanban_private.plan_for(coalesce(s->'config','{}'::jsonb));
 total:=jsonb_array_length(s->'orders'); batch_size:=(plan->>'batchSize')::integer;
 interval_ms:=coalesce((plan->>'intervalMs')::bigint,(plan->>'intervalSeconds')::bigint*1000);
 target:=least((plan->>'batchCount')::integer,
   greatest(0,(ms-(s->>'start')::bigint-(s->>'paused')::bigint)/interval_ms)::integer+1);
 while (s->>'released')::integer < target loop
   b:=(s->>'released')::integer;
   for i in b*batch_size..least(total-1,b*batch_size+batch_size-1) loop
     o:=s->'orders'->i;
     s:=jsonb_set(s,array['orders',i::text,'status'],'"released"');
     if (o->>'spare')::boolean then
       s:=jsonb_set(s,array['orders',i::text,'option'],'"queued"');
       s:=jsonb_set(s,'{spares}',(s->'spares')||jsonb_build_array(jsonb_build_object('id',o->>'id','status','open','model',o->>'model')));
     end if;
   end loop;
   s:=jsonb_set(s,'{released}',to_jsonb(b+1));
   s:=kanban_private.add_event(s,'BATCH_RELEASE','Batch '||(b+1),ms);
 end loop;
 return s;
end;
$$;
