import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { opendir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { FileFamily } from './types.ts'

const TYPES: Record<string, [FileFamily, string]> = {
  pdf: ['pdf', 'application/pdf'],
  docx: ['document', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  txt: ['text', 'text/plain'],
  md: ['text', 'text/markdown'],
  markdown: ['text', 'text/markdown'],
  csv: ['data', 'text/csv'],
  png: ['image', 'image/png'],
  jpg: ['image', 'image/jpeg'],
  jpeg: ['image', 'image/jpeg'],
  py: ['code', 'text/x-python'],
  js: ['code', 'text/javascript'],
  jsx: ['code', 'text/javascript'],
  ts: ['code', 'text/typescript'],
  tsx: ['code', 'text/typescript'],
  c: ['code', 'text/x-c'],
  h: ['code', 'text/x-c'],
  cpp: ['code', 'text/x-c++'],
  cc: ['code', 'text/x-c++'],
  hpp: ['code', 'text/x-c++'],
  java: ['code', 'text/x-java'],
}

export function fileType(path: string): { ext: string; family: FileFamily; mime: string } | null {
  const ext = extname(path).slice(1).toLowerCase()
  const t = TYPES[ext]
  return t ? { ext, family: t[0], mime: t[1] } : null
}

/** Directories that are never user content. Matched by exact name, case-insensitive. */
const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', '__pycache__', '.venv', 'venv', '$recycle.bin', 'system volume information', '.cache', 'target', 'dist', 'build'])

export const MAX_FILE_BYTES = 200 * 1024 * 1024

export interface FoundFile {
  path: string
  name: string
  size: number
  modifiedAt: number
  createdAt: number
}

export interface ScanIssue {
  path: string
  error: string
}

/** Simple glob for exclusions: `*` matches within a segment, `**` across segments. Case-insensitive. */
export function globToRegExp(glob: string): RegExp {
  const esc = glob.replace(/\\/g, '/').replace(/[.+^${}()|[\]]/g, '\\$&')
  // '**' is swapped for a placeholder (escaped '.' cannot occur unescaped in esc) before single '*' is expanded.
  const re = esc.replace(/\*\*\/?/g, '.DSTAR.').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\.DSTAR\./g, '.*')
  return new RegExp(`(^|/)${re}(/|$)`, 'i')
}

/**
 * Walks one folder. Never follows symlinks or junctions, skips hidden and tool directories,
 * and reports unreadable entries instead of silently skipping them. Anything at or below a reported
 * path is unknown, not absent: check `unreadBy(issues)` before treating a missing file as deleted.
 */
export async function* walk(root: string, exclusions: RegExp[] = [], issues: ScanIssue[] = []): AsyncGenerator<FoundFile> {
  const stack = [root]
  while (stack.length) {
    const dir = stack.pop()!
    // Opening and reading share one catch: a drive can also drop out partway through a listing.
    try {
      for await (const ent of await opendir(dir)) {
        const full = join(dir, ent.name)
        const rel = full.slice(root.length).replace(/\\/g, '/')
        if (exclusions.some((r) => r.test(rel))) continue
        if (ent.isSymbolicLink()) continue
        if (ent.isDirectory()) {
          if (ent.name.startsWith('.') || SKIP_DIRS.has(ent.name.toLowerCase())) continue
          stack.push(full)
        } else if (ent.isFile() && fileType(ent.name) && !ent.name.startsWith('~$')) {
          try {
            const s = await stat(full)
            yield { path: full, name: basename(full), size: s.size, modifiedAt: Math.floor(s.mtimeMs), createdAt: Math.floor(s.birthtimeMs) }
          } catch (e) {
            issues.push({ path: full, error: (e as NodeJS.ErrnoException).code ?? String(e) })
          }
        }
      }
    } catch (e) {
      issues.push({ path: dir, error: (e as NodeJS.ErrnoException).code ?? String(e) })
    }
  }
}

/**
 * Tests whether a path is covered by a scan issue (it, or a folder above it, could not be read).
 * Such a path missing from the scan proves nothing about whether the file still exists.
 */
export function unreadBy(issues: ScanIssue[]): (path: string) => boolean {
  const unread = new Set(issues.map((i) => i.path.toLowerCase()))
  return (path) => {
    for (let p = path.toLowerCase(); ; p = dirname(p)) {
      if (unread.has(p)) return true
      if (dirname(p) === p) return false
    }
  }
}

export function hashFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(path)
      .on('data', (d) => h.update(d))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')))
  })
}
