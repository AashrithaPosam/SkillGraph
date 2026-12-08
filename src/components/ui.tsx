import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Kind, Provider } from '../lib/types';

export function PageHeader({ kicker, title, sub, actions }: { kicker: string; title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="ph">
      <div className="ph-text">
        <div className="mono-label">{kicker}</div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="ph-actions">{actions}</div>}
    </header>
  );
}

export function Empty({ icon, title, children, to, cta }: { icon: ReactNode; title: string; children: ReactNode; to?: string; cta?: string }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h2>{title}</h2>
      <p>{children}</p>
      {to && (
        <Link to={to} className="btn btn-primary">
          {cta} <ArrowRight size={13} />
        </Link>
      )}
    </div>
  );
}

const PROVIDER: Record<Provider, { label: string; short: string; color: string }> = {
  chatgpt: { label: 'ChatGPT', short: 'GPT', color: 'var(--p-chatgpt)' },
  claude: { label: 'Claude', short: 'CL', color: 'var(--p-claude)' },
  'claude-code': { label: 'Claude Code', short: 'CC', color: 'var(--p-code)' },
  perplexity: { label: 'Perplexity', short: 'PX', color: '#1f8a9e' },
  document: { label: 'PDF / text', short: 'DOC', color: 'var(--ink-3)' },
};

export function ProviderBadge({ provider, compact }: { provider: Provider; compact?: boolean }) {
  const m = PROVIDER[provider];
  return (
    <span className="prov" style={{ ['--c' as string]: m.color }} title={m.label}>
      <span className="prov-sq">{m.short}</span>
      {!compact && m.label}
    </span>
  );
}

const KIND_COLOR: Record<Kind, string> = { procedure: 'var(--k-procedure)', preference: 'var(--k-preference)', knowledge: 'var(--k-knowledge)' };

export function KindBadge({ kind }: { kind: Kind }) {
  return (
    <span className="pill kind" style={{ ['--c' as string]: KIND_COLOR[kind] }}>
      <span className="dot" />
      {kind}
    </span>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: ReactNode }[] }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} className={value === t.id ? 'on' : ''} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}
