export function configuredOrigin(): URL {
  const raw = process.env.APP_PUBLIC_ORIGIN;
  if (!raw) throw new Error("APP_PUBLIC_ORIGIN is required");
  const origin = new URL(raw);
  if (origin.pathname !== "/" || origin.search || origin.hash)
    throw new Error("APP_PUBLIC_ORIGIN must be an origin");
  return origin;
}
