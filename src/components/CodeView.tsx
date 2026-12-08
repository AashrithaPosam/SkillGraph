/** Minimal line-based highlighter for Markdown, YAML front matter and JSON. */
export function CodeView({ code, className }: { code: string; className?: string }) {
  const lines = code.split('\n');
  // Which lines sit inside YAML front matter (between a pair of '---').
  const front: boolean[] = [];
  let open = false;
  for (const line of lines) {
    if (line === '---') open = !open;
    front.push(open);
  }
  return (
    <pre className={`cv ${className ?? ''}`}>
      <code>
        {lines.map((line, i) => {
          if (line === '---') return <span key={i} className="cv-l cv-dim">{line}{'\n'}</span>;
          const yaml = front[i] && line.match(/^(\s*)([\w-]+):(.*)$/);
          if (yaml) {
            return (
              <span key={i} className="cv-l">
                {yaml[1]}<span className="cv-key">{yaml[2]}</span>:<span className="cv-val">{yaml[3]}</span>{'\n'}
              </span>
            );
          }
          const json = line.match(/^(\s*)("[^"]+")(:)(.*)$/);
          if (json) {
            return (
              <span key={i} className="cv-l">
                {json[1]}<span className="cv-key">{json[2]}</span>{json[3]}<span className="cv-val">{json[4]}</span>{'\n'}
              </span>
            );
          }
          if (/^#{1,6}\s/.test(line)) return <span key={i} className="cv-l cv-h">{line}{'\n'}</span>;
          if (/^\s*<!--/.test(line)) return <span key={i} className="cv-l cv-dim">{line}{'\n'}</span>;
          const list = line.match(/^(\s*)(-|\d+\.)(\s.*)$/);
          if (list) {
            return (
              <span key={i} className="cv-l">
                {list[1]}<span className="cv-mark">{list[2]}</span>{list[3]}{'\n'}
              </span>
            );
          }
          return <span key={i} className="cv-l">{line}{'\n'}</span>;
        })}
      </code>
    </pre>
  );
}
