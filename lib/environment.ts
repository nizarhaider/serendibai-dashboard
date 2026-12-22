import { cookies } from "next/headers";

export async function isDevelopmentEnvironment() {
  return (await cookies()).get("portal_environment")?.value === "development";
}

export async function rejectDevelopmentEnvironment() {
  if (await isDevelopmentEnvironment()) return Response.json({ error: "This action is unavailable in Development." }, { status: 403 });
  return null;
}
