import { Maximize2, Network, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { EdgeCard, NodeCard } from '../components/kg/Details';
import { KGCanvas, type Selection } from '../components/kg/KGCanvas';
import { fmtTime, TYPE_COLOR } from '../components/kg/style';
import { Empty } from '../components/ui';
import { KnowledgeGraph } from '../kg/engine';
import { useWorkspace } from '../lib/store';
import { ENTITY_TYPES } from '../lib/types';

let graphVersion = 0;

export default function GraphPage() {
  const ws = useWorkspace();
  const kg = useMemo(() => (ws.graph ? KnowledgeGraph.fromJSON(ws.graph) : null), [ws.graph]);
  const version = useMemo(() => (kg ? ++graphVersion : 0), [kg]);
  const [sel, setSel] = useState<Selection>(null);
  const [query, setQuery] = useState('');
  const [showExpired, setShowExpired] = useState(true);
  const [fit, setFit] = useState(0);
  const times = useMemo(() => (kg ? [...new Set(kg.episodes.map((e) => e.at))].sort((a, b) => a - b) : []), [kg]);
  const [step, setStep] = useState<number | null>(null);

  const hits = useMemo(() => (kg && query.trim() ? kg.search(query, 10) : []), [kg, query]);
  const highlightNodes = useMemo(() => new Set(hits.filter((h) => h.kind === 'entity').map((h) => h.key)), [hits]);
  const highlightEdges = useMemo(() => new Set(hits.filter((h) => h.kind === 'fact').map((h) => h.key)), [hits]);

  if (!kg) {
    return (
      <div className="page">
        <Empty icon={<Network size={20} />} title="No knowledge graph yet" to="/app/process" cta="Go to Process">
          The graph is built from the entities and relations the model extracts from your conversations.
        </Empty>
      </div>
    );
  }

  const idx = step ?? times.length - 1;
  const asOf = step === null || idx >= times.length - 1 ? Infinity : times[idx];
  const stats = kg.stats();
  const usedTypes = ENTITY_TYPES.filter((t) => [...kg.nodes.values()].some((n) => n.type === t));

  return (
    <div className="gp">
      <div className="gp-bar">
        <div className="gp-search">
          <Search size={14} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search entities and facts" aria-label="Search the graph" />
          {hits.length > 0 && (
            <ul className="gp-hits">
              {hits.map((h) => (
                <li key={h.kind + h.key}>
                  <button onClick={() => setSel({ kind: h.kind === 'entity' ? 'node' : 'edge', key: h.key })}>
                    <span className="mono-label">{h.kind}</span> {h.text}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <label className="gp-toggle">
          <input type="checkbox" checked={showExpired} onChange={(e) => setShowExpired(e.target.checked)} /> Show expired facts
        </label>
        {times.length > 1 && (
          <label className="gp-time">
            <span className="mono-label">As of</span>
            <input type="range" min={0} max={times.length - 1} value={idx} onChange={(e) => setStep(Number(e.target.value))} aria-label="Time travel" />
            <span className="num">{asOf === Infinity ? 'Now' : fmtTime(asOf)}</span>
          </label>
        )}
        <button className="btn btn-ghost btn-sm" onClick={() => setFit((f) => f + 1)}>
          <Maximize2 size={12} /> Fit
        </button>
      </div>

      <div className="gp-canvas">
        <KGCanvas
          kg={kg}
          version={version}
          selected={sel}
          onSelect={setSel}
          asOf={asOf}
          showExpired={showExpired}
          highlightNodes={highlightNodes}
          highlightEdges={highlightEdges}
          fitSignal={fit}
        />
        <div className="gp-stats mono-label">
          {stats.episodes} conversations · {stats.entities} entities · {stats.valid} current facts · {stats.expired} expired
        </div>
        <div className="mf-legend">
          <div className="mf-legend-grid">
            {usedTypes.map((t) => (
              <span key={t}><i style={{ background: TYPE_COLOR[t] }} />{t}</span>
            ))}
          </div>
          <div className="mf-legend-edges">
            <span><i className="ln" /> fact</span>
            <span><i className="ln exp" /> expired</span>
          </div>
        </div>
        {sel && (
          <div className="mf-card-slot">
            {sel.kind === 'node' ? <NodeCard kg={kg} nodeKey={sel.key} onSelect={setSel} /> : <EdgeCard kg={kg} edgeKey={sel.key} onSelect={setSel} />}
          </div>
        )}
      </div>
    </div>
  );
}
