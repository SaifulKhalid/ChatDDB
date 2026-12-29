import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Download, Loader2, Pencil, RotateCcw, TriangleAlert } from 'lucide-react'
import type { Message } from '../types'
import type { PublicFile } from '../lib/apiTypes'
import { Logo } from './Logo'
import { CopyButton } from './CopyButton'
import { AttachmentChip, chipFromPublicFile } from './AttachmentChip'
import { ThinkingIndicator } from './ThinkingIndicator'
import { StreamingMarkdown } from './StreamingMarkdown'
import { useSignedImageUrl, viewUrl } from '../lib/fileUrl'

interface MessageItemProps {
  message: Message
  isLast: boolean
  /** True while any turn is generating — hides edit/regenerate affordances */
  busy: boolean
  onRegenerate?: () => void
  /** Re-run the same turn on the default model. Absent while already on it. */
  onRetryDefault?: () => void
  onEdit?: (id: string, content: string) => void
}

function UserMessage({
  message,
  busy,
  onEdit,
}: {
  message: Message
  busy: boolean
  onEdit?: (id: string, content: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const editing = draft !== null

  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [draft])

  useEffect(() => {
    if (editing) textareaRef.current?.focus()
  }, [editing])

  if (editing) {
    const submit = () => {
      const trimmed = draft.trim()
      setDraft(null)
      if (trimmed && trimmed !== message.content) onEdit?.(message.id, trimmed)
    }
    return (
      <div className="flex flex-col items-end gap-2">
        <div className="w-full rounded-3xl bg-bubble px-4 py-3 md:max-w-[85%]">
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setDraft(null)
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
            }}
            rows={1}
            aria-label="Edit message"
            className="max-h-[50vh] w-full resize-none bg-transparent outline-none"
          />
        </div>
        <div className="flex items-center gap-2 text-sm">
          <button
            onClick={() => setDraft(null)}
            className="rounded-full border border-line px-3.5 py-1.5 hover:bg-surface-2"
          >
            Cancel
          </button>
          <button
            onClick={submit}
            className="rounded-full bg-ink px-3.5 py-1.5 text-surface hover:opacity-80"
          >
            Send
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="group flex flex-col items-end gap-1">
      <MessageAttachments message={message} />
      {/* An attachment-only message has no bubble to draw. */}
      {message.content.length > 0 && (
        <div className="max-w-[85%] rounded-3xl bg-bubble px-4 py-2.5 whitespace-pre-wrap">
          {message.content}
        </div>
      )}
      <div className="flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
        {message.content.length > 0 && <CopyButton text={message.content} label="Copy message" />}
        {onEdit && !busy && (
          <button
            onClick={() => setDraft(message.content)}
            className="rounded-lg p-1.5 text-ink-2 hover:bg-surface-3 hover:text-ink"
            aria-label="Edit message"
            title="Edit message"
          >
            <Pencil size={15} />
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * The attachments that were sent with a message.
 *
 * Read-only: images resolve through short-lived signed URLs inside the chip, so
 * reopening a conversation days later re-mints rather than showing a broken image.
 */
function MessageAttachments({ message }: { message: Message }) {
  const attachments = message.attachments
  // Memoised because `chipFromPublicFile` mints a fresh `File`; a new identity on
  // every render would re-trigger the chip's signed-URL effect each time.
  const chips = useMemo(
    () => (attachments ?? []).filter((f) => f.origin !== 'generated').map(chipFromPublicFile),
    [attachments],
  )
  if (chips.length === 0) return null
  return (
    <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
      {chips.map((chip) => (
        <AttachmentChip key={chip.localId} item={chip} compact />
      ))}
    </div>
  )
}

/**
 * A generated image, shown at size.
 *
 * Separate from `AttachmentChip` because the two answer different questions. A
 * chip says "this file came along with the message" and a 36px thumbnail is
 * enough for that. A generated image *is* the answer, so rendering it as a chip
 * would hide the only thing the user asked for.
 *
 * The signed URL and its one-shot expiry re-mint come from the shared hook, so
 * a conversation reopened after the 300-second TTL recovers here exactly as it
 * does in the chip.
 */
function GeneratedImage({ file }: { file: PublicFile }) {
  const { src, broken, onError } = useSignedImageUrl(file.id)

  if (broken) {
    return (
      <p className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm text-ink-2">
        This image is no longer available.
      </p>
    )
  }

  return (
    <figure className="my-2">
      {src ? (
        <img
          src={src}
          // The prompt is the only honest description we have of the pixels.
          alt={file.genPrompt ?? 'Generated image'}
          onError={onError}
          className="max-h-[420px] w-auto max-w-full rounded-xl border border-line"
        />
      ) : (
        // Fixed box rather than a bare spinner: without it the transcript reflows
        // when the image lands, jumping whatever the user was reading.
        <div className="flex aspect-square w-full max-w-sm items-center justify-center rounded-xl border border-line bg-surface-2">
          <Loader2 size={20} className="animate-spin text-ink-2" />
        </div>
      )}
      {file.genPrompt && (
        <figcaption className="mt-1.5 text-xs text-ink-2">{file.genPrompt}</figcaption>
      )}
      {/* Only once there is something to save. During the loading box the signed
          URL has not resolved, and in the `broken` branch above this whole
          component is replaced — so the button is never offered for bytes that
          cannot be fetched. */}
      {src && <ImageDownloadButton file={file} onFailure={onError} />}
    </figure>
  )
}

/**
 * Saves a generated image — these end up in lab reports, same as the SVG figures,
 * so it wears the same button as `SvgFigure`'s download rather than inventing a
 * second visual language for the same verb.
 *
 * Re-resolves through `viewUrl` on click instead of reusing the rendered `src`.
 * A signed URL lives 300 seconds and a conversation stays open far longer, so by
 * the time someone scrolls back and decides to keep an image, the link behind the
 * still-displayed `<img>` is usually dead. `viewUrl` re-mints anything with under
 * 30 seconds left, which makes the stale case a fresh download rather than a
 * saved 403 body with a `.png` on the end.
 */
function ImageDownloadButton({ file, onFailure }: { file: PublicFile; onFailure: () => void }) {
  const [failed, setFailed] = useState(false)

  return (
    <button
      type="button"
      onClick={() => {
        setFailed(false)
        viewUrl(file.id)
          .then((url) => {
            const a = document.createElement('a')
            a.href = url
            // Not the server's `Content-Disposition` filename: that header is
            // `inline` for images (so `<img>` renders rather than downloads),
            // and its filename is whatever the row happens to carry. Naming it
            // here means the saved file always has the right extension for its
            // actual bytes.
            a.download = `chatddb-${file.id}.${extensionFor(file.mimeType)}`
            a.click()
          })
          .catch(() => {
            // Same one-shot recovery the `<img>` itself gets: re-mint once, and
            // if that fails too the figure flips to "no longer available" and
            // takes this button with it. The caption covers the interim, so a
            // failed save never looks like a completed one.
            setFailed(true)
            onFailure()
          })
      }}
      className="mt-1.5 flex items-center gap-1 rounded-lg px-1.5 py-1 text-ink-2 hover:bg-surface-3 hover:text-ink"
      aria-label={failed ? 'Saving failed — try again' : 'Download image'}
      title={failed ? 'Saving failed — try again' : 'Download image'}
    >
      <Download size={13} />
      <span className="text-xs">{failed ? 'Try again' : 'Save'}</span>
    </button>
  )
}

/**
 * Filename extension for a generated image.
 *
 * Two cases is the entire domain — `worker/images.ts` sniffs exactly PNG and
 * JPEG magic bytes and rejects anything else — so this is a pair of branches
 * rather than a mime lookup. The fallback keeps an unexpected type from saving
 * without an extension, which is the one outcome the OS cannot open.
 */
function extensionFor(mimeType: string): string {
  if (mimeType === 'image/jpeg') return 'jpg'
  return 'png'
}

function AssistantMessage({
  message,
  isLast,
  onRegenerate,
  onRetryDefault,
}: {
  message: Message
  isLast: boolean
  onRegenerate?: () => void
  onRetryDefault?: () => void
}) {
  const showActions = !message.streaming && (message.content.length > 0 || !!message.error)
  const generated = useMemo(
    () => (message.attachments ?? []).filter((f) => f.origin === 'generated'),
    [message.attachments],
  )

  return (
    <div data-role="assistant" className="group flex gap-3 md:gap-4">
      <div className="mt-0.5 shrink-0">
        <Logo size={26} />
      </div>
      <div className="min-w-0 flex-1">
        {message.model && (
          <div className="mb-1 flex items-center gap-1.5">
            <span
              className="rounded bg-surface-3 px-1.5 py-0.5 text-[11px] font-medium text-ink-2"
              title={`Answered by ${message.model}`}
            >
              {message.model}
            </span>
          </div>
        )}
        {message.content.length === 0 && message.streaming ? (
          <ThinkingIndicator />
        ) : (
          <div className={`markdown ${message.streaming ? 'stream-cursor' : ''}`}>
            <StreamingMarkdown content={message.content} streaming={!!message.streaming} />
          </div>
        )}
        {generated.map((file) => (
          <GeneratedImage key={file.id} file={file} />
        ))}
        {message.error && (
          <div className="mt-2 max-w-xl rounded-2xl border border-danger/30 bg-danger/5 px-3.5 py-3">
            <div className="flex items-start gap-2.5">
              <TriangleAlert size={15} className="mt-0.5 shrink-0 text-danger" />
              <div className="min-w-0">
                <p className="text-sm leading-relaxed text-ink">{message.error}</p>
                {isLast && !message.streaming && (onRegenerate || onRetryDefault) && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    {onRegenerate && (
                      <button
                        type="button"
                        onClick={onRegenerate}
                        className="rounded-full bg-ink px-3 py-1.5 text-xs font-medium text-surface transition-opacity hover:opacity-85"
                      >
                        Try again
                      </button>
                    )}
                    {onRetryDefault && (
                      <button
                        type="button"
                        onClick={onRetryDefault}
                        className="rounded-full border border-line px-3 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:border-ink-2/40 hover:text-ink"
                      >
                        Retry with Autopilot
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        {showActions && (
          // Visible by default where there is no hover to reveal it: on a phone
          // the actions looked missing rather than hidden.
          <div
            className={`mt-1 flex items-center gap-0.5 transition-opacity ${
              isLast
                ? 'opacity-100'
                : 'opacity-100 md:opacity-0 md:focus-within:opacity-100 md:group-hover:opacity-100'
            }`}
          >
            {message.content.length > 0 && (
              <CopyButton text={message.content} label="Copy response" />
            )}
            {isLast && onRegenerate && !message.error && (
              <button
                onClick={onRegenerate}
                className="rounded-lg p-1.5 text-ink-2 hover:bg-surface-3 hover:text-ink"
                aria-label={message.error ? 'Try again' : 'Regenerate response'}
                title={message.error ? 'Try again' : 'Regenerate response'}
              >
                <RotateCcw size={15} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export const MessageItem = memo(function MessageItem({
  message,
  isLast,
  busy,
  onRegenerate,
  onRetryDefault,
  onEdit,
}: MessageItemProps) {
  return message.role === 'user' ? (
    <UserMessage message={message} busy={busy} onEdit={onEdit} />
  ) : (
    <AssistantMessage
      message={message}
      isLast={isLast}
      onRegenerate={onRegenerate}
      onRetryDefault={onRetryDefault}
    />
  )
})
