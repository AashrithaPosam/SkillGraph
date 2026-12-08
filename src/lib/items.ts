/** Turns merged model output into review items with provenance. */
import type { Conversation, Evidence, Item, Kind, MergeResponse, Observation } from './types';

export function buildItems(kind: Kind, merged: MergeResponse['items'], observations: Observation[], conversations: Conversation[]): Item[] {
  const obsById = new Map(observations.map((o) => [o.id, o]));
  const convById = new Map(conversations.map((c) => [c.id, c]));
  const idOf = (key: string) => `${kind}:${key}`;
  return merged
    .map((m) => {
      const evidence: Evidence[] = m.observationIds
        .map((id) => obsById.get(id))
        .filter((o): o is Observation => !!o && convById.has(o.conversationId))
        .map((o) => {
          const c = convById.get(o.conversationId)!;
          return { observationId: o.id, conversationId: c.id, conversationTitle: c.title, provider: c.provider, at: c.createdAt, turn: o.turn, quote: o.quote };
        })
        .sort((a, b) => a.at - b.at);
      const times = evidence.map((e) => e.at);
      return {
        id: idOf(m.key),
        kind,
        title: m.title,
        statement: m.statement,
        evidence,
        support: new Set(evidence.map((e) => e.conversationId)).size,
        firstSeen: Math.min(...times),
        lastSeen: Math.max(...times),
        status: m.supersededBy ? 'superseded' : 'current',
        supersededBy: m.supersededBy ? idOf(m.supersededBy) : undefined,
        decision: 'pending',
      } satisfies Item;
    })
    .filter((i) => i.evidence.length > 0)
    .sort((a, b) => Number(a.status === 'superseded') - Number(b.status === 'superseded') || b.support - a.support || b.lastSeen - a.lastSeen);
}

export const KIND_LABEL: Record<Kind, string> = { procedure: 'Procedure', preference: 'Preference', knowledge: 'Knowledge' };

export function supportLabel(n: number) {
  return n >= 3 ? 'Strong' : n === 2 ? 'Repeated' : 'Single mention';
}
