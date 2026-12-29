import { useEffect, useState } from 'react'
import {
  Activity,
  ChevronRight,
  Loader2,
  MessageSquare,
  Search,
  Shield,
  ShieldCheck,
  ShieldOff,
  UserCheck,
  UserX,
  X,
} from 'lucide-react'
import { useAuth } from '../../lib/auth'
import { adminApi } from '../../lib/adminApi'
import { errorText } from '../../lib/apiClient'
import type { AdminUserRow, AdminUserDetail } from '../../lib/adminApi'
import {
  Avatar,
  Badge,
  EmptyState,
  Disclosure,
  Panel,
  Pager,
  Spinner,
  btnDanger,
  btnPrimary,
  btnSecondary,
  formatBytes,
  formatDateTime,
  inputClass,
  relativeTime,
  selectClass,
} from './ui'

const LIMIT = 20

export function AdminUsers({ onOpenSession }: { onOpenSession?: (sessionId: string) => void }) {
  const { profile } = useAuth()
  const currentId = profile?.id

  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [guestFilter, setGuestFilter] = useState('')
  const [offset, setOffset] = useState(0)
  const [filtersOpen, setFiltersOpen] = useState(false)

  const [rows, setRows] = useState<AdminUserRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<AdminUserDetail | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Debounce search box
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300)
    return () => clearTimeout(t)
  }, [search])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    adminApi.users({
      search: debouncedSearch || undefined,
      status: statusFilter || undefined,
      role: roleFilter || undefined,
      guest: (guestFilter || undefined) as 'guest' | 'registered' | undefined,
      limit: LIMIT,
      offset,
    })
      .then((res) => {
        if (!cancelled) {
          setRows(res.users)
          setTotal(res.total)
        }
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [debouncedSearch, statusFilter, roleFilter, guestFilter, offset])

  async function selectUser(id: string) {
    if (selectedId === id) {
      setSelectedId(null)
      setDetail(null)
      return
    }
    setSelectedId(id)
    setDetail(null)
    try {
      setDetail(await adminApi.user(id))
    } catch (e) {
      setError(errorText(e))
    }
  }

  async function patchUser(
    id: string,
    body: { status?: 'active' | 'suspended'; role?: 'user' | 'admin' },
  ) {
    const label =
      body.status === 'suspended'
        ? 'suspend'
        : body.status === 'active'
          ? 'reactivate'
          : body.role === 'admin'
            ? 'grant admin to'
            : 'remove admin from'
    if (!window.confirm(`Are you sure you want to ${label} this user?`)) return

    setBusyId(id)
    setError(null)
    try {
      const res = await adminApi.patchUser(id, body)
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...res.user } : r)))
      setDetail((d) => (d && d.user.id === id ? { ...d, user: { ...d.user, ...res.user } } : d))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusyId(null)
    }
  }

  const activeFilters = [guestFilter, statusFilter, roleFilter].filter(Boolean).length

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Search + filters */}
        <div className="shrink-0 space-y-2 border-b border-line bg-surface-2/40 px-3 py-2.5 md:flex md:flex-wrap md:items-center md:gap-2 md:space-y-0 md:px-4">
          <div className="relative md:min-w-[260px] md:flex-1">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-2"
            />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setOffset(0)
              }}
              placeholder="Search by email or name"
              aria-label="Search users"
              className={`${inputClass} pl-9 pr-9`}
            />
            {search && (
              <button
                onClick={() => {
                  setSearch('')
                  setOffset(0)
                }}
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-3 hover:text-ink"
              >
                <X size={15} />
              </button>
            )}
          </div>

          <Disclosure open={filtersOpen} onToggle={setFiltersOpen} activeCount={activeFilters}>
            <div className="grid grid-cols-2 gap-2 md:flex md:items-center">
              <select
                value={guestFilter}
                onChange={(e) => {
                  setGuestFilter(e.target.value)
                  setOffset(0)
                }}
                aria-label="Filter by account type"
                className={selectClass}
              >
                <option value="">All types</option>
                <option value="registered">Registered</option>
                <option value="guest">Guests</option>
              </select>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value)
                  setOffset(0)
                }}
                aria-label="Filter by status"
                className={selectClass}
              >
                <option value="">All statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
              <select
                value={roleFilter}
                onChange={(e) => {
                  setRoleFilter(e.target.value)
                  setOffset(0)
                }}
                aria-label="Filter by role"
                className={`${selectClass} col-span-2 md:col-span-1`}
              >
                <option value="">All roles</option>
                <option value="user">Users</option>
                <option value="admin">Admins</option>
              </select>
            </div>
          </Disclosure>
        </div>

        {error && (
          <p className="shrink-0 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-auto">
          {loading ? (
            <Spinner label="Loading users…" />
          ) : rows.length === 0 ? (
            <div className="p-3">
              <EmptyState title="No users match these filters" hint="Try clearing the search." />
            </div>
          ) : (
            <>
              {/* Phones: one card per user, so nothing important sits off-screen */}
              <ul className="space-y-2 p-3 md:hidden">
                {rows.map((row) => (
                  <li key={row.id}>
                    <button
                      onClick={() => void selectUser(row.id)}
                      className={`w-full rounded-2xl border border-line bg-surface-2/50 p-3 text-left transition-colors active:bg-surface-3 ${
                        selectedId === row.id ? 'border-accent/50 bg-accent/5' : ''
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <Avatar name={row.name ?? row.email} guest={row.isGuest} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-sm font-semibold text-ink">
                              {row.name ?? (row.isGuest ? 'Guest' : 'Anonymous')}
                            </p>
                            {row.role === 'admin' && <Badge tone="admin">admin</Badge>}
                            {row.status === 'suspended' && <Badge tone="danger">suspended</Badge>}
                          </div>
                          <p className="truncate font-mono text-[11px] text-ink-2">
                            {row.isGuest ? `#${row.id.slice(0, 8)}` : row.email}
                          </p>
                        </div>
                        <ChevronRight size={16} className="shrink-0 text-ink-2" />
                      </div>
                      <div className="mt-2.5 flex items-center gap-3 border-t border-line/60 pt-2 text-[11px] text-ink-2">
                        <span>{row.counts.sessions} chats</span>
                        <span>{row.counts.messages} msgs</span>
                        <span>{row.counts.files} files</span>
                        <span className="ml-auto">{relativeTime(row.lastLogin)}</span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>

              {/* Desktop: the full table */}
              <table className="hidden w-full text-xs md:table">
                <thead>
                  <tr className="sticky top-0 z-10 border-b border-line bg-surface-2 text-[11px] font-semibold text-ink-2">
                    <th className="px-4 py-2.5 text-left">User</th>
                    <th className="px-3 py-2.5 text-left">Role</th>
                    <th className="px-3 py-2.5 text-left">Status</th>
                    <th className="px-3 py-2.5 text-right">Chats</th>
                    <th className="hidden px-3 py-2.5 text-right lg:table-cell">Messages</th>
                    <th className="hidden px-3 py-2.5 text-right lg:table-cell">Files</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">Last login</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => void selectUser(row.id)}
                      className={`cursor-pointer transition-colors hover:bg-surface-2 ${
                        selectedId === row.id ? 'bg-surface-2' : ''
                      }`}
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <Avatar name={row.name ?? row.email} guest={row.isGuest} size={28} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate font-medium text-ink">
                                {row.name ?? (row.isGuest ? 'Guest' : 'Anonymous')}
                              </p>
                              {row.isGuest && <Badge tone="guest">guest</Badge>}
                            </div>
                            <p className="truncate font-mono text-[11px] text-ink-2">
                              {row.isGuest ? `#${row.id.slice(0, 8)}` : row.email}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge tone={row.role === 'admin' ? 'admin' : 'neutral'}>
                          {row.role === 'admin' && <Shield size={10} />}
                          {row.role}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge tone={row.status === 'suspended' ? 'danger' : 'ok'}>
                          {row.status === 'suspended' ? <UserX size={10} /> : <UserCheck size={10} />}
                          {row.status}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-ink">
                        {row.counts.sessions}
                      </td>
                      <td className="hidden px-3 py-2.5 text-right tabular-nums text-ink-2 lg:table-cell">
                        {row.counts.messages}
                      </td>
                      <td className="hidden px-3 py-2.5 text-right tabular-nums text-ink-2 lg:table-cell">
                        {row.counts.files}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right text-[11px] text-ink-2">
                        {relativeTime(row.lastLogin)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {row.id === currentId ? (
                          <span className="text-[11px] italic text-ink-2">You</span>
                        ) : busyId === row.id ? (
                          <Loader2 size={14} className="ml-auto animate-spin text-ink-2" />
                        ) : (
                          <div
                            className="flex justify-end gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              onClick={() =>
                                void patchUser(row.id, {
                                  status: row.status === 'active' ? 'suspended' : 'active',
                                })
                              }
                              className="h-8 rounded-lg border border-line bg-surface px-2 text-[11px] font-medium text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink"
                            >
                              {row.status === 'active' ? 'Suspend' : 'Reactivate'}
                            </button>
                            {!row.isGuest && (
                              <button
                                onClick={() =>
                                  void patchUser(row.id, {
                                    role: row.role === 'user' ? 'admin' : 'user',
                                  })
                                }
                                className="h-8 rounded-lg border border-line bg-surface px-2 text-[11px] font-medium text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink"
                              >
                                {row.role === 'user' ? 'Promote' : 'Demote'}
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>

        <div className="shrink-0 border-t border-line bg-surface-2/40 px-3 md:px-4">
          <Pager
            offset={offset}
            total={total}
            limit={LIMIT}
            unit="user"
            onPage={(o) => setOffset(o)}
          />
        </div>
      </div>

      {selectedId && (
        <UserDetail
          detail={detail}
          isSelf={selectedId === currentId}
          busy={busyId === selectedId}
          onClose={() => {
            setSelectedId(null)
            setDetail(null)
          }}
          onPatch={(body) => void patchUser(selectedId, body)}
          onOpenSession={onOpenSession}
        />
      )}
    </div>
  )
}

/**
 * The detail pane. A fixed overlay on phones -- it used to render *below* the
 * table, so opening a user meant scrolling past twenty rows to find it -- and a
 * side panel from `md` up.
 */
function UserDetail({
  detail,
  isSelf,
  busy,
  onClose,
  onPatch,
  onOpenSession,
}: {
  detail: AdminUserDetail | null
  isSelf: boolean
  busy: boolean
  onClose: () => void
  onPatch: (body: { status?: 'active' | 'suspended'; role?: 'user' | 'admin' }) => void
  onOpenSession?: (sessionId: string) => void
}) {
  return (
    <aside className="fixed inset-0 z-40 flex flex-col bg-surface lg:static lg:z-auto lg:w-[360px] lg:shrink-0 lg:border-l lg:border-line">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <h3 className="truncate text-sm font-semibold text-ink">Profile</h3>
        <button
          onClick={onClose}
          aria-label="Close profile"
          className="flex size-10 items-center justify-center rounded-xl text-ink-2 hover:bg-surface-3 hover:text-ink lg:size-8"
        >
          <X size={18} />
        </button>
      </div>

      {!detail ? (
        <Spinner label="Loading profile…" />
      ) : (
        <>
          <div className="mx-auto min-h-0 w-full max-w-2xl flex-1 space-y-3 overflow-y-auto p-4">
            <div className="flex items-center gap-3">
              <Avatar
                name={detail.user.name ?? detail.user.email}
                guest={detail.user.isGuest}
                size={44}
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">
                  {detail.user.name ?? (detail.user.isGuest ? 'Guest' : 'Anonymous')}
                </p>
                <p className="truncate font-mono text-[11px] text-ink-2">
                  {detail.user.isGuest
                    ? `#${detail.user.id.slice(0, 8)}`
                    : detail.user.email}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Badge tone={detail.user.role === 'admin' ? 'admin' : 'neutral'}>
                    {detail.user.role}
                  </Badge>
                  <Badge tone={detail.user.status === 'active' ? 'ok' : 'danger'}>
                    {detail.user.status}
                  </Badge>
                  {detail.user.isGuest && <Badge tone="guest">guest</Badge>}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'Joined', value: new Date(detail.user.createdAt).toLocaleDateString() },
                { label: 'Logins', value: String(detail.user.loginCount) },
                { label: 'Messages today', value: String(detail.usage.messagesToday) },
                { label: 'Storage', value: formatBytes(detail.usage.storageBytes) },
              ].map((s) => (
                <div key={s.label} className="rounded-xl border border-line bg-surface p-2.5">
                  <p className="text-[11px] text-ink-2">{s.label}</p>
                  <p className="mt-0.5 text-sm font-semibold text-ink">{s.value}</p>
                </div>
              ))}
            </div>

            <Panel className="p-3">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink">
                <MessageSquare size={13} className="text-accent" />
                Recent conversations
                <span className="font-normal text-ink-2">({detail.sessions.length})</span>
              </p>
              {detail.sessions.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line p-3 text-center text-xs text-ink-2">
                  No conversations yet.
                </p>
              ) : (
                <div className="max-h-56 space-y-1.5 overflow-y-auto">
                  {detail.sessions.slice(0, 10).map((s) => (
                    <button
                      key={s.id}
                      onClick={() => onOpenSession?.(s.id)}
                      disabled={!onOpenSession}
                      className="flex w-full items-center gap-2 rounded-xl border border-line bg-surface p-2.5 text-left transition-colors enabled:hover:border-accent/50 enabled:hover:bg-surface-3"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-ink">{s.title}</span>
                        <span className="block text-[11px] text-ink-2">
                          {relativeTime(s.updatedAt)} · {s.messageCount} msgs
                          {s.deletedAt ? ' · deleted' : ''}
                        </span>
                      </span>
                      {onOpenSession && <ChevronRight size={14} className="shrink-0 text-ink-2" />}
                    </button>
                  ))}
                </div>
              )}
            </Panel>

            <Panel className="p-3">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink">
                <Activity size={13} className="text-accent" />
                Recent activity
              </p>
              {detail.activity.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line p-3 text-center text-xs text-ink-2">
                  Nothing logged.
                </p>
              ) : (
                <div className="max-h-56 space-y-1 overflow-y-auto">
                  {detail.activity.slice(0, 15).map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-line/60 bg-surface px-2.5 py-1.5"
                    >
                      <span className="truncate font-mono text-[11px] text-ink">{a.action}</span>
                      <span className="shrink-0 text-[11px] text-ink-2">
                        {formatDateTime(a.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          {/* Decisions live here rather than on the row: a mis-tap in a scrolling
              list should not be able to suspend somebody. */}
          {!isSelf && (
            <div className="shrink-0 space-y-2 border-t border-line bg-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <div className="grid grid-cols-2 gap-2">
                {detail.user.status === 'active' ? (
                  <button
                    className={btnDanger}
                    disabled={busy}
                    onClick={() => onPatch({ status: 'suspended' })}
                  >
                    <ShieldOff size={14} />
                    Suspend
                  </button>
                ) : (
                  <button
                    className={btnPrimary}
                    disabled={busy}
                    onClick={() => onPatch({ status: 'active' })}
                  >
                    <ShieldCheck size={14} />
                    Reactivate
                  </button>
                )}
                {!detail.user.isGuest ? (
                  detail.user.role === 'user' ? (
                    <button
                      className={btnSecondary}
                      disabled={busy}
                      onClick={() => onPatch({ role: 'admin' })}
                    >
                      Make admin
                    </button>
                  ) : (
                    <button
                      className={btnSecondary}
                      disabled={busy}
                      onClick={() => onPatch({ role: 'user' })}
                    >
                      Remove admin
                    </button>
                  )
                ) : (
                  <span />
                )}
              </div>
              {busy && (
                <p className="flex items-center justify-center gap-1.5 text-[11px] text-ink-2">
                  <Loader2 size={12} className="animate-spin" /> Applying…
                </p>
              )}
            </div>
          )}
        </>
      )}
    </aside>
  )
}
