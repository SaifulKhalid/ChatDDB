/**
 * Shared building blocks for the admin console.
 *
 * The panel is read on a phone as often as a laptop, so every list here has two
 * shapes: cards under `md`, a table above it. Tables are what makes a dense
 * directory scannable, but a 640px-wide table on a 390px screen hides the
 * column that says what happened -- which is the only reason to open the panel.
 *
 * Tap targets stay at 40px on small screens (`h-10`) and tighten to 32-36px
 * once a pointer is likely, and inputs are 16px on mobile so iOS does not zoom
 * the page when one takes focus.
 */

import type { ReactNode } from 'react'
import { ChevronDown, Loader2 } from 'lucide-react'

export function Panel({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`rounded-2xl border border-line bg-surface-2/50 ${className}`}>
      {children}
    </section>
  )
}

export function PanelHeader({
  title,
  hint,
  action,
}: {
  title: string
  hint?: string
  action?: ReactNode
}) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 pt-3.5 pb-2">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-ink-2">{hint}</p>}
      </div>
      {action}
    </div>
  )
}

const TONES = {
  neutral: 'bg-surface-3 text-ink-2',
  accent: 'bg-accent/10 text-accent',
  admin: 'bg-purple-500/10 text-purple-600 dark:text-purple-400',
  guest: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  ok: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  warn: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  danger: 'bg-red-500/10 text-red-600 dark:text-red-400',
} as const

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: keyof typeof TONES
  children: ReactNode
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${TONES[tone]}`}
    >
      {children}
    </span>
  )
}

export function StatTile({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint?: string
}) {
  return (
    <div className="rounded-2xl border border-line bg-surface-2/50 p-3.5">
      <p className="text-xs font-medium text-ink-2">{label}</p>
      <p className="mt-1 text-2xl font-bold leading-none text-ink tabular-nums md:text-xl">{value}</p>
      {hint && <p className="mt-1.5 text-[11px] leading-tight text-ink-2">{hint}</p>}
    </div>
  )
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16">
      <Loader2 size={24} className="animate-spin text-ink-2" />
      <p className="text-xs text-ink-2">{label}</p>
    </div>
  )
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-10 text-center">
      <p className="text-sm font-medium text-ink">{title}</p>
      {hint && <p className="mt-1 text-xs text-ink-2">{hint}</p>}
    </div>
  )
}

export function Pager({
  offset,
  total,
  limit,
  unit,
  onPage,
}: {
  offset: number
  total: number
  limit: number
  unit: string
  onPage: (offset: number) => void
}) {
  if (total <= limit) {
    return (
      <p className="px-1 py-3 text-xs text-ink-2">
        {total} {unit}
        {total === 1 ? '' : 's'}
      </p>
    )
  }
  return (
    <div className="flex items-center justify-between gap-3 px-1 py-3">
      <p className="text-xs text-ink-2 tabular-nums">
        {offset + 1}–{Math.min(offset + limit, total)} of {total}
      </p>
      <div className="flex items-center gap-2">
        <button
          disabled={offset === 0}
          onClick={() => onPage(Math.max(0, offset - limit))}
          className={btnSecondary}
        >
          Previous
        </button>
        <button
          disabled={offset + limit >= total}
          onClick={() => onPage(offset + limit)}
          className={btnSecondary}
        >
          Next
        </button>
      </div>
    </div>
  )
}

/**
 * A filter block that folds away on phones.
 *
 * Open by default would push the first result below the fold, but hiding the
 * filters outright makes them undiscoverable -- so the toggle carries a count of
 * what is currently applied, and desktop ignores it entirely.
 */
export function Disclosure({
  open,
  onToggle,
  label = 'Filters',
  activeCount = 0,
  trailing,
  children,
}: {
  open: boolean
  onToggle: (open: boolean) => void
  label?: string
  activeCount?: number
  /** Sits beside the toggle on phones, where the toggle row would otherwise waste a line. */
  trailing?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="md:contents">
      <div className="flex items-center gap-2 md:hidden">
        <button
          onClick={() => onToggle(!open)}
          aria-expanded={open}
          className="flex h-10 flex-1 items-center justify-between rounded-xl border border-line bg-surface px-3 text-sm font-medium text-ink"
        >
          <span className="flex items-center gap-2">
            {label}
            {activeCount > 0 && <Badge tone="accent">{activeCount}</Badge>}
          </span>
          <ChevronDown
            size={16}
            className={`text-ink-2 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </button>
        {trailing}
      </div>
      <div
        className={`${open ? 'grid' : 'hidden'} gap-2 md:flex md:flex-wrap md:items-center md:gap-2`}
      >
        {children}
      </div>
    </div>
  )
}

export const inputClass =
  'h-10 w-full rounded-xl border border-line bg-surface px-3 text-base text-ink outline-none placeholder:text-ink-2 focus:border-accent/60 md:h-9 md:text-xs'

export const selectClass =
  'h-10 w-full rounded-xl border border-line bg-surface px-2 text-base text-ink outline-none focus:border-accent/60 md:h-9 md:w-auto md:text-xs'

export const btnPrimary =
  'inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-ink px-4 text-sm font-medium text-surface transition-opacity hover:opacity-85 disabled:opacity-40 md:h-9 md:text-xs'

export const btnSecondary =
  'inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-sm font-medium text-ink transition-colors hover:bg-surface-3 disabled:opacity-40 md:h-9 md:text-xs'

export const btnDanger =
  'inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 text-sm font-medium text-red-600 transition-colors hover:bg-red-500/15 disabled:opacity-40 dark:text-red-400 md:h-9 md:text-xs'

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

/** "just now", "12m ago", "3h ago", "5d ago". Admin rows are scanned, not read. */
export function relativeTime(ts: number | null): string {
  if (!ts) return 'never'
  const delta = Date.now() - ts
  if (delta < 60_000) return 'just now'
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h ago`
  if (delta < 7 * 86_400_000) return `${Math.floor(delta / 86_400_000)}d ago`
  return new Date(ts).toLocaleDateString()
}

export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function Avatar({
  name,
  guest,
  size = 36,
}: {
  name: string | null
  guest: boolean
  size?: number
}) {
  return (
    <span
      style={{ width: size, height: size }}
      className={`flex shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ${
        guest ? 'bg-amber-600' : 'bg-accent'
      }`}
    >
      {guest ? 'G' : (name ?? '?').charAt(0).toUpperCase()}
    </span>
  )
}
