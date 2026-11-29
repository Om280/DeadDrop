import type { FileFamily } from '../backend/types'

const FAMILY_COLOR: Record<FileFamily, string> = {
  pdf: 'var(--color-file-pdf)',
  document: 'var(--color-file-doc)',
  text: 'var(--color-file-doc)',
  image: 'var(--color-file-image)',
  code: 'var(--color-file-code)',
  data: 'var(--color-file-data)',
  presentation: 'var(--color-file-doc)',
  audio: 'var(--color-file-data)',
  video: 'var(--color-file-image)',
  archive: 'var(--color-text-3)',
  other: 'var(--color-text-3)',
}

/** One outline for every file; the family shows only in the tag colour. Mirrors Figma "File Glyph". */
export function FileGlyph({ family, ext, size = 1 }: { family: FileFamily; ext: string; size?: number }) {
  const tag = ext.replace('.', '').slice(0, 4).toUpperCase() || '–' // no extension: a dash, not a blank page
  return (
    <svg width={24 * size} height={28 * size} viewBox="0 0 24 28" fill="none" aria-hidden="true" style={{ flex: 'none' }}>
      <path d="M3.5 1.5h11l6 6v19h-17z" stroke="var(--color-line-3)" />
      <path d="M14.5 1.5v6h6" stroke="var(--color-line-3)" />
      <text
        x="5"
        y="23"
        fill={FAMILY_COLOR[family]}
        fontFamily="var(--font-mono)"
        fontSize={tag.length > 3 ? 6 : 7}
        fontWeight={500}
        letterSpacing="0.03em"
      >
        {tag}
      </text>
    </svg>
  )
}

export function familyOf(ext: string): FileFamily {
  const e = ext.toLowerCase().replace('.', '')
  if (e === 'pdf') return 'pdf'
  if (['docx', 'doc', 'odt', 'rtf', 'pptx'].includes(e)) return 'document'
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff'].includes(e)) return 'image'
  if (['csv', 'tsv', 'xlsx', 'json'].includes(e)) return 'data'
  if (['py', 'js', 'jsx', 'ts', 'tsx', 'c', 'h', 'cpp', 'hpp', 'cc', 'java', 'rs', 'go'].includes(e)) return 'code'
  return 'text'
}
