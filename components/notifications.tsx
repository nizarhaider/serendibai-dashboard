"use client";
import { useEffect, useState } from "react";
import { Card } from "@mui/material";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Switch } from "./ui/switch";
import { api } from "./portal";

type Settings = { order_enabled: boolean; email_enabled: boolean; email: string; whatsapp_enabled: boolean; whatsapp_phone: string };
export function Notifications({ email }: { email: string }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api("notifications").then(setSettings).catch((e: Error) => setError(e.message)); }, []);
  if (!settings) return <p role="status">{error || "Loading settings…"}</p>;
  const update = (values: Partial<Settings>) => { setSettings({ ...settings, ...values }); setSaved(false); };
  return <Card className="panel notification-settings">
    <h2>Notifications</h2><p>Choose what to receive and where to send it.</p>
    <label className="message-reply-toggle"><span>New orders</span><Switch aria-label="New orders" checked={settings.order_enabled} onCheckedChange={checked => update({order_enabled: checked})} /></label>
    <label className="message-reply-toggle"><span>Email</span><Switch aria-label="Email notifications" checked={settings.email_enabled} onCheckedChange={checked => update({email_enabled: checked})} /></label>
    {settings.email_enabled && <><label>Email address<select value={settings.email === email ? "account" : "other"} onChange={e => update({email: e.target.value === "account" ? email : ""})}><option value="account">Account email ({email})</option><option value="other">Different email</option></select></label>{settings.email !== email && <label>Different email<Input type="email" value={settings.email} onChange={e => update({email: e.target.value})} placeholder="you@example.com" /></label>}</>}
    <label className="message-reply-toggle"><span>WhatsApp</span><Switch aria-label="WhatsApp notifications" checked={settings.whatsapp_enabled} onCheckedChange={checked => update({whatsapp_enabled: checked})} /></label>
    {settings.whatsapp_enabled && <label>WhatsApp number<Input type="tel" value={settings.whatsapp_phone} onChange={e => update({whatsapp_phone: e.target.value})} placeholder="+94 77 123 4567" /><small>Notifications are sent from your connected WhatsApp number.</small></label>}
    <h3>Human handoff</h3><p>Create a label named Manual in WhatsApp Business, then apply it to chats where your team should reply.</p>
    {error && <p role="alert">{error}</p>}{saved && <p role="status">Settings saved.</p>}
    <Button className="button primary" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await api("notifications", "PUT", settings); setSaved(true); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>Save settings</Button>
  </Card>;
}
