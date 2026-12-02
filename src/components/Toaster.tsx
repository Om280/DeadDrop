import { Check, TriangleAlert, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { DUR, useLeave } from '../styles/motion'
import { IconButton } from './ui'
import './Toaster.css'
import { dismiss, listeners, toasts, type Toast } from './toastStore'

export function Toaster() {
  const [list, setList] = useState(toasts)
  useEffect(() => {
    listeners.add(setList)
    return () => {
      listeners.delete(setList)
    }
  }, [])
  return (
    <ol className="toaster" aria-live="polite">
      {list.map((t) => (
        <ToastItem key={t.id} t={t} />
      ))}
    </ol>
  )
}

function ToastItem({ t }: { t: Toast }) {
  const ref = useLeave<HTMLLIElement>('translateY(6px)', DUR.slow)
  return (
    <li ref={ref} className={`toast toast-${t.tone}`}>
      {t.tone === 'ok' ? <Check className="toast-mark" aria-hidden="true" /> : <TriangleAlert className="toast-mark" aria-hidden="true" />}
      <div className="toast-text">
        <p className="toast-title">{t.title}</p>
        {t.body && <p className="toast-body">{t.body}</p>}
      </div>
      <IconButton label="Dismiss" onClick={() => dismiss(t.id)}>
        <X />
      </IconButton>
    </li>
  )
}
