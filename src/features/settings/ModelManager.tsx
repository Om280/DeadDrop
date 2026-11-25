import { useEffect, useState } from 'react'
import { call } from '../../backend'
import type { LlmModelInfo, LlmStatus } from '../../backend/types'
import { toast } from '../../components/toastStore'
import { Button, Progress } from '../../components/ui'
import { formatBytes } from '../../lib/format'
import './ModelManager.css'

const STATE_LABEL: Record<LlmStatus['state'], string> = {
  not_installed: 'Not installed',
  downloading: 'Downloading',
  verifying: 'Verifying',
  installing: 'Installing',
  installed: 'Installed · loads on first answer',
  loading: 'Loading',
  ready: 'Ready',
  generating: 'Generating',
  error: 'Error',
}
const FIT_LABEL = { recommended: 'Recommended for this computer', compatible: 'Compatible', tight: 'Tight on memory', insufficient: 'Not enough memory or disk' }

/** Local generative models: what this computer can run, and the controls to manage them. */
export function ModelManager() {
  const [s, setS] = useState<LlmStatus | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    let stop = false
    const poll = async () => {
      try {
        const next = await call<LlmStatus>('llm.status')
        if (stop) return
        setS(next)
        setErr(null)
        const busy = ['downloading', 'verifying', 'installing', 'loading', 'generating'].includes(next.state)
        setTimeout(poll, busy ? 700 : 4000)
      } catch (e) {
        if (!stop) setErr(String((e as Error).message ?? e))
      }
    }
    void poll()
    return () => {
      stop = true
    }
  }, [])

  const act = (method: string, params?: Record<string, unknown>) => async () => {
    try {
      await call(method, params)
      setS(await call<LlmStatus>('llm.status'))
    } catch (e) {
      toast({ tone: 'error', title: 'Model action failed', body: String((e as Error).message ?? e) })
    }
  }

  if (err) return <p className="set-dim">Needs the desktop app (or the dev bridge).</p>
  if (!s) return <p className="set-dim">Checking this computer…</p>

  const hw = s.hardware
  const busy = (m: LlmModelInfo) => s.installing === m.id
  return (
    <div className="mm">
      <p className="mm-hw mono">
        {hw.cpu.model} · {hw.cpu.threads} threads · {hw.ramTotalGB} GB RAM
        {hw.gpuPending ? ' · checking the GPU…' : hw.gpu ? ` · ${hw.gpu.names.join(' + ') || 'GPU'} (${hw.gpu.backend}${hw.gpu.vramTotalGB ? `, ${hw.gpu.vramTotalGB} GB` : ''})` : ' · no GPU acceleration: CPU inference'}
        {hw.diskFreeGB != null ? ` · ${hw.diskFreeGB} GB free` : ''}
      </p>
      <ul className="mm-list">
        {s.models.map((m) => {
          const active = s.active === m.id
          const state = busy(m) || active ? s.state : m.installed ? 'installed' : 'not_installed'
          return (
            <li key={m.id} className={`mm-model fit-${m.fit} ${active ? 'is-active' : ''}`}>
              <div className="mm-head">
                <h3>{m.name}</h3>
                <span className="mono mm-spec">
                  {m.params} · {m.quant} · {formatBytes(m.sizeBytes)} · ~{m.ramGB} GB RAM · {m.licence}
                </span>
                <span className={`mono mm-fit`}>{FIT_LABEL[m.fit]}</span>
              </div>
              <p className="mm-desc">{m.description}</p>
              <ul className="mm-reasons">
                {m.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              {busy(m) && s.state === 'downloading' && <Progress value={(s.progress ?? 0) / 100} label={`Downloading ${m.name}`} />}
              {(active || busy(m)) && s.state === 'error' && <p className="mm-error">{s.error}</p>}
              <div className="mm-actions">
                <span className="mono mm-state">
                  {active ? STATE_LABEL[state] : m.installed ? 'Installed' : 'Not installed'}
                  {busy(m) && s.state === 'downloading' ? ` ${Math.round(s.progress ?? 0)}%` : ''}
                  {active && s.backend ? ` · ${s.backend}` : ''}
                </span>
                {!m.installed && !busy(m) && (
                  <Button variant={m.fit === 'recommended' ? 'primary' : 'secondary'} size="sm" onClick={act('llm.install', { id: m.id })} disabled={!!s.installing || m.fit === 'insufficient'}>
                    Download {formatBytes(m.sizeBytes)}
                  </Button>
                )}
                {busy(m) && ['downloading', 'verifying'].includes(s.state) && (
                  <Button variant="ghost" size="sm" onClick={act('llm.cancelInstall')}>
                    Cancel
                  </Button>
                )}
                {busy(m) && s.state === 'error' && (
                  <Button variant="secondary" size="sm" onClick={act('llm.install', { id: m.id })}>
                    Retry
                  </Button>
                )}
                {m.installed && !active && (
                  <Button variant="secondary" size="sm" onClick={act('llm.select', { id: m.id })}>
                    Use this model
                  </Button>
                )}
                {active && m.installed && ['installed', 'error'].includes(s.state) && (
                  <Button variant="secondary" size="sm" onClick={act('llm.load')}>
                    Load now
                  </Button>
                )}
                {active && s.state === 'ready' && (
                  <Button variant="ghost" size="sm" onClick={act('llm.unload')}>
                    Unload
                  </Button>
                )}
                {m.installed && (
                  <Button variant="ghost" size="sm" onClick={act('llm.remove', { id: m.id })} disabled={s.state === 'generating' && active}>
                    Remove
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      <p className="set-dim">
        Downloads come from huggingface.co at a pinned revision and are SHA-256 verified before use. Stored locally ({formatBytes(s.storageBytes)} used). Answers are
        generated on this computer; nothing is uploaded.
      </p>
    </div>
  )
}
