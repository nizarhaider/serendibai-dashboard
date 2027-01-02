import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { session } from "@/lib/auth";
import { PortalShell } from "@/components/portal-shell";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await session();
  if (!user) redirect("/login");
  if (!user.is_admin && !user.onboarding_completed) redirect("/onboarding");
  const environment = user.is_admin || user.support_admin ? (await cookies()).get("portal_environment")?.value === "development" ? "development" : "production" : "production";
  const devAdmin = environment === "development" && (user.is_admin || user.support_admin);
  return <PortalShell account={{ customer_id: user.customer_id, business_name: user.business_name, display_name: user.display_name, email: user.email, environment, full_admin: user.is_admin && !user.support_admin, cache_scope: `${environment}:${user.email}:${user.customer_id}`, support_admin: devAdmin ? false : user.support_admin, is_admin: devAdmin || user.is_admin, read_only: user.read_only, allowed_tools: user.allowed_tools }}>{children}</PortalShell>;
}
