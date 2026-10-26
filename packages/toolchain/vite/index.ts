import path from "node:path";

export interface AppAlias {
  find: string;
  replacement: string;
}

export interface AppAliasOptions {
  atStyledSystem?: boolean;
}

/** Build the source and generated-style aliases shared by Solid applications. */
export function appAliases(
  appRoot: string,
  { atStyledSystem = false }: AppAliasOptions = {},
): AppAlias[] {
  const styledSystem = path.resolve(appRoot, "styled-system");
  return [
    { find: "@", replacement: path.resolve(appRoot, "src") },
    ...(atStyledSystem ? [{ find: "@styled-system", replacement: styledSystem }] : []),
    { find: "styled-system", replacement: styledSystem },
  ];
}
