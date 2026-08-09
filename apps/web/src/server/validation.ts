import { WeKnoraApiError } from "@sjtu-knowledge/weknora-sdk";
import { isTimeoutError } from "ky";
import { z } from "zod";
import { errorFields, logger } from "./logging";
import { ActiveWorkspaceDeleteForbiddenError, WorkspaceAuthorizationError } from "./weknora/errors";

const title = z.string().trim().min(1).max(80);
export const workspaceIdTextSchema = z
  .string()
  .regex(/^[1-9]\d*$/)
  .refine((value) => Number.isSafeInteger(Number(value)));
export const switchWorkspaceIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const switchWorkspaceSchema = z.object({ workspace_id: switchWorkspaceIdSchema }).strict();
export const workspaceRoleSchema = z.enum(["owner", "admin", "contributor", "viewer"]);
export const createWorkspaceSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(500).optional(),
  })
  .strict();
export const updateWorkspaceSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field");
export const workspaceInvitationSchema = z
  .object({
    email: z.string().email(),
    role: workspaceRoleSchema,
    message: z.string().trim().max(500).optional(),
  })
  .strict();
export const workspaceInviteLinkSchema = z
  .object({ role: workspaceRoleSchema, message: z.string().trim().max(500).optional() })
  .strict();
export const workspaceMemberRoleSchema = z.object({ role: workspaceRoleSchema }).strict();
export const positiveIdSchema = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const workspacePageSchema = z.coerce.number().int().positive().max(10_000).default(1);
export const workspacePageSizeSchema = z.coerce.number().int().min(1).max(100).default(20);
export const createSessionSchema = z
  .object({
    workspace_id: workspaceIdTextSchema,
    title: title.default("新对话"),
    workflow_id: z.enum(["blank", "quiz", "cheatsheet", "crash-course"]).default("blank"),
  })
  .strict();
export const updateSessionSchema = z.object({ title }).strict();
const cardContentSchema = z
  .string()
  .transform((value) => value.trim())
  .refine((value) => Array.from(value).length >= 1 && Array.from(value).length <= 5000, {
    message: "Card content must contain 1-5,000 Unicode code points",
  });
export const createCardSchema = z
  .object({
    content: cardContentSchema,
    source_session_id: z.string().uuid(),
    source_message_id: z.string().uuid(),
  })
  .strict();
export const updateCardSchema = z.object({ content: cardContentSchema }).strict();
export const reorderCardsSchema = z.object({ card_ids: z.array(z.string().uuid()) }).strict();
const chatTagMentionSchema = z
  .object({
    id: z.string().trim().min(1),
    type: z.literal("tag"),
    kb_id: z.string().trim().min(1),
    name: z.string().optional(),
    kb_name: z.string().optional(),
  })
  .strict();
const scopeIdsSchema = z.array(z.string().trim().min(1));
export const chatRequestSchema = z
  .object({
    message: z
      .string()
      .transform((value) => value.trim())
      .refine((value) => Array.from(value).length >= 1 && Array.from(value).length <= 20_000, {
        message: "Message must contain 1-20,000 Unicode code points",
      }),
    knowledge_base_id: z.string().trim().min(1).optional(),
    knowledge_base_ids: scopeIdsSchema.optional(),
    knowledge_ids: scopeIdsSchema.optional(),
    tag_ids: scopeIdsSchema.optional(),
    mentioned_items: z.array(chatTagMentionSchema).optional(),
  })
  .strict()
  .refine((value) => !value.tag_ids?.length || value.knowledge_base_id !== undefined, {
    message: "Non-empty tag_ids require exactly one explicit knowledge_base_id",
    path: ["tag_ids"],
  });
export const idempotencyKeySchema = z.string().uuid();
export const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });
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
export function parsePositiveId(value: string, label: string): number {
  const result = positiveIdSchema.safeParse(value);
  if (!result.success) throw new ValidationError(`Invalid ${label}`);
  return result.data;
}
export function parseOptionalAttempt(query: URLSearchParams): number | undefined {
  const values = query.getAll("attempt");
  if (values.length === 0) return undefined;
  if (values.length !== 1) throw new ValidationError("Invalid attempt");
  return parsePositiveId(values[0] ?? "", "attempt");
}

export function parseWorkspacePage(value: string | null): number {
  const result = workspacePageSchema.safeParse(value ?? undefined);
  if (!result.success) throw new ValidationError("Invalid page");
  return result.data;
}

export function parseWorkspacePageSize(value: string | null): number {
  const result = workspacePageSizeSchema.safeParse(value ?? undefined);
  if (!result.success) throw new ValidationError("Invalid page size");
  return result.data;
}
export function errorResponse(error: unknown): Response {
  const apiError = (status: number, code: string, message: string, retryable = false): Response =>
    Response.json({ success: false, error: { code, message, retryable } }, { status });
  if (error instanceof WeKnoraApiError) {
    const status =
      error.status === 408
        ? 504
        : [400, 403, 404, 409, 413].includes(error.status)
          ? error.status
          : 502;
    const code =
      typeof error.code === "string" && error.code.trim()
        ? error.code
        : status === 409
          ? "PROVIDER_CONFLICT"
          : "PROVIDER_ERROR";
    return apiError(status, code, error.message, status >= 500);
  }
  if (
    error instanceof Error &&
    [
      "Invalid WeKnora upload ownership response",
      "Invalid WeKnora knowledge base ownership response",
    ].includes(error.message)
  )
    return Response.json({ success: false, error: error.message }, { status: 502 });
  if (isTimeoutError(error)) return apiError(504, "PROVIDER_ERROR", "Gateway timeout", true);
  const message = error instanceof Error ? error.message : "Internal server error";
  if (error instanceof Error && error.name === "InvalidCursorError")
    return apiError(400, "INVALID_CURSOR", "Invalid cursor");
  if (error instanceof Error && error.name === "SessionNotFoundError")
    return apiError(404, "SESSION_NOT_FOUND", "Session not found");
  if (error instanceof Error && error.name === "SessionBusyError")
    return apiError(409, "SESSION_BUSY", "Session busy", true);
  if (message.startsWith("Workspace not found:"))
    return apiError(404, "WORKSPACE_NOT_FOUND", "Workspace not found");
  if (
    error instanceof ValidationError ||
    message.startsWith("Invalid ") ||
    message.startsWith("Provide ")
  )
    return apiError(
      400,
      message.includes("Message") ? "INVALID_MESSAGE" : "INVALID_REQUEST",
      message,
    );
  if (error instanceof ActiveWorkspaceDeleteForbiddenError)
    return apiError(error.status, error.code, error.message);
  if (error instanceof WorkspaceAuthorizationError)
    return apiError(error.status, error.code, error.message);
  if (message.includes("not found")) return apiError(404, "SESSION_NOT_FOUND", "Session not found");
  if (message.includes("already exists") || message.includes("busy"))
    return apiError(409, "SESSION_BUSY", message, true);
  logger.error("request.unhandled_error", {
    ...errorFields(error, "internal_error"),
    failure_stage: "request_handler",
  });
  return apiError(500, "INTERNAL_ERROR", "Internal server error");
}
