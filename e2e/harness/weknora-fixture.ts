import type { RecordedRequest } from "../fakes/support";
import type { FakeWeknoraInjectors, FakeWeknoraPlatformFailure } from "../fakes/weknora";
import type { E2eConfig } from "./config";

/**
 * HTTP helpers to arrange fake-WeKnora state and inspect its request log.
 * All platform calls carry the X-API-Key the daemon would present.
 */

interface Envelope<T> {
  success: boolean;
  data?: T;
}

function apiHeaders(config: E2eConfig, tenantId?: number): Record<string, string> {
  return {
    "X-API-Key": config.weknoraPlatformApiKey,
    ...(tenantId !== undefined ? { "X-Tenant-ID": String(tenantId) } : {}),
    "Content-Type": "application/json",
  };
}

async function post<T>(
  config: E2eConfig,
  path: string,
  body: unknown,
  tenantId?: number,
): Promise<{ status: number; payload: T }> {
  // Raw body: some fork endpoints answer a bare shape instead of the envelope,
  // so the envelope must stay an explicit part of each caller's type.
  const response = await fetch(`${config.weknoraBaseUrl}${path}`, {
    method: "POST",
    headers: apiHeaders(config, tenantId),
    body: JSON.stringify(body),
  });
  return { status: response.status, payload: (await response.json()) as T };
}

export async function createWeknoraTenant(
  config: E2eConfig,
  name: string,
  externalId?: string,
): Promise<{ id: number; name: string }> {
  const { status, payload } = await post<Envelope<{ id: string; name: string }>>(
    config,
    "/api/v1/tenants",
    { name, external_id: externalId },
  );
  if (status !== 201) {
    throw new Error(`create tenant failed: ${status} ${JSON.stringify(payload)}`);
  }
  return { id: Number(payload.data?.id), name: payload.data?.name ?? name };
}

export async function createWeknoraUser(
  config: E2eConfig,
  input: { username: string; email: string },
): Promise<string> {
  // The fork's CreateSystemUserResponse is a bare `{user, generated_password}`
  // body, not the `{success, data}` envelope: reading `.data.user.id` here
  // silently yields "undefined" and every ticket minted for that id fails
  // redeem downstream.
  const { status, payload } = await post<{ user?: { id?: string } }>(
    config,
    "/api/v1/system/admin/users/create",
    input,
  );
  if (status !== 200 && status !== 201) {
    throw new Error(`create user failed: ${status} ${JSON.stringify(payload)}`);
  }
  const userId = payload.user?.id;
  if (!userId) {
    throw new Error(`create user returned no user id: ${JSON.stringify(payload)}`);
  }
  return String(userId);
}

export async function addWeknoraMember(
  config: E2eConfig,
  tenantId: number,
  email: string,
  role: "admin" | "contributor" | "viewer" | "owner",
): Promise<string> {
  const { status, payload } = await post<Envelope<{ user_id: string }>>(
    config,
    `/api/v1/tenants/${tenantId}/members`,
    { email, role },
    tenantId,
  );
  if (status !== 201) {
    throw new Error(`add member failed: ${status} ${JSON.stringify(payload)}`);
  }
  return String(payload.data?.user_id);
}

export async function mintWeknoraTicket(
  config: E2eConfig,
  input: { userId: string; contextId?: string | null; roles?: string[] },
): Promise<string> {
  const response = await fetch(`${config.weknoraBaseUrl}/__test/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user_id: input.userId,
      context_id: input.contextId ?? null,
      roles: input.roles ?? [],
    }),
  });
  if (!response.ok) {
    throw new Error(`mint ticket failed: ${response.status} ${await response.text()}`);
  }
  const payload = (await response.json()) as { ticket: string };
  return payload.ticket;
}

export async function configureWeknoraInjectors(
  config: E2eConfig,
  injectors: FakeWeknoraInjectors,
): Promise<void> {
  const response = await fetch(`${config.weknoraBaseUrl}/__test/config`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(injectors),
  });
  if (!response.ok) throw new Error(`configure injectors failed: ${response.status}`);
}

/** Clear every injector; the config endpoint merges, so nulls are explicit. */
export async function clearWeknoraInjectors(config: E2eConfig): Promise<void> {
  await configureWeknoraInjectors(config, { redeem: null, switchTenant: null, platform: null });
}

/** Fail the next matching platform API call once (e.g. a knowledge-base create). */
export async function failNextWeknoraPlatform(
  config: E2eConfig,
  failure: FakeWeknoraPlatformFailure,
): Promise<void> {
  await configureWeknoraInjectors(config, { platform: failure });
}

export async function listWeknoraRequests(config: E2eConfig): Promise<RecordedRequest[]> {
  const response = await fetch(`${config.weknoraBaseUrl}/__test/requests`);
  return (await response.json()) as RecordedRequest[];
}

export async function clearWeknoraRequests(config: E2eConfig): Promise<void> {
  const response = await fetch(`${config.weknoraBaseUrl}/__test/requests`, { method: "DELETE" });
  if (!response.ok) throw new Error(`clear requests failed: ${response.status}`);
}

export interface FakeWeknoraStateView {
  users: Array<{ id: string; username: string; email: string; tenantId: number }>;
  tenants: Array<{ id: number; name: string; externalId?: string }>;
  memberships: Record<string, Array<{ userId: string; email: string; role: string }>>;
  tickets: Array<{ ticket: string; consumed: boolean }>;
}

export async function getWeknoraState(config: E2eConfig): Promise<FakeWeknoraStateView> {
  const response = await fetch(`${config.weknoraBaseUrl}/__test/state`);
  if (!response.ok) throw new Error(`weknora state failed: ${response.status}`);
  return (await response.json()) as FakeWeknoraStateView;
}

export function requestsToPath(
  requests: RecordedRequest[],
  path: string,
  method: string,
): RecordedRequest[] {
  return requests.filter((request) => request.path === path && request.method === method);
}
