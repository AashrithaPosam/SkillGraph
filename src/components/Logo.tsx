import { Link } from 'react-router-dom';

export function LogoMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 18.5 12 5l7 13.5H5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" opacity="0.45" />
      <path d="M12 5v8.6M5 18.5l7-4.9 7 4.9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.45" />
      <circle cx="12" cy="5" r="2.5" fill="currentColor" />
      <circle cx="5" cy="18.5" r="2.5" fill="currentColor" />
      <circle cx="19" cy="18.5" r="2.5" fill="currentColor" />
      <circle cx="12" cy="13.6" r="2.1" fill="var(--accent)" />
    </svg>
  );
}

export function Logo({ to = '/' }: { to?: string }) {
  return (
    <Link to={to} className="logo" aria-label="SkillGraph home">
      <LogoMark />
      <span>skillgraph</span>
    </Link>
  );
}
