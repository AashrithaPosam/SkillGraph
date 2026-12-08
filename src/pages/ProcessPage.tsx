import { AlertTriangle, ArrowRight, Check, CircleDashed, Download, Eye, EyeOff, Loader2, Play, RotateCcw, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { StageOutput } from '../components/StageOutput';
import { stageData } from '../lib/stageData';
import { PageHeader } from '../components/ui';
import { download } from '../lib/files';
import { runPipeline, stopPipeline } from '../lib/pipeline';
import { ENGINE_LABEL, STAGES, useWorkspace } from '../lib/store';
import type { StageId, Usage } from '../lib/types';
import { addUsage, cacheRate, costOf, fmtCost, fmtDuration, fmtNum } from '../lib/usage';

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
}

function UsageLine({ u }: { u?: Usage }) {
  if (!u || !u.calls) return null;
  return (
    <div className="st-usage num">
      {u.calls} calls · {fmtNum(u.prompt)} in ({Math.round(cacheRate(u) * 100)}% cache hit) · {fmtNum(u.completion)} out
      {u.reasoning ? ` (${fmtNum(u.reasoning)} reasoning)` : ''} · {fmtCost(costOf(u))}
    </div>
  );
}

export default function ProcessPage() {
  const ws = useWorkspace();
  const [open, setOpen] = useState<StageId | null>(null);
  const now = useNow(ws.running);

  const records = STAGES.map((s) => ws.stages[s.id]);
  const total = records.reduce<Usage | undefined>((acc, r) => addUsage(acc, r.usage), undefined);
  // Parse runs at import time, so elapsed counts from the first processing stage.
  const started = records.slice(1).map((r) => r.startedAt).filter((t): t is number => !!t);
  const ended = records.slice(1).map((r) => r.endedAt).filter((t): t is number => !!t);
  const elapsed = started.length ? (ws.running ? now : Math.max(...ended, ...started)) - Math.min(...started) : 0;
  const failedAt = STAGES.find((s) => ws.stages[s.id].status === 'error');
  const finished = ws.stages.graph.status === 'done';
  const canStart = ws.parsed.length > 0 && ws.selected.length > 0;
  const firstOpen = STAGES.find((s) => s.id !== 'parse' && ws.stages[s.id].status !== 'done');

  const title = ws.running ? 'Processing…' : finished ? 'Done' : failedAt ? 'Stopped' : 'Ready';

  return (
    <div className="page">
      <PageHeader
        kicker="Step 2 · Process"
        title={title}
        sub="Every stage shows its real output. Open it to inspect, or download it as JSON."
        actions={
          ws.running ? (
            <button className="btn btn-ghost" onClick={stopPipeline}>
              <Square size={12} /> Stop
            </button>
          ) : (
            <>
              {firstOpen && ws.conversations.length > 0 && !finished && (
                <button className="btn btn-primary" onClick={() => void runPipeline({ from: firstOpen.id, resume: true })}>
                  <Play size={12} /> Resume
                </button>
              )}
              {canStart && (
                <button className={`btn ${ws.conversations.length ? 'btn-ghost' : 'btn-primary'}`} onClick={() => void runPipeline({ from: 'scrub' })}>
                  {ws.conversations.length ? <RotateCcw size={12} /> : <Play size={12} />} {ws.conversations.length ? 'Run again' : 'Start'}
                </button>
              )}
              {finished && (
                <Link to="/app/review" className="btn btn-primary">
                  Review {ws.items.length} items <ArrowRight size={13} />
                </Link>
              )}
            </>
          )
        }
      />

      {!canStart && !ws.conversations.length && (
        <div className="note">
          Nothing to process yet. <Link to="/app" className="link">Import conversations</Link> first.
        </div>
      )}

      <div className="totals">
        <div><span className="mono-label">Elapsed</span><strong className="num">{fmtDuration(elapsed)}</strong></div>
        <div><span className="mono-label">Model calls</span><strong className="num">{total?.calls ?? 0}</strong></div>
        <div><span className="mono-label">Input tokens</span><strong className="num">{fmtNum(total?.prompt ?? 0)}</strong></div>
        <div><span className="mono-label">Cache hit</span><strong className="num">{Math.round(cacheRate(total) * 100)}%</strong></div>
        <div><span className="mono-label">Output tokens</span><strong className="num">{fmtNum(total?.completion ?? 0)}</strong></div>
        <div><span className="mono-label">Cost</span><strong className="num">{fmtCost(costOf(total))}</strong></div>
      </div>

      <ol className="stages">
        {STAGES.map((s, i) => {
          const r = ws.stages[s.id];
          const pct = r.total ? Math.min(100, (r.done / r.total) * 100) : r.status === 'done' ? 100 : 0;
          const hasData = r.status === 'done' || (s.id === 'extract' && ws.extractions.length > 0) || (s.id === 'parse' && ws.parsed.length > 0);
          return (
            <li key={s.id} className={`st st-${r.status}`}>
              <div className="st-main">
                <span className="st-ic">
                  {r.status === 'done' ? <Check size={13} strokeWidth={3} /> : r.status === 'running' ? <Loader2 size={13} className="spin" /> : r.status === 'error' ? <AlertTriangle size={13} /> : <CircleDashed size={13} />}
                </span>
                <div className="st-body">
                  <div className="st-head">
                    <span className="mono-label">{String(i + 1).padStart(2, '0')}</span>
                    <h3>{s.name}</h3>
                    <span className={`eng eng-${s.engine}`}>{ENGINE_LABEL[s.engine]}</span>
                    {r.startedAt && r.status !== 'idle' && (
                      <span className="st-time num">{fmtDuration((r.endedAt ?? (r.status === 'running' ? now : r.startedAt)) - r.startedAt)}</span>
                    )}
                  </div>
                  <p className="st-what">{s.what}</p>
                  {(r.status === 'running' || (r.total > 0 && r.status !== 'done')) && (
                    <div className="st-progress">
                      <div className="bar"><i style={{ width: `${pct}%` }} /></div>
                      <span className="num">{r.done}/{r.total}</span>
                    </div>
                  )}
                  {r.activity && r.status === 'running' && <div className="st-activity">{r.activity}</div>}
                  {Object.keys(r.summary).length > 0 && (
                    <div className="st-summary">
                      {Object.entries(r.summary).map(([k, v]) => (
                        <span key={k}>
                          <strong className="num">{fmtNum(v)}</strong> {k}
                        </span>
                      ))}
                    </div>
                  )}
                  <UsageLine u={r.usage} />
                  {r.error && <div className="st-err">{r.error}</div>}
                </div>
                <div className="st-actions">
                  <button className="btn btn-ghost btn-sm" disabled={!hasData} onClick={() => setOpen(open === s.id ? null : s.id)}>
                    {open === s.id ? <EyeOff size={12} /> : <Eye size={12} />} {open === s.id ? 'Hide' : 'View'}
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={!hasData}
                    onClick={() => download(`skillgraph-${i + 1}-${s.id}.json`, JSON.stringify(stageData(s.id, ws), null, 2))}
                  >
                    <Download size={12} /> JSON
                  </button>
                </div>
              </div>
              {open === s.id && hasData && (
                <div className="st-output">
                  <StageOutput id={s.id} ws={ws} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
