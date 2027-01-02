import { cookies } from "next/headers";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { db, audit, withDatabaseScope } from "@/lib/db";
import {
  ApiError,
  checkOrigin,
  requireUser,
  login,
  digest,
  encrypt,
  decrypt,
  rateLimit,
  hashPassword,
} from "@/lib/auth";
import { getData } from "@/lib/data";
import { getAdminAnalytics } from "@/lib/analytics";
import { infrastructureEntries, infrastructurePeriod } from "@/lib/infrastructure-costs";
import { canAccessSection, resourceTools, standardTools, toolNames } from "@/lib/permissions";
import { getCustomers } from "@/lib/customers";
import { sendInvitation } from "@/lib/invitations";
import { defaultGreeting, defaultPersona, defaultPrompt, defaultTextReply } from "@/lib/agent-defaults";
import { parsePhoneNumberFromString } from "libphonenumber-js/max";

export const runtime = "nodejs";
export const maxDuration = 60;
const uuid = z.string().uuid();
const product = z.object({
  id: uuid.optional(),
  name: z.string().trim().min(1).max(200),
  sku: z.string().max(100).default(""),
  description: z.string().max(5000).default(""),
  category: z.string().max(100).default("Product"),
  unit: z.string().trim().min(1).max(50).default("unit"),
  price: z.coerce.number().min(0).nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default("LKR"),
  stock: z.coerce.number().int().min(0).nullable(),
  status: z.enum(["active", "draft", "archived"]).default("active"),
});
const agentSchema = z.object({
  name: z.string().trim().min(1).max(100),
  company_name: z.string().trim().min(1).max(160),
  company_url: z.union([z.literal(""), z.url()]).default(""),
  greeting: z.string().trim().min(1).max(1500),
  persona: z.string().trim().min(1).max(30000).default(defaultPersona),
  system_prompt: z.string().trim().min(1).max(30000),
  text_reply_instructions: z.string().trim().max(30000).default(""),
  voice: z.enum(["Aoede", "Charon"]).default("Aoede"),
  languages: z
    .array(z.enum(["English", "Sinhala", "Tamil"]))
    .min(1)
    .default(["English", "Sinhala", "Tamil"]),
  tools: z
    .array(
      z.enum([
        "book_appointment",
        "create_order",
        "create_ticket",
        "search_knowledge",
        "search_products",
        "send_whatsapp_message",
        "send_product_image",
      ]),
    )
    .default([...standardTools, ...toolNames]),
  max_calls: z.coerce.number().int().min(1).max(20).default(3),
  phone_number_id: z.string().regex(/^\d*$/).max(30).default(""),
  credentials: z.record(z.string(), z.string().max(4000)).optional(),
});
async function handler(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
  scoped = false,
  authedUser?: Awaited<ReturnType<typeof requireUser>>,
): Promise<Response> {
  try {
    const path = (await context.params).path || [],
      route = path[0],
      id = path[1],
      method = request.method;
    if (!scoped && route !== "login" && route !== "environment") {
      const environment = (await cookies()).get("portal_environment")?.value;
      if (environment === "development") {
        const user = authedUser || await requireUser();
        if (!user.is_admin && !user.support_admin) throw new ApiError("Development access is restricted to administrators.", 403);
        db("development");
        return withDatabaseScope("development", () => handler(request, context, true, user));
      }
      if (environment && environment !== "production") throw new ApiError("Invalid portal environment.", 400);
    }
    if (method !== "GET") checkOrigin(request);
    if (route === "login" && method === "POST") {
      const body = z
        .object({
          email: z.email().max(250),
          password: z.string().min(1).max(200),
        })
        .parse(await request.json());
      await login(
        body.email,
        body.password,
        request.headers.get(process.env.VERCEL ? "x-vercel-forwarded-for" : "x-nf-client-connection-ip") || "local",
      );
      (await cookies()).delete("portal_environment");
      return Response.json({ ok: true });
    }
    let user = authedUser || await requireUser();
    let customer = user.customer_id;
    const sql = db();
    const fullAdmin = user.is_admin && !user.support_admin;
    if (route === "infrastructure-costs") {
      if (!fullAdmin) throw new ApiError("Administrator access required.", 403);
      const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
      if (method === "GET") {
        const month = monthSchema.parse(new URL(request.url).searchParams.get("month"));
        return Response.json(await infrastructureEntries(month), { headers: { "Cache-Control": "private, no-store" } });
      }
      if (method === "PUT") {
        await rateLimit(`write:${user.id}`, 120, 60);
        const entry = z.object({
          month: monthSchema,
          category: z.enum(["aws", "neon", "vercel", "whatsapp", "other"]),
          status: z.enum(["unknown", "estimated", "actual"]),
          amount: z.number().finite().min(0).max(999999999999).nullable(),
          currency: z.enum(["LKR", "USD"]),
          exchange_rate: z.number().finite().positive().max(999999999).nullable(),
          rate_date: z.iso.date().nullable(),
          source: z.string().trim().max(500),
        }).refine(v => v.status === "unknown" ? v.amount === null : v.amount !== null && !!v.source && (v.currency === "LKR" || v.exchange_rate !== null && v.rate_date !== null), "Known costs require an amount and source. USD costs also require an exchange rate and date.").parse(await request.json());
        await sql`insert into portal_infrastructure_costs(month,category,amount,currency,exchange_rate,rate_date,status,source)
          values(${entry.month},${entry.category},${entry.amount},${entry.currency},${entry.currency === "USD" ? entry.exchange_rate : null},${entry.currency === "USD" ? entry.rate_date : null},${entry.status},${entry.source})
          on conflict(month,category) do update set amount=excluded.amount,currency=excluded.currency,exchange_rate=excluded.exchange_rate,rate_date=excluded.rate_date,status=excluded.status,source=excluded.source,updated_at=now()`;
        return Response.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
      }
      throw new ApiError("Not found.", 404);
    }
    const development = (await cookies()).get("portal_environment")?.value === "development";
    if (development && user.support_admin) user = { ...user, is_admin: true, support_admin: false };
    const requestedWorkspace = new URL(request.url).searchParams.get("workspace");
    if (development && user.is_admin && requestedWorkspace && !["data", "agents", "customers"].includes(route || "")) {
      const target = uuid.parse(requestedWorkspace);
      const [workspace] = await sql`select id from customers c where c.id=${target} and not exists(select 1 from portal_users u where u.customer_id=c.id and u.is_admin)`;
      if (!workspace) throw new ApiError("Workspace not found.", 404);
      customer = workspace.id;
    }
    if (development && user.is_admin && requestedWorkspace && (route === "manual-label-status" && method === "GET" || route === "message-threads" && method === "PATCH")) {
      if (!process.env.CLOUD_TEST_ENV_TOKEN) throw new ApiError("Test environment unavailable.", 503);
      const [marker] = await sql`select 1 from portal_test_environment where token=${process.env.CLOUD_TEST_ENV_TOKEN}`;
      if (!marker) throw new ApiError("Test environment unavailable.", 503);
      const body = method === "PATCH" ? z.object({ contact_phone: z.string().regex(/^\d{10,15}$/), manual: z.boolean() }).parse(await request.json()) : null;
      const phone = body?.contact_phone || z.string().regex(/^\d{10,15}$/).parse(new URL(request.url).searchParams.get("contact_phone"));
      const [chat] = await sql`select s.manual from portal_test_config t join portal_whatsapp_links l on l.id=t.connection_id join portal_test_chat_state s on s.connection_id=l.id where l.customer_id=${customer} and s.contact_phone=${phone} and exists(select 1 from portal_messages m where m.connection_id=l.id and m.customer_id=${customer} and m.contact_phone=${phone})`;
      if (!chat) throw new ApiError("Test conversation not found.", 404);
      if (body) {
        await sql`update portal_test_chat_state set manual=${body.manual},updated_at=now() where contact_phone=${phone} and connection_id=(select connection_id from portal_test_config where id=true)`;
        return Response.json({ ok: true, manual: body.manual });
      }
      return Response.json({ manual: chat.manual });
    }
    user = { ...user, environment: development ? "development" : "production" };
    if (development && user.is_admin && ["notifications", "payment-methods", "connections"].includes(route || "") && !requestedWorkspace) throw new ApiError("Choose a Development workspace.", 400);
    const developmentWorkspaceWrite = development && user.is_admin && !!requestedWorkspace && (["notifications", "payment-methods", "agents", "documents", "products"].includes(route || "") || route === "connections" && method === "PATCH");
    if (development && method !== "GET" && !developmentWorkspaceWrite && !["environment", "logout", "support-workspace"].includes(route || "")) throw new ApiError("This Development action is unavailable.", 403);
    if (development && (route === "onboarding" || route === "connections" && method !== "GET" && method !== "PATCH" || route === "manual-label-status" || route === "manual-label" || route === "cases" || route === "outbound" || route === "customers" && (method === "POST" || id && method === "DELETE" || path[2] === "invite")))
      throw new ApiError("This action is unavailable in Development.", 403);
    if (route === "environment" && method === "POST") {
      if (!user.is_admin && !user.support_admin) throw new ApiError("Administrator access required.", 403);
      const { environment } = z.object({ environment: z.enum(["production", "development"]) }).parse(await request.json());
      if (environment === "development") db("development");
      (await cookies()).set("portal_environment", environment, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 43200 });
      return Response.json({ environment });
    }
    if (method !== "GET") await rateLimit(`write:${user.id}`, 120, 60);
    if (route === "support-workspace" && method === "POST") {
      const { customer_id } = z.object({ customer_id: uuid.nullable() }).parse(await request.json());
      if (!user.is_admin && !(user.support_admin && !customer_id)) throw new ApiError("Administrator access required.", 403);
      if (customer_id) {
        const [target] = await sql`select id from customers c where c.id=${customer_id} and not exists(select 1 from portal_users u where u.customer_id=c.id and u.is_admin)`;
        if (!target) throw new ApiError("Customer workspace not found.", 404);
      }
      if (development) return Response.json({ ok: true, workspace: customer_id });
      const store = await cookies();
      const updated = await db("production")`update portal_sessions set support_customer_id=${customer_id} where token_hash=${digest(store.get("portal_session")?.value || "")} and user_id=${user.id} and exists(select 1 from portal_users where id=${user.id} and is_admin) returning token_hash`;
      if (!updated.length) throw new ApiError("Administrator access required.", 403);
      await audit(customer_id || customer, customer_id ? "Admin support access started" : "Admin support access ended", user.email);
      return Response.json({ ok: true });
    }
    if (route === "customers") {
      if (!user.is_admin && !user.support_admin) throw new ApiError("Administrator access required.", 403);
      if (method === "GET") return Response.json(await getCustomers(), { headers: { "Cache-Control": "private, no-store" } });
      if (id && path[2] === "users" && method === "POST") {
        uuid.parse(id);
        const b = z.object({ contact_name: z.string().trim().min(1).max(160), email: z.email().max(250).transform(v => v.toLowerCase()) }).parse(await request.json());
        const [workspace] = await sql`select id from customers c where c.id=${id} and not exists(select 1 from portal_users u where u.customer_id=c.id and u.is_admin)`;
        if (!workspace) throw new ApiError("Customer workspace not found.", 404);
        const [existing] = await sql`select id from portal_users where email=${b.email}`;
        if (existing) throw new ApiError("That email already has an account.", 409);
        const userId = randomUUID();
        await sql`insert into portal_users(id,email,password_hash,customer_id,display_name) values(${userId},${b.email},${hashPassword(randomBytes(32).toString("hex"))},${id},${b.contact_name})`;
        await audit(id, "Workspace user invited", b.email);
        try { await sendInvitation(userId, b.email, b.contact_name); return Response.json({ invitation_sent: true }, { status: 201 }); }
        catch (error) { console.error("Invitation delivery failed", error instanceof Error ? error.name : "Unknown"); return Response.json({ invitation_sent: false }, { status: 201 }); }
      }
      if (id && path[2] === "users" && path[3] && method === "DELETE") {
        uuid.parse(id); const userId = uuid.parse(path[3]);
        const [target] = await sql`delete from portal_users where id=${userId} and customer_id=${id} and not is_admin returning email`;
        if (!target) throw new ApiError("Customer user not found.", 404);
        await audit(id, "Workspace user removed", target.email);
        return Response.json({ ok: true });
      }
      if (id && method === "DELETE") {
        uuid.parse(id);
        const [target] = await sql`select c.business_name from customers c where c.id=${id} and not exists(select 1 from portal_users u where u.customer_id=c.id and u.is_admin)`;
        const links = await sql`select id from portal_whatsapp_links where customer_id=${id}`;
        if (!target) throw new ApiError("Customer workspace not found.", 404);
        for (const link of links) {
          if (!process.env.LINKED_SERVICE_URL || !process.env.LINKED_BRIDGE_SECRET) throw new ApiError("Disable the WhatsApp connection before deleting this workspace.", 503);
          try {
            const response = await fetch(`${process.env.LINKED_SERVICE_URL}/connection`, { method: "DELETE", headers: { Authorization: `Bearer ${process.env.LINKED_BRIDGE_SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify({ customer: link.id }), signal: AbortSignal.timeout(30000) });
            if (!response.ok) throw new Error();
          } catch { throw new ApiError("Could not stop the WhatsApp connection. Please try again.", 503); }
        }
        await sql.transaction([
          sql`delete from portal_case_requests where runtime_agent_id in(select id from portal_agents where customer_id=${id}) or case_slug in(select slug from portal_agent_cases where agent_id in(select id from portal_agents where customer_id=${id}) or runtime_agent_id in(select id from portal_agents where customer_id=${id}))`,
          sql`delete from portal_agent_cases where agent_id in(select id from portal_agents where customer_id=${id}) or runtime_agent_id in(select id from portal_agents where customer_id=${id})`,
          sql`delete from portal_setup_tokens where customer_id=${id}`,
          sql`delete from portal_whatsapp_links where customer_id=${id}`,
          sql`delete from portal_calls where customer_id=${id}`,
          sql`delete from portal_events where customer_id=${id}`,
          sql`delete from portal_documents where customer_id=${id}`,
          sql`delete from portal_products where customer_id=${id}`,
          sql`delete from portal_outbound_batches where customer_id=${id}`,
          sql`delete from portal_users where customer_id=${id}`,
          sql`delete from portal_agents where customer_id=${id}`,
          sql`delete from customers where id=${id}`,
          sql`insert into portal_events(customer_id,action,detail) values(${customer},'Customer workspace deleted',${target.business_name})`,
        ]);
        return Response.json({ ok: true });
      }
      const permissions = z.object({ read_only: z.boolean(), allowed_tools: z.array(z.enum(toolNames)) });
      if (method === "POST") {
        const b = permissions.extend({
          business_name: z.string().trim().min(1).max(160),
          contact_name: z.string().trim().min(1).max(160),
          email: z.email().max(250).transform(v => v.toLowerCase()),
        }).parse(await request.json());
        const [existing] = await sql`select id from portal_users where email=${b.email}`;
        if (existing) throw new ApiError("That email already has an account.", 409);
        const unclaimed = await sql`select id from customers c where lower(c.business_name)=lower(${b.business_name}) and not exists(select 1 from portal_users u where u.customer_id=c.id) limit 2`;
        if (unclaimed.length > 1) throw new ApiError("More than one workspace has that name. Choose a unique name.", 409);
        const customerId = unclaimed[0]?.id || randomUUID(), userId = randomUUID();
        const passwordHash = hashPassword(randomBytes(32).toString("hex"));
        if (unclaimed.length) {
          await sql.transaction([
            sql`update customers set contact_name=${b.contact_name},email=${b.email},portal_read_only=${b.read_only},portal_tools=${b.allowed_tools} where id=${customerId}`,
            sql`insert into portal_users(id,email,password_hash,customer_id,display_name) values(${userId},${b.email},${passwordHash},${customerId},${b.contact_name})`,
          ]);
        } else {
          await sql.transaction([
            sql`insert into customers(id,business_name,contact_name,email,portal_read_only,portal_tools) values(${customerId},${b.business_name},${b.contact_name},${b.email},${b.read_only},${b.allowed_tools})`,
            sql`insert into portal_users(id,email,password_hash,customer_id,display_name) values(${userId},${b.email},${passwordHash},${customerId},${b.contact_name})`,
            sql`insert into portal_agents(customer_id,name,company_name,phone_number_id,tools,greeting,system_prompt,text_reply_instructions) values(${customerId},${b.business_name + " agent"},${b.business_name},'',${[...standardTools, ...b.allowed_tools]},${defaultGreeting},${defaultPrompt},${defaultTextReply})`,
          ]);
        }
        await audit(customerId, "Customer created", b.business_name);
        try { await sendInvitation(userId, b.email, b.contact_name); return Response.json({ id: customerId, invitation_sent: true }, { status: 201 }); }
        catch (error) { console.error("Invitation delivery failed", error instanceof Error ? error.name : "Unknown"); return Response.json({ id: customerId, invitation_sent: false }, { status: 201 }); }
      }
      if (id && path[2] === "invite" && method === "POST") {
        uuid.parse(id);
        const [target] = await sql`select u.id,u.email,u.display_name from portal_users u where u.customer_id=${id} and not u.is_admin and not u.onboarding_completed limit 1`;
        if (!target) throw new ApiError("No pending invitation for this customer.", 404);
        try { await sendInvitation(target.id, target.email, target.display_name); }
        catch (error) { console.error("Invitation delivery failed", error instanceof Error ? error.name : "Unknown"); throw new ApiError("Invitation could not be sent. Please try again.", 503); }
        return Response.json({ ok: true });
      }
      if (id && method === "PUT") {
        uuid.parse(id);
        const b = permissions.parse(await request.json());
        const [target] = await sql`select id from customers where id=${id}`;
        if (!target) throw new ApiError("Customer not found.", 404);
        await sql.transaction([
          sql`update customers set portal_read_only=${b.read_only},portal_tools=${b.allowed_tools} where id=${id}`,
          sql`update portal_agents set tools=${[...standardTools, ...b.allowed_tools]},version=version+1,updated_at=now() where customer_id=${id} and status<>'archived'`,
        ]);
        await audit(id, "Customer access updated", `Features: ${b.allowed_tools.join(", ") || "none"}; editing: ${!b.read_only}`);
        return Response.json({ ok: true });
      }
      throw new ApiError("Not found.", 404);
    }
    if (route === "analytics" && method === "GET") {
      if (!user.is_admin && !user.support_admin) throw new ApiError("Administrator access required.", 403);
      const url = new URL(request.url);
      const days = z.coerce.number().int().min(7).max(90).parse(url.searchParams.get("days") || 30);
      const workspace = url.searchParams.get("workspace") ? uuid.parse(url.searchParams.get("workspace")) : undefined;
      if (user.support_admin && workspace !== user.customer_id) throw new ApiError("Customer workspace not found.", 404);
      if (workspace) {
        const [target] = await sql`select id from customers c where c.id=${workspace} and not exists(select 1 from portal_users u where u.customer_id=c.id and u.is_admin)`;
        if (!target) throw new ApiError("Customer workspace not found.", 404);
      }
      const report = await getAdminAnalytics(days, workspace);
      if (fullAdmin) {
        const [infrastructure, all] = await Promise.all([
          infrastructurePeriod(days),
          workspace ? getAdminAnalytics(days) : Promise.resolve(report),
        ]);
        const totalConversations = Number(all.totals.conversations);
        const conversations = Number(report.totals.conversations);
        const share = workspace ? totalConversations ? conversations / totalConversations : null : 1;
        const allocated = infrastructure.total_lkr == null || share == null ? null : infrastructure.total_lkr * share;
        const aiCost = report.totals.cost_per_message_lkr == null ? null : Number(report.totals.cost_per_message_lkr) * Number(report.totals.messages);
        const combined = allocated == null || aiCost == null ? null : allocated + aiCost;
        return Response.json({ ...report, infrastructure: { ...infrastructure, total_conversations: totalConversations, share, allocated_lkr: allocated, ai_lkr: aiCost, combined_lkr: combined,
          cost_per_message_lkr: combined != null && Number(report.totals.messages) ? combined / Number(report.totals.messages) : null,
          cost_per_conversation_lkr: combined != null && conversations ? combined / conversations : null } }, { headers: { "Cache-Control": "private, no-store" } });
      }
      return Response.json(report, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (user.support_admin && method !== "GET" && route !== "logout") await audit(customer, "Admin support action attempted", `${user.email} · ${method} ${route || ""}`);
    const developmentAdminRoute = development && user.is_admin && !!requestedWorkspace && ["notifications", "payment-methods", "connections", "documents", "products"].includes(route || "");
    if (user.is_admin && !["data", "logout", "agents"].includes(route || "") && !developmentAdminRoute) throw new ApiError("Customer workspace access required.", 403);
    if (!user.is_admin && !user.onboarding_completed && !["onboarding", "logout"].includes(route || ""))
      throw new ApiError("Complete WhatsApp onboarding before opening the workspace.", 403);
    if (!user.is_admin && user.read_only && !["data", "logout", "onboarding"].includes(route || ""))
      throw new ApiError("This account can only view calls and transcripts.", 403);
    if (route === "onboarding" || route === "connections") {
      if (method === "GET") {
        const links = await sql`select id,agent_id,phone,enabled,status,case when qr_expires_at>now() then qr else null end as qr,qr_expires_at,error,voice_enabled,message_replies_enabled,message_reply_instructions from portal_whatsapp_links where customer_id=${customer} order by updated_at desc`;
        if (links.some(link => link.status === "connected")) await sql`update portal_users set onboarding_completed=true where customer_id=${customer} and not is_admin`;
        return Response.json(links, { headers: { "Cache-Control": "private, no-store" } });
      }
      if (method === "POST") {
        const b = z.object({ agent_id: uuid, id: uuid.optional(), refresh: z.boolean().optional() }).parse(await request.json());
        const [agent] = await sql`select id from portal_agents where id=${b.agent_id} and customer_id=${customer} and status<>'archived'`;
        if (!agent) throw new ApiError("Choose an assistant.", 404);
        if (!process.env.LINKED_SERVICE_URL || !process.env.LINKED_BRIDGE_SECRET) throw new ApiError("Connection service unavailable.", 503);
        const connection = b.id || randomUUID();
        if (b.id) {
          const [existing] = await sql`select status from portal_whatsapp_links where id=${connection} and customer_id=${customer}`;
          if (!existing) throw new ApiError("Connection not found.", 404);
          if (b.refresh && existing.status === "connected") throw new ApiError("This WhatsApp number is already connected.", 409);
          await sql`update portal_whatsapp_links set agent_id=${b.agent_id},enabled=true,status=case when ${!!b.refresh} then status else 'connecting' end,error='',updated_at=now() where id=${connection} and customer_id=${customer}`;
        } else {
          await sql`insert into portal_whatsapp_links(id,customer_id,agent_id,enabled,status) values(${connection},${customer},${b.agent_id},true,'connecting')`;
        }
        try {
          const response = await fetch(`${process.env.LINKED_SERVICE_URL}/connection`, { method: "POST", headers: { Authorization: `Bearer ${process.env.LINKED_BRIDGE_SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify({ customer: connection, enabled: true, refresh: b.refresh && !!b.id }), signal: AbortSignal.timeout(10000) });
          if (!response.ok) throw new Error();
        } catch {
          if (b.refresh) throw new ApiError("Could not refresh the QR code. Please try again.", 503);
          await sql`update portal_whatsapp_links set enabled=false,status='error',error='Connection service unavailable',qr=null,qr_expires_at=null where id=${connection} and customer_id=${customer}`;
          throw new ApiError("Connection service unavailable. Please try again.", 503);
        }
        return Response.json({ id: connection });
      }
      if (id && method === "DELETE") {
        uuid.parse(id);
        const [link] = await sql`select id from portal_whatsapp_links where id=${id} and customer_id=${customer}`;
        if (!link) throw new ApiError("Connection not found.", 404);
        if (!process.env.LINKED_SERVICE_URL || !process.env.LINKED_BRIDGE_SECRET) throw new ApiError("Connection service unavailable.", 503);
        try {
          const response = await fetch(`${process.env.LINKED_SERVICE_URL}/connection`, { method: "DELETE", headers: { Authorization: `Bearer ${process.env.LINKED_BRIDGE_SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify({ customer: id }), signal: AbortSignal.timeout(30000) });
          if (!response.ok) throw new Error();
        } catch { throw new ApiError("Could not unlink WhatsApp. Check the connection and try again.", 503); }
        await sql`delete from portal_whatsapp_links where id=${id} and customer_id=${customer}`;
        return Response.json({ ok: true });
      }
      if (id && method === "PATCH") {
        uuid.parse(id);
        const b = z.object({ voice_enabled: z.boolean().optional(), message_replies_enabled: z.boolean().optional(), message_reply_instructions: z.string().trim().max(2000).optional() }).parse(await request.json());
        if (b.message_reply_instructions !== undefined && !user.is_admin) throw new ApiError("Administrator access required.", 403);
        const rows = await sql`update portal_whatsapp_links set voice_enabled=coalesce(${b.voice_enabled ?? null},voice_enabled),message_replies_enabled=coalesce(${b.message_replies_enabled ?? null},message_replies_enabled),message_reply_instructions=coalesce(${b.message_reply_instructions ?? null},message_reply_instructions),updated_at=now() where id=${id} and customer_id=${customer} returning id`;
        if (!rows.length) throw new ApiError("Connection not found.", 404);
        return Response.json({ ok: true });
      }
      throw new ApiError("Not found.", 404);
    }
    if (resourceTools[route || ""] && !user.allowed_tools.includes(resourceTools[route || ""]))
      throw new ApiError("This feature is disabled for your workspace.", 403);
    if (route === "logout" && method === "POST") {
      const store = await cookies();
      await db("production")`delete from portal_sessions where token_hash=${digest(store.get("portal_session")?.value || "")}`;
      store.delete("portal_session");
      store.delete("portal_environment");
      return Response.json({ ok: true });
    }
    if (route === "message-image" && method === "GET") {
      if (!canAccessSection(user, "messages")) throw new ApiError("Access denied.", 403);
      if (!development && user.is_admin && requestedWorkspace) {
        const [target] = await sql`select id from customers c where id=${uuid.parse(requestedWorkspace)} and not exists(select 1 from portal_users u where u.customer_id=c.id and u.is_admin)`;
        if (!target) throw new ApiError("Workspace not found.", 404);
        customer = target.id;
      }
      const [image] = await sql`select encode(image_data,'base64') as image_data,image_type from portal_messages where id=${uuid.parse(id)} and customer_id=${customer} and image_data is not null`;
      if (!image || !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(image.image_type)) throw new ApiError("Image not found.", 404);
      return new Response(Buffer.from(image.image_data, "base64"), { headers: { "Content-Type": image.image_type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
    }
    if (route === "data" && method === "GET") {
      const url = new URL(request.url),
        days = z.coerce
          .number()
          .int()
          .min(7)
          .max(90)
          .parse(url.searchParams.get("days") || 30),
        filter = url.searchParams.get("agent");
        const section = z.enum(["dashboard", "inbound_calls", "messages", "appointments", "orders", "tickets", "knowledge", "catalogue", "agents", "outbound", "admin", "onboarding", "connections", "settings", "payments"]).parse(url.searchParams.get("section") || "dashboard");
      const requestedWorkspace = url.searchParams.get("workspace") ? uuid.parse(url.searchParams.get("workspace")) : undefined;
      if (!development && user.support_admin && requestedWorkspace && requestedWorkspace !== user.customer_id) throw new ApiError("Customer workspace not found.", 404);
      if (!canAccessSection(user, section)) throw new ApiError("This page is not available for your account.", 403);
      return Response.json(
        await getData(
          customer,
          user.email,
          days,
          filter ? uuid.parse(filter) : undefined,
          section,
          (user.is_admin || user.support_admin) ? requestedWorkspace : undefined,
          development,
          user.is_admin,
        ),
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (route === "notifications") {
      if (method === "GET") {
        const [settings] = await sql`select order_enabled,appointment_enabled,ticket_enabled,emails,whatsapp_numbers,bank_transfer_details from portal_notification_settings where customer_id=${customer}`;
        const [account] = await sql`select coalesce(nullif(c.email,''),(select email from portal_users where customer_id=c.id and not is_admin order by created_at limit 1),'') as email from customers c where c.id=${customer}`;
        return Response.json({ order_enabled: settings?.order_enabled || false, appointment_enabled: settings?.appointment_enabled || false, ticket_enabled: settings?.ticket_enabled ?? true, emails: settings?.emails || [], whatsapp_numbers: settings?.whatsapp_numbers || [], workspace_email: account?.email || "" });
      }
      if (method === "PUT") {
        const b = z.object({order_enabled:z.boolean(), appointment_enabled:z.boolean().default(false), ticket_enabled:z.boolean().default(true), emails:z.array(z.email().max(250)).max(20), whatsapp_numbers:z.array(z.string().max(30)).max(20)}).parse(await request.json());
        const emails = [...new Set(b.emails.map(value => value.toLowerCase()))];
        const phones = b.whatsapp_numbers.map(value => parsePhoneNumberFromString(value, "LK"));
        if (phones.some(phone => !phone?.isValid())) throw new ApiError("Enter a valid WhatsApp number, including the country code if outside Sri Lanka.");
        const numbers = [...new Set(phones.map(phone => phone!.number))];
        if ((b.order_enabled || b.appointment_enabled) && !emails.length && !numbers.length) throw new ApiError("Add at least one email or WhatsApp number.");
        await sql`insert into portal_notification_settings(customer_id,order_enabled,appointment_enabled,ticket_enabled,emails,whatsapp_numbers,email_enabled,email,whatsapp_enabled,whatsapp_phone) values(${customer},${b.order_enabled},${b.appointment_enabled},${b.ticket_enabled},${emails},${numbers},${!!emails.length},${emails[0] || ""},${!!numbers.length},${numbers[0] || ""}) on conflict(customer_id) do update set order_enabled=excluded.order_enabled,appointment_enabled=excluded.appointment_enabled,ticket_enabled=excluded.ticket_enabled,emails=excluded.emails,whatsapp_numbers=excluded.whatsapp_numbers,email_enabled=excluded.email_enabled,email=excluded.email,whatsapp_enabled=excluded.whatsapp_enabled,whatsapp_phone=excluded.whatsapp_phone`;
        return Response.json({ok:true, emails, whatsapp_numbers:numbers});
      }
    }

    if (route === "payment-methods") {
      if (!canAccessSection(user, "payments")) throw new ApiError("This page is not available for your account.", 403);
      if (method === "GET") {
        const [settings] = await sql`select payment_methods,bank_transfer_details from portal_notification_settings where customer_id=${customer}`;
        const methods = settings?.payment_methods || [{name:"Cash on delivery",details:""}];
        return Response.json({payment_methods:methods});
      }
      if (method === "PUT") {
        const b = z.object({payment_methods:z.array(z.object({name:z.string().trim().min(1).max(100),details:z.string().max(2000).default("")})).max(10)}).parse(await request.json());
        const methods = b.payment_methods.map(item => ({name:item.name,details:item.details.trim()}));
        if (new Set(methods.map(item => item.name.toLocaleLowerCase())).size !== methods.length) throw new ApiError("Payment method names must be unique.");
        if (methods.some(item => item.name.toLocaleLowerCase().includes("bank transfer") && !item.details)) throw new ApiError("Add bank details before enabling bank transfer.");
        const bank = methods.find(item => item.name.toLocaleLowerCase().includes("bank transfer"))?.details || "";
        await sql`insert into portal_notification_settings(customer_id,payment_methods,bank_transfer_details) values(${customer},${JSON.stringify(methods)}::jsonb,${bank}) on conflict(customer_id) do update set payment_methods=excluded.payment_methods,bank_transfer_details=excluded.bank_transfer_details`;
        return Response.json({ok:true,payment_methods:methods});
      }
    }

    if (route === "manual-label-status" && method === "GET") {
      if (user.is_admin || !canAccessSection(user, "messages")) throw new ApiError("You cannot view chat labels.", 403);
      const contactPhone = z.string().min(1).max(80).parse(new URL(request.url).searchParams.get("contact_phone"));
      const [chat] = await sql`select m.connection_id,m.peer_jid,m.contact_phone,m.display_phone from portal_messages m join portal_whatsapp_links l on l.id=m.connection_id and l.customer_id=m.customer_id where m.customer_id=${customer} and (m.contact_phone=${contactPhone} or m.display_phone=${contactPhone} or m.peer_jid=${contactPhone}) and l.enabled and l.status='connected' order by m.created_at desc limit 1`;
      if (!chat) throw new ApiError("This chat has no active linked WhatsApp connection.", 409);
      if (!process.env.LINKED_SERVICE_URL || !process.env.LINKED_BRIDGE_SECRET) throw new ApiError("WhatsApp label status is unavailable.", 503);
      const peer = chat.peer_jid || `${chat.contact_phone}@${chat.display_phone === chat.contact_phone ? "s.whatsapp.net" : "lid"}`;
      let status: { manual?: boolean; ready?: boolean };
      try {
        const response = await fetch(`${process.env.LINKED_SERVICE_URL.replace(/\/+$/, "")}/manual-status`, { method: "POST", headers: { Authorization: `Bearer ${process.env.LINKED_BRIDGE_SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify({ connection: chat.connection_id, peer }), signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error();
        status = await response.json();
      } catch {
        throw new ApiError("Could not read the live WhatsApp label status. Try again shortly.", 503);
      }
      if (!status.ready) throw new ApiError("WhatsApp labels are still syncing. Try again shortly.", 503);
      const manual = status.manual === true;
      const threadPhone = chat.contact_phone || chat.peer_jid || contactPhone;
      await sql`insert into portal_message_threads(customer_id,contact_phone,manual) values(${customer},${threadPhone},${manual}) on conflict(customer_id,contact_phone) do update set manual=excluded.manual,updated_at=now()`;
      return Response.json({ manual });
    }
    if (route === "message-threads" && method === "PATCH") {
      const b = z.object({ contact_phone: z.string().min(1).max(80), category: z.enum(["New inquiry", "Sales", "Support", "Product question", "Booking", "Other"]).optional(), status: z.enum(["Open", "Waiting", "Resolved"]).optional(), manual: z.boolean().optional() }).refine(value => value.category || value.status || value.manual !== undefined).parse(await request.json());
      if (development && b.manual !== undefined) throw new ApiError("Manual conversation control is unavailable in Development.", 403);
      let threadPhone = b.contact_phone;
      if (b.manual !== undefined) {
        if (user.is_admin || user.read_only || !canAccessSection(user, "messages")) throw new ApiError("You cannot change chat labels.", 403);
        const [chat] = await sql`select m.connection_id,m.peer_jid,m.contact_phone,m.display_phone from portal_messages m join portal_whatsapp_links l on l.id=m.connection_id and l.customer_id=m.customer_id where m.customer_id=${customer} and (m.contact_phone=${b.contact_phone} or m.display_phone=${b.contact_phone} or m.peer_jid=${b.contact_phone}) and l.enabled and l.status='connected' order by m.created_at desc limit 1`;
        if (!chat) throw new ApiError("This chat has no active linked WhatsApp connection.", 409);
        threadPhone = chat.contact_phone || chat.peer_jid || b.contact_phone;
        const peer = chat.peer_jid || `${chat.contact_phone}@${chat.display_phone === chat.contact_phone ? "s.whatsapp.net" : "lid"}`;
        if (!process.env.LINKED_SERVICE_URL || !process.env.LINKED_BRIDGE_SECRET) throw new ApiError("WhatsApp label controls are unavailable.", 503);
        try {
          const response = await fetch(`${process.env.LINKED_SERVICE_URL.replace(/\/+$/, "")}/manual-label`, { method: "POST", headers: { Authorization: `Bearer ${process.env.LINKED_BRIDGE_SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify({ connection: chat.connection_id, peer, enabled: b.manual }), signal: AbortSignal.timeout(15000) });
          if (!response.ok) throw new Error((await response.text()).slice(0, 240));
        } catch {
          throw new ApiError("WhatsApp could not update the Manual label. Check the status and try again.", 503);
        }
        await audit(customer, b.manual ? "Manual label added" : "Manual label removed", b.contact_phone);
      }
      await sql`insert into portal_message_threads(customer_id,contact_phone,category,status,manual) values(${customer},${threadPhone},${b.category || "New inquiry"},${b.status || "Open"},${b.manual ?? false}) on conflict(customer_id,contact_phone) do update set category=coalesce(${b.category || null},portal_message_threads.category),status=coalesce(${b.status || null},portal_message_threads.status),manual=coalesce(${b.manual ?? null},portal_message_threads.manual),updated_at=now()`;
      return Response.json({ ok: true });
    }
    if (route === "agents" && !user.is_admin) throw new ApiError("Administrator access required.", 403);
    if (id && method === "PATCH" && ["orders", "tickets", "appointments"].includes(route || "")) {
      uuid.parse(id);
      const body = z.object({ status: z.string().optional(), is_test: z.boolean().optional() }).refine(value => value.status !== undefined || value.is_test !== undefined).parse(await request.json());
      if (route === "orders" && body.is_test !== undefined) {
        const rows = await sql`update portal_orders set is_test=${body.is_test},updated_at=now() where id=${id} and customer_id=${customer} returning customer_name as name`;
        if (!rows.length) throw new ApiError("Record not found.", 404);
        await audit(customer, body.is_test ? "Order marked as test" : "Test order tag removed", rows[0].name);
        return Response.json({ ok: true });
      }
      const statuses = {
        orders: z.enum(["placed", "processing", "completed", "cancelled"]),
        tickets: z.enum(["open", "in_progress", "resolved", "closed"]),
        appointments: z.enum(["booked", "completed", "cancelled"]),
      } as const;
      const status = statuses[route as keyof typeof statuses].parse(body.status);
      const rows = route === "orders"
        ? await sql`update portal_orders set status=${status},updated_at=now() where id=${id} and customer_id=${customer} returning customer_name as name`
        : route === "tickets"
          ? await sql`update portal_tickets set status=${status},updated_at=now() where id=${id} and customer_id=${customer} returning subject as name`
          : await sql`update portal_appointments set status=${status} where id=${id} and customer_id=${customer} returning service as name`;
      if (!rows.length) throw new ApiError("Record not found.", 404);
      await audit(customer, `${route.slice(0, -1)} status changed`, `${rows[0].name}: ${status}`);
      return Response.json({ ok: true });
    }
    if (route === "agents") {
      const workspace = new URL(request.url).searchParams.get("workspace");
      if (!workspace) throw new ApiError("Choose a customer workspace.", 400);
      const target = uuid.parse(workspace);
      if (target === customer && !(development && user.is_admin && requestedWorkspace === target)) throw new ApiError("Choose a customer workspace.", 403);
      const [account] = await sql`select portal_tools from customers c where id=${target} and not exists(select 1 from portal_users u where u.customer_id=c.id and u.is_admin)`;
      if (!account) throw new ApiError("Workspace not found.", 404);
      if (id) uuid.parse(id);
      if (method === "POST" || method === "PUT") {
        const b = agentSchema.parse(await request.json());
        if (b.tools.some(tool => toolNames.includes(tool as typeof toolNames[number]) && !account.portal_tools.includes(tool as typeof toolNames[number])))
          throw new ApiError("One or more tools are disabled for your workspace.", 403);
        const tools = [...standardTools, ...b.tools.filter((tool): tool is typeof toolNames[number] => toolNames.includes(tool as typeof toolNames[number]) && account.portal_tools.includes(tool as typeof toolNames[number]))];
        const count =
          await sql`select id from portal_agents where customer_id=${target} and status<>'archived'`;
        if (!id && count.length >= 20)
          throw new ApiError("Workspace limit: 20 agents.");
        let credentials: null | string = null;
        if (b.credentials && Object.values(b.credentials).some(Boolean)) {
          const [existing] = id
            ? await sql`select credentials from portal_agents where id=${id} and customer_id=${target}`
            : [];
          const allowed = [
            "GEMINI_API_KEY",
            "WHATSAPP_ACCESS_TOKEN",
            "WHATSAPP_APP_SECRET",
            "VERIFY_TOKEN",
          ];
          credentials = encrypt({
            ...decrypt(existing?.credentials),
            ...Object.fromEntries(
              Object.entries(b.credentials).filter(
                ([k, v]) => allowed.includes(k) && v,
              ),
            ),
          });
        }
        const rows = id
          ? await sql`update portal_agents set name=${b.name},company_name=${b.company_name},company_url=${b.company_url},greeting=${b.greeting},persona=${b.persona},system_prompt=${b.system_prompt},text_reply_instructions=${b.text_reply_instructions},voice=${b.voice},languages=${b.languages},tools=${tools},max_calls=${b.max_calls},phone_number_id=${b.phone_number_id},credentials=coalesce(${credentials},credentials),version=version+1,updated_at=now() where id=${id} and customer_id=${target} returning id`
          : await sql`insert into portal_agents(customer_id,name,company_name,company_url,greeting,persona,system_prompt,text_reply_instructions,voice,languages,tools,max_calls,phone_number_id,credentials) values(${target},${b.name},${b.company_name},${b.company_url},${b.greeting},${b.persona},${b.system_prompt},${b.text_reply_instructions},${b.voice},${b.languages},${tools},${b.max_calls},${b.phone_number_id},${credentials}) returning id`;
        if (!rows.length) throw new ApiError("Agent not found.", 404);
        await audit(
          target,
          id ? "Agent configuration saved" : "Agent created",
          b.name,
          rows[0].id,
        );
        return Response.json({ id: rows[0].id });
      }
      if (id && method === "DELETE") {
        const [a] =
          await sql`select name from portal_agents where id=${id} and customer_id=${target}`;
        if (!a) throw new ApiError("Agent not found.", 404);
        await sql`update portal_agents set status='archived',runtime_token_hash=null,version=version+1,updated_at=now() where id=${id} and customer_id=${target}`;
        await audit(target, "Agent archived", a.name, id);
        return Response.json({ ok: true });
      }
    }
    if (route === "products") {
      if (id === "import-website" && method === "POST") {
        if (!canAccessSection(user, "catalogue")) throw new ApiError("This page is not available for your account.", 403);
        if (!process.env.LINKED_SERVICE_URL || !process.env.LINKED_BRIDGE_SECRET) throw new ApiError("Website import is unavailable.", 503);
        const { website_url } = z.object({ website_url: z.url({ protocol: /^https?$/ }).max(800).refine(value => !new URL(value).username && !new URL(value).password, "Remove credentials from the URL.") }).parse(await request.json());
        const response = await fetch(`${process.env.LINKED_SERVICE_URL}/import-website`, { method: "POST", headers: { Authorization: `Bearer ${process.env.LINKED_BRIDGE_SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify({ customer, website: website_url, kind: "products" }), signal: AbortSignal.timeout(45000) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new ApiError(result.detail || "Website import failed. Your catalogue was not changed.");
        await audit(customer, "Website catalogue imported", `${result.count} products`);
        return Response.json(result);
      }
      if (id && path[2] === "image") {
        uuid.parse(id);
        if (method === "GET") {
          const [row] = await sql`select image,image_type,website_image_url from portal_products where id=${id} and customer_id=${customer} and (image is not null or website_image_url<>'')`;
          if (!row) throw new ApiError("Product image not found.", 404);
          if (!row.image) return Response.redirect(row.website_image_url);
          return new Response(row.image, { headers: { "Content-Type": row.image_type, "Cache-Control": "private, no-store" } });
        }
        if (method === "POST") {
          const form = await request.formData(), file = form.get("image");
          if (!(file instanceof File) || file.size === 0 || file.size > 5000000) throw new ApiError("Choose an image smaller than 5 MB.");
          if (!["image/jpeg", "image/png"].includes(file.type)) throw new ApiError("Use a JPG or PNG image.");
          const result = await sql`update portal_products set image=${Buffer.from(await file.arrayBuffer())},image_type=${file.type},updated_at=now() where id=${id} and customer_id=${customer} returning id`;
          if (!result.length) throw new ApiError("Product not found.", 404);
          await audit(customer, "Product image updated", id);
          return Response.json({ ok: true });
        }
        if (method === "DELETE") {
          await sql`update portal_products set image=null,image_type=null,website_image_url='',updated_at=now() where id=${id} and customer_id=${customer}`;
          return Response.json({ ok: true });
        }
      }
      if (method === "POST") {
        const { rows } = z
          .object({ rows: z.array(product).min(1).max(500) })
          .parse(await request.json());
        const ids = rows.flatMap(row => row.id ? [row.id] : []);
        const owned = ids.length ? await sql`select id from portal_products where customer_id=${customer} and id=any(${ids}::uuid[])` : [];
        if (owned.length !== new Set(ids).size) throw new ApiError("Product not found.", 404);
        const saved = await sql.transaction(
          rows.map((b) =>
            b.id
              ? sql`update portal_products set name=${b.name},sku=${b.sku},description=${b.description},category=${b.category},unit=${b.unit},price=${b.price},currency=${b.currency},website_in_stock=case when stock is distinct from ${b.stock} then null else website_in_stock end,stock=${b.stock},status=${b.status},updated_at=now() where id=${b.id} and customer_id=${customer} returning id`
              : sql`insert into portal_products(customer_id,name,sku,description,category,unit,price,currency,stock,status) values(${customer},${b.name},${b.sku},${b.description},${b.category},${b.unit},${b.price},${b.currency},${b.stock},${b.status}) returning id`,
          ),
        );
        await audit(
          customer,
          "Catalogue updated",
          `${rows.length} product or service rows saved.`,
        );
        return Response.json({ ok: true, count: rows.length, products: saved.map(([row]) => row) });
      }
      if (id && method === "DELETE") {
        uuid.parse(id);
        await sql`delete from portal_products where id=${id} and customer_id=${customer}`;
        return Response.json({ ok: true });
      }
    }
    if (route === "documents") {
      if (id === "import-website" && method === "POST") {
        if (!canAccessSection(user, "knowledge")) throw new ApiError("This page is not available for your account.", 403);
        if (!process.env.LINKED_SERVICE_URL || !process.env.LINKED_BRIDGE_SECRET) throw new ApiError("Website import is unavailable.", 503);
        const { website_url } = z.object({ website_url: z.url({ protocol: /^https?$/ }).max(800).refine(value => !new URL(value).username && !new URL(value).password, "Remove credentials from the URL.") }).parse(await request.json());
        const response = await fetch(`${process.env.LINKED_SERVICE_URL}/import-website`, { method: "POST", headers: { Authorization: `Bearer ${process.env.LINKED_BRIDGE_SECRET}`, "Content-Type": "application/json" }, body: JSON.stringify({ customer, website: website_url, kind: "knowledge" }), signal: AbortSignal.timeout(45000) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new ApiError(result.detail || "Website import failed.");
        await audit(customer, "Website knowledge imported", `${result.count} pages`);
        return Response.json(result);
      }
      if (method === "POST") {
        if (Number(request.headers.get("content-length")) > 5500000)
          throw new ApiError("Maximum upload size is 5 MB.", 413);
        const form = await request.formData(),
          file = form.get("file");
        if (!(file instanceof File) || file.size > 5000000 || file.size === 0)
          throw new ApiError("Choose a non-empty file smaller than 5 MB.");
        const bytes = Buffer.from(await file.arrayBuffer()),
          ext = file.name.split(".").pop()?.toLowerCase();
        let content = "";
        if (["txt", "md", "csv"].includes(ext || ""))
          content = bytes.toString("utf8");
        else if (ext === "pdf") {
          const { extractText } = await import("unpdf");
          content = (
            await extractText(new Uint8Array(bytes), { mergePages: true })
          ).text;
        } else if (ext === "docx") {
          const { extractRawText } = await import("mammoth");
          content = (await extractRawText({ buffer: bytes })).value;
        } else if (["png", "jpg", "jpeg", "webp"].includes(ext || "")) {
          if (!file.type.startsWith("image/")) throw new ApiError("Choose a valid image file.");
          content = `[Knowledge image: ${file.name}]`;
        } else throw new ApiError("Supported files: PDF, DOCX, TXT, MD, CSV and images.");
        if (content.trim().length < 10)
          throw new ApiError(
            "No readable text found. For scanned PDFs, upload a text-searchable version.",
          );
        if (content.length > 500000)
          throw new ApiError(
            "Document exceeds 500,000 characters. Split it into smaller files.",
          );
        const [{ count }] =
          await sql`select count(*)::int as count from portal_documents where customer_id=${customer}`;
        if (count >= 100)
          throw new ApiError("Workspace document limit reached (100).");
        const image = ["png", "jpg", "jpeg", "webp"].includes(ext || "");
        let imageDescription = "";
        if (image && process.env.GEMINI_API_KEY) {
          const { GoogleGenAI } = await import("@google/genai");
          const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
          const result = await ai.models.generateContent({ model: "gemini-3.1-flash-lite", contents: [{ inlineData: { mimeType: file.type, data: bytes.toString("base64") } }, "Transcribe all readable text in this image exactly, preserving measurement tables and units. Return only the transcription."] });
          imageDescription = (result.text || "").slice(0, 20000);
          if (imageDescription.length > 20) content += `\n\n${imageDescription}`;
        }
        await sql`insert into portal_documents(customer_id,name,content,bytes,type,image,image_type,image_description) values(${customer},${file.name.slice(0, 200)},${content},${file.size},${ext},${image ? bytes : null},${image ? file.type : null},${imageDescription})`;
        await audit(customer, "Knowledge uploaded", file.name.slice(0, 200));
        return Response.json({ ok: true });
      }
      if (id && method === "GET") {
        uuid.parse(id);
        const [doc] =
          await sql`select name,content,image_type,encode(image,'base64') as image from portal_documents where id=${id} and customer_id=${customer}`;
        if (!doc) throw new ApiError("Document not found.", 404);
        return Response.json(doc);
      }
      if (id && method === "DELETE") {
        uuid.parse(id);
        await sql`delete from portal_documents where id=${id} and customer_id=${customer}`;
        return Response.json({ ok: true });
      }
    }
    throw new ApiError("Not found.", 404);
  } catch (error) {
    const status =
      error instanceof ApiError
        ? error.status
        : error instanceof z.ZodError
          ? 400
          : 500;
    const message =
      error instanceof ApiError
        ? error.message
        : error instanceof z.ZodError
          ? error.issues
              .map((x) => `${x.path.join(".")}: ${x.message}`)
              .join("; ")
          : "Something went wrong. Please retry.";
    if (status === 500)
      console.error(
        "Portal request failed",
        error instanceof Error ? error.name : "Unknown",
      );
    return Response.json(
      { error: message },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE };
