import { useCallback, useEffect, useState } from 'react'

export type LibraryFilter = 'all' | 'documents' | 'images' | 'code' | 'recent'
export type Route = { name: 'search' } | { name: 'library'; filter: LibraryFilter } | { name: 'settings' } | { name: 'fixtures' }

const FILTERS: LibraryFilter[] = ['all', 'documents', 'images', 'code', 'recent']

export function parseHash(hash: string): Route {
  const [a, b] = hash.replace(/^#\/?/, '').split('/')
  if (a === 'library' && FILTERS.includes(b as LibraryFilter)) return { name: 'library', filter: b as LibraryFilter }
  if (a === 'settings') return { name: 'settings' }
  if (a === 'fixtures' && import.meta.env.DEV) return { name: 'fixtures' }
  return { name: 'search' }
}

export function toHash(r: Route): string {
  return r.name === 'library' ? `#/library/${r.filter}` : `#/${r.name}`
}

export function useRoute(): [Route, (r: Route) => void] {
  const [route, setRoute] = useState(() => parseHash(location.hash))
  useEffect(() => {
    const on = () => setRoute(parseHash(location.hash))
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  const navigate = useCallback((r: Route) => {
    if (toHash(r) !== location.hash) location.hash = toHash(r)
  }, [])
  return [route, navigate]
}

export const sameRoute = (a: Route, b: Route) => toHash(a) === toHash(b)
