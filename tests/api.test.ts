import { rm } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../api/llm';
import { GET, PUT } from '../api/workspace';
import { parseJsonObject } from '../server/deepseek';
import { buildExtractInput, normalizeExtraction, normalizeMerge, normalizeSkill, slugify } from '../server/prompts';

const deepseekReply = (content: unknown, usage = { prompt_tokens: 1200, prompt_cache_hit_tokens: 1000, prompt_cache_miss_tokens: 200, completion_tokens: 80 }) =>
  new Response(JSON.stringify({ model: 'deepseek-flash', choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }], usage }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(new Request('http://localhost/api/llm', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } }));

const extractBody = {
  task: 'extract',
  conversation: { title: 'Deploys', provider: 'claude', date: '2025-03-01', messages: [{ role: 'user', text: 'Always use pnpm.' }, { role: 'assistant', text: 'OK' }] },
};

describe('/api/llm', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('DEEPSEEK_API_KEY', 'test-key');
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('calls deepseek-flash in fast JSON mode for extraction and returns normalized output with usage', async () => {
    fetchMock.mockResolvedValueOnce(
      deepseekReply({
        observations: [{ kind: 'preference', statement: 'Use pnpm', quote: 'Always use pnpm.', turn: 1, origin: 'user', durable: true, generic: false, topic: 'Package Manager' }],
        entities: [{ name: 'pnpm', type: 'tool' }],
        relations: [{ source: 'User', relation: 'prefers', target: 'pnpm', fact: 'User prefers pnpm', category: 'Node package manager', turn: 1 }],
      }),
    );
    const res = await post(extractBody);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.observations[0]).toMatchObject({ kind: 'preference', topic: 'package manager' });
    expect(data.entities[0].type).toBe('Tool');
    expect(data.relations[0]).toMatchObject({ relation: 'PREFERS', category: 'node package manager' });
    expect(data.usage).toMatchObject({ prompt: 1200, cacheHit: 1000, cacheMiss: 200, completion: 80, calls: 1 });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.deepseek.com/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer test-key');
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ model: 'deepseek-flash', thinking: { type: 'disabled' }, response_format: { type: 'json_object' } });
    expect(sent.messages[0].role).toBe('system');
  });

  it('uses fast mode for merge and drops ids the model invented', async () => {
    fetchMock.mockResolvedValueOnce(
      deepseekReply({ items: [{ key: 'i1', title: 'Use pnpm', statement: 'Use pnpm.', observation_ids: ['o1', 'ghost'], superseded_by: 'nope' }] }),
    );
    const res = await post({ task: 'merge', kind: 'preference', observations: [{ id: 'o1', date: '2025-01-01', conversation: 'c', statement: 's', topic: 't' }] });
    const data = await res.json();
    expect(data.items).toEqual([{ key: 'i1', title: 'Use pnpm', statement: 'Use pnpm.', observationIds: ['o1'], supersededBy: null }]);
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent).toMatchObject({ thinking: { type: 'disabled' }, response_format: { type: 'json_object' } });
  });

  it('asks again when the model returns broken JSON, keeping JSON mode', async () => {
    fetchMock
      .mockResolvedValueOnce(deepseekReply('{"items":[{"key":"i1","title":"t" "statement":"s"}]}'))
      .mockResolvedValueOnce(deepseekReply({ items: [{ key: 'i1', title: 'Use pnpm', statement: 'Use pnpm.', observation_ids: ['o1'], superseded_by: null }] }));
    const res = await post({ task: 'merge', kind: 'preference', observations: [{ id: 'o1', date: '2025-01-01', conversation: 'c', statement: 's', topic: 't' }] });
    expect(res.status).toBe(200);
    expect((await res.json()).items).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).response_format).toEqual({ type: 'json_object' });
  });

  it('retries without JSON mode when the API rejects it, and on 5xx', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('bad', { status: 400 }))
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(deepseekReply('```json\n{"name":"Debug Deploy","description":"Use when a deploy fails.","body":"## Steps\\n1. Logs"}\n```'));
    const res = await post({ task: 'skill', title: 'Debug a deploy', statement: 's', evidence: [{ quote: 'q', conversation: 'c', date: 'd' }] });
    expect(res.status).toBe(200);
    expect((await res.json()).skill.name).toBe('debug-deploy');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).response_format).toBeUndefined();
  }, 10000);

  it('rejects invalid input, cross-site calls and a missing key', async () => {
    expect((await post({ task: 'nope' })).status).toBe(400);
    expect((await post({ task: 'extract', conversation: { messages: [{ role: 'system', text: 'x' }] } })).status).toBe(400);
    expect((await post(extractBody, { Origin: 'https://evil.example' })).status).toBe(403);
    vi.stubEnv('DEEPSEEK_API_KEY', '');
    const res = await post(extractBody);
    expect(res.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('prompt helpers', () => {
  it('numbers turns and clips long assistant messages', () => {
    const input = buildExtractInput({
      task: 'extract',
      conversation: { title: 'T', provider: 'chatgpt', date: '2025-01-01', messages: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'a'.repeat(5000) }] },
    });
    expect(input).toContain('[T1 USER]\nhi');
    expect(input).toContain('[T2 ASSISTANT]');
    expect(input).toContain('…[truncated]');
  });

  it('drops malformed observations and self-relations', () => {
    const out = normalizeExtraction(
      {
        observations: [{ kind: 'x', statement: 'a', quote: 'b', turn: 9 }, { statement: 'a', quote: 'b', turn: 1 }],
        relations: [{ source: 'A', relation: 'x', target: 'a', fact: 'f' }],
      },
      2,
    );
    expect(out.observations).toHaveLength(1);
    expect(out.observations[0].kind).toBe('knowledge');
    expect(out.relations).toHaveLength(0);
  });

  it('keeps each observation in at most one merged item', () => {
    const items = normalizeMerge({ items: [{ key: 'a', title: 't', statement: 's', observation_ids: ['o1'] }, { key: 'b', title: 't', statement: 's', observation_ids: ['o1'] }] }, new Set(['o1']));
    expect(items.map((i) => i.key)).toEqual(['a']);
  });

  it('validates skills and slugs', () => {
    expect(() => normalizeSkill({ body: 'no steps' }, 'x')).toThrow();
    expect(slugify('  Debug a Failed Deploy!! ')).toBe('debug-a-failed-deploy');
    expect(parseJsonObject('Here you go: {"a":1} thanks')).toEqual({ a: 1 });
  });
});

describe('/api/workspace (local storage backend)', () => {
  const id = '3f2b8c1e-1234-4abc-9def-0123456789ab';
  afterEach(() => rm(path.join(process.cwd(), '.data', 'workspaces', `${id}.json`), { force: true }));

  it('saves and loads results by anonymous id', async () => {
    const body = { version: 1, id, savedAt: 0, items: [], graph: null, files: [{ path: 'AGENTS.md', content: '# A' }] };
    const put = await PUT(new Request(`http://localhost/api/workspace?id=${id}`, { method: 'PUT', body: JSON.stringify(body) }));
    expect(put.status).toBe(200);
    const got = await GET(new Request(`http://localhost/api/workspace?id=${id}`));
    expect((await got.json()).files[0].content).toBe('# A');
  });

  it('rejects bad ids, mismatched bodies and unknown workspaces', async () => {
    expect((await GET(new Request('http://localhost/api/workspace?id=../../etc'))).status).toBe(400);
    const wrong = { version: 1, id: 'other', items: [], files: [] };
    expect((await PUT(new Request(`http://localhost/api/workspace?id=${id}`, { method: 'PUT', body: JSON.stringify(wrong) }))).status).toBe(400);
    expect((await GET(new Request('http://localhost/api/workspace?id=00000000-0000-4000-8000-000000000001'))).status).toBe(404);
  });
});
