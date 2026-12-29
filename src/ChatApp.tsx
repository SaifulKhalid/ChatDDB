import { useEffect, useRef, useState } from 'react'
import { Moon, PanelLeft, Sun, X } from 'lucide-react'
import type { Conversation, Message } from './types'
import { newId } from './types'
import type { Theme } from './lib/theme'
import { useAuth } from './lib/auth'
import { apiFetch, errorText, isRateLimit } from './lib/apiClient'
import { type ChatRequest, streamChat, generateImage, listSessions, getTranscript, createSession, renameSession, deleteSession, importSessions } from './lib/api'
import { loadConversations, localHistoryImported, markLocalHistoryImported, loadModelChoice, saveModelChoice } from './lib/storage'
import type { PublicFile, SessionSummary, TranscriptMessage } from './lib/apiTypes'
import { prepareImage } from './lib/image'
import { uploadFile } from './lib/upload'
import type { PendingAttachment } from './components/AttachmentChip'
import { Sidebar } from './components/Sidebar'
import { ChatArea } from './components/ChatArea'
import { Composer } from './components/Composer'
import { UserMenu } from './components/UserMenu'
import { navigate } from './lib/router'

export function ChatApp({ theme, onToggleTheme }: { theme: Theme; onToggleTheme: () => void }) {
  const { quota, services, isAdmin, imageGeneration, isGuest, linkGoogleAccount, busy } = useAuth()

  // `null` is Auto: no `model` field on the request, so the Worker resolves its
  // configured default *and* keeps its backup gateway. Naming a model instead
  // pins the answer to that model — see `chainFor` in `worker/routes/chat.ts`.
  const [model, setModel] = useState<string | null>(() => loadModelChoice())

  // A stored id the catalogue no longer lists would earn a 400 on every send, so
  // it decays to Auto. Runs once `services` arrives, since it starts out empty.
  useEffect(() => {
    if (model !== null && services.length > 0 && !services.some((s) => s.id === model)) {
      setModel(null)
      saveModelChoice(null)
    }
  }, [model, services])

  // What the composer gates attachments on. Auto has no single answer before the
  // request is made, so it falls back to the entry the catalogue flags as the
  // default — the service the Worker will in fact resolve.
  const activeService =
    services.find((s) => s.id === model) ?? services.find((s) => s.default) ?? services[0]

  // ---- 3.1 State shape ---------------------------------------------------
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [loadingList, setLoadingList] = useState(true)
  const [loadingTranscript, setLoadingTranscript] = useState(false)
  const [streaming, setStreaming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(() => window.matchMedia('(min-width: 768px)').matches)
  const [notice, setNotice] = useState<string | null>(null)
  const [importPrompt, setImportPrompt] = useState<Conversation[] | null>(null)
  const [pending, setPending] = useState<PendingAttachment[]>([])
  /** Text handed to the composer by an empty-state tile. Cleared once applied. */
  const [draft, setDraft] = useState<{ id: number; text: string; attach?: boolean } | null>(null)
  const [imageMode, setImageMode] = useState(false)
  const [guestBannerDismissed, setGuestBannerDismissed] = useState(
    () => sessionStorage.getItem('chatddb_guest_banner_dismissed') === 'true',
  )

  const abortRef = useRef<AbortController | null>(null)
  const loadedRef = useRef<Set<string>>(new Set())
  const latest = useRef({ conversations, activeId })
  useEffect(() => { latest.current = { conversations, activeId } }, [conversations, activeId])

  // Close sidebar when viewport crosses into mobile
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)')
    const onChange = (e: MediaQueryListEvent) => {
      if (!e.matches) setSidebarOpen(false)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------

  function toConversation(s: SessionSummary): Conversation {
    return {
      id: s.id,
      title: s.title,
      titleSource: s.titleSource,
      messages: [],
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    }
  }

  function patchConversation(id: string, fn: (c: Conversation) => Conversation) {
    setConversations((prev) => prev.map((c) => (c.id === id ? fn(c) : c)))
  }

  function setMessages(id: string, fn: (m: Message[]) => Message[]) {
    patchConversation(id, (c) => ({ ...c, messages: fn(c.messages) }))
  }

  function toMessage(m: TranscriptMessage): Message {
    return {
      id: m.id,
      role: m.role,
      content: m.content,
      createdAt: m.createdAt,
      model: m.model ?? undefined,
      error: m.error ?? undefined,
      attachments: m.attachments.length > 0 ? m.attachments : undefined,
    }
  }

  // -----------------------------------------------------------------------
  // 3.2 Load the list on mount
  // -----------------------------------------------------------------------

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await listSessions(100)
        if (cancelled) return
        setConversations((prev) => {
          // Merged, not replaced. A first message typed while this snapshot was
          // in flight creates its session on the server, and the snapshot cannot
          // contain it: replacing the list would erase the turn being watched.
          const fromServer = res.sessions.map(toConversation)
          const known = new Set(fromServer.map((c) => c.id))
          const local = prev.filter((c) => !known.has(c.id))
          return [...local, ...fromServer].sort((a, b) => b.updatedAt - a.updatedAt)
        })
      } catch (err) {
        if (!cancelled) setError(errorText(err))
      } finally {
        if (!cancelled) setLoadingList(false)
      }
    })()
    return () => { cancelled = true }
  }, [])

  // -----------------------------------------------------------------------
  // 3.3 Select a conversation → lazy transcript load
  // -----------------------------------------------------------------------

  async function selectConversation(id: string) {
    setActiveId(id)
    setSidebarOpen(false)
    if (loadedRef.current.has(id)) return
    setLoadingTranscript(true)
    try {
      const { session, messages } = await getTranscript(id)
      loadedRef.current.add(id)
      patchConversation(id, (c) => ({
        ...c,
        title: session.title,
        titleSource: session.titleSource,
        updatedAt: session.updatedAt,
        messages: messages.map(toMessage),
      }))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setLoadingTranscript(false)
    }
  }

  // -----------------------------------------------------------------------
  // 3.4 New chat
  // -----------------------------------------------------------------------

  function newChat() {
    abortRef.current?.abort()
    setActiveId(null)
    setSidebarOpen(false)
  }

  // -----------------------------------------------------------------------
  // 3.5 The one send path — runTurn
  // -----------------------------------------------------------------------

  type TurnInput =
    | { kind: 'send'; content: string; attachments?: string[] }
    | { kind: 'edit'; content: string; replaceFromMessageId: string }
    /** `model` overrides the picker for this turn only — the error card's
     *  "Retry with Autopilot" needs it, since `setModel(null)` has not landed in
     *  this closure by the time the request is built. */
    | { kind: 'regenerate'; model?: string | null }

  async function runTurn(input: TurnInput) {
    if (streaming) return
    setError(null)
    setNotice(null)

    // ---- 1. Ensure session exists — optimistic for new chats ------------
    let sessionId = latest.current.activeId
    let tempId: string | null = null
    if (!sessionId) {
      if (input.kind !== 'send') return
      tempId = `temp-${newId()}`
      const optimisticConv: Conversation = {
        id: tempId,
        title: 'New chat',
        titleSource: 'placeholder',
        messages: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      setConversations((prev) => [optimisticConv, ...prev])
      loadedRef.current.add(tempId)
      setActiveId(tempId)
      sessionId = tempId
      // Now create real session in background
      try {
        const created = await createSession()
        const realId = created.id
        // Replace temp id with real id
        setConversations((prev) => prev.map((c) => c.id === tempId ? { ...toConversation(created), messages: c.messages } : c))
        loadedRef.current.delete(tempId!)
        loadedRef.current.add(realId)
        setActiveId(realId)
        sessionId = realId
      } catch (err) {
        // Remove optimistic conversation on failure
        setConversations((prev) => prev.filter((c) => c.id !== tempId))
        loadedRef.current.delete(tempId!)
        setActiveId(null)
        setError(errorText(err))
        return
      }
    }
    const sid = sessionId

    // ---- 2. Optimistic local mutation -----------------------------------
    const sentFiles: PublicFile[] =
      input.kind === 'send' && input.attachments?.length
        ? input.attachments
            .map((id) => pending.find((p) => p.remote?.id === id)?.remote)
            .filter((f): f is PublicFile => !!f)
        : []

    const assistantLocalId = newId()
    setMessages(sid, (prev) => {
      let next = prev
      if (input.kind === 'edit') {
        const at = next.findIndex((m) => m.id === input.replaceFromMessageId)
        if (at >= 0) next = next.slice(0, at)
      }
      if (input.kind === 'regenerate') {
        if (next.length && next[next.length - 1].role === 'assistant') next = next.slice(0, -1)
      }
      if (input.kind !== 'regenerate') {
        next = [...next, {
          id: newId(),
          role: 'user',
          content: input.content,
          createdAt: Date.now(),
          attachments: sentFiles.length > 0 ? sentFiles : undefined,
        }]
      }
      return [...next, { id: assistantLocalId, role: 'assistant', content: '', createdAt: Date.now(), streaming: true }]
    })

    // ---- 3. Stream -------------------------------------------------------
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setStreaming(true)

    let acc = ''
    let targetId = assistantLocalId
    // Throttled commits: accumulate immediately, flush to React at most once per frame.
    let pendingAcc: string | null = null
    let raf: number | null = null
    let scheduled = false

    const flush = () => {
      scheduled = false
      raf = null
      if (pendingAcc === null || ctrl.signal.aborted) return
      const snapshot = pendingAcc
      pendingAcc = null
      const tid = targetId
      setMessages(sid, (m) =>
        m.map((x) => (x.id === tid ? { ...x, content: snapshot } : x)))
    }
    const scheduleFlush = () => {
      if (scheduled) return
      scheduled = true
      raf = requestAnimationFrame(flush)
    }

    try {
      // `model` rides on all three kinds, regenerate included: re-rolling a reply
      // under the model now selected is the point of picking one. Omitted for
      // Auto, and an omitted field is what the Worker reads as "you choose".
      const chosenModel = input.kind === 'regenerate' && input.model !== undefined ? input.model : model
      const req: ChatRequest = {
        ...(input.kind === 'regenerate'
          ? { sessionId: sid, regenerate: true }
          : input.kind === 'edit'
            ? { sessionId: sid, content: input.content, replaceFromMessageId: input.replaceFromMessageId }
            : { sessionId: sid, content: input.content, attachments: input.attachments }),
        ...(chosenModel ? { service: chosenModel, model: chosenModel } : {}),
      }

      // The session is named in the same batch as the message insert, before a
      // single token leaves the Worker — but the session itself may be created
      // by this very request, so wait for the stream to open. Polling from the
      // click would spend its retries before the row exists and lose the race.
      let titleAsked = false

      for await (const delta of streamChat(req, ctrl.signal, (meta) => {
        if (meta.messageId) {
          targetId = meta.messageId
        }
        if (meta.model) {
          const modelUsed = meta.model
          setMessages(sid, (m) =>
            m.map((x) =>
              x.id === assistantLocalId || x.id === targetId
                ? { ...x, model: modelUsed }
                : x,
            ),
          )
        }
        if (meta.generatedFile) {
          const gen = meta.generatedFile
          setMessages(sid, (m) =>
            m.map((x) =>
              x.id === assistantLocalId || x.id === targetId
                ? { ...x, id: meta.messageId ?? x.id, attachments: [gen] }
                : x,
            ),
          )
        } else if (meta.generatedFileId) {
          const fileId = meta.generatedFileId
          apiFetch(`/api/files/${fileId}`)
            .then((r) => r.json() as Promise<{ file: PublicFile }>)
            .then((res) => {
              if (res?.file) {
                setMessages(sid, (m) =>
                  m.map((x) =>
                    x.id === assistantLocalId || x.id === targetId
                      ? { ...x, attachments: [res.file] }
                      : x,
                  ),
                )
              }
            })
            .catch(() => {})
        } else if (meta.messageId) {
          setMessages(sid, (m) =>
            m.map((x) => (x.id === assistantLocalId ? { ...x, id: meta.messageId! } : x)),
          )
        }
        // Only a `send` consumed the tray. Clearing it on edit/regenerate would
        // silently discard files the user had queued for their next message.
        if (input.kind === 'send') setPending([])
      })) {
        if (!titleAsked) {
          titleAsked = true
          void refreshTitleIfPlaceholder(sid)
        }
        acc += delta
        pendingAcc = acc
        scheduleFlush()
      }
      // Flush any pending frame before marking complete, unless aborted.
      if (pendingAcc !== null && !ctrl.signal.aborted) {
        if (raf !== null) cancelAnimationFrame(raf)
        flush()
      }
    } catch (err) {
      const msg = ctrl.signal.aborted ? undefined : errorText(err)
      // The failed turn gets the message in its own bubble, with the retry
      // buttons; a banner repeating it just says it twice. The banner is for the
      // one case a bubble cannot cover: an answer that stopped mid-sentence, so
      // what is on screen needs explaining above it.
      if (msg && acc) setError(isRateLimit(err) ? `${msg} Try again shortly.` : msg)
      setMessages(sid, (m) => m.map((x) =>
        x.streaming ? { ...x, streaming: false, error: acc ? undefined : (msg ?? 'Stopped.') } : x))
    } finally {
      setStreaming(false)
      abortRef.current = null
      setMessages(sid, (m) => m.map((x) => (x.streaming ? { ...x, streaming: false } : x)))
      patchConversation(sid, (c) => ({ ...c, updatedAt: Date.now() }))
      void refreshTitleIfPlaceholder(sid)
    }
  }

  // -----------------------------------------------------------------------
  // 3.5b The image path — runImageTurn
  // -----------------------------------------------------------------------

  /**
   * Generates an image and drops it into the conversation.
   *
   * A sibling of `runTurn` rather than a branch inside it: `POST /api/images`
   * returns one JSON object instead of a token stream, so there is no
   * accumulator, no meta callback, and no pacing. What it shares is the shape of
   * the optimistic update — user turn, then a placeholder assistant turn that is
   * replaced when the real ids arrive.
   *
   * `streaming` is reused for the busy state so the composer disables and the
   * Stop button appears. Stop aborts the *fetch*, not the generation: the
   * neurons are already committed by then, so the image still lands server-side
   * and will appear when the conversation is next loaded. Discarding it locally
   * while keeping it in the transcript is the honest outcome — it was paid for.
   */
  async function runImageTurn(prompt: string) {
    if (streaming) return
    setError(null)

    let sessionId = latest.current.activeId
    if (!sessionId) {
      try {
        const created = await createSession()
        sessionId = created.id
        setConversations((prev) => [toConversation(created), ...prev])
        loadedRef.current.add(created.id)
        setActiveId(created.id)
      } catch (err) {
        setError(errorText(err))
        return
      }
    }
    const sid = sessionId

    const assistantLocalId = newId()
    setMessages(sid, (prev) => [
      ...prev,
      { id: newId(), role: 'user', content: prompt, createdAt: Date.now() },
      { id: assistantLocalId, role: 'assistant', content: '', createdAt: Date.now(), streaming: true },
    ])

    const ctrl = new AbortController()
    abortRef.current = ctrl
    setStreaming(true)

    try {
      const res = await generateImage({ sessionId: sid, prompt }, ctrl.signal)
      setMessages(sid, (m) =>
        m.map((x) =>
          x.id === assistantLocalId
            ? {
                ...x,
                id: res.messageId,
                // Matches ASSISTANT_NOTE in worker/routes/images.ts. The image
                // beside it is the real answer.
                content: 'Here is the image you asked for.',
                attachments: [res.file],
                streaming: false,
              }
            : x,
        ),
      )
    } catch (err) {
      const msg = ctrl.signal.aborted ? undefined : errorText(err)
      if (msg) setError(isRateLimit(err) ? `${msg} Try again shortly.` : msg)
      setMessages(sid, (m) =>
        m.map((x) =>
          x.id === assistantLocalId
            ? { ...x, streaming: false, error: msg ?? 'Stopped.' }
            : x,
        ),
      )
    } finally {
      setStreaming(false)
      abortRef.current = null
      patchConversation(sid, (c) => ({ ...c, updatedAt: Date.now() }))
      void refreshTitleIfPlaceholder(sid)
    }
  }

  /**
   * Picks up the name the Worker claimed from the first message.
   *
   * The claim is in the same D1 batch as the message insert, so it is committed
   * before the response opens and one short fetch is normally enough. The
   * retries cover a read that lands a few hundred milliseconds behind; they used
   * to be measured in seconds because naming used to happen in `waitUntil`,
   * after the stream closed.
   */
  const TITLE_POLL_DELAYS_MS = [250, 800, 2_000]

  async function refreshTitleIfPlaceholder(sid: string) {
    const before = latest.current.conversations.find((x) => x.id === sid)
    if (!before || before.titleSource !== 'placeholder') return

    for (const delay of TITLE_POLL_DELAYS_MS) {
      await new Promise((r) => setTimeout(r, delay))

      // Re-read each pass: the user may have renamed or deleted the chat while
      // we were waiting, and neither should be overwritten by a late arrival.
      const current = latest.current.conversations.find((x) => x.id === sid)
      if (!current || current.titleSource !== 'placeholder') return

      try {
        const res = await listSessions(20)
        const fresh = res.sessions.find((s) => s.id === sid)
        if (!fresh) return
        if (fresh.titleSource !== 'placeholder') {
          patchConversation(sid, (x) => ({
            ...x,
            title: fresh.title,
            titleSource: fresh.titleSource,
          }))
          return
        }
      } catch {
        /* cosmetic only — keep the placeholder and try again */
      }
    }
  }

  // -----------------------------------------------------------------------
  // 3.6 Stop, rename, delete
  // -----------------------------------------------------------------------

  function stop() { abortRef.current?.abort() }

  async function rename(id: string, title: string) {
    const previous = latest.current.conversations.find((c) => c.id === id)
    if (!previous) return
    // `titleSource` flips with the title: the server freezes it as `manual`, and
    // an in-flight title poll must see that immediately rather than after the
    // round-trip, or it could still overwrite the name being typed.
    patchConversation(id, (c) => ({ ...c, title, titleSource: 'manual' }))
    try { await renameSession(id, title) }
    catch (err) {
      patchConversation(id, (c) => ({
        ...c,
        title: previous.title,
        titleSource: previous.titleSource,
      }))
      setError(errorText(err))
    }
  }

  async function remove(id: string) {
    const snapshot = latest.current.conversations
    setConversations((prev) => prev.filter((c) => c.id !== id))
    if (latest.current.activeId === id) setActiveId(null)
    loadedRef.current.delete(id)
    try { await deleteSession(id) }
    catch (err) { setConversations(snapshot); setError(errorText(err)) }
  }

  // -----------------------------------------------------------------------
  // 3.7 One-time localStorage import
  // -----------------------------------------------------------------------

  const importRef = useRef(false)

  useEffect(() => {
    if (importRef.current) return
    importRef.current = true
    if (localHistoryImported()) return
    const local = loadConversations()
    if (local.length === 0) { markLocalHistoryImported(); return }
    setImportPrompt(local)
  }, [])

  async function doImport(local: Conversation[]) {
    const payload = local
      .slice(0, 200)
      .map((c) => ({
        title: c.title,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        messages: c.messages
          .slice(0, 400)
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .map((m) => ({ role: m.role, content: m.content, createdAt: m.createdAt })),
      }))
    try {
      const res = await importSessions(payload)
      markLocalHistoryImported()
      const list = await listSessions(100)
      setConversations(list.sessions.map(toConversation))
      setNotice(`Imported ${res.imported.sessions} conversations.`)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setImportPrompt(null)
    }
  }

  // -----------------------------------------------------------------------
  // 4.8 Attachment glue
  // -----------------------------------------------------------------------

  async function attach(files: File[]) {
    const max = quota?.maxAttachmentsPerMessage ?? 4
    const room = max - pending.length
    if (room <= 0) {
      setError(`You can attach at most ${max} file${max !== 1 ? 's' : ''} per message.`)
      return
    }
    // Refuse the overflow out loud — a silent `slice` looks like the picker
    // dropped files at random.
    if (files.length > room) {
      setError(`Only ${room} more file${room !== 1 ? 's' : ''} can be attached to this message (limit ${max}).`)
    }

    for (const file of files.slice(0, room)) {
      const localId = newId()
      const controller = new AbortController()
      setPending((p) => [...p, { localId, file, status: 'preparing', progress: 0, controller }])

      try {
        const isPdf = file.type === 'application/pdf'
        const prepared = isPdf ? file : await prepareImage(file, quota?.maxImageBytes ?? 10_485_760)
        // pdf.js is ~40% of the bundle and only a PDF upload needs it, so the
        // module is fetched on first use rather than on page load.
        const extraction = isPdf ? await (await import('./lib/pdfClient')).extractPdfText(prepared) : null

        updateAttachment(localId, { status: 'uploading' })
        const remote = await uploadFile({
          file: prepared,
          sessionId: latest.current.activeId ?? undefined,
          extraction,
          signal: controller.signal,
          onProgress: (f) => updateAttachment(localId, { progress: f }),
        })
        updateAttachment(localId, { status: 'done', progress: 1, remote })
      } catch (err) {
        updateAttachment(localId, { status: 'failed', error: errorText(err) })
      }
    }
  }

  function updateAttachment(localId: string, patch: Partial<PendingAttachment>) {
    setPending((p) => p.map((x) => (x.localId === localId ? { ...x, ...patch } : x)))
  }

  function removeAttachment(localId: string) {
    // Side effects stay OUT of the updater: React may invoke it more than once
    // (StrictMode in dev, re-entrant renders in prod), which would abort twice
    // and fire a duplicate DELETE.
    const hit = pending.find((x) => x.localId === localId)
    hit?.controller?.abort()
    if (hit?.remote) void apiFetch(`/api/files/${hit.remote.id}`, { method: 'DELETE' }).catch(() => {})
    setPending((p) => p.filter((x) => x.localId !== localId))
  }

  // -----------------------------------------------------------------------
  // 3.8 Wire the existing components
  // -----------------------------------------------------------------------

  const active = conversations.find((c) => c.id === activeId) ?? null

  return (
    <div className="flex h-full overflow-hidden">
      <Sidebar
        conversations={conversations}
        activeId={activeId}
        open={sidebarOpen}
        loading={loadingList}
        onClose={() => setSidebarOpen(false)}
        onNewChat={newChat}
        onSelect={selectConversation}
        onRename={rename}
        onDelete={remove}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex items-center justify-between border-b border-line px-3 py-2">
          <div className="flex items-center gap-1">
            <button
              onClick={() => setSidebarOpen((v) => !v)}
              className="rounded-lg p-2 text-ink-2 hover:bg-surface-3 hover:text-ink"
              aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
              title="Toggle sidebar"
            >
              <PanelLeft size={20} />
            </button>
            <h2 className="truncate px-1 text-base font-semibold lg:hidden">
              {active ? active.title : 'ChatDDB'}
              <span className="ml-1 text-xs font-normal text-accent">by LabDDB</span>
            </h2>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={onToggleTheme}
              className="rounded-lg p-2 text-ink-2 hover:bg-surface-3 hover:text-ink"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title="Toggle theme"
            >
              {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            <UserMenu onOpenAdmin={isAdmin ? () => navigate('/admin') : undefined} />
          </div>
        </header>

        {isGuest && !guestBannerDismissed && (
          <div className="mx-3 mt-2 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-accent/25 bg-accent/[0.08] px-4 py-2 text-xs text-ink sm:text-sm">
            <span className="flex-1 min-w-[200px]">
              Guest chats stay in this browser. Sign in with Google to keep them.
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void linkGoogleAccount()}
                disabled={busy}
                className="rounded-full bg-accent px-3 py-1 text-xs font-medium text-white transition hover:bg-accent/90 disabled:opacity-50"
              >
                Sign in to save
              </button>
              <button
                onClick={() => {
                  setGuestBannerDismissed(true)
                  sessionStorage.setItem('chatddb_guest_banner_dismissed', 'true')
                }}
                className="rounded-lg p-1 text-ink-2 hover:bg-surface-3 hover:text-ink"
                aria-label="Dismiss banner"
                title="Dismiss"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        )}

        {notice && (
          <div className="mx-3 mt-2 rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-sm text-accent">
            {notice}
          </div>
        )}

        {importPrompt && (
          <div className="mx-3 mt-2 flex items-center gap-3 rounded-lg border border-line bg-surface-2 px-4 py-3 text-sm">
            <span className="flex-1 text-ink-2">
              Import {importPrompt.length} conversation{importPrompt.length !== 1 ? 's' : ''} from your browser storage?
            </span>
            <button
              onClick={() => { void doImport(importPrompt) }}
              className="rounded-full bg-ink px-3.5 py-1.5 text-sm text-surface hover:opacity-80"
            >
              Import
            </button>
            <button
              onClick={() => { markLocalHistoryImported(); setImportPrompt(null) }}
              className="rounded-full border border-line px-3.5 py-1.5 text-sm text-ink-2 hover:bg-surface-3"
            >
              Not now
            </button>
          </div>
        )}

        {error && (
          <div className="mx-3 mt-2 flex items-start justify-between gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">
            <span className="flex-1">{error}</span>
            <button onClick={() => setError(null)} className="shrink-0 rounded p-1 hover:bg-red-500/10" aria-label="Dismiss">✕</button>
          </div>
        )}

        <ChatArea
          conversation={active}
          streaming={streaming}
          onRegenerate={() => void runTurn({ kind: 'regenerate' })}
          onRetryDefault={
            model
              ? () => {
                  // Switching is part of the offer, not a hidden side effect:
                  // the picker moves to Autopilot so the next turn stays there.
                  setModel(null)
                  saveModelChoice(null)
                  void runTurn({ kind: 'regenerate', model: null })
                }
              : undefined
          }
          onEditMessage={(id, content) => void runTurn({ kind: 'edit', content, replaceFromMessageId: id })}
          onSuggestion={(text, behavior) =>
            behavior === 'send' || !behavior
              ? void runTurn({ kind: 'send', content: text })
              : setDraft({ id: Date.now(), text, attach: behavior === 'attach' })
          }
          services={services}
          model={model}
          onModelChange={(id) => { setModel(id); saveModelChoice(id) }}
        />

        <Composer
          disabled={loadingTranscript}
          streaming={streaming}
          draft={draft}
          onDraftUsed={() => setDraft(null)}
          onSend={(text, attachmentIds) =>
            imageMode
              ? void runImageTurn(text)
              : void runTurn({ kind: 'send', content: text, attachments: attachmentIds })
          }
          onStop={stop}
          attachments={pending}
          onAttach={(files) => void attach(files)}
          onRemoveAttachment={removeAttachment}
          canAttachImages={model === null ? services.some((s) => s.vision) : activeService?.vision}
          canAttachDocuments={activeService?.documents}
          maxAttachments={quota?.maxAttachmentsPerMessage}
          canGenerateImages={imageGeneration}
          imageMode={imageMode}
          onToggleImageMode={() => setImageMode((v) => !v)}
          services={services}
          model={model}
          onModelChange={(id) => { setModel(id); saveModelChoice(id) }}
        />
      </div>
    </div>
  )
}
