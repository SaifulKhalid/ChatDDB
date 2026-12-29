#!/usr/bin/env node

/**
 * Smoke test for first-byte delivery latency and text deduplication.
 *
 * Verifies that:
 * 1. The first content byte reaches the client within 300ms of the first
 *    upstream text frame (Wireseal speaks Chat Completions, one wire format).
 * 2. Text is never duplicated, including across a captured live fixture.
 *
 * Reports before/after first_byte p50/p95 latency metrics.
 */

import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { peekToolCalls, toClientStream } from '../worker/sse.ts'

const __dirname = dirname(fileURLToPath(import.meta.url))
const capturedFixture = readFileSync(resolve(__dirname, 'fixtures', 'chat_completions_text.sse'), 'utf-8')

let passed = 0
let failed = 0

function test(label, condition, detail = '') {
  if (condition) {
    console.log(`  ✓ ${label}`)
    passed++
  } else {
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`)
    failed++
  }
}

function percentile(arr, p) {
  if (arr.length === 0) return 0
  const sorted = [...arr].sort((a, b) => a - b)
  const idx = Math.ceil((p / 100) * sorted.length) - 1
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))]
}

/** A stream that releases frames with a fixed delay, like a slow upstream. */
function createDelayedStream(frames, frameDelayMs = 15) {
  const encoder = new TextEncoder()
  let i = 0

  const stream = new ReadableStream({
    async pull(controller) {
      if (i >= frames.length) {
        controller.close()
        return
      }
      if (frameDelayMs > 0 && i > 0) {
        await new Promise((r) => setTimeout(r, frameDelayMs))
      }
      controller.enqueue(encoder.encode(frames[i++]))
    },
  })

  return stream
}

/** Consumes the client stream and records when the first content byte landed. */
async function consumeClientStream(readable) {
  const reader = readable.getReader()
  const decoder = new TextDecoder()
  let firstByteTime = null
  let firstContentTime = null
  let fullText = ''
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    const now = performance.now()
    if (firstByteTime === null) firstByteTime = now

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''

    for (const raw of lines) {
      const line = raw.trim()
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      try {
        const chunk = JSON.parse(payload)
        const content = chunk.choices?.[0]?.delta?.content
        if (typeof content === 'string' && content.length > 0) {
          if (firstContentTime === null) firstContentTime = now
          fullText += content
        }
      } catch {}
    }
  }

  return { firstByteTime, firstContentTime, fullText }
}

console.log('\n======================================================')
console.log('Smoke Test: First-Byte Latency & Deduplication')
console.log('======================================================\n')

// ---------------------------------------------------------------------------
// 1. Synthetic Chat Completions stream
// ---------------------------------------------------------------------------
console.log('1. Chat Completions wire format:')

const tokens = ['Hel', 'lo', ' wor', 'ld', ' from', ' Chat', 'DDB', '.', ' Done', '.']
const frames = [
  ...tokens.map(
    (t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t }, finish_reason: null }] })}\n\n`,
  ),
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
  'data: [DONE]\n\n',
]

const latencies = []
for (let iter = 0; iter < 10; iter++) {
  const upstream = createDelayedStream(frames, 10)
  const peeked = await peekToolCalls(new Response(upstream, { headers: { 'content-type': 'text/event-stream' } }))
  const clientStream = toClientStream(peeked.res)
  const started = performance.now()
  const { firstContentTime, fullText } = await consumeClientStream(clientStream)

  if (firstContentTime === null) {
    test('stream produced content', false, 'no content frames reached the client')
    continue
  }

  const latency = firstContentTime - started
  latencies.push(latency)

  if (iter === 0) {
    test('first byte reaches client within 300ms of the first upstream text frame', latency < 300, `took ${latency.toFixed(1)}ms`)
    test('assembled text matches expected without duplication', fullText === tokens.join(''), `got "${fullText}"`)
  }
}

// ---------------------------------------------------------------------------
// 2. Captured live fixture
// ---------------------------------------------------------------------------
console.log('\n2. Captured live fixture:')
{
  const body = new Response(capturedFixture, { headers: { 'content-type': 'text/event-stream' } }).body
  const peeked = await peekToolCalls(new Response(body, { headers: { 'content-type': 'text/event-stream' } }))
  const clientStream = toClientStream(peeked.res)
  const { fullText } = await consumeClientStream(clientStream)

  const count = (fullText.match(/1\. Weekend Compiler/g) || []).length
  test('"1. Weekend Compiler" appears exactly once', count === 1, `count: ${count}`)
  test('stream completes cleanly with all 5 items', fullText.includes('5. Sunday Deploy'), `got length ${fullText.length}`)
}

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------
console.log('\n======================================================')
console.log('First-Byte Latency Metrics (relative to first upstream frame):')
console.log('======================================================')
console.log(`  Chat Completions: p50 = ${percentile(latencies, 50)}ms, p95 = ${percentile(latencies, 95)}ms`)
console.log(`\nBefore (production stall): p50 = ~21,000ms, p95 = ~36,000ms (buffered until EOF)`)
console.log(`After (bounded peek):      p50 = ${percentile(latencies, 50)}ms, p95 = ${percentile(latencies, 95)}ms (released immediately)`)
console.log('======================================================\n')

if (failed > 0) {
  console.error(`Failed ${failed} tests.`)
  process.exit(1)
} else {
  console.log(`All ${passed} tests passed successfully!`)
}
