import { z } from "zod";
import type { FakeCanvasSeedSpec } from "../fakes/canvas.ts";
import galleryFixture from "./fixtures/portal-gallery.json" with { type: "json" };

export const SANDBOX_TEACHER = "teacher@portal.local";
export const SANDBOX_ADMIN = "admin@portal.local";
export const SANDBOX_STUDENT = "student@portal.local";
export const SANDBOX_COLLEAGUE = "colleague@portal.local";

const nonNegativeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const syncEntrySchema = z.strictObject({
  status: z.enum(["success", "partial", "failed", "running"]),
  minutesAgo: nonNegativeInteger,
  error: z.string().optional(),
});
const galleryCourseSchema = z.strictObject({
  key: z.string().min(1),
  name: z.string().min(1),
  auth: z.enum(["pending", "active", "revoking", "revoked", "revoke_failed"]).nullable(),
  grant: z
    .enum([
      "pending",
      "active",
      "error",
      "reauthorize",
      "archived",
      "deleting",
      "delete_error",
      "purged",
    ])
    .nullable(),
  workspace: z.boolean(),
  visible: z.boolean().optional(),
  spring: z.boolean().optional(),
  error: z.string().optional(),
  content: z.array(syncEntrySchema).optional(),
  roster: z.array(syncEntrySchema).optional(),
  paused: z.string().optional(),
  secondTeacher: z.boolean().optional(),
  students: z.strictObject({ active: nonNegativeInteger, left: nonNegativeInteger }).optional(),
  retry: z
    .strictObject({
      operation: z.enum(["credentialPush", "delete", "syncRequest"]),
      attempts: nonNegativeInteger,
      error: z.string(),
      exhausted: z.boolean().optional(),
      nextMinutes: nonNegativeInteger.optional(),
    })
    .optional(),
  dlq: z
    .array(
      z.strictObject({
        operation: z.string().min(1),
        error: z.string().nullable(),
        retries: nonNegativeInteger,
        nextMinutes: nonNegativeInteger.optional(),
      }),
    )
    .optional(),
});
const galleryCoursesSchema = z.array(galleryCourseSchema).superRefine((courses, context) => {
  const keys = new Set<string>();
  for (const [index, course] of courses.entries()) {
    if (keys.has(course.key)) {
      context.addIssue({ code: "custom", message: "Duplicate gallery key", path: [index, "key"] });
    }
    keys.add(course.key);
  }
});

export type GalleryCourse = z.infer<typeof galleryCourseSchema>;

// Layout-only fixture: never pass this data directly to daemon commands.
export const GALLERY_COURSES = galleryCoursesSchema.parse(galleryFixture);

export function portalCanvasSeed(mode: "interactive" | "gallery"): FakeCanvasSeedSpec {
  return {
    users: [
      {
        name: "沙箱教师",
        email: SANDBOX_TEACHER,
        loginId: "teacher",
        sisUserId: "sandbox-teacher",
      },
      { name: "沙箱管理员", email: SANDBOX_ADMIN, loginId: "admin", sisUserId: "sandbox-admin" },
      {
        name: "沙箱学生",
        email: SANDBOX_STUDENT,
        loginId: "student",
        sisUserId: "sandbox-student",
      },
      {
        name: "共同授课教师",
        email: SANDBOX_COLLEAGUE,
        loginId: "colleague",
        sisUserId: "sandbox-colleague",
      },
    ],
    terms: [
      { key: "fall", name: "2026-2027 秋季学期" },
      { key: "spring", name: "2026-2027 春季学期" },
    ],
    courses:
      mode === "interactive"
        ? ["交互课程 · 授权与同步", "交互课程 · 故障与恢复"].map((name, index) => ({
            key: `interactive-${index + 1}`,
            name,
            code: `DEV-${index + 1}`,
            termKey: "fall",
            teacherEmails: [SANDBOX_TEACHER],
            studentEmails: [SANDBOX_STUDENT],
          }))
        : GALLERY_COURSES.map((course) => ({
            key: course.key,
            name: course.name,
            code: `FIX-${course.key}`,
            termKey: course.spring ? "spring" : "fall",
            teacherEmails:
              course.visible === false
                ? []
                : [SANDBOX_TEACHER, ...(course.secondTeacher ? [SANDBOX_COLLEAGUE] : [])],
            studentEmails: [],
          })),
  };
}
