import { timingSafeEqual } from "node:crypto";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { z } from "zod";
import { db } from "@/lib/db";
import { rejectDevelopmentEnvironment } from "@/lib/environment";

export const runtime = "nodejs";
export async function POST(request: Request) {
  const blocked = await rejectDevelopmentEnvironment();
  if (blocked) return blocked;
  const secret = process.env.LINKED_BRIDGE_SECRET || "";
  const provided = request.headers.get("authorization") || "";
  const expected = `Bearer ${secret}`;
  if (!secret || provided.length !== expected.length || !timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) return new Response(null, { status: 401 });
  const parsed = z.object({ order_id: z.uuid() }).safeParse(await request.json());
  if (!parsed.success) return new Response(null, { status: 400 });
  const sql = db(), id = parsed.data.order_id;
  await sql`with event as (insert into portal_order_cancellation_events(order_id) select id from portal_orders where id=${id} and status=${"cancelled"} on conflict do nothing returning order_id), recipients as (select event.order_id,'email' as channel,unnest(s.emails) as destination from event join portal_orders o on o.id=event.order_id join portal_notification_settings s on s.customer_id=o.customer_id where s.order_enabled union all select event.order_id,'whatsapp',r.destination from event join portal_orders o on o.id=event.order_id join portal_notification_settings s on s.customer_id=o.customer_id cross join lateral unnest(s.whatsapp_numbers) r(destination) where s.order_enabled and regexp_replace(r.destination,'[^0-9]','','g')<>regexp_replace(o.customer_phone,'[^0-9]','','g')) insert into portal_order_cancellation_deliveries(order_id,channel,destination) select order_id,channel,destination from recipients on conflict do nothing`;
  const jobs = await sql`with chosen as (select id from portal_order_cancellation_deliveries where order_id=${id} and ((status='pending' and next_attempt_at<=now()) or (status='processing' and lease_until<now())) for update skip locked) update portal_order_cancellation_deliveries d set status='processing',attempts=d.attempts+1,lease_until=now()+interval '2 minutes' from chosen where d.id=chosen.id returning d.id,d.channel,d.destination`;
  if (!jobs.length) return Response.json({ ok: true });
  const [order] = await sql`select o.customer_id,o.agent_id,o.customer_name,o.customer_phone,o.items,o.delivery_address,o.payment_method,o.status,s.order_enabled,s.emails,s.whatsapp_numbers from portal_orders o left join portal_notification_settings s on s.customer_id=o.customer_id where o.id=${id} and o.status=${"cancelled"}`;
  if (!order) return new Response(null, { status: 404 });
  const items = Array.isArray(order.items) ? order.items : [];
  const itemLines = items.map((item: { name?: string; quantity?: number; details?: string }) => `- ${item.quantity || 1} x ${item.name || "Item"}${item.details ? ` (${item.details})` : ""}`).join("\n");
  const message = `Order cancelled\nCustomer: ${order.customer_name}\nPhone: ${order.customer_phone}\nItems:\n${itemLines}\nDelivery or pickup: ${order.delivery_address || "Not provided"}\nPayment: ${order.payment_method || "Not provided"}\nOrder ID: ${id}\nReview: https://portal.serendibai.lk/orders`;
  const results = await Promise.allSettled(jobs.map(async job => {
    const enabled = order.order_enabled && (job.channel === "email" ? order.emails?.includes(job.destination) : order.whatsapp_numbers?.includes(job.destination));
    if (!enabled) { await sql`update portal_order_cancellation_deliveries set status='cancelled',lease_until=null where id=${job.id}`; return; }
    try {
      if (job.channel === "email") {
        const client = new SESv2Client({ region: "ap-south-1", credentials: { accessKeyId: process.env.SES_ACCESS_KEY_ID || "", secretAccessKey: process.env.SES_SECRET_ACCESS_KEY || "" } });
        await client.send(new SendEmailCommand({ FromEmailAddress: "SerendibAI <onboarding@notify.serendibai.lk>", Destination: { ToAddresses: [job.destination] }, Content: { Simple: { Subject: { Data: `Order cancelled: ${order.customer_name}` }, Body: { Text: { Data: message } } } } }));
      } else {
        const [link] = await sql`select id from portal_whatsapp_links where customer_id=${order.customer_id} and agent_id=${order.agent_id} and enabled and status='connected' order by updated_at desc limit 1`;
        if (!link) throw new Error("No connected WhatsApp number");
        const response = await fetch(`${process.env.LINKED_SERVICE_URL}/send-text`, { method: "POST", headers: { Authorization: expected, "Content-Type": "application/json" }, body: JSON.stringify({ connection: link.id, phone: job.destination.replace(/^\+/, ""), text: message }), signal: AbortSignal.timeout(25000) });
        if (!response.ok) throw new Error("WhatsApp delivery failed");
      }
      await sql`update portal_order_cancellation_deliveries set status='sent',lease_until=null where id=${job.id}`;
    } catch (error) {
      await sql`update portal_order_cancellation_deliveries set status='pending',lease_until=null,next_attempt_at=now()+interval '5 minutes' where id=${job.id}`;
      throw error;
    }
  }));
  const failed = results.filter(result => result.status === "rejected");
  if (failed.length) console.error("Order cancellation notification delivery failed", failed.length);
  return Response.json({ ok: !failed.length }, { status: failed.length ? 502 : 200 });
}
