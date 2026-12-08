/** GET/PUT /api/workspace?id=<uuid> — stores generated skill files and results under an anonymous id. */
import { crossSite, json, readBody } from '../server/http.js';
import { ID_RE, loadWorkspace, MAX_BYTES, saveWorkspace, StorageUnavailable } from '../server/storage.js';

function idOf(req: Request): string | null {
  const id = new URL(req.url).searchParams.get('id') ?? '';
  return ID_RE.test(id) ? id : null;
}

function failure(e: unknown): Response {
  if (e instanceof StorageUnavailable) return json({ error: e.message }, 503);
  return json({ error: 'Storage error' }, 500);
}

export async function GET(req: Request): Promise<Response> {
  const id = idOf(req);
  if (!id) return json({ error: 'Invalid workspace id' }, 400);
  try {
    const data = await loadWorkspace(id);
    if (!data) return json({ error: 'Not found' }, 404);
    return new Response(data, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch (e) {
    return failure(e);
  }
}

export async function PUT(req: Request): Promise<Response> {
  if (crossSite(req)) return json({ error: 'Cross-site requests are not allowed' }, 403);
  const id = idOf(req);
  if (!id) return json({ error: 'Invalid workspace id' }, 400);
  const raw = await readBody(req, MAX_BYTES);
  if (raw === null) return json({ error: 'Workspace too large' }, 413);
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }
  if (body.version !== 1 || body.id !== id || !Array.isArray(body.items) || !Array.isArray(body.files)) {
    return json({ error: 'Invalid workspace' }, 400);
  }
  try {
    await saveWorkspace(id, JSON.stringify({ ...body, savedAt: Date.now() }));
    return json({ ok: true, savedAt: Date.now() });
  } catch (e) {
    return failure(e);
  }
}
