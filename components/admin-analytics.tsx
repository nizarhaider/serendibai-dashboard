"use client";

import Card from "@mui/material/Card";
import { useState } from "react";
import useSWR from "swr";
import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BarChart3, MessageSquareText, PackageCheck, PhoneIncoming, RefreshCw, TrendingUp } from "lucide-react";
import type { Customer } from "@/lib/types";
import { Button } from "./ui/button";
import { NativeSelect } from "./ui/native-select";
import { api } from "./portal";

type Totals = { calls: number; conversations: number; orders: number; deflection_rate: number | null };
type Trend = { day: string; calls: number; conversations: number; orders: number; deflection_rate: number | null };
type Breakdown = { id: string | null; name: string; calls: number; conversations: number; orders: number; deflection_rate: number | null };
type Report = { totals: Totals; trend: Trend[]; workspaces: Breakdown[]; agents: Breakdown[] };
const integer = (value: number) => new Intl.NumberFormat("en-US").format(value);
const rate = (value: number | null) => value == null ? "—" : `${value.toFixed(1)}%`;
const dayLabel = (day: string) => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
};
const tooltipStyle = { backgroundColor: "var(--portal-surface)", borderColor: "var(--portal-border)", borderRadius: 8, color: "var(--portal-text)" };
const axisTick = { fill: "var(--portal-muted)", fontSize: 12 };

function DeflectionChart({ rows }: { rows: Trend[] }) {
  if (!rows.some(row => row.deflection_rate != null)) return <p className="analytics-empty">No daily deflection data for this period.</p>;
  return <div className="analytics-chart" role="img" aria-label="Daily deflection rate from zero to one hundred percent">
    <ResponsiveContainer width="100%" height={300}>
      <LineChart data={rows} margin={{ top: 18, right: 16, left: 4, bottom: 4 }}>
        <CartesianGrid vertical={false} stroke="var(--portal-border)" strokeDasharray="4 4" />
        <XAxis dataKey="day" tickFormatter={dayLabel} tick={axisTick} tickMargin={12} minTickGap={12} axisLine={false} tickLine={false} />
        <YAxis domain={[0, 100]} tickFormatter={(value: number) => `${value}%`} tick={axisTick} width={48} axisLine={false} tickLine={false} />
        <Tooltip labelFormatter={value => dayLabel(String(value))} formatter={(value, name) => [`${Number(value).toFixed(1)}%`, name]} contentStyle={tooltipStyle} />
        <Line type="monotone" dataKey="deflection_rate" name="Deflection rate" stroke="var(--portal-accent)" strokeWidth={3} connectNulls={false} dot={{ r: 4, fill: "var(--portal-accent)" }} activeDot={{ r: 6 }} />
      </LineChart>
    </ResponsiveContainer>
  </div>;
}

function ActivityChart({ rows }: { rows: Trend[] }) {
  return <div className="analytics-chart" role="img" aria-label="Daily counts for inbound calls, conversations, and orders">
    <ResponsiveContainer width="100%" height={300}>
      <BarChart data={rows} margin={{ top: 24, right: 12, left: 4, bottom: 4 }} barCategoryGap="22%" barGap={4}>
        <CartesianGrid vertical={false} stroke="var(--portal-border)" strokeDasharray="4 4" />
        <XAxis dataKey="day" tickFormatter={dayLabel} tick={axisTick} tickMargin={12} minTickGap={12} axisLine={false} tickLine={false} />
        <YAxis allowDecimals={false} tick={axisTick} width={40} axisLine={false} tickLine={false} />
        <Tooltip labelFormatter={value => dayLabel(String(value))} formatter={(value, name) => [integer(Number(value)), name]} contentStyle={tooltipStyle} />
        <Bar dataKey="calls" name="Inbound calls" fill="var(--portal-accent)" radius={[4, 4, 0, 0]} maxBarSize={36}>
          {rows.length <= 14 && <LabelList dataKey="calls" position="top" fill="var(--portal-text)" fontSize={12} formatter={value => value ? value : ""} />}
        </Bar>
        <Bar dataKey="conversations" name="Conversations" fill="var(--analytics-blue)" radius={[4, 4, 0, 0]} maxBarSize={36}>
          {rows.length <= 14 && <LabelList dataKey="conversations" position="top" fill="var(--portal-text)" fontSize={12} formatter={value => value ? value : ""} />}
        </Bar>
        <Bar dataKey="orders" name="Orders" fill="var(--analytics-gold)" radius={[4, 4, 0, 0]} maxBarSize={36}>
          {rows.length <= 14 && <LabelList dataKey="orders" position="top" fill="var(--portal-text)" fontSize={12} formatter={value => value ? value : ""} />}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  </div>;
}

export function AdminAnalytics({ customers, initialWorkspace = "" }: { customers: Customer[]; initialWorkspace?: string }) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [days, setDays] = useState(7);
  const params = new URLSearchParams({ days: String(days) });
  if (workspace) params.set("workspace", workspace);
  const key = `analytics?${params}`;
  const { data: report, error, isLoading, isValidating, mutate } = useSWR<Report>(key, path => api(path) as Promise<Report>, { revalidateOnFocus: true, shouldRetryOnError: false });
  const busy = isLoading || isValidating;
  const totals = report?.totals;
  const breakdown = workspace ? report?.agents || [] : report?.workspaces || [];
  const rows = [...breakdown].sort((a, b) => (b.calls + b.conversations) - (a.calls + a.conversations));
  const cards = [
    { label: "Inbound calls", value: totals ? integer(totals.calls) : "—", detail: "Calls received", icon: PhoneIncoming, tone: "green" },
    { label: "Conversations started", value: totals ? integer(totals.conversations) : "—", detail: "Distinct inbound phone numbers", icon: MessageSquareText, tone: "blue" },
    { label: "Orders placed", value: totals ? integer(totals.orders) : "—", detail: "Non-cancelled, non-test orders", icon: PackageCheck, tone: "gold" },
    { label: "Deflection rate", value: totals ? rate(totals.deflection_rate) : "—", detail: "Incoming interactions not converted to orders", icon: TrendingUp, tone: "green" },
  ];
  return <div className="admin-analytics">
    <div className="analytics-filters">
      <label>Workspace<NativeSelect aria-label="Filter analytics by workspace" value={workspace} onChange={event => setWorkspace(event.target.value)}><option value="">All workspaces</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.business_name}</option>)}</NativeSelect></label>
      <label>Date range<NativeSelect aria-label="Analytics date range" value={days} onChange={event => setDays(Number(event.target.value))}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></NativeSelect></label>
      <Button variant="outline" className="analytics-refresh" disabled={busy} onClick={() => void mutate()}><RefreshCw size={15} className={busy ? "spin" : ""} />{busy ? "Loading…" : "Refresh"}</Button>
    </div>
    {error && <div className="analytics-error" role="alert">{error.message}</div>}
    <div className="analytics-summary" aria-busy={busy}>{cards.map(({ label, value, detail, icon: Icon, tone }) => <Card className="analytics-stat" key={label}><span className={`analytics-icon ${tone}`}><Icon size={18} /></span><span className="analytics-label">{label}</span><strong>{value}</strong><small>{detail}</small></Card>)}</div>
    {report && !totals && <div className="analytics-error" role="alert">Analytics returned incomplete data. Refresh to try again.</div>}
    <div className="analytics-chart-grid">
      <Card component="section" className="analytics-panel"><div className="analytics-panel-heading"><div><h2>Daily deflection rate</h2><p>Daily rate based on incoming interactions and orders</p></div></div><DeflectionChart rows={report?.trend || []} /></Card>
      <Card component="section" className="analytics-panel"><div className="analytics-panel-heading"><div><h2>Daily activity</h2><p>Inbound calls, conversations and orders</p></div></div><div className="analytics-legend">{[{ label: "Inbound calls", color: "var(--portal-accent)" }, { label: "Conversations", color: "var(--analytics-blue)" }, { label: "Orders", color: "var(--analytics-gold)" }].map(item => <span key={item.label}><i style={{ background: item.color }} />{item.label}</span>)}</div><ActivityChart rows={report?.trend || []} /></Card>
    </div>
    <Card component="section" className="analytics-panel analytics-breakdown">
      <div className="analytics-panel-heading"><div><h2>{workspace ? "Agent breakdown" : "Workspace breakdown"}</h2><p>{workspace ? "Compare activity across this workspace’s agents." : "Compare customer activity over the selected period."}</p></div><BarChart3 size={20} /></div>
      {rows.length ? <div className="analytics-table-wrap"><table><thead><tr><th>{workspace ? "Agent" : "Workspace"}</th><th>Inbound calls</th><th>Conversations</th><th>Orders</th><th>Deflection</th></tr></thead><tbody>{rows.map(row => <tr key={row.id || row.name}><td data-label={workspace ? "Agent" : "Workspace"}>{row.name}</td><td data-label="Inbound calls">{integer(row.calls)}</td><td data-label="Conversations">{integer(row.conversations)}</td><td data-label="Orders">{integer(row.orders)}</td><td data-label="Deflection">{rate(row.deflection_rate)}</td></tr>)}</tbody></table></div> : <p className="analytics-empty">No activity found for this selection.</p>}
      <p className="analytics-footnote">Conversation starts count each distinct valid phone once in the selected period. Orders marked as test, cancelled orders, and the internal test contacts are excluded. Deflection is the agreed proxy measure; it does not directly measure human handoffs.</p>
    </Card>
  </div>;
}
