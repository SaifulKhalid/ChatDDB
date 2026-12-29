/**
 * The model dropdown.
 *
 * Renders the public catalogue from `/api/me` — id, public name, one-line
 * description. It knows nothing about which upstream model answers a given
 * entry: `PublicAiService` cannot carry that.
 *
 * The catalogue's `default` entry (Autopilot) is selected when `value` is null,
 * which is what the server does with a request that omits `service`.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown, Sparkles } from 'lucide-react'
import type { PublicAiService } from '../lib/apiTypes'

interface ServicePickerProps {
  services: PublicAiService[]
  value: string | null
  onChange: (serviceId: string) => void
  disabled?: boolean
  disabledReason?: string
  /** Where the list opens from the trigger. The chat header uses `down`. */
  placement?: 'up' | 'down'
}

interface Option {
  id: string
  name: string
  title: string
  isDefault: boolean
}

export function ServicePicker({
  services,
  value,
  onChange,
  disabled,
  disabledReason,
  placement = 'down',
}: ServicePickerProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const options: Option[] = services.map((s) => ({
    id: s.id,
    name: s.name,
    // The seeded description is written for this spot. `Always {name}.` is the
    // fallback for a service added without one.
    title: s.description ?? `Always ${s.name}.`,
    isDefault: s.default,
  }))

  const selected =
    options.find((o) => o.id === value) ?? options.find((o) => o.isDefault) ?? options[0]

  useEffect(() => {
    if (!open) return
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey as unknown as EventListener)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey as unknown as EventListener)
    }
  }, [open])

  if (!selected) return null

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (disabled) return
    if (!open && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) {
      e.preventDefault()
      setOpen(true)
      return
    }
    if (!open) return
    const at = options.indexOf(selected!)
    const last = options.length - 1
    let next: number | null = null
    switch (e.key) {
      case 'ArrowDown':
        next = at === last ? 0 : at + 1
        break
      case 'ArrowUp':
        next = at === 0 ? last : at - 1
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = last
        break
      case 'Enter':
      case ' ':
        setOpen(false)
        return
      case 'Escape':
        setOpen(false)
        return
      default:
        return
    }
    e.preventDefault()
    if (next !== null) {
      onChange(options[next].id)
      const n = next
      requestAnimationFrame(() => {
        listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-opt]')[n]?.focus()
      })
    }
  }

  return (
    <div ref={rootRef} className="relative flex items-center">
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
        onKeyDown={onKeyDown}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={disabled ? (disabledReason ?? selected.title) : selected.title}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40 shrink-0 ${
          selected.isDefault
            ? 'border-accent/30 bg-accent/10 text-accent hover:bg-accent/15'
            : 'border-line bg-surface text-ink hover:bg-surface-3'
        }`}
      >
        {selected.isDefault && <Sparkles size={11} className="shrink-0" />}
        <span className="max-w-[110px] truncate sm:max-w-none">{selected.name}</span>
        <ChevronDown
          size={11}
          className={`shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          ref={listRef}
          role="listbox"
          aria-label="AI model"
          onKeyDown={onKeyDown}
          className={`absolute right-0 z-30 max-h-[60vh] w-max min-w-[240px] max-w-[calc(100vw-32px)] overflow-y-auto rounded-xl border border-line bg-surface py-1 shadow-xl ${
            placement === 'up' ? 'bottom-full mb-2' : 'top-full mt-2'
          }`}
        >
          {options.map((opt) => {
            const on = opt === selected
            return (
              <button
                key={opt.id}
                type="button"
                data-opt
                role="option"
                aria-selected={on}
                disabled={disabled}
                onClick={() => {
                  onChange(opt.id)
                  setOpen(false)
                }}
                title={disabled ? (disabledReason ?? opt.title) : opt.title}
                className={`flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors disabled:opacity-40 ${
                  on ? 'bg-accent/10 text-accent' : 'hover:bg-surface-2'
                }`}
              >
                <span
                  className={`mt-0.5 size-3 shrink-0 rounded-full border-2 ${
                    on ? 'border-accent bg-accent' : 'border-line'
                  }`}
                  aria-hidden
                />
                <span className="min-w-0 flex-1">
                  <span className={`block text-xs font-semibold ${on ? 'text-accent' : 'text-ink'}`}>
                    {opt.name}
                  </span>
                  <span className="block text-[11px] leading-snug text-ink-2">{opt.title}</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
