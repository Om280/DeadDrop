import type { ButtonHTMLAttributes, ReactNode } from 'react'
import './ui.css'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost'
  size?: 'md' | 'sm'
  icon?: ReactNode
}

/** Mirrors Figma "Button": Primary is for the one action on a screen. */
export function Button({ variant = 'secondary', size = 'md', icon, className, children, ...rest }: ButtonProps) {
  return (
    <button className={`btn btn-${variant} btn-${size} ${className ?? ''}`} {...rest}>
      {icon}
      {children}
    </button>
  )
}

export function IconButton({ label, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button className={`icon-btn ${className ?? ''}`} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>
}

/**
 * Hover/focus tooltip. CSS-only so it costs nothing per row; the text is also the
 * element's accessible description.
 */
export function Tip({ text, children, side = 'top' }: { text: string; children: ReactNode; side?: 'top' | 'bottom' | 'left' }) {
  return (
    <span className={`tip tip-${side}`} data-tip={text}>
      {children}
    </span>
  )
}

/** value in 0..1; omit for indeterminate (only while work is actually running). */
export function Progress({ value, tone = 'signal', label }: { value?: number; tone?: 'signal' | 'amber' | 'green' | 'red'; label: string }) {
  const determinate = value !== undefined
  return (
    <div
      className={`progress progress-${tone} ${determinate ? '' : 'progress-indeterminate'}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={determinate ? Math.round(value * 100) : undefined}
    >
      <div className="progress-value" style={determinate ? { transform: `scaleX(${Math.min(1, Math.max(0, value))})` } : undefined} />
    </div>
  )
}

export function SectionLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="section-label">
      <h2 className="label">{children}</h2>
      {action}
    </div>
  )
}
