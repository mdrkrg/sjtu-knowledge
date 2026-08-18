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
    deps.canvas.setAccessToken(refreshed.accessToken);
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
  const grants = await deps.grants.listByPrimaryTeacher(teacherEmail);
  for (const grant of grants) {
    if (grant.status !== "active" || grant.dsId === null || grant.tenantId === null) continue;
    await deps.weknora.putCredentials(grant.tenantId, grant.dsId, credentials);
  }
  return true;
}
