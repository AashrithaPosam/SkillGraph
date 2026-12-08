import { describe, expect, it } from 'vitest';
import { filterObservations, locateQuote, quoteMatches } from '../src/lib/filter';
import { scrubConversations, scrubText } from '../src/lib/scrub';
import type { Conversation, Observation } from '../src/lib/types';

const hits = (text: string) => {
  const found: string[] = [];
  const out = scrubText(text, (t) => found.push(t));
  return { out, found };
};

describe('scrub', () => {
  it('removes keys, tokens and credentials', () => {
    const { out, found } = hits(
      'key sk-ant-api03-abcdefghijklmnopqrstuvwx and AKIAABCDEFGHIJKLMNOP, ghp_' + 'a'.repeat(36) + ' postgres://admin:hunter22@db:5432/x password=s3cretpass',
    );
    expect(found).toEqual(expect.arrayContaining(['api_key', 'aws_key', 'github_token', 'credentials_in_url', 'secret_assignment']));
    expect(out).not.toMatch(/hunter22|s3cretpass|AKIAABCD|sk-ant-api03/);
    expect(out).toContain('postgres://admin:[REDACTED:credentials_in_url]@db');
  });

  it('removes emails, phone numbers and valid card numbers only', () => {
    const { out, found } = hits('mail me at dev@example.com or +1 415-555-0134. Card 4111 1111 1111 1111, order 1234 5678 9012 3456.');
    expect(found.sort()).toEqual(['card_number', 'email', 'phone']);
    expect(out).toContain('1234 5678 9012 3456');
  });

  it('leaves ordinary engineering text alone', () => {
    const text = 'Upgrade to v18.19.0 on port 5432; build 20250314 took 1200ms.';
    expect(hits(text).out).toBe(text);
    const code = 'api_key = os.getenv("KEY")\npassword: str = Field()\ntoken = ${TOKEN}\napi_key=<your-api-key> secret: YOUR_SECRET_HERE';
    expect(hits(code).found).toEqual([]);
  });

  it('records redactions with masked previews, never the secret', () => {
    const conv: Conversation = { id: 'c1', provider: 'claude', title: 't', createdAt: 0, updatedAt: 0, messages: [{ role: 'user', text: 'token sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123' }] };
    const { conversations, redactions } = scrubConversations([conv]);
    expect(conversations[0].messages[0].text).toBe('token [REDACTED:api_key]');
    expect(redactions).toHaveLength(1);
    expect(redactions[0].preview).not.toContain('ABCDEFGHIJ');
  });
});

const conv: Conversation = {
  id: 'c1',
  provider: 'chatgpt',
  title: 'deploys',
  createdAt: 0,
  updatedAt: 0,
  messages: [
    { role: 'user', text: 'When a deploy fails, check the logs first, then the env vars.' },
    { role: 'assistant', text: 'You could also add canary releases.' },
    { role: 'user', text: 'Yes, and we always use “pnpm” here.' },
  ],
};

const obs = (o: Partial<Observation>): Observation => ({
  id: 'c1#1',
  conversationId: 'c1',
  kind: 'procedure',
  statement: 'Check logs, then env vars',
  quote: 'check the logs first, then the env vars',
  turn: 1,
  origin: 'user',
  durable: true,
  generic: false,
  topic: 'deploys',
  ...o,
});

describe('filter', () => {
  it('matches quotes verbatim, with smart quotes, or by 80% word overlap', () => {
    expect(quoteMatches('we always use "pnpm" here', conv.messages[2].text)).toBe(true);
    expect(quoteMatches('when deploy fails check logs first then env vars', conv.messages[0].text)).toBe(true);
    expect(quoteMatches('restart the kubernetes cluster nightly', conv.messages[0].text)).toBe(false);
  });

  it('relocates a quote cited at the wrong turn', () => {
    expect(locateQuote(conv, 'we always use pnpm here', 1)).toBe(3);
    expect(locateQuote(conv, 'not in the chat at all here', 1)).toBe(0);
  });

  it('keeps grounded user habits and explains every drop', () => {
    const { kept, dropped } = filterObservations(
      [
        obs({}),
        obs({ id: 'c1#2', quote: 'invented quote that never appeared anywhere' }),
        obs({ id: 'c1#3', origin: 'assistant', quote: 'add canary releases', turn: 2 }),
        obs({ id: 'c1#4', durable: false, statement: 'x' }),
        obs({ id: 'c1#5', generic: true, statement: 'y' }),
        obs({ id: 'c1#6' }),
        obs({ id: 'c1#7', kind: 'preference', statement: 'Use pnpm', quote: 'we always use pnpm here', turn: 1 }),
      ],
      [conv],
    );
    expect(kept.map((o) => o.id)).toEqual(['c1#1', 'c1#7']);
    expect(kept[1].turn).toBe(3);
    expect(dropped.map((d) => d.reason)).toEqual([
      'Quote not found in the conversation (ungrounded)',
      'Came from the assistant, not from you',
      'Temporary detail, not a lasting habit',
      'Generic: any assistant already does this',
      'Duplicate within the same conversation',
    ]);
  });
});
