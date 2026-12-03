-- Fixture test for db/station-team-logo.sql: run in a transaction; nothing persists.
begin;
create or replace function kanban_private.station_snapshot(s jsonb, view text) returns jsonb
language sql immutable set search_path = '' as $$
 select jsonb_build_object(
   'generation',s->'generation','start',s->'start','attack',s->'attack',
   'attackStart',s->'attackStart','paused',s->'paused','released',s->'released','pauseKind',s->'pauseKind','fault',s->'fault','cycle',s->'cycle','hideTimer',s->'hideTimer',
   'team',s->'label'->'team',
   'schedule',kanban_private.plan_for(coalesce(s->'config','{}'::jsonb)),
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
do $t$
declare s jsonb := '{"generation":"22222222-2222-4222-8222-222222222222","start":null,"label":{"type":"mass","team":"eagles"},"config":{"runMinutes":40,"tCount":20,"aCount":10,"pattern":"ATTATT"},"orders":[],"kanbans":[],"spares":[],"hideTimer":true}';
 v text; r jsonb;
begin
 foreach v in array array['Station 11','Station 6','Station 1','Spare Tire','Heijunka','Inventory'] loop
   r := kanban_private.station_snapshot(s,v);
   if r->>'team' is distinct from 'eagles' then raise exception 'team missing for %',v; end if;
   if r ? 'label' or r::text like '%mass%' then raise exception 'run type leaked for %',v; end if;
   if r->'hideTimer' <> 'true' then raise exception 'hideTimer lost'; end if;
 end loop;
 r := kanban_private.station_snapshot(s-'label','Station 11');
 if r->'team' <> 'null'::jsonb then raise exception 'expected null team, got %',r->'team'; end if;
 raise notice 'station-team-logo dry run OK';
end $t$;
rollback;
