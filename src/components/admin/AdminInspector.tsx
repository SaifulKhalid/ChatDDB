import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Activity,
  ChevronLeft,
  ExternalLink,
  Eye,
  FileCode,
  FileText,
  HardDrive,
  ImageIcon,
  MessageSquare,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react'
import {
  adminApi,
  type AdminActivityList,
  type AdminSessionList,
  type AdminFileList,
  type AdminTranscript,
} from '../../lib/adminApi'
import { errorText } from '../../lib/apiClient'
import {
  Badge,
  Disclosure,
  EmptyState,
  Panel,
  Pager,
  Spinner,
  btnPrimary,
  btnSecondary,
  formatBytes,
  formatDateTime,
  inputClass,
  selectClass,
} from './ui'

type View = 'activity' | 'sessions' | 'files' | 'transcript'

const LIMIT = 50
const DAY_MS = 86_400_000

function dateToMs(value: string, edge: 'start' | 'end'): number | undefined {
  if (!value) return undefined
  const ms = new Date(`${value}T00:00:00Z`).getTime()
  if (!Number.isFinite(ms)) return undefined
  return edge === 'start' ? ms : ms + DAY_MS - 1
}

export function AdminInspector({ initialSessionId }: { initialSessionId?: string | null }) {
  const [view, setView] = useState<View>(initialSessionId ? 'transcript' : 'activity')
  const [activity, setActivity] = useState<AdminActivityList | null>(null)
  const [sessions, setSessions] = useState<AdminSessionList | null>(null)
  const [files, setFiles] = useState<AdminFileList | null>(null)
  const [transcript, setTranscript] = useState<AdminTranscript | null>(null)
  const [busy, setBusy] = useState<View | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Filters
  const [userIdFilter, setUserIdFilter] = useState('')
  const [actionFilter, setActionFilter] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [sessionUserId, setSessionUserId] = useState('')
  const [sessionSearch, setSessionSearch] = useState('')
  const [includeDeleted, setIncludeDeleted] = useState(false)
  const [fileUserId, setFileUserId] = useState('')

  // Offsets
  const [activityOffset, setActivityOffset] = useState(0)
  const [sessionOffset, setSessionOffset] = useState(0)
  const [fileOffset, setFileOffset] = useState(0)

  const loadActivity = useCallback((offset = 0) => {
    setBusy('activity')
    setError(null)
    setActivityOffset(offset)
    adminApi.activity({
      userId: userIdFilter || undefined,
      action: actionFilter || undefined,
      from: dateToMs(fromDate, 'start'),
      to: dateToMs(toDate, 'end'),
      limit: LIMIT,
      offset,
    })
      .then(setActivity)
      .catch((e) => setError(errorText(e)))
      .finally(() => setBusy((b) => (b === 'activity' ? null : b)))
  }, [userIdFilter, actionFilter, fromDate, toDate])

  const loadSessions = useCallback((offset = 0) => {
    setBusy('sessions')
    setError(null)
    setSessionOffset(offset)
    adminApi.sessions({
      userId: sessionUserId || undefined,
      search: sessionSearch || undefined,
      includeDeleted,
      limit: LIMIT,
      offset,
    })
      .then(setSessions)
      .catch((e) => setError(errorText(e)))
      .finally(() => setBusy((b) => (b === 'sessions' ? null : b)))
  }, [sessionUserId, sessionSearch, includeDeleted])

  const loadFiles = useCallback((offset = 0) => {
    setBusy('files')
    setError(null)
    setFileOffset(offset)
    adminApi.files({ userId: fileUserId || undefined, limit: LIMIT, offset })
      .then(setFiles)
      .catch((e) => setError(errorText(e)))
      .finally(() => setBusy((b) => (b === 'files' ? null : b)))
  }, [fileUserId])

  const loadTranscript = useCallback((id: string) => {
    setView('transcript')
    setTranscript(null)
    setBusy('transcript')
    setError(null)
    adminApi.session(id)
      .then(setTranscript)
      .catch((e) => setError(errorText(e)))
      .finally(() => setBusy((b) => (b === 'transcript' ? null : b)))
  }, [])

  const fetched = useRef<Set<View>>(new Set())
  useEffect(() => {
    if (view === 'transcript' || fetched.current.has(view)) return
    fetched.current.add(view)
    if (view === 'activity') loadActivity(0)
    if (view === 'sessions') loadSessions(0)
    if (view === 'files') loadFiles(0)
  }, [view, loadActivity, loadSessions, loadFiles])

  const opened = useRef<string | null>(null)
  useEffect(() => {
    if (!initialSessionId || opened.current === initialSessionId) return
    opened.current = initialSessionId
    loadTranscript(initialSessionId)
  }, [initialSessionId, loadTranscript])

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Sub-nav. Scrolls horizontally rather than wrapping into a second row. */}
      <div className="shrink-0 border-b border-line bg-surface-2/40 px-2 py-2 md:px-4">
        <div className="-mx-1 flex items-center gap-1 overflow-x-auto px-1 [scrollbar-width:none]">
          {(
            [
              { key: 'activity' as View, short: 'Activity', long: 'Audit activity', icon: <Activity size={14} /> },
              { key: 'sessions' as View, short: 'Chats', long: 'Conversations', icon: <MessageSquare size={14} /> },
              { key: 'files' as View, short: 'Files', long: 'Storage & files', icon: <HardDrive size={14} /> },
            ] as const
          ).map((v) => (
            <button
              key={v.key}
              onClick={() => {
                setView(v.key)
                setError(null)
              }}
              aria-label={v.long}
              aria-current={view === v.key}
              className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors ${
                view === v.key
                  ? 'bg-ink text-surface'
                  : 'text-ink-2 hover:bg-surface-3 hover:text-ink'
              }`}
            >
              {v.icon}
              <span className="md:hidden">{v.short}</span>
              <span className="hidden md:inline">{v.long}</span>
            </button>
          ))}
          {(view === 'transcript' || transcript) && (
            <button
              onClick={() => setView('transcript')}
              aria-label="Transcript"
              aria-current={view === 'transcript'}
              className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors ${
                view === 'transcript'
                  ? 'bg-ink text-surface'
                  : 'text-ink-2 hover:bg-surface-3 hover:text-ink'
              }`}
            >
              <Eye size={14} />
              Transcript
            </button>
          )}
        </div>
      </div>

      {error && (
        <p className="shrink-0 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-3 md:p-6">
        {view === 'activity' && (
          <ActivityView
            data={activity}
            loading={busy === 'activity'}
            offset={activityOffset}
            userIdFilter={userIdFilter}
            actionFilter={actionFilter}
            fromDate={fromDate}
            toDate={toDate}
            onUserIdChange={setUserIdFilter}
            onActionChange={setActionFilter}
            onFromChange={setFromDate}
            onToChange={setToDate}
            onSearch={() => loadActivity(0)}
            onPage={loadActivity}
          />
        )}

        {view === 'sessions' && (
          <SessionsView
            data={sessions}
            loading={busy === 'sessions'}
            offset={sessionOffset}
            userIdFilter={sessionUserId}
            search={sessionSearch}
            includeDeleted={includeDeleted}
            onUserIdChange={setSessionUserId}
            onSearchChange={setSessionSearch}
            onIncludeDeletedChange={setIncludeDeleted}
            onSearch={() => loadSessions(0)}
            onPage={loadSessions}
            onOpen={loadTranscript}
          />
        )}

        {view === 'files' && (
          <FilesView
            data={files}
            loading={busy === 'files'}
            offset={fileOffset}
            userIdFilter={fileUserId}
            onUserIdChange={setFileUserId}
            onSearch={() => loadFiles(0)}
            onPage={loadFiles}
            onError={setError}
          />
        )}

        {view === 'transcript' && (
          <TranscriptView
            data={transcript}
            loading={busy === 'transcript'}
            onBack={() => setView('sessions')}
          />
        )}
      </div>
    </div>
  )
}

/**
 * Shared frame for the filters above each view.
 *
 * `submit` is rendered twice on purpose: beside the phone toggle, where the
 * fields are collapsed and the button would otherwise take its own line, and
 * inline once the fields are visible on desktop.
 */
function FilterBlock({
  submit,
  open,
  onToggle,
  activeCount,
  children,
}: {
  submit: ReactNode
  open: boolean
  onToggle: (open: boolean) => void
  activeCount: number
  children: ReactNode
}) {
  return (
    <div className="mb-3 flex flex-col gap-2 rounded-2xl border border-line bg-surface-2/40 p-2.5 md:flex-row md:flex-wrap md:items-center">
      <Disclosure open={open} onToggle={onToggle} activeCount={activeCount} trailing={submit}>
        {children}
      </Disclosure>
      <div className="hidden md:block">{submit}</div>
    </div>
  )
}

// ---- Activity ------------------------------------------------------------

function ActivityView({
  data,
  loading,
  offset,
  userIdFilter,
  actionFilter,
  fromDate,
  toDate,
  onUserIdChange,
  onActionChange,
  onFromChange,
  onToChange,
  onSearch,
  onPage,
}: {
  data: AdminActivityList | null
  loading: boolean
  offset: number
  userIdFilter: string
  actionFilter: string
  fromDate: string
  toDate: string
  onUserIdChange: (v: string) => void
  onActionChange: (v: string) => void
  onFromChange: (v: string) => void
  onToChange: (v: string) => void
  onSearch: () => void
  onPage: (offset: number) => void
}) {
  const [expandedMetaId, setExpandedMetaId] = useState<string | null>(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const activeFilters = [userIdFilter, actionFilter, fromDate, toDate].filter(Boolean).length

  return (
    <div>
      <FilterBlock
        submit={
          <button onClick={onSearch} className={`${btnPrimary} shrink-0`}>
            Search
          </button>
        }
        open={filtersOpen}
        onToggle={setFiltersOpen}
        activeCount={activeFilters}
      >
          <input
            placeholder="User ID"
            aria-label="Filter by user ID"
            value={userIdFilter}
            onChange={(e) => onUserIdChange(e.target.value)}
            className={`${inputClass} md:w-44`}
          />
          <select
            value={actionFilter}
            aria-label="Filter by action"
            onChange={(e) => onActionChange(e.target.value)}
            className={selectClass}
          >
            <option value="">All actions</option>
            {(data?.actions ?? []).map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 items-center gap-2 md:flex">
            <input
              type="date"
              aria-label="From date"
              value={fromDate}
              onChange={(e) => onFromChange(e.target.value)}
              className={inputClass}
            />
            <input
              type="date"
              aria-label="To date"
              value={toDate}
              onChange={(e) => onToChange(e.target.value)}
              className={inputClass}
            />
          </div>
      </FilterBlock>

      {loading ? (
        <Spinner label="Loading audit log…" />
      ) : !data || data.activity.length === 0 ? (
        <EmptyState title="No audit activity found" hint="Widen the date range or clear the filters." />
      ) : (
        <>
          <ul className="space-y-2 md:hidden">
            {data.activity.map((row) => {
              const isExpanded = expandedMetaId === row.id
              return (
                <li
                  key={row.id}
                  className="rounded-2xl border border-line bg-surface-2/50 p-3"
                >
                  <div className="flex items-center gap-2">
                    <Badge
                      tone={
                        row.severity === 'alert' ? 'danger' : row.severity === 'warn' ? 'warn' : 'neutral'
                      }
                    >
                      {row.action}
                    </Badge>
                    <span className="ml-auto shrink-0 text-[11px] text-ink-2">
                      {formatDateTime(row.timestamp)}
                    </span>
                  </div>
                  <p className="mt-2 truncate text-xs text-ink">
                    {row.user ? (
                      row.user.isGuest ? (
                        'Guest user'
                      ) : (
                        row.user.email
                      )
                    ) : (
                      <span className="italic text-ink-2">System</span>
                    )}
                  </p>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11px] text-ink-2">
                      {row.ipHash ? `ip ${row.ipHash}` : 'no ip'}
                    </span>
                    {row.metadata != null && (
                      <button
                        onClick={() => setExpandedMetaId(isExpanded ? null : row.id)}
                        className="shrink-0 rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-2"
                      >
                        {isExpanded ? 'Hide' : 'Payload'}
                      </button>
                    )}
                  </div>
                  {isExpanded && (
                    <pre className="mt-2 max-h-48 overflow-auto rounded-xl border border-line bg-surface p-2.5 font-mono text-[11px] text-ink-2">
                      {JSON.stringify(row.metadata, null, 2)}
                    </pre>
                  )}
                </li>
              )
            })}
          </ul>

          <div className="hidden overflow-x-auto rounded-2xl border border-line bg-surface md:block">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-line bg-surface-2 text-[11px] font-semibold text-ink-2">
                  <th className="px-4 py-3 text-left">When</th>
                  <th className="px-3 py-3 text-left">User</th>
                  <th className="px-3 py-3 text-left">Action</th>
                  <th className="px-3 py-3 text-left">IP hash</th>
                  <th className="px-4 py-3 text-left">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.activity.map((row) => {
                  const isExpanded = expandedMetaId === row.id
                  return (
                    <tr key={row.id} className="align-top transition-colors hover:bg-surface-2/60">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-ink-2">
                        {formatDateTime(row.timestamp)}
                      </td>
                      <td className="px-3 py-3">
                        {row.user ? (
                          <div className="min-w-0">
                            <p className="flex items-center gap-1 truncate font-medium text-ink">
                              {row.user.isGuest ? 'Guest user' : row.user.email}
                              {row.user.isGuest && <Badge tone="guest">guest</Badge>}
                            </p>
                            <p className="max-w-[180px] truncate font-mono text-[10px] text-ink-2">
                              {row.user.id}
                            </p>
                          </div>
                        ) : (
                          <span className="italic text-ink-2">System</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <Badge
                          tone={
                            row.severity === 'alert'
                              ? 'danger'
                              : row.severity === 'warn'
                                ? 'warn'
                                : 'neutral'
                          }
                        >
                          {row.action}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 font-mono text-[10px] text-ink-2">
                        {row.ipHash ?? '—'}
                      </td>
                      <td className="px-4 py-3">
                        {row.metadata != null ? (
                          <>
                            <button
                              onClick={() => setExpandedMetaId(isExpanded ? null : row.id)}
                              className="rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-2 hover:bg-surface-3"
                            >
                              {isExpanded ? 'Hide' : 'Payload'}
                            </button>
                            {isExpanded && (
                              <pre className="mt-2 max-h-48 overflow-auto rounded-xl border border-line bg-surface-2 p-2.5 font-mono text-[10px] text-ink-2">
                                {JSON.stringify(row.metadata, null, 2)}
                              </pre>
                            )}
                          </>
                        ) : (
                          <span className="text-ink-2">—</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <Pager offset={offset} total={data.total} limit={LIMIT} unit="event" onPage={onPage} />
        </>
      )}
    </div>
  )
}

// ---- Conversations -------------------------------------------------------

function SessionsView({
  data,
  loading,
  offset,
  userIdFilter,
  search,
  includeDeleted,
  onUserIdChange,
  onSearchChange,
  onIncludeDeletedChange,
  onSearch,
  onPage,
  onOpen,
}: {
  data: AdminSessionList | null
  loading: boolean
  offset: number
  userIdFilter: string
  search: string
  includeDeleted: boolean
  onUserIdChange: (v: string) => void
  onSearchChange: (v: string) => void
  onIncludeDeletedChange: (v: boolean) => void
  onSearch: () => void
  onPage: (offset: number) => void
  onOpen: (id: string) => void
}) {
  const [filtersOpen, setFiltersOpen] = useState(false)
  const activeFilters = [userIdFilter, search, includeDeleted ? '1' : ''].filter(Boolean).length

  return (
    <div>
      <FilterBlock
        submit={
          <button onClick={onSearch} className={`${btnPrimary} shrink-0`}>
            Search
          </button>
        }
        open={filtersOpen}
        onToggle={setFiltersOpen}
        activeCount={activeFilters}
      >
          <div className="relative md:w-64">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-2"
            />
            <input
              placeholder="Conversation title"
              aria-label="Search conversations"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              className={`${inputClass} pl-8`}
            />
          </div>
          <input
            placeholder="User ID"
            aria-label="Filter by user ID"
            value={userIdFilter}
            onChange={(e) => onUserIdChange(e.target.value)}
            className={`${inputClass} md:w-44`}
          />
          <label className="flex h-10 items-center gap-2 rounded-xl border border-line bg-surface px-3 text-sm text-ink-2 md:h-9 md:text-xs">
            <input
              type="checkbox"
              checked={includeDeleted}
              onChange={(e) => onIncludeDeletedChange(e.target.checked)}
              className="size-4 rounded accent-[var(--color-accent)]"
            />
            Include deleted
          </label>
      </FilterBlock>

      {loading ? (
        <Spinner label="Loading conversations…" />
      ) : !data || data.sessions.length === 0 ? (
        <EmptyState title="No conversations found" hint="Try a different title or clear the filters." />
      ) : (
        <>
          <ul className="space-y-2 md:hidden">
            {data.sessions.map((s) => (
              <li key={s.id}>
                <button
                  onClick={() => onOpen(s.id)}
                  className="w-full rounded-2xl border border-line bg-surface-2/50 p-3 text-left active:bg-surface-3"
                >
                  <p className="line-clamp-2 text-sm font-semibold text-ink">{s.title}</p>
                  <p className="mt-1 truncate text-xs text-ink-2">
                    {s.user.isGuest ? 'Guest user' : s.user.email}
                  </p>
                  <div className="mt-2 flex items-center gap-3 border-t border-line/60 pt-2 text-[11px] text-ink-2">
                    <span>{s.messageCount} msgs</span>
                    <span>{formatDateTime(s.updatedAt)}</span>
                    {s.deletedAt ? (
                      <Badge tone="danger">deleted</Badge>
                    ) : (
                      <Eye size={14} className="ml-auto shrink-0" />
                    )}
                  </div>
                </button>
              </li>
            ))}
          </ul>

          <div className="hidden overflow-x-auto rounded-2xl border border-line bg-surface md:block">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-line bg-surface-2 text-[11px] font-semibold text-ink-2">
                  <th className="px-4 py-3 text-left">Conversation</th>
                  <th className="px-3 py-3 text-left">User</th>
                  <th className="px-3 py-3 text-right">Messages</th>
                  <th className="px-3 py-3 text-left">Last active</th>
                  <th className="px-3 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.sessions.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => onOpen(s.id)}
                    className="cursor-pointer transition-colors hover:bg-surface-2/60"
                  >
                    <td className="max-w-sm px-4 py-3">
                      <p className="truncate text-xs font-semibold text-ink">{s.title}</p>
                      <p className="truncate font-mono text-[10px] text-ink-2">{s.id}</p>
                    </td>
                    <td className="px-3 py-3">
                      <p className="flex max-w-[180px] items-center gap-1 truncate font-medium text-ink">
                        {s.user.isGuest ? 'Guest user' : s.user.email}
                        {s.user.isGuest && <Badge tone="guest">guest</Badge>}
                      </p>
                      <p className="max-w-[180px] truncate font-mono text-[10px] text-ink-2">
                        {s.user.id}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-ink">{s.messageCount}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-[11px] text-ink-2">
                      {formatDateTime(s.updatedAt)}
                    </td>
                    <td className="px-3 py-3">
                      {s.deletedAt ? (
                        <Badge tone="danger">deleted</Badge>
                      ) : (
                        <Badge tone="ok">active</Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => onOpen(s.id)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:bg-surface-3"
                      >
                        <Eye size={12} />
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pager offset={offset} total={data.total} limit={LIMIT} unit="chat" onPage={onPage} />
        </>
      )}
    </div>
  )
}

// ---- Storage & files -----------------------------------------------------

function FilesView({
  data,
  loading,
  offset,
  userIdFilter,
  onUserIdChange,
  onSearch,
  onPage,
  onError,
}: {
  data: AdminFileList | null
  loading: boolean
  offset: number
  userIdFilter: string
  onUserIdChange: (v: string) => void
  onSearch: () => void
  onPage: (offset: number) => void
  onError: (message: string) => void
}) {
  const [fileText, setFileText] = useState<string | null>(null)
  const [loadingText, setLoadingText] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)

  async function viewFile(id: string) {
    try {
      const signed = await adminApi.fileUrl(id)
      window.open(signed.url, '_blank', 'noopener,noreferrer')
    } catch (e) {
      onError(errorText(e))
    }
  }

  async function showText(id: string) {
    setLoadingText(true)
    setFileText(null)
    try {
      const t = await adminApi.fileText(id)
      const header = `${t.source ?? 'no source'} • ${t.chars ?? 0} chars • ${t.pages ?? 0} pages • ${t.status}${
        t.truncated ? ' • preview truncated' : ''
      }`
      setFileText(`--- ${header} ---\n\n${t.preview ?? '(no text extracted)'}`)
    } catch (e) {
      setFileText(errorText(e))
    } finally {
      setLoadingText(false)
    }
  }

  return (
    <div>
      <FilterBlock
        submit={
          <button onClick={onSearch} className={`${btnPrimary} shrink-0`}>
            Search
          </button>
        }
        open={filtersOpen}
        onToggle={setFiltersOpen}
        activeCount={userIdFilter ? 1 : 0}
      >
          <input
            placeholder="User ID"
            aria-label="Filter by user ID"
            value={userIdFilter}
            onChange={(e) => onUserIdChange(e.target.value)}
            className={`${inputClass} md:w-56`}
          />
      </FilterBlock>

      {fileText && (
        <div className="relative mb-3 rounded-2xl border border-line bg-surface-2 p-4">
          <button
            onClick={() => setFileText(null)}
            aria-label="Close extracted text"
            className="absolute right-2 top-2 flex size-8 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-3 hover:text-ink"
          >
            <X size={15} />
          </button>
          <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap font-mono text-xs text-ink-2">
            {fileText}
          </pre>
        </div>
      )}
      {loadingText && <Spinner label="Extracting text…" />}

      {loading ? (
        <Spinner label="Loading files…" />
      ) : !data || data.files.length === 0 ? (
        <EmptyState title="No files stored" hint="Nothing in R2 matches this filter." />
      ) : (
        <>
          <ul className="space-y-2 md:hidden">
            {data.files.map((f) => (
              <li key={f.id} className="rounded-2xl border border-line bg-surface-2/50 p-3">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-ink">
                    {f.type === 'image' ? <ImageIcon size={15} /> : <FileText size={15} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{f.filename}</p>
                    <p className="truncate text-[11px] text-ink-2">
                      {formatBytes(f.size)} · {f.user.isGuest ? 'Guest user' : f.user.email}
                    </p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <Badge tone={f.uploadStatus === 'stored' ? 'ok' : 'neutral'}>{f.uploadStatus}</Badge>
                  {f.extractedChars != null ? (
                    <Badge tone="neutral">
                      {f.extractedChars} chars / {f.extractedPages ?? 0}p
                    </Badge>
                  ) : (
                    <Badge tone={f.processingStatus === 'failed' ? 'danger' : 'neutral'}>
                      {f.processingStatus}
                    </Badge>
                  )}
                </div>
                <div className="mt-2 flex gap-2">
                  <button onClick={() => void viewFile(f.id)} className={`${btnSecondary} flex-1`}>
                    <ExternalLink size={14} />
                    View
                  </button>
                  {f.type === 'pdf' && (
                    <button onClick={() => void showText(f.id)} className={`${btnSecondary} flex-1`}>
                      <FileCode size={14} />
                      Text
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>

          <div className="hidden overflow-x-auto rounded-2xl border border-line bg-surface md:block">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-line bg-surface-2 text-[11px] font-semibold text-ink-2">
                  <th className="px-4 py-3 text-left">File</th>
                  <th className="px-3 py-3 text-left">Owner</th>
                  <th className="px-3 py-3 text-right">Size</th>
                  <th className="px-3 py-3 text-left">Status</th>
                  <th className="px-3 py-3 text-left">Extraction</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.files.map((f) => (
                  <tr key={f.id} className="transition-colors hover:bg-surface-2/60">
                    <td className="max-w-xs px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-ink">
                          {f.type === 'image' ? <ImageIcon size={14} /> : <FileText size={14} />}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-ink" title={f.filename}>
                            {f.filename}
                          </p>
                          <p className="truncate font-mono text-[10px] text-ink-2">{f.id}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <p className="flex max-w-[180px] items-center gap-1 truncate font-medium text-ink">
                        {f.user.isGuest ? 'Guest user' : f.user.email}
                        {f.user.isGuest && <Badge tone="guest">guest</Badge>}
                      </p>
                      <p className="max-w-[180px] truncate font-mono text-[10px] text-ink-2">
                        {f.user.id}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right font-medium tabular-nums text-ink">
                      {formatBytes(f.size)}
                    </td>
                    <td className="px-3 py-3">
                      <Badge tone={f.uploadStatus === 'stored' ? 'ok' : 'neutral'}>
                        {f.uploadStatus}
                      </Badge>
                    </td>
                    <td className="px-3 py-3 text-[11px] text-ink-2">
                      {f.extractedChars != null
                        ? `${f.extractedChars} chars / ${f.extractedPages ?? 0} pages`
                        : f.processingStatus}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1.5">
                        <button
                          onClick={() => void viewFile(f.id)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:bg-surface-3"
                        >
                          <ExternalLink size={12} />
                          View
                        </button>
                        {f.type === 'pdf' && (
                          <button
                            onClick={() => void showText(f.id)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:bg-surface-3"
                          >
                            <FileCode size={12} />
                            Text
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pager offset={offset} total={data.total} limit={LIMIT} unit="file" onPage={onPage} />
        </>
      )}
    </div>
  )
}

// ---- Transcript ----------------------------------------------------------

function TranscriptView({
  data,
  loading,
  onBack,
}: {
  data: AdminTranscript | null
  loading: boolean
  onBack: () => void
}) {
  if (loading) return <Spinner label="Loading transcript…" />
  if (!data) return <EmptyState title="No transcript loaded" hint="Pick a conversation first." />

  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <div className="flex flex-col gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400 sm:flex-row sm:items-center sm:justify-between">
        <span className="flex items-center gap-2">
          <ShieldAlert size={16} className="shrink-0" />
          Opening this transcript was audited and logged server-side.
        </span>
        <button onClick={onBack} className={`${btnSecondary} self-start sm:self-auto`}>
          <ChevronLeft size={14} />
          Back
        </button>
      </div>

      <Panel className="p-4">
        <h2 className="text-base font-bold text-ink">{data.session.title}</h2>
        <p className="mt-1 text-xs text-ink-2">
          {data.user?.isGuest ? 'Guest user' : (data.user?.name ?? data.user?.email ?? 'Deleted user')}
          {!data.user?.isGuest && data.user?.email ? ` · ${data.user.email}` : ''} ·{' '}
          {data.messages.length} messages
          {data.session.deletedAt && <Badge tone="danger">soft deleted</Badge>}
        </p>
      </Panel>

      <div className="space-y-2.5">
        {data.messages.map((m) => (
          <div
            key={m.id}
            className={`rounded-2xl border border-line p-3.5 ${
              m.role === 'user' ? 'bg-surface-2/60' : 'bg-surface shadow-sm'
            }`}
          >
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-2">
                {m.role === 'user' ? 'User' : 'Assistant'}
              </span>
              <span className="font-mono text-[11px] text-ink-2">{formatDateTime(m.createdAt)}</span>
            </div>

            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
              {m.content}
            </p>

            {m.attachments.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-line/60 pt-2">
                {m.attachments.map((a) => (
                  <span
                    key={a.id}
                    className="inline-flex items-center gap-1 rounded-lg bg-surface-3 px-2 py-1 text-[11px] text-ink"
                  >
                    <FileText size={11} />
                    {a.filename}
                  </span>
                ))}
              </div>
            )}

            {m.error && (
              <p className="mt-2 text-[11px] font-medium text-red-500">Error: {m.error}</p>
            )}

            <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line/40 pt-2 font-mono text-[10px] text-ink-2">
              {m.model && <span className="rounded bg-surface-3 px-1.5 py-0.5">{m.model}</span>}
              {m.tokens?.total != null && (
                <span>
                  {m.tokens.total} tokens ({m.tokens.prompt ?? 0} / {m.tokens.completion ?? 0})
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
