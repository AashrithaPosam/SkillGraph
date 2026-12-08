/** Parses ChatGPT / Claude exports, Claude Code transcripts and PDF / text chats into conversations — entirely in the browser. */
import { strFromU8, unzipSync } from 'fflate';
import type { Conversation, Message, Provider } from './types';

export const MAX_CONVERSATIONS = 100;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

function hashId(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

function toMs(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isNaN(t) ? undefined : t;
  }
  return undefined;
}

/** Join consecutive same-role messages and drop empty ones. */
export function compact(messages: Message[]): Message[] {
  const out: Message[] = [];
  for (const m of messages) {
    const text = m.text.trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.text += `\n\n${text}`;
    else out.push({ ...m, text });
  }
  return out;
}

function finish(provider: Provider, rawId: string, title: string, messages: Message[], created?: number, updated?: number): Conversation | null {
  const msgs = compact(messages);
  if (!msgs.some((m) => m.role === 'user')) return null;
  const times = msgs.map((m) => m.at).filter((t): t is number => !!t);
  const createdAt = created ?? (times.length ? Math.min(...times) : Date.now());
  const updatedAt = updated ?? (times.length ? Math.max(...times) : createdAt);
  const fallbackTitle = msgs.find((m) => m.role === 'user')!.text.replace(/\s+/g, ' ').slice(0, 70);
  return { id: `${provider}-${hashId(rawId)}`, provider, title: title.trim() || fallbackTitle, createdAt, updatedAt, messages: msgs };
}

// ---------------------------------------------------------------- ChatGPT

function chatgptConversation(c: Obj): Conversation | null {
  const mapping = isObj(c.mapping) ? c.mapping : {};
  const path: Obj[] = [];
  let cur = typeof c.current_node === 'string' ? c.current_node : undefined;
  const seen = new Set<string>();
  while (cur && isObj(mapping[cur]) && !seen.has(cur)) {
    seen.add(cur);
    const node = mapping[cur] as Obj;
    if (isObj(node.message)) path.unshift(node.message);
    cur = typeof node.parent === 'string' ? node.parent : undefined;
  }
  const messages: Message[] = [];
  for (const m of path) {
    const role = isObj(m.author) ? m.author.role : undefined;
    if (role !== 'user' && role !== 'assistant') continue;
    const meta = isObj(m.metadata) ? m.metadata : {};
    if (meta.is_visually_hidden_from_conversation) continue;
    if (role === 'assistant' && m.recipient && m.recipient !== 'all') continue;
    const content = isObj(m.content) ? m.content : {};
    if (!['text', 'multimodal_text'].includes(String(content.content_type))) continue;
    const parts = Array.isArray(content.parts) ? content.parts.filter((p): p is string => typeof p === 'string') : [];
    messages.push({ role, text: parts.join('\n'), at: toMs(m.create_time) });
  }
  return finish('chatgpt', String(c.conversation_id ?? c.id ?? c.title ?? Math.random()), String(c.title ?? ''), messages, toMs(c.create_time), toMs(c.update_time));
}

// ---------------------------------------------------------------- Claude.ai

function claudeConversation(c: Obj): Conversation | null {
  const msgs = Array.isArray(c.chat_messages) ? c.chat_messages.filter(isObj) : [];
  const messages: Message[] = msgs.map((m) => {
    const blocks = Array.isArray(m.content) ? m.content.filter(isObj) : [];
    const fromBlocks = blocks.filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text as string);
    return {
      role: m.sender === 'human' ? 'user' : 'assistant',
      text: fromBlocks.length ? fromBlocks.join('\n') : typeof m.text === 'string' ? m.text : '',
      at: toMs(m.created_at),
    };
  });
  return finish('claude', String(c.uuid ?? c.name ?? Math.random()), String(c.name ?? ''), messages, toMs(c.created_at), toMs(c.updated_at));
}

// ---------------------------------------------------------------- Claude Code

const CC_NOISE = /^\s*<(command-|local-command|system-reminder|user-prompt-submit-hook|bash-)/;

export function parseClaudeCode(jsonl: string, fileName: string): Conversation[] {
  const sessions = new Map<string, { messages: Message[]; summary?: string }>();
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue;
    let o: Obj;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const sid = typeof o.sessionId === 'string' ? o.sessionId : fileName;
    const s = sessions.get(sid) ?? { messages: [] };
    sessions.set(sid, s);
    if (o.type === 'summary' && typeof o.summary === 'string') {
      s.summary = o.summary;
      continue;
    }
    if ((o.type !== 'user' && o.type !== 'assistant') || o.isMeta || o.isSidechain || !isObj(o.message)) continue;
    const content = o.message.content;
    const texts =
      typeof content === 'string'
        ? [content]
        : Array.isArray(content)
          ? content.filter((b): b is Obj => isObj(b) && b.type === 'text' && typeof b.text === 'string').map((b) => b.text as string)
          : [];
    const text = texts.filter((t) => !CC_NOISE.test(t)).join('\n');
    if (text) s.messages.push({ role: o.type, text, at: toMs(o.timestamp) });
  }
  return [...sessions.entries()]
    .map(([sid, s]) => finish('claude-code', sid, s.summary ?? '', s.messages))
    .filter((c): c is Conversation => !!c);
}

// ---------------------------------------------------------------- Perplexity

function perplexityConversation(c: Obj): Conversation | null {
  const entries = Array.isArray(c.entries) ? c.entries.filter(isObj) : [];
  const messages: Message[] = entries.flatMap((e) => {
    const at = toMs(e.created_at);
    return [
      { role: 'user' as const, text: typeof e.query === 'string' ? e.query : '', at },
      { role: 'assistant' as const, text: typeof e.answer === 'string' ? e.answer : '', at },
    ];
  });
  return finish('perplexity', String(c.context_uuid ?? c.context_title ?? Math.random()), String(c.context_title ?? ''), messages, toMs(c.created_at), toMs(c.updated_at));
}

// ---------------------------------------------------------------- JSON exports (ChatGPT, Claude, Perplexity)

export function parseJsonExport(text: string): Conversation[] {
  const data: unknown = JSON.parse(text);
  const list = Array.isArray(data) ? data : isObj(data) && Array.isArray(data.conversations) ? data.conversations : [];
  const out: Conversation[] = [];
  for (const c of list) {
    if (!isObj(c)) continue;
    const conv = isObj(c.mapping)
      ? chatgptConversation(c)
      : Array.isArray(c.chat_messages)
        ? claudeConversation(c)
        : Array.isArray(c.entries)
          ? perplexityConversation(c)
          : null;
    if (conv) out.push(conv);
  }
  if (!out.length && list.length) throw new Error('No ChatGPT, Claude or Perplexity conversations found in this JSON file');
  return out;
}

// ---------------------------------------------------------------- PDF / text transcripts

const USER_LABELS = 'you said|you|user|me|human|prompt|question';
const AI_LABELS = 'chatgpt said|chatgpt|claude said|claude|assistant|ai|gemini|copilot|deepseek|answer|response';
const SPEAKER = new RegExp(`^\\s*(?:#{1,4}\\s*)?(?:\\*\\*)?(${USER_LABELS}|${AI_LABELS})(?:\\*\\*)?\\s*:\\s*(?:\\*\\*)?`, 'i');
const USER_RE = new RegExp(`^(${USER_LABELS})$`, 'i');

/** Splits a plain-text chat (from a PDF, .txt or .md) on speaker labels like "You:" / "ChatGPT said:". */
export function parseTranscript(text: string, fileName: string, at: number): Conversation | null {
  const title = fileName.replace(/^.*[\\/]/, '').replace(/\.(pdf|txt|md|markdown)$/i, '');
  const messages: Message[] = [];
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const m = line.match(SPEAKER);
    if (m) messages.push({ role: USER_RE.test(m[1].trim()) ? 'user' : 'assistant', text: line.slice(m[0].length), at });
    else if (messages.length) messages[messages.length - 1].text += `\n${line}`;
  }
  const rawId = `${fileName}:${text.length}`;
  if (messages.some((m) => m.role === 'user') && messages.some((m) => m.role === 'assistant')) {
    return finish('document', rawId, title, messages, at, at);
  }
  // No speaker labels: keep the text, but say so — the model cannot tell your words from the assistant's.
  const conv = finish('document', rawId, title, [{ role: 'user', text, at }], at, at);
  return conv && { ...conv, warning: 'No speaker labels (like "You:" / "ChatGPT:") found, so all text is treated as yours.' };
}

async function pdfText(data: ArrayBuffer): Promise<string> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(content.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join(''));
  }
  return pages.join('\n');
}

// ---------------------------------------------------------------- dispatch

// conversations.json, conversations-000.json, conversations-20261008_222519-eddcc120.json (Perplexity), …
const EXPORT_JSON = /(^|\/)conversations[^/]*\.json$/i;
const TEXT_FILE = /\.(txt|md|markdown)$/i;

async function parseEntry(name: string, data: Uint8Array, at: number): Promise<Conversation[]> {
  const lower = name.toLowerCase();
  if (lower.endsWith('.jsonl')) return parseClaudeCode(strFromU8(data), name);
  if (EXPORT_JSON.test(lower) || lower.endsWith('.json')) return parseJsonExport(strFromU8(data));
  if (lower.endsWith('.pdf')) {
    const conv = parseTranscript(await pdfText(data.slice().buffer as ArrayBuffer), name, at);
    if (!conv) throw new Error('No text found in this PDF (scanned PDFs are not supported)');
    return [conv];
  }
  if (TEXT_FILE.test(lower)) {
    const conv = parseTranscript(strFromU8(data), name, at);
    return conv ? [conv] : [];
  }
  throw new Error('Unsupported file. Upload a .zip export, .json, .jsonl, .pdf, .txt or .md');
}

export async function parseFile(file: File): Promise<Conversation[]> {
  const data = new Uint8Array(await file.arrayBuffer());
  if (!file.name.toLowerCase().endsWith('.zip')) return parseEntry(file.name, data, file.lastModified || Date.now());
  const entries = unzipSync(data, { filter: (f) => !f.name.startsWith('__MACOSX') && /\.(json|jsonl|pdf|txt|md|markdown)$/i.test(f.name) });
  // An official export carries conversations.json; only fall back to loose chat files when it does not.
  const names = Object.keys(entries);
  const official = names.filter((n) => EXPORT_JSON.test(n) || n.toLowerCase().endsWith('.jsonl'));
  const chosen = official.length ? official : names.filter((n) => /\.(pdf|txt|md|markdown)$/i.test(n));
  const out: Conversation[] = [];
  for (const n of chosen) out.push(...(await parseEntry(n, entries[n], file.lastModified || Date.now())));
  if (!out.length) throw new Error('No conversations found in this zip');
  return out;
}

/** Merge, dedupe and sort newest first. */
export function mergeConversations(lists: Conversation[][]): Conversation[] {
  const byId = new Map<string, Conversation>();
  for (const c of lists.flat()) byId.set(c.id, c);
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function charCount(c: Conversation) {
  return c.messages.reduce((n, m) => n + m.text.length, 0);
}
