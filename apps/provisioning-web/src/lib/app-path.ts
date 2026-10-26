import {
  joinAppPath,
  appRouterBase as routerBase,
  stripAppPath as stripBase,
} from "@sjtu-knowledge/frontend-utils/app-path";

export function appPath(path: string): string {
  return joinAppPath(import.meta.env.BASE_URL, path);
}

export function appRouterBase(): string | undefined {
  return routerBase(import.meta.env.BASE_URL);
}

export function stripAppPath(pathname: string): string {
  return stripBase(import.meta.env.BASE_URL, pathname);
}
