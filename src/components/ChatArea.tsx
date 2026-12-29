import { useEffect, useRef, useState } from 'react'
import { ArrowDown, FileText, Image as ImageIcon, Sigma, Waypoints } from 'lucide-react'
import type { Conversation } from '../types'
import type { PublicAiService } from '../lib/apiTypes'
import { MessageItem } from './MessageItem'
import { ServicePicker } from './ServicePicker'
import { Logo } from './Logo'

interface ChatAreaProps {
  conversation: Conversation | null
  streaming: boolean
  onRegenerate: () => void
  /** Re-run the failed turn on Autopilot. Omitted while Autopilot is selected. */
  onRetryDefault?: () => void
  onEditMessage: (id: string, content: string) => void
  /** `behavior` is the tile's: send now, prefill, or prefill and open the picker. */
  onSuggestion: (text: string, behavior?: 'send' | 'attach' | 'compose') => void
  /** The full catalogue — shown as the dropdown at the top of the chat. */
  services?: PublicAiService[]
  /** `null` means the catalogue's default entry (Autopilot). */
  model?: string | null
  onModelChange?: (id: string | null) => void
}

// Kept at four so the sm:grid-cols-2 grid stays a clean 2x2 with no orphan tile.
//
// These were generic developer prompts ("Explain how databases index data",
// "TypeScript debounce", "weekend project names") and they were the whole of
// onboarding: production shows 53 of 721 user messages are one of those four
// strings, verbatim. Meanwhile a third of real sessions are a lab manual, a
// photo of a question paper, or a PDF — none of which the tiles hinted at, so
// the first thing a new reader learned was that this is a coding chatbot.
//
// Each tile now names a thing the audience actually does. Two of them are
// attach-first: they prefill the composer and open the file picker, because a
// tile that only sends text cannot teach the upload path that carries most of
// the product's value. "Solve step by step" prefills without attaching so the
// reader can paste their own numbers before sending.
type Starter = {
  icon: typeof ImageIcon
  title: string
  hint: string
  prompt: string
  behavior: 'send' | 'attach' | 'compose'
}

const SUGGESTIONS: readonly Starter[] = [
  {
    icon: ImageIcon,
    title: 'Explain a photo',
    hint: 'A question paper, a slide, or a circuit diagram.',
    prompt: 'Explain what this image shows, step by step and in simple words.',
    behavior: 'attach',
  },
  {
    icon: FileText,
    title: 'Summarise a PDF',
    hint: 'Lecture notes, a lab manual, a question bank.',
    prompt: 'Summarise this document and list the key points I should remember.',
    behavior: 'attach',
  },
  {
    icon: Sigma,
    title: 'Solve step by step',
    hint: 'Every line of working, not just the answer.',
    prompt: 'Solve this step by step, showing every line of working:\n\n',
    behavior: 'compose',
  },
  {
    icon: Waypoints,
    title: 'Draw a diagram',
    hint: 'Signal-flow graphs, Nyquist plots, control loops.',
    prompt:
      'Draw a labelled signal-flow graph for a system with two forward paths and one feedback loop.',
    behavior: 'send',
  },
]

export function ChatArea({
  conversation,
  streaming,
  onRegenerate,
  onRetryDefault,
  onEditMessage,
  onSuggestion,
  services,
  model = null,
  onModelChange,
}: ChatAreaProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [pinnedToBottom, setPinnedToBottom] = useState(true)
  const messages = conversation?.messages ?? []
  const lastContent = messages.length ? messages[messages.length - 1].content : ''

  // Follow the stream while the user is at the bottom — rAF to avoid jank
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !pinnedToBottom) return
    let raf = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight
    })
    return () => cancelAnimationFrame(raf)
  }, [lastContent, messages.length, conversation?.id, pinnedToBottom])

  function handleScroll() {
    const el = scrollRef.current
    if (!el) return
    setPinnedToBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 120)
  }

  // Swapping models mid-stream would change the answer under the user's cursor,
  // so the picker locks while a turn is generating.
  const modelBar =
    services && services.length > 1 && onModelChange ? (
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line/70 px-3 py-2 md:px-4">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-2">Model</span>
        <ServicePicker
          services={services}
          value={model}
          onChange={onModelChange}
          disabled={streaming}
          disabledReason="Wait for this reply to finish before switching models."
          placement="down"
        />
      </div>
    ) : null

  if (!conversation || messages.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {modelBar}
        <div className="flex flex-1 flex-col items-center justify-center gap-9 overflow-y-auto px-4 py-10">
          <div className="empty-aura flex flex-col items-center gap-3 text-center">
            <div className="rounded-2xl bg-surface p-2.5 ring-1 ring-line">
              <Logo size={44} />
            </div>
            <h1 className="text-balance text-[1.7rem] font-semibold tracking-tight md:text-[2rem]">
              What are we working on?
            </h1>
            <p className="max-w-sm text-sm leading-relaxed text-ink-2">
              Ask anything — or drop in a lab manual, a slide, or a photo of the question.
            </p>
          </div>
          <div className="grid w-full max-w-2xl grid-cols-1 gap-2.5 sm:grid-cols-2">
            {SUGGESTIONS.map(({ icon: Icon, title, hint, prompt, behavior }) => (
              <button
                key={title}
                onClick={() => onSuggestion(prompt, behavior)}
                className="group/tile flex items-start gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-md"
              >
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-surface-3 text-ink-2 transition-colors group-hover/tile:bg-accent/10 group-hover/tile:text-accent">
                  <Icon size={16} />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{title}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-ink-2">{hint}</span>
                </span>
              </button>
            ))}
          </div>
          {/* Keyboard advice is desktop advice; on a phone it is just noise. */}
          <p className="hidden items-center gap-1.5 text-[11px] text-ink-2 sm:flex">
            <kbd className="rounded border border-line px-1.5 py-0.5 font-sans">Enter</kbd> to send
            <span className="text-ink-2/50">·</span>
            <kbd className="rounded border border-line px-1.5 py-0.5 font-sans">Shift</kbd>+
            <kbd className="rounded border border-line px-1.5 py-0.5 font-sans">Enter</kbd> for a new
            line
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {modelBar}
      <div className="relative flex-1 overflow-hidden">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="h-full overflow-y-auto"
        >
          <div className="mx-auto flex max-w-3xl flex-col gap-6 px-3 py-6 md:px-4">
            {messages.map((m, i) => (
              <MessageItem
                key={m.id}
                message={m}
                isLast={i === messages.length - 1 && m.role === 'assistant'}
                busy={streaming}
                onRegenerate={streaming ? undefined : onRegenerate}
                onRetryDefault={streaming ? undefined : onRetryDefault}
                onEdit={onEditMessage}
              />
            ))}
          </div>
        </div>
        {!pinnedToBottom && (
          <button
            onClick={() => {
              const el = scrollRef.current
              if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
              setPinnedToBottom(true)
            }}
            className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full border border-line bg-surface p-2 shadow-md hover:bg-surface-2"
            aria-label="Scroll to bottom"
          >
            <ArrowDown size={16} />
          </button>
        )}
      </div>
    </div>
  )
}
