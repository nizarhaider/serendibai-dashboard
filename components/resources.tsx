"use client";
import { Table, TableHead, TableBody, TableRow, TableCell } from "@mui/material";
import Card from "@mui/material/Card";
import Image from "next/image";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "./ui/textarea";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  BookOpen,
  Check,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { PortalData, Product } from "@/lib/types";
import { api, Modal, number } from "./portal";

type PaymentMethod = { name: string; details: string };
function PaymentMethods({ notify }: { notify: (message: string) => void }) {
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { api("payment-methods").then(result => setMethods(result.payment_methods || [])).catch((e: Error) => setError(e.message)); }, []);
  async function save(next: PaymentMethod[]) {
    setBusy(true); setError("");
    try { const result = await api("payment-methods", "PUT", { payment_methods: next }); setMethods(result.payment_methods); notify("Payment methods saved."); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <Card component="section" className="panel notification-settings">
    <h2>Payment methods</h2>
    <p>Add the ways customers can pay. Instructions and account details are shared with customers during ordering.</p>
    {methods.map((item, index) => <div className="notification-section" key={`${item.name}-${index}`}>
      <div className="notification-add"><Input aria-label="Payment method name" value={item.name} maxLength={100} onChange={e => setMethods(methods.map((value, i) => i === index ? { ...value, name: e.target.value } : value))} placeholder="e.g. Bank transfer" />
      <Button variant="ghost" className="icon-button" disabled={busy} aria-label={`Remove ${item.name}`} onClick={() => save(methods.filter((_, i) => i !== index))}><Trash2 size={16} /></Button></div>
      <Textarea aria-label={`${item.name || "Payment method"} instructions`} rows={3} maxLength={2000} value={item.details} onChange={e => setMethods(methods.map((value, i) => i === index ? { ...value, details: e.target.value } : value))} placeholder="Customer instructions or account details" />
    </div>)}
    <div className="notification-add"><Input aria-label="New payment method" value={name} maxLength={100} onChange={e => setName(e.target.value)} placeholder="Add a method, e.g. Card" /><Button variant="outline" className="button" disabled={!name.trim() || methods.length >= 10} onClick={() => { setMethods([...methods, { name: name.trim(), details: "" }]); setName(""); }}>Add</Button></div>
    {error && <p className="error" role="alert">{error}</p>}
    <Button className="button primary" disabled={busy} onClick={() => save(methods)}>{busy ? "Saving…" : "Save payment methods"}</Button>
  </Card>;
}

const blank = (): Product => ({
  name: "",
  sku: "",
  description: "",
  category: "Product",
  unit: "unit",
  price: null,
  currency: "LKR",
  stock: null,
  status: "active",
  draftKey: crypto.randomUUID(),
});
export function Resources({
  section,
  data,
  refresh,
  notify,
}: {
  section: string;
  data: PortalData;
  refresh: () => Promise<void>;
  notify: (s: string) => void;
}) {
  const [website, setWebsite] = useState(data.website_url || "");
  const [query, setQuery] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [preview, setPreview] = useState<{ name: string; content: string } | null>(
      null,
    ),
    [remove, setRemove] = useState<{
      kind: string;
      id: string;
      name: string;
    } | null>(null),
    [editing, setEditing] = useState<Product[] | null>(null),
    [imported, setImported] = useState<Product[] | null>(null),
    [websiteImport, setWebsiteImport] = useState(false),
    [photos, setPhotos] = useState<Record<string, File>>({});
  const picker = useRef<HTMLInputElement>(null),
    knowledge = section === "knowledge";
  async function upload(file?: File) {
    if (!file || busy) return;
    setError("");
    setBusy(true);
    try {
      if (knowledge) {
        const form = new FormData();
        form.set("file", file);
        await api("documents", "POST", form);
        await refresh();
        notify(`${file.name} is ready for your agents.`);
      } else {
        if (file.size > 5000000) throw Error("Maximum workbook size is 5 MB.");
        const ExcelJS = await import("exceljs");
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(await file.arrayBuffer());
        const sheet = wb.worksheets[0];
        if (!sheet) throw Error("No worksheet found.");
        if (sheet.rowCount > 501)
          throw Error("Import up to 500 rows at a time.");
        const headers: string[] = [];
        sheet
          .getRow(1)
          .eachCell(
            (c, i) =>
              (headers[i] = c.text.toLowerCase().trim().replaceAll(" ", "_")),
          );
        if (!headers.includes("name"))
          throw Error(
            "The first row must contain a “name” column. Download the template for the supported format.",
          );
        const rows: Product[] = [];
        sheet.eachRow((row, i) => {
          if (i === 1) return;
          const value: Record<string, string> = {};
          row.eachCell((c, j) => {
            if (c.type === ExcelJS.ValueType.Formula)
              throw Error(
                `Row ${i} contains a formula. Paste values before importing.`,
              );
            value[headers[j]] = c.text.trim();
          });
          if (!value.name) return;
          rows.push({
            ...blank(),
            name: value.name,
            sku: value.sku || "",
            description: value.description || "",
            category: value.category || "Product",
            unit: value.unit || "unit",
            price: value.price ? Number(value.price) : null,
            currency: (value.currency || "LKR").toUpperCase(),
            stock: value.stock ? Number(value.stock) : null,
            status: value.status || "active",
          });
        });
        if (!rows.length) throw Error("The workbook has no named products.");
        if (
          rows.some(
            (r) =>
              (r.price != null && (!Number.isFinite(r.price) || r.price < 0)) ||
              (r.stock != null && (!Number.isInteger(r.stock) || r.stock < 0)),
          )
        )
          throw Error("Prices and stock must be valid, non-negative numbers.");
        setImported(rows);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (picker.current) picker.current.value = "";
    }
  }
  async function template() {
    const ExcelJS = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet("Products");
    sheet.addRow([
      "name",
      "sku",
      "description",
      "category",
      "unit",
      "price",
      "currency",
      "stock",
      "status",
    ]);
    sheet.addRow([
      "Example service",
      "SVC-001",
      "Replace this row with your product or service.",
      "Service",
      "service",
      2500,
      "LKR",
      null,
      "draft",
    ]);
    sheet.getRow(1).font = { bold: true };
    sheet.columns.forEach((c) => (c.width = 24));
    const url = URL.createObjectURL(
      new Blob([await wb.xlsx.writeBuffer()], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "serendibai-catalogue-template.xlsx";
    a.click();
    URL.revokeObjectURL(url);
  }
  async function save(rows: Product[], isImport = false) {
    setBusy(true);
    setError("");
    try {
      const result = await api("products", "POST", { rows });
      const saved = rows.map((row, i) => ({ ...row, id: row.id || result.products[i].id }));
      setEditing(saved);
      for (const row of saved) {
        const photo = photos[row.draftKey || row.id || ""];
        if (photo && row.id) {
          const form = new FormData();
          form.set("image", photo);
          await api(`products/${row.id}/image`, "POST", form);
        }
      }
      setEditing(null);
      setImported(null);
      setPhotos({});
      await refresh();
      notify(
        `${rows.length} catalogue items ${isImport ? "imported" : "saved"}. Your agents can search them immediately.`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function uploadImage(product: Product, file?: File) {
    if (!product.id || !file) return;
    const form = new FormData();
    form.set("image", file);
    setBusy(true);
    try {
      await api(`products/${product.id}/image`, "POST", form);
      await refresh();
      notify("Product photo saved. Agents can send it when customers ask to see it.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const products = (editing || data.products).filter(
    (p) =>
      editing ||
      `${p.name} ${p.sku} ${p.category}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return (
    <>
      <input
        ref={picker}
        type="file"
        className="sr-only"
        aria-label={knowledge ? "Upload document" : "Import Excel workbook"}
        accept={knowledge ? ".pdf,.docx,.txt,.md,.csv" : ".xlsx"}
        onChange={(e) => upload(e.target.files?.[0])}
      />
      {error && (
        <div className="toast error" role="alert">
          {error}
          <Button variant="ghost" aria-label="Dismiss error" onClick={() => setError("")}>
            <X size={16} />
          </Button>
        </div>
      )}
      {knowledge ? (
        <>
        <PaymentMethods notify={notify} />
        <section className="catalogue-banner knowledge-banner">
          <div><h2>Add to your knowledge library</h2><p>Fill in the template’s answer column, remove unused rows and upload it here.</p></div>
          <Button variant="ghost" className="button" disabled={busy} onClick={() => { setWebsite(""); setWebsiteImport(true); }}>Import from website</Button>
          <Button variant="ghost" className="button" onClick={() => picker.current?.click()}><ArrowUpFromLine size={16} /> Upload information</Button>
          <a className="button" href="/knowledge-template.csv" download><ArrowDownToLine size={16} /> Download template</a>
          <small>PDF, Word, TXT, Markdown or CSV · Up to 5 MB</small>
        </section>
        </>
      ) : (
        <section className="catalogue-banner">
          <div><h2>Import your catalogue</h2><p>Import a spreadsheet or add items with photos below. Agents can send photos when customers ask.</p></div>
          <Button variant="ghost" className="button" disabled={busy} onClick={() => { setWebsite(data.website_url || ""); setWebsiteImport(true); }}>Import from website</Button>
          <Button variant="ghost" className="button" onClick={template}><ArrowDownToLine size={16} /> Download template</Button>
          <Button variant="ghost" className="button primary" disabled={busy} onClick={() => picker.current?.click()}>{busy ? <Loader2 className="spin" size={16} /> : <ArrowUpFromLine size={16} />} Import Excel</Button>
        </section>
      )}
      <Card component="section" className="panel resource-panel">
        <div className="panel-heading">
          <div>
            <h2>
              {knowledge ? "Your knowledge library" : "Products & services"}{" "}
              <span className="count">
                {knowledge ? data.documents.length : data.products.length}
              </span>
            </h2>
            <p>
              {knowledge
                ? "Open a document to check the information your agent can use."
                : "Only active items are available during calls."}
            </p>
          </div>
          <div className="toolbar-actions">
            {!knowledge && (
            <Button variant="ghost"
                  className="button"
                  onClick={() => {
                    setQuery("");
                    setEditing([
                      ...(editing || data.products).map((p) => ({ ...p, draftKey: p.draftKey || crypto.randomUUID() })),
                      blank(),
                    ]);
                  }}
                >
                  <Plus size={15} /> Add item
                </Button>
            )}
            <div className="search-input">
              <Search size={16} />
              <Input
                aria-label={knowledge ? "Search documents" : "Search products"}
                placeholder={
                  knowledge ? "Find a document…" : "Search catalogue…"
                }
                disabled={Boolean(editing)}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            {!knowledge && (
              <>
                {editing ? (
                  <>
                    <Button variant="ghost" className="button" onClick={() => { setEditing(null); setPhotos({}); }}>
                      Cancel
                    </Button>
                    <Button variant="ghost"
                      className="button primary"
                      onClick={() => save(editing)}
                      disabled={busy}
                    >
                      <Save size={15} />
                      {busy ? "Saving…" : "Save changes"}
                    </Button>
                  </>
                ) : (
                  <Button variant="ghost"
                    className="button"
                    onClick={() =>
                      setEditing(data.products.map((p) => ({ ...p, draftKey: crypto.randomUUID() })))
                    }
                  >
                    Edit table
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
        {knowledge ? (
          <>
            <div className="document-list">
              {data.documents
                .filter((d) =>
                  d.name.toLowerCase().includes(query.toLowerCase()),
                )
                .map((d) => (
                  <div className="document-row" key={d.id}>
                    <span className="doc-icon">
                      <FileText size={23} />
                    </span>
                    <Button variant="ghost"
                      className="document-title"
                      onClick={async () => {
                        try {
                          setPreview(await api(`documents/${d.id}`));
                        } catch (e) {
                          setError((e as Error).message);
                        }
                      }}
                    >
                      <strong>{d.name}</strong>
                      <span>
                        {number(d.bytes / 1024)} KB · Added{" "}
                        {new Date(d.created_at).toLocaleDateString("en-GB", {
                          timeZone: "Asia/Colombo",
                          day: "numeric",
                          month: "short",
                        })}
                      </span>
                    </Button>
                    <span className="status green">
                      <i /> Searchable
                    </span>
                    <Button variant="ghost"
                      className="icon-button"
                      aria-label={`Delete ${d.name}`}
                      onClick={() =>
                        setRemove({ kind: "documents", id: d.id, name: d.name })
                      }
                    >
                      <Trash2 size={16} />
                    </Button>
                  </div>
                ))}
            </div>
            {data.documents.length > 0 &&
              !data.documents.some((d) =>
                d.name.toLowerCase().includes(query.toLowerCase()),
              ) && (
                <div className="empty">
                  <h3>No matching documents</h3>
                  <Button variant="ghost" className="button" onClick={() => setQuery("")}>
                    Clear search
                  </Button>
                </div>
              )}
            {!data.documents.length && (
              <div className="empty">
                <BookOpen size={29} />
                <h3>No documents yet</h3>
                <p>
                  Add FAQs, policies, company information or service guides.
                </p>
              </div>
            )}
          </>
        ) : (
          <>
          {editing && <div className="catalogue-editor-grid">
            {products.map((p, i) => {
              const key = p.draftKey || p.id || "";
              const set = (field: keyof Product, value: string | number | null) =>
                setEditing(editing.map((row, index) => index === i ? { ...row, [field]: value } : row));
              return <section className="catalogue-editor-card" key={key}>
                <div className="catalogue-editor-title"><strong>{p.name || `New item ${i + 1}`}</strong><Button variant="ghost" className="icon-button" aria-label={`Remove ${p.name || "new item"}`} onClick={() => { setEditing(editing.filter((_, index) => index !== i)); setPhotos(Object.fromEntries(Object.entries(photos).filter(([photoKey]) => photoKey !== key))); }}><Trash2 size={16} /></Button></div>
                <label className="catalogue-field catalogue-field-wide">Name<Input aria-label={`Product name row ${i + 1}`} value={p.name} placeholder="Product or service name" onChange={e => set("name", e.target.value)} /></label>
                <label className="catalogue-field catalogue-field-wide">Description<textarea aria-label={`Description row ${i + 1}`} value={p.description} placeholder="What it is, who it helps, key details…" onChange={e => set("description", e.target.value)} /></label>
                <label className="catalogue-field">SKU<Input aria-label={`sku row ${i + 1}`} value={p.sku} placeholder="Optional item code" onChange={e => set("sku", e.target.value)} /></label>
                <label className="catalogue-field">Type<Input aria-label={`category row ${i + 1}`} value={p.category} placeholder="Product or Service" onChange={e => set("category", e.target.value)} /></label>
                <label className="catalogue-field">Sold by<Input aria-label={`unit row ${i + 1}`} value={p.unit} placeholder="unit, hour, month…" onChange={e => set("unit", e.target.value)} /></label>
                <label className="catalogue-field">Price<Input aria-label={`price row ${i + 1}`} type="number" min="0" step="0.01" value={p.price ?? ""} placeholder="Not set" onChange={e => set("price", e.target.value === "" ? null : Number(e.target.value))} /></label>
                <label className="catalogue-field">Currency<Input aria-label={`currency row ${i + 1}`} value={p.currency} maxLength={3} onChange={e => set("currency", e.target.value.toUpperCase())} /></label>
                <label className="catalogue-field">Stock<Input aria-label={`stock row ${i + 1}`} type="number" min="0" step="1" value={p.stock ?? ""} placeholder="Unlimited" onChange={e => set("stock", e.target.value === "" ? null : Number(e.target.value))} /></label>
                <label className="catalogue-field">Status<NativeSelect aria-label={`Status row ${i + 1}`} value={p.status} onChange={e => set("status", e.target.value)}>{["active", "draft", "archived"].map(status => <option key={status}>{status}</option>)}</NativeSelect></label>
                <label className="catalogue-photo-field">
                  {p.image_available && p.id && <Image src={`/api/portal/products/${p.id}/image`} alt={`${p.name} product`} width={56} height={56} unoptimized />}
                  <span><strong>{photos[key]?.name || (p.image_available ? "Photo added" : "Add a product photo")}</strong><small>JPG or PNG · up to 5 MB · sent on WhatsApp when requested</small></span>
                  <input aria-label={`Photo for ${p.name || "new item"}`} type="file" accept="image/jpeg,image/png" disabled={busy} onChange={e => { const file = e.target.files?.[0]; if (file && file.size > 5000000) { setError("Choose an image smaller than 5 MB."); return; } if (file) setPhotos({ ...photos, [key]: file }); }} />
                </label>
              </section>;
            })}
          </div>}
          <div className="table-scroll catalogue-table" hidden={Boolean(editing)}>
            <Table>
              <TableHead>
                <TableRow>
                  <TableCell component="th">NAME & DESCRIPTION</TableCell>
                  {editing && <TableCell component="th">SKU</TableCell>}
                  <TableCell component="th">TYPE</TableCell>
                  <TableCell component="th">SOLD BY</TableCell>
                  <TableCell component="th">PRICE</TableCell>
                  {editing && <TableCell component="th">CURRENCY</TableCell>}
                  <TableCell component="th">STOCK</TableCell>
                  <TableCell component="th">STATUS</TableCell>
                  <TableCell component="th" />
                </TableRow>
              </TableHead>
              <TableBody>
                {products.map((p, i) => (
                  <TableRow key={p.id || `new-${i}`}>
                    {editing ? (
                      <>
                        <TableCell>
                          <Input
                            aria-label={`Product name row ${i + 1}`}
                            value={p.name}
                            placeholder="Product or service name"
                            onChange={(e) => {
                              const rows = [...editing];
                              rows[i] = { ...p, name: e.target.value };
                              setEditing(rows);
                            }}
                          />
                          {p.id && <label className="product-image-upload">
                            {p.image_available && <Image src={`/api/portal/products/${p.id}/image`} alt={`${p.name} product`} width={44} height={44} unoptimized />}
                            <span>{p.image_available ? "Replace photo" : "Add photo"}</span>
                            <input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={(e) => uploadImage(p, e.target.files?.[0])} />
                          </label>}
                          <Input
                            aria-label={`Description row ${i + 1}`}
                            className="description-input"
                            value={p.description}
                            placeholder="Description for your agent"
                            onChange={(e) => {
                              const rows = [...editing];
                              rows[i] = { ...p, description: e.target.value };
                              setEditing(rows);
                            }}
                          />
                        </TableCell>
                        {(
                          [
                            "sku",
                            "category",
                            "unit",
                            "price",
                            "currency",
                            "stock",
                            "status",
                          ] as const
                        ).map((k) => (
                          <TableCell key={k}>
                            {k === "status" ? (
                              <NativeSelect
                                aria-label={`Status row ${i + 1}`}
                                value={p[k]}
                                onChange={(e) => {
                                  const rows = [...editing];
                                  rows[i] = { ...p, [k]: e.target.value };
                                  setEditing(rows);
                                }}
                              >
                                {["active", "draft", "archived"].map((s) => (
                                  <option key={s}>{s}</option>
                                ))}
                              </NativeSelect>
                            ) : (
                              <Input
                                aria-label={`${k} row ${i + 1}`}
                                type={
                                  k === "price" || k === "stock"
                                    ? "number"
                                    : "text"
                                }
                                min="0"
                                step={k === "price" ? "0.01" : "1"}
                                value={p[k] ?? ""}
                                placeholder={k === "stock" ? "Unlimited" : ""}
                                onChange={(e) => {
                                  const rows = [...editing];
                                  rows[i] = {
                                    ...p,
                                    [k]:
                                      k === "price" || k === "stock"
                                        ? e.target.value === ""
                                          ? null
                                          : Number(e.target.value)
                                        : e.target.value,
                                  };
                                  setEditing(rows);
                                }}
                              />
                            )}
                          </TableCell>
                        ))}
                      </>
                    ) : (
                      <>
                        <TableCell>
                          {p.image_available && p.id && <Image className="product-image-thumb" src={`/api/portal/products/${p.id}/image`} alt="" width={44} height={44} unoptimized />}
                          <strong>{p.name}</strong>
                          <small>{p.description}</small>
                          {p.sku && <small>{p.sku}</small>}
                        </TableCell>

                        <TableCell>
                          <span className="tag">{p.category}</span>
                        </TableCell>
                        <TableCell>{p.unit}</TableCell>
                        <TableCell>
                          {p.price == null
                            ? "Not set"
                            : `${p.currency} ${number(p.price)} / ${p.unit}`}
                        </TableCell>
                        <TableCell>
                          {p.website_id ? p.website_in_stock === true ? "In stock" : p.website_in_stock === false ? "Out of stock" : "Not specified" : p.stock == null ? "Unlimited" : number(p.stock)}
                        </TableCell>
                        <TableCell>
                          <span
                            className={`status ${p.status === "active" ? "green" : "neutral"}`}
                          >
                            <i />
                            {p.status}
                          </span>
                        </TableCell>
                      </>
                    )}
                    <TableCell>
                      <Button variant="ghost"
                        className="icon-button"
                        aria-label={`Delete ${p.name || "new row"}`}
                        onClick={() => {
                          if (!p.id)
                            setEditing(editing!.filter((_, j) => j !== i));
                          else
                            setRemove({
                              kind: "products",
                              id: p.id,
                              name: p.name,
                            });
                        }}
                      >
                        <Trash2 size={15} />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {!products.length && (
              <div className="empty">
                <FileSpreadsheet size={30} />
                <h3>
                  {query
                    ? "No products match your search."
                    : data.products.length
                      ? "No items in this view"
                      : "No products or services yet"}
                </h3>
                <p>
                  Add products, services, prices and availability. Your agent
                  can look them up in real time.
                </p>
                <Button variant="ghost"
                  className="button"
                  onClick={() => setEditing([blank()])}
                >
                  <Plus size={15} /> Add item
                </Button>
              </div>
            )}
          </div>
          </>
        )}
        <div className="table-footer">
          {knowledge
            ? "Knowledge is shared across this workspace."
            : "Active items are available to agents. Draft and archived items are excluded."}
          <span>
            <Check size={13} /> Saved to your workspace
          </span>
        </div>
      </Card>
      {preview && (
        <Modal title={preview.name} onClose={() => setPreview(null)} wide>
          <div className="modal-content">
            <p className="muted">
              This is the extracted text your agents can search.
            </p>
            <pre className="document-preview">{preview.content}</pre>
          </div>
        </Modal>
      )}
      {remove && (
        <Modal title="Remove from workspace?" onClose={() => setRemove(null)}>
          <div className="modal-content">
            <p>
              Delete <strong>{remove.name}</strong>? Agents will no longer be
              able to look it up. You can upload or add it again later.
            </p>
            <div className="modal-actions">
              <Button variant="ghost" className="button" onClick={() => setRemove(null)}>
                Cancel
              </Button>
              <Button variant="ghost"
                className="button danger"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await api(`${remove.kind}/${remove.id}`, "DELETE");
                    setRemove(null);
                    setEditing(null);
                    await refresh();
                    notify("Item removed.");
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Delete item
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {websiteImport && <Modal title="Import from website" onClose={() => setWebsiteImport(false)}>
        <div className="modal-content">
          <p>{knowledge ? "Import website information such as policies, delivery and contact details into a searchable document." : "Import products from a supported store or public product pages. Full imports remove website products no longer listed; partial imports keep existing products. Manually added products stay unchanged."}</p>
          <label className="website-import-url">Website URL<Input aria-label="Website URL" type="url" placeholder="https://example.com" value={website} onChange={event => setWebsite(event.target.value)} /></label>
          <div className="modal-actions">
            <Button variant="ghost" className="button" onClick={() => setWebsiteImport(false)}>Cancel</Button>
            <Button variant="ghost" className="button primary" disabled={busy} onClick={async () => {
              setBusy(true); setError("");
              try {
                const result = await api(`${knowledge ? "documents" : "products"}/import-website`, "POST", { website_url: website.trim() });
                setWebsiteImport(false); await refresh(); notify(knowledge ? `Website knowledge imported from ${result.count} pages.` : `${result.count} products imported from ${result.source || "website"}.${result.complete === false ? " This may be a partial import; existing products were kept." : ""}`);
              } catch (e) { setError((e as Error).message); setWebsiteImport(false); }
              finally { setBusy(false); }
            }}>{busy ? "Importing…" : knowledge ? "Import knowledge" : "Import products"}</Button>
          </div>
        </div>
      </Modal>}
      {imported && (
        <Modal
          title="Review your Excel import"
          onClose={() => setImported(null)}
          wide
        >
          <div className="modal-content">
            <div className="import-info">
              <FileSpreadsheet size={24} />
              <div>
                <strong>{imported.length} rows ready to import</strong>
                <p>
                  These will be added as new items. Existing catalogue entries
                  stay in place.
                </p>
              </div>
            </div>
            {error && <p className="error">{error}</p>}
            <div className="table-scroll">
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell component="th">NAME</TableCell>
                    <TableCell component="th">CATEGORY</TableCell>
                    <TableCell component="th">PRICE</TableCell>
                    <TableCell component="th">STATUS</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {imported.slice(0, 12).map((r, i) => (
                    <TableRow key={i}>
                      <TableCell>{r.name}</TableCell>
                      <TableCell>{r.category}</TableCell>
                      <TableCell>
                        {r.currency} {number(r.price)}
                      </TableCell>
                      <TableCell>{r.status}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {imported.length > 12 && (
              <p className="muted">And {imported.length - 12} more rows…</p>
            )}
            <div className="modal-actions">
              <Button variant="ghost" className="button" onClick={() => setImported(null)}>
                Cancel
              </Button>
              <Button variant="ghost"
                className="button primary"
                disabled={busy}
                onClick={() => save(imported, true)}
              >
                {busy ? "Importing…" : `Import ${imported.length} items`}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
