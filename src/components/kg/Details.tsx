import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { KnowledgeGraph } from '../../kg/engine';
import type { Selection } from './KGCanvas';
import { fmtTime, TYPE_COLOR } from './style';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mf-row">
      <span className="mf-row-k">{label}:</span>
      <span className="mf-row-v">{children}</span>
    </div>
  );
}

function Episodes({ kg, ids }: { kg: KnowledgeGraph; ids: string[] }) {
  return (
    <ul className="mf-epl">
      {ids.slice(0, 10).map((id) => {
        const ep = kg.episode(id);
        return (
          <li key={id}>
            <span>{ep?.title ?? id}</span>
            {ep && <em>{fmtTime(ep.at)}</em>}
          </li>
        );
      })}
      {ids.length > 10 && <li className="mf-more">+{ids.length - 10} more</li>}
    </ul>
  );
}

export function NodeCard({ kg, nodeKey, onSelect }: { kg: KnowledgeGraph; nodeKey: string; onSelect: (s: Selection) => void }) {
  const n = kg.nodes.get(nodeKey);
  if (!n) return null;
  const rels = kg.edgesOf(n.key).sort((a, b) => Number(!!a.invalidAt) - Number(!!b.invalidAt) || b.episodes.length - a.episodes.length);
  return (
    <div className="mf-card">
      <div className="mf-card-head">
        <span>{n.name}</span>
        <span className="mf-chip" style={{ background: TYPE_COLOR[n.type] }}>{n.type}</span>
        <button className="mf-x" onClick={() => onSelect(null)} aria-label="Close"><X size={14} /></button>
      </div>
      <div className="mf-card-body">
        <Row label="First seen">{fmtTime(n.createdAt)}</Row>
        <Row label="Mentioned in">{n.episodes.length} conversation{n.episodes.length === 1 ? '' : 's'}</Row>
        <Row label="UUID"><code>{n.uuid}</code></Row>
        <div className="mf-sec">Relations ({rels.length}):</div>
        <ul className="mf-rels">
          {rels.slice(0, 20).map((e) => {
            const other = kg.nodes.get(e.source === n.key ? e.target : e.source)!;
            return (
              <li key={e.key} className={e.invalidAt ? 'expired' : ''}>
                <button onClick={() => onSelect({ kind: 'edge', key: e.key })}>
                  <span className="mf-rel-name">{e.source === n.key ? `→ ${e.name} →` : `← ${e.name} ←`}</span>
                  <span className="mf-rel-other">{other.name}</span>
                </button>
              </li>
            );
          })}
          {rels.length > 20 && <li className="mf-more">+{rels.length - 20} more</li>}
        </ul>
        <div className="mf-sec">Conversations:</div>
        <Episodes kg={kg} ids={n.episodes} />
      </div>
    </div>
  );
}

export function EdgeCard({ kg, edgeKey, onSelect }: { kg: KnowledgeGraph; edgeKey: string; onSelect: (s: Selection) => void }) {
  const e = kg.edges.get(edgeKey);
  if (!e) return null;
  const s = kg.nodes.get(e.source)!;
  const t = kg.nodes.get(e.target)!;
  const expiredBy = e.expiredBy ? [...kg.edges.values()].find((x) => x.uuid === e.expiredBy) : undefined;
  return (
    <div className="mf-card">
      <div className="mf-card-head">
        <span>Fact</span>
        {e.invalidAt !== undefined && <span className="mf-chip" style={{ background: '#d62828' }}>expired</span>}
        <button className="mf-x" onClick={() => onSelect(null)} aria-label="Close"><X size={14} /></button>
      </div>
      <div className="mf-card-body">
        <div className="mf-triple">
          <button onClick={() => onSelect({ kind: 'node', key: s.key })}>{s.name}</button>
          <span>→ {e.name} →</span>
          <button onClick={() => onSelect({ kind: 'node', key: t.key })}>{t.name}</button>
        </div>
        <Row label="Fact">{e.fact}</Row>
        {e.category && <Row label="Category">{e.category}</Row>}
        <Row label="Valid from">{fmtTime(e.validAt)}</Row>
        {e.invalidAt !== undefined && (
          <>
            <Row label="Invalid at"><span className="mf-red">{fmtTime(e.invalidAt)}</span></Row>
            {expiredBy && (
              <Row label="Replaced by">
                <button className="mf-link" onClick={() => onSelect({ kind: 'edge', key: expiredBy.key })}>
                  {kg.nodes.get(expiredBy.source)?.name} → {expiredBy.name} → {kg.nodes.get(expiredBy.target)?.name}
                </button>
              </Row>
            )}
          </>
        )}
        <div className="mf-sec">Seen in {e.episodes.length} conversation{e.episodes.length === 1 ? '' : 's'}:</div>
        <Episodes kg={kg} ids={e.episodes} />
      </div>
    </div>
  );
}
