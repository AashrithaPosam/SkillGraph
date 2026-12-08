/** Workspace state: an external store shared by all pages, persisted to IndexedDB and synced (results only) to the server. */
import { useSyncExternalStore } from 'react';
import type { GraphJSON } from '../kg/types';
import { api, ApiError } from './api';
import { buildFiles } from './files';
import { idb } from './idb';
import type { Conversation, Dropped, Extraction, Item, Observation, Redaction, StageId, StageRecord } from './types';

export interface StageDef {
  id: StageId;
  name: string;
  engine: 'local' | 'fast' | 'thinking';
  what: string;
}

export const STAGES: StageDef[] = [
  { id: 'parse', name: 'Parse', engine: 'local', what: 'Reads your export files in the browser and turns them into conversations.' },
  { id: 'scrub', name: 'Scrub', engine: 'local', what: 'Removes secrets and personal data on your device, before anything is sent to a model.' },
  { id: 'extract', name: 'Extract', engine: 'fast', what: 'Reads each conversation and pulls out habits with exact quotes, plus entities and relations.' },
  { id: 'filter', name: 'Filter', engine: 'local', what: 'Drops quotes that are not in your chats, ideas that came from the assistant, temporary details and generic advice.' },
  { id: 'merge', name: 'Merge', engine: 'fast', what: 'Merges repeats into single items and marks older preferences that you later changed.' },
  { id: 'skills', name: 'Write skills', engine: 'thinking', what: 'Writes a SKILL.md for each procedure, using only your quotes as evidence.' },
  { id: 'graph', name: 'Knowledge graph', engine: 'local', what: 'Builds a temporal graph of entities and facts; newer facts expire the ones they replace.' },
];

export const ENGINE_LABEL = { local: 'On your device', fast: 'deepseek-flash · fast', thinking: 'deepseek-flash · thinking' };

export interface Source {
  name: string;
  size: number;
  conversations: number;
}

export type SaveState = 'idle' | 'saving' | 'saved' | 'error' | 'unavailable';

export interface Workspace {
  id: string;
  createdAt: number;
  sources: Source[];
  /** Parsed, unscrubbed conversations: kept in memory only, never persisted. */
  parsed: Conversation[];
  selected: string[];
  conversations: Conversation[];
  redactions: Redaction[];
  extractions: Extraction[];
  kept: Observation[];
  dropped: Dropped[];
  items: Item[];
  graph: GraphJSON | null;
  stages: Record<StageId, StageRecord>;
  running: boolean;
  saveState: SaveState;
  savedAt?: number;
  saveError?: string;
  /** Set when this workspace was opened from a link and only saved results exist. */
  restored?: boolean;
  loaded: boolean;
}

export const idleStage = (): StageRecord => ({ status: 'idle', done: 0, total: 0, summary: {} });
const idleStages = () => Object.fromEntries(STAGES.map((s) => [s.id, idleStage()])) as Record<StageId, StageRecord>;

export function emptyWorkspace(id: string = crypto.randomUUID()): Workspace {
  return {
    id,
    createdAt: Date.now(),
    sources: [],
    parsed: [],
    selected: [],
    conversations: [],
    redactions: [],
    extractions: [],
    kept: [],
    dropped: [],
    items: [],
    graph: null,
    stages: idleStages(),
    running: false,
    saveState: 'idle',
    loaded: true,
  };
}

// ---------------------------------------------------------------- store

const LS_KEY = 'skillgraph.workspace';
let state: Workspace = { ...emptyWorkspace('00000000-0000-4000-8000-000000000000'), loaded: false };
const listeners = new Set<() => void>();
let persistTimer: number | undefined;
let syncTimer: number | undefined;

export const store = {
  get: () => state,
  set(fn: (s: Workspace) => Partial<Workspace>) {
    state = { ...state, ...fn(state) };
    listeners.forEach((l) => l());
    schedulePersist();
  },
  setStage(id: StageId, patch: Partial<StageRecord>) {
    store.set((s) => ({ stages: { ...s.stages, [id]: { ...s.stages[id], ...patch } } }));
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useWorkspace(): Workspace {
  return useSyncExternalStore(store.subscribe, store.get);
}

function schedulePersist() {
  if (!state.loaded) return;
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => void persistNow(), 600);
}

/** Writes the workspace to IndexedDB immediately (e.g. when a run ends, so a reload right after keeps every result). */
export function persistNow() {
  window.clearTimeout(persistTimer);
  if (!state.loaded) return Promise.resolve();
  const { parsed: _parsed, running: _running, loaded: _loaded, ...rest } = state;
  return idb.set(`ws:${state.id}`, rest);
}

// ---------------------------------------------------------------- lifecycle

let initPromise: Promise<void> | null = null;

export function initWorkspace() {
  initPromise ??= loadInitial();
  return initPromise;
}

async function loadInitial() {
  const fromUrl = new URLSearchParams(window.location.search).get('w');
  let id = fromUrl ?? localStorage.getItem(LS_KEY) ?? '';
  let ws: Workspace | null = null;

  if (id) {
    const local = await idb.get<Omit<Workspace, 'parsed' | 'running' | 'loaded'>>(`ws:${id}`);
    if (local) {
      // A reload interrupts any running stage.
      const stages = Object.fromEntries(
        Object.entries(local.stages).map(([k, v]) => [k, v.status === 'running' ? { ...v, status: 'error', error: 'Interrupted. Press Resume to continue.' } : v]),
      ) as Record<StageId, StageRecord>;
      ws = { ...emptyWorkspace(id), ...local, stages, parsed: [], running: false, loaded: true, saveState: local.savedAt ? 'saved' : 'idle' };
    } else if (fromUrl) {
      try {
        const saved = await api.load(id);
        ws = { ...emptyWorkspace(id), items: saved.items, graph: saved.graph as GraphJSON | null, restored: true, saveState: 'saved', savedAt: saved.savedAt };
      } catch {
        ws = null;
      }
    }
  }
  if (!ws) {
    ws = emptyWorkspace();
    id = ws.id;
  }
  localStorage.setItem(LS_KEY, ws.id);
  state = ws;
  listeners.forEach((l) => l());
}

export function newWorkspace() {
  const ws = emptyWorkspace();
  localStorage.setItem(LS_KEY, ws.id);
  const url = new URL(window.location.href);
  url.searchParams.delete('w');
  window.history.replaceState(null, '', url);
  state = ws;
  listeners.forEach((l) => l());
}

export function workspaceLink(id: string) {
  return `${window.location.origin}/app/export?w=${id}`;
}

// ---------------------------------------------------------------- server sync (results only)

export async function saveNow() {
  const s = store.get();
  if (!s.items.length) return;
  store.set(() => ({ saveState: 'saving', saveError: undefined }));
  try {
    const res = await api.save({ version: 1, id: s.id, savedAt: Date.now(), items: s.items, graph: s.graph, files: buildFiles(s.items, s.graph) });
    store.set(() => ({ saveState: 'saved', savedAt: res.savedAt }));
  } catch (e) {
    const unavailable = e instanceof ApiError && e.status === 503;
    store.set(() => ({ saveState: unavailable ? 'unavailable' : 'error', saveError: e instanceof Error ? e.message : 'Save failed' }));
  }
}

export function scheduleSave() {
  window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => void saveNow(), 1200);
}

export function updateItem(id: string, patch: Partial<Item>) {
  store.set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
  scheduleSave();
}
