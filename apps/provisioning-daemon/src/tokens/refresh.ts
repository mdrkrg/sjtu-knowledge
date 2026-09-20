import { describeError } from "@sjtu-knowledge/provisioning-core";
import { isUnauthorized } from "../canvas.ts";
import type { DaemonDeps } from "../deps.ts";

export type TokenRetryOutcome<T> =
  | { kind: "value"; value: T; refreshed: boolean }
  | { kind: "unavailable"; reason: "no_token" | "refresh_failed" | "still_unauthorized" };

/** Decrypt the teacher's stored access token, or null when none is usable. */
async function loadAccessToken(deps: DaemonDeps, teacherEmail: string): Promise<string | null> {
  const stored = await deps.tokens.get(teacherEmail);
  if (stored === null) return null;
  try {
    return await deps.vault.decrypt(stored.encryptedAccessToken);
  } catch {
    // A corrupt envelope or a rotated vault key cannot be refreshed into a
    // usable token; treat it as absent so callers reauthorize the course
    // instead of failing every pass.
    return null;
  }
}

/**
 * Run a Canvas read with the teacher's stored token, refreshing once on a
 * 401 and retrying. The action receives the token to use, so no mutable
 * client state is shared across concurrent runs. Does not touch grants or
 * logs: callers decide how to recover when the token is unavailable.
 * Non-401 errors propagate unchanged.
 */
export async function withTeacherTokenRetry<T>(
  deps: DaemonDeps,
  teacherEmail: string,
  action: (accessToken: string) => Promise<T>,
): Promise<TokenRetryOutcome<T>> {
  const accessToken = await loadAccessToken(deps, teacherEmail);
  if (accessToken === null) return { kind: "unavailable", reason: "no_token" };
  try {
    return { kind: "value", value: await action(accessToken), refreshed: false };
  } catch (error) {
    if (!isUnauthorized(error)) throw error;
  }
  const refreshed = await refreshTeacherToken(deps, teacherEmail);
  if (!refreshed) return { kind: "unavailable", reason: "refresh_failed" };
  const freshToken = await loadAccessToken(deps, teacherEmail);
  if (freshToken === null) return { kind: "unavailable", reason: "refresh_failed" };
  try {
    return { kind: "value", value: await action(freshToken), refreshed: true };
  } catch (error) {
    if (isUnauthorized(error)) return { kind: "unavailable", reason: "still_unauthorized" };
    throw error;
  }
}

/**
 * Refresh one teacher's Canvas token and push the fresh credentials to every
 * active datasource of that teacher. Returns false when no token is stored or
 * the refresh fails, leaving the caller free to reauthorize the courses. A
 * failed credential push records the reason on the course and does not fail
 * the refresh: the vault already holds the fresh token and the watch loop's
 * credential-push convergence retries the push.
 */
export async function refreshTeacherToken(
  deps: DaemonDeps,
  teacherEmail: string,
): Promise<boolean> {
  const stored = await deps.tokens.get(teacherEmail);
  if (stored === null) return false;

  let refreshToken: string;
  let refreshed: { accessToken: string; refreshToken?: string };
  try {
    // The vault envelope must be decrypted before the OAuth grant can use it.
    refreshToken = await deps.vault.decrypt(stored.encryptedRefreshToken);
    refreshed = await deps.canvas.refreshToken(refreshToken);
  } catch {
    return false;
  }

  // Confidential clients never rotate the refresh token, so the stored vault
  // envelope stays valid when the response omits it. WeKnora always receives
  // plaintext: the decrypted envelope from the vault, never the envelope itself.
  const storedRefreshToken =
    refreshed.refreshToken === undefined
      ? stored.encryptedRefreshToken
      : await deps.vault.encrypt(refreshed.refreshToken);
  const weknoraRefreshToken = refreshed.refreshToken ?? refreshToken;

  await deps.tokens.save({
    ...stored,
    encryptedAccessToken: await deps.vault.encrypt(refreshed.accessToken),
    encryptedRefreshToken: storedRefreshToken,
    lastRefreshedAt: new Date(),
  });

  const credentials = {
    access_token: refreshed.accessToken,
    refresh_token: weknoraRefreshToken,
  };
  const grants = await deps.grants.listByActiveSyncTeacher(teacherEmail);
  for (const grant of grants) {
    if (grant.status !== "active" || grant.dsId === null || grant.tenantId === null) continue;
    try {
      await deps.weknora.putCredentials(grant.tenantId, grant.dsId, credentials);
      await deps.grants.clearCredentialPushRetry(grant.courseId);
    } catch (error) {
      // The token is fresh and stored; only the push failed, so the course
      // stays active and the grant's credential-push retry state owns the
      // follow-up instead of a one-off error string.
      await deps.grants.markCredentialPushPending(
        grant.courseId,
        `credential push failed: ${describeError(error)}`,
      );
    }
  }
  return true;
}
