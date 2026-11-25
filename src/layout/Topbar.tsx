import { Lock, MonitorSmartphone } from 'lucide-react'
import type { ReactNode } from 'react'
import type { BackendInfo } from '../backend/types'
import './Topbar.css'

/** Window-top strip: where you are on the left, the privacy fact on the right. */
export function Topbar({ title, info, children }: { title: string; info: BackendInfo | null; children?: ReactNode }) {
  const runtime = info?.runtime ?? 'browser'
  const [label, tip] = {
    tauri: ['Local only · offline', 'Nothing leaves this computer'],
    'dev-bridge': ['Dev bridge · local Node core', 'Browser UI talking to the real core on 127.0.0.1 (development only)'],
    browser: ['Browser preview · desktop features off', 'No core running: file access, indexing and search are off'],
  }[runtime]
  return (
    <header className="topbar">
      <div className="topbar-title">{title}</div>
      {children}
      <div className={`topbar-status mono is-${runtime}`} title={tip}>
        {runtime === 'tauri' ? <Lock size={13} strokeWidth={1.75} /> : <MonitorSmartphone size={13} strokeWidth={1.75} />}
        <span>{label}</span>
      </div>
    </header>
  )
}
