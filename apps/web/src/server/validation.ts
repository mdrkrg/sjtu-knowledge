import { z } from "zod";

const title = z.string().trim().min(1).max(80);
export const createSessionSchema = z.object({
  title: title.default("新对话"),
  workflow_id: z.enum(["blank", "quiz", "cheatsheet", "crash-course"]).default("blank"),
});
export const updateSessionSchema = z.object({ title });
export const chatRequestSchema = z.object({
  message: z.string().min(1),
  document_ids: z.array(z.string()).min(1),
});
export const uuidSchema = z.string().uuid();

export class ValidationError extends Error {}
export async function parseJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw new ValidationError("Invalid JSON body");
  }
  const result = schema.safeParse(value);
  if (!result.success)
    throw new ValidationError(result.error.issues[0]?.message ?? "Invalid request");
  return result.data;
}
export function parseUuid(value: string): string {
  if (!uuidSchema.safeParse(value).success) throw new ValidationError("Invalid UUID");
  return value;
}
export function errorResponse(error: unknown): Response {
  if (error instanceof ValidationError)
    return Response.json({ detail: error.message }, { status: 422 });
  if (error instanceof Error && error.message.startsWith("Unknown document: "))
    return Response.json({ detail: error.message }, { status: 404 });
  if (error instanceof Error && error.message.startsWith("Session not found: "))
    return Response.json({ detail: error.message }, { status: 404 });
  throw error;
}
