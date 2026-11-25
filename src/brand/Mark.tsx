/**
 * The DeadDrop mark: four crop marks frame an archive; the signal square is the
 * file, found at its coordinates. Same geometry as the Figma "DeadDrop mark".
 */
export function Mark({ size = 18, ink = 'var(--color-text-1)', title }: { size?: number; ink?: string; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5" stroke={ink} strokeWidth={1.75} strokeLinecap="square" />
      <rect x="13" y="13" width="5" height="5" fill="var(--color-signal)" />
    </svg>
  )
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <Mark size={18} />
      <span className="wordmark-text">DeadDrop</span>
    </span>
  )
}
