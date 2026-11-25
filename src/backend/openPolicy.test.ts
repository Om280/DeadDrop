import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkOpen, OPENABLE_EXTENSIONS, openerScope } from './openPolicy'

describe('open policy (H1)', () => {
  it.each(['D:\\Study\\notes.pdf', 'D:\\x\\Report.DOCX', 'C:/a/b/shot.PNG', 'D:\\x\\data.csv', 'D:\\x\\README.Md', 'D:\\x\\photo.JpEg', '\\\\server\\share\\a.txt'])('allows %s', (p) => {
    expect(checkOpen(p)).toEqual({ ok: true })
  })

  it.each([
    ['python', 'D:\\code\\sorting.py'],
    ['javascript (WSH runs it)', 'D:\\code\\app.js'],
    ['upper-case script', 'D:\\code\\APP.JS'],
    ['typescript', 'D:\\code\\x.ts'],
    ['java', 'D:\\code\\Main.java'],
    ['c source', 'D:\\code\\x.c'],
    ['batch', 'D:\\x\\run.bat'],
    ['powershell', 'D:\\x\\run.ps1'],
    ['executable', 'D:\\x\\setup.exe'],
    ['shortcut', 'D:\\x\\link.lnk'],
    ['html', 'D:\\x\\page.html'],
    ['double extension', 'D:\\x\\invoice.pdf.js'],
    ['trailing dot', 'D:\\x\\evil.js.'],
    ['trailing dots and spaces', 'D:\\x\\evil.js .. '],
    ['alternate data stream', 'D:\\x\\notes.txt:payload.js'],
    ['ADS on an allowed type', 'D:\\x\\a.js:b.pdf'],
    ['no extension', 'D:\\x\\Makefile'],
    ['dotfile', 'D:\\x\\.pdf'],
    ['empty', ''],
    ['NUL byte', 'D:\\x\\a.pdf\0.js'],
  ])('blocks %s', (_, p) => {
    expect(checkOpen(p).ok).toBe(false)
  })

  it('rejects non-string input', () => {
    expect(checkOpen(undefined).ok).toBe(false)
    expect(checkOpen({ path: 'a.pdf' }).ok).toBe(false)
  })

  it('never allows a code family extension the indexer understands', () => {
    for (const code of ['py', 'js', 'jsx', 'ts', 'tsx', 'c', 'h', 'cpp', 'cc', 'hpp', 'java']) expect(OPENABLE_EXTENSIONS as readonly string[]).not.toContain(code)
  })

  it('the native Tauri opener scope matches this policy exactly (case-insensitive globs)', () => {
    const cap = JSON.parse(readFileSync(new URL('../../src-tauri/capabilities/default.json', import.meta.url), 'utf8'))
    const open = cap.permissions.find((p: { identifier?: string }) => p.identifier === 'opener:allow-open-path')
    expect(open.allow.map((a: { path: string }) => a.path)).toEqual(openerScope())
    expect(openerScope()[0]).toBe('**/*.[pP][dD][fF]')
    expect(cap.permissions).not.toContain('opener:default') // no blanket URL/path opening
  })
})
