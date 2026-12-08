/** Temporal knowledge graph model (Graphiti-style): episodes → entities + fact edges. */
import type { EntityType, Provider } from '../lib/types';

export type { EntityType };

/** One conversation ingested into the graph. */
export interface Episode {
  id: string;
  title: string;
  provider: Provider;
  /** ms since epoch */
  at: number;
}

export interface EntityNode {
  uuid: string;
  key: string;
  name: string;
  type: EntityType;
  createdAt: number;
  episodes: string[];
}

export interface EntityEdge {
  uuid: string;
  key: string;
  source: string;
  target: string;
  /** Relation type, e.g. PREFERS, RUNS_ON, RELATED_TO */
  name: string;
  fact: string;
  category: string;
  episodes: string[];
  createdAt: number;
  validAt: number;
  invalidAt?: number;
  expiredBy?: string;
}

export interface GraphExtraction {
  entities: { key: string; name: string; type: EntityType }[];
  edges: { source: string; target: string; name: string; fact: string; category: string }[];
}

export interface IngestResult {
  newEntities: string[];
  newEdges: string[];
  reinforcedEdges: string[];
  invalidated: string[];
}

export interface GraphJSON {
  nodes: EntityNode[];
  edges: EntityEdge[];
  episodes: Episode[];
}
