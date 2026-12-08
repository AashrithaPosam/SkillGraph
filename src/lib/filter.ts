/** Local filter: keeps only grounded, user-originated, durable, non-generic observations. */
import type { Conversation, Dropped, Observation } from './types';

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/['"`‘’“”]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const tokens = (s: string) => norm(s).split(' ').filter((t) => t.length > 2);

/** True if the quote appears in the text, verbatim or with ≥ 80% of its words. */
export function quoteMatches(quote: string, text: string): boolean {
  const q = norm(quote);
  if (!q) return false;
  const t = norm(text);
  if (t.includes(q)) return true;
  const qt = tokens(quote);
  if (qt.length < 4) return false;
  const set = new Set(tokens(text));
  return qt.filter((w) => set.has(w)).length / qt.length >= 0.8;
}

/** Finds the turn that contains the quote: the cited one first, then any other. Returns 0 if none. */
export function locateQuote(conv: Conversation, quote: string, cited: number): number {
  if (conv.messages[cited - 1] && quoteMatches(quote, conv.messages[cited - 1].text)) return cited;
  const i = conv.messages.findIndex((m) => quoteMatches(quote, m.text));
  return i + 1;
}

export function filterObservations(observations: Observation[], conversations: Conversation[]) {
  const byId = new Map(conversations.map((c) => [c.id, c]));
  const kept: Observation[] = [];
  const dropped: Dropped[] = [];
  const seen = new Set<string>();
  for (const o of observations) {
    const conv = byId.get(o.conversationId);
    const turn = conv ? locateQuote(conv, o.quote, o.turn) : 0;
    const dupKey = `${o.conversationId}|${o.kind}|${norm(o.statement)}`;
    let reason = '';
    if (!turn) reason = 'Quote not found in the conversation (ungrounded)';
    else if (o.origin === 'assistant') reason = 'Came from the assistant, not from you';
    else if (!o.durable) reason = 'Temporary detail, not a lasting habit';
    else if (o.generic) reason = 'Generic: any assistant already does this';
    else if (seen.has(dupKey)) reason = 'Duplicate within the same conversation';
    if (reason) {
      dropped.push({ observation: o, reason });
      continue;
    }
    seen.add(dupKey);
    kept.push(turn === o.turn ? o : { ...o, turn });
  }
  return { kept, dropped };
}
