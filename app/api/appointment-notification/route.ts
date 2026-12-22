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
  const parsed = z.object({ appointment_id: z.uuid() }).safeParse(await request.json());
  if (!parsed.success) return new Response(null, { status: 400 });
  const sql = db(), id = parsed.data.appointment_id;

  const jobs = await sql`with chosen as (select id from portal_appointment_notifications where appointment_id=${id} and ((status='pending' and next_attempt_at<=now()) or (status='processing' and lease_until<now())) for update skip locked) update portal_appointment_notifications d set status='processing',attempts=d.attempts+1,lease_until=now()+interval '2 minutes' from chosen where d.id=chosen.id returning d.id,d.channel,d.destination,d.attempts`;
  if (!jobs.length) return Response.json({ ok: true });
  const [order] = await sql`select o.customer_id,o.agent_id,o.customer_name,s.appointment_enabled,s.emails,s.whatsapp_numbers from portal_appointments o left join portal_notification_settings s on s.customer_id=o.customer_id where o.id=${id}`;
  const message = `A new appointment has been booked by ${order.customer_name}. Review it at https://portal.serendibai.lk/appointments`;
  const results = await Promise.allSettled(jobs.map(async job => {
    const enabled = order.appointment_enabled && (job.channel === "email" ? order.emails?.includes(job.destination) : order.whatsapp_numbers?.includes(job.destination));
    if (!enabled) { await sql`update portal_appointment_notifications set status='cancelled',lease_until=null where id=${job.id}`; return; }
    try {
      if (job.channel === "email") {
        const client = new SESv2Client({ region: "ap-south-1", credentials: { accessKeyId: process.env.SES_ACCESS_KEY_ID || "", secretAccessKey: process.env.SES_SECRET_ACCESS_KEY || "" } });
        await client.send(new SendEmailCommand({ FromEmailAddress: "SerendibAI <onboarding@notify.serendibai.lk>", Destination: { ToAddresses: [job.destination] }, Content: { Simple: { Subject: { Data: "New appointment booked" }, Body: { Text: { Data: message } } } } }));
      } else {
        const [link] = await sql`select id from portal_whatsapp_links where customer_id=${order.customer_id} and agent_id=${order.agent_id} and enabled and status='connected' order by updated_at desc limit 1`;
        if (!link) throw new Error("No connected WhatsApp number");
        const response = await fetch(`${process.env.LINKED_SERVICE_URL}/send-text`, { method: "POST", headers: { Authorization: expected, "Content-Type": "application/json" }, body: JSON.stringify({ connection: link.id, phone: job.destination.replace(/^\+/, ""), text: message }), signal: AbortSignal.timeout(25000) });
        if (!response.ok) throw new Error("WhatsApp delivery failed");
      }
      await sql`update portal_appointment_notifications set status='sent',lease_until=null where id=${job.id}`;
    } catch (error) {
      await sql`update portal_appointment_notifications set status='pending',lease_until=null,next_attempt_at=now()+interval '5 minutes' where id=${job.id}`;
      throw error;
    }
  }));
  const failed = results.filter(result => result.status === "rejected");
  if (failed.length) console.error("Appointment notification delivery failed", failed.length);
  return Response.json({ ok: !failed.length }, { status: failed.length ? 502 : 200 });
}
