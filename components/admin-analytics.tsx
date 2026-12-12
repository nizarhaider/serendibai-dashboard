"use client";

import Card from "@mui/material/Card";
import { useState } from "react";
import useSWR from "swr";
import { BarChart3, Info, MessageSquareText, PackageCheck, PhoneOff, RefreshCw, TrendingUp } from "lucide-react";
import type { Customer } from "@/lib/types";
import { Button } from "./ui/button";
import { NativeSelect } from "./ui/native-select";
import { api } from "./portal";

type Totals = { calls: number; missed_calls: number; missed_calls_tracked: boolean; conversations: number; orders: number; deflection_rate: number | null };
type Trend = { day: string; calls: number; missed_calls: number; conversations: number; orders: number; deflection_rate: number | null };
type Breakdown = { id: string | null; name: string; calls: number; missed_calls: number; conversations: number; orders: number; deflection_rate: number | null };
type Report = { totals: Totals; trend: Trend[]; workspaces: Breakdown[]; agents: Breakdown[] };
const integer = (value: number) => new Intl.NumberFormat("en-US").format(value);
const rate = (value: number | null) => value == null ? "—" : `${value.toFixed(1)}%`;

function DeflectionChart({ rows }: { rows: Trend[] }) {
  const points = rows.flatMap((row, i) => row.deflection_rate == null ? [] : [{ x: 44 + (rows.length < 2 ? 0 : i * 700 / (rows.length - 1)), y: 24 + (100 - row.deflection_rate) * 1.82, row }]);
  if (!points.length) return <p className="analytics-empty">There are no incoming interactions in this period.</p>;
  const labels = [rows[0], rows[Math.floor((rows.length - 1) / 2)], rows.at(-1)].filter((row): row is Trend => !!row);
  return <figure className="analytics-chart" aria-label="Deflection rate over time">
    <svg viewBox="0 0 780 250" role="img" aria-label="Daily deflection rate from zero to one hundred percent">
      {[0, 50, 100].map(value => <g key={value}><line x1="44" x2="750" y1={24 + (100 - value) * 1.82} y2={24 + (100 - value) * 1.82} /><text x="35" y={28 + (100 - value) * 1.82} textAnchor="end">{value}%</text></g>)}
      <polyline className="analytics-rate-line" points={points.map(point => `${point.x},${point.y}`).join(" ")} />
      {points.map(point => <circle key={point.row.day} cx={point.x} cy={point.y} r="3"><title>{point.row.day}: {rate(point.row.deflection_rate)}</title></circle>)}
      {labels.map((row, i) => <text key={`${row.day}-${i}`} className="analytics-axis-label" x={44 + (rows.length < 2 ? 0 : [0, Math.floor((rows.length - 1) / 2), rows.length - 1][i] * 700 / (rows.length - 1))} y="239" textAnchor={i === 0 ? "start" : i === labels.length - 1 ? "end" : "middle"}>{row.day.slice(5)}</text>)}
    </svg>
  </figure>;
}

function ActivityChart({ rows }: { rows: Trend[] }) {
  const maximum = Math.max(1, ...rows.flatMap(row => [row.calls, row.conversations, row.orders]));
  const step = 700 / Math.max(1, rows.length);
  const bar = Math.min(7, step * 0.19);
  const labels = [rows[0], rows[Math.floor((rows.length - 1) / 2)], rows.at(-1)].filter((row): row is Trend => !!row);
  const series = [{ key: "calls", color: "var(--portal-accent)", label: "Calls" }, { key: "conversations", color: "var(--analytics-blue)", label: "Conversations" }, { key: "orders", color: "var(--analytics-gold)", label: "Orders" }] as const;
  return <figure className="analytics-chart" aria-label="Calls, conversations, and orders by day">
    <svg viewBox="0 0 780 250" role="img" aria-label="Daily counts for calls, conversations, and orders">
      {[0, maximum].map(value => <g key={value}><line x1="44" x2="750" y1={200 - value / maximum * 170} y2={200 - value / maximum * 170} /><text x="35" y={204 - value / maximum * 170} textAnchor="end">{integer(value)}</text></g>)}
      {rows.map((row, i) => <g key={row.day}>{series.map((item, j) => {
        const value = row[item.key];
        const height = value / maximum * 170;
        const x = 44 + i * step + step / 2 + (j - 1) * (bar + 1) - bar / 2;
        return <rect key={item.key} x={x} y={200 - height} width={bar} height={height} rx="1" fill={item.color}><title>{row.day} · {item.label}: {value}</title></rect>;
      })}</g>)}
      {labels.map((row, i) => <text key={`${row.day}-${i}`} className="analytics-axis-label" x={44 + [0, Math.floor((rows.length - 1) / 2), rows.length - 1][i] * step + step / 2} y="239" textAnchor={i === 0 ? "start" : i === labels.length - 1 ? "end" : "middle"}>{row.day.slice(5)}</text>)}
    </svg>
  </figure>;
}

export function AdminAnalytics({ customers, initialWorkspace = "" }: { customers: Customer[]; initialWorkspace?: string }) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [days, setDays] = useState(30);
  const params = new URLSearchParams({ days: String(days) });
  if (workspace) params.set("workspace", workspace);
  const key = `analytics?${params}`;
  const { data: report, error, isLoading, isValidating, mutate } = useSWR<Report>(key, path => api(path) as Promise<Report>, { revalidateOnFocus: true, shouldRetryOnError: false });
  const busy = isLoading || isValidating;
  const totals = report?.totals;
  const breakdown = workspace ? report?.agents || [] : report?.workspaces || [];
  const rows = [...breakdown].sort((a, b) => (b.calls + b.conversations) - (a.calls + a.conversations));
  const cards = [
    { label: "Missed calls", value: totals?.missed_calls_tracked ? integer(totals.missed_calls) : "Not tracked", detail: totals?.missed_calls_tracked ? "Recorded missed-call statuses" : "The call service does not save unanswered calls yet", icon: PhoneOff, tone: "rose" },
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
    {totals && !totals.missed_calls_tracked && <div className="analytics-note"><Info size={17} /><p><strong>Missed-call reporting isn’t available yet.</strong> The current call runtime saves a call after it connects, so no recorded missed-call event does not mean no calls were missed.</p></div>}
    <div className="analytics-chart-grid">
      <Card component="section" className="analytics-panel"><div className="analytics-panel-heading"><div><h2>Deflection over time</h2><p>100% × (1 − orders ÷ incoming interactions)</p></div></div><DeflectionChart rows={report?.trend || []} /></Card>
      <Card component="section" className="analytics-panel"><div className="analytics-panel-heading"><div><h2>Daily activity</h2><p>Inbound calls, conversation starts and orders</p></div></div><div className="analytics-legend">{[{ label: "Inbound calls", color: "var(--portal-accent)" }, { label: "Conversations", color: "var(--analytics-blue)" }, { label: "Orders", color: "var(--analytics-gold)" }].map(item => <span key={item.label}><i style={{ background: item.color }} />{item.label}</span>)}</div><ActivityChart rows={report?.trend || []} /></Card>
    </div>
    <Card component="section" className="analytics-panel analytics-breakdown">
      <div className="analytics-panel-heading"><div><h2>{workspace ? "Agent breakdown" : "Workspace breakdown"}</h2><p>{workspace ? "Compare activity across this workspace’s agents." : "Compare customer activity over the selected period."}</p></div><BarChart3 size={20} /></div>
      {rows.length ? <div className="analytics-table-wrap"><table><thead><tr><th>{workspace ? "Agent" : "Workspace"}</th><th>Inbound calls</th><th>Missed calls</th><th>Conversations</th><th>Orders</th><th>Deflection</th></tr></thead><tbody>{rows.map((row, i) => <tr key={row.id || `${row.name}-${i}`}><td data-label={workspace ? "Agent" : "Workspace"}>{row.name}</td><td data-label="Inbound calls">{integer(row.calls)}</td><td data-label="Missed calls">{totals?.missed_calls_tracked ? integer(row.missed_calls) : "—"}</td><td data-label="Conversations">{integer(row.conversations)}</td><td data-label="Orders">{integer(row.orders)}</td><td data-label="Deflection">{rate(row.deflection_rate)}</td></tr>)}</tbody></table></div> : <p className="analytics-empty">No activity found for this selection.</p>}
      <p className="analytics-footnote">Conversation starts count each distinct valid phone once in the selected period. Orders marked as test, cancelled orders, and the internal test contacts are excluded. Deflection is the agreed proxy measure; it does not directly measure human handoffs.</p>
    </Card>
  </div>;
}
