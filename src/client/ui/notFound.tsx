import type { ReactNode } from 'react';
import { Link } from './bits';

export function NotFoundCard({ icon, title, line, to, label }: { icon: ReactNode; title: string; line?: string; to: string; label: string }) {
  return (
    <div className="page narrow center-page">
      <div className="panel empty" style={{ width: '100%', maxWidth: 460 }} data-testid="not-found">
        <span className="empty-ico">{icon}</span>
        <h3>{title}</h3>
        {line && <p>{line}</p>}
        <Link to={to} className="btn sm">{label}</Link>
      </div>
    </div>
  );
}
