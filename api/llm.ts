/** POST /api/llm — runs one model step of the pipeline on DeepSeek. Prompts live here, not in the browser. */
import { callDeepSeek, UpstreamError } from '../server/deepseek.js';
import { crossSite, json, readBody } from '../server/http.js';
import {
  buildExtractInput,
  buildMergeInput,
  buildSkillInput,
  EXTRACT_SYSTEM,
  LIMITS,
  MERGE_SYSTEM,
  normalizeExtraction,
  normalizeMerge,
  normalizeSkill,
  SKILL_SYSTEM,
} from '../server/prompts.js';
import type { LlmRequest } from '../src/lib/types.js';

const MAX_BODY = 400_000;

function validate(body: unknown): LlmRequest | string {
  const b = body as Record<string, unknown>;
  if (!b || typeof b !== 'object') return 'Body must be a JSON object';
  if (b.task === 'extract') {
    const c = b.conversation as Record<string, unknown> | undefined;
    if (!c || !Array.isArray(c.messages) || !c.messages.length) return 'conversation.messages is required';
    if (c.messages.length > 2000) return 'Too many messages';
    const ok = c.messages.every(
      (m: unknown) =>
        !!m && typeof m === 'object' && ['user', 'assistant'].includes((m as { role: string }).role) && typeof (m as { text: unknown }).text === 'string',
    );
    return ok ? (b as unknown as LlmRequest) : 'Each message needs role (user|assistant) and text';
  }
  if (b.task === 'merge') {
    if (!['procedure', 'preference', 'knowledge'].includes(b.kind as string)) return 'Invalid kind';
    if (!Array.isArray(b.observations) || !b.observations.length) return 'observations is required';
    if (b.observations.length > LIMITS.mergeObservations) return 'SkillGraph was updated. Reload the page, then press Resume.';
    return b as unknown as LlmRequest;
  }
  if (b.task === 'skill') {
    if (typeof b.title !== 'string' || typeof b.statement !== 'string' || !Array.isArray(b.evidence)) return 'title, statement and evidence are required';
    return b as unknown as LlmRequest;
  }
  return 'Unknown task';
}

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return json({ error: 'Cross-site requests are not allowed' }, 403);
  const raw = await readBody(req, MAX_BODY);
  if (raw === null) return json({ error: 'Request too large' }, 413);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }
  const r = validate(parsed);
  if (typeof r === 'string') return json({ error: r }, 400);

  const t0 = Date.now();
  const size = r.task === 'extract' ? r.conversation.messages.length : r.task === 'merge' ? r.observations.length : r.evidence.length;
  // One line per call for timing in the Vercel logs: no conversation text.
  const log = (status: number, usage?: { prompt: number; completion: number; reasoning: number }) =>
    console.log(JSON.stringify({ task: r.task, size, status, ms: Date.now() - t0, ...usage }));

  try {
    let body: object;
    if (r.task === 'extract') {
      const out = await callDeepSeek({ system: EXTRACT_SYSTEM, user: buildExtractInput(r), thinking: false, maxTokens: 8000 });
      body = { ...normalizeExtraction(out.json, r.conversation.messages.length), usage: out.usage };
      log(200, out.usage);
    } else if (r.task === 'merge') {
      // Merging is grouping, not reasoning: fast mode skips the hidden reasoning text, which was most of the wait.
      const out = await callDeepSeek({ system: MERGE_SYSTEM, user: buildMergeInput(r), thinking: false, maxTokens: 8000 });
      body = { items: normalizeMerge(out.json, new Set(r.observations.map((o) => o.id))), usage: out.usage };
      log(200, out.usage);
    } else {
      const out = await callDeepSeek({ system: SKILL_SYSTEM, user: buildSkillInput(r), thinking: true, effort: 'low', maxTokens: 8000 });
      body = { skill: normalizeSkill(out.json, r.title), usage: out.usage };
      log(200, out.usage);
    }
    return json(body);
  } catch (e) {
    const status = e instanceof UpstreamError ? e.status : 502;
    log(status);
    return json({ error: e instanceof Error ? e.message : 'Model call failed' }, status);
  }
}
