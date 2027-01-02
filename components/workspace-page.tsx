"use client";

import useSWR from "swr";
import { useSyncExternalStore } from "react";
import { redirect } from "next/navigation";
import { canAccessSection } from "@/lib/permissions";
import type { Customer, PortalData } from "@/lib/types";
import { api, apiWithCache, cachedApi, Portal, WorkspaceSkeleton } from "./portal";
import { useAccount } from "./portal-shell";

const options = { revalidateIfStale: true, revalidateOnMount: true, revalidateOnFocus: true, shouldRetryOnError: false, dedupingInterval: 60_000 };
const subscribe = () => () => {};
const getBrowserSnapshot = () => true;
const getServerSnapshot = () => false;

export function WorkspacePage({ section, workspace }: { section: string; workspace: string }) {
  const account = useAccount();
  const browserReady = useSyncExternalStore(subscribe, getBrowserSnapshot, getServerSnapshot);
  const allowed = canAccessSection(account, section);
  const customerKey = `${account.environment}:customers`;
  const { data: customers, error: customersError, mutate: refreshCustomers } = useSWR<Customer[]>(account.is_admin && allowed ? customerKey : null, () => apiWithCache<Customer[]>("customers", account.cache_scope), { ...options, fallbackData: browserReady ? cachedApi<Customer[]>("customers", account.cache_scope) : undefined });
  const target = (account.is_admin || account.support_admin) && !["admin", "analytics"].includes(section) ? workspace || (account.support_admin ? account.customer_id : account.environment === "development" || section === "agents" ? customers?.[0]?.id || "" : "") : "";
  const validTarget = account.support_admin && !account.is_admin ? target === account.customer_id : !target || customers?.some(customer => customer.id === target);
  const needsData = section !== "outbound" && section !== "admin" && section !== "analytics" && !(account.is_admin && section === "dashboard" && !target);
  const key = needsData && allowed && (!account.is_admin || customers) && validTarget ? `${account.environment}:data?section=${section}${target ? `&workspace=${encodeURIComponent(target)}` : ""}` : null;
  const scopedCache = `${account.cache_scope}:${target || "self"}`;
  const requestPath = key?.replace(`${account.environment}:`, "") || null;
  const { data, error, mutate } = useSWR<PortalData>(key, () => section === "messages" ? api(requestPath!, "GET", undefined, scopedCache) : apiWithCache<PortalData>(requestPath!, scopedCache), { ...options, ...(section === "messages" ? { revalidateOnFocus: false, dedupingInterval: 60000, refreshInterval: 3600000, refreshWhenHidden: false } : {}), fallbackData: browserReady && key ? cachedApi<PortalData>(key, scopedCache) : undefined });
  if (!allowed) redirect("/dashboard");
  if (!validTarget && customers) return <div role="alert" className="workspace-message">Workspace not found.</div>;
  const initialData = browserReady ? data || (key ? cachedApi<PortalData>(key, scopedCache) : undefined) : undefined;
  const initialCustomers = browserReady ? customers || cachedApi<Customer[]>("customers", account.cache_scope) : undefined;
  const missingData = (needsData && !initialData) || (account.is_admin && !initialCustomers);
  if (missingData && (customersError || error)) return <div role="alert" className="workspace-message"><p>{(customersError || error).message}</p><button className="button" onClick={() => { void refreshCustomers(); void mutate(); }}>Try again</button></div>;
  if (missingData) return browserReady ? <WorkspaceSkeleton section={section} /> : null;
  const initial = initialData || { ...account, generatedAt: 0, agents: [], documents: [], products: [], calls: [], messages: [], appointments: [], orders: [], tickets: [], totals: { calls: 0, answered: 0, failed: 0, minutes: null, inbound_minutes: null, outbound_minutes: null, conversations: 0, confirmed_orders: 0, deflection_rate: 0 }, attention: { tickets: 0, orders: 0, appointments: 0 } };
  const analyticsCustomers = account.support_admin ? [{ id: account.customer_id, business_name: account.business_name } as Customer] : initialCustomers || [];
  return <Portal key={`${section}:${target}`} initial={initial} section={section} workspace={target} initialCustomers={analyticsCustomers} supportAdmin={account.support_admin} fullAdmin={account.full_admin} development={account.environment === "development"} />;
}
