import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { type FakeServer, type FakeServerOptions, json, startFakeServer } from "./support.ts";
import { createWebWeknora } from "./weknora-web.ts";

export interface FakeWeknoraOptions
  extends Pick<FakeServerOptions, "controlToken" | "requestLimit"> {
  port: number;
  /**
   * Expected values for the two credential families the real fork checks:
   * the redeem Bearer shared secret (sent by web) and the platform API key
   * (sent by daemon, X-API-Key header).
   */
  ltiSharedSecret: string;
  platformApiKey: string;
  /** Opt-in local Web fixtures and APIs; the LTI rig remains unseeded by default. */
  web?: boolean;
}

export interface FakeWeknoraUser {
  id: string;
  username: string;
  email: string;
  /** 0 mirrors the fork's tenantless provisioning-created accounts. */
  tenantId: number;
  createdAt: string;
}

export interface FakeWeknoraTenant {
  id: number;
  externalId?: string;
  name: string;
  description?: string;
  createdAt: string;
}

export interface FakeWeknoraMember {
  userId: string;
  email: string;
  role: string;
}

/** The four roles the fork's addMemberRequest accepts (types.TenantRole). */
export const TENANT_ROLES = ["owner", "admin", "contributor", "viewer"] as const;

/** Permissive stand-in for go-playground/validator's `email` binding tag. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

export interface FakeWeknoraTicket {
  userId: string;
  contextId: string | null;
  /** Raw LTI role URIs, mirroring the real ticket payload. */
  roles: string[];
  consumed: boolean;
}

export interface InjectorFailure {
  status: number;
  body?: unknown;
}

/** A one-shot failure for the next matching platform API call. */
export interface FakeWeknoraPlatformFailure extends InjectorFailure {
  method: string;
  /** Exact request path, e.g. /api/v1/knowledge-bases. */
  path: string;
  /**
   * Also require these top-level body fields to match, so an injector aimed at
   * one course does not fire on another course's request in a shared world.
   */
  bodyMatch?: Record<string, unknown>;
}

export interface FakeWeknoraInjectors {
  /** Injected failure responses, set via POST /__test/config. */
  redeem?: InjectorFailure | null;
  switchTenant?: InjectorFailure | null;
  /** Fails the next matching platform call once, then clears itself. */
  platform?: FakeWeknoraPlatformFailure | null;
}

interface IssuedToken {
  userId: string;
  tenantId: number;
}

function nowIso(): string {
  return new Date().toISOString();
}

/** In-memory WeKnora fork stand-in; responses mirror the fork's verified semantics. */
export class FakeWeknoraState {
  private userSeq = 0;
  private tenantSeq = 0;
  private tokenSeq = 0;
  private ticketSeq = 0;
  tokenPrefix = "";
  userPrefix = "";

  readonly users = new Map<string, FakeWeknoraUser>();
  readonly tenants = new Map<number, FakeWeknoraTenant>();
  readonly members = new Map<number, Map<string, FakeWeknoraMember>>();
  readonly tickets = new Map<string, FakeWeknoraTicket>();
  readonly courseRoutes = new Set<string>();
  readonly knowledgeBases = new Map<
    string,
    {
      id: string;
      tenantId: number;
      name: string;
      description?: string;
      externalId?: string;
      isPinned?: boolean;
      embeddingModelId?: string;
      summaryModelId?: string;
    }
  >();
  readonly datasources = new Map<
    string,
    {
      id: string;
      tenantId: number;
      knowledgeBaseId: string;
      externalId?: string;
      name: string;
      status: string;
      credentialsConfigured: boolean;
      syncLogs: Array<Record<string, unknown>>;
    }
  >();
  readonly accessTokens = new Map<string, IssuedToken>();
  readonly refreshTokens = new Map<string, IssuedToken>();
  injectors: FakeWeknoraInjectors = {};

  reset(): void {
    this.userSeq = 0;
    this.tenantSeq = 0;
    this.tokenSeq = 0;
    this.ticketSeq = 0;
    this.users.clear();
    this.tenants.clear();
    this.members.clear();
    this.tickets.clear();
    this.courseRoutes.clear();
    this.knowledgeBases.clear();
    this.datasources.clear();
    this.accessTokens.clear();
    this.refreshTokens.clear();
    this.injectors = {};
  }

  createUser(username: string, email: string): FakeWeknoraUser {
    this.userSeq += 1;
    const user: FakeWeknoraUser = {
      id: `${this.userPrefix}${1000 + this.userSeq}`,
      username,
      email,
      tenantId: 0,
      createdAt: nowIso(),
    };
    this.users.set(user.id, user);
    return user;
  }

  createTenant(name: string, description?: string, externalId?: string): FakeWeknoraTenant {
    this.tenantSeq += 1;
    const tenant: FakeWeknoraTenant = {
      id: this.tenantSeq,
      name,
      description,
      externalId,
      createdAt: nowIso(),
    };
    this.tenants.set(tenant.id, tenant);
    this.members.set(tenant.id, new Map());
    return tenant;
  }

  membersOf(tenantId: number): FakeWeknoraMember[] {
    return [...(this.members.get(tenantId)?.values() ?? [])];
  }

  isMember(userId: string, tenantId: number): boolean {
    return this.members.get(tenantId)?.has(userId) ?? false;
  }

  defaultTenantId(user: FakeWeknoraUser): number | null {
    if (user.tenantId !== 0 && this.tenants.has(user.tenantId)) return user.tenantId;
    // Tenantless self-heal: earliest active membership, in tenant creation order.
    for (const tenantId of [...this.tenants.keys()].sort((a, b) => a - b)) {
      if (this.isMember(user.id, tenantId)) return tenantId;
    }
    return null;
  }

  issueTokens(userId: string, tenantId: number): { access: string; refresh: string } {
    this.tokenSeq += 1;
    const access = `fake-access-${this.tokenPrefix}${this.tokenSeq}`;
    const refresh = `fake-refresh-${this.tokenPrefix}${this.tokenSeq}`;
    const issued: IssuedToken = { userId, tenantId };
    this.accessTokens.set(access, issued);
    this.refreshTokens.set(refresh, issued);
    return { access, refresh };
  }

  authUser(user: FakeWeknoraUser): Record<string, unknown> {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      tenant_id: user.tenantId,
      is_active: true,
      can_access_all_tenants: false,
      is_system_admin: false,
      avatar: "",
      preferences: {},
      created_at: user.createdAt,
      updated_at: user.createdAt,
    };
  }

  workspaceInfo(tenantId: number): Record<string, unknown> {
    const tenant = this.tenants.get(tenantId);
    return {
      id: tenantId,
      name: tenant?.name ?? "",
      description: tenant?.description ?? "",
      status: "active",
      business: "",
      storage_quota: 107374182400,
      storage_used: 0,
      retriever_engines: { engines: [] },
      created_at: tenant?.createdAt ?? nowIso(),
      updated_at: tenant?.createdAt ?? nowIso(),
    };
  }

  membershipsOf(userId: string): Array<Record<string, unknown>> {
    const result: Array<Record<string, unknown>> = [];
    for (const [tenantId, members] of this.members) {
      const member = members.get(userId);
      if (member) {
        result.push({
          tenant_id: tenantId,
          tenant_name: this.tenants.get(tenantId)?.name ?? "",
          role: member.role,
        });
      }
    }
    return result;
  }

  mintTicket(input: { user_id: string; context_id?: string | null; roles?: string[] }): string {
    this.ticketSeq += 1;
    const ticket = `fake-ticket-${this.ticketSeq}`;
    this.tickets.set(ticket, {
      userId: input.user_id,
      contextId: input.context_id ?? null,
      roles: input.roles ?? [],
      consumed: false,
    });
    return ticket;
  }
}

function envelope(data: unknown, status = 200): { status: number; body: unknown } {
  return { status, body: { success: true, data } };
}

/** Fork error codes (internal/errors/errors.go) for the envelope body. */
const ForkErrorCode = {
  unauthorized: 1001,
  forbidden: 1002,
  notFound: 1003,
  conflict: 1005,
  validation: 1010,
} as const;

/** Envelope body shape rendered by the fork's ErrorHandler middleware. */
function envelopeError(
  status: number,
  message: string,
  code: number,
): { status: number; body: unknown } {
  return {
    status,
    body: { success: false, error: { code, message, details: null } },
  };
}

/** Start the fake WeKnora server: LTI redeem, switch-tenant, and the platform API. */
export async function startFakeWeknora(options: FakeWeknoraOptions): Promise<FakeServer> {
  const state = new FakeWeknoraState();
  if (options.web) state.userPrefix = "dev-";
  const web = options.web ? createWebWeknora(state) : undefined;
  if (web) state.tokenPrefix = `${randomUUID()}-`;

  return startFakeServer({
    name: "weknora",
    port: options.port,
    controlToken: options.controlToken,
    requestLimit: options.requestLimit,
    onReset: () => {
      state.reset();
      if (web) {
        state.tokenPrefix = `${randomUUID()}-`;
        web.seed();
      }
    },
    handle: async (request: IncomingMessage, response: ServerResponse, body) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const pathname = url.pathname;
      const method = request.method ?? "GET";

      if (pathname === "/__test/tickets" && method === "POST") {
        const input = (body ?? {}) as {
          user_id?: string;
          context_id?: string | null;
          roles?: string[];
        };
        if (!input.user_id) {
          json(response, 400, { error: "user_id is required" });
          return;
        }
        json(response, 200, { ticket: state.mintTicket({ ...input, user_id: input.user_id }) });
        return;
      }

      if (pathname === "/__test/config" && method === "POST") {
        // Shallow merge: a key present in the body replaces that injector (null
        // clears it), absent keys keep their current value. A whole-object
        // replace would silently drop an injector staged by an earlier call.
        const input = (body ?? {}) as FakeWeknoraInjectors;
        state.injectors = {
          redeem: "redeem" in input ? (input.redeem ?? null) : state.injectors.redeem,
          switchTenant:
            "switchTenant" in input ? (input.switchTenant ?? null) : state.injectors.switchTenant,
          platform: "platform" in input ? (input.platform ?? null) : state.injectors.platform,
        };
        json(response, 200, { ok: true, injectors: state.injectors });
        return;
      }

      if (pathname === "/__test/state" && method === "GET") {
        json(response, 200, {
          users: [...state.users.values()],
          tenants: [...state.tenants.values()],
          memberships: Object.fromEntries(
            [...state.members].map(([tenantId, members]) => [
              String(tenantId),
              [...members.values()],
            ]),
          ),
          tickets: [...state.tickets.entries()].map(([ticket, value]) => ({ ticket, ...value })),
        });
        return;
      }

      if (pathname === "/lti/tickets/redeem" && method === "POST") {
        handleRedeem(state, options, request, response, body);
        return;
      }

      // The Portal routes a verified context; the browser finishes at WeKnora.
      if (
        method === "POST" &&
        (pathname === "/lti/course/redeem" || pathname === "/lti/course/confirm")
      ) {
        if (bearerToken(request) !== options.ltiSharedSecret) {
          return json(response, 401, {});
        }

        const input = (body ?? {}) as { ticket?: string; route?: string };
        if (pathname === "/lti/course/redeem") {
          const ticket = state.tickets.get(input.ticket ?? "");
          if (!ticket || ticket.consumed) {
            return json(response, 410, {});
          }

          ticket.consumed = true;
          const route = randomUUID();
          state.courseRoutes.add(route);

          return json(response, 200, { context_id: ticket.contextId, route });
        }

        if (!state.courseRoutes.delete(input.route ?? "")) {
          return json(response, 410, {});
        }

        return json(response, 200, { code: randomUUID() });
      }

      if (pathname === "/api/v1/auth/switch-tenant" && method === "POST") {
        handleSwitchTenant(state, response, request, body);
        return;
      }

      if (web && (await web.handle(request, response, body, url))) return;

      if (pathname.startsWith("/api/v1/")) {
        handlePlatform(state, options, request, response, body, pathname, method, url);
        return;
      }
    },
  });
}

function handleRedeem(
  state: FakeWeknoraState,
  options: FakeWeknoraOptions,
  request: IncomingMessage,
  response: ServerResponse,
  body: unknown,
): void {
  if (bearerToken(request) !== options.ltiSharedSecret) {
    json(response, 401, { error: "unauthorized" });
    return;
  }
  const input = (body ?? {}) as { ticket?: string; tenant_id?: number | null };
  // Fork binds tenant_id as *uint64: null and absent both mean "no target
  // tenant" (nil pointer), while a negative or non-integer value fails the
  // JSON binding. Zero passes the bind and also means "no target tenant".
  if (input.tenant_id != null && (!Number.isSafeInteger(input.tenant_id) || input.tenant_id < 0)) {
    json(response, 400, { error: "invalid request" });
    return;
  }
  if (typeof input.ticket !== "string" || input.ticket.length === 0) {
    json(response, 400, { error: "invalid request" });
    return;
  }
  const injector = state.injectors.redeem;
  if (injector) {
    json(response, injector.status, injector.body ?? { error: "server error" });
    return;
  }
  const ticket = state.tickets.get(input.ticket);
  if (!ticket) {
    json(response, 410, { error: "ticket invalid or expired" });
    return;
  }
  if (ticket.consumed) {
    json(response, 409, { error: "ticket already used" });
    return;
  }
  ticket.consumed = true;

  const user = state.users.get(ticket.userId);
  if (!user) {
    // Unknown user: restore so the ticket stays retryable, like mint failures.
    ticket.consumed = false;
    json(response, 500, { error: "server error" });
    return;
  }

  let targetTenantId: number | null;
  if (input.tenant_id != null && input.tenant_id > 0) {
    targetTenantId = state.isMember(user.id, input.tenant_id) ? input.tenant_id : null;
    if (targetTenantId === null) {
      ticket.consumed = false;
      json(response, 403, { error: "not a member of the target workspace", code: "not_a_member" });
      return;
    }
  } else {
    targetTenantId = state.defaultTenantId(user);
    if (targetTenantId === null) {
      ticket.consumed = false;
      json(response, 403, { error: "user has no default workspace", code: "no_workspace" });
      return;
    }
  }

  const tokens = state.issueTokens(user.id, targetTenantId);
  json(response, 200, {
    user_id: user.id,
    context_id: ticket.contextId,
    roles: ticket.roles,
    access_token: tokens.access,
    refresh_token: tokens.refresh,
  });
}

function handleSwitchTenant(
  state: FakeWeknoraState,
  response: ServerResponse,
  request: IncomingMessage,
  body: unknown,
): void {
  const bearer = bearerToken(request);
  const issued = bearer ? state.accessTokens.get(bearer) : undefined;
  if (!issued) {
    // Fork maps a GetCurrentUser failure to 401 via ErrorHandler.
    const error = envelopeError(401, "not authenticated", ForkErrorCode.unauthorized);
    json(response, error.status, error.body);
    return;
  }
  const input = (body ?? {}) as { tenant_id?: number; refresh_token?: string };
  if (
    input.tenant_id === undefined ||
    !Number.isSafeInteger(input.tenant_id) ||
    input.tenant_id <= 0
  ) {
    // Fork binds tenant_id as `uint64 binding:"required"`: missing, zero, or
    // otherwise invalid fails the bind before the service runs.
    const error = envelopeError(400, "Invalid workspace switch request", ForkErrorCode.validation);
    json(response, error.status, error.body);
    return;
  }
  const tenantId = input.tenant_id as number;
  const injector = state.injectors.switchTenant;
  if (injector) {
    const error = envelopeError(
      injector.status,
      "workspace switch failed",
      ForkErrorCode.forbidden,
    );
    json(response, error.status, error.body);
    return;
  }
  const user = state.users.get(issued.userId);
  if (!user || !state.tenants.has(tenantId) || !state.isMember(user.id, tenantId)) {
    // Fork service errors (unknown tenant, no membership) are 403.
    const error = envelopeError(403, "workspace switch failed", ForkErrorCode.forbidden);
    json(response, error.status, error.body);
    return;
  }
  if (typeof input.refresh_token === "string" && input.refresh_token.length > 0) {
    state.refreshTokens.delete(input.refresh_token);
  }
  const tokens = state.issueTokens(user.id, tenantId);
  json(response, 200, {
    success: true,
    user: state.authUser(user),
    active_tenant: state.workspaceInfo(tenantId),
    memberships: state.membershipsOf(user.id),
    token: tokens.access,
    refresh_token: tokens.refresh,
  });
}

function bearerToken(request: IncomingMessage): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length) || null;
}

function handlePlatform(
  state: FakeWeknoraState,
  options: FakeWeknoraOptions,
  request: IncomingMessage,
  response: ServerResponse,
  body: unknown,
  pathname: string,
  method: string,
  url: URL,
): void {
  // auth/* routes authenticate with a user JWT (WeKnoraSession); the remaining
  // platform routes accept either the platform API key (daemon) or a valid
  // user access token (the web frontend calls tenant GETs with its session).
  if (pathname === "/api/v1/auth/refresh" && method === "POST") {
    handleTokenRefresh(state, response, body);
    return;
  }
  if (pathname === "/api/v1/auth/me" && method === "GET") {
    handleCurrentUser(state, response, request);
    return;
  }
  const bearer = bearerToken(request);
  const platformKeyOk = request.headers["x-api-key"] === options.platformApiKey;
  const userTokenOk = bearer !== null && state.accessTokens.has(bearer);
  if (!platformKeyOk && !userTokenOk) {
    const error = envelopeError(401, "unauthorized", ForkErrorCode.unauthorized);
    json(response, error.status, error.body);
    return;
  }
  const injected = state.injectors.platform;
  const bodyMatches =
    injected?.bodyMatch === undefined ||
    Object.entries(injected.bodyMatch).every(
      ([key, value]) => (body as Record<string, unknown> | undefined)?.[key] === value,
    );
  if (injected && injected.method === method && injected.path === pathname && bodyMatches) {
    state.injectors.platform = null;
    json(response, injected.status, injected.body ?? { error: "server error" });
    return;
  }
  const segments = pathname
    .replace(/^\/api\/v1\//, "")
    .split("/")
    .filter(Boolean);

  /** Resolve the X-Tenant-ID header, answering 404 when the workspace is unknown. */
  function tenantIdOr404(): number | null {
    const tenantId = Number(request.headers["x-tenant-id"]);
    if (state.tenants.has(tenantId)) return tenantId;
    const error = envelopeError(404, "workspace not found", ForkErrorCode.notFound);
    json(response, error.status, error.body);
    return null;
  }

  if (method === "GET" && pathname === "/api/v1/tenants/search") {
    const externalId = url.searchParams.get("external_id");
    if (externalId) {
      const tenant = [...state.tenants.values()].find((t) => t.externalId === externalId);
      if (!tenant) {
        json(response, 404, { error: "workspace not found" });
        return;
      }
      json(response, 200, {
        success: true,
        data: {
          items: [{ id: tenant.id, name: tenant.name, external_id: externalId }],
          total: 1,
          page: 1,
          page_size: 1,
        },
      });
      return;
    }
    // Fork semantics: keyword LIKE over the tenant name, 1-based pages, page
    // size clamped to 100; items carry the cross-tenant response shape.
    const keyword = url.searchParams.get("keyword") ?? "";
    const page = Math.max(Number(url.searchParams.get("page") ?? "1") || 1, 1);
    const requestedSize = Number(url.searchParams.get("page_size") ?? "20") || 20;
    const pageSize = Math.min(Math.max(requestedSize, 1), 100);
    const matches = [...state.tenants.values()].filter((tenant) => tenant.name.includes(keyword));
    const start = (page - 1) * pageSize;
    const result = envelope({
      items: matches.slice(start, start + pageSize).map((tenant) => ({
        id: String(tenant.id),
        name: tenant.name,
        description: tenant.description ?? "",
      })),
      total: matches.length,
      page,
      page_size: pageSize,
    });
    json(response, result.status, result.body);
    return;
  }

  if (method === "POST" && pathname === "/api/v1/tenants") {
    const input = (body ?? {}) as { name?: string; description?: string; external_id?: string };
    if (
      input.external_id &&
      [...state.tenants.values()].some((t) => t.externalId === input.external_id)
    ) {
      json(response, 409, { error: "tenant conflicts with an existing record" });
      return;
    }
    const tenant = state.createTenant(
      input.name ?? "fake-workspace",
      input.description,
      input.external_id,
    );
    const result = envelope(
      {
        id: String(tenant.id),
        name: tenant.name,
        description: tenant.description ?? "",
        external_id: tenant.externalId,
      },
      201,
    );
    json(response, result.status, result.body);
    return;
  }

  if (segments[0] === "tenants" && segments.length >= 2) {
    handleTenantRoutes(state, response, body, segments, method, url);
    return;
  }

  if (method === "POST" && pathname === "/api/v1/system/admin/users/create") {
    const input = (body ?? {}) as { username?: string; email?: string };
    const username = (input.username ?? "").trim();
    const email = (input.email ?? "").trim();
    if (username.length === 0 || email.length === 0) {
      json(response, 400, { error: "Username and email are required" });
      return;
    }
    if (username.length < 2 || username.length > 50) {
      json(response, 400, { error: "Username must be 2-50 characters" });
      return;
    }
    const byEmail = [...state.users.values()].find((user) => user.email === email);
    const byUsername = [...state.users.values()].find((user) => user.username === username);
    if (byEmail || byUsername) {
      // Upstream pin (ba03be7): a duplicate resolves idempotently with 200 and
      // the existing user only when email AND username match; a partial
      // identity conflict is a hard 409, never a mismatched claim.
      if (byEmail && byUsername && byEmail.id === byUsername.id) {
        // The fork answers a noop with a bare CreateSystemUserResponse.
        json(response, 200, { user: state.authUser(byEmail) });
        return;
      }
      // The fork writes c.JSON(409, gin.H{"error": err.Error()}) for a
      // partial identity conflict: a bare error, not the usual envelope.
      json(response, 409, { error: "email and username refer to conflicting existing identities" });
      return;
    }
    const user = state.createUser(username, email);
    // Bare CreateSystemUserResponse too; generated_password appears only when
    // the server minted one (the fake always does).
    json(response, 201, { user: state.authUser(user), generated_password: "fake-password" });
    return;
  }

  if (
    method === "GET" &&
    (pathname === "/api/v1/knowledge-bases" ||
      pathname === "/api/v1/knowledge-bases/by-external-id")
  ) {
    const tenantId = tenantIdOr404();
    if (tenantId === null) return;
    const items = [...state.knowledgeBases.values()]
      .filter((kb) => kb.tenantId === tenantId)
      .map((kb) => ({
        id: kb.id,
        name: kb.name,
        external_id: kb.externalId,
        description: kb.description ?? "",
        tenant_id: kb.tenantId,
        embedding_model_id: kb.embeddingModelId,
        summary_model_id: kb.summaryModelId,
      }));
    if (pathname.endsWith("/by-external-id")) {
      const kb = items.find((item) => item.external_id === url.searchParams.get("external_id"));
      if (kb) json(response, 200, { success: true, data: kb });
      else json(response, 404, { error: "knowledge base not found" });
      return;
    }
    const result = envelope(items);
    json(response, result.status, result.body);
    return;
  }

  if (method === "POST" && pathname === "/api/v1/knowledge-bases") {
    const tenantId = tenantIdOr404();
    if (tenantId === null) return;
    const input = (body ?? {}) as {
      name?: string;
      description?: string;
      external_id?: string;
      embedding_model_id?: string;
      summary_model_id?: string;
    };
    if (
      input.external_id &&
      [...state.knowledgeBases.values()].some(
        (kb) => kb.tenantId === tenantId && kb.externalId === input.external_id,
      )
    ) {
      json(response, 409, { error: "knowledge base conflicts with an existing record" });
      return;
    }
    const id = `fake-kb-${state.knowledgeBases.size + 1}`;
    state.knowledgeBases.set(id, {
      id,
      tenantId,
      name: input.name ?? "kb",
      description: input.description,
      externalId: input.external_id,
      embeddingModelId: input.embedding_model_id,
      summaryModelId: input.summary_model_id,
    });
    const result = envelope({
      id,
      name: input.name ?? "kb",
      description: input.description ?? "",
      external_id: input.external_id,
      tenant_id: tenantId,
      embedding_model_id: input.embedding_model_id,
      summary_model_id: input.summary_model_id,
    });
    json(response, result.status, result.body);
    return;
  }

  if (method === "DELETE" && segments[0] === "knowledge-bases" && segments.length === 2) {
    const removed = state.knowledgeBases.delete(segments[1]);
    if (!removed) {
      const error = envelopeError(404, "knowledge base not found", ForkErrorCode.notFound);
      json(response, error.status, error.body);
      return;
    }
    const result = envelope(null);
    json(response, result.status, result.body);
    return;
  }

  if (
    method === "GET" &&
    (pathname === "/api/v1/datasource" || pathname === "/api/v1/datasource/by-external-id")
  ) {
    const tenantId = tenantIdOr404();
    if (tenantId === null) return;
    const kbId = url.searchParams.get("kb_id") ?? "";
    // Fork semantics: the kb_id query is required and must be owned by the
    // tenant; the response is a bare DataSource array inside the envelope.
    if (kbId === "" || !state.knowledgeBases.has(kbId)) {
      const error = envelopeError(404, "knowledge base not found", ForkErrorCode.notFound);
      json(response, error.status, error.body);
      return;
    }
    const items = [...state.datasources.values()]
      .filter((ds) => ds.tenantId === tenantId && ds.knowledgeBaseId === kbId)
      .map((ds) => ({
        id: ds.id,
        tenant_id: ds.tenantId,
        knowledge_base_id: ds.knowledgeBaseId,
        name: ds.name,
        external_id: ds.externalId,
      }));
    if (pathname.endsWith("/by-external-id")) {
      const ds = items.find((item) => item.external_id === url.searchParams.get("external_id"));
      if (ds) json(response, 200, ds);
      else json(response, 404, { error: "data source not found" });
      return;
    }
    const result = envelope(items);
    json(response, result.status, result.body);
    return;
  }

  if (method === "POST" && pathname === "/api/v1/datasource") {
    const tenantId = Number(request.headers["x-tenant-id"]);
    const input = (body ?? {}) as {
      name?: string;
      knowledge_base_id?: string;
      external_id?: string;
      type?: string;
      sync_mode?: string;
      sync_schedule?: string;
      sync_deletions?: boolean;
    };
    if (
      input.external_id &&
      [...state.datasources.values()].some(
        (ds) =>
          ds.tenantId === tenantId &&
          ds.knowledgeBaseId === input.knowledge_base_id &&
          ds.externalId === input.external_id,
      )
    ) {
      json(response, 409, { error: "data source conflicts with an existing record" });
      return;
    }
    const id = `fake-ds-${state.datasources.size + 1}`;
    state.datasources.set(id, {
      id,
      tenantId,
      knowledgeBaseId: input.knowledge_base_id ?? "",
      externalId: input.external_id,
      name: input.name ?? "datasource",
      status: "active",
      credentialsConfigured: false,
      syncLogs: [],
    });
    const result = envelope({
      id,
      tenant_id: tenantId,
      name: input.name ?? "datasource",
      external_id: input.external_id,
    });
    json(response, result.status, result.body);
    return;
  }

  if (segments[0] === "datasource" && segments.length >= 2) {
    handleDatasource(state, response, segments, method, url);
    return;
  }
}

function handleTokenRefresh(
  state: FakeWeknoraState,
  response: ServerResponse,
  body: unknown,
): void {
  const input = (body ?? {}) as { refreshToken?: string };
  const issued = input.refreshToken ? state.refreshTokens.get(input.refreshToken) : undefined;
  if (!issued) {
    json(response, 401, { success: false, error: "invalid refresh token" });
    return;
  }
  const tokens = state.issueTokens(issued.userId, issued.tenantId);
  json(response, 200, {
    success: true,
    access_token: tokens.access,
    refresh_token: tokens.refresh,
  });
}

function handleCurrentUser(
  state: FakeWeknoraState,
  response: ServerResponse,
  request: IncomingMessage,
): void {
  const bearer = bearerToken(request);
  const issued = bearer ? state.accessTokens.get(bearer) : undefined;
  if (!issued) {
    const error = envelopeError(401, "unauthorized", ForkErrorCode.unauthorized);
    json(response, error.status, error.body);
    return;
  }
  const user = state.users.get(issued.userId);
  if (!user) {
    const error = envelopeError(401, "unauthorized", ForkErrorCode.unauthorized);
    json(response, error.status, error.body);
    return;
  }
  // The active tenant is the one the token was issued for (switch-tenant
  // re-signs), not the account's default tenant.
  const result = envelope({
    user: state.authUser(user),
    tenant: state.workspaceInfo(issued.tenantId),
    memberships: state.membershipsOf(user.id),
    tenant_required: false,
    capabilities: { can_create_tenant: false },
  });
  json(response, result.status, result.body);
}

function handleDatasource(
  state: FakeWeknoraState,
  response: ServerResponse,
  segments: string[],
  method: string,
  url: URL,
): void {
  const datasource = state.datasources.get(segments[1]);
  if (!datasource) {
    const error = envelopeError(404, "datasource not found", ForkErrorCode.notFound);
    json(response, error.status, error.body);
    return;
  }
  if (segments.length === 2 && method === "GET") {
    const result = envelope({
      id: datasource.id,
      tenant_id: datasource.tenantId,
      knowledge_base_id: datasource.knowledgeBaseId,
      name: datasource.name,
      type: "canvas",
      status: datasource.status,
      sync_schedule: "",
      sync_mode: "incremental",
      conflict_strategy: "overwrite",
      sync_deletions: true,
      created_at: nowIso(),
      updated_at: nowIso(),
      total_items_synced: 0,
      credentials: { credentials: { configured: datasource.credentialsConfigured } },
    });
    json(response, result.status, result.body);
    return;
  }
  if (segments.length === 3 && segments[2] === "credentials" && method === "PUT") {
    datasource.credentialsConfigured = true;
    const result = envelope(null);
    json(response, result.status, result.body);
    return;
  }
  if (
    segments.length === 4 &&
    segments[2] === "credentials" &&
    segments[3] === "credentials" &&
    method === "DELETE"
  ) {
    datasource.credentialsConfigured = false;
    const result = envelope(null);
    json(response, result.status, result.body);
    return;
  }
  if (
    segments.length === 3 &&
    (segments[2] === "pause" || segments[2] === "resume") &&
    method === "POST"
  ) {
    datasource.status = segments[2] === "pause" ? "paused" : "active";
    const result = envelope(null);
    json(response, result.status, result.body);
    return;
  }
  if (segments.length === 3 && segments[2] === "sync" && method === "POST") {
    const logId = `fake-synclog-${datasource.syncLogs.length + 1}`;
    datasource.syncLogs.push({
      id: logId,
      data_source_id: datasource.id,
      tenant_id: datasource.tenantId,
      status: "success",
      started_at: nowIso(),
      finished_at: nowIso(),
      items_total: 0,
      items_created: 0,
      items_updated: 0,
      items_deleted: 0,
      items_skipped: 0,
      items_failed: 0,
      error_message: "",
      created_at: nowIso(),
      updated_at: nowIso(),
    });
    const result = envelope({ id: logId, status: "success" });
    json(response, result.status, result.body);
    return;
  }
  if (segments.length === 3 && segments[2] === "logs" && method === "GET") {
    const limit = Number(url.searchParams.get("limit") ?? "10");
    const result = envelope(datasource.syncLogs.slice(0, Number.isSafeInteger(limit) ? limit : 10));
    json(response, result.status, result.body);
    return;
  }
}

function handleTenantRoutes(
  state: FakeWeknoraState,
  response: ServerResponse,
  body: unknown,
  segments: string[],
  method: string,
  url: URL,
): void {
  const tenantId = Number(segments[1]);
  if (!Number.isSafeInteger(tenantId) || !state.tenants.has(tenantId)) {
    const error = envelopeError(404, "workspace not found", ForkErrorCode.notFound);
    json(response, error.status, error.body);
    return;
  }
  if (segments.length === 2) {
    if (method === "GET") {
      const result = envelope(state.workspaceInfo(tenantId));
      json(response, result.status, result.body);
      return;
    }
    if (method === "DELETE") {
      state.tenants.delete(tenantId);
      state.members.delete(tenantId);
      for (const [id, kb] of state.knowledgeBases) {
        if (kb.tenantId === tenantId) state.knowledgeBases.delete(id);
      }
      for (const [id, ds] of state.datasources) {
        if (ds.tenantId === tenantId) state.datasources.delete(id);
      }
      const result = envelope(null);
      json(response, result.status, result.body);
      return;
    }
  }
  if (segments.length === 3 && segments[2] === "members") {
    const members = state.members.get(tenantId) ?? new Map<string, FakeWeknoraMember>();
    if (method === "GET") {
      const page = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("page_size") ?? "100");
      const all = [...members.values()];
      const start = (page - 1) * pageSize;
      const result = envelope({
        members: all.slice(start, start + pageSize).map((member) => ({
          user_id: member.userId,
          email: member.email,
          role: member.role,
        })),
        total: all.length,
        page,
        page_size: pageSize,
      });
      json(response, result.status, result.body);
      return;
    }
    if (method === "POST") {
      const input = (body ?? {}) as { email?: string; role?: string };
      const email = (input.email ?? "").trim();
      const role = (input.role ?? "").trim();
      // addMemberRequest binds email as required,email and role as required;
      // a missing or malformed identity fails the bind before the handler's
      // TenantRole.IsValid() re-check and before any membership lookup.
      if (email.length === 0 || !EMAIL_PATTERN.test(email) || role.length === 0) {
        const error = envelopeError(400, "invalid request body", ForkErrorCode.validation);
        json(response, error.status, error.body);
        return;
      }
      if (!(TENANT_ROLES as readonly string[]).includes(role)) {
        const error = envelopeError(
          400,
          "role must be one of owner/admin/contributor/viewer",
          ForkErrorCode.validation,
        );
        json(response, error.status, error.body);
        return;
      }
      const user = [...state.users.values()].find((candidate) => candidate.email === email);
      if (!user) {
        const error = envelopeError(404, "user not found by email", ForkErrorCode.notFound);
        json(response, error.status, error.body);
        return;
      }
      const existing = members.get(user.id);
      if (existing) {
        // Fork semantics: adding a member who is already in the tenant is a
        // 409 conflict, not a noop (service.ErrMembershipAlreadyExists).
        const error = envelopeError(
          409,
          "tenant membership already exists",
          ForkErrorCode.conflict,
        );
        json(response, error.status, error.body);
        return;
      }
      const member: FakeWeknoraMember = {
        userId: user.id,
        email,
        role,
      };
      members.set(user.id, member);
      const result = envelope(
        { user_id: member.userId, email: member.email, role: member.role },
        201,
      );
      json(response, result.status, result.body);
      return;
    }
  }
  if (segments.length === 4 && segments[2] === "members" && method === "DELETE") {
    const members = state.members.get(tenantId);
    const removed = members?.delete(segments[3]);
    if (!removed) {
      const error = envelopeError(404, "member not found", ForkErrorCode.notFound);
      json(response, error.status, error.body);
      return;
    }
    const result = envelope(null);
    json(response, result.status, result.body);
    return;
  }
}
