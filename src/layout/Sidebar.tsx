import { Library, PanelLeftClose, PanelLeftOpen, Search, Settings, type LucideIcon } from 'lucide-react'
import type { BackendInfo, IndexState } from '../backend/types'
import type { Route } from '../app/routes'
import { Mark } from '../brand/Mark'
import { Kbd } from '../components/ui'
import { IndexStatus } from '../features/library/IndexStatus'
import { useIndicator } from '../styles/motion'
import './Sidebar.css'

interface Item {
  label: string
  icon: LucideIcon
  route: Route
  hint?: string
}

// Only pages that work are listed: Explore and Collections join when they exist.
const PRIMARY: Item[] = [
  { label: 'Search', icon: Search, route: { name: 'search' }, hint: 'Ctrl K' },
  { label: 'Library', icon: Library, route: { name: 'library', filter: 'all' } },
]
const SETTINGS: Item = { label: 'Settings', icon: Settings, route: { name: 'settings' }, hint: 'Ctrl ,' }

const RUNTIME: Record<BackendInfo['runtime'], [string, string]> = {
  tauri: ['Local only · offline', 'Nothing leaves this computer'],
  'dev-bridge': ['Dev bridge · local core', 'Browser UI talking to the real core on 127.0.0.1 (development only)'],
  browser: ['Browser preview · core off', 'No core running: file access, indexing and search are off'],
}

export function Sidebar({
  route,
  navigate,
  collapsed,
  onToggle,
  index,
  info,
}: {
  route: Route
  navigate: (r: Route) => void
  collapsed: boolean
  onToggle: () => void
  index: IndexState
  info: BackendInfo | null
}) {
  const link = (it: Item) => {
    const active = route.name === it.route.name
    const Icon = it.icon
    return (
      <li key={it.label}>
        <button
          className={`nav-item ${active ? 'is-active' : ''}`}
          aria-current={active ? 'page' : undefined}
          onClick={() => navigate(it.route)}
          title={collapsed ? `${it.label}${it.hint ? ` (${it.hint})` : ''}` : undefined}
        >
          <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
          <span className="nav-label">{it.label}</span>
          {it.hint && !collapsed && <Kbd>{it.hint}</Kbd>}
        </button>
      </li>
    )
  }
  const marker = useIndicator('.nav-item.is-active', route.name)
  const [runtime, runtimeTip] = RUNTIME[info?.runtime ?? 'browser']

  return (
    <nav className="sidebar" aria-label="Main">
      <span ref={marker} className="nav-marker" aria-hidden="true" />
      <div className="sidebar-top">
        <div className="brand">
          <Mark size={18} title="DeadDrop" />
          <span className="brand-name">DeadDrop</span>
        </div>
        <ul className="nav-list">{PRIMARY.map(link)}</ul>
      </div>
      <div className="sidebar-bottom">
        <IndexStatus state={index} compact={collapsed} />
        {!collapsed && (
          <p className={`runtime is-${info?.runtime ?? 'browser'}`} title={runtimeTip}>
            {runtime}
          </p>
        )}
        <ul className="nav-list">{link(SETTINGS)}</ul>
        <button className="nav-item collapse-btn" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title="Toggle sidebar (Ctrl B)">
          {collapsed ? <PanelLeftOpen size={16} strokeWidth={1.5} /> : <PanelLeftClose size={16} strokeWidth={1.5} />}
          <span className="nav-label">Collapse</span>
        </button>
      </div>
    </nav>
  )
}
