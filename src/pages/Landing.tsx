import { ArrowRight, BookOpen, FileCode2, Lock, Network, ShieldCheck, Sparkles, CircleCheck, UserX } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { MAX_CONVERSATIONS } from '../lib/parse';
import { ENGINE_LABEL, STAGES } from '../lib/store';
import '../styles/landing.css';

const OUTPUTS = [
  {
    icon: FileCode2,
    file: '.claude/skills/*/SKILL.md',
    title: 'Procedures become skills',
    text: 'How you debug, release or review, written as step-by-step Agent Skills that Claude Code loads on demand.',
  },
  {
    icon: BookOpen,
    file: 'AGENTS.md',
    title: 'Preferences and context',
    text: 'The tools you prefer, the rules you repeat and the facts about your systems, in one file every coding agent reads.',
  },
  {
    icon: Network,
    file: 'graph.json',
    title: 'A knowledge graph that keeps time',
    text: 'Entities and facts from your chats. When you change your mind, the old fact expires instead of conflicting.',
  },
];

const PRIVACY = [
  { icon: Lock, title: 'Scrubbed on your device', text: 'API keys, passwords, emails, phone and card numbers are removed in the browser before any text is sent.' },
  { icon: UserX, title: 'No login, no profile', text: 'You get an anonymous workspace link. No name, email or account is ever stored.' },
  { icon: ShieldCheck, title: 'Chats are not uploaded', text: 'Only the generated skill files are saved. Your conversations stay in your browser.' },
  { icon: CircleCheck, title: 'You approve everything', text: 'Nothing is exported until you accept it, and every item shows the quotes it came from.' },
];

const FAQ = [
  { q: 'Which exports work?', a: 'ChatGPT and Claude data exports (.zip or conversations.json), Claude Code session files (.jsonl), and saved chats as PDF, .txt or .md.' },
  { q: 'How much can I upload?', a: `Up to ${MAX_CONVERSATIONS} conversations per run, so the model reads every one of them in full. You choose which ones.` },
  { q: 'Which model is used?', a: 'DeepSeek deepseek-flash: fast mode reads conversations, thinking mode merges items and writes skills. Repeated prompt prefixes are cached automatically.' },
  { q: 'Can I see what happens to my data?', a: 'Yes. Every stage shows its real output, and you can open it or download it as JSON.' },
];

export default function Landing() {
  useEffect(() => {
    document.title = 'SkillGraph — Turn AI conversations into agent skills';
  }, []);

  return (
    <div className="lp">
      <header className="lp-nav">
        <Logo />
        <nav>
          <a href="#how">How it works</a>
          <a href="#privacy">Privacy</a>
          <a href="#faq">FAQ</a>
        </nav>
        <Link to="/app" className="btn btn-dark btn-sm">Open app</Link>
      </header>

      <section className="lp-hero">
        <span className="lp-kicker"><Sparkles size={12} /> No login · Your data stays yours</span>
        <h1>
          Your AI conversations already know how you work. <em>Turn them into skills.</em>
        </h1>
        <p>
          SkillGraph reads your ChatGPT, Claude and Claude Code history, finds the procedures, preferences and facts you keep repeating, and
          writes them as SKILL.md and AGENTS.md files any agent can load.
        </p>
        <div className="lp-ctas">
          <Link to="/app" className="btn btn-primary btn-lg">
            Start with your export <ArrowRight size={14} />
          </Link>
          <a href="#how" className="btn btn-ghost btn-lg">How it works</a>
        </div>

        <figure className="lp-flow" aria-label="From exports to skill files">
          <div className="lp-flow-col">
            <span className="mono-label">You upload</span>
            <div className="lp-file">conversations.json <i>ChatGPT</i></div>
            <div className="lp-file">conversations.json <i>Claude</i></div>
            <div className="lp-file">session.jsonl <i>Claude Code</i></div>
          </div>
          <div className="lp-flow-mid">
            {STAGES.map((s, i) => (
              <div key={s.id} className={`lp-flow-stage eng-${s.engine}`}>
                <span className="num">{i + 1}</span>
                {s.name}
              </div>
            ))}
          </div>
          <div className="lp-flow-col">
            <span className="mono-label">Your agents get</span>
            <div className="lp-file out">SKILL.md <i>per procedure</i></div>
            <div className="lp-file out">AGENTS.md <i>preferences + context</i></div>
            <div className="lp-file out">graph.json <i>knowledge graph</i></div>
          </div>
        </figure>
      </section>

      <section className="lp-sec">
        <div className="lp-sec-head">
          <span className="mono-label">What you get</span>
          <h2>Three outputs, all traceable to your own words.</h2>
        </div>
        <div className="lp-cards">
          {OUTPUTS.map((o) => (
            <article key={o.title} className="lp-card">
              <o.icon size={18} />
              <code>{o.file}</code>
              <h3>{o.title}</h3>
              <p>{o.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="lp-sec" id="how">
        <div className="lp-sec-head">
          <span className="mono-label">How it works</span>
          <h2>Seven stages. You can open the output of every one.</h2>
          <p>Cheap, fast passes read everything; the thinking model only sees what survives. Nothing is hidden.</p>
        </div>
        <ol className="lp-stages">
          {STAGES.map((s, i) => (
            <li key={s.id}>
              <span className="lp-stage-n num">{String(i + 1).padStart(2, '0')}</span>
              <div>
                <div className="lp-stage-head">
                  <h3>{s.name}</h3>
                  <span className={`eng eng-${s.engine}`}>{ENGINE_LABEL[s.engine]}</span>
                </div>
                <p>{s.what}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="lp-sec" id="privacy">
        <div className="lp-sec-head">
          <span className="mono-label">Privacy</span>
          <h2>Private by design, not by promise.</h2>
        </div>
        <div className="lp-privacy">
          {PRIVACY.map((p) => (
            <div key={p.title}>
              <p.icon size={16} />
              <h3>{p.title}</h3>
              <p>{p.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="lp-sec" id="faq">
        <div className="lp-sec-head">
          <span className="mono-label">FAQ</span>
          <h2>Questions</h2>
        </div>
        <div className="lp-faq">
          {FAQ.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="lp-final">
        <h2>Stop re-explaining yourself to every new agent.</h2>
        <Link to="/app" className="btn btn-primary btn-lg">
          Start now <ArrowRight size={14} />
        </Link>
      </section>

      <footer className="lp-foot">
        <Logo />
        <span>Built with DeepSeek · No account required</span>
      </footer>
    </div>
  );
}
