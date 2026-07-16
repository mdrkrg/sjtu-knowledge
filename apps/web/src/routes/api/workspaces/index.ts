import { errorResponse } from "@/server/validation";
export async function GET(): Promise<Response> {
  return errorResponse(new Error("Workspace route removed"));
}
export async function POST(): Promise<Response> {
  return errorResponse(new Error("Workspace route removed"));
}
