-- Stock history for the owner: when each device entered, was topped up, sold,
-- returned, corrected or archived. Read-only: built from the append-only audit
-- (kept since 2026-11-10) plus the devices' own creation dates for older stock.
create index if not exists hr_audit_devices on public.hr_audit(row_id, created_at) where entity='devices';
create index if not exists hr_audit_device_sales on public.hr_audit(created_at) where entity in ('device_sales','device_returns');

create or replace function public.hcash_stock_log(p_device uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if not public.hr_active() or not public.is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
 with audit as (
  select a.id, a.created_at, a.actor_id, a.row_id::uuid device_id, a.before_data b, a.after_data n,
   (a.before_data->>'qty')::int q0, coalesce((a.after_data->>'qty')::int,0) q1
  from public.hr_audit a where a.entity='devices' and (p_device is null or a.row_id=p_device::text)
 ), linked as (
  select a.*, s.kind link, s.sale_id, s.price
  from audit a left join lateral (
   -- The sale/return audit row is written by the same transaction, moments apart.
   select case when x.entity='device_returns' then 'return' when x.before_data is null then 'sale' else 'sale_cancel' end kind,
    case when x.entity='device_returns' then x.after_data->>'sale_id' else x.row_id end sale_id,
    (x.after_data->>'sell_price')::numeric price
   from public.hr_audit x
   where a.q0 is not null and a.q0<>a.q1 and x.entity in ('device_sales','device_returns')
    and x.created_at between a.created_at-interval '3 seconds' and a.created_at+interval '3 seconds'
    and x.after_data->>'device_id'=a.device_id::text and (x.after_data->>'qty')::int=abs(a.q1-a.q0)
    and case when a.q1<a.q0 then x.entity='device_sales' and x.before_data is null
             else x.entity='device_returns' or (x.before_data->>'deleted_at' is null and x.before_data is not null and x.after_data->>'deleted_at' is not null) end
   order by abs(extract(epoch from x.created_at-a.created_at)) limit 1
  ) s on true
 ), known as (
  select d.*, f.at first_at, coalesce(f.q0,d.qty) known_qty
  from public.devices d
  left join lateral (select a.created_at at, a.q0 from audit a where a.device_id=d.id order by a.created_at, a.id limit 1) f on true
  where (p_device is null or d.id=p_device) and not exists(select 1 from audit a where a.device_id=d.id and a.b is null)
 ), early as ( -- sales made before the audit started
  select s.*, k.known_qty, k.name dname from public.device_sales s join known k on k.id=s.device_id
  where s.deleted_at is null and (k.first_at is null or s.ts<k.first_at-interval '3 seconds')
 ), moves as (
  select l.id::text id, l.created_at at, l.actor_id, l.device_id, coalesce(l.n->>'name',l.b->>'name') name,
   coalesce(l.n->>'shop_id',l.b->>'shop_id') shop_id, l.q0 before, l.q1 after,
   case when l.b is null then 'add' when l.link is not null then l.link
    when coalesce((l.n->>'archived')::boolean,true) and not coalesce((l.b->>'archived')::boolean,false) then 'archive'
    when l.q1>l.q0 then 'restock' when l.q1<l.q0 then 'reduce' else 'edit' end kind,
   l.sale_id, l.price, false inferred,
   case when l.b is null or l.n is null then '{}'::jsonb else
    (select coalesce(jsonb_object_agg(k,jsonb_build_array(l.b->k,l.n->k)),'{}') from unnest(array['name','shop_id','buy_price','sell_price','min_price']) k where l.b->k is distinct from l.n->k) end changes
  from linked l
  union all
  select 'open:'||k.id, k.created_at, null, k.id, k.name, k.shop_id::text, 0,
   k.known_qty+(select coalesce(sum(e.qty),0)::int from early e where e.device_id=k.id), 'add', null, null, true, '{}'::jsonb from known k
  union all
  select 'sale:'||e.id, e.ts, e.user_id, e.device_id, e.dname, e.shop_id::text,
   (e.known_qty+sum(e.qty) over w)::int, (e.known_qty+sum(e.qty) over w-e.qty)::int, 'sale', e.id::text, e.sell_price, false, '{}'::jsonb
  from early e window w as (partition by e.device_id order by e.ts desc, e.id desc)
 )
 select coalesce(jsonb_agg(to_jsonb(m) order by m.at desc, m.id desc),'[]') into result
 from (select * from moves order by at desc, id desc limit case when p_device is null then 500 else 1000 end) m;
 return result;
end $$;
revoke all on function public.hcash_stock_log(uuid) from public, anon;
grant execute on function public.hcash_stock_log(uuid) to authenticated;
