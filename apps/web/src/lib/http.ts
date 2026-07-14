import ky from "ky";

export function apiUrl(path: string, origin?: string): string {
  const normalized = `/${path.replace(/^\/+/, "")}`;
  return origin ? new URL(normalized, origin).toString() : normalized;
}

export const api = ky.create({
  baseUrl: typeof location === "undefined" ? "http://localhost" : location.origin,
  headers: { Accept: "application/json" },
  timeout: 10_000,
});
