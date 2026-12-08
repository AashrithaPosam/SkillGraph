/** Prompts for each model stage, plus validation of what the model returns. */
import { ENTITY_TYPES, MODEL_LIMITS, RELATIONS } from '../src/lib/types.js';
import type {
  EntityType,
  ExtractedEntity,
  ExtractedRelation,
  ExtractRequest,
  Kind,
  MergeRequest,
  MergeResponse,
  Observation,
  Relation,
  SkillDoc,
  SkillRequest,
} from '../src/lib/types.js';

export const LIMITS = MODEL_LIMITS;

// ---------------------------------------------------------------- extract

export const EXTRACT_SYSTEM = `You read one conversation between a USER and an AI ASSISTANT and extract what an AI agent should remember about how this user works.

Return a json object with exactly these keys:
{
  "observations": [
    {
      "kind": "procedure" | "preference" | "knowledge",
      "statement": "standalone sentence, written as an instruction to an agent",
      "quote": "verbatim excerpt (max 200 chars) copied exactly from the cited turn",
      "turn": 3,
      "origin": "user" | "assistant",
      "durable": true,
      "generic": false,
      "topic": "2-4 word topic"
    }
  ],
  "entities": [{ "name": "pnpm", "type": "Tool" }],
  "relations": [
    { "source": "User", "relation": "PREFERS", "target": "pnpm", "fact": "User prefers pnpm over npm", "category": "node package manager", "turn": 3 }
  ]
}

Kinds:
- procedure: a multi-step way the user does a task (debugging order, release checklist, review routine). Statement names the task and the steps in order.
- preference: a choice or rule the user wants followed (tools, style, formats, things to avoid).
- knowledge: a fact about the user's world an agent would otherwise not know (their systems, team conventions, constraints, schedules).

Rules:
- Only extract things that come from the USER: stated, demanded, corrected, or repeated by them. If the idea only appears in an ASSISTANT turn and the user merely accepted it, set "origin": "assistant".
- "quote" must be copied character-for-character from the turn number given in "turn". Prefer quoting USER turns.
- "durable": false for one-off or temporary details (a single date, a travel plan, a one-time bug value).
- "generic": true if any competent assistant would already do this without being told ("write clean code", "explain clearly").
- Do not extract facts the assistant taught the user, general world knowledge, or opinions about the assistant itself.
- Never include secrets, tokens, passwords, or text marked [REDACTED:...].
- Prefer fewer, high-signal observations. An empty list is a valid answer.

Entities and relations (for a knowledge graph):
- The human user is always the entity named "User" with type "Person".
- Entity types: ${ENTITY_TYPES.join(', ')}.
- Relations: ${RELATIONS.join(', ')}.
- Use concrete names exactly as written (e.g. "PostgreSQL", "ledger-svc"). No generic nouns like "code" or "the app".
- For PREFERS, USES and AVOIDS give a "category" naming the slot the target fills (e.g. "python package manager", "test runner"). For other relations use "".
- "fact" is one short sentence that is true according to the conversation.`;

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max)} …[truncated]` : text;
}

export function buildExtractInput(req: ExtractRequest): string {
  const c = req.conversation;
  let budget = LIMITS.conversationChars;
  const lines: string[] = [];
  c.messages.forEach((m, i) => {
    if (budget <= 0) return;
    const text = clip(m.text, m.role === 'user' ? LIMITS.messageChars : LIMITS.assistantChars).slice(0, budget);
    budget -= text.length;
    lines.push(`[T${i + 1} ${m.role.toUpperCase()}]\n${text}`);
  });
  return `Conversation: "${c.title}" (${c.provider}, ${c.date})\n\n${lines.join('\n\n')}`;
}

const KINDS: Kind[] = ['procedure', 'preference', 'knowledge'];
const str = (v: unknown, max = 600) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const arr = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [];

export function normalizeEntityType(v: unknown): EntityType {
  const s = str(v).toLowerCase();
  return ENTITY_TYPES.find((t) => t.toLowerCase() === s) ?? 'Entity';
}

export function normalizeRelation(v: unknown): Relation {
  const s = str(v).toUpperCase().replace(/[^A-Z]+/g, '_').replace(/^_|_$/g, '');
  return (RELATIONS as readonly string[]).includes(s) ? (s as Relation) : 'RELATED_TO';
}

export function normalizeExtraction(raw: unknown, turns: number) {
  const o = (raw ?? {}) as Record<string, unknown>;
  const observations: Omit<Observation, 'id' | 'conversationId'>[] = arr(o.observations)
    .map((x) => ({
      kind: KINDS.includes(x.kind as Kind) ? (x.kind as Kind) : 'knowledge',
      statement: str(x.statement, 400),
      quote: str(x.quote, 400),
      turn: Math.round(Number(x.turn)),
      origin: x.origin === 'assistant' ? ('assistant' as const) : ('user' as const),
      durable: x.durable !== false,
      generic: x.generic === true,
      topic: str(x.topic, 60).toLowerCase(),
    }))
    .filter((x) => x.statement && x.quote && Number.isInteger(x.turn) && x.turn >= 1 && x.turn <= turns);

  const entities: ExtractedEntity[] = arr(o.entities)
    .map((x) => ({ name: str(x.name, 80), type: normalizeEntityType(x.type) }))
    .filter((x) => x.name);

  const relations: ExtractedRelation[] = arr(o.relations)
    .map((x) => ({
      source: str(x.source, 80),
      relation: normalizeRelation(x.relation),
      target: str(x.target, 80),
      fact: str(x.fact, 300),
      category: str(x.category, 60).toLowerCase(),
      turn: Math.round(Number(x.turn)) || 0,
    }))
    .filter((x) => x.source && x.target && x.fact && x.source.toLowerCase() !== x.target.toLowerCase());

  return { observations, entities, relations };
}

// ---------------------------------------------------------------- merge

export const MERGE_SYSTEM = `You merge observations about one user into a clean list of items. All observations given to you share one kind.

Each input line is: id | date | conversation | statement | topic

Return a json object:
{
  "items": [
    { "key": "i1", "title": "max 8 words", "statement": "one or two sentences, written as an instruction to an agent", "observation_ids": ["o3", "o17"], "superseded_by": null }
  ]
}

Rules:
- Merge observations that mean the same thing, even if worded differently. Keep different ideas apart.
- Every observation id may appear in at most one item. Use only ids from the input.
- The statement must be supported by the merged observations; do not add details that are not in them.
- If the user changed their mind over time (e.g. used poetry, later switched to uv), make two items and set "superseded_by" on the OLDER item to the key of the NEWER item. Use dates to decide.
- For procedures, the title starts with a verb ("Debug a failed deploy") and the statement lists the steps in order.
- Drop nothing on purpose: an observation that matches no other one becomes its own item.`;

export function buildMergeInput(req: MergeRequest): string {
  const lines = req.observations
    .slice(0, LIMITS.mergeObservations)
    .map((o) => `${o.id} | ${o.date} | ${o.conversation} | ${o.statement.replace(/\s+/g, ' ')} | ${o.topic}`);
  return `Kind: ${req.kind}\n\n${lines.join('\n')}`;
}

export function normalizeMerge(raw: unknown, validIds: Set<string>): MergeResponse['items'] {
  const used = new Set<string>();
  const items = arr((raw as Record<string, unknown>)?.items)
    .map((x, i) => {
      const ids = (Array.isArray(x.observation_ids) ? x.observation_ids : [])
        .map((id) => String(id))
        .filter((id) => validIds.has(id) && !used.has(id));
      ids.forEach((id) => used.add(id));
      return {
        key: str(x.key, 20) || `i${i + 1}`,
        title: str(x.title, 120),
        statement: str(x.statement, 1200),
        observationIds: ids,
        supersededBy: typeof x.superseded_by === 'string' && x.superseded_by ? x.superseded_by : null,
      };
    })
    .filter((x) => x.title && x.statement && x.observationIds.length);
  const keys = new Set(items.map((i) => i.key));
  for (const it of items) if (it.supersededBy && (!keys.has(it.supersededBy) || it.supersededBy === it.key)) it.supersededBy = null;
  return items;
}

// ---------------------------------------------------------------- skill

export const SKILL_SYSTEM = `You write one Agent Skill (SKILL.md) from a procedure a user follows, using only the evidence quotes given.

Return a json object:
{
  "name": "kebab-case-name, max 40 chars",
  "description": "One sentence starting with 'Use when' that says when an agent should load this skill (max 200 chars).",
  "body": "markdown"
}

The body must contain:
## When to use
(one or two lines)
## Steps
(numbered steps in the user's order)
## Notes
(optional: constraints or pitfalls the user mentioned)

Rules:
- Every step must be supported by at least one quote. Do not invent tools, commands, names or numbers.
- Write instructions to an agent, in the imperative.
- Keep it short: under 300 words.`;

export function buildSkillInput(req: SkillRequest): string {
  const ev = req.evidence
    .slice(0, LIMITS.skillEvidence)
    .map((e, i) => `${i + 1}. "${e.quote.replace(/\s+/g, ' ')}" — ${e.conversation}, ${e.date}`);
  return `Procedure: ${req.title}\nSummary: ${req.statement}\n\nEvidence quotes:\n${ev.join('\n')}`;
}

export function slugify(s: string) {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/g, '') || 'skill'
  );
}

export function normalizeSkill(raw: unknown, fallbackTitle: string): SkillDoc {
  const o = (raw ?? {}) as Record<string, unknown>;
  const body = str(o.body, 6000);
  if (!/##\s*Steps/i.test(body)) throw new Error('Skill body is missing a Steps section');
  return {
    name: slugify(str(o.name, 80) || fallbackTitle),
    description: str(o.description, 240) || `Use when: ${fallbackTitle}`,
    body,
  };
}
