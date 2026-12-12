import { db } from "./db";

export async function getAdminAnalytics(days: number, workspace?: string) {
  const sql = db();
  const [row] = await sql`
    with bounds as (
      select ((now() at time zone 'Asia/Colombo')::date - (${days} - 1))::timestamp at time zone 'Asia/Colombo' as starts_at,
             ((now() at time zone 'Asia/Colombo')::date + 1)::timestamp at time zone 'Asia/Colombo' as ends_at,
             (now() at time zone 'Asia/Colombo')::date as ends_on
    ), selected as (
      select c.id, c.business_name from customers c
      where (${workspace || null}::uuid is null or c.id=${workspace || null}::uuid)
        and not exists(select 1 from portal_users u where u.customer_id=c.id and u.is_admin)
    ), call_rows as (
      select p.customer_id, p.agent_id, coalesce(a.name,'Unassigned') as agent_name,
        (p.created_at at time zone 'Asia/Colombo')::date as day, p.status,
        exists(select 1 from portal_case_requests q where q.runtime_agent_id=p.agent_id and p.id=q.runtime_agent_id::text||':'||q.call_id and q.direction='outbound') as outbound
      from portal_calls p join selected s on s.id=p.customer_id cross join bounds b
      left join portal_agents a on a.id=p.agent_id
      where p.created_at>=b.starts_at and p.created_at<b.ends_at
        and not exists(select 1 from portal_metric_excluded_contacts x where portal_metric_phone(x.phone)=portal_metric_phone(p.customer_phone))
    ), ranked_conversations as (
      select m.customer_id,m.agent_id,coalesce(a.name,'Unassigned') as agent_name,
        portal_metric_phone(coalesce(nullif(m.display_phone,''),nullif(m.contact_phone,''),m.peer_jid)) as phone,
        (m.created_at at time zone 'Asia/Colombo')::date as day,
        row_number() over(partition by m.customer_id,portal_metric_phone(coalesce(nullif(m.display_phone,''),nullif(m.contact_phone,''),m.peer_jid)) order by m.created_at) as first_message
      from portal_messages m join selected s on s.id=m.customer_id cross join bounds b
      left join portal_agents a on a.id=m.agent_id
      where m.direction='inbound' and m.created_at>=b.starts_at and m.created_at<b.ends_at
        and portal_metric_phone(coalesce(nullif(m.display_phone,''),nullif(m.contact_phone,''),m.peer_jid)) ~ '^[1-9][0-9]{8,14}$'
        and not exists(select 1 from portal_metric_excluded_contacts x where portal_metric_phone(x.phone)=portal_metric_phone(coalesce(nullif(m.display_phone,''),nullif(m.contact_phone,''),m.peer_jid)))
    ), conversations as (
      select customer_id,agent_id,agent_name,phone,day from ranked_conversations where first_message=1
    ), order_rows as (
      select o.customer_id,o.agent_id,coalesce(a.name,'Unassigned') as agent_name,
        (o.created_at at time zone 'Asia/Colombo')::date as day
      from portal_orders o join selected s on s.id=o.customer_id cross join bounds b
      left join portal_agents a on a.id=o.agent_id
      where o.created_at>=b.starts_at and o.created_at<b.ends_at and o.status<>'cancelled' and not o.is_test
        and not exists(select 1 from portal_metric_excluded_contacts x where portal_metric_phone(x.phone)=portal_metric_phone(o.customer_phone))
    ), calendar as (
      select generate_series(b.ends_on - (${days} - 1),b.ends_on,interval '1 day')::date as day from bounds b
    ), calls_daily as (
      select day,count(*) filter(where not outbound)::int as calls,count(*) filter(where not outbound and status in ('failed','error','no_answer','busy','declined','timeout'))::int as missed
      from call_rows group by day
    ), conversations_daily as (
      select day,count(*)::int as conversations from conversations group by day
    ), orders_daily as (
      select day,count(*)::int as orders from order_rows group by day
    ), daily as (
      select d.day,coalesce(c.calls,0) as calls,coalesce(c.missed,0) as missed_calls,
        coalesce(v.conversations,0) as conversations,coalesce(o.orders,0) as orders,
        case when coalesce(c.calls,0)+coalesce(v.conversations,0)>0 then
          greatest(0,round(((coalesce(c.calls,0)+coalesce(v.conversations,0)-coalesce(o.orders,0))*100.0/(coalesce(c.calls,0)+coalesce(v.conversations,0)))::numeric,1))::float
        end as deflection_rate
      from calendar d left join calls_daily c using(day) left join conversations_daily v using(day) left join orders_daily o using(day)
    ), workspace_calls as (
      select customer_id,count(*) filter(where not outbound)::int as calls,count(*) filter(where not outbound and status in ('failed','error','no_answer','busy','declined','timeout'))::int as missed
      from call_rows group by customer_id
    ), workspace_conversations as (
      select customer_id,count(*)::int as conversations from conversations group by customer_id
    ), workspace_orders as (
      select customer_id,count(*)::int as orders from order_rows group by customer_id
    ), workspace_metrics as (
      select s.id,s.business_name,coalesce(c.calls,0) as calls,coalesce(c.missed,0) as missed_calls,
        coalesce(v.conversations,0) as conversations,coalesce(o.orders,0) as orders,
        case when coalesce(c.calls,0)+coalesce(v.conversations,0)>0 then greatest(0,round(((coalesce(c.calls,0)+coalesce(v.conversations,0)-coalesce(o.orders,0))*100.0/(coalesce(c.calls,0)+coalesce(v.conversations,0)))::numeric,1))::float end as deflection_rate
      from selected s left join workspace_calls c on c.customer_id=s.id
      left join workspace_conversations v on v.customer_id=s.id left join workspace_orders o on o.customer_id=s.id
    ), agent_keys as (
      select customer_id,agent_id,agent_name from call_rows
      union select customer_id,agent_id,agent_name from conversations
      union select customer_id,agent_id,agent_name from order_rows
    ), agent_calls as (
      select customer_id,agent_id,count(*) filter(where not outbound)::int as calls,count(*) filter(where not outbound and status in ('failed','error','no_answer','busy','declined','timeout'))::int as missed
      from call_rows group by customer_id,agent_id
    ), agent_conversations as (
      select customer_id,agent_id,count(*)::int as conversations from conversations group by customer_id,agent_id
    ), agent_orders as (
      select customer_id,agent_id,count(*)::int as orders from order_rows group by customer_id,agent_id
    ), agent_metrics as (
      select k.customer_id,k.agent_id,k.agent_name,coalesce(c.calls,0) as calls,coalesce(c.missed,0) as missed_calls,
        coalesce(v.conversations,0) as conversations,coalesce(o.orders,0) as orders,
        case when coalesce(c.calls,0)+coalesce(v.conversations,0)>0 then greatest(0,round(((coalesce(c.calls,0)+coalesce(v.conversations,0)-coalesce(o.orders,0))*100.0/(coalesce(c.calls,0)+coalesce(v.conversations,0)))::numeric,1))::float end as deflection_rate
      from agent_keys k left join agent_calls c on c.customer_id=k.customer_id and c.agent_id is not distinct from k.agent_id
      left join agent_conversations v on v.customer_id=k.customer_id and v.agent_id is not distinct from k.agent_id
      left join agent_orders o on o.customer_id=k.customer_id and o.agent_id is not distinct from k.agent_id
    ), totals as (
      select count(*) filter(where not outbound)::int as calls,count(*) filter(where not outbound and status in ('failed','error','no_answer','busy','declined','timeout'))::int as missed_calls,
        (count(*) filter(where not outbound and status in ('failed','error','no_answer','busy','declined','timeout'))>0) as missed_calls_tracked
      from call_rows
    ), counts as (
      select (select calls from totals) as calls,(select missed_calls from totals) as missed_calls,
        (select missed_calls_tracked from totals) as missed_calls_tracked,
        (select count(*)::int from conversations) as conversations,(select count(*)::int from order_rows) as orders
    )
    select jsonb_build_object(
      'totals',jsonb_build_object('calls',calls,'missed_calls',missed_calls,'missed_calls_tracked',missed_calls_tracked,'conversations',conversations,'orders',orders,
        'deflection_rate',case when calls+conversations>0 then greatest(0,round(((calls+conversations-orders)*100.0/(calls+conversations))::numeric,1))::float end),
      'trend',coalesce((select jsonb_agg(jsonb_build_object('day',to_char(day,'YYYY-MM-DD'),'calls',calls,'missed_calls',missed_calls,'conversations',conversations,'orders',orders,'deflection_rate',deflection_rate) order by day) from daily),'[]'::jsonb),
      'workspaces',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',business_name,'calls',calls,'missed_calls',missed_calls,'conversations',conversations,'orders',orders,'deflection_rate',deflection_rate) order by business_name) from workspace_metrics),'[]'::jsonb),
      'agents',coalesce((select jsonb_agg(jsonb_build_object('id',agent_id,'name',agent_name,'calls',calls,'missed_calls',missed_calls,'conversations',conversations,'orders',orders,'deflection_rate',deflection_rate) order by agent_name) from agent_metrics),'[]'::jsonb)
    ) as report from counts
  `;
  if (!row?.report) throw new Error("Analytics query returned no report.");
  return row.report;
}
