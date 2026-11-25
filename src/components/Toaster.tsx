import { useEffect, useState } from 'react'
import './Toaster.css'
import { dismiss, listeners, toasts } from './toastStore'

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
        <li key={t.id} className={`toast toast-${t.tone}`}>
          <span className="toast-dot" aria-hidden="true" />
          <div className="toast-text">
            <p className="toast-title">{t.title}</p>
            {t.body && <p className="toast-body">{t.body}</p>}
          </div>
          <button className="toast-close" onClick={() => dismiss(t.id)} aria-label="Dismiss">
            ×
          </button>
        </li>
      ))}
    </ol>
  )
}
