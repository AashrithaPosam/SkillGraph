/** Runs the pipeline stages. Model stages call /api/llm; everything else runs in the browser. */
import { api, ApiError, pool } from './api';
import { filterObservations } from './filter';
import { buildGraph } from './graph';
import { buildItems } from './items';
import { charCount, MAX_CONVERSATIONS, mergeConversations, parseFile } from './parse';
import { scrubConversations } from './scrub';
import { splitForModel } from './split';
import { idleStage, persistNow, saveNow, STAGES, store } from './store';
import { type Conversation, type Extraction, type Item, type Kind, type Observation, type StageId, type Usage } from './types';
import { addUsage } from './usage';

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Observations per merge call: small enough for a fast, complete JSON answer. */
const MERGE_BATCH = 40;
/** SKILL.md files written per run: the best-supported procedures first (items are sorted by support). */
const MAX_SKILLS = 12;

let controller: AbortController | null = null;

// ---------------------------------------------------------------- stage 1: parse (on import)

export async function importFiles(files: File[]) {
  const s = store.get();
  const errors: string[] = [];
  const lists: Conversation[][] = [s.parsed];
  const sources = [...s.sources];
  store.setStage('parse', { status: 'running', startedAt: Date.now(), activity: `Reading ${files.length} file(s)…` });
  for (const f of files) {
    try {
      const convs = await parseFile(f);
      lists.push(convs);
      sources.push({ name: f.name, size: f.size, conversations: convs.length });
    } catch (e) {
      errors.push(`${f.name}: ${e instanceof Error ? e.message : 'could not be read'}`);
    }
  }
  const parsed = mergeConversations(lists);
  const selected = parsed.slice(0, MAX_CONVERSATIONS).map((c) => c.id);
  store.set(() => ({ parsed, sources, selected }));
  finishParse();
  return errors;
}

function finishParse() {
  const { parsed, selected, sources } = store.get();
  const chosen = parsed.filter((c) => selected.includes(c.id));
  store.setStage('parse', {
    status: parsed.length ? 'done' : 'idle',
    endedAt: Date.now(),
    activity: undefined,
    done: chosen.length,
    total: parsed.length,
    summary: {
      files: sources.length,
      found: parsed.length,
      selected: chosen.length,
      messages: chosen.reduce((n, c) => n + c.messages.length, 0),
      characters: chosen.reduce((n, c) => n + charCount(c), 0),
    },
  });
}

export function setSelected(ids: string[]) {
  store.set(() => ({ selected: ids.slice(0, MAX_CONVERSATIONS) }));
  finishParse();
}

export function clearImport() {
  store.set(() => ({ parsed: [], sources: [], selected: [] }));
  store.setStage('parse', idleStage());
}

// ---------------------------------------------------------------- runner

const ORDER: StageId[] = STAGES.map((s) => s.id);

function resetFrom(stage: StageId) {
  const from = ORDER.indexOf(stage);
  const clear: Partial<Record<string, unknown>> = {};
  if (from <= ORDER.indexOf('scrub')) Object.assign(clear, { conversations: [], redactions: [] });
  if (from <= ORDER.indexOf('extract')) Object.assign(clear, { extractions: [] });
  if (from <= ORDER.indexOf('filter')) Object.assign(clear, { kept: [], dropped: [] });
  if (from <= ORDER.indexOf('merge')) Object.assign(clear, { items: [] });
  if (from <= ORDER.indexOf('graph')) Object.assign(clear, { graph: null });
  store.set((s) => ({
    ...clear,
    stages: { ...s.stages, ...Object.fromEntries(ORDER.slice(Math.max(from, 1)).map((id) => [id, idleStage()])) },
  }));
}

/** Start (or restart) from a stage. `resume` keeps finished work of the stage it resumes, e.g. completed extractions. */
export async function runPipeline(opts: { from?: StageId; resume?: boolean } = {}) {
  const s = store.get();
  if (s.running) return;
  const from = opts.from ?? (s.conversations.length ? 'extract' : 'scrub');
  if (!opts.resume) resetFrom(from);
  controller = new AbortController();
  const signal = controller.signal;
  skillWriter = new SkillWriter();
  store.set(() => ({ running: true, restored: false }));
  try {
    for (const id of ORDER.slice(ORDER.indexOf(from))) {
      if (id === 'parse') continue;
      if (signal.aborted) break;
      const rec = store.get().stages[id];
      if (opts.resume && rec.status === 'done') continue;
      // Write skills may already be running (it starts during Merge): keep its start time.
      if (rec.status !== 'running') store.setStage(id, { status: 'running', startedAt: Date.now(), endedAt: undefined, error: undefined });
      await RUNNERS[id](signal);
      if (signal.aborted) {
        store.setStage(id, { status: 'error', error: 'Stopped. Press Resume to continue.', activity: undefined });
        break;
      }
      store.setStage(id, { status: 'done', endedAt: Date.now(), activity: undefined });
    }
  } catch (e) {
    const current = ORDER.find((id) => store.get().stages[id].status === 'running');
    if (current) store.setStage(current, { status: 'error', error: e instanceof Error ? e.message : 'Failed', activity: undefined, endedAt: Date.now() });
  } finally {
    // A stage started early (Write skills) can be left running when an earlier stage stops or fails.
    for (const id of ORDER) {
      if (store.get().stages[id].status === 'running') store.setStage(id, { status: 'error', error: 'Stopped. Press Resume to continue.', activity: undefined });
    }
    store.set(() => ({ running: false }));
    controller = null;
  }
  await persistNow();
  if (store.get().stages.graph.status === 'done') void saveNow();
}

export function stopPipeline() {
  controller?.abort();
}

const fatal = (e: unknown) => e instanceof ApiError && [0, 403, 413, 503].includes(e.status);

const RUNNERS: Record<Exclude<StageId, 'parse'>, (signal: AbortSignal) => Promise<void>> = {
  async scrub() {
    const { parsed, selected } = store.get();
    const chosen = parsed.filter((c) => selected.includes(c.id));
    if (!chosen.length) throw new Error('Import your conversations first.');
    const { conversations, redactions } = scrubConversations(chosen);
    const byType: Record<string, number> = {};
    for (const r of redactions) byType[r.type] = (byType[r.type] ?? 0) + 1;
    store.set(() => ({ conversations, redactions }));
    store.setStage('scrub', {
      done: conversations.length,
      total: conversations.length,
      summary: { conversations: conversations.length, redactions: redactions.length, 'conversations affected': new Set(redactions.map((r) => r.conversationId)).size, ...byType },
    });
  },

  async extract(signal) {
    const { conversations, extractions } = store.get();
    const done = new Set(extractions.filter((x) => !x.error).map((x) => x.conversationId));
    const todo = conversations.filter((c) => !done.has(c.id));
    store.set((s) => ({ extractions: s.extractions.filter((x) => !x.error) }));
    let usage: Usage | undefined = store.get().stages.extract.usage;
    let fatalError: unknown = null;

    // Long conversations are read in parts; each part is one model call, results join per conversation.
    const tasks = todo.flatMap((c) => {
      const parts = splitForModel(c);
      return parts.map((part, i) => ({ c, part, label: parts.length > 1 ? `${c.title} (part ${i + 1}/${parts.length})` : c.title, count: parts.length }));
    });
    const partial = new Map<string, { results: Omit<Extraction, 'conversationId'>[]; left: number; error?: string; t0: number }>();
    for (const t of tasks) if (!partial.has(t.c.id)) partial.set(t.c.id, { results: [], left: t.count, t0: performance.now() });
    let partsDone = 0;
    const splitCount = todo.filter((c) => (partial.get(c.id)?.left ?? 1) > 1).length;

    const update = () => {
      const xs = store.get().extractions;
      store.setStage('extract', {
        done: partsDone,
        total: tasks.length,
        usage,
        summary: {
          conversations: xs.length,
          'model calls (parts)': partsDone,
          'long conversations split': splitCount,
          observations: xs.reduce((n, x) => n + x.observations.length, 0),
          entities: xs.reduce((n, x) => n + x.entities.length, 0),
          relations: xs.reduce((n, x) => n + x.relations.length, 0),
          failed: xs.filter((x) => x.error).length,
        },
      });
    };
    update();

    await pool(
      tasks,
      16,
      async ({ c, part, label }) => {
        if (fatalError) return;
        store.setStage('extract', { activity: label });
        const acc = partial.get(c.id)!;
        try {
          const res = await api.extract({ conversation: { title: label, provider: c.provider, date: day(c.createdAt), messages: part.messages } }, signal);
          usage = addUsage(usage, res.usage);
          acc.results.push({
            // The model numbers turns within the part; shift back to the conversation's numbering.
            observations: res.observations.map((o) => ({ ...o, turn: o.turn + part.offset, id: '', conversationId: c.id })),
            entities: res.entities,
            relations: res.relations.map((r) => ({ ...r, turn: r.turn ? r.turn + part.offset : 0 })),
            usage: res.usage,
            ms: 0,
          });
        } catch (e) {
          if (signal.aborted) return;
          if (fatal(e)) fatalError = e;
          acc.error = e instanceof Error ? e.message : 'Failed';
        }
        partsDone++;
        if (--acc.left === 0) {
          const observations = acc.results.flatMap((r) => r.observations).map((o, i) => ({ ...o, id: `${c.id}#${i + 1}` }));
          const x: Extraction = {
            conversationId: c.id,
            observations: acc.error ? [] : observations,
            entities: acc.error ? [] : acc.results.flatMap((r) => r.entities),
            relations: acc.error ? [] : acc.results.flatMap((r) => r.relations),
            usage: acc.results.reduce<Usage>((u, r) => addUsage(u, r.usage), addUsage(undefined, undefined)),
            ms: performance.now() - acc.t0,
            error: acc.error,
          };
          store.set((s) => ({ extractions: [...s.extractions, x] }));
        }
        update();
      },
      signal,
    );
    if (fatalError) throw fatalError;
    const xs = store.get().extractions;
    if (!signal.aborted && xs.length && xs.every((x) => x.error)) throw new Error(`Every extraction failed: ${xs[0].error}`);
  },

  async filter() {
    const { extractions, conversations } = store.get();
    const all = extractions.flatMap((x) => x.observations);
    const { kept, dropped } = filterObservations(all, conversations);
    const reasons: Record<string, number> = {};
    for (const d of dropped) reasons[d.reason] = (reasons[d.reason] ?? 0) + 1;
    store.set(() => ({ kept, dropped }));
    store.setStage('filter', { done: all.length, total: all.length, summary: { in: all.length, kept: kept.length, dropped: dropped.length, ...reasons } });
  },

  async merge(signal) {
    const { kept, conversations } = store.get();
    if (!kept.length) throw new Error('No observations survived the filter, so there is nothing to merge.');
    const convById = new Map(conversations.map((c) => [c.id, c]));
    // Small batches of the same kind, sorted by topic so related observations land together; run in parallel.
    // Procedure batches go first so skill writing can start while preferences and knowledge are still merging.
    const batches = (['procedure', 'preference', 'knowledge'] as Kind[]).flatMap((kind) => {
      const obs = kept.filter((o) => o.kind === kind).sort((a, b) => a.topic.localeCompare(b.topic));
      return Array.from({ length: Math.ceil(obs.length / MERGE_BATCH) }, (_, i) => ({ kind, obs: obs.slice(i * MERGE_BATCH, (i + 1) * MERGE_BATCH) }));
    });
    let usage: Usage | undefined;
    let done = 0;
    let failed = 0;
    let lastError: unknown = null;
    store.set(() => ({ items: [] }));
    store.setStage('merge', { done: 0, total: batches.length, activity: `Merging ${kept.length} observations in ${batches.length} batches…` });
    await pool(
      batches,
      8,
      async ({ kind, obs }, b) => {
        const req = {
          kind,
          observations: obs.map((o: Observation) => {
            const c = convById.get(o.conversationId)!;
            return { id: o.id, date: day(c.createdAt), conversation: c.title.slice(0, 80), statement: o.statement, topic: o.topic };
          }),
        };
        try {
          // One retry: a slow or broken answer on a batch is usually fine the second time.
          const res = await api.merge(req, signal).catch((e) => {
            if (signal.aborted || fatal(e)) throw e;
            return api.merge(req, signal);
          });
          usage = addUsage(usage, res.usage);
          // Item keys are only unique within a batch.
          const keyed = res.items.map((m) => ({ ...m, key: `b${b}-${m.key}`, supersededBy: m.supersededBy && `b${b}-${m.supersededBy}` }));
          const batchItems = buildItems(kind, keyed, obs, conversations);
          store.set((s) => ({ items: [...s.items, ...batchItems] }));
          if (kind === 'procedure') skillWriter?.queue(batchItems, signal);
        } catch (e) {
          if (signal.aborted) return;
          if (fatal(e)) throw e;
          failed++;
          lastError = e;
        }
        done++;
        store.setStage('merge', { done, usage, summary: { batches: batches.length, failed } });
      },
      signal,
    );
    if (!signal.aborted && failed === batches.length) throw lastError ?? new Error('Every merge batch failed');
    store.set((s) => ({
      items: [...s.items].sort((a, b) => Number(a.status === 'superseded') - Number(b.status === 'superseded') || b.support - a.support || b.lastSeen - a.lastSeen),
    }));
    const items = store.get().items;
    store.setStage('merge', {
      usage,
      summary: {
        observations: kept.length,
        batches: batches.length,
        'failed batches': failed,
        items: items.length,
        procedures: items.filter((i) => i.kind === 'procedure').length,
        preferences: items.filter((i) => i.kind === 'preference').length,
        knowledge: items.filter((i) => i.kind === 'knowledge').length,
        superseded: items.filter((i) => i.status === 'superseded').length,
      },
    });
  },

  async skills(signal) {
    const writer = skillWriter ?? new SkillWriter();
    // Most skills were started during Merge; queue any left (e.g. on Resume) and wait for all of them.
    writer.queue(store.get().items, signal);
    await writer.wait();
    if (writer.fatalError) throw writer.fatalError;
  },

  async graph() {
    const { extractions, conversations } = store.get();
    const kg = buildGraph(extractions, conversations);
    const st = kg.stats();
    store.set(() => ({ graph: kg.toJSON() }));
    store.setStage('graph', { done: st.episodes, total: st.episodes, summary: { episodes: st.episodes, entities: st.entities, facts: st.facts, current: st.valid, expired: st.expired } });
  },
};

// ---------------------------------------------------------------- skill writing (overlaps with Merge)

/** Writes SKILL.md files as soon as procedures are merged, at most 8 at a time and MAX_SKILLS per run. */
class SkillWriter {
  private queued = new Set<string>();
  private jobs: Promise<void>[] = [];
  private active = 0;
  private waiting: (() => void)[] = [];
  private usage: Usage | undefined;
  private written = 0;
  private failed = 0;
  fatalError: unknown = null;

  queue(items: Item[], signal: AbortSignal) {
    for (const p of items) {
      if (p.kind !== 'procedure' || p.status !== 'current' || p.skill || this.queued.has(p.id) || this.queued.size >= MAX_SKILLS) continue;
      this.queued.add(p.id);
      const st = store.get().stages.skills;
      if (st.status !== 'running') store.setStage('skills', { status: 'running', startedAt: Date.now(), endedAt: undefined, error: undefined });
      this.jobs.push(this.write(p, signal));
    }
    this.report();
  }

  wait() {
    return Promise.all(this.jobs).then(() => undefined);
  }

  private report() {
    store.setStage('skills', { done: this.written + this.failed, total: this.queued.size, usage: this.usage, summary: { procedures: this.queued.size, written: this.written, failed: this.failed } });
  }

  private async write(p: Item, signal: AbortSignal) {
    if (this.active >= 8) await new Promise<void>((r) => this.waiting.push(r));
    this.active++;
    try {
      if (signal.aborted || this.fatalError) return;
      store.setStage('skills', { activity: p.title });
      const res = await api.skill(
        { title: p.title, statement: p.statement, evidence: p.evidence.map((e) => ({ quote: e.quote, conversation: e.conversationTitle.slice(0, 80), date: day(e.at) })) },
        signal,
      );
      this.usage = addUsage(this.usage, res.usage);
      store.set((s) => {
        // Two procedures can get the same name from the model; keep skill folders unique.
        const taken = new Set(s.items.filter((i) => i.id !== p.id && i.skill).map((i) => i.skill!.name));
        let name = res.skill.name;
        for (let n = 2; taken.has(name); n++) name = `${res.skill.name.slice(0, 36)}-${n}`;
        return { items: s.items.map((i) => (i.id === p.id ? { ...i, skill: { ...res.skill, name } } : i)) };
      });
      this.written++;
    } catch (e) {
      if (signal.aborted) return;
      if (fatal(e)) this.fatalError = e;
      else this.failed++;
    } finally {
      this.active--;
      this.waiting.shift()?.();
      this.report();
    }
  }
}

let skillWriter: SkillWriter | null = null;
