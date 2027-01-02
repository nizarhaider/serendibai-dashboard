"use client";

import Card from "@mui/material/Card";
import { useState } from "react";
import useSWR from "swr";
import { infrastructureCategories, type InfrastructureEntry } from "@/lib/infrastructure-types";
import { api } from "./portal";

const currency = (value: number) => new Intl.NumberFormat("en-LK", { style: "currency", currency: "LKR" }).format(value);
const currentMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit" }).formatToParts(new Date()).filter(part => part.type === "year" || part.type === "month").map(part => part.value).join("-");

function CostRow({ category, month, entry, refresh }: { category: typeof infrastructureCategories[number]; month: string; entry?: InfrastructureEntry; refresh: () => Promise<unknown> }) {
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<InfrastructureEntry["status"]>("unknown");
  const [amount, setAmount] = useState("");
  const [currencyCode, setCurrency] = useState<"LKR" | "USD">("LKR");
  const [rate, setRate] = useState("");
  const [rateDate, setRateDate] = useState("");
  const [source, setSource] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const edit = () => {
    setStatus(entry?.status || "unknown");
    setAmount(entry?.amount == null ? "" : String(entry.amount));
    setCurrency(entry?.currency || "LKR");
    setRate(entry?.exchange_rate == null ? "" : String(entry.exchange_rate));
    setRateDate(entry?.rate_date || "");
    setSource(entry?.source || "");
    setError("");
    setEditing(true);
  };
  return <div className="infra-row">
    <div className="admin-row"><div className="admin-row-main"><strong>{category.label}</strong><small>{entry?.status || "Unknown"}{entry?.source ? ` · ${entry.source}` : ""}{entry?.updated_at ? ` · Updated ${new Date(entry.updated_at).toLocaleDateString("en-GB", { timeZone: "Asia/Colombo" })}` : ""}</small></div>
      <div className="admin-row-actions"><strong className="admin-price">{entry?.amount_lkr == null ? "Unknown" : currency(entry.amount_lkr)}</strong><button className="button" onClick={edit}>Edit</button></div>
    </div>
    {editing && <form className="infra-form" onSubmit={async event => {
      event.preventDefault();
      setSaving(true);
      setError("");
      try {
        await api("infrastructure-costs", "PUT", { month, category: category.id, status, amount: status === "unknown" ? null : Number(amount), currency: currencyCode, exchange_rate: currencyCode === "USD" && status !== "unknown" ? Number(rate) : null, rate_date: currencyCode === "USD" && status !== "unknown" ? rateDate : null, source });
        await refresh();
        setEditing(false);
      } catch (e) { setError((e as Error).message); }
      finally { setSaving(false); }
    }}>
      <label>Status<select value={status} onChange={event => setStatus(event.target.value as InfrastructureEntry["status"])}><option value="unknown">Unknown</option><option value="estimated">Estimated</option><option value="actual">Actual</option></select></label>
      {status !== "unknown" && <>
        <label>Amount<input type="number" min="0" step="0.0000000001" required value={amount} onChange={event => setAmount(event.target.value)} /></label>
        <label>Currency<select value={currencyCode} onChange={event => setCurrency(event.target.value as "LKR" | "USD")}><option>LKR</option><option>USD</option></select></label>
        {currencyCode === "USD" && <><label>LKR per USD<input type="number" min="0.000001" step="0.000001" required value={rate} onChange={event => setRate(event.target.value)} /></label><label>Rate date<input type="date" required value={rateDate} onChange={event => setRateDate(event.target.value)} /></label></>}
      </>}
      <label>Source or notes<input maxLength={500} required={status !== "unknown"} value={source} onChange={event => setSource(event.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      <div className="admin-row-actions"><button className="button primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button><button type="button" className="button" disabled={saving} onClick={() => setEditing(false)}>Cancel</button></div>
    </form>}
  </div>;
}

export function InfrastructureCosts({ onChange }: { onChange?: () => void }) {
  const [month, setMonth] = useState(currentMonth);
  const { data, error, isLoading, mutate } = useSWR<InfrastructureEntry[]>(month ? `infrastructure-costs?month=${month}` : null, path => api(path), { revalidateOnFocus: false, shouldRetryOnError: false });
  const known = data?.filter(row => row.amount_lkr != null) || [];
  const total = known.reduce((sum, row) => sum + (row.amount_lkr || 0), 0);
  return <Card component="section" className="panel admin-section admin-pricing">
    <div className="panel-heading"><div><h2>Infrastructure cost breakdown</h2><p>Monthly shared costs in LKR. Entries apply only to the selected billing month.</p></div></div>
    <label className="infra-month">Billing month<input type="month" required value={month} onChange={event => { if (event.target.value) setMonth(event.target.value); }} /></label>
    {error && <p role="alert">{error.message}</p>}
    {isLoading ? <p>Loading costs…</p> : data && infrastructureCategories.map(category => <CostRow key={`${month}-${category.id}`} category={category} month={month} entry={data.find(row => row.category === category.id)} refresh={async () => { await mutate(); onChange?.(); }} />)}
    {data && <div className="admin-row"><div className="admin-row-main"><strong>Monthly total</strong><small>{known.length} of {infrastructureCategories.length} categories priced{known.length < infrastructureCategories.length ? " · Partial total" : ""}</small></div><strong className="admin-price">{known.length ? currency(total) : "Unknown"}</strong></div>}
  </Card>;
}
