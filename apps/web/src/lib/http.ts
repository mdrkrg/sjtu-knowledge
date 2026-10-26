import { joinApiPath } from "@sjtu-knowledge/frontend-utils/app-path";
import ky from "ky";
import { appPath } from "./app-path";

export function apiUrl(path: string): string {
  return joinApiPath(import.meta.env.BASE_URL, path);
}

const apiBaseUrl = appPath("api/");

export const api = ky.create({
  baseUrl: new URL(
    apiBaseUrl,
    typeof location === "undefined" ? "http://localhost" : location.origin,
  ),
  credentials: "same-origin",
  headers: { Accept: "application/json" },
  timeout: 10_000,
});

export function oauthStartUrl(): string {
  return apiUrl("auth/oauth/start");
}

export function documentDownloadUrl(documentId: string, workspaceId: string): string {
  const query = new URLSearchParams({ workspace_id: workspaceId });
  return apiUrl(`documents/${encodeURIComponent(documentId)}/download?${query}`);
}

export function markdownResourceUrl(path: string): string {
  return path.startsWith("/api/") ? apiUrl(path.slice("/api/".length)) : path;
}
