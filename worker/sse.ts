/**
 * Bridges the upstream provider stream to the frontend's SSE contract.
 *
 * We re-emit rather than pass through, which buys three things:
 *  - a guaranteed shape (`data: {"choices":[{"delta":{"content":"…"}}]}` then
 *    `data: [DONE]`), whatever framing quirks the upstream provider has;
 *  - reasoning tokens dropped, since `gpt-5.6-sol` is a reasoning model and the
 *    UI has nowhere to put them;
 *  - a way to report a mid-stream failure, as a `data: {"error":{…}}` frame,
 *    after the response headers have already been committed.
 *
 * ## Upstream Streaming Normalisation
 *
 * Some gateways wait for the full completion upstream and then synthesise a one-frame
 * SSE response — the chunk comes back as `"id":"chatcmpl_temp"` carrying the
 * entire answer, so even a long reply arrives as a single delta. This Worker
 * relays that faithfully and as fast as it can; re-chunking it into a
 * progressive typing effect is the client's job (see `paced()` in
 * src/lib/api.ts). Doing it here was tried and removed: Workers pin `Date.now()`
 * between I/O, so a paced loop cannot measure its own drift and reliably
 * overshot its budget by 2–4×, while also billing that sleep as wall-clock time.
 *
 * ## The persistence tap
 *
 * `toClientStream` takes an optional `onComplete`, called once with the full
 * assistant text and whatever usage numbers upstream reported. That is how the
 * assistant turn reaches D1 without the write sitting between the user and their
 * tokens: the frames go out, and the tap fires afterwards inside
 * `ctx.waitUntil`. It is a passive observer — it cannot change a frame, and a tap
 * that throws is swallowed, because a failed database write must not truncate a
 * reply the user is already reading.
 *
 * ## The tool peek
 *
 * `peekToolCalls` is the other half of this file, and it runs *before*
 * `toClientStream` rather than inside it. It reads just enough of an upstream
 * response to tell "the model wants to run a tool" from "the model is
 * answering", and on the second it hands back a replay so nothing is lost. It
 * lives here because it is stream surgery, and it is separate from the pumps for
 * the same reason the failover loop lives above `createChatCompletion`: nothing
 * that can restart a turn may sit downstream of the first byte to the client.
 *
 * ## The figure gate
 *
 * Every byte of assistant text passes through a `FigureGate` on its way to both
 * the client *and* `sink.parts`, so the copy persisted to D1 is the same
 * sanitised text the reader saw. It holds back ```` ```svg ```` blocks until
 * they are complete and cleaned; see `lib/figureGate.ts` for why that does not
 * conflict with the no-restart invariant above.
 *
 * There is deliberately no switch for it. `SVG_DIAGRAMS` decides whether the
 * *prompt* invites figures, but the gate runs regardless, because "no
 * unsanitised svg fence ever reaches a browser" is worth keeping as an
 * invariant with no off position — a user can always ask the model to echo SVG
 * back at them, feature flag or not.
 */

import type { ToolCall } from './adapters/types.ts'
import { FigureGate } from './lib/figureGate.ts'

const encoder = new TextEncoder()

export function contentFrame(text: string): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`)
}

export function errorFrame(message: string, type = 'stream_error'): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify({ error: { message, type } })}\n\n`)
}

export function doneFrame(): Uint8Array {
  return encoder.encode('data: [DONE]\n\n')
}

/** A comment line, flushed first so intermediaries open the stream promptly. */
export function commentFrame(text: string): Uint8Array {
  return encoder.encode(`: ${text}\n\n`)
}

interface UpstreamChunk {
  choices?: {
    delta?: {
      content?: unknown
      reasoning_content?: unknown
      reasoning?: unknown
      tool_calls?: unknown
    }
    message?: { content?: unknown; tool_calls?: unknown }
    finish_reason?: string | null
  }[]
  usage?: {
    prompt_tokens?: unknown
    completion_tokens?: unknown
    total_tokens?: unknown
  }
  error?: { message?: unknown; type?: unknown }
  message?: unknown
}

export interface StreamUsage {
  promptTokens: number | null
  completionTokens: number | null
  totalTokens: number | null
}

/** What the stream turned out to be, once it is over. */
export interface StreamResult {
  /** Everything sent to the client, concatenated. Empty on an immediate failure. */
  text: string
  /**
   * `'stop'` for a clean finish, `'aborted'` when the client hung up, `'error'`
   * when a frame carried a failure, or whatever upstream reported.
   */
  finishReason: string
  /** Present only when upstream sent a usage block; otherwise the caller estimates. */
  usage: StreamUsage | null
  /** The error message shown to the user, if the stream ended in one. */
  error: string | null
}

export type StreamTap = (result: StreamResult) => void

/** Mutable accumulator shared by the pumps and `toClientStream`. */
interface Sink {
  parts: string[]
  finishReason: string | null
  usage: StreamUsage | null
  error: string | null
  gate: FigureGate
}

function newSink(): Sink {
  return { parts: [], finishReason: null, usage: null, error: null, gate: new FigureGate() }
}

/**
 * The one way assistant text leaves this file.
 *
 * Both pumps go through here rather than writing `contentFrame` directly, so
 * there is a single place where the figure gate can hold bytes back — and so
 * `sink.parts`, which becomes the stored transcript, can never drift from what
 * was actually sent.
 */
async function emit(
  text: string,
  out: WritableStreamDefaultWriter<Uint8Array>,
  sink: Sink,
): Promise<void> {
  for (const piece of await sink.gate.push(text)) {
    sink.parts.push(piece)
    await out.write(contentFrame(piece))
  }
}

/**
 * Releases whatever the gate is still holding, at end of stream.
 *
 * Called before the terminating frame on every path, including the failure
 * ones: a reply that died mid-figure should show a truncated figure and say so,
 * not lose the figure and the prose that preceded it.
 */
async function drainGate(
  out: WritableStreamDefaultWriter<Uint8Array>,
  sink: Sink,
): Promise<void> {
  try {
    for (const piece of await sink.gate.flush()) {
      sink.parts.push(piece)
      await out.write(contentFrame(piece))
    }
  } catch (err) {
    // The client has usually just hung up. Nothing left to tell them.
    console.warn('[chatddb] figure gate flush failed: %s', describe(err))
  }
}

/**
 * Parses one SSE payload into a chunk, or null when it does not carry one.
 *
 * `try { JSON.parse(x) }` is not the guard it looks like. `JSON.parse('null')`
 * *succeeds* and returns `null`, so the catch only ever fires on malformed JSON
 * — and every reader below then does `chunk.error` or `chunk.choices` on null and
 * throws a `TypeError` that kills the stream mid-answer.
 *
 * That is not hypothetical. Certain upstream relays emit a literal `data: null` frame
 * mid-stream for `claude-opus-5` and never for `gpt-5.6-sol`: their
 * Anthropic-to-OpenAI re-serialiser has no OpenAI shape for one of Anthropic's
 * native events (a `ping`, on the evidence of where it lands) and writes the
 * JSON for "nothing" instead of dropping the frame.
 *
 * So anything that is not a non-null object is reported the same way an
 * unparseable frame is: a frame with nothing in it, to be skipped. Every parse of
 * an upstream payload in this file goes through here — a bare `JSON.parse` at any
 * of them is the bug coming back.
 */
function parseChunk(payload: string): UpstreamChunk | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch {
    return null
  }
  // Arrays pass, and harmlessly: every read below is a miss on one. Excluding
  // them would only add a branch that no upstream has ever exercised.
  return typeof parsed === 'object' && parsed !== null ? (parsed as UpstreamChunk) : null
}

/** Pulls the assistant text out of one upstream SSE payload, if it has any. */
function extractContent(chunk: UpstreamChunk): string | null {
  const choice = chunk.choices?.[0]
  if (!choice) return null
  const delta = choice.delta?.content
  if (typeof delta === 'string' && delta.length > 0) return delta
  // Some relays send a whole message instead of a delta on the final chunk.
  const whole = choice.message?.content
  if (typeof whole === 'string' && whole.length > 0) return whole
  return null
}

function extractError(chunk: UpstreamChunk): string | null {
  if (chunk.error) {
    const message = chunk.error.message
    return typeof message === 'string' ? message : JSON.stringify(chunk.error)
  }
  const status = (chunk as unknown as { status?: unknown; error?: unknown }).status
  if (status === 'failed') {
    return 'Upstream response generation failed'
  }
  return null
}

/** Model and vendor ids the reader should never see, in any error copy. */
const VENDOR_ID =
  /\b(gpt|chatgpt|o[1-9](?:-[\w.-]+)?|claude|deepseek\w*|gemini\w*|gemma\w*|llama\w*|qwen\w*|kimi\w*|mistral\w*|grok\w*|glm\w*|openai|anthropic|@cf\/[\w./-]+)\b/i

/**
 * Rewrites gateway error copy into something the reader can act on.
 *
 * Upstream errors are written for the account holder, not for the person in the
 * chat. Production stores "Billing verification failed. Please check your payment
 * method." against a student's turn, and other frames name the upstream model
 * outright ("GPT-5.3 service is temporarily unavailable") — an id the rest of
 * this Worker is careful never to leak. HTTP failures already go through
 * `adapters/errors.ts`; this is the same scrub for the failures that arrive
 * inside a stream, after a successful response has already begun.
 */
function sanitizeUpstreamError(message: string, serviceName: string): string {
  const text = message.replace(/\s+/g, ' ').trim().slice(0, 300)
  if (!text) return `${serviceName} is temporarily unavailable. Please try again.`
  if (/billing|payment|wallet|balance|subscription|credit/i.test(text)) {
    return `${serviceName} is unavailable right now. Try another model, or try again in a few minutes.`
  }
  if (/quota|budget|allowance|rate limit|too many requests/i.test(text)) {
    return `${serviceName} has reached its limit for now. Try another model, or come back a little later.`
  }
  if (/configuration|credential|unauthori[sz]ed|forbidden|api[ _-]?key/i.test(text)) {
    return `${serviceName} is unavailable right now. Try another model.`
  }
  if (/temporarily unavailable|service is unavailable|overloaded/i.test(text)) {
    return `${serviceName} is temporarily unavailable. Please try again shortly.`
  }
  // Anything still naming a model or a vendor would break the one rule this
  // Worker keeps everywhere else: the reader sees the service they picked.
  return VENDOR_ID.test(text)
    ? `${serviceName} is unavailable right now. Try another model.`
    : text
}


/**
 * Did this chunk carry reasoning and nothing else?
 *
 * Only used to explain an empty completion: a turn that thought and then stopped
 * is a different failure from one that answered with nothing, and the reader
 * deserves to be told which.
 */
function hasReasoning(chunk: UpstreamChunk): boolean {
  const delta = chunk.choices?.[0]?.delta
  if (!delta) return false
  for (const value of [delta.reasoning_content, delta.reasoning]) {
    if (typeof value === 'string' ? value.length > 0 : value != null) return true
  }
  return false
}

/**
 * What to say when a turn ends with nothing to show.
 *
 * Kept here rather than inline so both pumps phrase it the same way. The first
 * case is the one worth knowing about: upstream finished with `tool_calls` and no
 * content, which means the model asked for a tool after the peek had already
 * committed the turn to prose and the call was dropped. It should no longer
 * happen — a reasoning preamble does not spend the lookahead — but if it does,
 * "empty response" is the wrong story to tell the user.
 */
function emptyCompletionMessage(finishReason: string | null, sawReasoning: boolean): string {
  if (finishReason === 'tool_calls') {
    return 'The model tried to attach an image but the reply came back empty. Try again.'
  }
  if (sawReasoning) {
    return 'The model returned only its reasoning, not an answer. Try again or rephrase.'
  }
  return 'The model returned an empty response. Try again or rephrase the prompt.'
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Reads a usage block, when upstream sends one.
 *
 * Requested via `stream_options.include_usage`; upstream does not always
 * honour it, which is why `token_source` in `chat_messages` records whether a
 * count came from upstream or from our own character estimate.
 */
function extractUsage(chunk: UpstreamChunk): StreamUsage | null {
  const usage = chunk.usage
  if (!usage) return null
  const promptTokens = num(usage.prompt_tokens)
  const completionTokens = num(usage.completion_tokens)
  const totalTokens = num(usage.total_tokens)
  if (promptTokens === null && completionTokens === null && totalTokens === null) return null
  return { promptTokens, completionTokens, totalTokens }
}

/**
 * Reads an upstream SSE body and writes normalised frames to `out`.
 * Never throws: failures are written as error frames so the client always
 * sees a terminated stream.
 */
async function pumpEventStream(
  body: ReadableStream<Uint8Array>,
  out: WritableStreamDefaultWriter<Uint8Array>,
  sink: Sink,
  serviceName: string,
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let sawContent = false
  /** Reasoning arrived but no visible text did. Only used to explain a dead turn. */
  let sawReasoning = false

  const handleLine = async (line: string): Promise<boolean> => {
    // `:` comments are keep-alives; anything that is not a data field is noise.
    if (!line.startsWith('data:')) return false
    const payload = line.slice(5).trim()
    if (!payload) return false
    if (payload === '[DONE]') return true

    // A frame carrying nothing — unparseable, or the `data: null` upstream
    // sends for Claude. Skipping it is right either way: it is not content, not
    // an error, and not the end of the stream.
    const chunk = parseChunk(payload)
    if (!chunk) return false

    const missing = extractError(chunk)
    const err = missing === null ? null : sanitizeUpstreamError(missing, serviceName)
    if (err) {
      sink.error = err
      sink.finishReason = 'error'
      // Before the error frame, not after: a figure interrupted by an upstream
      // failure should appear above the failure, in the order it happened.
      await drainGate(out, sink)
      await out.write(errorFrame(err, 'upstream_error'))
      return true
    }

    if (hasReasoning(chunk)) sawReasoning = true

    // Usage often rides on a final choice-less chunk, so read it before bailing
    // out on "no content here".
    const usage = extractUsage(chunk)
    if (usage) sink.usage = usage
    const reason = chunk.choices?.[0]?.finish_reason
    if (typeof reason === 'string' && reason.length > 0) sink.finishReason = reason

    const text = extractContent(chunk)
    if (text !== null) {
      // Tracks what *upstream* sent, not what the gate let through — a chunk
      // that is entirely the start of a figure emits nothing yet, and must not
      // be mistaken for an empty completion.
      sawContent = true
      await emit(text, out, sink)
    }
    return false
  }

  try {
    let finished = false
    while (!finished) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      // Split on line boundaries; SSE data fields are single lines here, and a
      // trailing partial line stays in the buffer until more bytes arrive.
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const raw of lines) {
        if (await handleLine(raw.trim())) {
          finished = true
          break
        }
      }
    }
    if (!finished) {
      buffer += decoder.decode()
      for (const raw of buffer.split('\n')) {
        if (await handleLine(raw.trim())) break
      }
    }
    await drainGate(out, sink)
    if (!sawContent && sink.error === null) {
      const message = emptyCompletionMessage(sink.finishReason, sawReasoning)
      if (sink.finishReason === 'tool_calls') {
        console.error('[chatddb] upstream finished with tool_calls and no content; the call was dropped')
      }
      sink.error = message
      sink.finishReason = 'error'
      await out.write(errorFrame(message, 'empty_completion'))
    }
  } catch (err) {
    if (isAbort(err)) {
      sink.finishReason = 'aborted'
    } else {
      const message = `Stream interrupted: ${err instanceof Error ? err.message : String(err)}`
      sink.error = message
      sink.finishReason = 'error'
      // The stream died mid-figure. Salvage the partial one — `flush()` closes,
      // sanitises and labels it — then report the failure underneath.
      await drainGate(out, sink)
      await out.write(errorFrame(message)).catch(() => {})
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

/**
 * Handles an upstream response that came back as one JSON body rather than a
 * stream — happens when a relay ignores `stream: true`.
 */
async function pumpJsonBody(
  res: Response,
  out: WritableStreamDefaultWriter<Uint8Array>,
  sink: Sink,
  serviceName: string,
): Promise<void> {
  try {
    // Via text, not `res.json()`: a body of `null` parses to null, and the same
    // TypeError that used to kill the streaming path would kill this one.
    const chunk = parseChunk(await res.text())
    if (!chunk) {
      const message = 'The model returned an empty response.'
      sink.error = message
      sink.finishReason = 'error'
      await out.write(errorFrame(message, 'empty_completion'))
      return
    }
    const missing = extractError(chunk)
    const err = missing === null ? null : sanitizeUpstreamError(missing, serviceName)
    if (err) {
      sink.error = err
      sink.finishReason = 'error'
      await out.write(errorFrame(err, 'upstream_error'))
      return
    }
    const usage = extractUsage(chunk)
    if (usage) sink.usage = usage
    const reason = chunk.choices?.[0]?.finish_reason
    if (typeof reason === 'string' && reason.length > 0) sink.finishReason = reason

    const text = extractContent(chunk)
    if (text) {
      await emit(text, out, sink)
      await drainGate(out, sink)
    } else {
      const message = emptyCompletionMessage(sink.finishReason, hasReasoning(chunk))
      sink.error = message
      sink.finishReason = 'error'
      await out.write(errorFrame(message, 'empty_completion'))
    }
  } catch (err) {
    if (isAbort(err)) {
      sink.finishReason = 'aborted'
    } else {
      const message = `Could not read the model response: ${describe(err)}`
      sink.error = message
      sink.finishReason = 'error'
      await drainGate(out, sink)
      await out.write(errorFrame(message)).catch(() => {})
    }
  }
}

/**
 * Converts an upstream response into a client-facing SSE stream.
 * Returns immediately; the body fills in as upstream bytes arrive.
 *
 * `onComplete` fires exactly once, after the last frame is written, with the
 * assembled text. It is called synchronously, so anything asynchronous it starts
 * must be handed to `ctx.waitUntil` by the tap itself — which is exactly what
 * `routes/chat.ts` does with its D1 writes.
 */
export function toClientStream(
  res: Response,
  onComplete?: StreamTap,
  onFirstByte?: () => void,
  /** Public service name, for the error copy the reader ends up seeing. */
  serviceName = 'AI service',
): ReadableStream<Uint8Array> {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const writer = writable.getWriter()
  const isEventStream = (res.headers.get('content-type') ?? '').includes('text/event-stream')
  const sink = newSink()

  void (async () => {
    let firstByteFired = false
    const fireFirstByte = () => {
      if (!firstByteFired) {
        firstByteFired = true
        onFirstByte?.()
      }
    }

    try {
      await writer.write(commentFrame('chatddb stream open'))
      fireFirstByte()
      if (isEventStream && res.body) {
        await pumpEventStream(res.body, writer, sink, serviceName)
      } else {
        await pumpJsonBody(res, writer, sink, serviceName)
      }
      await writer.write(doneFrame())
    } catch (err) {
      if (isAbort(err)) {
        sink.finishReason = 'aborted'
      } else {
        const message = describe(err)
        sink.error = message
        sink.finishReason = 'error'
        // Harmless if a pump already drained: a flushed gate holds nothing and
        // returns no pieces the second time.
        await drainGate(writer, sink)
        await writer.write(errorFrame(message)).catch(() => {})
        await writer.write(doneFrame()).catch(() => {})
      }
    } finally {
      await writer.close().catch(() => {})
      if (onComplete) {
        try {
          onComplete({
            text: sink.parts.join(''),
            finishReason: sink.finishReason ?? 'stop',
            usage: sink.usage,
            error: sink.error,
          })
        } catch (err) {
          // A tap must never be able to break a stream the client already read.
          console.error('stream tap failed', err)
        }
      }
    }
  })()

  return readable
}

// ---------------------------------------------------------------------------
// Tool calls
// ---------------------------------------------------------------------------

/**
 * The model asked to run a tool. Nothing was shown to the client.
 *
 * There is no `res` to hand on: a tool-call response carries no prose, so the
 * caller executes the tool and asks again rather than streaming this.
 */
export interface PeekedToolCalls {
  kind: 'tool'
  calls: ToolCall[]
}

/**
 * The model answered normally.
 *
 * `res` is a *replay* of the original — the bytes already read, followed by the
 * rest of the live stream — so the caller can hand it to `toClientStream` and
 * nothing is lost or duplicated.
 */
export interface PeekedText {
  kind: 'text'
  res: Response
}

export type PeekResult = PeekedToolCalls | PeekedText

/**
 * Looks at an upstream response just far enough to tell a tool call from prose.
 *
 * ## Why this has to exist
 *
 * `routes/chat.ts` must know whether the model wants a tool *before*
 * `toClientStream` writes its first frame, because once a byte reaches the
 * client the turn is committed — that is the invariant the route ladder in
 * `orchestrator.ts` is built around (a candidate is only failed over before its
 * first byte lands). But the only way to know is to read the body, and reading
 * the body is
 * exactly what would consume it. So this reads, decides, and then hands back
 * either the assembled calls or a response that replays what it read.
 *
 * The alternative — asking with `stream: false` on the tool-offering leg — was
 * rejected: it would turn every reply into a single blob for whichever gateway
 * genuinely streams, in exchange for deleting the twenty lines of replay below.
 *
 * ## The shape this parses, and how it was established
 *
 * Measured against `openai/gpt-6.2-sol` through Wireseal, 5/5 runs. Two findings
 * drive the code:
 *
 *  - The call arrives as **`delta.tool_calls`**, OpenAI's fragmented form, and
 *    the first frame carries `id`, `type`, `index` and `function.name` with an
 *    **empty** `function.arguments`. So the decision is available on frame one,
 *    which is what makes peeking cheap.
 *  - `function.arguments` is then split across roughly **150 further frames**,
 *    one token each. They have to be concatenated before `JSON.parse` — a parse
 *    of any single frame fails.
 *
 * `message.tool_calls` is accepted too, for a relay that sends a whole message
 * on one frame, the same way `extractContent` already tolerates both.
 *
 * ## A tool call still wins when prose comes first
 *
 * The rule used to be "first signal wins": content before a call meant the call
 * was dropped. Production showed what that costs — 29% of image-intent turns
 * ended with the model promising a picture, the gateway billing ~273 completion
 * tokens for the call, and nothing at all being attached. The model was obeying
 * `TOOL_USE_CLAUSE`, which until now asked it to introduce the image in one
 * sentence; writing that sentence first was enough to lose the call.
 *
 * So a content frame no longer decides the turn on its own. It starts a bounded
 * lookahead instead, and the turn is prose only if no call appears within it.
 * The bound is what keeps this honest, because the invariant above still holds:
 * nothing may reach the client until the decision is made, so every frame read
 * here is a frame the user waits for.
 *
 * Two things stop the lookahead early, and in practice one of them almost always
 * fires first:
 *
 *  - **A terminal frame** — `finish_reason` or `[DONE]`. Nothing after it can
 *    change the verdict. Many gateways send ordinary prose as a single blob (see
 *    above), so this lands one frame after the content and the budget is never
 *    touched: the common path pays one extra `read()` on an already-finished
 *    stream.
 *  - **`LOOKAHEAD_FRAMES`** — the backstop for a gateway that genuinely streams
 *    prose token by token, where waiting for a terminal frame would mean
 *    buffering the whole reply. It caps the added latency at that many frames.
 *
 * Only frames the reader can see spend that budget. Reasoning, role
 * announcements and usage blocks cost nothing, because none of them put a
 * character on screen — and a reasoning model may think for a minute before it
 * calls `generate_image`. Charging that minute to the budget is how the call was
 * lost: the peek gave up mid-thought, handed a content-free stream to the pump,
 * and the reader was told the model had answered with nothing.
 *
 * The preamble itself is discarded when a call is found. Keeping it would mean
 * threading buffered bytes through `runToolLoop` and out the far side of a
 * second upstream request, and it is not worth it: the second round writes its
 * own introduction from `TOOL_RESULT_OK`, which is the sentence the user wanted
 * in the first place.
 */
export async function peekToolCalls(res: Response): Promise<PeekResult> {
  const isEventStream = (res.headers.get('content-type') ?? '').includes('text/event-stream')

  // A relay that ignored `stream: true`. One JSON body, so there is nothing to
  // peek at — read it whole and rebuild it for the caller.
  if (!isEventStream || !res.body) {
    const text = await res.text()
    const partials = new Map<number, PartialToolCall>()
    // Not JSON, or JSON carrying nothing: either way there is no call in it, and
    // replaying it verbatim lets the pump decide what it was.
    const chunk = parseChunk(text)
    if (chunk) {
      const raw = chunk.choices?.[0]?.message?.tool_calls ?? chunk.choices?.[0]?.delta?.tool_calls
      if (Array.isArray(raw)) for (const call of raw) mergeToolCall(partials, call)
    }
    const calls = assembleToolCalls(partials)
    if (calls.length > 0) return { kind: 'tool', calls }
    return { kind: 'text', res: rebuild(res, text) }
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  /**
   * Every raw chunk read, kept so the text path can replay byte-for-byte.
   *
   * Unbounded in principle, bounded in practice by `maxOutputTokens` — tens of
   * kilobytes. Kept even after a tool call is spotted, so that a call which
   * turns out to be unusable can still fall back to replaying the original.
   */
  const head: Uint8Array[] = []
  const partials = new Map<number, PartialToolCall>()
  let pending = ''
  let sawTool = false
  /** A content frame has been seen, so the lookahead below is running. */
  let sawText = false
  /** Content frames inspected since that first one, against `LOOKAHEAD_FRAMES`. */
  let looked = 0
  let totalBytes = 0
  /** Bytes read since the first content frame: the latency the budget is about. */
  let contentBytes = 0
  /** When the first content frame landed. Null while the model is still thinking. */
  let firstContentTime: number | null = null
  const startedAt = performance.now()

  try {
    // Labelled because the budget and the terminal frame are both decided while
    // walking the lines of a chunk, and both have to leave the read loop, not
    // just the line loop.
    scan: while (true) {
      const next = await reader.read()
      if (next.done) break
      head.push(next.value)
      totalBytes += next.value.byteLength
      if (sawText) contentBytes += next.value.byteLength

      // Reasoning and role frames cost the reader nothing, so they do not spend
      // the budget — only a never-ending pre-content stream is capped, and
      // generously. See the note on `MAX_PEEK_TOTAL_BYTES`.
      if (!sawTool) {
        if (firstContentTime === null) {
          if (totalBytes >= MAX_PEEK_TOTAL_BYTES || performance.now() - startedAt >= MAX_PEEK_TOTAL_MS) {
            break scan
          }
        } else if (
          contentBytes >= MAX_PEEK_BYTES ||
          performance.now() - firstContentTime >= MAX_PEEK_TIME_MS
        ) {
          break scan
        }
      }

      pending += decoder.decode(next.value, { stream: true })

      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const raw of lines) {
        const line = raw.trim()
        const verdict = inspectLine(line, partials)

        if (verdict === 'tool') {
          // Committed. Keep reading to assemble tool arguments.
          sawTool = true
          continue
        }
        if (sawTool) {
          if (isTerminalFrame(line)) break scan
          continue
        }

        if (!sawText) {
          // Anything before the first content frame — a role frame, an empty
          // delta — tells us nothing and does not start the clock.
          if (verdict !== 'text') continue
          sawText = true
          firstContentTime = performance.now()
        } else if (verdict === 'text' && ++looked >= LOOKAHEAD_FRAMES) {
          break scan
        }

        // Prose that has finished is prose: no call can follow a terminal frame.
        if (isTerminalFrame(line)) break scan
      }
    }
  } catch (err) {
    // The stream broke while we were looking at it. Replaying is still the right
    // move: `pumpEventStream` will hit the same failure and turn it into the
    // error frame the client already knows how to render.
    console.warn('[chatddb] tool peek failed, replaying stream: %s', err)
    return { kind: 'text', res: replay(res, head, reader) }
  }

  const calls = sawTool ? assembleToolCalls(partials) : []
  if (calls.length > 0) return { kind: 'tool', calls }
  // Plain text, a lookahead that expired without a call, or a call too mangled to
  // use. All three are the pump's problem now, and it has answers for all three —
  // `head` still holds every byte read, so the replay is exact either way.
  return { kind: 'text', res: replay(res, head, reader) }
}

/**
 * How far past the first content frame to keep looking for a tool call.
 *
 * Counted in content frames only. Reasoning, role and usage frames carry
 * nothing the reader will ever see, so they neither start this budget nor spend
 * it — see `inspectLine`.
 */
const LOOKAHEAD_FRAMES = 16
/** Maximum content bytes buffered before releasing stream to client. */
const MAX_PEEK_BYTES = 8192
/** Maximum milliseconds of content buffered before releasing stream to client. */
const MAX_PEEK_TIME_MS = 1500
/**
 * Backstop for a stream that has produced no content at all.
 *
 * A reasoning model can think for a minute before its first visible token, and
 * the call it makes at the end of that thinking is exactly the one this peek
 * exists to find. Charging that wait to the budget above cost image-intent turns
 * outright: the peek gave up mid-thought, replayed the stream as prose, and the
 * pump — which drops reasoning by design — found nothing to show, so the user
 * read "the model returned an empty response" while the call went in the bin.
 *
 * These caps only exist so a wedged upstream cannot hold a request open forever.
 */
const MAX_PEEK_TOTAL_BYTES = 262_144
const MAX_PEEK_TOTAL_MS = 120_000

/**
 * Does this line end the completion?
 *
 * `[DONE]` or any frame carrying a `finish_reason`. Parsed rather than
 * string-matched so a model writing the words "finish_reason" in its prose
 * cannot end the scan early; the cost is bounded by `LOOKAHEAD_FRAMES`, since
 * this is only asked during the lookahead.
 */
function isTerminalFrame(line: string): boolean {
  if (!line.startsWith('data:')) return false
  const payload = line.slice(5).trim()
  if (!payload) return false
  if (payload === '[DONE]') return true
  const chunk = parseChunk(payload)
  if (!chunk) return false
  const reason = chunk.choices?.[0]?.finish_reason
  return typeof reason === 'string' && reason.length > 0
}

/** One `delta.tool_calls` slot, keyed by the `index` the stream assigns it. */
interface PartialToolCall {
  id: string
  name: string
  args: string
}

/** What one SSE line tells us about where this turn is going. */
function inspectLine(line: string, partials: Map<number, PartialToolCall>): 'tool' | 'text' | null {
  if (!line.startsWith('data:')) return null
  const payload = line.slice(5).trim()
  if (!payload || payload === '[DONE]') return null

  const chunk = parseChunk(payload)
  if (!chunk) {
    // Non-empty payload that cannot be parsed as JSON counts as text (fail-open)
    return 'text'
  }
  const choice = chunk.choices?.[0]
  if (choice) {
    const raw = choice.delta?.tool_calls ?? choice.message?.tool_calls
    if (Array.isArray(raw) && raw.length > 0) {
      for (const call of raw) mergeToolCall(partials, call)
      return 'tool'
    }

    const content = choice.delta?.content ?? choice.message?.content
    if (typeof content === 'string' && content.length > 0) return 'text'
  }

  // Everything else is a frame with nothing in it for the reader: reasoning, a
  // role or usage announcement, an empty delta. Reporting those as text is what
  // let a thinking model burn the lookahead before its tool call arrived, so
  // they report no signal at all and the budget above never starts.
  return null
}

/** Folds one fragment into its slot. `arguments` concatenates; the rest wins once. */
function mergeToolCall(partials: Map<number, PartialToolCall>, raw: unknown): void {
  if (!raw || typeof raw !== 'object') return
  const call = raw as { index?: unknown; id?: unknown; function?: { name?: unknown; arguments?: unknown } }
  // Absent on a relay that sends whole calls; a single call is index 0.
  const index = typeof call.index === 'number' ? call.index : 0
  const slot = partials.get(index) ?? { id: '', name: '', args: '' }

  if (typeof call.id === 'string' && call.id.length > 0) slot.id = call.id
  if (typeof call.function?.name === 'string' && call.function.name.length > 0) {
    slot.name = call.function.name
  }
  if (typeof call.function?.arguments === 'string') slot.args += call.function.arguments

  partials.set(index, slot)
}

/** Slots to calls, in stream order. A slot with no name never became a call. */
function assembleToolCalls(partials: Map<number, PartialToolCall>): ToolCall[] {
  return [...partials.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, slot]) => slot.name.length > 0)
    .map(([index, slot]) => ({
      // Synthesised only if the gateway omitted one: the id has to survive into
      // the `tool_call_id` of the result message or the model cannot match them.
      id: slot.id || `call_${index}`,
      type: 'function' as const,
      function: { name: slot.name, arguments: slot.args },
    }))
}

/**
 * The chunks already read, then the rest of the live stream.
 *
 * Only `content-type` is carried over: the body has been through a
 * `ReadableStream` reader, so it is already decoded, and passing on a
 * `content-encoding` header would describe bytes that no longer exist.
 */
function replay(
  res: Response,
  head: Uint8Array[],
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Response {
  let sent = 0
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (sent < head.length) {
        controller.enqueue(head[sent++])
        return
      }
      try {
        const { done, value } = await reader.read()
        if (done) controller.close()
        else controller.enqueue(value)
      } catch (err) {
        controller.error(err)
      }
    },
    cancel(reason) {
      reader.cancel(reason).catch(() => {})
    },
  })
  return rebuild(res, stream)
}

function rebuild(res: Response, body: BodyInit): Response {
  const contentType = res.headers.get('content-type')
  return new Response(body, {
    status: res.status,
    headers: contentType ? { 'Content-Type': contentType } : {},
  })
}

/** A stream that only carries one error, for failures found before streaming. */

function isAbort(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message))
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
