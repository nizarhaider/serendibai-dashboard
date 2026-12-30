import { neon } from "@neondatabase/serverless";
import { rejectDevelopmentEnvironment } from "@/lib/environment";
import { randomUUID } from "node:crypto";
import { checkOrigin, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { z } from "zod";

export const runtime = "nodejs";
export const maxDuration = 60;

async function testDb() {
  const test = process.env.TEST_DATABASE_URL;
  const live = process.env.DATABASE_URL;
  const marker = process.env.CLOUD_TEST_ENV_TOKEN;
  const host = (url: string) => new URL(url).hostname.replace(/-pooler(?=\.)/, "");
  if (!test || !live || !marker || host(test) === host(live)) throw new Error("Test database is not configured separately.");
  const sql = neon(test);
  const rows = await sql`select 1 from portal_test_environment where token=${marker}`;
  if (!rows.length) throw new Error("Test database marker missing.");
  return sql;
}

export async function GET() {
  const blocked = await rejectDevelopmentEnvironment();
  if (blocked) return blocked;
  try {
    const user = await requireUser();
    if (!user.is_admin) return Response.json({ error: "Administrator access required." }, { status: 403 });
    const test = await testDb();
    const live = db();
    const options = await live`select a.id,a.name,c.business_name from portal_agents a join customers c on c.id=a.customer_id where a.status<>'archived' order by c.business_name,a.name`;
    const [selected] = await test`select m.agent_id from portal_test_config c join portal_test_agents m on m.connection_id=c.connection_id where c.id=true`;
    return Response.json({ options, selected: selected?.agent_id || "" });
  } catch { return Response.json({ error: "Test environment unavailable." }, { status: 503 }); }
}

export async function POST(request: Request) {
  const blocked = await rejectDevelopmentEnvironment();
  if (blocked) return blocked;
  let test: Awaited<ReturnType<typeof testDb>> | undefined;
  const run = randomUUID();
  try {
    checkOrigin(request);
    const user = await requireUser();
    if (!user.is_admin) return Response.json({ error: "Administrator access required." }, { status: 403 });
    const { agent_id } = z.object({ agent_id: z.string().uuid() }).parse(await request.json());
    test = await testDb();
    const live = db();
    const [agents, documents, products, counts, payments] = await live.transaction([
      live`select a.id,a.customer_id,a.name,a.company_name,a.company_url,a.greeting,a.persona,a.system_prompt,a.text_reply_instructions,a.voice,a.languages,a.tools,a.max_calls,c.business_name,c.contact_name,c.website_url,c.portal_tools from portal_agents a join customers c on c.id=a.customer_id where a.id=${agent_id} and a.status<>'archived'`,
      live`select to_jsonb(d) as value from portal_documents d join portal_agents a on a.customer_id=d.customer_id where a.id=${agent_id}`,
      live`select to_jsonb(p) as value from portal_products p join portal_agents a on a.customer_id=p.customer_id where a.id=${agent_id}`,
      live`select count(*)::int as count from portal_product_images i join portal_products p on p.id=i.product_id join portal_agents a on a.customer_id=p.customer_id where a.id=${agent_id}`,
      live`select s.payment_methods,s.bank_transfer_details from portal_notification_settings s join portal_agents a on a.customer_id=s.customer_id where a.id=${agent_id}`,
    ]);
    const a = agents[0];
    if (!a) return Response.json({ error: "Assistant not found." }, { status: 404 });
    const batches = await Promise.all(Array.from({ length: Math.ceil(Number(counts[0].count) / 4) }, (_, index) => live`select to_jsonb(i) as value from portal_product_images i join portal_products p on p.id=i.product_id join portal_agents a on a.customer_id=p.customer_id where a.id=${agent_id} order by i.product_id,i.url limit 4 offset ${index * 4}`));
    const images = batches.flat();
    if (images.length !== Number(counts[0].count) || new Set(images.map(row => `${row.value.product_id}:${row.value.url}`)).size !== images.length) throw new Error("Catalogue changed during refresh.");
    const target = test;
    await target`delete from portal_test_image_staging where created_at < now() - interval '1 day'`;
    const staged = await Promise.allSettled(batches.map(batch => target`insert into portal_test_image_staging(run_id,image) select ${run}::uuid,value from jsonb_array_elements(${JSON.stringify(batch.map(row => row.value))}::jsonb)`));
    if (staged.some(result => result.status === "rejected")) throw new Error("Could not stage catalogue images.");
    const [mapping] = await test`select connection_id from portal_test_agents where agent_id=${agent_id}`;
    const connection = mapping?.connection_id || randomUUID();
    await test.transaction([
      test`insert into customers(id,business_name,contact_name,website_url,portal_tools,email) values(${a.customer_id},${a.business_name},${a.contact_name},${a.website_url},${a.portal_tools},null) on conflict(id) do update set business_name=excluded.business_name,contact_name=excluded.contact_name,website_url=excluded.website_url,portal_tools=excluded.portal_tools,email=null`,
      test`delete from portal_notification_settings where customer_id=${a.customer_id}`,
      ...(payments.length ? [test`insert into portal_notification_settings(customer_id,payment_methods,bank_transfer_details) values(${a.customer_id},${JSON.stringify(payments[0].payment_methods)}::jsonb,${payments[0].bank_transfer_details || ''})`] : []),
      test`insert into portal_agents(id,customer_id,name,company_name,company_url,greeting,persona,system_prompt,text_reply_instructions,voice,languages,tools,max_calls,status,phone_number_id) values(${a.id},${a.customer_id},${a.name},${a.company_name},${a.company_url},${a.greeting},${a.persona},${a.system_prompt},${a.text_reply_instructions},${a.voice},${a.languages},${a.tools},${a.max_calls},'draft','') on conflict(id) do update set name=excluded.name,company_name=excluded.company_name,company_url=excluded.company_url,greeting=excluded.greeting,persona=excluded.persona,system_prompt=excluded.system_prompt,text_reply_instructions=excluded.text_reply_instructions,voice=excluded.voice,languages=excluded.languages,tools=excluded.tools,max_calls=excluded.max_calls,credentials=null,phone_number_id='',runtime_token_hash=null`,
      test`delete from portal_documents where customer_id=${a.customer_id}`,
      test`update portal_test_image_staging s set image=s.image || jsonb_build_object('embedding_vector',i.embedding_vector::text,'embedding',i.embedding) from portal_product_images i where s.run_id=${run}::uuid and i.product_id=(s.image->>'product_id')::uuid and i.url=s.image->>'url' and i.image_hash is not null and i.image_hash=s.image->>'image_hash' and i.embedding_vector is not null and s.image->>'embedding_vector' is null`,
      test`delete from portal_product_images where product_id in (select id from portal_products where customer_id=${a.customer_id})`,
      test`delete from portal_products where customer_id=${a.customer_id}`,
      ...documents.map(row => target`insert into portal_documents select (jsonb_populate_record(null::portal_documents,${JSON.stringify(row.value)}::jsonb)).*`),
      ...products.map(row => target`insert into portal_products select (jsonb_populate_record(null::portal_products,${JSON.stringify(row.value)}::jsonb)).*`),
      test`insert into portal_product_images select (jsonb_populate_record(null::portal_product_images,image)).* from portal_test_image_staging where run_id=${run}::uuid`,
      test`delete from portal_test_image_staging where run_id=${run}::uuid`,
      test`insert into portal_whatsapp_links(id,customer_id,agent_id,enabled,message_replies_enabled,voice_enabled,status) values(${connection},${a.customer_id},${a.id},true,true,false,'connected') on conflict(id) do update set enabled=true,message_replies_enabled=true,voice_enabled=false`,
      test`insert into portal_test_agents(agent_id,connection_id) values(${a.id},${connection}) on conflict(agent_id) do nothing`,
      test`insert into portal_test_config(id,connection_id) select true,connection_id from portal_test_agents where agent_id=${a.id} on conflict(id) do update set connection_id=excluded.connection_id`,
    ]);
    const [pending] = await test`select count(*)::int as count from portal_product_images i join portal_products p on p.id=i.product_id where p.customer_id=${a.customer_id} and i.embedding_vector is null`;
    return Response.json({ ok: true, unindexed: pending.count });
  } catch {
    if (test) await test`delete from portal_test_image_staging where run_id=${run}::uuid`.catch(() => {});
    return Response.json({ error: "Could not refresh and switch the test assistant." }, { status: 400 });
  }
}
