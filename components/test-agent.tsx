"use client";

import { useCallback, useEffect, useState } from "react";

type Option = { id: string; name: string; business_name: string };

export function TestAgent() {
  const [options, setOptions] = useState<Option[]>([]);
  const [selected, setSelected] = useState("");
  const [active, setActive] = useState("");
  const [message, setMessage] = useState("Loading test environment…");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    const response = await fetch("/api/admin/test-agent");
    if (!response.ok) throw new Error();
    const data = await response.json();
    setOptions(data.options); setSelected(data.selected); setActive(data.selected);
    return data.options.length;
  }, []);
  useEffect(() => { const timer = setTimeout(() => { void refresh().then(count => setMessage(count ? "" : "No assistants available.")).catch(() => setMessage("Test environment unavailable.")); }, 0); return () => clearTimeout(timer); }, [refresh]);
  const current = options.find(option => option.id === active);
  return <section className="panel admin-section"><h2>Test assistant</h2><p>Choose the assistant for the isolated WhatsApp test number.</p>{current && <p>Currently testing: {current.business_name} · {current.name}</p>}{options.length > 0 && <><select value={selected} disabled={busy} onChange={event => setSelected(event.target.value)}><option value="" disabled>Choose assistant</option>{options.map(option => <option key={option.id} value={option.id}>{option.business_name} · {option.name}</option>)}</select> <button className="button primary" disabled={!selected || busy} onClick={async () => { setBusy(true); setMessage("Refreshing test assistant…"); try { const response = await fetch("/api/admin/test-agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ agent_id: selected }) }); const data = await response.json(); await refresh(); setMessage(response.ok ? `Test assistant refreshed and selected.${data.unindexed ? ` ${data.unindexed} product images still need indexing for screenshot recognition.` : ""}` : "Could not refresh test assistant."); } catch { setActive(""); setMessage("Could not confirm the active test assistant. Reload to check its status."); } finally { setBusy(false); } }}>Switch</button></>}{message && <p role="status">{message}</p>}</section>;
}
