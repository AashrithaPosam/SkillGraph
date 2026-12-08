/** Builds the temporal knowledge graph from the model's per-conversation extractions. */
import { KnowledgeGraph, USER_KEY } from '../kg/engine';
import type { GraphExtraction } from '../kg/types';
import type { Conversation, EntityType, Extraction } from './types';

const USER_ALIASES = new Set(['user', 'the user', 'me', 'i', 'myself', 'human']);

export function entityKey(name: string): string {
  const k = name
    .toLowerCase()
    .replace(/[`"'“”‘’]/g, '')
    .replace(/^the\s+/, '')
    .replace(/[.,;:!?]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return USER_ALIASES.has(k) ? USER_KEY : k;
}

export function toGraphExtraction(x: Extraction): GraphExtraction {
  const entities = new Map<string, { key: string; name: string; type: EntityType }>();
  const add = (name: string, type: EntityType) => {
    const key = entityKey(name);
    if (!key) return '';
    const prev = entities.get(key);
    if (!prev) entities.set(key, key === USER_KEY ? { key, name: 'You', type: 'Person' } : { key, name: name.trim(), type });
    else if (prev.type === 'Entity' && type !== 'Entity') prev.type = type;
    return key;
  };
  for (const e of x.entities) add(e.name, e.type);
  const edges = x.relations
    .map((r) => ({ source: add(r.source, 'Entity'), target: add(r.target, 'Entity'), name: r.relation, fact: r.fact, category: r.category }))
    .filter((e) => e.source && e.target && e.source !== e.target);
  return { entities: [...entities.values()], edges };
}

export function buildGraph(extractions: Extraction[], conversations: Conversation[]): KnowledgeGraph {
  const byId = new Map(conversations.map((c) => [c.id, c]));
  const kg = new KnowledgeGraph();
  const ordered = extractions
    .filter((x) => !x.error && byId.has(x.conversationId))
    .sort((a, b) => byId.get(a.conversationId)!.createdAt - byId.get(b.conversationId)!.createdAt);
  for (const x of ordered) {
    const c = byId.get(x.conversationId)!;
    kg.ingest({ id: c.id, title: c.title, provider: c.provider, at: c.createdAt }, toGraphExtraction(x));
  }
  return kg;
}
