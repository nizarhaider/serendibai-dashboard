import { db } from "./db";

export async function getCxConversationPage(page: number, search: string, workspace?: string) {
  const sql = db();
  const limit = 50;
  const offset = (page - 1) * limit;
  const pattern = search ? `%${search}%` : null;
  const [result] = await sql`
    with eligible as (
      select s.id,s.customer_id,s.contact_phone,s.source,s.conversation_ended_at,s.transcript,s.score,s.flagged
      from portal_cx_scores s
      where (${workspace || null}::uuid is null or s.customer_id=${workspace || null}::uuid)
        and not exists(select 1 from portal_metric_excluded_contacts x where portal_metric_phone(x.phone)=portal_metric_phone(s.contact_phone))
    ), matched as (
      select e.* from eligible e
      where ${pattern}::text is null or e.contact_phone ilike ${pattern} or e.transcript ilike ${pattern}
        or exists(select 1 from portal_cx_issue_occurrences o join portal_cx_issues i on i.id=o.issue_id where o.score_id=e.id and i.title ilike ${pattern})
    ), page_rows as (
      select m.*,coalesce(issues.items,'[]'::jsonb) as issues
      from matched m
      left join lateral (
        select jsonb_agg(jsonb_build_object('title',x.title,'status',x.status,'release_version',x.release_version) order by x.title) as items
        from (
          select distinct on (i.id) i.id,i.title,
            case when p.id is not null then 'Fixed' else 'Open' end as status,
            coalesce(p.release_version,'') as release_version,p.fixed_at
          from portal_cx_issue_occurrences o join portal_cx_issues i on i.id=o.issue_id
          left join lateral (
            select p.id,p.release_version,p.fixed_at from portal_cx_issue_proposals p
            where p.issue_id=i.id and p.status='fixed' and p.validation_result='passed'
              and btrim(p.validation_evidence)<>'' and btrim(p.validation_ref)<>'' and btrim(p.release_version)<>''
            order by p.fixed_at desc limit 1
          ) p on true
          where o.score_id=m.id order by i.id,p.fixed_at desc nulls last
        ) x
      ) issues on true
      order by m.conversation_ended_at desc,m.id desc limit ${limit} offset ${offset}
    )
    select (select count(*)::int from matched) as total,
      coalesce((select jsonb_agg(jsonb_build_object(
        'id',id,'at',conversation_ended_at,'customer',portal_metric_phone(contact_phone),
        'type',source,'transcript',transcript,'score',score,'flagged',flagged,'issues',issues
      ) order by conversation_ended_at desc,id desc) from page_rows),'[]'::jsonb) as rows
  `;
  return { total: result?.total || 0, page, pageSize: limit, rows: result?.rows || [] };
}
