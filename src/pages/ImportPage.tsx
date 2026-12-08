import { AlertTriangle, ArrowRight, FileArchive, Loader2, Trash2, Upload } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader, ProviderBadge } from '../components/ui';
import { charCount, MAX_CONVERSATIONS } from '../lib/parse';
import { clearImport, importFiles, runPipeline, setSelected } from '../lib/pipeline';
import { useWorkspace } from '../lib/store';
import { fmtDay, fmtNum } from '../lib/usage';

const HOW = [
  { name: 'ChatGPT', how: 'Settings → Data controls → Export data. Upload the .zip you receive by email.' },
  { name: 'Claude', how: 'Settings → Privacy → Export data. Upload the .zip (or its conversations.json).' },
  { name: 'Claude Code', how: 'Upload session files from ~/.claude/projects/<project>/*.jsonl.' },
  { name: 'PDF or text', how: 'A saved chat as .pdf, .txt or .md. Lines starting with "You:" / "ChatGPT:" mark who spoke.' },
];

export default function ImportPage() {
  const ws = useWorkspace();
  const nav = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [drag, setDrag] = useState(false);
  const selected = useMemo(() => new Set(ws.selected), [ws.selected]);
  const chosen = ws.parsed.filter((c) => selected.has(c.id));

  const onFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    setErrors(await importFiles([...list]));
    setBusy(false);
  };

  const toggle = (id: string) => {
    if (selected.has(id)) setSelected(ws.selected.filter((x) => x !== id));
    else if (selected.size < MAX_CONVERSATIONS) setSelected([...ws.selected, id]);
  };

  const start = () => {
    void runPipeline({ from: 'scrub' });
    nav('/app/process');
  };

  return (
    <div className="page">
      <PageHeader
        kicker="Step 1 · Import"
        title="Bring your conversations"
        sub={`Files are read in your browser. Pick up to ${MAX_CONVERSATIONS} conversations; secrets are removed before anything is sent to the model.`}
        actions={
          chosen.length > 0 && (
            <button className="btn btn-primary" onClick={start} disabled={ws.running}>
              Process {chosen.length} conversations <ArrowRight size={13} />
            </button>
          )
        }
      />

      <div
        className={`drop ${drag ? 'drag' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void onFiles(e.dataTransfer.files);
        }}
      >
        <input ref={input} type="file" multiple accept=".zip,.json,.jsonl,.pdf,.txt,.md" hidden onChange={(e) => void onFiles(e.target.files).then(() => (e.target.value = ''))} />
        <div className="drop-icon">{busy ? <Loader2 size={20} className="spin" /> : <Upload size={20} />}</div>
        <strong>{busy ? 'Reading files…' : 'Drop export files here'}</strong>
        <span>.zip, .json, .jsonl, .pdf, .txt or .md. You can add several files.</span>
        <button className="btn btn-ghost btn-sm" onClick={() => input.current?.click()} disabled={busy}>
          Choose files
        </button>
      </div>

      <div className="how-grid">
        {HOW.map((h) => (
          <div key={h.name} className="how">
            <strong>{h.name}</strong>
            <span>{h.how}</span>
          </div>
        ))}
      </div>

      {errors.length > 0 && (
        <div className="alert">
          <AlertTriangle size={14} />
          <div>{errors.map((e) => <div key={e}>{e}</div>)}</div>
        </div>
      )}

      {ws.parsed.length === 0 && ws.conversations.length > 0 && (
        <div className="note">
          This workspace already holds {ws.conversations.length} processed conversations. Importing new files and pressing Process starts a fresh run.
        </div>
      )}

      {ws.parsed.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h2>
              {ws.parsed.length} conversations found · <span className="num">{chosen.length}</span> selected
            </h2>
            <div className="row-gap">
              <button className="btn btn-ghost btn-sm" onClick={() => setSelected(ws.parsed.slice(0, MAX_CONVERSATIONS).map((c) => c.id))}>
                Newest {Math.min(MAX_CONVERSATIONS, ws.parsed.length)}
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => setSelected([])}>Select none</button>
              <button className="btn btn-ghost btn-sm" onClick={clearImport} aria-label="Remove imported files">
                <Trash2 size={12} />
              </button>
            </div>
          </div>
          <div className="sources">
            {ws.sources.map((s) => (
              <span key={s.name} className="source">
                <FileArchive size={12} /> {s.name} · {s.conversations}
              </span>
            ))}
          </div>
          {selected.size >= MAX_CONVERSATIONS && ws.parsed.length > MAX_CONVERSATIONS && (
            <p className="hint">Limit reached: up to {MAX_CONVERSATIONS} conversations per run, so the model reads each one fully.</p>
          )}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th />
                  <th>Conversation</th>
                  <th>Source</th>
                  <th>Date</th>
                  <th className="r">Messages</th>
                  <th className="r">Characters</th>
                </tr>
              </thead>
              <tbody>
                {ws.parsed.map((c) => (
                  <tr key={c.id} className={selected.has(c.id) ? '' : 'dim'} onClick={() => toggle(c.id)}>
                    <td>
                      <input type="checkbox" checked={selected.has(c.id)} readOnly aria-label={`Select ${c.title}`} />
                    </td>
                    <td className="t-title" title={c.warning}>{c.warning && <AlertTriangle size={12} className="warn-ic" />} {c.title}</td>
                    <td><ProviderBadge provider={c.provider} compact /></td>
                    <td className="num nowrap">{fmtDay(c.updatedAt)}</td>
                    <td className="r num">{c.messages.length}</td>
                    <td className="r num">{fmtNum(charCount(c))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
