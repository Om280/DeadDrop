/**
 * Builds the core payload that ships inside the Windows installer, and measures it.
 *   node core/scripts/stage.ts [outDir=src-tauri/core-bundle]
 *
 * Copies core/src and only the packages npm reports as runtime dependencies (so stale leftovers
 * in node_modules never ship), dereferencing the local stubs, then prunes files the Windows x64
 * text pipeline never loads. Every prune rule is checked by running the smoke test against the
 * staged copy (CI does this; see .github/workflows/windows.yml).
 */
import { execSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const core = resolve(import.meta.dirname, '..')
const out = resolve(process.argv[2] ?? join(core, '..', 'src-tauri', 'core-bundle'))

/** Paths (relative to node_modules, '/' separators) that are never loaded on Windows x64 for text. */
const PRUNE: RegExp[] = [
  /^onnxruntime-node\/bin\/napi-v\d+\/(linux|darwin)(\/|$)/, // other operating systems
  /^onnxruntime-node\/bin\/napi-v\d+\/win32\/arm64(\/|$)/, // other CPU architecture
  /^onnxruntime-node\/bin\/napi-v\d+\/win32\/x64\/DirectML\.dll$/, // unused GPU provider; dxcompiler and dxil serve WebGPU, which visual search uses
  /^@napi-rs\/canvas-(?!win32-x64-msvc)/, // image decoding for other platforms
  /^@node-llama-cpp\/(win-arm64|win-x64-cuda|win-x64-cuda-ext|linux-.*|mac-.*)(\/|$)/, // llama.cpp builds for other platforms and CUDA; Windows x64 ships CPU + Vulkan
  // llama.cpp sources, for building from source (build: 'never'). The rest of llama/ is read at run time: keep it.
  /^node-llama-cpp\/(llama\/(gitRelease\.bundle|llama\.cpp)|templates)(\/|$)/,
  /^pdfjs-dist\/(build|web|types|image_decoders)(\/|$)/, // non-legacy and viewer builds; Node uses legacy/build
  /^@huggingface\/transformers\/dist\/(transformers\.(web|min)|transformers\.js$|ort-)/, // browser bundles
  /^@huggingface\/transformers\/(src|types)(\/|$)/,
  /\.(map|d\.ts|d\.mts|d\.cts|md|markdown)$/i, // source maps, typings, docs
]
const keep = (rel: string) => /(^|\/)(LICEN[CS]E|NOTICE|COPYING)[^/]*$/i.test(rel) // licence files always ship

const size = (p: string): number => {
  const s = statSync(p)
  return s.isDirectory() ? readdirSync(p).reduce((n, e) => n + size(join(p, e)), 0) : s.size
}

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
cpSync(join(core, 'src'), join(out, 'src'), { recursive: true })
cpSync(join(core, 'package.json'), join(out, 'package.json'))

const nm = join(core, 'node_modules')
const parseable = execSync('npm ls --omit=dev --all --parseable', { cwd: core, encoding: 'utf8' })
const pkgs = parseable
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && resolve(l) !== core)
  .map((l) => relative(nm, resolve(l)))
  .filter((r) => r && !r.startsWith('..')) // linked stubs resolve outside node_modules; handled below

let before = 0
let pruned = 0
const copyPkg = (srcDir: string, relPkg: string) => {
  before += size(srcDir)
  cpSync(srcDir, join(out, 'node_modules', relPkg), {
    recursive: true,
    dereference: true,
    filter: (src) => {
      const rel = (relPkg + '/' + relative(srcDir, src)).split(sep).join('/').replace(/\/$/, '')
      if (rel !== relPkg && !keep(rel) && PRUNE.some((r) => r.test(rel))) {
        pruned += statSync(src).isDirectory() ? size(src) : statSync(src).size
        return false
      }
      // nested node_modules are copied as their own packages
      return !relative(srcDir, src).split(sep).includes('node_modules')
    },
  })
}
for (const rel of [...new Set(pkgs)].sort()) copyPkg(join(nm, rel), rel.split(sep).join('/'))
for (const stub of ['sharp', 'onnxruntime-web']) copyPkg(join(core, 'stubs', stub), stub) // dereferenced stubs

const after = size(out)
const report = { stagedMB: +(after / 1e6).toFixed(1), nodeModulesBeforePruneMB: +(before / 1e6).toFixed(1), prunedMB: +(pruned / 1e6).toFixed(1), packages: pkgs.length }
writeFileSync(join(out, 'stage-report.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report))
