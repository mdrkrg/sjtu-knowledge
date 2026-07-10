import ky from "ky";

const apiBaseUrl =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, "") ?? globalThis.location?.origin;

export const api = ky.create({
  ...(apiBaseUrl ? { prefix: apiBaseUrl } : {}),
  headers: {
    Accept: "application/json",
  },
  timeout: 10_000,
});
