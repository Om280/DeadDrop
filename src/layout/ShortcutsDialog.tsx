import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { IconButton, Kbd } from '../components/ui'
import { SHORTCUTS } from '../lib/shortcuts'
import './ShortcutsDialog.css'

/** Modal list of shortcuts. The native dialog keeps focus inside, closes on Esc and restores focus. */
export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal?.()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog ref={ref} className="shortcuts" aria-labelledby="shortcuts-title" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <header className="shortcuts-head">
        <h2 id="shortcuts-title" className="t-heading">
          Keyboard
        </h2>
        <IconButton label="Close" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      <dl className="shortcuts-list">
        {SHORTCUTS.map(([k, what]) => (
          <div key={k}>
            <dt>
              <Kbd>{k}</Kbd>
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </dialog>
  )
}
