/** Domain types shared by the browser app and the server functions. */

export type Provider = 'chatgpt' | 'claude' | 'claude-code' | 'perplexity' | 'document';
export type Kind = 'procedure' | 'preference' | 'knowledge';

export interface Message {
  role: 'user' | 'assistant';
  text: string;
  at?: number;
}

export interface Conversation {
  id: string;
  provider: Provider;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
  /** Set when the file had no speaker labels, so roles are a guess. */
  warning?: string;
}

export interface Usage {
  prompt: number;
  cacheHit: number;
  cacheMiss: number;
  completion: number;
  reasoning: number;
  calls: number;
}

export interface Redaction {
  conversationId: string;
  turn: number;
  type: string;
  /** Masked preview, never the secret itself. */
  preview: string;
}

export interface Observation {
  id: string;
  conversationId: string;
  kind: Kind;
  statement: string;
  quote: string;
  turn: number;
  origin: 'user' | 'assistant';
  durable: boolean;
  generic: boolean;
  topic: string;
}

/** How much of each conversation the model reads. The browser trims to this before sending. */
export const MODEL_LIMITS = {
  messageChars: 20000,
  assistantChars: 1500,
  conversationChars: 60000,
  /** Per merge call; larger requests are refused so an outdated page cannot send one huge, slow call. */
  mergeObservations: 80,
  skillEvidence: 30,
};

export const ENTITY_TYPES = [
  'Person',
  'Organization',
  'Project',
  'Service',
  'Tool',
  'Infrastructure',
  'Concept',
  'Incident',
  'Location',
  'Entity',
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export const RELATIONS = [
  'PREFERS',
  'AVOIDS',
  'USES',
  'WORKS_ON',
  'RUNS_ON',
  'DEPENDS_ON',
  'PART_OF',
  'CAUSED',
  'FIXED_BY',
  'REPLACED_BY',
  'RELATED_TO',
] as const;
export type Relation = (typeof RELATIONS)[number];

export interface ExtractedEntity {
  name: string;
  type: EntityType;
}

export interface ExtractedRelation {
  source: string;
  relation: Relation;
  target: string;
  fact: string;
  /** Slot for PREFERS/USES/AVOIDS (e.g. "python package manager"); a newer value in the same slot expires the older one. */
  category: string;
  turn: number;
}

/** Output of the extract stage for one conversation. */
export interface Extraction {
  conversationId: string;
  observations: Observation[];
  entities: ExtractedEntity[];
  relations: ExtractedRelation[];
  usage: Usage;
  ms: number;
  error?: string;
}

export interface Dropped {
  observation: Observation;
  reason: string;
}

export type Decision = 'pending' | 'accepted' | 'rejected';

export interface Evidence {
  observationId: string;
  conversationId: string;
  conversationTitle: string;
  provider: Provider;
  at: number;
  turn: number;
  quote: string;
}

export interface SkillDoc {
  name: string;
  description: string;
  body: string;
}

export interface Item {
  id: string;
  kind: Kind;
  title: string;
  statement: string;
  evidence: Evidence[];
  /** Distinct conversations that support the item. */
  support: number;
  firstSeen: number;
  lastSeen: number;
  status: 'current' | 'superseded';
  supersededBy?: string;
  skill?: SkillDoc;
  decision: Decision;
  edited?: boolean;
}

export type StageId = 'parse' | 'scrub' | 'extract' | 'filter' | 'merge' | 'skills' | 'graph';
export type StageStatus = 'idle' | 'running' | 'done' | 'error';

export interface StageRecord {
  status: StageStatus;
  startedAt?: number;
  endedAt?: number;
  done: number;
  total: number;
  activity?: string;
  summary: Record<string, number>;
  usage?: Usage;
  error?: string;
}

/** Wire formats for /api/llm. */
export interface ExtractRequest {
  task: 'extract';
  conversation: { title: string; provider: Provider; date: string; messages: { role: 'user' | 'assistant'; text: string }[] };
}
export interface ExtractResponse {
  observations: Omit<Observation, 'id' | 'conversationId'>[];
  entities: ExtractedEntity[];
  relations: ExtractedRelation[];
  usage: Usage;
}

export interface MergeRequest {
  task: 'merge';
  kind: Kind;
  observations: { id: string; date: string; conversation: string; statement: string; topic: string }[];
}
export interface MergeResponse {
  items: { key: string; title: string; statement: string; observationIds: string[]; supersededBy: string | null }[];
  usage: Usage;
}

export interface SkillRequest {
  task: 'skill';
  title: string;
  statement: string;
  evidence: { quote: string; conversation: string; date: string }[];
}
export interface SkillResponse {
  skill: SkillDoc;
  usage: Usage;
}

export type LlmRequest = ExtractRequest | MergeRequest | SkillRequest;

/** What is stored on the server for a workspace: results only, never conversations. */
export interface SavedWorkspace {
  version: 1;
  id: string;
  savedAt: number;
  items: Item[];
  graph: { nodes: unknown[]; edges: unknown[]; episodes: unknown[] } | null;
  files: { path: string; content: string }[];
}
