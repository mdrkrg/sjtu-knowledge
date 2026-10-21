// Keep in sync with apps/provisioning-web/src/lib/app-path.ts (and its tests).
function normalizeBase(base: string): string {
  const pathname = `/${base.trim().replace(/^\/+|\/+$/g, "")}`;
  return pathname === "/" ? "/" : `${pathname}/`;
}

function splitPathSuffix(path: string): [pathname: string, suffix: string] {
  const suffixIndex = path.search(/[?#]/);
  return suffixIndex === -1 ? [path, ""] : [path.slice(0, suffixIndex), path.slice(suffixIndex)];
}

export function joinAppPath(base: string, path: string): string {
  const normalizedBase = normalizeBase(base);
  const [pathname, suffix] = splitPathSuffix(path);
  const relativePath = pathname.replace(/^\/+/, "");
  return `${normalizedBase}${relativePath}${suffix}`;
}

export function appRouterBase(): string | undefined {
  const base = normalizeBase(import.meta.env.BASE_URL);
  return base === "/" ? undefined : base.slice(0, -1);
}

export function appPath(path: string): string {
  return joinAppPath(import.meta.env.BASE_URL, path);
}

export function stripAppPath(pathname: string): string {
  const base = normalizeBase(import.meta.env.BASE_URL);
  if (base === "/") return pathname;

  const [path, suffix] = splitPathSuffix(pathname);
  const baseWithoutTrailingSlash = base.slice(0, -1);
  if (path === baseWithoutTrailingSlash || path === base) return `/${suffix}`;
  if (!path.startsWith(base)) return pathname;
  return `/${path.slice(base.length)}${suffix}`;
}
