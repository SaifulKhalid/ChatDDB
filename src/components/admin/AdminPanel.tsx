import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowLeft,
  RefreshCw,
  Shield,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react'
import { adminApi } from '../../lib/adminApi'
import { errorText } from '../../lib/apiClient'
import type { AdminStats } from '../../lib/adminApi'
import { AdminUsers } from './AdminUsers'
import { AdminInspector } from './AdminInspector'
import { AdminProviderHealth } from './AdminProviderHealth'
import { Panel, PanelHeader, Spinner, StatTile, formatBytes, formatDateTime } from './ui'

type Tab = 'overview' | 'users' | 'inspect' | 'ai'

const TABS = [
  { id: 'overview', label: 'Overview', short: 'Overview', icon: TrendingUp },
  { id: 'ai', label: 'AI services', short: 'AI', icon: Sparkles },
  { id: 'users', label: 'Users', short: 'Users', icon: Users },
  { id: 'inspect', label: 'Inspector', short: 'Inspect', icon: Activity },
] as const

export function AdminPanel({ onExit }: { onExit: () => void }) {
  const [tab, setTab] = useState<Tab>('overview')
  const [stats, setStats] = useState<AdminStats | null>(null)
  const [statsError, setStatsError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  /** Set by the Users tab so a conversation there opens in the Inspect tab. */
  const [inspectSessionId, setInspectSessionId] = useState<string | null>(null)

  function loadStats() {
    setRefreshing(true)
    setStatsError(null)
    adminApi.stats()
      .then((s) => {
        setStats(s)
      })
      .catch((e) => {
        setStatsError(errorText(e))
      })
      .finally(() => {
        setRefreshing(false)
      })
  }

  useEffect(() => {
    loadStats()
  }, [])

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <header className="shrink-0 border-b border-line">
        <div className="flex items-center gap-1.5 px-2 py-2 md:gap-3 md:px-4">
          <button
            onClick={onExit}
            aria-label="Back to chat"
            className="flex h-10 items-center gap-1.5 rounded-xl px-2 text-sm font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink md:h-9"
          >
            <ArrowLeft size={18} />
            <span className="hidden sm:inline">Chat</span>
          </button>

          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="hidden size-7 shrink-0 items-center justify-center rounded-lg bg-ink text-surface sm:flex">
              <Shield size={15} />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold leading-tight text-ink">
                Administration
              </h1>
              <p className="truncate text-[11px] leading-tight text-ink-2">
                {tab === 'overview' && stats
                  ? `Snapshot ${formatDateTime(stats.generatedAt)}`
                  : 'ChatDDB operator console'}
              </p>
            </div>
          </div>

          {tab === 'overview' && (
            <button
              onClick={loadStats}
              disabled={refreshing}
              aria-label="Refresh statistics"
              className="flex size-10 shrink-0 items-center justify-center rounded-xl text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink disabled:opacity-50 md:size-9"
            >
              <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
            </button>
          )}

          {/* A pointer implies room for a segmented control; a thumb does not. */}
          <div className="hidden rounded-lg border border-line bg-surface-2 p-0.5 md:flex">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                aria-current={tab === t.id}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  tab === t.id
                    ? 'bg-ink text-surface shadow-sm'
                    : 'text-ink-2 hover:bg-surface-3 hover:text-ink'
                }`}
              >
                <t.icon size={13} />
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {statsError && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-600 dark:text-red-400">
          <span className="min-w-0 truncate">{statsError}</span>
          <button onClick={loadStats} className="shrink-0 text-xs font-medium underline">
            Retry
          </button>
        </div>
      )}

      {/* Each tab owns its scrolling: the Inspector and Users panes are fixed
          headers over a scrolling list, the rest are plain pages. Nesting them in
          one scroller gave the panel two scrollbars on desktop. */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === 'overview' && (
          <div className="h-full overflow-y-auto">
            <Overview stats={stats} failed={!!statsError} />
          </div>
        )}
        {tab === 'ai' && (
          <div className="h-full overflow-y-auto">
            <AdminProviderHealth />
          </div>
        )}
        {tab === 'users' && (
          <AdminUsers
            onOpenSession={(id) => {
              setInspectSessionId(id)
              setTab('inspect')
            }}
          />
        )}
        {tab === 'inspect' && <AdminInspector initialSessionId={inspectSessionId} />}
      </div>

      {/* Thumb-reachable navigation on phones. */}
      <nav className="shrink-0 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
        <div className="grid grid-cols-4">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id}
              className={`flex h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
                tab === t.id ? 'text-ink' : 'text-ink-2'
              }`}
            >
              <t.icon size={19} className={tab === t.id ? 'text-accent' : ''} />
              {t.short}
            </button>
          ))}
        </div>
      </nav>
    </div>
  )
}

function Overview({ stats, failed }: { stats: AdminStats | null; failed: boolean }) {
  if (!stats) {
    if (failed) return null
    return <Spinner label="Loading statistics…" />
  }

  const { platform, storage, actions } = stats
  const sortedActions = [...actions].sort((a, b) => b.n - a.n)
  const totalActionCounts = sortedActions.reduce((acc, a) => acc + a.n, 0)
  const activeRatio =
    platform.totalUsers > 0 ? Math.round((platform.activeUsers / platform.totalUsers) * 100) : 0

  return (
    <div className="mx-auto max-w-5xl space-y-3 p-3 md:space-y-4 md:p-6">
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4 md:gap-3">
        <StatTile
          label="Total users"
          value={String(platform.totalUsers)}
          hint={`${platform.registeredUsers ?? platform.totalUsers - (platform.guestUsers ?? 0)} registered · ${platform.guestUsers ?? 0} guest`}
        />
        <StatTile
          label="Active"
          value={String(platform.activeUsers)}
          hint={`${activeRatio}% of all · ${platform.adminUsers} admin`}
        />
        <StatTile label="Suspended" value={String(platform.suspendedUsers)} hint="Manual flags only" />
        <StatTile label="New today" value={`+${platform.newUsersToday}`} hint="First sign-ins today" />
        <StatTile
          label="Chats"
          value={String(platform.totalSessions)}
          hint={`${platform.totalMessages} messages total`}
        />
        <StatTile
          label="Messages today"
          value={String(platform.messagesToday)}
          hint="Counted since midnight UTC"
        />
        <StatTile
          label="Files"
          value={String(storage.totalFiles)}
          hint={`${storage.images} images · ${storage.pdfs} PDFs`}
        />
        <StatTile
          label="R2 storage"
          value={formatBytes(storage.totalBytes)}
          hint={`${storage.orphans} orphaned`}
        />
      </div>

      <Panel>
        <PanelHeader
          title="Daily active users"
          hint="Unique users who sent a message, last 14 days"
          action={
            <span className="shrink-0 text-xs font-semibold text-accent">
              peak {Math.max(0, ...platform.dau.map((d) => d.users))}
            </span>
          }
        />
        <div className="px-3 pb-3.5 md:px-4">
          <DauChart dau={platform.dau} />
        </div>
      </Panel>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel>
          <PanelHeader
            title="Action activity"
            hint={`${totalActionCounts} events in the last 7 days`}
          />
          <div className="space-y-2.5 px-4 pb-4">
            {sortedActions.length === 0 && (
              <p className="py-4 text-center text-xs text-ink-2">No actions recorded.</p>
            )}
            {sortedActions.map(({ action, n }) => {
              const pct = totalActionCounts > 0 ? Math.round((n / totalActionCounts) * 100) : 0
              return (
                <div key={action} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="truncate font-mono text-[11px] text-ink">{action}</span>
                    <span className="shrink-0 tabular-nums text-[11px] text-ink-2">
                      <strong className="text-ink">{n}</strong> · {pct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{ width: `${Math.max(3, pct)}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Storage & processing" hint="R2 object distribution" />
          <div className="grid grid-cols-2 gap-2 px-3 md:px-4">
            {[
              { label: 'Images', value: storage.images, tone: '' },
              { label: 'PDFs', value: storage.pdfs, tone: '' },
              { label: 'Awaiting extract', value: storage.pendingProcessing, tone: 'text-amber-600 dark:text-amber-400' },
              { label: 'Failed extract', value: storage.failedProcessing, tone: 'text-red-600 dark:text-red-400' },
            ].map((s) => (
              <div key={s.label} className="rounded-xl border border-line bg-surface p-2.5">
                <p className="text-[11px] text-ink-2">{s.label}</p>
                <p className={`mt-0.5 text-lg font-semibold tabular-nums ${s.tone || 'text-ink'}`}>
                  {s.value}
                </p>
              </div>
            ))}
          </div>
          <div className="px-4 pb-4 pt-3">
            {storage.orphans > 0 ? (
              <p className="text-[11px] leading-relaxed text-amber-600 dark:text-amber-400">
                {storage.orphans} orphaned file{storage.orphans !== 1 ? 's' : ''} older than 24h. Run{' '}
                <code className="rounded bg-surface-3 px-1 py-0.5 font-mono text-[10px] text-ink">
                  npm run db:prune
                </code>{' '}
                to clean them up.
              </p>
            ) : (
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                No orphaned objects.
              </p>
            )}
            {storage.topUsers.length > 0 && (
              <div className="mt-3 border-t border-line/60 pt-2">
                <p className="mb-1 text-[11px] font-medium text-ink-2">Largest owners</p>
                <ul className="space-y-1">
                  {storage.topUsers.slice(0, 4).map((u) => (
                    <li
                      key={u.userId}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="truncate text-ink">{u.email ?? u.userId.slice(0, 8)}</span>
                      <span className="shrink-0 tabular-nums text-ink-2">
                        {u.files} · {formatBytes(u.bytes)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="mt-2 text-[11px] text-ink-2">
              Snapshot {formatDateTime(stats.generatedAt)}
            </p>
          </div>
        </Panel>
      </div>
    </div>
  )
}

function DauChart({ dau }: { dau: { day: number; users: number }[] }) {
  if (dau.length === 0) return null

  const DAY = 86_400_000
  const today = Math.floor(Date.now() / DAY) * DAY
  const first = Math.min(dau[0].day, today - 13 * DAY)
  const byDay = new Map(dau.map((d) => [d.day, d.users]))
  const days: { day: number; users: number }[] = []
  for (let d = first; d <= today; d += DAY) days.push({ day: d, users: byDay.get(d) ?? 0 })

  const peak = Math.max(1, ...days.map((d) => d.users))

  // Scrolls sideways on a phone rather than squeezing 14 bars into 320px, which
  // left them ~18px wide and unreadable.
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[520px]">
        <div className="flex h-32 items-stretch gap-1.5 rounded-xl border border-line bg-surface px-3 pt-3">
          {days.map((d) => {
            const heightPct = Math.max(4, (d.users / peak) * 100)
            const dateStr = new Date(d.day).toLocaleDateString(undefined, {
              weekday: 'short',
              month: 'numeric',
              day: 'numeric',
            })
            const isToday = d.day === today
            return (
              <div
                key={d.day}
                className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end"
                title={`${dateStr}: ${d.users} active`}
              >
                <span className="mb-1 text-[10px] font-medium text-ink-2">
                  {d.users > 0 ? d.users : ''}
                </span>
                <div
                  className={`w-full rounded-t transition-colors ${
                    isToday ? 'bg-ink' : 'bg-accent/60 group-hover:bg-accent'
                  }`}
                  style={{ height: `${heightPct}%` }}
                />
              </div>
            )
          })}
        </div>
        <div className="mt-1.5 flex justify-between px-1 text-[10px] text-ink-2">
          <span>
            {new Date(days[0].day).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
          </span>
          <span>today</span>
        </div>
      </div>
    </div>
  )
}
