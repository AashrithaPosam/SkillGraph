/** Small helpers shared by the API routes. */

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** Reject cross-site browser calls so the API is only usable from this app. */
export function crossSite(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).host !== new URL(req.url).host;
  } catch {
    return true;
  }
}

export async function readBody(req: Request, maxBytes: number): Promise<string | null> {
  const text = await req.text();
  return new TextEncoder().encode(text).length > maxBytes ? null : text;
}
