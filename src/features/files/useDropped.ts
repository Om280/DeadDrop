import { useCallback, useEffect, useRef, useState } from 'react'
import { cancelDropped, findDropped, pickFiles, watchFileDrops } from '../../backend'
import type { DroppedResult, FileResult } from '../../backend/types'

export interface Dropped {
  names: string[]
  /** null while the files are being compared. */
  result: DroppedResult | null
  error?: string
}

const MAX = 10
export const nameOf = (path: string) => path.split(/[\\/]/).pop() || path

/** Search with files from anywhere. Only the newest request is shown; `onStart` runs before the list it replaces goes away. */
export function useDropped(onStart: () => void) {
  const [dropped, setDropped] = useState<Dropped | null>(null)
  const [over, setOver] = useState(false)
  const run = useRef(0)
  const busy = useRef(false)
  const start = useRef(onStart)
  useEffect(() => {
    start.current = onStart
  })

  const search = useCallback(async (paths: string[]) => {
    if (!paths.length) return
    const id = ++run.current
    const taken = paths.slice(0, MAX)
    const names = paths.map(nameOf)
    busy.current = true
    start.current()
    setDropped({ names, result: null })
    try {
      const result = await findDropped(taken)
      if (run.current !== id) return
      const left = names.slice(MAX).map((name) => ({ name, problem: `Only ${MAX} files at a time` }))
      setDropped({ names, result: { ...result, sources: [...result.sources, ...left] } })
    } catch (e) {
      if (run.current === id) setDropped({ names, result: null, error: (e as Error).message })
    } finally {
      if (run.current === id) busy.current = false
    }
  }, [])

  /** Back to ordinary search; work still running is told to stop. */
  const clear = useCallback(() => {
    run.current++
    if (busy.current) void cancelDropped()
    busy.current = false
    setDropped(null)
  }, [])

  useEffect(
    () =>
      watchFileDrops((e) => {
        setOver(e.type === 'over')
        if (e.type === 'drop') void search(e.paths)
      }),
    [search],
  )
  useEffect(() => () => void (busy.current && cancelDropped()), [])

  const choose = useCallback(async () => void search(await pickFiles()), [search])
  return { dropped, over, choose, clear }
}

/** Results as list rows; a text match shows the passage that is closest. */
export function droppedRows(r: DroppedResult): { files: FileResult[]; pictures: FileResult[] } {
  const files = r.files.map(({ file, pairs }) => ({ ...file, ...(pairs[0] ? { snippet: { text: pairs[0].target.text, highlights: [] as [number, number][], page: pairs[0].target.page } } : {}) }))
  const listed = new Set(files.map((f) => f.documentId))
  return { files, pictures: r.pictures.filter((f) => !listed.has(f.documentId)) }
}
