"use client";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { PortalData } from "@/lib/types";

function photoCaption(body: string) {
  if (body === "[Photo attached]") return "";
  if (body.startsWith("[Photo attached;")) return body.match(/; customer text: ([\s\S]*)\]$/)?.[1] || "";
  return body;
}

function sentPhotos(body: string) {
  if (!body.startsWith("[Product photo sent;")) return [];
  const urls = body.match(/; image URLs: ([\s\S]*?)\]$/)?.[1] || "";
  return urls.split(", ").filter(url => {
    try { return new URL(url).protocol === "https:"; } catch { return false; }
  });
}

export function MessageHistory({ data, development = false, workspace = "" }: { data: PortalData; development?: boolean; workspace?: string }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [manualOverrides, setManualOverrides] = useState<Record<string, boolean>>({});
  const [manualStatus, setManualStatus] = useState<Record<string, "checking" | "ready" | "unavailable">>({});
  const [manualBusy, setManualBusy] = useState("");
  const [error, setError] = useState("");
  const conversations = useMemo(() => {
    const groups = new Map<string, PortalData["messages"]>();
    for (const message of data.messages || []) {
      const phone = message.contact_phone || message.display_phone || "";
      if (!phone) continue;
      const rows = groups.get(phone) || [];
      rows.push(message);
      groups.set(phone, rows);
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
  const active = conversations.find(item => item.phone === selected) ?? conversations[0];
  const manual = active ? manualOverrides[active.phone] ?? active.manual : false;

  const workspaceQuery = development && workspace ? `&workspace=${encodeURIComponent(workspace)}` : "";


  async function refreshManualStatus(phone: string) {
    setManualStatus(value => ({ ...value, [phone]: "checking" }));
    try {
      const response = await fetch(`/api/portal/manual-label-status?contact_phone=${encodeURIComponent(phone)}${workspaceQuery}`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not read the Manual label status.");
      setManualOverrides(value => ({ ...value, [phone]: result.manual }));
      setManualStatus(value => ({ ...value, [phone]: "ready" }));
    } catch {
      setManualStatus(value => ({ ...value, [phone]: "unavailable" }));
    }
  }

  async function toggleManual() {
    if (!active || manualBusy) return;
    const next = !manual;
    setManualBusy(active.phone);
    setError("");
    try {
      const response = await fetch(`/api/portal/message-threads?${workspaceQuery.slice(1)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contact_phone: active.phone, manual: next }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not update the Manual label.");
      setManualOverrides(value => ({ ...value, [active.phone]: next }));
      setManualStatus(value => ({ ...value, [active.phone]: "ready" }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the Manual label.");
      void refreshManualStatus(active.phone);
    } finally {
      setManualBusy("");
    }
  }

  return <div className="message-history">
    <div className="message-search"><Input aria-label="Search messages" placeholder="Search contact or message…" value={query} onChange={event => setQuery(event.target.value)} /></div>
    <div className="message-inbox">
      <div className="message-contacts" aria-label="Conversations">
        {conversations.length ? conversations.map(({ phone, label, latest, manual }) => <button type="button" className={`message-contact ${active?.phone === phone ? "selected" : ""}`} key={phone} onClick={() => { setSelected(phone); setError(""); void refreshManualStatus(phone); }}><strong>{label}{manual && <span className="message-manual-badge">Manual</span>}</strong><span>{latest.body}</span></button>) : <p className="message-empty">{query ? "No matching messages" : "No messages yet"}</p>}
      </div>
      <article className="message-conversation">
        {active ? <><header className="message-conversation-header"><div><h2>{active.label}</h2><span className="message-manual-status" role="status">{manualStatus[active.phone] === "checking" ? "Checking label status…" : manualStatus[active.phone] === "unavailable" ? "Label status unavailable" : `Manual label: ${manual ? "On" : "Off"}`}</span></div>{(development && data.is_admin && workspace || !data.read_only && !data.is_admin) && <Button variant="outline" size="sm" disabled={!!manualBusy || manualStatus[active.phone] === "checking"} onClick={() => void toggleManual()}>{manualBusy ? "Updating…" : manual ? "Remove Manual label" : "Add Manual label"}</Button>}</header>{error && <p className="message-thread-error" role="alert">{error}</p>}<div className="message-thread">{active.messages.map(message => <div className={`message-row ${message.direction}`} key={message.id}><div className="message-bubble">{message.has_image && <a href={`/api/portal/message-image/${message.id}${data.is_admin ? `?workspace=${message.customer_id}` : ""}`} target="_blank" rel="noreferrer"><img className="message-photo" loading="lazy" alt="WhatsApp photo" src={`/api/portal/message-image/${message.id}${data.is_admin ? `?workspace=${message.customer_id}` : ""}`} /></a>}{message.direction === "outbound" && sentPhotos(message.body).map(url => <a key={url} href={url} target="_blank" rel="noreferrer"><img className="message-photo" loading="lazy" alt="Sent product photo" src={url} /></a>)}{(message.has_image ? photoCaption(message.body) : message.body) && <p>{message.has_image ? photoCaption(message.body) : message.body}</p>}<div className="message-meta"><time>{new Date(message.created_at).toLocaleString("en-GB", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "short" })}</time></div></div></div>)}</div></> : <p className="message-empty">Select a contact to view the conversation.</p>}
      </article>
    </div>
  </div>;
}
