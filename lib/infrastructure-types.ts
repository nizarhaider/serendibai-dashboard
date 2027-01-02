export const infrastructureCategories = [
  { id: "aws", label: "AWS · server" },
  { id: "neon", label: "Neon · database" },
  { id: "vercel", label: "Vercel · deployment" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "other", label: "Other infrastructure (excluding Gemini)" },
] as const;

export type InfrastructureCategory = typeof infrastructureCategories[number]["id"];
export type InfrastructureEntry = {
  category: InfrastructureCategory;
  amount: number | null;
  currency: "LKR" | "USD";
  exchange_rate: number | null;
  rate_date: string | null;
  amount_lkr: number | null;
  status: "unknown" | "estimated" | "actual";
  source: string;
  updated_at: string | null;
};

