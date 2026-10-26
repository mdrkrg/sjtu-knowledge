/**
 * `@sjtu-knowledge/frontend-utils/app-path`: base-aware application paths
 * shared by `apps/web` and `apps/provisioning-web`.
 *
 * The deployment base is a compile-time constant of each application, so every
 * helper takes it as an argument; callers pass `import.meta.env.BASE_URL`.
 */

const ROOT_BASE = "/";

/** Normalize a deployment base to `/` or `/<path>/`. */
export function normalizeBase(base: string): string {
  const pathname = `/${base.trim().replace(/^\/+|\/+$/g, "")}`;
  return pathname === ROOT_BASE ? ROOT_BASE : `${pathname}/`;
}

/** Validate and normalize a configured application base path. */
export function resolveAppBase(value: string | undefined): string {
  const configured = value?.trim() || ROOT_BASE;
  if (!configured.startsWith("/") || configured.startsWith("//") || /[?#\\]/u.test(configured)) {
    throw new Error("APP_BASE_PATH must be an absolute URL path");
  }
  return normalizeBase(configured);
}

function splitPathSuffix(path: string): [pathname: string, suffix: string] {
  const suffixIndex = path.search(/[?#]/);
  return suffixIndex === -1 ? [path, ""] : [path.slice(0, suffixIndex), path.slice(suffixIndex)];
}

/** Join an app-relative path (optionally carrying a query/hash) onto the base. */
export function joinAppPath(base: string, path: string): string {
  const normalizedBase = normalizeBase(base);
  const [pathname, suffix] = splitPathSuffix(path);
  const relativePath = pathname.replace(/^\/+/, "");
  return `${normalizedBase}${relativePath}${suffix}`;
}

/** Join an API-relative path onto the application base. */
export function joinApiPath(base: string, path: string): string {
  const relativePath = path.replace(/^\/+/, "").replace(/^api\//, "");
  return joinAppPath(base, `api/${relativePath}`);
}

/** Build an externally visible URL for a path within the application base. */
export function joinPublicAppUrl(origin: string | URL, base: string, path: string): string {
  return new URL(joinAppPath(base, path), origin).href;
}

/** Router base for `@solidjs/router`, or `undefined` when deployed at the root. */
export function appRouterBase(base: string): string | undefined {
  const normalizedBase = normalizeBase(base);
  return normalizedBase === ROOT_BASE ? undefined : normalizedBase.slice(0, -1);
}

/**
 * Strip the deployment base from a request pathname (query/hash preserved) so
 * routing and logging can match on root-relative API paths.
 */
export function stripAppPath(base: string, pathname: string): string {
  const normalizedBase = normalizeBase(base);
  if (normalizedBase === ROOT_BASE) return pathname;

  const [path, suffix] = splitPathSuffix(pathname);
  const baseWithoutTrailingSlash = normalizedBase.slice(0, -1);
  if (path === baseWithoutTrailingSlash || path === normalizedBase) return `/${suffix}`;
  if (!path.startsWith(normalizedBase)) return pathname;
  return `/${path.slice(normalizedBase.length)}${suffix}`;
}
