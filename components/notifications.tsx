"use client";
import { useEffect, useState } from "react";
import { Card } from "@mui/material";
import { isValidPhoneNumber, parsePhoneNumberFromString } from "libphonenumber-js/max";
import { z } from "zod";
import { Trash2 } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { Switch } from "./ui/switch";
import { api } from "./portal";

type Settings = { order_enabled: boolean; appointment_enabled: boolean; emails: string[]; whatsapp_numbers: string[]; bank_transfer_details: string; workspace_email: string };
export function Notifications() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api("notifications").then(setSettings).catch((e: Error) => setError(e.message)); }, []);
  if (!settings) return <p role="status">{error || "Loading settings…"}</p>;
  const update = (values: Partial<Settings>) => { setSettings({ ...settings, ...values }); setSaved(false); setError(""); };
  function addEmail(value: string) {
    const address = value.trim().toLowerCase();
    if (!z.email().safeParse(address).success) { setError("Enter a valid email address."); return; }
    update({ emails: [...new Set([...settings!.emails, address])] }); setEmail("");
  }
  function addPhone() {
    if (!isValidPhoneNumber(phone, "LK")) { setError("Enter a valid WhatsApp number."); return; }
    const number = parsePhoneNumberFromString(phone, "LK")!.number;
    update({ whatsapp_numbers: [...new Set([...settings!.whatsapp_numbers, number])] }); setPhone("");
  }
  return <Card className="panel notification-settings">
    <h2>Notifications</h2><p>Choose what to receive and where to send it.</p>
    <label className="message-reply-toggle"><span>New orders</span><Switch aria-label="New orders" checked={settings.order_enabled} onCheckedChange={checked => update({order_enabled: checked})} /></label>
    <label className="message-reply-toggle"><span>New appointments</span><Switch aria-label="New appointments" checked={settings.appointment_enabled} onCheckedChange={checked => update({appointment_enabled: checked})} /></label>
    <div className="notification-section"><h3>Bank transfer details</h3><small>Shared with customers who choose bank transfer. Leave blank until configured.</small>
      <Textarea aria-label="Bank transfer details" rows={4} maxLength={2000} value={settings.bank_transfer_details} onChange={e => update({bank_transfer_details: e.target.value})} placeholder="Bank, account name, account number, branch" />
    </div>
    {(settings.order_enabled || settings.appointment_enabled) && <>
      <div className="notification-section"><h3>Email addresses</h3>
        {settings.workspace_email && !settings.emails.includes(settings.workspace_email.toLowerCase()) && <Button variant="outline" className="button" onClick={() => addEmail(settings.workspace_email)}>Add workspace email ({settings.workspace_email})</Button>}
        <div className="notification-add"><Input aria-label="Email address" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" /><Button variant="outline" className="button" onClick={() => addEmail(email)}>Add</Button></div>
        {settings.emails.map(value => <div className="notification-recipient" key={value}><span>{value}</span><Button variant="ghost" className="icon-button" aria-label={`Remove ${value}`} onClick={() => update({ emails: settings.emails.filter(item => item !== value) })}><Trash2 size={16} /></Button></div>)}
      </div>
      <div className="notification-section"><h3>WhatsApp numbers</h3><small>Sent from your connected WhatsApp number.</small>
        <div className="notification-add"><Input aria-label="WhatsApp number" type="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+94 77 123 4567" /><Button variant="outline" className="button" onClick={addPhone}>Add</Button></div>
        {settings.whatsapp_numbers.map(value => <div className="notification-recipient" key={value}><span>{value}</span><Button variant="ghost" className="icon-button" aria-label={`Remove ${value}`} onClick={() => update({ whatsapp_numbers: settings.whatsapp_numbers.filter(item => item !== value) })}><Trash2 size={16} /></Button></div>)}
      </div>
      {!settings.emails.length && !settings.whatsapp_numbers.length && <p>Add at least one email or WhatsApp number.</p>}
      {(email.trim() || phone.trim()) && <p>Select Add to include the entered destination.</p>}
    </>}
    <h3>Human handoff</h3><p>Create a label named Manual in WhatsApp Business, then apply it to chats where your team should reply.</p>
    {error && <p role="alert">{error}</p>}{saved && <p role="status">Settings saved.</p>}
    <Button className="button primary" disabled={busy || ((settings.order_enabled || settings.appointment_enabled) && (!settings.emails.length && !settings.whatsapp_numbers.length || !!email.trim() || !!phone.trim()))} onClick={async () => { setBusy(true); setError(""); try { const result = await api("notifications", "PUT", settings); setSettings({ ...settings, emails: result.emails, whatsapp_numbers: result.whatsapp_numbers, bank_transfer_details: result.bank_transfer_details }); setSaved(true); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>Save settings</Button>
  </Card>;
}
