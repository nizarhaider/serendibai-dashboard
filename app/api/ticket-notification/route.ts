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
  const parsed = z.object({ ticket_id: z.uuid() }).safeParse(await request.json());
  if (!parsed.success) return new Response(null, { status: 400 });
  const sql = db(), id = parsed.data.ticket_id;
  await sql`update portal_ticket_notification_deliveries d set status='cancelled',lease_until=null from portal_tickets t where d.ticket_id=t.id and d.ticket_id=${id} and d.channel='whatsapp' and d.status in ('pending','processing') and regexp_replace(d.destination,'[^0-9]','','g')=regexp_replace(t.customer_phone,'[^0-9]','','g')`;
  const jobs = await sql`with chosen as (select d.id from portal_ticket_notification_deliveries d join portal_tickets t on t.id=d.ticket_id join portal_notification_settings s on s.customer_id=t.customer_id and s.ticket_enabled where d.ticket_id=${id} and ((d.status='pending' and d.next_attempt_at<=now()) or (d.status='processing' and d.lease_until<now())) for update skip locked) update portal_ticket_notification_deliveries d set status='processing',attempts=d.attempts+1,lease_until=now()+interval '2 minutes' from chosen where d.id=chosen.id returning d.id,d.channel,d.destination`;
  const [ticket] = await sql`select t.customer_id,t.agent_id,t.customer_name,t.customer_phone,t.subject,t.description,s.emails,s.whatsapp_numbers,s.ticket_enabled from portal_tickets t left join portal_notification_settings s on s.customer_id=t.customer_id where t.id=${id}`;
  if (!ticket || !ticket.ticket_enabled) return Response.json({ ok: false, notified: 0 }, { status: 503 });
  if (!jobs.length) {
    const [previous] = await sql`select count(*)::int as sent from portal_ticket_notification_deliveries where ticket_id=${id} and status='sent'`;
    return Response.json({ ok: previous?.sent > 0, notified: previous?.sent || 0 }, { status: previous?.sent ? 200 : 503 });
  }
  const message = `Customer question needs review\nCustomer: ${ticket.customer_name}\nPhone: ${ticket.customer_phone}\nQuestion: ${ticket.subject}\nContext: ${ticket.description}\nReview: https://portal.serendibai.lk/tickets`;
  const outcomes = await Promise.allSettled(jobs.map(async job => {
    try {
      if (job.channel === "email") {
        const client = new SESv2Client({ region: "ap-south-1", credentials: { accessKeyId: process.env.SES_ACCESS_KEY_ID || "", secretAccessKey: process.env.SES_SECRET_ACCESS_KEY || "" } });
        await client.send(new SendEmailCommand({ FromEmailAddress: "SerendibAI <onboarding@notify.serendibai.lk>", Destination: { ToAddresses: [job.destination] }, Content: { Simple: { Subject: { Data: `Customer question: ${ticket.subject}` }, Body: { Text: { Data: message } } } } }));
      } else {
        const [link] = await sql`select id from portal_whatsapp_links where customer_id=${ticket.customer_id} and agent_id=${ticket.agent_id} and enabled and status='connected' order by updated_at desc limit 1`;
        if (!link) throw new Error("No connected WhatsApp number");
        const result = await fetch(`${process.env.LINKED_SERVICE_URL}/send-text`, { method: "POST", headers: { Authorization: expected, "Content-Type": "application/json" }, body: JSON.stringify({ connection: link.id, phone: job.destination.replace(/^\+/, ""), text: message }), signal: AbortSignal.timeout(25000) });
        if (!result.ok) throw new Error("WhatsApp delivery failed");
      }
      await sql`update portal_ticket_notification_deliveries set status='sent',lease_until=null where id=${job.id}`;
    } catch (error) {
      await sql`update portal_ticket_notification_deliveries set status='pending',lease_until=null,next_attempt_at=now()+interval '5 minutes' where id=${job.id}`;
      throw error;
    }
  }));
  const notified = outcomes.filter(outcome => outcome.status === "fulfilled").length;
  return Response.json({ ok: notified > 0, notified }, { status: notified ? 200 : 502 });
}
