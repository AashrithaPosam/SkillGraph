import { ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { KnowledgeGraph } from '../kg/engine';
import { skillFile } from '../lib/files';
import type { Workspace } from '../lib/store';
import type { Conversation, Observation, StageId } from '../lib/types';
import { fmtDay } from '../lib/usage';
import { CodeView } from './CodeView';
import { KGCanvas } from './kg/KGCanvas';
import { KindBadge, ProviderBadge, Tabs } from './ui';

function More<T>({ items, render, step = 30 }: { items: T[]; render: (t: T, i: number) => ReactNode; step?: number }) {
  const [n, setN] = useState(step);
  return (
    <>
      {items.slice(0, n).map(render)}
      {items.length > n && (
        <button className="btn btn-ghost btn-sm more" onClick={() => setN(n + step * 3)}>
          Show more ({items.length - n} left)
        </button>
      )}
    </>
  );
}

function Fold({ head, children }: { head: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`fold ${open ? 'open' : ''}`}>
      <button className="fold-head" onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        {head}
      </button>
      {open && <div className="fold-body">{children}</div>}
    </div>
  );
}

function Transcript({ c }: { c: Conversation }) {
  return (
    <div className="transcript">
      <More
        items={c.messages}
        step={12}
        render={(m, i) => (
          <div key={i} className={`turn turn-${m.role}`}>
            <span className="mono-label">T{i + 1} · {m.role}</span>
            <p>{m.text.length > 3000 ? `${m.text.slice(0, 3000)} …` : m.text}</p>
          </div>
        )}
      />
    </div>
  );
}

function ConversationList({ list }: { list: Conversation[] }) {
  return (
    <More
      items={list}
      render={(c) => (
        <Fold key={c.id} head={<><span className="fold-title">{c.title}</span><ProviderBadge provider={c.provider} compact /><span className="mono-label">{c.messages.length} msgs · {fmtDay(c.createdAt)}</span></>}>
          <Transcript c={c} />
        </Fold>
      )}
    />
  );
}

function Obs({ o, reason }: { o: Observation; reason?: string }) {
  return (
    <div className="obs">
      <div className="obs-top">
        <KindBadge kind={o.kind} />
        {o.topic && <span className="mono-label">{o.topic}</span>}
        {o.origin === 'assistant' && <span className="pill pill-warn">assistant</span>}
        {!o.durable && <span className="pill pill-warn">temporary</span>}
        {o.generic && <span className="pill pill-warn">generic</span>}
        {reason && <span className="pill pill-no">{reason}</span>}
      </div>
      <p>{o.statement}</p>
      <blockquote>
        “{o.quote}” <span className="mono-label">T{o.turn}</span>
      </blockquote>
    </div>
  );
}

function FilterView({ ws }: { ws: Workspace }) {
  const [tab, setTab] = useState<'kept' | 'dropped'>('kept');
  return (
    <>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'kept', label: `Kept (${ws.kept.length})` }, { id: 'dropped', label: `Dropped (${ws.dropped.length})` }]} />
      {tab === 'kept' ? <More items={ws.kept} render={(o) => <Obs key={o.id} o={o} />} /> : <More items={ws.dropped} render={(d) => <Obs key={d.observation.id} o={d.observation} reason={d.reason} />} />}
    </>
  );
}

let previewVersion = 0;

function GraphPreview({ ws }: { ws: Workspace }) {
  const kg = useMemo(() => (ws.graph ? KnowledgeGraph.fromJSON(ws.graph) : null), [ws.graph]);
  const version = useMemo(() => (kg ? ++previewVersion : 0), [kg]);
  if (!kg) return null;
  return (
    <div className="so-graph">
      <KGCanvas kg={kg} version={version} compact showExpired />
      <Link to="/app/graph" className="btn btn-ghost btn-sm so-graph-open">Open full graph</Link>
    </div>
  );
}

export function StageOutput({ id, ws }: { id: StageId; ws: Workspace }) {
  const titles = useMemo(() => new Map(ws.conversations.map((c) => [c.id, c.title])), [ws.conversations]);
  switch (id) {
    case 'parse':
      return ws.parsed.length ? (
        <ConversationList list={ws.parsed.filter((c) => ws.selected.includes(c.id))} />
      ) : (
        <p className="so-empty">Unscrubbed conversations are kept in memory only and were cleared when the page reloaded. See the Scrub output.</p>
      );
    case 'scrub':
      return (
        <>
          <h4 className="so-h">Redactions ({ws.redactions.length})</h4>
          {ws.redactions.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Conversation</th><th>Turn</th><th>Type</th><th>Removed</th></tr></thead>
                <tbody>
                  {ws.redactions.slice(0, 300).map((r, i) => (
                    <tr key={i}><td className="t-title">{titles.get(r.conversationId)}</td><td className="num">T{r.turn}</td><td><span className="pill pill-warn">{r.type}</span></td><td><code>{r.preview}</code></td></tr>
                  ))}
                </tbody>
              </table>
              {ws.redactions.length > 300 && <p className="hint">Showing 300 of {ws.redactions.length}. Download the JSON for all.</p>}
            </div>
          ) : (
            <p className="so-empty">Nothing sensitive was found.</p>
          )}
          <h4 className="so-h">Scrubbed conversations (what the model sees)</h4>
          <ConversationList list={ws.conversations} />
        </>
      );
    case 'extract':
      return (
        <More
          items={ws.extractions}
          render={(x) => (
            <Fold
              key={x.conversationId}
              head={<><span className="fold-title">{titles.get(x.conversationId)}</span>{x.error ? <span className="pill pill-no">failed</span> : <span className="mono-label">{x.observations.length} obs · {x.entities.length} entities · {x.relations.length} relations</span>}</>}
            >
              {x.error && <p className="so-error">{x.error}</p>}
              {x.observations.map((o) => <Obs key={o.id} o={o} />)}
              {x.entities.length > 0 && (
                <div className="chips">{x.entities.map((e) => <span key={e.name} className="chip">{e.name} <i>{e.type}</i></span>)}</div>
              )}
              {x.relations.map((r, i) => (
                <div key={i} className="rel"><strong>{r.source}</strong> <code>{r.relation}</code> <strong>{r.target}</strong> <span>{r.fact}</span></div>
              ))}
            </Fold>
          )}
        />
      );
    case 'filter':
      return <FilterView ws={ws} />;
    case 'merge':
      return (
        <More
          items={ws.items}
          render={(i) => (
            <div key={i.id} className="obs">
              <div className="obs-top">
                <KindBadge kind={i.kind} />
                <span className="mono-label">{i.support} conversation{i.support === 1 ? '' : 's'}</span>
                {i.status === 'superseded' && <span className="pill pill-warn">superseded</span>}
              </div>
              <p><strong>{i.title}</strong> {i.statement}</p>
            </div>
          )}
        />
      );
    case 'skills': {
      const withSkill = ws.items.filter((i) => i.skill);
      return withSkill.length ? (
        <More items={withSkill} step={5} render={(i) => <Fold key={i.id} head={<span className="fold-title">{skillFile(i)!.path}</span>}><CodeView code={skillFile(i)!.content} className="code-dark" /></Fold>} />
      ) : (
        <p className="so-empty">No procedures were found, so no SKILL.md files were written.</p>
      );
    }
    case 'graph':
      return <GraphPreview ws={ws} />;
  }
}
