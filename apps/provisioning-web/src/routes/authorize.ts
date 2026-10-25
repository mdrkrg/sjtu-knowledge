import { appPath } from "@/lib/app-path";

export function GET(): Response {
  return new Response(null, {
    status: 308,
    headers: { Location: appPath("courses"), "Cache-Control": "no-store" },
  });
}
