#!/usr/bin/env node

/**
 * End-to-end: a chat that fails still gets a name, and the reader is not told
 * about somebody else's billing account.
 *
 * Both are production bugs seen in the stored history. The old auto-title ran on
 * the *reply*, so a first turn that errored left the session as "New chat" for
 * good (132 of 330 sessions were untitled; 69 of those from this path), and the
 * error frame reached the client verbatim ("Billing verification failed. Please
 * check your payment method." — 15 rows).
 *
 * The route, the D1 batch and the SSE rewrite all run for real here; only the
 * upstream HTTP call and the edge bindings are substitutes.
 *
 * Usage:
 *   npm run smoke:title-on-error
 */

import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import worker from '../worker/index.ts'

let passed = 0
let failed = 0

async function test(label, fn) {
  try {
    await fn()
    console.log(`  ✓ ${label}`)
    passed++
  } catch (err) {
    console.log(`  ✗ ${label}: ${err.message}`)
    failed++
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function createMockD1() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON;')
  for (const m of [
    '0001_users_and_activity.sql',
    '0002_chat_sessions_and_messages.sql',
    '0003_files.sql',
    '0004_rate_counters.sql',
    '0005_session_title_provenance.sql',
    '0006_generated_images.sql',
    '0007_ai_services_and_routing.sql',
    '0008_drop_db_ai_routing.sql',
    '0009_guest_mode.sql',
    '0010_backfill_placeholder_titles.sql',
    '0011_files_total_pages.sql',
  ]) {
    sqlite.exec(readFileSync(resolve('migrations', m), 'utf-8'))
  }

  function createStatement(sql, params = []) {
    return {
      bind(...next) {
        return createStatement(sql, next)
      },
      async first() {
        return sqlite.prepare(sql).get(...params) ?? null
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params) }
      },
      async run() {
        const info = sqlite.prepare(sql).run(...params)
        return { meta: { changes: info.changes, last_row_id: Number(info.lastInsertRowid) } }
      },
    }
  }

  return {
    prepare: (sql) => createStatement(sql),
    async batch(statements) {
      const results = []
      sqlite.exec('BEGIN TRANSACTION')
      try {
        for (const s of statements) results.push(await s.run())
        sqlite.exec('COMMIT')
        return results
      } catch (err) {
        sqlite.exec('ROLLBACK')
        throw err
      }
    },
  }
}

function createMockR2() {
  const map = new Map()
  return {
    async put(key, value) {
      map.set(key, value)
      return { key }
    },
    async get(key) {
      if (!map.has(key)) return null
      const value = map.get(key)
      return { body: value, async arrayBuffer() { return value }, async text() { return new TextDecoder().decode(value) } }
    },
    async delete(key) {
      map.delete(key)
    },
  }
}

const pending = []
const execContext = {
  waitUntil: (p) => p && typeof p.then === 'function' && pending.push(p),
  passThroughOnException() {},
  async drain() {
    while (pending.length > 0) await pending.shift().catch(() => {})
  },
}

const env = {
  DB: createMockD1(),
  FILES: createMockR2(),
  FIREBASE_PROJECT_ID: 'test-project',
  ADMIN_EMAILS: 'admin@example.com',
  IP_HASH_SALT: 'test-salt-12345',
  WIRESEAL_API_KEY: 'mock-wireseal-key',
  RATE_GUEST_CREATE_PER_DAY: '50',
  RATE_GUEST_CREATE_PER_MIN: '50',
  RATE_GUEST_CHAT_PER_DAY: '50',
  RATE_GUEST_UPLOAD_PER_DAY: '20',
  RATE_AUTH_PER_MIN: '100',
}

async function dispatch(path, { method = 'GET', body, token, ip = '203.0.113.7' } = {}) {
  const headers = new Headers({ 'CF-Connecting-IP': ip, 'User-Agent': 'SmokeTestRunner/1.0' })
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  return worker.fetch(
    new Request(`http://localhost:8787${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
    execContext,
  )
}

const token = `test:${JSON.stringify({ uid: 'smoke-anon-title-1', provider: 'anonymous' })}`

async function main() {
  console.log('\n======================================================')
  console.log('Failed turns: naming, error copy — end to end')
  console.log('======================================================\n')

  const originalFetch = globalThis.fetch

  // The failing upstream: a 400 with an account-level error, exactly the shape
  // that produced "Billing verification failed" in the transcript.
  globalThis.fetch = async (url, init) => {
    const href = String(url)
    if (href.includes('api.wireseal.dev') || href.includes('api.openai.com')) {
      return new Response(
        JSON.stringify({
          error: { message: 'Billing verification failed. Please check your payment method.' },
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      )
    }
    return originalFetch(url, init)
  }

  let sessionId = null

  const auth = await dispatch('/api/auth/session', { method: 'POST', token })
  assert(auth.status === 200, `guest session exchange failed: ${auth.status}`)

  const question = 'Sketch the Nyquist plot for K = 8 and mark every key point'

  await test('the first turn fails upstream, and the refusal is sanitised', async () => {
    const res = await dispatch('/api/chat', {
      method: 'POST',
      token,
      body: { content: question, service: 'chatgpt', attachments: [] },
    })
    const text = await res.text()
    await execContext.drain()
    // A 400 before the stream opens is refused as JSON; a failure after it opens
    // arrives as an error frame. Either way the copy is ours, not the gateway's.
    assert(res.status === 400, `expected 400, got ${res.status}: ${text.slice(0, 200)}`)
    assert(!/billing|payment method/i.test(text), `upstream copy leaked: ${text.slice(0, 200)}`)
    assert(!/gpt-5|gpt-6|claude-|@cf\//i.test(text), `vendor id leaked: ${text.slice(0, 200)}`)
  })

  await test('the session is named after the question, not left as "New chat"', async () => {
    const row = await env.DB.prepare('SELECT id, title, title_source FROM chat_sessions').first()
    sessionId = row.id
    assert(row.title !== 'New chat', 'title is still the placeholder')
    assert(row.title.startsWith('Sketch the Nyquist plot'), `title is ${JSON.stringify(row.title)}`)
    assert(row.title_source === 'auto', `title_source is ${row.title_source}`)
  })

  await test('the stored error is readable, and names no vendor', async () => {
    const row = await env.DB.prepare(
      "SELECT error FROM chat_messages WHERE role = 'assistant' ORDER BY created_at DESC LIMIT 1",
    ).first()
    assert(row !== null, 'no assistant row stored')
    assert(!/billing|payment method/i.test(row.error ?? ''), `stored copy still leaks: ${row.error}`)
    assert(!/gpt-5|claude-|deepseek-|@cf\//i.test(row.error ?? ''), `stored copy names a vendor: ${row.error}`)
  })

  await test('a second turn does not rename the chat', async () => {
    const before = await env.DB.prepare('SELECT title FROM chat_sessions WHERE id = ?').bind(sessionId).first()
    await dispatch('/api/chat', {
      method: 'POST',
      token,
      body: { sessionId, content: 'Now do it for K = 2', service: 'chatgpt', attachments: [] },
    })
    await execContext.drain()
    const after = await env.DB.prepare('SELECT title FROM chat_sessions WHERE id = ?').bind(sessionId).first()
    assert(after.title === before.title, `title changed to ${JSON.stringify(after.title)}`)
  })

  await test('a manual rename survives later turns', async () => {
    await env.DB.prepare("UPDATE chat_sessions SET title = 'My name', title_source = 'manual' WHERE id = ?")
      .bind(sessionId)
      .run()
    await dispatch('/api/chat', {
      method: 'POST',
      token,
      body: { sessionId, content: 'Explain the phase margin', service: 'chatgpt', attachments: [] },
    })
    await execContext.drain()
    const row = await env.DB.prepare('SELECT title FROM chat_sessions WHERE id = ?').bind(sessionId).first()
    assert(row.title === 'My name', `manual title was overwritten: ${row.title}`)
  })

  await test('a successful turn still works (the title path did not break chat)', async () => {
    globalThis.fetch = async (url, init) => {
      const href = String(url)
      if (href.includes('api.wireseal.dev') || href.includes('api.openai.com')) {
        const sse = [
          'data: {"choices":[{"delta":{"content":"A Nyquist plot draws "},"finish_reason":null}]}\n\n',
          'data: {"choices":[{"delta":{"content":"the open-loop frequency response."},"finish_reason":null}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ].join('')
        return new Response(sse, { headers: { 'Content-Type': 'text/event-stream' } })
      }
      return originalFetch(url, init)
    }
    const res = await dispatch('/api/chat', {
      method: 'POST',
      token,
      body: { sessionId, content: 'What is a Nyquist plot?', service: 'chatgpt', attachments: [] },
    })
    const text = await res.text()
    await execContext.drain()
    assert(/Nyquist plot draws/.test(text), 'answer did not stream through')
  })

  globalThis.fetch = originalFetch
  console.log(`\n${passed} passed, ${failed} failed\n`)
  process.exit(failed === 0 ? 0 : 1)
}

await main()
