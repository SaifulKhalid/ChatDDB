/** Run after build-chat-hotfix.mjs; exercises the actual patched legacy functions. */
import assert from 'node:assert/strict'
import { createChatCompletion, generateTitle, MODELS } from '../.analysis/live-worker/patched/test-entry.mjs'
const originalFetch = globalThis.fetch
const config = { provider: 'agentrouter', apiKeys: ['test-key'], baseUrl: 'https://gateway.test/v1', model: 'test-model', maxOutputTokens: 512, tokenParam: 'max_completion_tokens', sendReasoningEffort: true, timeoutMs: 5000 }
try {
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push(String(url))
    if (String(url).endsWith('/chat/completions')) return Response.json({ error: { message: 'Use /v1/responses instead of /v1/chat/completions' } }, { status: 400 })
    const body = JSON.parse(init.body)
    assert.equal(body.store, false)
    assert.ok(body.input.length > 0)
    if (!body.stream) return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'A working conversation title' }] }] })
    return new Response('data: {"type":"response.output_text.delta","delta":"Working reply"}\n\ndata: {"type":"response.completed","response":{"status":"completed","output":[]}}\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
  }
  const chat = await createChatCompletion(config, [{ role: 'user', content: 'hello' }], new AbortController().signal)
  assert.ok((await chat.text()).includes('Working reply'))
  assert.equal(await generateTitle(config, { user: 'hello', assistant: 'Working reply' }), 'A working conversation title')
  assert.equal(MODELS.find(model => model.id === 'gpt-5.6-sol').vision, true)
  assert.deepEqual(calls.map(url => url.split('/v1/')[1]), ['chat/completions', 'responses', 'chat/completions', 'responses'])
  console.log('Patched live chat and title functions pass protocol regression checks.')
} finally { globalThis.fetch = originalFetch }
