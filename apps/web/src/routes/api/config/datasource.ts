import type { CanvasDataSourceConfig } from "@/shared/contracts";

function dataSourceUrl(): string | null {
  const value = process.env.WEKNORA_DATASOURCE_URL;
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function GET(): Response {
  const url = dataSourceUrl();
  const data: CanvasDataSourceConfig = { configured: url !== null, url };
  return Response.json({ success: true, data });
}
