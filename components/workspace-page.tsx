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
  const { data: customers, error: customersError, mutate: refreshCustomers } = useSWR<Customer[]>(account.is_admin && allowed ? "customers" : null, path => apiWithCache<Customer[]>(path, account.cache_scope), { ...options, fallbackData: browserReady ? cachedApi<Customer[]>("customers", account.cache_scope) : undefined });
  const target = account.is_admin && section === "agents" ? workspace || customers?.[0]?.id || "" : account.is_admin && section === "dashboard" ? workspace : "";
  const validTarget = !target || customers?.some(customer => customer.id === target);
  const needsData = section !== "outbound" && section !== "admin" && section !== "analytics" && !(account.is_admin && section === "dashboard" && !target);
  const key = needsData && allowed && (!account.is_admin || customers) && validTarget ? `data?section=${section}${target && ["agents", "dashboard"].includes(section) ? `&workspace=${encodeURIComponent(target)}` : ""}` : null;
  const { data, error, mutate } = useSWR<PortalData>(key, path => section === "messages" ? api(path, "GET", undefined, account.cache_scope) : apiWithCache<PortalData>(path, account.cache_scope), { ...options, ...(section === "messages" ? { dedupingInterval: 5000, refreshInterval: 10000 } : {}), fallbackData: browserReady && key ? cachedApi<PortalData>(key, account.cache_scope) : undefined });
  if (!allowed) redirect("/dashboard");
  if (!validTarget && customers) return <div role="alert" className="workspace-message">Workspace not found.</div>;
  const initialData = browserReady ? data || (key ? cachedApi<PortalData>(key, account.cache_scope) : undefined) : undefined;
  const initialCustomers = browserReady ? customers || cachedApi<Customer[]>("customers", account.cache_scope) : undefined;
  const missingData = (needsData && !initialData) || (account.is_admin && !initialCustomers);
  if (missingData && (customersError || error)) return <div role="alert" className="workspace-message"><p>{(customersError || error).message}</p><button className="button" onClick={() => { void refreshCustomers(); void mutate(); }}>Try again</button></div>;
  if (missingData) return browserReady ? <WorkspaceSkeleton section={section} /> : null;
  const initial = initialData || { ...account, generatedAt: 0, agents: [], documents: [], products: [], calls: [], messages: [], appointments: [], orders: [], tickets: [], totals: { calls: 0, answered: 0, failed: 0, minutes: null, inbound_minutes: null, outbound_minutes: null, conversations: 0, confirmed_orders: 0, deflection_rate: 0 }, attention: { tickets: 0, orders: 0, appointments: 0 } };
  const analyticsCustomers = account.support_admin ? [{ id: account.customer_id, business_name: account.business_name } as Customer] : initialCustomers || [];
  return <Portal key={`${section}:${target}`} initial={initial} section={section} workspace={target} initialCustomers={analyticsCustomers} supportAdmin={account.support_admin} />;
}
