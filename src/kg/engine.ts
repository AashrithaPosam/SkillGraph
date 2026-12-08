import type { EntityEdge, EntityNode, EntityType, Episode, GraphExtraction, GraphJSON, IngestResult } from './types';

/** The human whose conversations are ingested. */
export const USER_KEY = 'user';

/** Relations where a person holds one value per category: a newer value expires the older one. */
const SINGLE_VALUED = new Set(['PREFERS', 'USES']);

/** Deterministic UUID-looking id from a string (stable across rebuilds). */
export function uuidOf(seed: string): string {
  const h = (s: number) => {
    let x = 0x811c9dc5 ^ s;
    for (let i = 0; i < seed.length; i++) {
      x ^= seed.charCodeAt(i);
      x = Math.imul(x, 0x01000193);
    }
    return (x >>> 0).toString(16).padStart(8, '0');
  };
  const a = h(1) + h(2) + h(3) + h(4);
  return `${a.slice(0, 8)}-${a.slice(8, 12)}-4${a.slice(13, 16)}-a${a.slice(17, 20)}-${a.slice(20, 32)}`;
}

export class KnowledgeGraph {
  nodes = new Map<string, EntityNode>();
  edges = new Map<string, EntityEdge>();
  episodes: Episode[] = [];
  private byBase = new Map<string, string[]>();

  static fromJSON(data: GraphJSON): KnowledgeGraph {
    const kg = new KnowledgeGraph();
    kg.episodes = data.episodes;
    for (const n of data.nodes) kg.nodes.set(n.key, n);
    for (const e of data.edges) {
      kg.edges.set(e.key, e);
      const base = `${e.source}|${e.name}|${e.target}`;
      kg.byBase.set(base, [...(kg.byBase.get(base) ?? []), e.key]);
    }
    return kg;
  }

  toJSON(): GraphJSON {
    return { nodes: [...this.nodes.values()], edges: [...this.edges.values()], episodes: this.episodes };
  }

  episode(id: string) {
    return this.episodes.find((e) => e.id === id);
  }

  private ensureNode(key: string, name: string, type: EntityType, ep: Episode, res: IngestResult) {
    const existing = this.nodes.get(key);
    if (existing) {
      if (!existing.episodes.includes(ep.id)) existing.episodes.push(ep.id);
      // A typed mention beats an untyped one.
      if (existing.type === 'Entity' && type !== 'Entity') existing.type = type;
      return existing;
    }
    const node: EntityNode = { uuid: uuidOf('node:' + key), key, name, type, createdAt: ep.at, episodes: [ep.id] };
    this.nodes.set(key, node);
    res.newEntities.push(key);
    return node;
  }

  private invalidate(edge: EntityEdge, at: number, by: string, res: IngestResult) {
    if (edge.invalidAt !== undefined) return;
    edge.invalidAt = at;
    edge.expiredBy = by;
    res.invalidated.push(edge.key);
  }

  /** Episodes must be ingested in time order for invalidation to be correct. */
  ingest(ep: Episode, extraction: GraphExtraction): IngestResult {
    const res: IngestResult = { newEntities: [], newEdges: [], reinforcedEdges: [], invalidated: [] };
    this.episodes.push(ep);
    for (const e of extraction.entities) this.ensureNode(e.key, e.name, e.type, ep, res);

    for (const c of extraction.edges) {
      if (c.source === c.target || !this.nodes.has(c.source) || !this.nodes.has(c.target)) continue;
      const base = `${c.source}|${c.name}|${c.target}`;
      const keys = this.byBase.get(base) ?? [];
      const live = keys.map((k) => this.edges.get(k)!).find((e) => e.invalidAt === undefined);
      if (live) {
        if (!live.episodes.includes(ep.id)) {
          live.episodes.push(ep.id);
          res.reinforcedEdges.push(live.key);
        }
        continue;
      }
      const key = keys.length ? `${base}#${keys.length}` : base;
      const edge: EntityEdge = {
        uuid: uuidOf('edge:' + key),
        key,
        source: c.source,
        target: c.target,
        name: c.name,
        fact: c.fact,
        category: c.category,
        episodes: [ep.id],
        createdAt: ep.at,
        validAt: ep.at,
      };
      this.edges.set(key, edge);
      this.byBase.set(base, [...keys, key]);
      res.newEdges.push(key);

      // Temporal invalidation: newer statements expire the ones they contradict.
      for (const old of this.edges.values()) {
        if (old === edge || old.source !== c.source || old.invalidAt !== undefined || old.validAt > ep.at) continue;
        const flip = old.target === c.target && ((old.name === 'PREFERS' && c.name === 'AVOIDS') || (old.name === 'AVOIDS' && c.name === 'PREFERS'));
        const sameSlot =
          SINGLE_VALUED.has(c.name) && old.name === c.name && old.target !== c.target && !!c.category && old.category === c.category;
        if (flip || sameSlot) this.invalidate(old, ep.at, edge.uuid, res);
      }
    }
    return res;
  }

  // ---------------------------------------------------------------- queries

  isValid(e: EntityEdge, at = Infinity) {
    return e.validAt <= at && (e.invalidAt === undefined || e.invalidAt > at);
  }

  validEdges(at = Infinity): EntityEdge[] {
    return [...this.edges.values()].filter((e) => this.isValid(e, at));
  }

  degree(key: string, at = Infinity): number {
    let d = 0;
    for (const e of this.edges.values()) if (this.isValid(e, at) && (e.source === key || e.target === key)) d++;
    return d;
  }

  edgesOf(key: string): EntityEdge[] {
    return [...this.edges.values()].filter((e) => e.source === key || e.target === key);
  }

  search(query: string, limit = 12): { kind: 'entity' | 'fact'; key: string; score: number; text: string }[] {
    const terms = query.toLowerCase().split(/[^a-z0-9_.-]+/).filter((t) => t.length > 1);
    if (!terms.length) return [];
    const out: { kind: 'entity' | 'fact'; key: string; score: number; text: string }[] = [];
    for (const n of this.nodes.values()) {
      const hay = `${n.name} ${n.type}`.toLowerCase();
      const s = terms.reduce((acc, t) => acc + (n.name.toLowerCase().includes(t) ? 3 : hay.includes(t) ? 1 : 0), 0);
      if (s > 0) out.push({ kind: 'entity', key: n.key, score: s + Math.log1p(n.episodes.length) * 0.3, text: n.name });
    }
    for (const e of this.edges.values()) {
      const hay = `${e.fact} ${e.name}`.toLowerCase();
      const hits = terms.filter((t) => hay.includes(t)).length;
      if (hits) out.push({ kind: 'fact', key: e.key, score: hits / terms.length + (e.invalidAt ? 0 : 0.2), text: e.fact });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  stats() {
    const edges = [...this.edges.values()];
    return {
      entities: this.nodes.size,
      facts: edges.length,
      valid: edges.filter((e) => e.invalidAt === undefined).length,
      expired: edges.filter((e) => e.invalidAt !== undefined).length,
      episodes: this.episodes.length,
    };
  }
}
