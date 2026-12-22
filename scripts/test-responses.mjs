import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchChatCompatible, normalizeResponses, toResponsesBody } from '../worker/adapters/responses.ts'

const encoder = new TextEncoder()
const message = text => ({ type: 'message', content: [{ type: 'output_text', text }] })
const completed = (text, extra = {}) => ({ type: 'response.completed', response: { status: 'completed', output: [message(text)], usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 }, ...extra } })
function stream(events, fragmented = false) {
  const bytes = encoder.encode(events.map(e => `event: ${e.type}\r\ndata: ${JSON.stringify(e)}\r\n\r\n`).join(''))
  return new Response(new ReadableStream({ start(c) {
    if (fragmented) for (let i = 0; i < bytes.length; i += 3) c.enqueue(bytes.slice(i, i + 3))
    else c.enqueue(bytes)
    c.close()
  } }), { headers: { 'Content-Type': 'text/event-stream' } })
}
function frames(text) { return text.split('\n').filter(l => l.startsWith('data: ') && l !== 'data: [DONE]').map(l => JSON.parse(l.slice(6))) }
const content = values => values.map(v => v.choices?.[0]?.delta?.content ?? '').join('')

test('explicit protocol rejection retries same gateway with compatible payload and preserves abort signal', async () => {
  const original = globalThis.fetch
  const calls = []
  const signal = new AbortController().signal
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init })
    return calls.length === 1
      ? Response.json({ error: { message: 'Model does not support /v1/chat/completions; use /v1/responses instead.' } }, { status: 400 })
      : stream([{ type: 'response.output_text.delta', delta: 'hello' }, completed('hello')])
  }
  try {
    const res = await fetchChatCompatible('https://gateway.test/v1/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer test-only' }, signal, body: JSON.stringify({ model: 'test-model', messages: [{ role: 'user', content: 'hello' }], stream: true, max_completion_tokens: 32, reasoning_effort: 'low' }) })
    assert.equal(content(frames(await res.text())), 'hello')
    assert.deepEqual(calls.map(c => c.url), ['https://gateway.test/v1/chat/completions', 'https://gateway.test/v1/responses'])
    assert.equal(calls[1].init.signal, signal)
    assert.equal(calls[1].init.headers.Authorization, 'Bearer test-only')
    const body = JSON.parse(calls[1].init.body)
    assert.equal(body.store, false)
    assert.equal(body.max_output_tokens, 32)
    assert.deepEqual(body.reasoning, { effort: 'low' })
    assert.deepEqual(body.input, [{ role: 'user', content: 'hello' }])
    assert.equal(body.messages, undefined)
    assert.equal(body.stream_options, undefined)
  } finally { globalThis.fetch = original }
})

test('ordinary validation errors, success and unrelated URLs are not retried', async () => {
  const original = globalThis.fetch
  try {
    for (const [url, status, error] of [
      ['https://gateway.test/v1/chat/completions', 400, 'Invalid input'],
      ['https://gateway.test/v1/chat/completions', 429, 'Use /responses instead of /chat/completions'],
      ['https://gateway.test/v1/other', 400, 'Use /responses instead of /chat/completions'],
      ['https://gateway.test/v1/chat/completions', 200, 'OK'],
    ]) {
      let calls = 0
      const expected = Response.json({ error: { message: error } }, { status })
      globalThis.fetch = async () => { calls++; return expected }
      assert.equal(await fetchChatCompatible(url, { body: '{}' }), expected)
      assert.equal(calls, 1)
    }
  } finally { globalThis.fetch = original }
})

test('Responses endpoint errors remain available to existing failover classification', async () => {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => ++calls === 1
    ? Response.json({ error: { message: 'Use /responses instead of /chat/completions' } }, { status: 400 })
    : Response.json({ error: { message: 'Rate limited' } }, { status: 429, headers: { 'Retry-After': '5' } })
  try {
    const res = await fetchChatCompatible('https://gateway.test/v1/chat/completions', { body: JSON.stringify({ model: 'm', messages: [] }) })
    assert.equal(res.status, 429)
    assert.equal(res.headers.get('retry-after'), '5')
  } finally { globalThis.fetch = original }
})

test('history, images and tool results map to Responses items without losing content', () => {
  const body = toResponsesBody({ model: 'm', messages: [
    { role: 'system', content: 'Be concise' },
    { role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,TEST', detail: 'low' } }] },
    { role: 'assistant', content: null, tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'lookup', arguments: '{"x":1}' } }] },
    { role: 'tool', tool_call_id: 'call-1', content: 'result' },
    { role: 'assistant', content: 'Earlier answer' },
  ], tools: [{ type: 'function', function: { name: 'lookup', description: 'Lookup', parameters: { type: 'object' } } }] })
  assert.equal(body.input[0].role, 'system')
  assert.deepEqual(body.input[1].content[1], { type: 'input_image', image_url: 'data:image/png;base64,TEST', detail: 'low' })
  assert.deepEqual(body.input[2], { type: 'function_call', call_id: 'call-1', name: 'lookup', arguments: '{"x":1}' })
  assert.deepEqual(body.input[3], { type: 'function_call_output', call_id: 'call-1', output: 'result' })
  assert.equal(body.input[4].content, 'Earlier answer')
  assert.equal(body.tools[0].name, 'lookup')
  assert.equal(body.tools[0].strict, false)
})

test('fragmented UTF-8 and CRLF SSE preserve text and usage without repeating completed output', async () => {
  const text = 'Hello বাংলা 🌿'
  const raw = await normalizeResponses(stream([
    { type: 'response.created', response: { id: 'private-id' } },
    { type: 'response.output_text.delta', delta: 'Hello ' },
    { type: 'response.output_text.delta', delta: 'বাংলা 🌿' },
    completed(text),
  ], true)).text()
  const values = frames(raw)
  assert.equal(content(values), text)
  assert.deepEqual(values.at(-1).usage, { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 })
  assert.equal(raw.match(/\[DONE\]/g).length, 1)
  assert.ok(!raw.includes('private-id'))
})

test('completed-only gateways and JSON responses produce usable output', async () => {
  assert.equal(content(frames(await normalizeResponses(stream([completed('Complete answer')])).text())), 'Complete answer')
  const json = await normalizeResponses(Response.json(completed('Title').response)).json()
  assert.equal(json.choices[0].message.content, 'Title')
  assert.equal(json.usage.total_tokens, 15)
})

test('function calls are emitted once with intact arguments', async () => {
  const call = { type: 'function_call', id: 'item-1', call_id: 'call-1', name: 'generate_image', arguments: '{"prompt":"blue square"}' }
  const values = frames(await normalizeResponses(stream([
    { type: 'response.function_call_arguments.delta', item_id: 'item-1', delta: '{"prompt":' },
    { type: 'response.output_item.done', item: call },
    completed('', { output: [call] }),
  ])).text())
  const calls = values.flatMap(v => v.choices?.[0]?.delta?.tool_calls ?? [])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].id, 'call-1')
  assert.equal(calls[0].function.arguments, call.arguments)
  assert.equal(values.at(-1).choices[0].finish_reason, 'tool_calls')
})

test('failed, truncated and empty streams report failure without leaking provider details', async () => {
  for (const events of [
    [{ type: 'response.failed', response: { error: { message: 'secret-provider-detail' } } }],
    [{ type: 'response.output_text.delta', delta: 'Partial answer' }],
    [completed('', { output: [] })],
  ]) {
    const raw = await normalizeResponses(stream(events)).text()
    assert.ok(frames(raw).some(v => v.error?.type === 'upstream_error'))
    assert.ok(!raw.includes('secret-provider-detail'))
  }
})

test('output limit preserves partial text and marks it as length limited', async () => {
  const values = frames(await normalizeResponses(stream([
    { type: 'response.output_text.delta', delta: 'Partial' },
    { type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } },
  ])).text())
  assert.equal(content(values), 'Partial')
  assert.equal(values.at(-1).choices[0].finish_reason, 'length')
})

test('canceling converted stream cancels its upstream reader', async () => {
  let cancel
  const cancelled = new Promise(resolve => { cancel = resolve })
  const upstream = new Response(new ReadableStream({
    start(c) { c.enqueue(encoder.encode('data: {"type":"response.output_text.delta","delta":"hi"}\n\n')) },
    cancel() { cancel(true) },
  }), { headers: { 'Content-Type': 'text/event-stream' } })
  const reader = normalizeResponses(upstream).body.getReader()
  await reader.read()
  await reader.cancel()
  assert.equal(await cancelled, true)
})
