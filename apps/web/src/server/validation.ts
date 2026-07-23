import { WeKnoraApiError } from "@sjtu-knowledge/weknora-sdk";
import { isTimeoutError } from "ky";
import { z } from "zod";
import { errorFields, logger } from "./logging";

const title = z.string().trim().min(1).max(80);
export const workspaceIdTextSchema = z
  .string()
  .regex(/^[1-9]\d*$/)
  .refine((value) => Number.isSafeInteger(Number(value)));
export const switchWorkspaceIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const switchWorkspaceSchema = z.object({ workspace_id: switchWorkspaceIdSchema });
export const createSessionSchema = z.object({
  workspace_id: workspaceIdTextSchema,
  title: title.default("新对话"),
  workflow_id: z.enum(["blank", "quiz", "cheatsheet", "crash-course"]).default("blank"),
});
export const updateSessionSchema = z.object({ title });
export const createCardSchema = z.object({ content: z.string().trim().min(1).max(5000) });
export const reorderCardsSchema = z.object({ card_ids: z.array(z.string().uuid()) });
export const chatRequestSchema = z.object({
  message: z.string().min(1),
  knowledge_ids: z.array(z.string().trim().min(1)).optional(),
});
export const uuidSchema = z.string().uuid();
export const knowledgeBaseNameSchema = z.string().trim().min(1).max(120);
export const createKnowledgeBaseSchema = z
  .object({
    name: knowledgeBaseNameSchema,
    description: z.string().optional(),
    type: z.enum(["document", "faq"]).default("document"),
  })
  .strict();
export const updateKnowledgeBaseSchema = z
  .object({
    name: knowledgeBaseNameSchema.optional(),
    description: z.string().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field");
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
export function parseWorkspaceId(value: string): number {
  if (!workspaceIdTextSchema.safeParse(value).success)
    throw new ValidationError("Invalid workspace ID");
  return Number(value);
}
export function errorResponse(error: unknown): Response {
  if (error instanceof WeKnoraApiError) {
    const status =
      error.status === 408
        ? 504
        : [400, 403, 404, 409, 413].includes(error.status)
          ? error.status
          : 502;
    return Response.json({ success: false, error: error.message }, { status });
  }
  if (isTimeoutError(error))
    return Response.json(
      { success: false, error: error instanceof Error ? error.message : "Gateway timeout" },
      { status: 504 },
    );
  if (
    error instanceof Error &&
    [
      "Invalid WeKnora upload ownership response",
      "Invalid WeKnora knowledge base ownership response",
    ].includes(error.message)
  )
    return Response.json({ success: false, error: error.message }, { status: 502 });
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
  logger.error("request.unhandled_error", {
    ...errorFields(error, "internal_error"),
    failure_stage: "request_handler",
  });
  throw error;
}
