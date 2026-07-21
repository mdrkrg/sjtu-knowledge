import type { HttpClient } from "./http.js";
import { WeKnoraClient } from "./index.js";

export interface LoginInput {
  email: string;
  password: string;
}

export interface UserPreferences {
  enable_memory?: boolean;
  last_active_tenant_id?: number;
  [key: string]: unknown;
}

/**
 * AuthUser 在两条路径上形状略有差异：
 * - `/auth/login`/`switch-tenant`/`auto-setup`/`register-by-invite` 的 user 对象
 *   额外含 `deleted_at`（始终存在）。
 * - `/auth/me` 的 user 对象不含 `deleted_at`。
 * 此接口描述两者共有字段；索引签名容忍未声明的额外字段。
 */
export interface AuthUser {
  id: string;
  username: string;
  email: string;
  tenant_id: number;
  is_active: boolean;
  can_access_all_tenants: boolean;
  is_system_admin: boolean;
  avatar: string;
  preferences: UserPreferences;
  created_at: string;
  updated_at: string;
  [key: string]: unknown;
}

/**
 * TenantInfo 是后端租户响应对象的子集。后端响应额外含 `retriever_engines`、
 * `deleted_at`（始终序列化）及若干 admin 角色门控的可选字段。
 * 索引签名容忍这些未显式列出的字段。
 */
export interface TenantInfo {
  id: number;
  name: string;
  description: string;
  status: string;
  business: string;
  storage_quota: number;
  storage_used: number;
  created_at: string;
  updated_at: string;
  [key: string]: unknown;
}

export interface Membership {
  tenant_id: number;
  tenant_name: string;
  role: string;
}

export interface AuthCapabilities {
  can_create_tenant: boolean;
}

/** login / switchTenant / autoSetup / registerByInvite 共用此形状 */
export interface LoginResult {
  success: boolean;
  message?: string;
  user?: AuthUser;
  active_tenant?: TenantInfo | null;
  memberships: Membership[];
  token?: string;
  refresh_token?: string;
}

/** /auth/refresh 顶层响应，字段名与 LoginResult 不同 */
export interface RefreshResult {
  success: boolean;
  message?: string;
  access_token?: string;
  refresh_token?: string;
}

/** /auth/me envelope 解包后的 data */
export interface CurrentUserData {
  user: AuthUser;
  tenant: TenantInfo | null;
  memberships: Membership[];
  tenant_required: boolean;
  capabilities: AuthCapabilities;
}

export interface OIDCConfig {
  enabled: boolean;
  provider_display_name?: string;
}

export interface OIDCAuthorizationURL {
  authorization_url: string;
  state: string;
  provider_display_name?: string;
}

export interface TokenProvider {
  getAccessToken(): Promise<string | null>;
  getRefreshToken?(): Promise<string | null>;
  setTokens(accessToken: string, refreshToken: string): Promise<void>;
  clear(): Promise<void>;
}

export interface TenantProvider {
  getTenantId(): Promise<number | null>;
  setTenantId(id: number | null): Promise<void>;
}

export interface SessionConfig {
  baseUrl: string;
  tokenStore: TokenProvider;
  tenantStore?: TenantProvider;
  apiPrefix?: string;
  fetch?: typeof globalThis.fetch;
  timeout?: number | false;
}

/** refresh 失败时抛出，应用层据此跳转登录页。 */
export class WeKnoraAuthError extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = "WeKnoraAuthError";
    this.code = code;
  }
}

/** AuthApi covers `/auth/*` endpoints. Stub: behavior not implemented yet. */
export class AuthApi {
  // biome-ignore lint/complexity/noUselessConstructor: stub; Cycle 2 stores http for method impl
  constructor(_http: HttpClient) {}

  /** POST /auth/login - 顶层响应，不能走 http.data() */
  login(_input: LoginInput): Promise<LoginResult> {
    throw new Error("not implemented");
  }

  /** POST /auth/refresh - 顶层响应，字段名 access_token/refresh_token */
  refresh(_refreshToken: string): Promise<RefreshResult> {
    throw new Error("not implemented");
  }

  /** GET /auth/me - envelope 包装，可用 http.data() */
  me(): Promise<CurrentUserData> {
    throw new Error("not implemented");
  }

  /** POST /auth/logout - 撤销该用户所有会话 */
  logout(): Promise<void> {
    throw new Error("not implemented");
  }

  /** POST /auth/switch-tenant - 同 LoginResult 形状，重签 JWT */
  switchTenant(_tenantId: number, _refreshToken?: string): Promise<LoginResult> {
    throw new Error("not implemented");
  }

  /** GET /auth/validate - 顶层返回 user */
  validate(): Promise<{ success: boolean; user?: AuthUser }> {
    throw new Error("not implemented");
  }

  /** POST /auth/change-password - body: { old_password, new_password } */
  changePassword(_oldPassword: string, _newPassword: string): Promise<void> {
    throw new Error("not implemented");
  }

  /** GET /auth/oidc/config - 公开 */
  getOIDCConfig(): Promise<OIDCConfig> {
    throw new Error("not implemented");
  }

  /** GET /auth/oidc/url?redirect_uri=... - 公开；后端同时设 nonce Cookie */
  getOIDCAuthorizationURL(_redirectUri: string): Promise<OIDCAuthorizationURL> {
    throw new Error("not implemented");
  }
}

/**
 * WeKnoraSession wraps WeKnoraClient with single-flight refresh + one retry.
 * Stub: constructor wires the client; refresh/retry behavior not implemented yet.
 */
export class WeKnoraSession {
  readonly client: WeKnoraClient;
  private readonly tokenStore: TokenProvider;
  private readonly tenantStore?: TenantProvider;

  constructor(config: SessionConfig) {
    this.tokenStore = config.tokenStore;
    this.tenantStore = config.tenantStore;
    this.client = new WeKnoraClient({
      baseUrl: config.baseUrl,
      apiPrefix: config.apiPrefix,
      tokenProvider: this.tokenStore,
      tenantProvider: this.tenantStore,
      fetch: config.fetch,
      timeout: config.timeout,
    });
    // Cycle 2: register afterResponse hook on this.client.http for 401 refresh.
  }

  async login(_input: LoginInput): Promise<LoginResult> {
    throw new Error("not implemented");
  }

  async logout(): Promise<void> {
    throw new Error("not implemented");
  }

  async setTenant(_id: number | null): Promise<void> {
    throw new Error("not implemented");
  }

  /** Orchestrates §7 switchTenant flow atomically. */
  async switchTenant(_tenantId: number, _refreshToken?: string): Promise<LoginResult> {
    throw new Error("not implemented");
  }
}
