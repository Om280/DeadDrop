import { X } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { FileTypeLabel } from '../../components/editorial'
import { IconButton } from '../../components/ui'
import { DUR, useLeave } from '../../styles/motion'
import './PreviewPanel.css'

/** The panel beside a list: a folio with the file type, the masthead rule, the name in serif, its actions. It stays
 *  mounted while its file changes; children that replace each other carry a key and fade in. */
export function Pane({
  id,
  label,
  ext,
  name,
  closeLabel,
  onClose,
  titleRef,
  actions,
  className = '',
  children,
}: {
  id: string
  label: string
  ext: string
  name: string
  closeLabel: string
  onClose: () => void
  titleRef?: Ref<HTMLHeadingElement>
  actions: ReactNode
  className?: string
  children: ReactNode
}) {
  const ref = useLeave<HTMLElement>('translateX(16px)', DUR.slow, true) // it came in over DUR.slow
  return (
    <aside ref={ref} className={`preview ${className}`} aria-label={label}>
      <header className="preview-head">
        <div className="preview-folio">
          <span className="preview-type" aria-hidden="true">
            <FileTypeLabel ext={ext} />
          </span>
          <IconButton label={closeLabel} onClick={onClose}>
            <X />
          </IconButton>
        </div>
        <h2 ref={titleRef} tabIndex={-1} className={name.length > 44 ? 'is-long' : undefined}>
          <span key={id} className="preview-swap">
            {name}
          </span>
        </h2>
        <div className="preview-actions">{actions}</div>
      </header>
      {children}
    </aside>
  )
}
