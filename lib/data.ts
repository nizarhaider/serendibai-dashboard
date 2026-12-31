import { db } from "./db";
import type { PortalData } from "./types";

export async function getData(
  customer: string,
  email: string,
  days = 30,
  agent?: string,
  section = "dashboard",
  workspace?: string,
  development = false,
  admin = false,
): Promise<PortalData> {
  const sql = db();
  const [account] = development && admin
    ? await sql`select c.business_name,c.website_url,${email} as display_name,true as is_admin,c.portal_read_only as read_only,c.portal_tools as allowed_tools from customers c where c.id=${workspace || customer}`
    : await sql`select c.business_name,c.website_url,u.display_name,(u.is_admin and u.customer_id=c.id) as is_admin,c.portal_read_only as read_only,c.portal_tools as allowed_tools from customers c join portal_users u on u.email=${email} and (u.customer_id=c.id or u.is_admin) where c.id=${customer}`;
  if (!account) throw new Error("Workspace not found.");
  if (development && admin) account.read_only = true;
  if (workspace && account.is_admin) {
    const [target] = await sql`select id,portal_tools from customers c where id=${workspace} and not exists(select 1 from portal_users u where u.customer_id=c.id and u.is_admin)`;
    if (!target) throw new Error("Workspace not found.");
    customer = target.id;
    account.allowed_tools = target.portal_tools;
  }
  const editable = account.is_admin || !account.read_only;
  const dashboard = section === "dashboard";
  const allowed = (name: string, tool: string) => editable && section === name && account.allowed_tools.includes(tool);
  const [agents, documents, products, calls, messages, appointments, orders, tickets, totals, attention] =
    await Promise.all([
      sql`select id,name,company_name,company_url,case when ${account.is_admin && section === "agents"} then greeting else '' end as greeting,case when ${account.is_admin && section === "agents"} then persona else '' end as persona,case when ${account.is_admin && section === "agents"} then system_prompt else '' end as system_prompt,case when ${account.is_admin && section === "agents"} then text_reply_instructions else '' end as text_reply_instructions,voice,languages,tools,max_calls,case when ${account.is_admin && section === "agents"} then phone_number_id else '' end as phone_number_id,status,version,deployed_version,heartbeat_at,exists(select 1 from portal_whatsapp_links l where l.agent_id=portal_agents.id and l.enabled and l.voice_enabled and l.status='connected') as active_voice_connection,case when ${account.is_admin && section === "agents"} then telemetry else '{}'::jsonb end as telemetry,(${account.is_admin && section === "agents"} and (credentials is not null or phone_number_id=${process.env.PHONE_NUMBER_ID || ""})) as has_credentials,created_at from portal_agents where customer_id=${customer} and ${!account.is_admin || section !== "agents" || !!workspace} and (${dashboard} or status<>'archived') order by (status='archived'),created_at desc`,
      editable && section === "knowledge" ? sql`select id,name,bytes,type,created_at,length(content) as characters from portal_documents where customer_id=${customer} order by created_at desc` : [],
      editable && section === "catalogue" ? sql`select id,name,sku,description,category,unit,price,currency,stock,status,website_id,website_in_stock,(image is not null or website_image_url<>'') as image_available from portal_products where customer_id=${customer} order by updated_at desc limit 2000` : [],
      dashboard || section === "inbound_calls" ? sql`select c.id,c.agent_id,a.name as agent_name,c.customer_phone,c.status,c.transcript,c.duration_seconds,c.tokens,c.created_at,c.source from portal_calls c left join portal_agents a on a.id=c.agent_id where c.customer_id=${customer} and (${agent || null}::uuid is null or c.agent_id=${agent || null}::uuid) and c.created_at>=((now() at time zone 'Asia/Colombo')::date-(${days}-1))::timestamp at time zone 'Asia/Colombo' and (${dashboard} or not exists(select 1 from portal_case_requests q where q.runtime_agent_id=c.agent_id and c.id=q.runtime_agent_id::text||':'||q.call_id and q.direction='outbound')) order by c.created_at desc limit 100` : [],
      section === "messages" && development ? sql`select m.id,m.customer_id,(m.image_data is not null) as has_image,m.agent_id,a.name as agent_name,coalesce(nullif(m.contact_phone,''),nullif(m.display_phone,''),m.peer_jid) as contact_phone,m.display_phone,coalesce(t.category,'New inquiry') as category,coalesce(t.status,'Open') as thread_status,coalesce(s.manual,false) as manual,m.direction,m.body,m.status,m.model,m.usage,m.created_at from portal_messages m left join portal_agents a on a.id=m.agent_id left join portal_message_threads t on t.customer_id=m.customer_id and t.contact_phone=m.contact_phone left join portal_test_chat_state s on s.connection_id=m.connection_id and s.contact_phone=m.contact_phone where m.customer_id=${customer} order by m.created_at desc limit 2000` : section === "messages" ? sql`select m.id,m.customer_id,(m.image_data is not null) as has_image,m.agent_id,a.name as agent_name,coalesce(nullif(m.contact_phone,''),nullif(m.display_phone,''),m.peer_jid) as contact_phone,m.display_phone,coalesce(t.category,'New inquiry') as category,coalesce(t.status,'Open') as thread_status,coalesce(t.manual,false) as manual,m.direction,m.body,m.status,m.model,m.usage,m.created_at from portal_messages m left join portal_agents a on a.id=m.agent_id left join portal_message_threads t on t.customer_id=m.customer_id and t.contact_phone=m.contact_phone where m.customer_id=${customer} order by m.created_at desc limit 2000` : [],
      allowed("appointments", "book_appointment") ? sql`select p.id,p.agent_id,a.name as agent_name,p.call_id,p.customer_phone,p.customer_name,p.service,p.appointment_at,p.duration_minutes,p.notes,p.status,p.created_at from portal_appointments p left join portal_agents a on a.id=p.agent_id where p.customer_id=${customer} order by p.appointment_at limit 2000` : [],
      allowed("orders", "create_order") ? sql`select o.id,o.agent_id,a.name as agent_name,o.call_id,o.customer_phone,o.customer_name,o.items,o.delivery_address,o.payment_method,o.notes,o.status,o.is_test,o.created_at from portal_orders o left join portal_agents a on a.id=o.agent_id where o.customer_id=${customer} order by o.created_at desc limit 2000` : [],
      allowed("tickets", "create_ticket") ? sql`select t.id,t.agent_id,a.name as agent_name,t.call_id,t.customer_phone,t.customer_name,t.subject,t.description,t.priority,t.status,t.created_at from portal_tickets t left join portal_agents a on a.id=t.agent_id where t.customer_id=${customer} order by t.created_at desc limit 2000` : [],
      dashboard ? sql`select
        count(c.id)::int as calls,
        count(*) filter(where c.status in ('completed','ended','active'))::int as answered,
        count(*) filter(where c.status in ('failed','error','no_answer','busy','declined','timeout'))::int as failed,
        round(sum(c.duration_seconds)/60,1)::float as minutes,
        round(sum(c.duration_seconds) filter(where q.id is null)/60,1)::float as inbound_minutes,
        round(sum(c.duration_seconds) filter(where q.id is not null)/60,1)::float as outbound_minutes,
        (select count(distinct portal_metric_phone(coalesce(nullif(m.display_phone,''),nullif(m.contact_phone,''),m.peer_jid)))::int from portal_messages m where m.customer_id=${customer} and m.direction='inbound' and m.created_at>=((now() at time zone 'Asia/Colombo')::date-(${days}-1))::timestamp at time zone 'Asia/Colombo' and (${agent || null}::uuid is null or m.agent_id=${agent || null}::uuid) and (${development} or not exists(select 1 from portal_metric_excluded_contacts x where portal_metric_phone(x.phone)=portal_metric_phone(coalesce(nullif(m.display_phone,''),nullif(m.contact_phone,''),m.peer_jid))))) as conversations,
        (select count(*)::int from portal_orders o where o.customer_id=${customer} and o.status<>'cancelled' and not o.is_test and o.created_at>=((now() at time zone 'Asia/Colombo')::date-(${days}-1))::timestamp at time zone 'Asia/Colombo' and (${agent || null}::uuid is null or o.agent_id=${agent || null}::uuid) and ${account.allowed_tools.includes("create_order")} and not exists(select 1 from portal_metric_excluded_contacts x where portal_metric_phone(x.phone)=portal_metric_phone(o.customer_phone))) as confirmed_orders
        from portal_calls c left join portal_case_requests q on q.runtime_agent_id=c.agent_id and c.id=q.runtime_agent_id::text||':'||q.call_id and q.direction='outbound' where c.customer_id=${customer} and (${agent || null}::uuid is null or c.agent_id=${agent || null}::uuid) and c.created_at>=((now() at time zone 'Asia/Colombo')::date-(${days}-1))::timestamp at time zone 'Asia/Colombo' and (${development} or not exists(select 1 from portal_metric_excluded_contacts x where portal_metric_phone(x.phone)=portal_metric_phone(c.customer_phone)))` : [],
      editable && dashboard ? sql`select
        (select count(*)::int from portal_tickets where customer_id=${customer} and status in ('open','in_progress') and ${account.allowed_tools.includes("create_ticket")}) as tickets,
        (select count(*)::int from portal_orders where customer_id=${customer} and status in ('placed','processing') and ${account.allowed_tools.includes("create_order")}) as orders,
        (select count(*)::int from portal_appointments where customer_id=${customer} and status='booked' and appointment_at>=now() and ${account.allowed_tools.includes("book_appointment")}) as appointments` : [],
    ]);
  const metricTotals = totals[0] || { calls: 0, answered: 0, failed: 0, minutes: null, inbound_minutes: null, outbound_minutes: null, conversations: 0, confirmed_orders: 0 };
  const interactions = metricTotals.calls + metricTotals.conversations;
  return JSON.parse(
    JSON.stringify({
      generatedAt: Date.now(),
      ...account,
      email,
      cache_scope: `${development ? "development" : "production"}:${email}:${customer}`,
      agents,
      documents,
      products,
      calls,
      messages,
      appointments,
      orders,
      tickets,
  totals: { ...metricTotals, deflection_rate: interactions ? Math.max(0, (interactions - metricTotals.confirmed_orders) * 100 / interactions) : 0 },
      attention: attention[0] || { tickets: 0, orders: 0, appointments: 0 },
    }),
  );
}
