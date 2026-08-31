import type { HttpClient, RequestOptions } from "./http.js";

export interface PushLtiBindingInput {
  /** Primary key of a row in WeKnora's lti_registrations table. */
  registration_id: number;
  /** Directory identifier (e.g. SIS id) issued by the platform. */
  external_uid: string;
  /** WeKnora account id the directory identifier resolves to. */
  user_id: string;
}

export interface PushLtiBindingResult {
  authority: string;
  external_uid: string;
  user_id: string;
  resolved_via: string;
}

/**
 * LTI binding management endpoints, consumed by the provisioning daemon with
 * the platform API key (manage_members capability). Bindings map directory
 * identifiers to WeKnora accounts so an LTI launch can resolve pre-provisioned
 * users without relying on matching email addresses.
 */
export class LtiApi {
  constructor(private readonly http: HttpClient) {}

  /** POST /api/v1/lti/bindings - idempotent upsert of one directory binding. */
  pushBinding(input: PushLtiBindingInput, options?: RequestOptions): Promise<PushLtiBindingResult> {
    return this.http.data("lti/bindings", {
      method: "post",
      json: input,
      ...options,
    });
  }
}
