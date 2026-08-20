import type { HttpClient, RequestOptions } from "./http.js";

export interface CreateUserInput {
  username: string;
  email: string;
  /** Omit or pass null to have the server mint a random password. */
  password?: string;
}

export interface CreateUserResult {
  user: { id: string } & Record<string, unknown>;
  /**
   * Present only when the request omitted `password` (or sent null): the
   * server-minted plaintext password, returned exactly once and could not
   * be fetched again.
   */
  generated_password?: string;
  /** Present only when the request resolved to an already-existing user. */
  idempotent?: boolean;
}

/**
 * System administration endpoints. They live outside the tenant-scoped routes,
 * and must not carry an X-Tenant-ID header.
 * A duplicate resolves idempotently with HTTP 200 and the existing user only
 * when both email and username match that user; a request whose email or
 * username alone collides with a different existing user fails with HTTP 409.
 * A provided `password` (including an empty string) is policy-checked and
 * rejected with 400 when weak; omitting it (or null) mints a random password.
 */
export class SystemApi {
  constructor(private readonly http: HttpClient) {}

  createUser(input: CreateUserInput, options?: RequestOptions): Promise<CreateUserResult> {
    return this.http.data("system/admin/users/create", {
      method: "post",
      json: input,
      ...options,
    });
  }
}
