"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { mutate as updateSWR } from "swr";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { AppBar, Avatar, Box, Drawer, IconButton, List, ListItemButton, ListItemIcon, ListItemText, Toolbar, Typography } from "@mui/material";
import { AudioLines, LogOut, Menu, X } from "lucide-react";
import { NativeSelect } from "./ui/native-select";
import { canAccessSection } from "@/lib/permissions";
import type { PortalData } from "@/lib/types";
import { api, apiWithCache, cacheIsFresh, pages, saveCachedApi } from "./portal";

type Account = Pick<PortalData, "business_name" | "display_name" | "email" | "cache_scope" | "support_admin" | "is_admin" | "read_only" | "allowed_tools"> & { customer_id: string; full_admin: boolean; environment: "production" | "development" };

const AccountContext = createContext<Account | null>(null);
export const useAccount = () => useContext(AccountContext)!;

export function PortalShell({ account, children }: { account: Account; children: React.ReactNode }) {
  const [mobile, setMobile] = useState(false);
  const [error, setError] = useState("");
  const [environment, setEnvironment] = useState(account.environment);
  const section = usePathname().split("/")[1];
  const workspace = useSearchParams().get("workspace");
  useEffect(() => {
    const warm = async (path: string) => {
      const data = await apiWithCache(path, account.cache_scope);
      await updateSWR(`${account.environment}:${path}`, data, { revalidate: false });
    };
    const tasks: Promise<unknown>[] = [];
    if (account.environment !== "development") {
      const sections = pages.map(page => page.href).filter(name => canAccessSection(account, name) && !["outbound", "admin", "analytics"].includes(name));
      tasks.push(...sections.map(name => warm(`data?section=${name}`)));
      if (canAccessSection(account, "connections")) tasks.push(warm("connections"));
      if (!account.is_admin && !account.read_only && canAccessSection(account, "outbound")) {
        if (!cacheIsFresh("/api/outbound", account.cache_scope)) tasks.push(fetch("/api/outbound").then(async response => {
          if (!response.ok) return;
          const data = await response.json();
          saveCachedApi("/api/outbound", account.cache_scope, data);
        }));
      }
      if (account.is_admin) tasks.push(warm("customers"));
    }
    void Promise.allSettled(account.environment === "development" ? [] : tasks);
  }, [account]);
  useEffect(() => {
    const reload = () => window.location.reload();
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("portal_environment") : null;
    channel?.addEventListener("message", reload);
    const onStorage = (event: StorageEvent) => { if (event.key === "portal_environment_changed") reload(); };
    window.addEventListener("storage", onStorage);
    return () => { channel?.close(); window.removeEventListener("storage", onStorage); };
  }, []);
  const nav = pages.filter(page => canAccessSection(account, page.href)).map(page => account.is_admin && account.environment !== "development" ? { ...page, group: "Administration" } : page);
  const page = pages.find(item => item.href === section);
  const title = section === "dashboard" && account.read_only ? "Call history" : page?.label || "Workspace";
  const initials = (account.display_name || account.business_name).charAt(0).toUpperCase();
  const changeEnvironment = async (value: "production" | "development") => {
    setError("");
    try {
      await api("environment", "POST", { environment: value });
      setEnvironment(value);
      localStorage.setItem("portal_environment_changed", String(Date.now()));
      if (typeof BroadcastChannel !== "undefined") new BroadcastChannel("portal_environment").postMessage(value);
      window.location.assign("/dashboard");
    } catch (e) { setError((e as Error).message); }
  };
  const navigation = <Box sx={{ width: 260, height: "100%", display: "flex", flexDirection: "column", p: 2 }}>
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}><Link className="berry-brand" href="/dashboard"><span className="brand-icon"><AudioLines size={22} /></span>SerendibAI</Link><IconButton aria-label="Close navigation" onClick={() => setMobile(false)} sx={{ display: { md: "none" } }}><X size={20} /></IconButton></Box>
    <Box className="berry-workspace"><Avatar sx={{ bgcolor: "secondary.light", color: "secondary.dark", width: 38, height: 38 }}>{account.business_name.charAt(0)}</Avatar><Box><strong>{account.is_admin ? "Administration" : account.business_name}</strong><small>{account.is_admin ? "Portal oversight" : account.support_admin ? "Admin support access" : account.read_only ? "View-only workspace" : "Your workspace"}</small></Box></Box>
    {["Daily work", "Setup", "Administration"].map(group => {
      const items = nav.filter(item => item.group === group);
      return items.length > 0 && <Box component="nav" aria-label={group} key={group} sx={{ mb: 2 }}>
        <Typography variant="subtitle2" sx={{ color: "text.primary", fontWeight: 600, px: 1.5, mb: 1 }}>{group}</Typography>
        <List disablePadding>{items.map(item => <ListItemButton key={item.href} component={Link} href={`/${item.href}${workspace ? `?workspace=${encodeURIComponent(workspace)}` : ""}`} selected={section === item.href} aria-current={section === item.href ? "page" : undefined} onClick={() => setMobile(false)} sx={{ borderRadius: 2, mb: .5, py: 1, color: "var(--portal-muted)", transition: "color 140ms ease, background-color 140ms ease", "&:hover": { backgroundColor: "var(--portal-accent-hover)", color: "var(--portal-text)" }, "&.Mui-selected, &.Mui-selected:hover": { backgroundColor: "var(--portal-accent-soft)", color: "var(--portal-accent)" }, "&.Mui-selected .MuiListItemIcon-root": { color: "inherit" }, "&:focus-visible": { outline: "2px solid var(--portal-accent)", outlineOffset: "2px" } }}>
          <ListItemIcon sx={{ minWidth: 38 }}><item.icon size={19} /></ListItemIcon><ListItemText primary={item.href === "dashboard" && account.read_only ? "Call history" : item.label} slotProps={{ primary: { sx: { fontSize: 14, fontWeight: 500 } } }} />
        </ListItemButton>)}</List>
      </Box>;
    })}
    {account.support_admin && <button className="button support-return" onClick={async () => { try { await api("support-workspace", "POST", { customer_id: null }); window.location.href = "/admin"; } catch (e) { setError((e as Error).message); } }}>Return to admin</button>}
    <Box className="berry-user"><Avatar sx={{ bgcolor: "primary.light", color: "primary.dark", width: 36, height: 36 }}>{initials}</Avatar><Box sx={{ minWidth: 0, flex: 1 }}><strong>{account.display_name || "Workspace member"}</strong><small>{account.email}</small></Box><IconButton aria-label="Sign out" size="small" onClick={async () => { try { await api("logout", "POST"); window.location.href = "/login"; } catch (e) { setError((e as Error).message); } }}><LogOut size={18} /></IconButton></Box>
  </Box>;
  return <AccountContext.Provider value={account}><Box className="berry-shell">
    <a href="#main-content" className="skip-link">Skip to content</a>
    <AppBar position="fixed" color="inherit" elevation={0} className="berry-appbar"><Toolbar className="berry-toolbar"><IconButton aria-label="Open navigation" onClick={() => setMobile(true)} sx={{ display: { md: "none" }, mr: 1 }}><Menu size={21} /></IconButton><Typography variant="body2" color="text.secondary">{account.is_admin ? "Administration" : account.support_admin ? `Admin support · ${account.business_name}` : account.business_name} / <strong>{title}</strong></Typography>{(account.is_admin || account.support_admin) && <NativeSelect value={environment} onChange={event => void changeEnvironment(event.target.value as "production" | "development")} aria-label="Portal environment" className="portal-environment-select"><option value="production">Production</option><option value="development">Development</option></NativeSelect>}</Toolbar></AppBar>
    <Drawer variant="permanent" open sx={{ display: { xs: "none", md: "block" }, "& .MuiDrawer-paper": { width: 260, border: 0 } }}>{navigation}</Drawer>
    <Drawer variant="temporary" open={mobile} onClose={() => setMobile(false)} sx={{ display: { xs: "block", md: "none" }, "& .MuiDrawer-paper": { width: 260 } }}>{navigation}</Drawer>
    <Box component="main" id="main-content" className="berry-main">{error && <div role="alert">{error}</div>}{children}</Box>
  </Box></AccountContext.Provider>;
}
