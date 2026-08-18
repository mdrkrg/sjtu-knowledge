import type { HttpClient, RequestOptions } from "./http.js";

export interface CreateUserInput {
  username: string;
  email: string;
  password?: string;
}

export interface CreateUserResult {
  user: { id: string } & Record<string, unknown>;
  generated_password?: string;
}

/**
 * System administration endpoints. They live outside the tenant-scoped routes,
 * and must not carry an X-Tenant-ID header.
 * Duplicate email addresses are rejected with HTTP 400.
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
