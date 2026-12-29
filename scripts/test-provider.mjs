#!/usr/bin/env node

/** Upstream client tests for the Wireseal provider. No network or real keys. */

import { callUpstream } from '../worker/routing.ts'
import { PROVIDERS } from '../worker/catalog.ts'
import { ClassifiedUpstreamError } from '../worker/adapters/errors.ts'

let checks = 0
let failures = 0
function check(label, condition) {
  checks++
  if (condition) console.log(`  ok   ${label}`)
  else {
    failures++
    console.log(`  FAIL ${label}`)
  }
}

const originalFetch = globalThis.fetch
function restore() {
  globalThis.fetch = originalFetch
}

try {
  console.log('\nActive provider: Wireseal (Chat Completions API)')
  let captured = null
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), init }
    return new Response('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'x-wireseal-model-served': 'openai/gpt-6.2-sol' },
    })
  }

  const target = { provider: 'wireseal', upstreamModel: 'openai/gpt-6.2-sol', vision: true }
  const request = {
    messages: [{ role: 'user', content: 'hello' }],
    clientSignal: new AbortController().signal,
    tools: [
      {
        type: 'function',
        function: { name: 'lookup', description: 'lookup', parameters: { type: 'object' } },
      },
    ],
  }

  const res = await callUpstream(target, PROVIDERS.wireseal, ['key-one', 'key-two'], request)
  const body = JSON.parse(captured.init.body)

  check('uses the Wireseal chat/completions endpoint', captured.url === 'https://api.wireseal.dev/v1/chat/completions')
  check('sends bearer auth header', captured.init.headers.Authorization === 'Bearer key-one')
  check('sends no client-identified user-agent', captured.init.headers['User-Agent'] === undefined)
  check('sends OpenAI-shaped messages', body.messages?.[0]?.content === 'hello')
  check('passes the pinned upstream model and stream flag', body.model === 'openai/gpt-6.2-sol' && body.stream === true)
  check('passes tools with tool_choice auto', body.tools?.[0]?.function?.name === 'lookup' && body.tool_choice === 'auto')
  check('omits the unused max_tokens parameter', body.max_tokens === undefined)
  check('returns ok response', res.res.status === 200)
  check('reports the model Wireseal says it served', res.servedModelId === 'openai/gpt-6.2-sol')

  console.log('\nKey rotation and classification')
  let attempts = 0
  globalThis.fetch = async () => {
    attempts++
    return attempts === 1
      ? new Response(JSON.stringify({ error: { message: 'rate limited', type: 'rate_limit', code: 'rate_limit_exceeded' } }), {
          status: 429,
        })
      : new Response('data: [DONE]\n\n', { status: 200 })
  }

  const rotated = await callUpstream(target, PROVIDERS.wireseal, ['one', 'two'], request)
  check('rotates to the next key on 429', attempts === 2 && rotated.res.status === 200)

  console.log('\nError mapping')
  let missingPool
  attempts = 0
  globalThis.fetch = async () => {
    attempts++
    return new Response(
      JSON.stringify({ error: { message: 'no connected pool', code: 'user_credential_required' } }),
      { status: 401 },
    )
  }
  try {
    await callUpstream(target, PROVIDERS.wireseal, ['one', 'two'], request)
  } catch (error) {
    missingPool = error
  }
  check(
    'maps a missing upstream pool to 503 and does not burn a second key',
    missingPool instanceof ClassifiedUpstreamError &&
      missingPool.classification.publicStatus === 503 &&
      missingPool.classification.crossable === false &&
      attempts === 1,
  )

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: { message: 'bad request', type: 'invalid_request' } }), { status: 400 })
  let thrown
  try {
    await callUpstream(target, PROVIDERS.wireseal, ['one'], request)
  } catch (error) {
    thrown = error
  }
  check(
    'classifies terminal 4xx upstream errors as non-crossable',
    thrown instanceof ClassifiedUpstreamError && thrown.classification.crossable === false,
  )

  let noKey
  try {
    await callUpstream(target, PROVIDERS.wireseal, [], request)
  } catch (error) {
    noKey = error
  }
  check(
    'rejects unconfigured provider without keys',
    noKey instanceof ClassifiedUpstreamError && noKey.classification.category === 'not_configured',
  )
} finally {
  restore()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exitCode = failures === 0 ? 0 : 1
