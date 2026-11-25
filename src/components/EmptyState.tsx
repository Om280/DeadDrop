import type { ReactNode } from 'react'
import { Mark } from '../brand/Mark'
import './EmptyState.css'

/**
 * The archive before anything is filed: a field of coordinates with one marker.
 * `mark` moves the marker so different empty states don't look identical.
 */
export function CoordinateField({ mark = [7, 3] as [number, number] }: { mark?: [number, number] }) {
  const cols = 12
  const rows = 6
  const step = 20
  const [mx, my] = mark
  return (
    <svg className="coord-field" width={cols * step} height={rows * step} viewBox={`0 0 ${cols * step} ${rows * step}`} overflow="visible" aria-hidden="true">
      {Array.from({ length: rows * cols }, (_, i) => {
        const x = i % cols
        const y = Math.floor(i / cols)
        if (x === mx && y === my) return null
        return <circle key={i} cx={6 + x * step} cy={6 + y * step} r={1} fill="var(--color-line-3)" />
      })}
      <g transform={`translate(${6 + mx * step - 13} ${6 + my * step - 13})`}>
        <Mark size={26} ink="var(--color-text-3)" />
      </g>
      <text x={6 + mx * step + 20} y={6 + my * step + 18} fill="var(--color-text-4)" fontFamily="var(--font-mono)" fontSize={10}>
        {`x ${String(mx).padStart(2, '0')}  y ${String(my).padStart(2, '0')}`}
      </text>
    </svg>
  )
}

export function EmptyState({
  title,
  children,
  actions,
  mark,
}: {
  title: string
  children: ReactNode
  actions?: ReactNode
  mark?: [number, number]
}) {
  return (
    <div className="empty">
      <CoordinateField mark={mark} />
      <div className="empty-text">
        <h2 className="empty-title">{title}</h2>
        <div className="empty-body">{children}</div>
      </div>
      {actions && <div className="empty-actions">{actions}</div>}
    </div>
  )
}
