import { describe, expect, it } from 'vitest';
import { KnowledgeGraph } from '../src/kg/engine';
import { agentsMd, buildFiles, skillFile } from '../src/lib/files';
import { buildGraph, entityKey } from '../src/lib/graph';
import { buildItems } from '../src/lib/items';
import type { Conversation, Extraction, Observation } from '../src/lib/types';
import { addUsage, cacheRate, costOf, emptyUsage } from '../src/lib/usage';

const conv = (id: string, day: number): Conversation => ({
  id,
  provider: 'claude',
  title: `Conversation ${id}`,
  createdAt: Date.UTC(2025, 0, day),
  updatedAt: Date.UTC(2025, 0, day),
  messages: [{ role: 'user', text: 'x' }],
});

const ext = (conversationId: string, relations: Extraction['relations'], entities: Extraction['entities'] = []): Extraction => ({
  conversationId,
  observations: [],
  entities,
  relations,
  usage: emptyUsage(),
  ms: 0,
});

const rel = (source: string, relation: Extraction['relations'][number]['relation'], target: string, category = '') => ({
  source,
  relation,
  target,
  fact: `${source} ${relation} ${target}`,
  category,
  turn: 1,
});

describe('knowledge graph', () => {
  it('resolves entity names and maps the user', () => {
    expect(entityKey('The User')).toBe('user');
    expect(entityKey('`PostgreSQL`.')).toBe('postgresql');
  });

  it('expires an older preference in the same category, in time order', () => {
    const convs = [conv('a', 1), conv('b', 20)];
    // Given out of order on purpose: the builder sorts by conversation date.
    const kg = buildGraph(
      [ext('b', [rel('User', 'PREFERS', 'uv', 'python package manager')]), ext('a', [rel('User', 'PREFERS', 'poetry', 'python package manager'), rel('User', 'USES', 'PostgreSQL', 'database')])],
      convs,
    );
    const poetry = kg.edges.get('user|PREFERS|poetry')!;
    const uv = kg.edges.get('user|PREFERS|uv')!;
    expect(poetry.invalidAt).toBe(Date.UTC(2025, 0, 20));
    expect(poetry.expiredBy).toBe(uv.uuid);
    expect(uv.invalidAt).toBeUndefined();
    expect(kg.edges.get('user|USES|postgresql')!.invalidAt).toBeUndefined();
    expect(kg.nodes.get('user')!.name).toBe('You');
    expect(kg.stats()).toMatchObject({ episodes: 2, expired: 1 });
  });

  it('expires on a prefers/avoids flip and reinforces repeated facts', () => {
    const kg = buildGraph(
      [ext('a', [rel('User', 'PREFERS', 'Jest'), rel('api', 'RUNS_ON', 'ECS')]), ext('b', [rel('User', 'AVOIDS', 'jest'), rel('API', 'RUNS_ON', 'ecs')])],
      [conv('a', 1), conv('b', 2)],
    );
    expect(kg.edges.get('user|PREFERS|jest')!.invalidAt).toBeDefined();
    expect(kg.edges.get('api|RUNS_ON|ecs')!.episodes).toEqual(['a', 'b']);
  });

  it('keeps unrelated categories and skips failed extractions', () => {
    const failed = { ...ext('b', [rel('User', 'PREFERS', 'bun', 'js runtime')]), error: 'boom' };
    const kg = buildGraph([ext('a', [rel('User', 'PREFERS', 'pnpm', 'node package manager')]), failed], [conv('a', 1), conv('b', 2)]);
    expect(kg.stats()).toMatchObject({ episodes: 1, expired: 0 });
  });

  it('round-trips through JSON and keeps time-travel validity', () => {
    const kg = buildGraph([ext('a', [rel('User', 'PREFERS', 'poetry', 'pm')]), ext('b', [rel('User', 'PREFERS', 'uv', 'pm')])], [conv('a', 1), conv('b', 9)]);
    const copy = KnowledgeGraph.fromJSON(JSON.parse(JSON.stringify(kg.toJSON())));
    expect(copy.stats()).toEqual(kg.stats());
    expect(copy.validEdges(Date.UTC(2025, 0, 5)).map((e) => e.target)).toEqual(['poetry']);
    expect(copy.search('uv')[0].key).toBe('uv');
  });
});

const o = (id: string, conversationId: string, quote: string): Observation => ({
  id,
  conversationId,
  kind: 'procedure',
  statement: 's',
  quote,
  turn: 1,
  origin: 'user',
  durable: true,
  generic: false,
  topic: 't',
});

describe('items and files', () => {
  const convs = [conv('a', 1), conv('b', 10)];
  const obs = [o('a#1', 'a', 'logs first'), o('b#1', 'b', 'then env vars'), o('b#2', 'b', 'old way')];
  const items = buildItems(
    'procedure',
    [
      { key: 'i2', title: 'Old deploy check', statement: 'Old.', observationIds: ['b#2'], supersededBy: 'i1' },
      { key: 'i1', title: 'Debug a failed deploy', statement: 'Check logs, then env vars.', observationIds: ['a#1', 'b#1', 'missing'], supersededBy: null },
    ],
    obs,
    convs,
  );

  it('attaches evidence, support and supersession', () => {
    expect(items[0].id).toBe('procedure:i1');
    expect(items[0].support).toBe(2);
    expect(items[0].evidence.map((e) => e.quote)).toEqual(['logs first', 'then env vars']);
    expect(items[1]).toMatchObject({ status: 'superseded', supersededBy: 'procedure:i1' });
  });

  it('writes SKILL.md with front matter and provenance, and exports only accepted items', () => {
    const accepted = [{ ...items[0], decision: 'accepted' as const, skill: { name: 'debug-failed-deploy', description: 'Use when a deploy fails.', body: '## Steps\n1. Check logs' } }, items[1]];
    const f = skillFile(accepted[0])!;
    expect(f.path).toBe('.claude/skills/debug-failed-deploy/SKILL.md');
    expect(f.content.startsWith('---\nname: debug-failed-deploy\ndescription: "Use when a deploy fails."\n---\n')).toBe(true);
    expect(f.content).toContain('2 conversation(s)');
    const files = buildFiles(accepted, null);
    expect(files.map((x) => x.path)).toEqual(['.claude/skills/debug-failed-deploy/SKILL.md', 'AGENTS.md', 'CLAUDE.md', 'skillgraph/items.json']);
    expect(JSON.parse(files[3].content)).toHaveLength(1);
    expect(agentsMd(accepted)).toContain('use the `debug-failed-deploy` skill');
  });

  it('keeps skill folders unique when two procedures share a name', () => {
    const skill = { name: 'deploy', description: 'Use when deploying.', body: '## Steps\n1. x' };
    const a = { ...items[0], decision: 'accepted' as const, skill };
    const b = { ...items[0], id: 'procedure:i9', decision: 'accepted' as const, skill };
    const files = buildFiles([a, b], null);
    expect(files.slice(0, 2).map((f) => f.path)).toEqual(['.claude/skills/deploy/SKILL.md', '.claude/skills/deploy-2/SKILL.md']);
    expect(files[1].content).toContain('name: deploy-2');
    expect(files[2].content).toContain('.claude/skills/deploy-2/SKILL.md');
  });

  it('computes usage, cache rate and cost', () => {
    const u = addUsage(addUsage(undefined, { prompt: 1_000_000, cacheHit: 600_000, cacheMiss: 400_000, completion: 100_000, reasoning: 0, calls: 1 }), emptyUsage());
    expect(cacheRate(u)).toBeCloseTo(0.6);
    expect(costOf(u)).toBeCloseTo(0.6 * 0.006 + 0.4 * 0.3 + 0.1 * 1.2);
  });
});
