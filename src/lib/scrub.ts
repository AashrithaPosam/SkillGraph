/** Removes secrets and personal data on the device, before any text is sent to a model. */
import type { Conversation, Redaction } from './types';

interface Rule {
  type: string;
  re: RegExp;
  /** Index of the capture group to redact; 0 = whole match. */
  group?: number;
  check?: (s: string) => boolean;
}

function luhn(s: string) {
  const d = s.replace(/\D/g, '');
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

export const RULES: Rule[] = [
  { type: 'private_key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { type: 'credentials_in_url', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:([^\s@/]+)@/gi, group: 1 },
  { type: 'api_key', re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g },
  { type: 'aws_key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { type: 'github_token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g },
  { type: 'slack_token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { type: 'google_key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { type: 'stripe_key', re: /\b[rsp]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { type: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { type: 'bearer_token', re: /\bBearer\s+([A-Za-z0-9._~+/-]{20,}=*)/g, group: 1 },
  {
    type: 'secret_assignment',
    re: /\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b["']?\s*[:=]\s*["']?([^\s"',;]{6,})/gi,
    group: 1,
    // Skip code and placeholders: os.getenv(...), process.env.X, ${VAR}, <your-key>, "string" type hints, etc.
    check: (s) => !/[().$<>{}[\]]/.test(s) && !/^(your|my|xxx|example|placeholder|changeme|string|str|none|null|true|false|undefined|required|optional)/i.test(s),
  },
  { type: 'email', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { type: 'phone', re: /(?<![\w.])(?:\+\d{1,3}[\s-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?!\w|\.\d)/g },
  { type: 'phone', re: /(?<![\w.])\+\d{1,3}[\s-]?\d{5}[\s-]?\d{5}(?!\w|\.\d)/g },
  { type: 'card_number', re: /\b(?:\d[ -]?){14,15}\d\b/g, check: luhn },
];

const mask = (s: string) => (s.length <= 6 ? '•'.repeat(s.length) : `${s.slice(0, 3)}…${'•'.repeat(4)} (${s.length} chars)`);

export function scrubText(text: string, onHit: (type: string, value: string) => void): string {
  let out = text;
  for (const rule of RULES) {
    out = out.replace(rule.re, (match: string, ...groups: unknown[]) => {
      const secret = rule.group ? String(groups[rule.group - 1] ?? '') : match;
      if (!secret || secret.startsWith('[REDACTED')) return match;
      if (rule.check && !rule.check(secret)) return match;
      onHit(rule.type, secret);
      return rule.group ? match.replace(secret, `[REDACTED:${rule.type}]`) : `[REDACTED:${rule.type}]`;
    });
  }
  return out;
}

export function scrubConversations(convs: Conversation[]): { conversations: Conversation[]; redactions: Redaction[] } {
  const redactions: Redaction[] = [];
  const conversations = convs.map((c) => ({
    ...c,
    title: scrubText(c.title, () => {}),
    messages: c.messages.map((m, i) => ({
      ...m,
      text: scrubText(m.text, (type, value) => redactions.push({ conversationId: c.id, turn: i + 1, type, preview: mask(value) })),
    })),
  }));
  return { conversations, redactions };
}
