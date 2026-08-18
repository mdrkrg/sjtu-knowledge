import { encodePath, type HttpClient, type RequestOptions, searchParams } from "./http.js";

export interface Tenant {
  id: string | number;
  name: string;
}

export interface TenantMember {
  user_id: string;
  email: string;
  role: string;
}

/** One page of a members listing; the backend caps page_size at 100. */
interface TenantMemberPage {
  members: TenantMember[];
  total: number;
  page: number;
  page_size: number;
}

const MEMBERS_PAGE_SIZE = 100;

function tenantHeaders(tenantId: string | number): Record<string, string> {
  return { "X-Tenant-ID": String(tenantId) };
}

/**
 * Tenant creation and member management for platform-key provisioning.
 * Member calls locate the tenant via the X-Tenant-ID header, which the
 * platform API key requires on every tenant-scoped request.
 *
 * @see https://github.com/Tencent/WeKnora/blob/main/docs/租户管理.md
 */
export class TenantsApi {
  constructor(private readonly http: HttpClient) {}

  /**
   * Create a tenant. The creation endpoint is the one exception that must
   * not carry an X-Tenant-ID header.
   */
  create(name: string, options?: RequestOptions): Promise<Tenant> {
    return this.http.data("tenants", { method: "post", json: { name }, ...options });
  }

  /** Every active member of the tenant, paged through until the total is reached. */
  async members(tenantId: string | number, options?: RequestOptions): Promise<TenantMember[]> {
    const collected: TenantMember[] = [];
    for (let page = 1; ; page++) {
      const result = await this.http.data<TenantMemberPage>(
        `tenants/${encodePath(tenantId)}/members`,
        {
          ...options,
          searchParams: searchParams({ page, page_size: MEMBERS_PAGE_SIZE }),
          headers: tenantHeaders(tenantId),
        },
      );
      collected.push(...result.members);
      if (collected.length >= result.total || result.members.length < result.page_size) break;
    }
    return collected;
  }

  addMember(
    tenantId: string | number,
    input: { email: string; role: string },
    options?: RequestOptions,
  ): Promise<TenantMember> {
    return this.http.data(`tenants/${encodePath(tenantId)}/members`, {
      method: "post",
      json: input,
      ...options,
      headers: tenantHeaders(tenantId),
    });
  }

  removeMember(tenantId: string | number, userId: string, options?: RequestOptions): Promise<void> {
    return this.http.void(`tenants/${encodePath(tenantId)}/members/${encodePath(userId)}`, {
      method: "delete",
      ...options,
      headers: tenantHeaders(tenantId),
    });
  }
}
