#!/usr/bin/env node

/**
 * Pins the error copy a reader actually sees.
 *
 * Two production problems, one cause. Upstream error frames were forwarded
 * verbatim, so a student's transcript read:
 *
 *   Billing verification failed. Please check your payment method.
 *
 * — advice about an account they do not own, 15 times in the stored history —
 * and other frames named the upstream model outright ("GPT-5.3 service is
 * temporarily unavailable"), which the rest of the Worker is careful never to
 * leak. `sanitizeUpstreamError` in `worker/sse.ts` rewrites them on the way
 * through, for both the SSE pump and the non-streaming JSON body.
 *
 * Usage:
 *   npm run smoke:error-copy
 *
 * Plain Node, type stripping, no server and no spend.
 */

import { toClientStream } from '../worker/sse.ts'

let passed = 0
let failed = 0

function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ✓ ${label}`)
    passed++
  } else {
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`)
    failed++
  }
}

const frame = (obj) => `data: ${JSON.stringify(obj)}\n\n`
const errorFrame = (message) => frame({ error: { message } })
const DONE = 'data: [DONE]\n\n'

function sseResponse(frames) {
  const encoder = new TextEncoder()
  let i = 0
  const body = new ReadableStream({
    pull(controller) {
      if (i >= frames.length) {
        controller.close()
        return
      }
      controller.enqueue(encoder.encode(frames[i++]))
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

/** Runs a stream through the real client path and reports what the reader gets. */
async function run(res, serviceName) {
  let result = null
  const stream = toClientStream(
    res,
    (r) => {
      result = r
    },
    undefined,
    serviceName,
  )
  const text = await new Response(stream).text()
  for (let i = 0; i < 50 && result === null; i++) {
    await new Promise((r) => setTimeout(r, 1))
  }
  return { text, result }
}

console.log('\nworker/sse.ts — upstream error copy, rewritten for the reader\n')

// ---------------------------------------------------------------------------
console.log('  1. account-level failures stop leaking through')
// ---------------------------------------------------------------------------
{
  const { text, result } = await run(
    sseResponse([
      errorFrame('Billing verification failed. Please check your payment method.'),
      DONE,
    ]),
    'Claude',
  )
  check('the reader is not told about billing', !/billing|payment|subscription/i.test(text), text)
  check('the stored error is rewritten too', !/billing|payment/i.test(result?.error ?? ''), String(result?.error))
  check('the public service name is used', /Claude/.test(result?.error ?? ''), String(result?.error))
  check('the turn is recorded as an error', result?.finishReason === 'error', String(result?.finishReason))
}

// ---------------------------------------------------------------------------
console.log('\n  2. upstream model ids never reach the client')
// ---------------------------------------------------------------------------
{
  const { text, result } = await run(
    sseResponse([
      errorFrame('GPT-5.3 service is temporarily unavailable. Please verify configuration.'),
      DONE,
    ]),
    'ChatGPT',
  )
  check('no upstream id in the stream', !/GPT-5\.3/i.test(text), text)
  check('no upstream id in the stored error', !/GPT-5\.3/i.test(result?.error ?? ''), String(result?.error))
  check('the public name is used instead', /ChatGPT/.test(text), text)
}

// ---------------------------------------------------------------------------
console.log('\n  3. quota and rate limits read like limits, not errors')
// ---------------------------------------------------------------------------
{
  const { result } = await run(
    sseResponse([errorFrame('API Provider quota or budget pool exhausted'), DONE]),
    'DeepSeek',
  )
  check('mentions a limit', /limit/i.test(result?.error ?? ''), String(result?.error))
  check('suggests another model', /another model/i.test(result?.error ?? ''), String(result?.error))
  check('stays short', (result?.error ?? '').length < 160, String((result?.error ?? '').length))
}

// ---------------------------------------------------------------------------
console.log('\n  4. a useful upstream message is left alone')
// ---------------------------------------------------------------------------
{
  const honest = 'This model does not support images.'
  const { result } = await run(sseResponse([errorFrame(honest), DONE]), 'ChatGPT')
  check('verbatim when it says something actionable', result?.error === honest, String(result?.error))
}

// ---------------------------------------------------------------------------
console.log('\n  5. the non-streaming body takes the same path')
// ---------------------------------------------------------------------------
{
  const res = new Response(JSON.stringify({ error: { message: 'insufficient_quota: check your plan' } }), {
    headers: { 'content-type': 'application/json' },
  })
  const { result } = await run(res, 'DeepSeek')
  check('quota copy is rewritten', !/insufficient_quota|plan/i.test(result?.error ?? ''), String(result?.error))
  check('service name is kept', /DeepSeek/.test(result?.error ?? ''), String(result?.error))
}

// ---------------------------------------------------------------------------
console.log('\n  6. a message that only names a model is not passed through')
// ---------------------------------------------------------------------------
{
  const { result } = await run(sseResponse([errorFrame('gpt-6.2-sol-foo rejected the request'), DONE]), 'ChatGPT')
  check('no model id survives', !/gpt-6\.2/i.test(result?.error ?? ''), String(result?.error))
  check('suggests another model', /another model/i.test(result?.error ?? ''), String(result?.error))
}

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed === 0 ? 0 : 1)
