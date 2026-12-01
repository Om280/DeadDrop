import { useEffect, useRef, useState } from 'react'
import { copyPath } from './fileSearch'

/** Copies a path and says so for a moment on the control itself; the toast announces it. */
export function useCopied(path: string) {
  const [done, setDone] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    if (!(await copyPath(path))) return
    setDone(path)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setDone(null), 1600)
  }
  return [done === path, copy] as const
}
