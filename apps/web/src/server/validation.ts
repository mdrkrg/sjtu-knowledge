import { z } from "zod";

const title = z.string().trim().min(1).max(80);
const workspaceName = z.string().trim().min(1).max(60);
export const tenantIdSchema = z.coerce.number().int().positive();
export const switchWorkspaceSchema = z.object({ workspace_id: tenantIdSchema });
export const createSessionSchema = z.object({
  workspace_id: z.string().regex(/^\d+$/),
  title: title.default("新对话"),
  workflow_id: z.enum(["blank", "quiz", "cheatsheet", "crash-course"]).default("blank"),
});
export const updateSessionSchema = z.object({ title });
export const createWorkspaceSchema = z.object({
  name: workspaceName,
  description: z.string().trim().optional(),
});
export const updateWorkspaceSchema = z
  .object({ name: workspaceName.optional(), description: z.string().trim().optional() })
  .refine(
    (value) => value.name !== undefined || value.description !== undefined,
    "Provide a field to update",
  );
export const inviteSchema = z.object({
  user_id: z.string().min(1),
  role: z.enum(["viewer", "editor"]),
});
export const memberRoleSchema = z.object({ role: z.enum(["viewer", "editor"]) });
export const shareSchema = z.object({
  organization_id: z.string().min(1),
  permission: z.enum(["viewer", "editor"]),
});
export const createCardSchema = z.object({ content: z.string().trim().min(1).max(5000) });
export const reorderCardsSchema = z.object({ card_ids: z.array(z.string().uuid()) });
export const chatRequestSchema = z.object({
  message: z.string().min(1),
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
export function parseTenantId(value: string): number {
  const result = tenantIdSchema.safeParse(value);
  if (!result.success) throw new ValidationError("Invalid tenant ID");
  return result.data;
}
export function errorResponse(error: unknown): Response {
  const message = error instanceof Error ? error.message : "Internal server error";
  if (
    error instanceof ValidationError ||
    message.startsWith("Invalid ") ||
    message.startsWith("Provide ") ||
    message === "Cannot modify owner" ||
    message === "Cannot remove owner"
  )
    return Response.json({ success: false, error: message }, { status: 400 });
  if (message === "Forbidden")
    return Response.json({ success: false, error: message }, { status: 403 });
  if (message.includes("not found"))
    return Response.json({ success: false, error: message }, { status: 404 });
  if (
    message.includes("already exists") ||
    message === "Cannot delete the last workspace" ||
    message === "Share already exists"
  )
    return Response.json({ success: false, error: message }, { status: 409 });
  throw error;
}
