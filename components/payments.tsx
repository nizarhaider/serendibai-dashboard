"use client";
import Card from "@mui/material/Card";
import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "./ui/textarea";
import { api } from "./portal";

type PaymentMethod = { name: string; details: string };

export function Payments({ notify, workspace }: { notify: (message: string) => void; workspace: string }) {
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `payment-methods?workspace=${encodeURIComponent(workspace)}`;

  useEffect(() => {
    api(path)
      .then((result) => setMethods(result.payment_methods || []))
      .catch((e: Error) => setError(e.message));
  }, [path]);

  async function save(next: PaymentMethod[]) {
    setBusy(true);
    setError("");
    try {
      const result = await api(path, "PUT", {
        payment_methods: next,
      });
      setMethods(result.payment_methods);
      notify("Payment methods saved.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card component="section" className="panel notification-settings">
      <h2>Payment methods</h2>
      <p>Choose the methods customers may use for orders. Agents offer only these methods and share the instructions you enter.</p>
      {methods.map((item, index) => (
        <div className="notification-section" key={`${item.name}-${index}`}>
          <div className="notification-add">
            <Input
              aria-label="Payment method name"
              value={item.name}
              maxLength={100}
              onChange={(e) =>
                setMethods(
                  methods.map((value, i) =>
                    i === index ? { ...value, name: e.target.value } : value,
                  ),
                )
              }
              placeholder="e.g. Bank transfer"
            />
            <Button
              variant="ghost"
              className="icon-button"
              disabled={busy}
              aria-label={`Remove ${item.name}`}
              onClick={() => save(methods.filter((_, i) => i !== index))}
            >
              <Trash2 size={16} />
            </Button>
          </div>
          <Textarea
            aria-label={`${item.name || "Payment method"} instructions`}
            rows={3}
            maxLength={2000}
            value={item.details}
            onChange={(e) =>
              setMethods(
                methods.map((value, i) =>
                  i === index ? { ...value, details: e.target.value } : value,
                ),
              )
            }
            placeholder="Customer instructions or account details"
          />
        </div>
      ))}
      <div className="notification-add">
        <Input
          aria-label="New payment method"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          placeholder="Add a method, e.g. Card"
        />
        <Button
          variant="outline"
          className="button"
          disabled={!name.trim() || methods.length >= 10}
          onClick={() => {
            setMethods([...methods, { name: name.trim(), details: "" }]);
            setName("");
          }}
        >
          Add
        </Button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <Button className="button primary" disabled={busy} onClick={() => save(methods)}>
        {busy ? "Saving…" : "Save payment methods"}
      </Button>
    </Card>
  );
}
