import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { getBackendInfo, onCoreHealth } from '../backend'
import { toast } from '../components/toastStore'
import type { BackendInfo } from '../backend/types'
import { Toaster } from '../components/Toaster'
import { refreshStatus, useIndexState, useStatusPolling } from '../features/library/folders'
import { LibraryView } from '../features/library/LibraryView'
import { FOCUS_SEARCH_EVENT } from '../features/search/SearchField'
import { SearchWorkspace } from '../features/search/SearchWorkspace'
import { SettingsView } from '../features/settings/SettingsView'
import { ShortcutsDialog } from '../layout/ShortcutsDialog'
import { Sidebar } from '../layout/Sidebar'
import { DUR, glide } from '../styles/motion'
import { useRoute } from './routes'
import './App.css'

const Fixtures = import.meta.env.DEV ? lazy(() => import('../dev/Fixtures')) : null

const NARROW = '(max-width: 1099px)'

export function App() {
  const [route, navigate] = useRoute()
  const [info, setInfo] = useState<BackendInfo | null>(null)
  const [collapsed, setCollapsed] = useState(() => matchMedia(NARROW).matches)
  const [keysOpen, setKeysOpen] = useState(false)
  useStatusPolling(info !== null && info.runtime !== 'browser')
  const index = useIndexState()

  // Tell the user when the desktop core crashes, restarts or gives up.
  useEffect(
    () =>
      onCoreHealth((h, detail) => {
        if (h === 'restarting') toast({ tone: 'warn', title: 'Search core restarting', body: detail })
        if (h === 'failed' && detail !== 'stopped') toast({ tone: 'error', title: 'Search core stopped', body: detail })
        if (h === 'ready') void refreshStatus()
      }),
    [],
  )

  useEffect(() => {
    getBackendInfo().then(setInfo, (e) => {
      console.error('backend_info failed', e)
      setInfo({ runtime: 'browser', version: null, indexer: 'unavailable', search: 'unavailable' })
    })
  }, [])

  // Collapse automatically when the window gets narrow; the user can still toggle.
  useEffect(() => {
    const mq = matchMedia(NARROW)
    const on = () => setCollapsed(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))
      if (e.key === '?' && !e.ctrlKey && !e.altKey && !typing) {
        e.preventDefault()
        setKeysOpen(true)
        return
      }
      if (!e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'k') {
        e.preventDefault()
        navigate({ name: 'search' })
        // After a route change the field mounts on the next frame.
        requestAnimationFrame(() => dispatchEvent(new Event(FOCUS_SEARCH_EVENT)))
      } else if (k === 'b') {
        e.preventDefault()
        setCollapsed((c) => !c)
      } else if (k === ',') {
        e.preventDefault()
        navigate({ name: 'settings' })
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [navigate])

  // The sidebar changes width at once; only the content plane slides, over it.
  const mainRef = useRef<HTMLElement>(null)
  const left = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = mainRef.current!
    const { x, y, width, height } = el.getBoundingClientRect()
    if (left.current !== null && left.current !== el.offsetLeft) {
      const opening = el.offsetLeft > left.current
      const slide = glide(el, { x: x + left.current - el.offsetLeft, y, width, height }, DUR.slow)
      // While it slides in from the left, the planes in it reach past the right edge.
      el.classList.toggle('is-sliding', opening && !!slide)
      if (slide) slide.onfinish = () => el.classList.remove('is-sliding')
    }
    left.current = el.offsetLeft
  }, [collapsed])

  return (
    <div className={`app ${collapsed ? 'is-collapsed' : ''}`}>
      <Sidebar route={route} navigate={navigate} collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} index={index} info={info} />
      <main ref={mainRef} className="main">
        <div className="view" key={route.name === 'library' ? 'library' : route.name}>
          {route.name === 'search' && <SearchWorkspace info={info} />}
          {route.name === 'library' && <LibraryView filter={route.filter} />}
          {route.name === 'settings' && <SettingsView info={info} />}
          {route.name === 'fixtures' && Fixtures && (
            <Suspense fallback={null}>
              <Fixtures />
            </Suspense>
          )}
        </div>
      </main>
      <Toaster />
      <ShortcutsDialog open={keysOpen} onClose={() => setKeysOpen(false)} />
    </div>
  )
}
