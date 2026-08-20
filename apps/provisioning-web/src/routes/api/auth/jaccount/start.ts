import { randomBytes } from "node:crypto";
import { jAccountAuthorizationUrl } from "@/server/auth/jaccount";

export async function GET(): Promise<Response> {
  const state = randomBytes(24).toString("base64url");
  return new Response(null, {
    status: 303,
    headers: {
      Location: jAccountAuthorizationUrl(state).href,
      "Set-Cookie": `jaccount_state=${state}; Path=/; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
      "Cache-Control": "no-store",
    },
  });
}
