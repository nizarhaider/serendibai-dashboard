import { db } from "./db";

import { infrastructureCategories, type InfrastructureEntry } from "./infrastructure-types";

export function colomboDate() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date())
    .reduce((parts, part) => ({ ...parts, [part.type]: part.value }), {} as Record<string, string>);
}

export async function infrastructureEntries(first: string, last = first) {
  const rows = await db()`select month,category,amount::float as amount,currency,exchange_rate::float as exchange_rate,rate_date::text as rate_date,(case when currency='LKR' then amount else amount*exchange_rate end)::float as amount_lkr,status,source,updated_at from portal_infrastructure_costs where month>=${first} and month<=${last} order by month,category`;
  return rows as ({ month: string } & InfrastructureEntry)[];
}

export async function infrastructurePeriod(days: number) {
  const { year, month, day } = colomboDate();
  const end = Date.UTC(+year, +month - 1, +day);
  const start = end - (days - 1) * 86400000;
  const first = new Date(start).toISOString().slice(0, 7);
  const last = new Date(end).toISOString().slice(0, 7);
  const rows = await infrastructureEntries(first, last);
  let total = 0;
  let known = 0;
  let expected = 0;
  let cursor = start;
  while (cursor <= end) {
    const date = new Date(cursor);
    const monthKey = date.toISOString().slice(0, 7);
    const daysInMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    const monthEnd = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), daysInMonth);
    const overlap = (Math.min(end, monthEnd) - cursor) / 86400000 + 1;
    for (const category of infrastructureCategories) {
      expected++;
      const row = rows.find(entry => entry.month === monthKey && entry.category === category.id);
      if (row && row.amount_lkr != null) {
        known++;
        total += row.amount_lkr * overlap / daysInMonth;
      }
    }
    cursor += overlap * 86400000;
  }
  return { total_lkr: known ? total : null, known, expected, first, last };
}
