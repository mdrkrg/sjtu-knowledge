import { decodeJwt } from "jose";
import { z } from "zod";

const claimsSchema = z.object({
  sub: z.string().min(1),
  name: z.string().min(1),
  aud: z.union([z.string(), z.array(z.string())]),
  iss: z.string().url(),
  exp: z.number().int(),
});
const tokenSchema = z.object({ id_token: z.string().min(1) });

function configuredOrigin(): URL {
  const raw = process.env.APP_PUBLIC_ORIGIN;
  if (!raw) throw new Error("APP_PUBLIC_ORIGIN is required");
  return new URL(raw);
}

export function jAccountAuthorizationUrl(state: string): URL {
  const clientId = process.env.JACCOUNT_CLIENT_ID;
  if (!clientId) throw new Error("JACCOUNT_CLIENT_ID is required");
  const url = new URL("https://jaccount.sjtu.edu.cn/oauth2/authorize");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set(
    "redirect_uri",
    new URL("/api/auth/jaccount/callback", configuredOrigin()).href,
  );
  url.searchParams.set("state", state);
  return url;
}

export async function exchangeJAccountCode(
  code: string,
): Promise<{ email: string; displayName: string }> {
  const clientId = process.env.JACCOUNT_CLIENT_ID;
  const clientSecret = process.env.JACCOUNT_CLIENT_SECRET;
  const domain = process.env.JACCOUNT_EMAIL_DOMAIN;
  if (!clientId || !clientSecret || !domain)
    throw new Error("jAccount configuration is incomplete");
  const response = await fetch("https://jaccount.sjtu.edu.cn/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: new URL("/api/auth/jaccount/callback", configuredOrigin()).href,
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });
  if (!response.ok) throw new Error("jAccount token exchange failed");
  const token = tokenSchema.parse(await response.json());
  const claims = claimsSchema.parse(decodeJwt(token.id_token));
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const expectedIssuer = process.env.JACCOUNT_ISSUER ?? "https://jaccount.sjtu.edu.cn";
  if (
    !audience.includes(clientId) ||
    claims.iss !== expectedIssuer ||
    claims.exp <= Date.now() / 1000
  )
    throw new Error("Invalid jAccount identity claims");
  return { email: `${claims.sub}@${domain}`.toLowerCase(), displayName: claims.name };
}
