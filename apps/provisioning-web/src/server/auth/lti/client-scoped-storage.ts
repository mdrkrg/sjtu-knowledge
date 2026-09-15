import type { LTILaunchConfig, LTIStorage } from "@lti-tool/core";

/**
 * Wraps an LTI storage adapter so launch configs resolve from the registered
 * platform (`iss` + `client_id`) instead of from a deployment row.
 *
 * The upstream PostgreSQL and Memory adapters look up `getLaunchConfig` by
 * inner-joining the deployments table, which forces callers to pre-register a
 * deployment before `verifyLaunch` can resolve the platform JWKS. That
 * pre-registration runs before the id_token is signature-verified, so
 * unauthenticated traffic can insert rows (bounded only by a row cap) and, once
 * the cap is hit, persistently block new deployments.
 *
 * LTI 1.3 identifies the platform by issuer; the deployment id is a claim, not
 * a JWKS key. Resolving the config from the pinned client removes the
 * pre-registration requirement, so deployments are recorded only after a launch
 * is verified (bookkeeping), never before.
 */
export function withClientScopedLaunchConfig(inner: LTIStorage): LTIStorage {
  return new Proxy(inner, {
    get(target, property) {
      if (property === "getLaunchConfig") {
        return (iss: string, clientId: string, deploymentId: string) =>
          resolveClientLaunchConfig(target, iss, clientId, deploymentId);
      }
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function resolveClientLaunchConfig(
  storage: LTIStorage,
  iss: string,
  clientId: string,
  deploymentId: string,
): Promise<LTILaunchConfig | undefined> {
  const client = (await storage.listClients()).find(
    (candidate) => candidate.iss === iss && candidate.clientId === clientId,
  );
  if (!client) return undefined;
  return {
    iss: client.iss,
    clientId: client.clientId,
    deploymentId,
    authUrl: client.authUrl,
    tokenUrl: client.tokenUrl,
    jwksUrl: client.jwksUrl,
  };
}
