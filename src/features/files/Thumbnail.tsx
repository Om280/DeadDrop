import { useEffect, useRef, useState } from 'react'
import { thumbnail } from '../../backend'
import type { SourceImage } from '../../backend/types'

const KEEP = 200
const loaded = new Map<string, Promise<SourceImage>>() // a list that is scrolled, regrouped or typed over asks once per file

function load(uid: string, version: number) {
  const key = `${uid}:${version}`
  let p = loaded.get(key)
  if (!p) {
    p = thumbnail(uid)
    p.catch(() => loaded.delete(key)) // a failure may pass: ask again next time
    loaded.set(key, p)
    if (loaded.size > KEEP) loaded.delete(loaded.keys().next().value!)
  }
  return p
}

/** A small picture of an image file, in a box of the same size before and after it loads. The file's name is the label, so it is hidden from assistive technology. */
export function Thumbnail({ uid, version }: { uid: string; version: number }) {
  const box = useRef<HTMLSpanElement>(null)
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined') // without an observer, load at once
  const [image, setImage] = useState<SourceImage | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (near || !box.current) return
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setNear(true), { rootMargin: '240px' })
    io.observe(box.current)
    return () => io.disconnect()
  }, [near])
  useEffect(() => {
    if (!near) return
    let gone = false
    load(uid, version).then(
      (r) => !gone && setImage(r),
      () => !gone && setFailed(true), // the row reads without it; no empty box is left behind
    )
    return () => {
      gone = true
    }
  }, [near, uid, version])
  if (failed) return null
  return (
    <span ref={box} className="fs-thumb" aria-hidden="true">
      {image && <img alt="" width={image.width} height={image.height} src={`data:image/jpeg;base64,${image.data}`} />}
    </span>
  )
}
