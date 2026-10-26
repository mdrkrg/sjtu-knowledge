import { joinPublicAppUrl } from "@sjtu-knowledge/frontend-utils/app-path";
import { configuredOrigin } from "./auth/origin";

/** Build an externally visible application URL without allowing paths in APP_PUBLIC_ORIGIN. */
export function publicAppUrl(path: string): string {
  return joinPublicAppUrl(configuredOrigin(), import.meta.env.BASE_URL, path);
}
