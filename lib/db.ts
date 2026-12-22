import { neon } from "@neondatabase/serverless";
import { AsyncLocalStorage } from "node:async_hooks";

const databaseScope = new AsyncLocalStorage<"production" | "development">();

export function withDatabaseScope<T>(scope: "production" | "development", callback: () => T) {
  return databaseScope.run(scope, callback);
}

function sameDatabase(first: string, second: string) {
  try {
    const a = new URL(first);
    const b = new URL(second);
    const host = (value: string) => value.replace("-pooler", "");
    return host(a.hostname) === host(b.hostname) && decodeURIComponent(a.pathname) === decodeURIComponent(b.pathname);
  } catch {
    return true;
  }
}

export function db(forcedScope?: "production" | "development") {
  const productionUrl = process.env.DATABASE_URL;
  const developmentUrl = process.env.TEST_DATABASE_URL;
  const scope = forcedScope || databaseScope.getStore() || "production";
  if (scope === "development" && (!developmentUrl || !productionUrl || sameDatabase(developmentUrl, productionUrl))) throw new Error("Development database is not configured separately.");
  const url = scope === "development" ? developmentUrl : productionUrl;
  if (!url) throw new Error("Database is not configured.");
  return neon(url);
}

export async function audit(
  customer: string,
  action: string,
  detail: string,
  agent?: string,
) {
  await db()`insert into portal_events(customer_id,agent_id,action,detail) values(${customer},${agent || null},${action},${detail})`;
}
