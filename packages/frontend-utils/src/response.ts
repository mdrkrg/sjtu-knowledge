/** Add non-empty headers in place, rebuilding responses whose headers are immutable. */
export function withResponseHeaders(response: Response, entries: Record<string, string>): Response {
  const pairs = Object.entries(entries).filter(([, value]) => value.length > 0);
  if (pairs.length === 0) return response;
  try {
    for (const [name, value] of pairs) response.headers.set(name, value);
    return response;
  } catch {
    const headers = new Headers(response.headers);
    for (const [name, value] of pairs) headers.set(name, value);
    return new Response(response.body, {
      headers,
      status: response.status,
      statusText: response.statusText,
    });
  }
}
