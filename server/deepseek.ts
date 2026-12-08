/** Thin DeepSeek client (OpenAI-compatible chat completions). The API key never leaves the server. */
import type { Usage } from '../src/lib/types.js';

export const MODEL = 'deepseek-flash';
const endpoint = () => `${(process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '')}/chat/completions`;

export type { Usage };

export interface CallOptions {
  system: string;
  user: string;
  thinking: boolean;
  /** Reasoning effort in thinking mode (default high). */
  effort?: 'low' | 'high';
  maxTokens: number;
}

export interface CallResult {
  json: unknown;
  usage: Usage;
  model: string;
  thinking: boolean;
}

export class UpstreamError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Parse a JSON object out of model text (tolerates code fences and leading prose). */
export function parseJsonObject(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new Error('Model did not return JSON');
  }
}

function toUsage(u: Record<string, unknown> | undefined): Usage {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const details = (u?.completion_tokens_details ?? {}) as Record<string, unknown>;
  const prompt = n(u?.prompt_tokens);
  const hit = n(u?.prompt_cache_hit_tokens);
  return {
    prompt,
    cacheHit: hit,
    cacheMiss: u && 'prompt_cache_miss_tokens' in u ? n(u.prompt_cache_miss_tokens) : prompt - hit,
    completion: n(u?.completion_tokens),
    reasoning: n(details.reasoning_tokens),
    calls: 1,
  };
}

async function post(body: Record<string, unknown>, key: string) {
  return fetch(endpoint(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
}

export async function callDeepSeek(opts: CallOptions): Promise<CallResult> {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) throw new UpstreamError('DEEPSEEK_API_KEY is not set on the server', 503);

  const base: Record<string, unknown> = {
    model: MODEL,
    // Identical system prompt first → DeepSeek's automatic prefix cache serves it on every call.
    messages: [
      { role: 'system', content: opts.system },
      { role: 'user', content: opts.user },
    ],
    thinking: { type: opts.thinking ? 'enabled' : 'disabled' },
    max_tokens: opts.maxTokens,
    stream: false,
  };
  if (opts.thinking) base.reasoning_effort = opts.effort ?? 'high';
  else base.temperature = 0.1;

  let lastError = '';
  // JSON mode first; if the API rejects the combination, fall back to the prompt-level JSON instruction only.
  let jsonMode = true;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await post(jsonMode ? { ...base, response_format: { type: 'json_object' } } : base, key);
    if (res.status === 429 || res.status >= 500) {
      lastError = `DeepSeek ${res.status}`;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 300);
      if (jsonMode && res.status === 400) {
        jsonMode = false;
        lastError = `DeepSeek 400: ${detail}`;
        continue;
      }
      throw new UpstreamError(`DeepSeek ${res.status}: ${detail}`, res.status === 401 ? 503 : 502);
    }
    const data = (await res.json()) as {
      model?: string;
      choices?: { message?: { content?: string }; finish_reason?: string }[];
      usage?: Record<string, unknown>;
    };
    const choice = data.choices?.[0];
    const content = choice?.message?.content ?? '';
    if (!content.trim()) {
      lastError = 'DeepSeek returned empty content';
      continue;
    }
    // Broken or cut-off JSON happens occasionally on long outputs: ask again rather than failing the stage.
    try {
      if (choice?.finish_reason === 'length') throw new Error('output hit the token limit');
      return { json: parseJsonObject(content), usage: toUsage(data.usage), model: data.model ?? MODEL, thinking: opts.thinking };
    } catch (e) {
      lastError = `Invalid JSON from model (${e instanceof Error ? e.message : 'parse error'})`;
    }
  }
  throw new UpstreamError(lastError || 'DeepSeek request failed', 502);
}
