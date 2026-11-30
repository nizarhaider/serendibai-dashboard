import { timingSafeEqual } from "node:crypto";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { z } from "zod";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export async function POST(request: Request) {
  const secret = process.env.LINKED_BRIDGE_SECRET || "";
  const provided = request.headers.get("authorization") || "";
  const expected = `Bearer ${secret}`;
  if (!secret || provided.length !== expected.length || !timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) return new Response(null, { status: 401 });
  const parsed = z.object({ order_id: z.uuid() }).safeParse(await request.json());
  if (!parsed.success) return new Response(null, { status: 400 });
  const sql = db();
  const [row] = await sql`select o.customer_id,o.agent_id,o.customer_name,s.order_enabled,s.email_enabled,s.email,s.whatsapp_enabled,s.whatsapp_phone from portal_orders o join portal_notification_settings s on s.customer_id=o.customer_id where o.id=${parsed.data.order_id}`;
  if (!row?.order_enabled) return Response.json({ ok: true });
  const message = `A new order has been placed by ${row.customer_name}. Review it at https://portal.serendibai.lk/orders`;
  const tasks: Promise<unknown>[] = [];
  if (row.email_enabled && row.email) {
    const client = new SESv2Client({ region: "ap-south-1", credentials: { accessKeyId: process.env.SES_ACCESS_KEY_ID || "", secretAccessKey: process.env.SES_SECRET_ACCESS_KEY || "" } });
    tasks.push(client.send(new SendEmailCommand({ FromEmailAddress: "SerendibAI <onboarding@notify.serendibai.lk>", Destination: { ToAddresses: [row.email] }, Content: { Simple: { Subject: { Data: "New order received" }, Body: { Text: { Data: message } } } } })));
  }
  if (row.whatsapp_enabled && row.whatsapp_phone) tasks.push((async () => {
    const [link] = await sql`select id from portal_whatsapp_links where customer_id=${row.customer_id} and agent_id=${row.agent_id} and enabled and status='connected' order by updated_at desc limit 1`;
    if (!link) throw new Error("No connected WhatsApp number");
    const response = await fetch(`${process.env.LINKED_SERVICE_URL}/send-text`, { method: "POST", headers: { Authorization: expected, "Content-Type": "application/json" }, body: JSON.stringify({ connection: link.id, phone: row.whatsapp_phone.replace(/^\+/, ""), text: message }), signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error("WhatsApp delivery failed");
  })());
  const results = await Promise.allSettled(tasks);
  const failed = results.filter(result => result.status === "rejected");
  if (failed.length) {
    console.error("Order notification delivery failed", failed.length);
    return Response.json({ error: "Notification failed" }, { status: 502 });
  }
  return Response.json({ ok: true });
}
