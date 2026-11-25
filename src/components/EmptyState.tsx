import type { ReactNode } from 'react'
import './EmptyState.css'

/** Typographic empty state: the situation in serif, the reason in plain text, then what to do. */
export function EmptyState({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="empty">
      <h2 className="empty-title">{title}</h2>
      <div className="empty-body">{children}</div>
      {actions && <div className="empty-actions">{actions}</div>}
    </div>
  )
}
