import { randomBytes } from "node:crypto";
import {
  contentSyncLog,
  courseTeachers,
  decodeVaultKey,
  dlq,
  encryptEnvelope,
  enrollments,
  grants,
  rosterSyncLog,
  tokens,
} from "@sjtu-knowledge/provisioning-core";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Client } from "pg";
import type { FakeCanvasSeedResult } from "../fakes/canvas.ts";
import type { FakeServer } from "../fakes/support.ts";
import { E2E_CANVAS_CLIENT_ID, E2E_CANVAS_CLIENT_SECRET } from "../harness/apps.ts";
import type { DevPortalConfig } from "./portal-config.ts";
import type { PortalMode } from "./portal-protocol.ts";
import {
  GALLERY_COURSES,
  type GalleryCourse,
  portalCanvasSeed,
  SANDBOX_ADMIN,
  SANDBOX_COLLEAGUE,
  SANDBOX_STUDENT,
  SANDBOX_TEACHER,
} from "./portal-scenarios.ts";

interface PortalFakes {
  canvas: FakeServer;
  weknora: FakeServer;
  controlToken: string;
}

type PortalDatabase = NodePgDatabase<Record<string, never>>;
type SeededCourse = FakeCanvasSeedResult["courses"][number];
type SeededTerm = FakeCanvasSeedResult["terms"][number] | undefined;

function dateMinutesAgo(minutes: number): Date {
  return new Date(Date.now() - minutes * 60_000);
}

async function requestFakeControl<T>(
  fake: FakeServer,
  controlToken: string,
  endpoint: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(`${fake.url}/__test/${endpoint}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "X-Fake-Control-Token": controlToken },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`${fake.name} ${endpoint} failed (${response.status})`);
  return (await response.json()) as T;
}

async function requestGalleryCredential(config: DevPortalConfig, canvas: FakeServer) {
  const redirectUri = `${config.portalOrigin}/api/auth/canvas/callback`;
  const authorizeUrl = new URL(`${canvas.url}/login/oauth2/auth`);
  authorizeUrl.search = new URLSearchParams({
    client_id: E2E_CANVAS_CLIENT_ID,
    redirect_uri: redirectUri,
    state: randomBytes(16).toString("hex"),
  }).toString();
  const authorized = await fetch(authorizeUrl, {
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
  const location = authorized.headers.get("location");
  if (!location) throw new Error("Gallery fake OAuth authorization failed");
  const response = await fetch(`${canvas.url}/login/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: E2E_CANVAS_CLIENT_ID,
      client_secret: E2E_CANVAS_CLIENT_SECRET,
      redirect_uri: redirectUri,
      code: new URL(location).searchParams.get("code"),
    }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Gallery fake OAuth token exchange failed");
  return (await response.json()) as { access_token: string; refresh_token: string };
}

function buildGalleryGrantValues(
  course: GalleryCourse,
  canvas: SeededCourse,
  term: SeededTerm,
): typeof grants.$inferInsert {
  const values: typeof grants.$inferInsert = {
    courseId: canvas.id,
    activeSyncTeacherEmail: SANDBOX_TEACHER,
    activeSyncTeacherSisUserId: "sandbox-teacher",
    status: course.grant ?? "pending",
    courseName: course.name,
    courseCode: canvas.code,
    ltiContextId: canvas.ltiContextId,
    termId: term ? String(term.id) : null,
    termName: term?.name,
    lastSyncError: course.error,
    tenantId: course.workspace ? `gallery-tenant-${canvas.id}` : null,
    kbId: course.workspace ? `gallery-kb-${canvas.id}` : null,
    dsId: course.workspace ? `gallery-ds-${canvas.id}` : null,
    syncPausedAt: course.paused ? dateMinutesAgo(60) : null,
    syncPauseAppliedAt: course.paused ? dateMinutesAgo(60) : null,
    syncPausedBy: course.paused ? SANDBOX_ADMIN : null,
    syncPauseReason: course.paused,
  };
  if (!course.retry) return values;

  const retry = course.retry;
  Object.assign(values, {
    [`${retry.operation}Attempts`]: retry.attempts,
    [`${retry.operation}LastError`]: retry.error,
    [`${retry.operation}ExhaustedAt`]: retry.exhausted ? dateMinutesAgo(5) : null,
    [`${retry.operation}NextRetryAt`]:
      retry.nextMinutes === undefined ? null : dateMinutesAgo(-retry.nextMinutes),
  });
  return values;
}

async function seedGalleryCourse(
  db: PortalDatabase,
  client: Client,
  seed: FakeCanvasSeedResult,
  course: GalleryCourse,
): Promise<void> {
  const canvas = seed.courses.find((entry) => entry.key === course.key);
  if (!canvas) throw new Error(`Canvas did not seed ${course.key}`);
  const term = seed.terms.find((entry) => entry.key === (course.spring ? "spring" : "fall"));
  if (course.grant) {
    await db.insert(grants).values(buildGalleryGrantValues(course, canvas, term));
  }
  if (course.auth) {
    await db.insert(courseTeachers).values({
      courseId: canvas.id,
      teacherEmail: SANDBOX_TEACHER,
      status: course.auth,
      revokedAt: course.auth === "revoked" ? dateMinutesAgo(60) : null,
    });
    if (course.auth === "active") {
      await client.query(
        "INSERT INTO portal_consents (teacher_email, course_id, authorized_at, confirmed_at, policy_version) VALUES ($1, $2, now(), now(), $3)",
        [SANDBOX_TEACHER, canvas.id, "unversioned"],
      );
    }
  }
  if (course.secondTeacher) {
    await db.insert(courseTeachers).values({
      courseId: canvas.id,
      teacherEmail: SANDBOX_COLLEAGUE,
      status: "active",
    });
  }
  for (const entry of course.content ?? []) {
    await db.insert(contentSyncLog).values({
      courseId: canvas.id,
      status: entry.status,
      error: entry.error,
      startedAt: dateMinutesAgo(entry.minutesAgo + 10),
      finishedAt:
        entry.status === "running" ? null : dateMinutesAgo(Math.max(entry.minutesAgo - 5, 1)),
      observedAt: dateMinutesAgo(entry.minutesAgo),
    });
  }
  for (const entry of course.roster ?? []) {
    await db.insert(rosterSyncLog).values({
      courseId: canvas.id,
      status: entry.status,
      error: entry.error,
      runAt: dateMinutesAgo(entry.minutesAgo),
    });
  }
  for (const entry of course.dlq ?? []) {
    await db.insert(dlq).values({
      courseId: canvas.id,
      operation: entry.operation,
      payload: { courseId: canvas.id, op: entry.operation },
      error: entry.error,
      retries: entry.retries,
      nextRetryAt: dateMinutesAgo(-(entry.nextMinutes ?? 0)),
    });
  }
  for (const status of ["active", "left"] as const) {
    const count = course.students?.[status] ?? 0;
    for (let index = 1; index <= count; index++) {
      await db.insert(enrollments).values({
        courseId: canvas.id,
        studentSisUserId: `S${canvas.id}-${status}-${index}`,
        studentEmail: `student-${index}@portal.local`,
        weknoraUserId: `gallery-${canvas.id}-${index}`,
        status,
      });
    }
  }
}

async function seedGalleryWorld(
  db: PortalDatabase,
  client: Client,
  config: DevPortalConfig,
  canvas: FakeServer,
  seed: FakeCanvasSeedResult,
): Promise<void> {
  // Use the fake provider's real OAuth flow instead of hand-writing credentials.
  const credential = await requestGalleryCredential(config, canvas);
  const vaultKey = decodeVaultKey(config.portalEnv.VAULT_ENCRYPTION_KEY ?? "");
  await db.insert(tokens).values({
    teacherEmail: SANDBOX_TEACHER,
    encryptedAccessToken: encryptEnvelope(credential.access_token, vaultKey),
    encryptedRefreshToken: encryptEnvelope(credential.refresh_token, vaultKey),
    expiresAt: new Date(Date.now() + 3600_000),
  });
  for (const course of GALLERY_COURSES) {
    await seedGalleryCourse(db, client, seed, course);
  }
}

/** Coordinate resets across the persistent database and in-memory fake upstreams. */
export function createPortalWorld(config: DevPortalConfig, client: Client, fakes: PortalFakes) {
  const db = drizzle(client);
  let mode: PortalMode = "interactive";
  let ready = false;
  let reason = "测试数据还没准备好，请稍候。";
  let seeded: FakeCanvasSeedResult | undefined;
  let courseNames = new Map<string, string>();
  const selectFakeLogin = async (role: "teacher" | "admin") => {
    const email = role === "teacher" ? SANDBOX_TEACHER : SANDBOX_ADMIN;
    const id = seeded?.users.find((user) => user.email === email)?.id;
    if (!id) throw new Error("Sandbox user not seeded");
    await requestFakeControl(fakes.canvas, fakes.controlToken, "config", { loginAsUserId: id });
  };

  const replaceWorld = async (nextMode: PortalMode, clearDatabase: boolean) => {
    ready = false;
    reason = "正在清空并重新准备测试数据，请稍候。";
    try {
      // Database and fake resets are not atomic; stay unavailable until both are rebuilt.
      await requestFakeControl(fakes.canvas, fakes.controlToken, "reset", {});
      await requestFakeControl(fakes.weknora, fakes.controlToken, "reset", {});
      const canvasSeed = portalCanvasSeed(nextMode);
      const seed = await requestFakeControl<FakeCanvasSeedResult>(
        fakes.canvas,
        fakes.controlToken,
        "seed",
        canvasSeed,
      );
      seeded = seed;
      courseNames = new Map(canvasSeed.courses.map((course) => [course.key, course.name]));
      await selectFakeLogin("teacher");
      await client.query("BEGIN");
      try {
        if (clearDatabase)
          await client.query(
            `TRUNCATE grants, course_teachers, tokens, enrollments, roster_sync_log, content_sync_log, dlq,
           portal_sessions, portal_oauth_transactions, portal_consents, portal_admin_allowlist, portal_audit_events RESTART IDENTITY`,
          );
        await client.query("INSERT INTO portal_admin_allowlist (email) VALUES ($1)", [
          SANDBOX_ADMIN,
        ]);
        if (nextMode === "gallery") {
          await seedGalleryWorld(db, client, config, fakes.canvas, seed);
        }
        await client.query(
          "INSERT INTO portal_sandbox_world (id, mode) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET mode = $1",
          [nextMode],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
      mode = nextMode;
      ready = true;
      reason = "测试数据已准备好，请重新登录 Portal。";
    } catch (error) {
      reason = "重置未完成，暂时不能继续操作。请查看日志，再重新重置测试数据。";
      throw error;
    }
  };

  return {
    async initialize() {
      await client.query(
        "CREATE TABLE IF NOT EXISTS portal_sandbox_world (id integer PRIMARY KEY CHECK (id = 1), mode text NOT NULL)",
      );
      const saved = await client.query<{ mode: PortalMode }>(
        "SELECT mode FROM portal_sandbox_world WHERE id = 1",
      );
      const data = await client.query<{ exists: boolean }>(`SELECT EXISTS (
        SELECT 1 FROM grants UNION ALL SELECT 1 FROM tokens UNION ALL SELECT 1 FROM course_teachers
        UNION ALL SELECT 1 FROM portal_sessions UNION ALL SELECT 1 FROM portal_admin_allowlist
      ) AS exists`);
      // Persisted rows cannot reuse IDs or tokens from restarted in-memory fakes.
      if (saved.rows.length || data.rows[0]?.exists) {
        mode = saved.rows[0]?.mode ?? "interactive";
        reason =
          "上次的测试记录还在，但模拟服务已重启。请先重置测试数据再开始操作；重置会清空现有记录。";
      } else await replaceWorld("interactive", false);
    },
    state: () => ({
      mode,
      ready,
      reason,
      courses:
        seeded?.courses.map((course) => ({
          id: course.id,
          name: courseNames.get(course.key) ?? course.key,
        })) ?? [],
    }),
    reset: (nextMode: PortalMode) => replaceWorld(nextMode, true),
    async login(role: "teacher" | "admin") {
      if (!ready) throw new Error("Sandbox requires reset");
      await selectFakeLogin(role);
      // Real fake-LTI launch for both worlds. No directly minted session cookie.
      return { url: `${fakes.canvas.url}/user-navigation/portal` };
    },
    async dropStudent(courseId: number) {
      if (!ready || mode !== "interactive") throw new Error("Interactive world required");
      if (!seeded?.courses.some((course) => course.id === courseId))
        throw new Error("Unknown sandbox course");
      await requestFakeControl(fakes.canvas, fakes.controlToken, "enrollments/drop", {
        courseId,
        userEmail: SANDBOX_STUDENT,
      });
    },
    async failNextProvision() {
      if (!ready || mode !== "interactive") throw new Error("Interactive world required");
      await requestFakeControl(fakes.weknora, fakes.controlToken, "config", {
        platform: {
          method: "POST",
          path: "/api/v1/tenants",
          status: 502,
          body: {
            success: false,
            error: { code: 502, message: "sandbox one-shot provisioning failure" },
          },
        },
      });
    },
  };
}
