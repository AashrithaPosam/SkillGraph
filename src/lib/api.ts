/** Browser → /api calls. */
import type { ExtractRequest, ExtractResponse, MergeRequest, MergeResponse, SavedWorkspace, SkillRequest, SkillResponse } from './types';

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(url: string, init: RequestInit, timeoutMs = 30_000): Promise<T> {
  let res: Response;
  // A stuck call fails after timeoutMs instead of hanging the stage; the user's Stop still aborts at once.
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    res = await fetch(url, {
      ...init,
      signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
      headers: { 'Content-Type': 'application/json', ...init.headers },
    });
  } catch (e) {
    if (init.signal?.aborted) throw e;
    if (timeout.aborted) throw new ApiError(`The model did not answer within ${Math.round(timeoutMs / 1000)}s`, 504);
    // Status 0 = the request never reached the server; treated as fatal so the run stops with this message.
    throw new ApiError('Could not reach the server. Check your connection, or turn off ad blockers / privacy extensions for this site.', 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) {
    const msg = (data as { error?: string } | null)?.error ?? (res.status === 504 ? 'The model took too long (timeout)' : `Request failed (${res.status})`);
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

const llm = <T>(body: object, signal: AbortSignal | undefined, timeoutMs: number) =>
  request<T>('/api/llm', { method: 'POST', body: JSON.stringify(body), signal }, timeoutMs);

export const api = {
  extract: (req: Omit<ExtractRequest, 'task'>, signal?: AbortSignal) => llm<ExtractResponse>({ task: 'extract', ...req }, signal, 90_000),
  merge: (req: Omit<MergeRequest, 'task'>, signal?: AbortSignal) => llm<MergeResponse>({ task: 'merge', ...req }, signal, 120_000),
  skill: (req: Omit<SkillRequest, 'task'>, signal?: AbortSignal) => llm<SkillResponse>({ task: 'skill', ...req }, signal, 120_000),
  load: (id: string) => request<SavedWorkspace>(`/api/workspace?id=${id}`, { method: 'GET' }),
  save: (ws: SavedWorkspace) => request<{ ok: true; savedAt: number }>(`/api/workspace?id=${ws.id}`, { method: 'PUT', body: JSON.stringify(ws) }),
};

/** Runs `fn` over `items` with at most `limit` in flight. */
export async function pool<T>(items: T[], limit: number, fn: (item: T, index: number) => Promise<void>, signal?: AbortSignal) {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !signal?.aborted) {
      const i = next++;
      await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
