"use client";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { PortalData } from "@/lib/types";

export function MessageHistory({ data }: { data: PortalData }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [manualOverrides, setManualOverrides] = useState<Record<string, boolean>>({});
  const [manualBusy, setManualBusy] = useState("");
  const [error, setError] = useState("");
  const conversations = useMemo(() => {
    const groups = new Map<string, PortalData["messages"]>();
    for (const message of data.messages || []) {
      const rows = groups.get(message.contact_phone) || [];
      rows.push(message);
      groups.set(message.contact_phone, rows);
    }
    return [...groups.entries()].map(([phone, messages]) => ({
      phone,
      label: messages.find(message => message.display_phone)?.display_phone || (phone.length > 13 ? "WhatsApp contact" : phone),
      latest: messages[0],
      manual: manualOverrides[phone] ?? messages[0].manual,
      messages: [...messages].reverse(),
    })).filter(({ phone, label, messages, manual }) =>
      `${phone} ${label} ${manual ? "manual" : ""} ${messages.map(item => item.body).join(" ")}`.toLowerCase().includes(query.toLowerCase()),
    ).sort((a, b) => b.latest.created_at.localeCompare(a.latest.created_at));
  }, [data.messages, manualOverrides, query]);
  const active = conversations.find(item => item.phone === selected);
  const manual = active ? manualOverrides[active.phone] ?? active.manual : false;

  async function toggleManual() {
    if (!active || manualBusy) return;
    const next = !manual;
    setManualBusy(active.phone);
    setError("");
    try {
      const response = await fetch("/api/portal/message-threads", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contact_phone: active.phone, manual: next }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not update the Manual label.");
      setManualOverrides(value => ({ ...value, [active.phone]: next }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the Manual label.");
    } finally {
      setManualBusy("");
    }
  }

  return <div className="message-history">
    <div className="message-search"><Input aria-label="Search messages" placeholder="Search contact or message…" value={query} onChange={event => setQuery(event.target.value)} /></div>
    <div className="message-inbox">
      <div className="message-contacts" aria-label="Conversations">
        {conversations.length ? conversations.map(({ phone, label, latest, manual }) => <button type="button" className={`message-contact ${active?.phone === phone ? "selected" : ""}`} key={phone} onClick={() => { setSelected(phone); setError(""); }}><strong>{label}{manual && <span className="message-manual-badge">Manual</span>}</strong><span>{latest.body}</span></button>) : <p className="message-empty">{query ? "No matching messages" : "No messages yet"}</p>}
      </div>
      <article className="message-conversation">
        {active ? <><header className="message-conversation-header"><h2>{active.label}{manual && <span className="message-manual-badge">Manual</span>}</h2>{!data.read_only && !data.is_admin && <Button variant="outline" size="sm" disabled={!!manualBusy} onClick={() => void toggleManual()}>{manualBusy ? "Updating…" : manual ? "Remove Manual label" : "Add Manual label"}</Button>}</header>{error && <p className="message-thread-error" role="alert">{error}</p>}<div className="message-thread">{active.messages.map(message => <div className={`message-row ${message.direction}`} key={message.id}><div className="message-bubble"><p>{message.body}</p><div className="message-meta"><time>{new Date(message.created_at).toLocaleString("en-GB", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "short" })}</time></div></div></div>)}</div></> : <p className="message-empty">Select a contact to view the conversation.</p>}
      </article>
    </div>
  </div>;
}
