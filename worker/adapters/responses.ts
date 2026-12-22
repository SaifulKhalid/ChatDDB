import type { ChatMessage, ToolDefinition } from './types.ts'

interface ChatBody {
  model: string
  messages: ChatMessage[]
  stream?: boolean
  max_tokens?: number
  max_completion_tokens?: number
  reasoning_effort?: string
  tools?: ToolDefinition[]
  tool_choice?: string
}

type JsonObject = Record<string, unknown>
const object = (value: unknown): JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {}
const STREAM_ERROR = 'The AI service could not complete this response. Please try again.'
const MAX_FRAME_CHARS = 1_048_576

/** Retry only an explicit protocol rejection, against the same trusted gateway. */
export async function fetchChatCompatible(url: string, init: RequestInit): Promise<Response> {
  const res = await fetch(url, init)
  if (![400, 404, 405].includes(res.status) || !url.endsWith('/chat/completions') || typeof init.body !== 'string') return res
  const payload = object(await res.clone().json().catch(() => null))
  const message = object(payload.error).message ?? payload.message
  if (typeof message !== 'string' || !/\/responses\b/.test(message) || !/chat\/completions/.test(message)) return res

  const body = JSON.parse(init.body) as ChatBody
  if (!Array.isArray(body.messages)) return res
  await res.body?.cancel()
  const response = await fetch(url.slice(0, -'/chat/completions'.length) + '/responses', {
    ...init,
    body: JSON.stringify(toResponsesBody(body)),
  })
  return response.ok ? normalizeResponses(response) : response
}

/** Keep history in our database: send the transcript and disable remote storage. */
export function toResponsesBody(body: ChatBody): JsonObject {
  const input: JsonObject[] = []
  for (const message of body.messages) {
    if (message.role === 'tool') {
      input.push({ type: 'function_call_output', call_id: message.tool_call_id, output: message.content ?? '' })
      continue
    }
    if (message.content !== null && message.content !== '') {
      const content = typeof message.content === 'string'
        ? message.content
        : message.content.map(part => part.type === 'text'
          ? { type: message.role === 'assistant' ? 'output_text' : 'input_text', text: part.text }
          : { type: 'input_image', image_url: part.image_url.url, detail: part.image_url.detail ?? 'auto' })
      input.push({ role: message.role, content })
    }
    for (const call of message.tool_calls ?? []) {
      input.push({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments })
    }
  }
  const result: JsonObject = { model: body.model, input, stream: body.stream === true, store: false }
  const cap = body.max_completion_tokens ?? body.max_tokens
  if (cap && cap > 0) result.max_output_tokens = cap
  if (body.reasoning_effort) result.reasoning = { effort: body.reasoning_effort }
  if (body.tools?.length) {
    result.tools = body.tools.map(tool => ({ type: 'function', ...tool.function, strict: false }))
    result.tool_choice = body.tool_choice ?? 'auto'
  }
  return result
}

function outputItems(response: JsonObject): JsonObject[] {
  return Array.isArray(response.output) ? response.output.map(object) : []
}

function textOf(item: JsonObject): string {
  if (!Array.isArray(item.content)) return ''
  return item.content.map(object).map(part => {
    if (part.type === 'output_text' && typeof part.text === 'string') return part.text
    if (part.type === 'refusal' && typeof part.refusal === 'string') return part.refusal
    return ''
  }).join('')
}

function toolOf(item: JsonObject, index: number): JsonObject {
  return { index, id: item.call_id ?? item.id, type: 'function', function: { name: item.name, arguments: item.arguments ?? '' } }
}

function usageOf(response: JsonObject): JsonObject | undefined {
  const usage = object(response.usage)
  if (typeof usage.input_tokens !== 'number' || typeof usage.output_tokens !== 'number') return undefined
  return { prompt_tokens: usage.input_tokens, completion_tokens: usage.output_tokens, total_tokens: usage.total_tokens ?? usage.input_tokens + usage.output_tokens }
}

function failed(response: JsonObject): boolean {
  return response.status === 'failed' || !!response.error ||
    (response.status === 'incomplete' && object(response.incomplete_details).reason !== 'max_output_tokens')
}

/** Translate Responses events to the existing chat SSE contract, without buffering replies. */
export function normalizeResponses(res: Response): Response {
  if (!(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    return new Response(new ReadableStream({
      async start(controller) {
        try {
          const data = object(await res.json())
          const output = outputItems(data)
          const calls = output.filter(item => item.type === 'function_call').map(toolOf)
          const content = output.map(textOf).join('')
          const result = failed(data) || (!content && !calls.length)
            ? { error: { message: STREAM_ERROR, type: 'upstream_error' } }
            : { choices: [{ message: { content, ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: data.status === 'incomplete' ? 'length' : calls.length ? 'tool_calls' : 'stop' }], usage: usageOf(data) }
          controller.enqueue(new TextEncoder().encode(JSON.stringify(result)))
          controller.close()
        } catch (error) { controller.error(error) }
      },
    }), { headers: { 'Content-Type': 'application/json' }, status: res.status })
  }
  if (!res.body) return res
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let buffer = ''
  let dataLines: string[] = []
  let terminal = false
  let sawText = false
  const sentTools = new Set<unknown>()
  const emit = (controller: TransformStreamDefaultController<Uint8Array>, value: unknown) =>
    controller.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`))
  const delta = (controller: TransformStreamDefaultController<Uint8Array>, value: JsonObject) =>
    emit(controller, { choices: [{ index: 0, delta: value }] })
  const end = (controller: TransformStreamDefaultController<Uint8Array>) => {
    terminal = true
    controller.enqueue(encoder.encode('data: [DONE]\n\n'))
  }
  const error = (controller: TransformStreamDefaultController<Uint8Array>) => {
    emit(controller, { error: { message: STREAM_ERROR, type: 'upstream_error' } })
    end(controller)
  }
  const tool = (controller: TransformStreamDefaultController<Uint8Array>, item: JsonObject) => {
    const id = item.call_id ?? item.id
    if (item.type !== 'function_call' || sentTools.has(id)) return
    const index = sentTools.size
    sentTools.add(id)
    delta(controller, { tool_calls: [toolOf(item, index)] })
  }
  const event = (controller: TransformStreamDefaultController<Uint8Array>) => {
    if (!dataLines.length || terminal) { dataLines = []; return }
    const data = dataLines.join('\n')
    dataLines = []
    if (data === '[DONE]') { error(controller); return }
    let value: JsonObject
    try { value = object(JSON.parse(data)) } catch { error(controller); return }
    if (value.type === 'response.output_text.delta' || value.type === 'response.refusal.delta') {
      if (typeof value.delta === 'string' && value.delta) { sawText = true; delta(controller, { content: value.delta }) }
    } else if (value.type === 'response.output_item.done') {
      tool(controller, object(value.item))
    } else if (value.type === 'response.completed' || value.type === 'response.incomplete') {
      const response = object(value.response)
      if (failed(response)) { error(controller); return }
      const output = outputItems(response)
      if (!sawText) {
        const text = output.map(textOf).join('')
        if (text) { sawText = true; delta(controller, { content: text }) }
      }
      output.forEach(item => tool(controller, item))
      if (!sawText && !sentTools.size) { error(controller); return }
      emit(controller, { choices: [{ index: 0, delta: {}, finish_reason: response.status === 'incomplete' ? 'length' : sentTools.size ? 'tool_calls' : 'stop' }], usage: usageOf(response) })
      end(controller)
    } else if (value.type === 'response.failed' || value.type === 'error') error(controller)
  }
  const line = (controller: TransformStreamDefaultController<Uint8Array>, raw: string) => {
    const value = raw.replace(/\r$/, '')
    if (!value) event(controller)
    else if (value.startsWith('data:')) dataLines.push(value.slice(5).trimStart())
    if (dataLines.reduce((size, data) => size + data.length, 0) > MAX_FRAME_CHARS) throw new Error('Upstream event exceeds size limit')
  }
  const body = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true })
      let newline: number
      while ((newline = buffer.indexOf('\n')) >= 0) {
        line(controller, buffer.slice(0, newline))
        buffer = buffer.slice(newline + 1)
      }
      if (buffer.length > MAX_FRAME_CHARS) throw new Error('Upstream event exceeds size limit')
    },
    flush(controller) {
      buffer += decoder.decode()
      if (buffer) line(controller, buffer)
      event(controller)
      if (!terminal) error(controller)
    },
  }))
  return new Response(body, { status: res.status, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
}
