"use client";
import Card from "@mui/material/Card";
import { useState } from "react";
import { RecordFilters } from "./record-filters";
import { PackageCheck } from "lucide-react";
import type { Order, PortalData } from "@/lib/types";
import { RecordStatus } from "./portal";

const date = (value: string) =>
  new Intl.DateTimeFormat("en-LK", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Colombo",
  }).format(new Date(value));
const items = (order: Order) =>
  order.items.map((item) => `${item.quantity} × ${item.name}${item.details || item.size ? ` (${item.details || item.size})` : ""}`).join(", ");

export function Orders({
  data,
  refresh,
}: {
  data: PortalData;
  refresh: () => Promise<void>;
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
            <thead><tr><th>Customer</th><th>Contact</th><th>Items</th><th>Delivery address</th><th>Payment</th><th>Order date</th><th>Status</th></tr></thead>
            <tbody>{records.map((order) => (
              <tr key={order.id}>
                <td data-label="Customer">{order.customer_name || "—"}</td>
                <td data-label="Contact">{order.customer_phone || "—"}</td>
                <td data-label="Items">{items(order) || "—"}</td>
                <td data-label="Delivery address">{order.delivery_address || "—"}</td>
                <td data-label="Payment">{order.payment_method?.replaceAll("_", " ") || "—"}</td>
                <td data-label="Order date">{date(order.created_at)}</td>
                <td data-label="Status"><RecordStatus id={order.id} resource="orders" value={order.status} options={["placed", "processing", "completed", "cancelled"]} refresh={refresh} /></td>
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
