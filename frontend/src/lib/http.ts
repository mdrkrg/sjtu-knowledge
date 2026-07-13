import ky from "ky";

const apiBaseUrl =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, "") ??
  globalThis.location?.origin ??
  "http://localhost";

export function apiUrl(path: string): string {
  const normalized = path.replace(/^\/+/, "");
  return apiBaseUrl ? `${apiBaseUrl}/${normalized}` : `/${normalized}`;
}

export const api = ky.create({
  ...(apiBaseUrl ? { prefix: apiBaseUrl } : {}),
  headers: {
    Accept: "application/json",
  },
  timeout: 10_000,
});
