import { Clock, Code, FileText, Files, Image, PanelLeftClose, PanelLeftOpen, Search, Settings, type LucideIcon } from 'lucide-react'
import type { IndexState } from '../backend/types'
import { sameRoute, type Route } from '../app/routes'
import { Mark } from '../brand/Mark'
import { Kbd } from '../components/ui'
import { IndexStatus } from '../features/library/IndexStatus'
import './Sidebar.css'

interface Item {
  label: string
  icon: LucideIcon
  route: Route
  hint?: string
}

const SEARCH: Item = { label: 'Search', icon: Search, route: { name: 'search' }, hint: 'Ctrl K' }
const LIBRARY: Item[] = [
  { label: 'All files', icon: Files, route: { name: 'library', filter: 'all' } },
  { label: 'Documents', icon: FileText, route: { name: 'library', filter: 'documents' } },
  { label: 'Images', icon: Image, route: { name: 'library', filter: 'images' } },
  { label: 'Code', icon: Code, route: { name: 'library', filter: 'code' } },
  { label: 'Recent', icon: Clock, route: { name: 'library', filter: 'recent' } },
]
const SETTINGS: Item = { label: 'Settings', icon: Settings, route: { name: 'settings' }, hint: 'Ctrl ,' }

export function Sidebar({
  route,
  navigate,
  collapsed,
  onToggle,
  index,
}: {
  route: Route
  navigate: (r: Route) => void
  collapsed: boolean
  onToggle: () => void
  index: IndexState
}) {
  const link = (it: Item) => {
    const active = sameRoute(route, it.route)
    const Icon = it.icon
    return (
      <li key={it.label}>
        <button
          className={`nav-item ${active ? 'is-active' : ''}`}
          aria-current={active ? 'page' : undefined}
          onClick={() => navigate(it.route)}
          title={collapsed ? it.label : undefined}
        >
          <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
          <span className="nav-label">{it.label}</span>
          {it.hint && !collapsed && <Kbd>{it.hint}</Kbd>}
        </button>
      </li>
    )
  }

  return (
    <nav className="sidebar" aria-label="Main">
      <div className="sidebar-top">
        <div className="brand">
          <Mark size={18} title="DeadDrop" />
          <span className="brand-name">DeadDrop</span>
        </div>
        <ul className="nav-list">{link(SEARCH)}</ul>
        <h2 className="label nav-section">Library</h2>
        <ul className="nav-list">{LIBRARY.map(link)}</ul>
      </div>
      <div className="sidebar-bottom">
        <IndexStatus state={index} compact={collapsed} />
        <ul className="nav-list">{link(SETTINGS)}</ul>
        <button className="nav-item collapse-btn" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title="Toggle sidebar (Ctrl B)">
          {collapsed ? <PanelLeftOpen size={16} strokeWidth={1.75} /> : <PanelLeftClose size={16} strokeWidth={1.75} />}
          <span className="nav-label">Collapse</span>
        </button>
      </div>
    </nav>
  )
}
