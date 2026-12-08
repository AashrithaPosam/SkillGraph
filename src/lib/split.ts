/** Splits a long conversation into parts the model can read whole. */
import { MODEL_LIMITS, type Conversation } from './types';

export interface Part {
  /** Turn number of the part's first message minus one; add it to the model's turn numbers. */
  offset: number;
  messages: { role: 'user' | 'assistant'; text: string }[];
}

/**
 * Cuts at message boundaries so each part stays within the model budget, after the same per-message
 * clipping the server applies (long assistant answers are shortened; your own messages are kept).
 */
export function splitForModel(c: Conversation, budget = MODEL_LIMITS.conversationChars): Part[] {
  const parts: Part[] = [];
  let current: Part = { offset: 0, messages: [] };
  let used = 0;
  c.messages.forEach((m, i) => {
    const text = m.text.slice(0, m.role === 'user' ? MODEL_LIMITS.messageChars : MODEL_LIMITS.assistantChars);
    if (used + text.length > budget && current.messages.length) {
      parts.push(current);
      current = { offset: i, messages: [] };
      used = 0;
    }
    current.messages.push({ role: m.role, text });
    used += text.length;
  });
  if (current.messages.length) parts.push(current);
  return parts;
}
