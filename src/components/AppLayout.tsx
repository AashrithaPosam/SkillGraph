import { ArrowLeft, Check, CloudOff, FileInput, Inbox, Loader2, Menu, Network, Plus, Send, Workflow, X } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { newWorkspace, useWorkspace } from '../lib/store';
import { Logo } from './Logo';
import '../styles/app.css';

function SaveStatus() {
  const ws = useWorkspace();
  if (ws.saveState === 'saving') return <span className="ap-save"><Loader2 size={12} className="spin" /> Saving…</span>;
  if (ws.saveState === 'saved') return <span className="ap-save ok"><Check size={12} /> Skill files saved</span>;
  if (ws.saveState === 'error' || ws.saveState === 'unavailable')
    return <span className="ap-save warn" title={ws.saveError}><CloudOff size={12} /> Saved in this browser only</span>;
  return <span className="ap-save">Not saved yet</span>;
}

export default function AppLayout() {
  const ws = useWorkspace();
  const [open, setOpen] = useState(false);
  const st = ws.stages;
  const pending = ws.items.filter((i) => i.decision === 'pending').length;
  const accepted = ws.items.filter((i) => i.decision === 'accepted').length;
  const processed = st.graph.status === 'done' || ws.restored;

  const steps = [
    { to: '/app', end: true, label: 'Import', icon: FileInput, complete: st.parse.status === 'done' || ws.conversations.length > 0 },
    { to: '/app/process', label: 'Process', icon: Workflow, complete: st.graph.status === 'done', running: ws.running },
    { to: '/app/review', label: 'Review', icon: Inbox, complete: processed && ws.items.length > 0 && pending === 0, badge: processed ? pending : 0 },
    { to: '/app/graph', label: 'Knowledge graph', icon: Network, complete: !!ws.graph },
    { to: '/app/export', label: 'Export', icon: Send, complete: accepted > 0 && ws.saveState === 'saved' },
  ];

  return (
    <div className={`ap ${open ? 'nav-open' : ''}`}>
      <aside className="ap-side">
        <div className="ap-side-top">
          <Logo to="/" />
          <button className="ap-menu" onClick={() => setOpen((o) => !o)} aria-label={open ? 'Close navigation' : 'Open navigation'}>
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>

        <div className="ap-side-body">
          <div className="ap-ws">
            <div className="mono-label">Workspace</div>
            <code className="ap-ws-id">{ws.loaded ? ws.id.slice(0, 8) : '…'}</code>
            <SaveStatus />
          </div>

          <nav className="ap-nav" aria-label="Workspace">
            {steps.map((s, i) => (
              <NavLink key={s.to} to={s.to} end={s.end} onClick={() => setOpen(false)} className={({ isActive }) => `ap-link ${isActive ? 'on' : ''}`}>
                <span className={`ap-step ${s.complete ? 'done' : ''} ${s.running ? 'running' : ''}`}>
                  {s.complete ? <Check size={11} strokeWidth={3} /> : i + 1}
                </span>
                <s.icon size={15} className="ap-link-icon" />
                <span className="ap-link-label">{s.label}</span>
                {s.badge ? <span className="ap-badge">{s.badge}</span> : null}
              </NavLink>
            ))}
          </nav>

          <div className="ap-side-note">
            No login. Your chats stay in this browser; only the generated skill files are saved to your workspace link.
          </div>

          <div className="ap-side-foot">
            <button
              className="ap-foot-btn"
              disabled={ws.running}
              onClick={() => {
                if (window.confirm('Start a new, empty workspace? The current one stays reachable through its link.')) newWorkspace();
              }}
            >
              <Plus size={13} /> New workspace
            </button>
            <Link to="/" className="ap-foot-btn">
              <ArrowLeft size={13} /> Site
            </Link>
          </div>
        </div>
      </aside>

      <main className="ap-main">{ws.loaded ? <Outlet /> : <div className="page"><Loader2 className="spin" size={18} /></div>}</main>
    </div>
  );
}
