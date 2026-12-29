import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle, RefreshCw, Server } from 'lucide-react'
import { adminApi } from '../../lib/adminApi'
import type { ProviderHealthResponse } from '../../lib/apiTypes'
import { Badge, EmptyState, Panel, PanelHeader, Spinner } from './ui'

export function AdminProviderHealth() {
  const [data, setData] = useState<ProviderHealthResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadHealth = async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await adminApi.providerHealth()
      setData(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load provider health.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadHealth()
  }, [])

  if (loading && !data) return <Spinner label="Checking providers…" />

  const circuits = data ? Object.entries(data.circuits) : []

  return (
    <div className="mx-auto max-w-4xl space-y-3 p-3 md:space-y-4 md:p-6">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink">AI providers</h2>
          <p className="mt-0.5 text-xs text-ink-2">
            One upstream, one key chain, per-model circuit breakers.
          </p>
        </div>
        <button
          onClick={() => void loadHealth()}
          disabled={loading}
          className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-sm font-medium text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink disabled:opacity-50 md:h-9 md:text-xs"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          <span className="hidden sm:inline">{loading ? 'Checking…' : 'Refresh'}</span>
        </button>
      </div>

      {error && (
        <p className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-400">
          <AlertTriangle size={16} className="shrink-0" />
          {error}
        </p>
      )}

      {data && (
        <>
          <Panel>
            <PanelHeader
              title={data.providers.wireseal.label}
              hint="OpenAI-compatible chat completions"
              action={
                data.providers.wireseal.configured ? (
                  <Badge tone="ok">
                    <CheckCircle size={11} />
                    {data.providers.wireseal.keysCount} key
                    {data.providers.wireseal.keysCount === 1 ? '' : 's'}
                  </Badge>
                ) : (
                  <Badge tone="warn">
                    <AlertTriangle size={11} />
                    no key
                  </Badge>
                )
              }
            />
            <div className="space-y-1.5 px-4 pb-3">
              <div className="flex items-center justify-between gap-3 border-b border-line/60 py-1.5 text-xs">
                <span className="shrink-0 text-ink-2">Base URL</span>
                <code className="truncate font-mono text-ink">{data.providers.wireseal.baseUrl}</code>
              </div>
              <div className="flex items-center justify-between gap-3 border-b border-line/60 py-1.5 text-xs">
                <span className="shrink-0 text-ink-2">Protocol</span>
                <span className="truncate text-ink">Chat completions</span>
              </div>
              <div className="flex items-center justify-between gap-3 py-1.5 text-xs">
                <span className="shrink-0 text-ink-2">Circuit breakers</span>
                <span className="truncate text-ink">
                  {circuits.length === 0 ? 'none tripped' : `${circuits.length} tracked`}
                </span>
              </div>
            </div>
            {circuits.length > 0 && (
              <div className="mx-3 mb-3 rounded-xl border border-line bg-surface p-2.5 md:mx-4">
                {circuits.map(([key, cb]) => (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2 py-0.5 font-mono text-[11px]"
                  >
                    <span className="truncate">{key}</span>
                    <span
                      className={`shrink-0 ${
                        cb.isOpen
                          ? 'font-semibold text-red-600 dark:text-red-400'
                          : cb.consecutiveFailures > 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {cb.isOpen
                        ? `tripped · ${Math.max(0, Math.round((cb.openUntil - Date.now()) / 1000))}s`
                        : `${cb.consecutiveFailures} fail`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel>
            <PanelHeader
              title="Models & failover"
              hint="Targets are tried in order before the first token is sent"
            />
            <ul className="divide-y divide-line/60">
              {data.models.map((m) => (
                <li key={m.publicKey} className="px-4 py-3">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-sm font-semibold text-ink">{m.name}</span>
                    <code className="font-mono text-[11px] text-ink-2">{m.publicKey}</code>
                  </div>
                  {m.description && (
                    <p className="mt-0.5 text-xs text-ink-2">{m.description}</p>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {m.targets.map((tgt, idx) => {
                      const key = `${tgt.provider}:${tgt.upstreamModel}`
                      const isTripped = data.circuits[key]?.isOpen
                      return (
                        <span key={`${key}-${idx}`} className="flex items-center gap-1.5">
                          {idx > 0 && <span className="text-xs text-ink-2">→</span>}
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 font-mono text-[11px] ${
                              isTripped
                                ? 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400'
                                : 'border-line bg-surface text-ink'
                            }`}
                          >
                            <span className="text-[10px] font-bold uppercase text-ink-2">
                              {tgt.provider}
                            </span>
                            {tgt.upstreamModel}
                          </span>
                        </span>
                      )
                    })}
                  </div>
                </li>
              ))}
            </ul>
          </Panel>

          {data.models.length === 0 && <EmptyState title="No models in the catalogue" />}

          <p className="flex items-start gap-2 px-1 text-[11px] leading-relaxed text-ink-2">
            <Server size={13} className="mt-0.5 shrink-0" />
            Breakers live in worker memory, so they are per-isolate and reset on deploy. A tripped
            target retries by itself after 60 seconds.
          </p>
        </>
      )}
    </div>
  )
}
