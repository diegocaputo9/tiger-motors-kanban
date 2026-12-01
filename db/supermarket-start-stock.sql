-- Supermarket starting stock S1/S2 = 2 Model A, 5 Model T (was 8/8), and finished goods
-- (vehicles completed at Station 11, by model) on the Supermarkets screen.
-- New runs only: the current room keeps its numbers until the next Reset/Apply.
-- Same signatures, owners and grants. Applied 2026-11-30.
create or replace function kanban_private.fresh_with_config(p_config jsonb) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare c jsonb:=kanban_private.validate_config(p_config); orders jsonb:='[]'; plan jsonb;
 sequence text; t integer; spare_count integer; total integer; t_ordinal integer:=0;
 i integer; model text; has_spare boolean;
begin
 plan:=kanban_private.run_plan((c->>'runMinutes')::integer); total:=(plan->>'totalOrders')::integer;
 sequence:=left(repeat(c->>'pattern',total),total);
 t:=(c->>'tCount')::integer; spare_count:=least((plan->>'spareCount')::integer,t);
 for i in 1..total loop
   model:=substr(sequence,i,1); has_spare:=false;
   if model='T' then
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

create or replace function kanban_private.station_snapshot(s jsonb, view text) returns jsonb
language sql immutable set search_path = '' as $$
 select jsonb_build_object(
   'generation',s->'generation','start',s->'start','attack',s->'attack',
   'attackStart',s->'attackStart','paused',s->'paused','released',s->'released',
   'schedule',kanban_private.run_plan(coalesce(s->'config'->>'runMinutes','40')::integer),
   'orders',case when view='Heijunka' then s->'orders' when view='Station 11' then
     (select coalesce(jsonb_agg(o),'[]'::jsonb) from jsonb_array_elements(s->'orders') o where o->>'status'='released') else '[]'::jsonb end,
   'kanbans',case when view in ('Station 1','Station 6') then
     (select coalesce(jsonb_agg(k),'[]'::jsonb) from jsonb_array_elements(s->'kanbans') k
      where (k->>'cell')::integer=case when view='Station 6' then 2 else 1 end and k->>'status'='open') else '[]'::jsonb end,
   'spares',case when view='Spare Tire' then s->'spares' else '[]'::jsonb end,
   'inventory',case when view='Inventory' then coalesce(s->'inventory','{}'::jsonb)||jsonb_build_object('FG',jsonb_build_object(
       'A',(select count(*) from jsonb_array_elements(coalesce(s->'orders','[]'::jsonb)) o where o->>'status'='complete' and o->>'model'='A'),
       'T',(select count(*) from jsonb_array_elements(coalesce(s->'orders','[]'::jsonb)) o where o->>'status'='complete' and o->>'model'='T')))
     else '{}'::jsonb end,
   'events',case when view='History' then s->'events' else '[]'::jsonb end,
   'stationDone',case
     when view='Station 11' then coalesce((s->>'completed')::integer,0)
     when view in ('Station 1','Station 6') then
       (select count(*)::integer from jsonb_array_elements(coalesce(s->'kanbans','[]'::jsonb)) k
        where (k->>'cell')::integer=case when view='Station 6' then 2 else 1 end and k->>'status'='done')
     when view='Spare Tire' then
       (select count(*)::integer from jsonb_array_elements(coalesce(s->'spares','[]'::jsonb)) x where x->>'status'='done')
     else null end
 );
$$;
