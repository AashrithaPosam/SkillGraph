import { Check, CloudUpload, Copy, Download, FileText, Inbox, Loader2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CodeView } from '../components/CodeView';
import { Empty, PageHeader } from '../components/ui';
import { buildFiles, download, zipFiles } from '../lib/files';
import { saveNow, useWorkspace, workspaceLink } from '../lib/store';
import { fmtDay } from '../lib/usage';

export default function ExportPage() {
  const ws = useWorkspace();
  const files = useMemo(() => buildFiles(ws.items, ws.graph), [ws.items, ws.graph]);
  const [active, setActive] = useState(0);
  const [copied, setCopied] = useState(false);
  const accepted = ws.items.filter((i) => i.decision === 'accepted');
  const link = workspaceLink(ws.id);

  if (!accepted.length) {
    return (
      <div className="page">
        <PageHeader kicker="Step 5 · Export" title="Export" />
        <Empty icon={<Inbox size={20} />} title="No accepted items yet" to="/app/review" cta="Go to Review">
          Accept items in Review; they become SKILL.md files and lines in AGENTS.md.
        </Empty>
      </div>
    );
  }

  const file = files[Math.min(active, files.length - 1)];
  const skills = files.filter((f) => f.path.endsWith('SKILL.md')).length;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      /* clipboard blocked */
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="page page-wide">
      <PageHeader
        kicker="Step 5 · Export"
        title={`${skills} skill${skills === 1 ? '' : 's'} · ${accepted.length} accepted items`}
        sub="Unzip into your project root. Claude Code loads .claude/skills; Codex, Cursor and other agents read AGENTS.md; CLAUDE.md imports it."
        actions={
          <button className="btn btn-primary" onClick={() => download('skillgraph.zip', zipFiles(files), 'application/zip')}>
            <Download size={13} /> Download all (.zip)
          </button>
        }
      />

      <section className="save-card">
        <div>
          <div className="mono-label">Saved workspace</div>
          <p>
            {ws.saveState === 'saved' && ws.savedAt
              ? `Skill files saved ${fmtDay(ws.savedAt)}. Open them from any device with this link. No account or personal details are stored, and your conversations are not uploaded.`
              : ws.saveState === 'unavailable'
                ? 'Server storage is not configured, so files are kept in this browser only. Download the zip to keep them.'
                : ws.saveState === 'error'
                  ? `Could not save: ${ws.saveError}`
                  : 'Saving keeps your skill files under an anonymous link. Your conversations are never uploaded.'}
          </p>
          <div className="save-link">
            <code>{link}</code>
            <button className="btn btn-ghost btn-sm" onClick={copyLink}>
              {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
        </div>
        <button className="btn btn-ghost" onClick={() => void saveNow()} disabled={ws.saveState === 'saving'}>
          {ws.saveState === 'saving' ? <Loader2 size={13} className="spin" /> : <CloudUpload size={13} />} Save now
        </button>
      </section>

      <div className="files">
        <ul className="file-list">
          {files.map((f, i) => (
            <li key={f.path}>
              <button className={i === active ? 'on' : ''} onClick={() => setActive(i)}>
                <FileText size={13} />
                <span>{f.path}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="file-view">
          <div className="file-bar">
            <code>{file.path}</code>
            <button className="btn btn-ghost btn-sm" onClick={() => download(file.path.split('/').pop()!, file.content, file.path.endsWith('.json') ? 'application/json' : 'text/markdown')}>
              <Download size={12} /> Download
            </button>
          </div>
          <CodeView code={file.content.length > 60000 ? `${file.content.slice(0, 60000)}\n… (truncated in preview; download for the full file)` : file.content} className="code-dark" />
        </div>
      </div>
    </div>
  );
}
