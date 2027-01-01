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
        (p.created_at at time zone 'Asia/Colombo')::date as day,
        exists(select 1 from portal_case_requests q where q.runtime_agent_id=p.agent_id and p.id=q.runtime_agent_id::text||':'||q.call_id and q.direction='outbound') as outbound
      from portal_calls p join selected s on s.id=p.customer_id cross join bounds b
      left join portal_agents a on a.id=p.agent_id
      where p.created_at>=b.starts_at and p.created_at<b.ends_at
        and not exists(select 1 from portal_metric_excluded_contacts x where portal_metric_phone(x.phone)=portal_metric_phone(p.customer_phone))
    ), message_rows as (
      select m.*,(case when m.peer_jid like '%@lid' and nullif(m.display_phone,'') is null then '' else portal_metric_phone(coalesce(nullif(m.display_phone,''),nullif(m.contact_phone,''),m.peer_jid)) end) as phone,
        (m.created_at at time zone 'Asia/Colombo')::date as day
      from portal_messages m join selected s on s.id=m.customer_id cross join bounds b
      where m.created_at>=b.starts_at and m.created_at<b.ends_at and m.status in ('received','sent')
        and not exists(select 1 from portal_metric_excluded_contacts x where portal_metric_phone(x.phone)=(case when m.peer_jid like '%@lid' and nullif(m.display_phone,'') is null then '' else portal_metric_phone(coalesce(nullif(m.display_phone,''),nullif(m.contact_phone,''),m.peer_jid)) end))
    ), linked_replies as (
      select distinct i.id as inbound_id,o.id as outbound_id,i.customer_id,
        (case when i.peer_jid like '%@lid' and nullif(i.display_phone,'') is null then '' else portal_metric_phone(coalesce(nullif(i.display_phone,''),nullif(i.contact_phone,''),i.peer_jid)) end) as phone,
        i.connection_id,i.peer_jid
      from message_rows o join portal_messages i on i.customer_id=o.customer_id
        and i.connection_id is not distinct from o.connection_id and i.source=o.source
        and i.provider_message_id=o.reply_to_message_id
        and ((i.peer_jid is not null and o.peer_jid=i.peer_jid)
          or (o.phone=(case when i.peer_jid like '%@lid' and nullif(i.display_phone,'') is null then '' else portal_metric_phone(coalesce(nullif(i.display_phone,''),nullif(i.contact_phone,''),i.peer_jid)) end))
          or (o.source='linked_device' and o.peer_jid is null and nullif(o.display_phone,'') is null
            and not exists(select 1 from portal_messages other where other.id<>i.id and other.customer_id=i.customer_id
              and other.connection_id is not distinct from i.connection_id and other.source=i.source
              and other.direction='inbound' and other.provider_message_id=i.provider_message_id)))
      where o.direction='outbound' and o.status='sent' and i.direction='inbound' and i.status='received'
        and (case when i.peer_jid like '%@lid' and nullif(i.display_phone,'') is null then '' else portal_metric_phone(coalesce(nullif(i.display_phone,''),nullif(i.contact_phone,''),i.peer_jid)) end) ~ '^[1-9][0-9]{8,14}$'
        and not exists(select 1 from portal_metric_excluded_contacts x where portal_metric_phone(x.phone)=(case when i.peer_jid like '%@lid' and nullif(i.display_phone,'') is null then '' else portal_metric_phone(coalesce(nullif(i.display_phone,''),nullif(i.contact_phone,''),i.peer_jid)) end))
    ), qualified as (
      select distinct customer_id,phone from linked_replies
    ), peer_identity as (
      select customer_id,connection_id,peer_jid,min(phone) as phone from (
        select customer_id,connection_id,peer_jid,phone from linked_replies
        union all
        select customer_id,connection_id,peer_jid,phone from message_rows
        where direction='inbound' and status='received' and phone ~ '^[1-9][0-9]{8,14}$'
      ) identities where peer_jid is not null and connection_id is not null
      group by customer_id,connection_id,peer_jid having count(distinct phone)=1
    ), counted_messages as (
      select m.* from message_rows m where
        exists(select 1 from qualified q where q.customer_id=m.customer_id and q.phone=m.phone)
        or exists(select 1 from linked_replies r where r.outbound_id=m.id)
        or (m.direction='outbound' and exists(
          select 1 from peer_identity p join qualified q on q.customer_id=p.customer_id and q.phone=p.phone
          where p.customer_id=m.customer_id and p.connection_id=m.connection_id and p.peer_jid=m.peer_jid
        ))
    ), ranked_conversations as (
      select q.customer_id,m.agent_id,coalesce(a.name,'Unassigned') as agent_name,q.phone,m.day,
        row_number() over(partition by q.customer_id,q.phone order by m.created_at,m.id) as first_message
      from qualified q join counted_messages m on m.customer_id=q.customer_id and (
        (m.direction='inbound' and m.phone=q.phone)
        or exists(select 1 from linked_replies r where r.outbound_id=m.id and r.phone=q.phone)
        or (m.direction='outbound' and exists(select 1 from peer_identity p where p.customer_id=q.customer_id
          and p.phone=q.phone and p.connection_id=m.connection_id and p.peer_jid=m.peer_jid))
      ) left join portal_agents a on a.id=m.agent_id
    ), conversations as (
      select customer_id,agent_id,agent_name,phone,day from ranked_conversations where first_message=1
    ), text_usage as (
      select distinct i.id,i.created_at,coalesce(i.model,u.model) as model,coalesce(i.usage,u.usage) as usage
      from counted_messages i left join portal_text_usage u on u.id=i.connection_id::text||':'||i.provider_message_id and u.customer_id=i.customer_id
      where i.direction='inbound' and (i.usage is not null or u.usage is not null or exists(select 1 from linked_replies r where r.inbound_id=i.id))
    ), usage_totals as (
      select model,coalesce(usage->>'traffic_type','') as traffic,
        created_at >= timestamptz '2027-01-01 00:00:00+00' as new_rate,
        sum(coalesce((usage->>'total_token_count')::bigint,0)) as tokens,
        sum(coalesce((usage->>'prompt_token_count')::bigint,(usage->>'input_token_count')::bigint,0)
          +coalesce((usage->>'tool_use_prompt_token_count')::bigint,0)) filter(where usage->>'total_token_count' is not null and usage->>'prompt_token_count' is not null and (usage->>'candidates_token_count' is not null or usage->>'response_token_count' is not null)) as input_tokens,
        sum(coalesce((usage->>'cached_content_token_count')::bigint,0)) filter(where usage->>'total_token_count' is not null and usage->>'prompt_token_count' is not null and (usage->>'candidates_token_count' is not null or usage->>'response_token_count' is not null)) as cached_tokens,
        sum(coalesce((usage->>'candidates_token_count')::bigint,(usage->>'response_token_count')::bigint,0)
          +coalesce((usage->>'thoughts_token_count')::bigint,0)) filter(where usage->>'total_token_count' is not null and usage->>'prompt_token_count' is not null and (usage->>'candidates_token_count' is not null or usage->>'response_token_count' is not null)) as output_tokens,
        count(*) as records,
        count(*) filter(where usage is null or model is null or usage->>'total_token_count' is null
          or usage->>'prompt_token_count' is null or
          (usage->>'candidates_token_count' is null and usage->>'response_token_count' is null)) as missing
      from text_usage group by model,coalesce(usage->>'traffic_type',''),created_at >= timestamptz '2027-01-01 00:00:00+00'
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
      select day,count(*) filter(where not outbound)::int as calls
      from call_rows group by day
    ), conversations_daily as (
      select day,count(*)::int as conversations from conversations group by day
    ), orders_daily as (
      select day,count(*)::int as orders from order_rows group by day
    ), daily as (
      select d.day,coalesce(c.calls,0) as calls,
        coalesce(v.conversations,0) as conversations,coalesce(o.orders,0) as orders,
        case when coalesce(c.calls,0)+coalesce(v.conversations,0)>0 and coalesce(o.orders,0)<=coalesce(c.calls,0)+coalesce(v.conversations,0) then
          round(((coalesce(c.calls,0)+coalesce(v.conversations,0)-coalesce(o.orders,0))*100.0/(coalesce(c.calls,0)+coalesce(v.conversations,0)))::numeric,1)::float
        end as deflection_rate
      from calendar d left join calls_daily c using(day) left join conversations_daily v using(day) left join orders_daily o using(day)
    ), workspace_calls as (
      select customer_id,count(*) filter(where not outbound)::int as calls
      from call_rows group by customer_id
    ), workspace_conversations as (
      select customer_id,count(*)::int as conversations from conversations group by customer_id
    ), workspace_orders as (
      select customer_id,count(*)::int as orders from order_rows group by customer_id
    ), workspace_metrics as (
      select s.id,s.business_name,coalesce(c.calls,0) as calls,
        coalesce(v.conversations,0) as conversations,coalesce(o.orders,0) as orders,
        case when coalesce(c.calls,0)+coalesce(v.conversations,0)>0 and coalesce(o.orders,0)<=coalesce(c.calls,0)+coalesce(v.conversations,0) then round(((coalesce(c.calls,0)+coalesce(v.conversations,0)-coalesce(o.orders,0))*100.0/(coalesce(c.calls,0)+coalesce(v.conversations,0)))::numeric,1)::float end as deflection_rate
      from selected s left join workspace_calls c on c.customer_id=s.id
      left join workspace_conversations v on v.customer_id=s.id left join workspace_orders o on o.customer_id=s.id
    ), agent_keys as (
      select customer_id,agent_id,agent_name from call_rows
      union select customer_id,agent_id,agent_name from conversations
      union select customer_id,agent_id,agent_name from order_rows
    ), agent_calls as (
      select customer_id,agent_id,count(*) filter(where not outbound)::int as calls
      from call_rows group by customer_id,agent_id
    ), agent_conversations as (
      select customer_id,agent_id,count(*)::int as conversations from conversations group by customer_id,agent_id
    ), agent_orders as (
      select customer_id,agent_id,count(*)::int as orders from order_rows group by customer_id,agent_id
    ), agent_metrics as (
      select k.customer_id,k.agent_id,k.agent_name,coalesce(c.calls,0) as calls,
        coalesce(v.conversations,0) as conversations,coalesce(o.orders,0) as orders,
        case when coalesce(c.calls,0)+coalesce(v.conversations,0)>0 and coalesce(o.orders,0)<=coalesce(c.calls,0)+coalesce(v.conversations,0) then round(((coalesce(c.calls,0)+coalesce(v.conversations,0)-coalesce(o.orders,0))*100.0/(coalesce(c.calls,0)+coalesce(v.conversations,0)))::numeric,1)::float end as deflection_rate
      from agent_keys k left join agent_calls c on c.customer_id=k.customer_id and c.agent_id is not distinct from k.agent_id
      left join agent_conversations v on v.customer_id=k.customer_id and v.agent_id is not distinct from k.agent_id
      left join agent_orders o on o.customer_id=k.customer_id and o.agent_id is not distinct from k.agent_id
    ), totals as (
      select count(*) filter(where not outbound)::int as calls
      from call_rows
    ), counts as (
      select (select calls from totals) as calls,
        (select count(*)::int from conversations) as conversations,(select count(*)::int from order_rows) as orders
    )
    select jsonb_build_object(
      'usage',(select coalesce(jsonb_agg(jsonb_build_object('model',model,'traffic',traffic,'tokens',tokens,'input',input_tokens,'output',output_tokens,'cached',cached_tokens,'records',records,'new_rate',new_rate,'missing',missing)),'[]'::jsonb) from usage_totals),
      'message_count',(select count(*) from counted_messages),
      'phone_count',(select count(*) from qualified),
      'totals',jsonb_build_object('calls',calls,'conversations',conversations,'orders',orders,
        'deflection_rate',case when calls+conversations>0 and orders<=calls+conversations then round(((calls+conversations-orders)*100.0/(calls+conversations))::numeric,1)::float end),
      'trend',coalesce((select jsonb_agg(jsonb_build_object('day',to_char(day,'YYYY-MM-DD'),'calls',calls,'conversations',conversations,'orders',orders,'deflection_rate',deflection_rate) order by day) from daily),'[]'::jsonb),
      'workspaces',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',business_name,'calls',calls,'conversations',conversations,'orders',orders,'deflection_rate',deflection_rate) order by business_name) from workspace_metrics),'[]'::jsonb),
      'agents',coalesce((select jsonb_agg(jsonb_build_object('id',agent_id,'name',agent_name,'calls',calls,'conversations',conversations,'orders',orders,'deflection_rate',deflection_rate) order by agent_name) from agent_metrics),'[]'::jsonb)
    ) as report from counts
  `;
  if (!row?.report) throw new Error("Analytics query returned no report.");
  const { usage, message_count, phone_count, ...report } = row.report as {
    usage: { model: string | null; traffic: string; tokens: number; input: number; output: number; cached: number; records: number; new_rate: boolean; missing: number }[];
    message_count: number; phone_count: number;
    totals: Record<string, number | null>; [key: string]: unknown;
  };
  let cost = 0;
  let tokens = 0;
  let covered = 0;
  let expected = 0;
  for (const bucket of usage) {
    tokens += Number(bucket.tokens);
    expected += Number(bucket.records);
    if (bucket.model !== "gemini-3.8-flash" || !["", "ON_DEMAND", "STANDARD"].includes(bucket.traffic.toUpperCase()) && !bucket.traffic.toUpperCase().includes("FREE")) continue;
    covered += Number(bucket.records) - Number(bucket.missing);
    if (!bucket.traffic.toUpperCase().includes("FREE")) {
      const rate = bucket.new_rate ? 1.5 : 0.75;
      const cached = Number(bucket.cached);
      cost += ((Number(bucket.input) - cached) * rate + cached * rate / 10 + Number(bucket.output) * rate * 5) * 334.08 / 1_000_000;
    }
  }
  return { ...report, totals: { ...report.totals, conversations: Number(phone_count), messages: Number(message_count), tokens,
    usage_covered: covered, usage_expected: expected,
    cost_per_message_lkr: covered && Number(message_count) ? cost / Number(message_count) : null,
    cost_per_conversation_lkr: covered && Number(phone_count) ? cost / Number(phone_count) : null } };
}
