export const toolNames = ["book_appointment", "create_order", "create_ticket"] as const;
export const standardTools = ["search_knowledge", "search_products", "send_whatsapp_message", "send_product_image"] as const;
export const toolLabels: Record<string, string> = {
  book_appointment: "Appointments",
  create_order: "Orders",
  create_ticket: "Support tickets",
};
export type Access = { is_admin: boolean; support_admin?: boolean; read_only: boolean; allowed_tools: string[]; environment?: "production" | "development" };
export const resourceTools: Record<string, string> = {
  appointments: "book_appointment", orders: "create_order", tickets: "create_ticket",
};
export function canAccessSection(user: Access, section: string) {
  if (user.is_admin) return user.environment === "development" ? ["dashboard", "inbound_calls", "messages", "appointments", "orders", "tickets", "agents", "knowledge", "catalogue", "connections", "settings", "payments", "admin", "analytics"].includes(section) : ["dashboard", "admin", "agents", "analytics"].includes(section);
  if (user.support_admin && section === "analytics") return true;
  if (section === "dashboard") return true;
  if (section === "inbound_calls") return true;
  if (section === "messages") return true;
  if (section === "admin" || section === "agents") return false;
  if (section === "onboarding") return true;
  return !user.read_only && (!resourceTools[section] || user.allowed_tools.includes(resourceTools[section]));
}
