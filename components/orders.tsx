"use client";
import Card from "@mui/material/Card";
import { useState } from "react";
import { RecordFilters } from "./record-filters";
import { Switch } from "./ui/switch";
import { PackageCheck } from "lucide-react";
import type { Order, PortalData } from "@/lib/types";
import { api, RecordStatus } from "./portal";

const date = (value: string) =>
  new Intl.DateTimeFormat("en-LK", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Colombo",
  }).format(new Date(value));
const items = (order: Order) =>
  order.items.map((item) => `${item.quantity} × ${item.name}${item.details || item.size ? ` (${item.details || item.size})` : ""}`).join(", ");

function TestOrderTag({ order, refresh, readOnly }: { order: Order; refresh: () => Promise<void>; readOnly?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <div className="test-order-tag"><span>{order.is_test ? "Test order" : "Mark as test"}</span><Switch size="sm" aria-label={`Mark ${order.customer_name}'s order as test`} checked={order.is_test} disabled={readOnly || busy} onCheckedChange={async checked => {
    setBusy(true);
    setError("");
    try {
      await api(`orders/${order.id}`, "PATCH", { is_test: checked });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }} />{error && <small role="alert">{error}</small>}</div>;
}

export function Orders({
  data,
  refresh,
  readOnly,
}: {
  data: PortalData;
  refresh: () => Promise<void>;
  readOnly?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("active");
  const records = data.orders.filter(
    (item) =>
      (status === "all" ||
        (status === "active"
          ? ["placed", "processing"].includes(item.status)
          : !["placed", "processing"].includes(item.status))) &&
        `${item.customer_name} ${item.customer_phone} ${item.delivery_address} ${item.payment_method} ${items(item)}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return (
    <Card component="section" className="panel records-panel">
      <RecordFilters
        query={query}
        onQuery={setQuery}
        status={status}
        onStatus={setStatus}
        placeholder="Search name, number or details…"
        options={[
          { value: "active", label: "To fulfil" },
          { value: "closed", label: "Closed" },
          { value: "all", label: "All orders" },
        ]}
      />
      {records.length ? (
        <div className="orders-table-wrap">
          <table className="orders-table">
            <thead><tr><th>Customer</th><th>Contact</th><th>Items</th><th>Delivery address</th><th>Payment</th><th>Order date</th><th>Status</th><th>Test order</th></tr></thead>
            <tbody>{records.map((order) => (
              <tr key={order.id}>
                <td>{order.customer_name}</td>
                <td>{order.customer_phone || "—"}</td>
                <td>{items(order)}</td>
                <td>{order.delivery_address || "—"}</td>
                <td>{order.payment_method?.replaceAll("_", " ") || "—"}</td>
                <td>{date(order.created_at)}</td>
                <td>{readOnly ? order.status : <RecordStatus id={order.id} resource="orders" value={order.status} options={["placed", "processing", "completed", "cancelled"]} refresh={refresh} />}</td>
                <td data-label="Test order"><TestOrderTag order={order} refresh={refresh} readOnly={readOnly} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : (
        <div className="records-empty">
          <PackageCheck size={30} />
          <strong>{query ? "No matching orders" : "No orders to show"}</strong>
          <p>
            Confirmed orders appear here. Use “All orders” to review completed work.
          </p>
        </div>
      )}
    </Card>
  );
}
