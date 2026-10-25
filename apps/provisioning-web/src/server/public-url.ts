import { appPath } from "@/lib/app-path";
import { configuredOrigin } from "./auth/origin";

/** Build an externally visible application URL without allowing paths in APP_PUBLIC_ORIGIN. */
export function publicAppUrl(path: string): string {
  return new URL(appPath(path), configuredOrigin()).href;
}
