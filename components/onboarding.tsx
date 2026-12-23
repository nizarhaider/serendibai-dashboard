"use client";
import { Card, Step, StepLabel, Stepper } from "@mui/material";

import { useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, AudioLines, Check, LoaderCircle, Plus, Trash2 } from "lucide-react";
import type { Agent } from "@/lib/types";
import { api, apiWithCache, cachedApi } from "./portal";
import { Button } from "./ui/button";
import { NativeSelect } from "./ui/native-select";
import { Switch } from "./ui/switch";

type Connection = { id: string; agent_id: string; phone: string; enabled: boolean; status: string; qr?: string | null; qr_expires_at?: string | null; error?: string; voice_enabled: boolean; message_replies_enabled: boolean; message_reply_instructions: string };
const steps = ["Choose assistant", "Prepare phone", "Scan QR code", "Finish setup"];

function Setup({ agents, businessName, standalone, onDone, initial }: { agents: Agent[]; businessName?: string; standalone?: boolean; onDone?: () => void; initial?: Connection }) {
  const [agent, setAgent] = useState(initial?.agent_id || agents[0]?.id || "");
  const [link, setLink] = useState<Connection | null>(initial || null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refreshedQr = useRef("");
  const refresh = useCallback(async () => {
    try {
      const links: Connection[] = await api("onboarding");
      setLink(current => current ? links.find(item => item.id === current.id) || null : standalone ? links.find(item => item.status !== "connected") || links[0] || null : null);
    } catch (e) { setError((e as Error).message); }
  }, [standalone]);
  useEffect(() => { const initial = setTimeout(refresh, 0); const timer = setInterval(refresh, 3600000); return () => { clearTimeout(initial); clearInterval(timer); }; }, [refresh]);
  const start = useCallback(async (refreshQr = false) => {
    setBusy(true); setError("");
    try {
      const result = await api("onboarding", "POST", { agent_id: agent, ...(link ? { id: link.id } : {}), ...(refreshQr ? { refresh: true } : {}) });
      const links: Connection[] = await api("onboarding");
      setLink(links.find(item => item.id === result.id) || null);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }, [agent, link]);
  useEffect(() => {
    const expiry = link?.qr_expires_at;
    if (!link || link.status !== "pairing" || link.qr || !expiry || Date.parse(expiry) > Date.now() || refreshedQr.current === expiry) return;
    refreshedQr.current = expiry;
    void start(true);
  }, [link, start]);
  async function discard() {
    if (link && link.status !== "connected") {
      try { await api(`connections/${link.id}`, "DELETE"); } catch (e) { setError((e as Error).message); return; }
    }
    setLink(null); setError(""); onDone?.();
  }
  useEffect(() => {
    if (standalone || !link || link.status === "connected") return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    const discardOnLeave = () => { void fetch(`/api/portal/connections/${link.id}`, { method: "DELETE", keepalive: true }); };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("pagehide", discardOnLeave);
    return () => { window.removeEventListener("beforeunload", warn); window.removeEventListener("pagehide", discardOnLeave); };
  }, [link, standalone]);
  const activeStep = link?.status === "connected" ? 4 : link?.qr ? 3 : link ? 2 : 1;
  const setup = <>
    <Stepper activeStep={activeStep - 1} alternativeLabel className="setup-stepper" aria-label="WhatsApp setup progress">{steps.map(label => <Step key={label}><StepLabel>{label}</StepLabel></Step>)}</Stepper>
    <div className="setup-content-grid"><Card component="section" className="setup-action-card">
      {activeStep === 1 && <><span className="setup-stage-label">STEP 1</span><h2>Choose your assistant</h2><label className="setup-select-label">Voice assistant<NativeSelect value={agent} onChange={event => setAgent(event.target.value)}>{agents.filter(item => item.status !== "archived").map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</NativeSelect></label><Button className="button primary setup-primary" disabled={busy || !agent} onClick={() => start()}>Continue <ArrowRight size={17} /></Button></>}
      {(activeStep === 2 || activeStep === 3) && <><span className="setup-stage-label">STEP {activeStep}</span><h2>{activeStep === 2 ? "Open WhatsApp Business" : "Scan the QR code"}</h2><p>On your phone, open WhatsApp Business → Linked devices → Link a device.</p>{link?.qr ? <div className="setup-qr-frame"><Image unoptimized src={`data:image/png;base64,${link.qr}`} alt="WhatsApp pairing QR code" width={232} height={232} /></div> : link?.status === "pairing" ? <><p>{busy ? "Generating a new QR code…" : "The QR code expired."}</p><Button className="button primary setup-primary" disabled={busy} onClick={() => start(true)}>Generate a new QR code</Button></> : link?.status === "error" ? <Button className="button primary setup-primary" disabled={busy} onClick={() => start(true)}>Try again</Button> : <div className="setup-waiting"><LoaderCircle size={17} /> Preparing QR code…</div>}</>}
      {activeStep === 4 && <div className="setup-success"><span className="setup-success-icon"><Check size={28} /></span><span className="setup-stage-label">STEP 4 · COMPLETE</span><h2>WhatsApp connected</h2><p>{link?.phone ? `+${link.phone}` : "Your number is ready."}</p>{standalone ? <Link className="button primary setup-primary" href="/dashboard">Open workspace <ArrowRight size={17} /></Link> : <Button className="button primary setup-primary" onClick={onDone}>Done</Button>}</div>}
      {(error || link?.error) && <div className="setup-alert" role="alert">{error || link?.error}</div>}
      {!standalone && activeStep !== 4 && <div className="setup-back"><small>Leaving now discards this setup.</small><Button variant="outline" onClick={discard}>Cancel setup</Button></div>}
    </Card></div>
  </>;
  if (!standalone) return <section className="onboarding-inline">{setup}</section>;
  return <main className="setup-page"><header className="setup-header"><Link className="setup-brand" href="/"><span className="setup-brand-icon"><AudioLines size={20} /></span>Serendib<span>AI</span></Link><span className="setup-header-label">Onboarding</span></header><section className="setup-main"><div className="setup-heading"><span className="setup-eyebrow">WELCOME TO {businessName?.toUpperCase() || "SERENDIBAI"}</span><h1>Connect WhatsApp</h1></div>{setup}</section></main>;
}

export function Onboarding({ agents, businessName }: { agents: Agent[]; businessName?: string; standalone?: boolean }) { return <Setup agents={agents} businessName={businessName} standalone />; }

export function Connections({ agents, cacheScope, workspace, development = false }: { agents: Agent[]; cacheScope: string; workspace: string; development?: boolean }) {
  const path = `connections?workspace=${encodeURIComponent(workspace)}`;
  const { data: links = [], error: loadError, isLoading, mutate } = useSWR<Connection[]>(path, value => apiWithCache<Connection[]>(value, cacheScope), { fallbackData: cachedApi<Connection[]>(path, cacheScope), revalidateIfStale: false, revalidateOnMount: true, shouldRetryOnError: false });
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<Connection>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const cleaned = useState(() => new Set<string>())[0];
  useEffect(() => {
    const stale = links.filter(link => link.enabled && !link.phone && link.status !== "connected" && !cleaned.has(link.id));
    if (development || !stale.length) return;
    stale.forEach(link => cleaned.add(link.id));
    void Promise.all(stale.map(link => api(`connections/${link.id}?workspace=${encodeURIComponent(workspace)}`, "DELETE")))
      .then(() => mutate())
      .catch(e => setError((e as Error).message));
  }, [links, cleaned, mutate, development, workspace]);
  const refresh = useCallback(async () => { try { await mutate(); } catch (e) { setError((e as Error).message); } }, [mutate]);
  async function change(id: string, values: Partial<Connection>) {
    setBusy(id); setError("");
    try { await api(`connections/${id}?workspace=${encodeURIComponent(workspace)}`, "PATCH", values); await refresh(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  }
  async function remove(link: Connection) {
    if (!window.confirm(`Delete ${link.phone ? `+${link.phone}` : "this connection"} and unlink it from WhatsApp?`)) return;
    setBusy(link.id); setError("");
    try { await api(`connections/${link.id}?workspace=${encodeURIComponent(workspace)}`, "DELETE"); await refresh(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  }
  if (adding) return <Setup agents={agents} initial={selected} onDone={() => { setAdding(false); setSelected(undefined); void refresh(); }} />;
  return <section className="connections"><div className="connections-header"><h2>WhatsApp numbers</h2>{!development && <Button className="button primary" onClick={() => { setSelected(undefined); setAdding(true); }}><Plus size={16} /> Add number</Button>}</div>{development && <p>Development uses the shared test number. Configure the agent and reply settings here; number linking is managed once for the Development branch.</p>}{(error || loadError) && <div className="setup-alert" role="alert">{error || loadError.message}</div>}{isLoading ? <p>Loading connections…</p> : !links.length && !loadError && <p>No numbers connected.</p>}{links.map(link => <div className="connection" key={link.id}><div className="connection-heading"><div><strong>{link.phone ? `+${link.phone}` : "WhatsApp connection"}</strong><small>{link.status}</small>{!development && link.status !== "connected" && <Button variant="ghost" className="setup-cancel" onClick={() => { setSelected(link); setAdding(true); }}>Continue setup</Button>}</div>{!development && <Button variant="ghost" className="icon-button" disabled={!!busy} aria-label="Delete connection" onClick={() => remove(link)}><Trash2 size={17} /></Button>}</div><label className="message-reply-toggle"><span>Answer calls</span><Switch aria-label="Answer calls" checked={link.voice_enabled} disabled={!!busy} onCheckedChange={checked => change(link.id, { voice_enabled: checked })} /></label><label className="message-reply-toggle"><span>Reply to messages</span><Switch aria-label="Reply to messages" checked={link.message_replies_enabled} disabled={!!busy} onCheckedChange={checked => change(link.id, { message_replies_enabled: checked })} /></label></div>)}</section>;
}
