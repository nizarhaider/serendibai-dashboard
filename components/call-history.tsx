"use client";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { PhoneIncoming, Search } from "lucide-react";
import type { PortalData } from "@/lib/types";
import { Status } from "./portal";

export function CallHistory({ data }: { data: PortalData }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const calls = useMemo(() => data.calls.filter(call => `${call.customer_phone || ""} ${call.agent_name || ""} ${call.transcript || ""}`.toLowerCase().includes(query.toLowerCase())), [data.calls, query]);
  const active = calls.find(call => call.id === selected) || calls[0];
  const date = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "short" });

  return <div className="message-history">
    <div className="message-search"><div className="search-input"><Search size={16} /><Input aria-label="Search inbound calls" placeholder="Search number, agent or transcript…" value={query} onChange={event => setQuery(event.target.value)} /></div></div>
    <div className="message-inbox">
      <div className="message-contacts" aria-label="Inbound calls">
        {calls.length ? calls.map(call => <button type="button" className={`message-contact ${active?.id === call.id ? "selected" : ""}`} key={call.id} onClick={() => setSelected(call.id)}><strong>{call.customer_phone || "Number unavailable"}</strong><span>{date(call.created_at)} · {call.agent_name || "Voice agent"}</span><span>{call.transcript?.slice(0, 100) || "No transcript available"}</span></button>) : <p className="message-empty">{query ? "No matching calls" : "No inbound calls yet"}</p>}
      </div>
      <article className="message-conversation">
        {active ? <><header className="message-conversation-header"><div><h2>{active.customer_phone || "Number unavailable"}</h2><span className="message-manual-status">{date(active.created_at)} · {active.agent_name || "Voice agent"}{active.duration_seconds == null ? "" : ` · ${Math.floor(active.duration_seconds / 60)}m ${Math.round(active.duration_seconds % 60)}s`}</span></div><Status value={active.status} /></header><div className="message-thread call-transcript">{active.transcript || "No transcript is available for this call."}</div></> : <div className="message-empty"><PhoneIncoming size={24} /><p>Select a call to view its transcript.</p></div>}
      </article>
    </div>
    <div className="list-footer">{calls.length} recent calls loaded{data.totals.calls > data.calls.length ? ` of ${data.totals.calls} in this period. Only the latest 100 are available here.` : ""}</div>
  </div>;
}
