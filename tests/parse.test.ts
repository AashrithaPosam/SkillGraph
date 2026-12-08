import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { compact, mergeConversations, parseClaudeCode, parseFile, parseJsonExport, parseTranscript } from '../src/lib/parse';
import { splitForModel } from '../src/lib/split';

const chatgpt = [
  {
    title: 'Deploy debugging',
    create_time: 1710000000,
    update_time: 1710000500,
    conversation_id: 'abc',
    current_node: 'n4',
    mapping: {
      n0: { id: 'n0', message: null, parent: null, children: ['n1'] },
      n1: { id: 'n1', parent: 'n0', message: { author: { role: 'system' }, content: { content_type: 'text', parts: ['sys'] } } },
      n2: { id: 'n2', parent: 'n1', message: { author: { role: 'user' }, create_time: 1710000100, content: { content_type: 'text', parts: ['Always check logs first.'] } } },
      n3: { id: 'n3', parent: 'n2', message: { author: { role: 'assistant' }, recipient: 'python', content: { content_type: 'code', text: 'x' } } },
      n4: { id: 'n4', parent: 'n3', message: { author: { role: 'assistant' }, recipient: 'all', content: { content_type: 'text', parts: ['Sure.'] } } },
      orphan: { id: 'orphan', parent: 'n2', message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['abandoned branch'] } } },
    },
  },
];

const claude = [
  {
    uuid: 'u1',
    name: 'Package managers',
    created_at: '2025-03-01T10:00:00Z',
    updated_at: '2025-03-01T11:00:00Z',
    chat_messages: [
      { sender: 'human', text: 'Use pnpm, not npm.', created_at: '2025-03-01T10:00:00Z' },
      { sender: 'assistant', text: '', content: [{ type: 'text', text: 'Got it.' }, { type: 'tool_use', name: 'x' }], created_at: '2025-03-01T10:01:00Z' },
    ],
  },
];

describe('parse', () => {
  it('reads the active ChatGPT branch only, skipping system and tool messages', () => {
    const [c] = parseJsonExport(JSON.stringify(chatgpt));
    expect(c.provider).toBe('chatgpt');
    expect(c.title).toBe('Deploy debugging');
    expect(c.messages.map((m) => [m.role, m.text])).toEqual([
      ['user', 'Always check logs first.'],
      ['assistant', 'Sure.'],
    ]);
    expect(c.createdAt).toBe(1710000000 * 1000);
  });

  it('reads Claude exports using content blocks', () => {
    const [c] = parseJsonExport(JSON.stringify(claude));
    expect(c.provider).toBe('claude');
    expect(c.messages).toHaveLength(2);
    expect(c.messages[1].text).toBe('Got it.');
  });

  it('reads Claude Code transcripts, dropping tool results and command noise', () => {
    const lines = [
      { type: 'summary', summary: 'Fix flaky test', sessionId: 's1' },
      { type: 'user', sessionId: 's1', timestamp: '2025-05-01T09:00:00Z', message: { role: 'user', content: 'Run vitest, never jest.' } },
      { type: 'assistant', sessionId: 's1', message: { role: 'assistant', content: [{ type: 'text', text: 'Running vitest.' }, { type: 'tool_use', name: 'Bash' }] } },
      { type: 'user', sessionId: 's1', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } },
      { type: 'user', sessionId: 's1', message: { role: 'user', content: '<command-name>/clear</command-name>' } },
      { type: 'user', sessionId: 's1', isMeta: true, message: { role: 'user', content: 'meta' } },
    ];
    const [c] = parseClaudeCode(lines.map((l) => JSON.stringify(l)).join('\n') + '\nnot json', 'x.jsonl');
    expect(c.title).toBe('Fix flaky test');
    expect(c.messages.map((m) => m.text)).toEqual(['Run vitest, never jest.', 'Running vitest.']);
  });

  it('extracts conversations.json from a zip', async () => {
    const zip = zipSync({ 'export/conversations.json': strToU8(JSON.stringify(claude)), 'export/users.json': strToU8('{}') });
    const file = new File([zip.slice().buffer as ArrayBuffer], 'claude.zip');
    const convs = await parseFile(file);
    expect(convs).toHaveLength(1);
  });

  it('rejects unsupported files and unknown JSON', async () => {
    await expect(parseFile(new File(['x'], 'notes.docx'))).rejects.toThrow(/Unsupported/);
    expect(() => parseJsonExport(JSON.stringify([{ foo: 1 }]))).toThrow(/No ChatGPT, Claude or Perplexity/);
  });

  it('joins consecutive same-role messages and dedupes by id, newest first', () => {
    expect(compact([{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }, { role: 'assistant', text: ' ' }])).toEqual([{ role: 'user', text: 'a\n\nb' }]);
    const a = parseJsonExport(JSON.stringify(claude));
    const b = parseJsonExport(JSON.stringify(chatgpt));
    const merged = mergeConversations([a, b, a]);
    expect(merged).toHaveLength(2);
    expect(merged[0].provider).toBe('claude');
  });

  it('reads Perplexity exports (query/answer entries, dated file name inside a zip)', async () => {
    const px = {
      conversations: [
        {
          context_uuid: 'p1',
          context_title: 'Robot startups',
          created_at: '2026-09-07T05:01:36Z',
          updated_at: '2026-09-07T05:04:01Z',
          mode: 'COPILOT',
          entries: [
            { query: 'List robot startups', answer: 'Here are some.', created_at: '2026-09-07T05:01:36Z' },
            { query: 'Only humanoid ones', answer: 'Sure.', created_at: '2026-09-07T05:03:00Z' },
          ],
        },
      ],
    };
    const zip = zipSync({ 'conversations-20261008_222519-eddcc120.json': strToU8(JSON.stringify(px)), 'user-data.xlsx': strToU8('x') });
    const [c] = await parseFile(new File([zip.slice().buffer as ArrayBuffer], 'user_data_export.zip'));
    expect(c.provider).toBe('perplexity');
    expect(c.title).toBe('Robot startups');
    expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
  });

  it('splits long conversations into model-sized parts at message boundaries, keeping turn offsets', () => {
    const messages = Array.from({ length: 10 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', text: 'x'.repeat(i % 2 ? 5000 : 900) }));
    const conv = { id: 'c', provider: 'perplexity' as const, title: 't', createdAt: 0, updatedAt: 0, messages };
    const parts = splitForModel(conv, 3000);
    // Assistant answers are clipped to 1,500 chars, so each user+assistant pair is 2,400 chars.
    expect(parts.map((p) => p.offset)).toEqual([0, 2, 4, 6, 8]);
    expect(parts.every((p) => p.messages.reduce((n, m) => n + m.text.length, 0) <= 3000)).toBe(true);
    expect(parts.flatMap((p) => p.messages)).toHaveLength(10);
    expect(splitForModel(conv)).toHaveLength(1);
  });

  it('splits PDF / text chats on speaker labels', () => {
    const text = ['Header line', 'You said: Always use pnpm.', 'It is faster.', 'ChatGPT said: Noted.', '**User:** Run vitest', '## Assistant: Done'].join('\n');
    const c = parseTranscript(text, 'chats/My chat.pdf', 1700000000000)!;
    expect(c.provider).toBe('document');
    expect(c.title).toBe('My chat');
    expect(c.warning).toBeUndefined();
    expect(c.messages.map((m) => [m.role, m.text])).toEqual([
      ['user', 'Always use pnpm.\nIt is faster.'],
      ['assistant', 'Noted.'],
      ['user', 'Run vitest'],
      ['assistant', 'Done'],
    ]);
  });

  it('keeps unlabelled text as one message, with a warning', () => {
    const c = parseTranscript('Just some notes about deploys.', 'notes.txt', 0)!;
    expect(c.messages).toHaveLength(1);
    expect(c.warning).toMatch(/No speaker labels/);
  });

  it('reads .txt files and loose chat files inside a zip', async () => {
    const txt = await parseFile(new File(['You: use uv\nClaude: ok'], 'chat.txt'));
    expect(txt[0].messages).toHaveLength(2);
    const zip = zipSync({ 'a.md': strToU8('User: hi\nAssistant: hello'), 'b.txt': strToU8('Me: x\nAI: y') });
    expect(await parseFile(new File([zip.slice().buffer as ArrayBuffer], 'chats.zip'))).toHaveLength(2);
  });
});
