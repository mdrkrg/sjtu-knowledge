import type { DaemonDeps } from "../deps.ts";

/**
 * Refresh one teacher's Canvas token and push the fresh credentials to every
 * active datasource of that teacher. Returns false when no token is stored or
 * the refresh fails, leaving the caller free to reauthorize the courses.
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

  // Confidential clients never rotate the refresh token, so the stored one
  // stays valid when the response omits it.
  const nextRefreshToken = refreshed.refreshToken ?? stored.encryptedRefreshToken;

  await deps.tokens.save({
    ...stored,
    encryptedAccessToken: refreshed.accessToken,
    encryptedRefreshToken: nextRefreshToken,
    lastRefreshedAt: new Date(),
  });

  const credentials = {
    access_token: refreshed.accessToken,
    refresh_token: nextRefreshToken,
  };
  const grants = await deps.grants.listByPrimaryTeacher(teacherEmail);
  for (const grant of grants) {
    if (grant.status !== "active" || grant.dsId === null) continue;
    await deps.weknora.putCredentials(grant.dsId, credentials);
  }
  return true;
}
