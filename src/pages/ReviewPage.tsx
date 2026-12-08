import { ArrowRight, Check, ChevronDown, ChevronRight, Inbox, Pencil, RotateCcw, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CodeView } from '../components/CodeView';
import { Empty, KindBadge, PageHeader, ProviderBadge, Tabs } from '../components/ui';
import { skillFile } from '../lib/files';
import { supportLabel } from '../lib/items';
import { scheduleSave, store, updateItem, useWorkspace } from '../lib/store';
import type { Decision, Item, Kind } from '../lib/types';
import { fmtDay } from '../lib/usage';

function ItemCard({ item, replacedBy }: { item: Item; replacedBy?: Item }) {
  const [editing, setEditing] = useState(false);
  const [showEvidence, setShowEvidence] = useState(false);
  const [showSkill, setShowSkill] = useState(false);
  const [draft, setDraft] = useState({ title: item.title, statement: item.statement, body: item.skill?.body ?? '' });

  const save = () => {
    updateItem(item.id, {
      title: draft.title.trim() || item.title,
      statement: draft.statement.trim() || item.statement,
      skill: item.skill ? { ...item.skill, body: draft.body } : undefined,
      edited: true,
      decision: 'accepted',
    });
    setEditing(false);
  };
  const decide = (d: Decision) => updateItem(item.id, { decision: d });
  const file = skillFile(item);

  return (
    <article className={`item item-${item.decision}`}>
      <div className="item-top">
        <KindBadge kind={item.kind} />
        <span className={`pill ${item.support >= 2 ? 'pill-ok' : ''}`}>{supportLabel(item.support)}</span>
        <span className="mono-label">
          {item.support} conversation{item.support === 1 ? '' : 's'} · {fmtDay(item.firstSeen)}
          {item.lastSeen !== item.firstSeen ? ` → ${fmtDay(item.lastSeen)}` : ''}
        </span>
        {item.status === 'superseded' && <span className="pill pill-warn">Replaced{replacedBy ? `: ${replacedBy.title}` : ''}</span>}
        {item.edited && <span className="pill">edited</span>}
      </div>

      {editing ? (
        <div className="item-edit">
          <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} aria-label="Title" />
          <textarea rows={3} value={draft.statement} onChange={(e) => setDraft({ ...draft, statement: e.target.value })} aria-label="Statement" />
          {item.skill && <textarea className="mono" rows={12} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} aria-label="SKILL.md body" />}
        </div>
      ) : (
        <>
          <h3>{item.title}</h3>
          <p>{item.statement}</p>
        </>
      )}

      <button className="fold-link" onClick={() => setShowEvidence(!showEvidence)}>
        {showEvidence ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Evidence ({item.evidence.length} quote{item.evidence.length === 1 ? '' : 's'})
      </button>
      {showEvidence && (
        <ul className="evidence">
          {item.evidence.map((e) => (
            <li key={e.observationId}>
              <blockquote>“{e.quote}”</blockquote>
              <div className="ev-meta">
                <ProviderBadge provider={e.provider} compact />
                <span>{e.conversationTitle}</span>
                <span className="mono-label">T{e.turn} · {fmtDay(e.at)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {file && !editing && (
        <>
          <button className="fold-link" onClick={() => setShowSkill(!showSkill)}>
            {showSkill ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {file.path}
          </button>
          {showSkill && <CodeView code={file.content} className="code-dark" />}
        </>
      )}

      <div className="item-actions">
        {editing ? (
          <>
            <button className="btn btn-primary btn-sm" onClick={save}><Check size={12} /> Save and accept</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
          </>
        ) : item.decision === 'pending' ? (
          <>
            <button className="btn btn-primary btn-sm" onClick={() => decide('accepted')}><Check size={12} /> Accept</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}><Pencil size={12} /> Edit</button>
            <button className="btn btn-danger btn-sm" onClick={() => decide('rejected')}><X size={12} /> Reject</button>
          </>
        ) : (
          <>
            <span className={`pill ${item.decision === 'accepted' ? 'pill-ok' : 'pill-no'}`}>{item.decision}</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}><Pencil size={12} /> Edit</button>
            <button className="btn btn-ghost btn-sm" onClick={() => decide('pending')}><RotateCcw size={12} /> Undo</button>
          </>
        )}
      </div>
    </article>
  );
}

type KindTab = 'all' | Kind;
type StatusTab = 'pending' | 'accepted' | 'rejected' | 'all';

export default function ReviewPage() {
  const ws = useWorkspace();
  const [kind, setKind] = useState<KindTab>('all');
  const [status, setStatus] = useState<StatusTab>('pending');

  if (!ws.items.length) {
    return (
      <div className="page">
        <PageHeader kicker="Step 3 · Review" title="Review" />
        <Empty icon={<Inbox size={20} />} title="Nothing to review yet" to={ws.running ? '/app/process' : '/app'} cta={ws.running ? 'Watch progress' : 'Import conversations'}>
          Items appear here after the Merge stage finishes.
        </Empty>
      </div>
    );
  }

  const byId = new Map(ws.items.map((i) => [i.id, i]));
  const count = (k: KindTab) => ws.items.filter((i) => k === 'all' || i.kind === k).length;
  const list = ws.items.filter((i) => (kind === 'all' || i.kind === kind) && (status === 'all' || i.decision === status));
  const pending = ws.items.filter((i) => i.decision === 'pending');
  const accepted = ws.items.filter((i) => i.decision === 'accepted').length;
  const strong = pending.filter((i) => i.support >= 2 && i.status === 'current');

  const acceptStrong = () => {
    const ids = new Set(strong.map((i) => i.id));
    store.set((s) => ({ items: s.items.map((i) => (ids.has(i.id) ? { ...i, decision: 'accepted' } : i)) }));
    scheduleSave();
  };

  return (
    <div className="page">
      <PageHeader
        kicker="Step 3 · Review"
        title={`${pending.length} to review · ${accepted} accepted`}
        sub="Only accepted items are exported. Each one links back to the exact quotes it came from."
        actions={
          <>
            {strong.length > 0 && (
              <button className="btn btn-ghost" onClick={acceptStrong}>
                <Check size={12} /> Accept {strong.length} repeated
              </button>
            )}
            <Link to="/app/export" className="btn btn-primary">
              Export <ArrowRight size={13} />
            </Link>
          </>
        }
      />
      <div className="review-bar">
        <Tabs
          value={kind}
          onChange={setKind}
          tabs={[
            { id: 'all', label: `All ${count('all')}` },
            { id: 'procedure', label: `Procedures ${count('procedure')}` },
            { id: 'preference', label: `Preferences ${count('preference')}` },
            { id: 'knowledge', label: `Knowledge ${count('knowledge')}` },
          ]}
        />
        <select value={status} onChange={(e) => setStatus(e.target.value as StatusTab)} aria-label="Filter by decision">
          <option value="pending">Pending</option>
          <option value="accepted">Accepted</option>
          <option value="rejected">Rejected</option>
          <option value="all">All</option>
        </select>
      </div>
      {list.length === 0 ? (
        <p className="so-empty">No {status === 'all' ? '' : status} items here.</p>
      ) : (
        <div className="items">
          {list.map((i) => (
            <ItemCard key={i.id} item={i} replacedBy={i.supersededBy ? byId.get(i.supersededBy) : undefined} />
          ))}
        </div>
      )}
    </div>
  );
}
