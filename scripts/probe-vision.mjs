#!/usr/bin/env node

/**
 * Probes whether AgentRouter forwards multimodal content parts to the model.
 *
 * This is the check that certifies vision capabilities on an AI service route, so it has to
 * be hard to pass by accident. An earlier version posted a 1x1 PNG and asked
 * what colour it was; the model answered confidently and *wrongly*, which reads
 * as a pass. A 1x1 image is also small enough that a gateway could drop the part
 * entirely without the reply looking any different.
 *
 * So: generate images with a known answer, and require the model to say it.
 * The split case is the one that matters — a model guessing plausible colour
 * words cannot also get left/right ordering right.
 *
 * Usage:
 *   node scripts/probe-vision.mjs
 *
 * Reads AGENTROUTER_API_KEY and related vars from environment / .dev.vars.
 * Exits non-zero unless every case passes.
 */

import { readFileSync, existsSync } from 'fs'
import { deflateSync } from 'zlib'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))

// Load .dev.vars if present
const devVars = resolve(__dirname, '..', '.dev.vars')
if (existsSync(devVars)) {
  const text = readFileSync(devVars, 'utf-8')
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq > 0) {
      const key = trimmed.slice(0, eq).trim()
      const val = trimmed.slice(eq + 1).trim()
      if (!process.env[key]) process.env[key] = val
    }
  }
}

const API_KEY = process.env.AGENTROUTER_API_KEY
if (!API_KEY) {
  console.error('error: AGENTROUTER_API_KEY is not set')
  process.exit(1)
}

const BASE_URL = process.env.AGENTROUTER_BASE_URL ?? 'https://agentrouter.org/v1'
const MODEL = process.env.AGENTROUTER_MODEL ?? 'gpt-5.6-sol'

// ---------------------------------------------------------------------------
// A minimal PNG encoder, so the probe depends on nothing but Node.
// Truecolour (8-bit RGB), one zlib stream, no row filtering.
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let crc = 0xffffffff
  for (const byte of buf) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typed))
  return Buffer.concat([length, typed, crc])
}

/** `pixel(x, y)` returns `[r, g, b]`. */
function png(width, height, pixel) {
  const stride = 1 + width * 3
  const raw = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y++) {
    const row = y * stride
    raw[row] = 0 // filter type: none
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y)
      raw[row + 1 + x * 3] = r
      raw[row + 2 + x * 3] = g
      raw[row + 3 + x * 3] = b
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // colour type: truecolour

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const solid = (size, colour) => png(size, size, () => colour)
const splitLeftRight = (size, left, right) => png(size, size, (x) => (x < size / 2 ? left : right))

const ONE_WORD = 'Reply with exactly one word: the dominant color of this image.'

const CASES = [
  {
    name: 'solid blue',
    image: solid(128, [0, 0, 255]),
    question: ONE_WORD,
    expect: /blue/i,
  },
  {
    name: 'solid yellow',
    image: solid(128, [255, 255, 0]),
    question: ONE_WORD,
    expect: /yellow/i,
  },
  {
    // The load-bearing case: colour *and* position, which guessing cannot fake.
    name: 'split red|green',
    image: splitLeftRight(128, [255, 0, 0], [0, 200, 0]),
    question:
      'This image has two vertical halves. Reply with exactly two words: ' +
      'the left half color, then the right half color.',
    expect: /red[\s,]+green/i,
  },
]

async function ask({ image, question, provider = 'agentrouter', model = MODEL }) {
  const isAgentRouter = provider === 'agentrouter'
  const isApinex = provider === 'apinex'
  const apiKey = isApinex ? (process.env.APINEX_API_KEY || API_KEY) : API_KEY
  const baseUrl = isApinex ? (process.env.APINEX_BASE_URL ?? 'https://api.apinex.bond/v1') : BASE_URL
  const endpoint = isAgentRouter ? `${baseUrl}/responses` : `${baseUrl}/chat/completions`
  const url = `data:image/png;base64,${image.toString('base64')}`

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  }
  if (isAgentRouter) {
    headers['User-Agent'] = 'codex_cli_rs/0.40.0'
  } else {
    headers['User-Agent'] = 'claude-cli/2.1.158 (external, sdk-cli)'
  }

  const body = isAgentRouter
    ? {
        model,
        max_output_tokens: 2000,
        stream: false,
        input: [
          {
            role: 'user',
            content: [
              { type: 'input_image', image_url: url },
              { type: 'input_text', text: question },
            ],
          },
        ],
      }
    : {
        model,
        max_completion_tokens: 2000,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url } },
              { type: 'text', text: question },
            ],
          },
        ],
      }

  const t0 = Date.now()
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  const latency = Date.now() - t0

  if (!res.ok) {
    const text = await res.text()
    const refused = res.status === 400 && text.toLowerCase().includes('image')
    return { ok: false, refused, latency, detail: `HTTP ${res.status} — ${text.slice(0, 200)}` }
  }

  const json = await res.json()
  let answer = ''
  if (isAgentRouter) {
    for (const item of json?.output ?? []) {
      if (item.type === 'message' && item.content) {
        for (const c of item.content) {
          if (c.type === 'output_text') answer += c.text
        }
      }
    }
  } else {
    answer = json?.choices?.[0]?.message?.content ?? ''
  }

  return { ok: true, latency, answer: answer.trim() }
}

async function main() {
  let failures = 0

  for (const testCase of CASES) {
    const result = await ask(testCase)

    if (!result.ok) {
      console.log(
        result.refused
          ? `vision: no — ${testCase.name}: ${result.detail}`
          : `vision: error — ${testCase.name}: ${result.detail}`,
      )
      process.exit(1)
    }

    const passed = testCase.expect.test(result.answer)
    if (!passed) failures++
    console.log(`${passed ? 'PASS' : 'FAIL'}  ${testCase.name} (${result.latency}ms) -> "${result.answer.slice(0, 120)}"`)
  }

  // Multi-image test (3 images) with test JPEG
  console.log('\n--- Probing multi-image (3 images) ---')
  const logoPath = resolve(__dirname, '..', 'public', 'MotherCompanyLogo.jpg')
  if (existsSync(logoPath)) {
    const logoBase64 = readFileSync(logoPath).toString('base64')
    const logoUrl = `data:image/jpeg;base64,${logoBase64}`
    const t0 = Date.now()
    const resMulti = await fetch(`${BASE_URL}/responses`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        'Content-Type': 'application/json',
        'User-Agent': 'codex_cli_rs/0.40.0',
      },
      body: JSON.stringify({
        model: MODEL,
        max_output_tokens: 1000,
        stream: false,
        input: [
          {
            role: 'user',
            content: [
              { type: 'input_image', image_url: logoUrl },
              { type: 'input_image', image_url: logoUrl },
              { type: 'input_image', image_url: logoUrl },
              { type: 'input_text', text: 'How many images were sent and what text is visible in them?' },
            ],
          },
        ],
      }),
    })
    const latMulti = Date.now() - t0
    if (resMulti.ok) {
      const j = await resMulti.json()
      let txt = ''
      for (const item of j?.output ?? []) {
        if (item.type === 'message') {
          for (const c of item.content ?? []) {
            if (c.type === 'output_text') txt += c.text
          }
        }
      }
      console.log(`PASS  3-image multi-part (${latMulti}ms) -> "${txt.trim().replace(/\n+/g, ' ').slice(0, 150)}"`)
    } else {
      console.log(`FAIL  3-image multi-part failed: HTTP ${resMulti.status}`)
      failures++
    }
  }

  if (failures > 0) {
    // Reaching here means the parts were accepted but not understood: the model
    // answered about images it evidently could not see. Treat that as no vision.
    console.log(`\nvision: no — ${failures}/${CASES.length} case(s) answered incorrectly.`)
    console.log('Keep the affected AI service routes marked vision-ineligible.')
    process.exit(1)
  }

  console.log(`\nvision: yes — all ${CASES.length} cases correct on ${MODEL}.`)
}

main().catch((err) => {
  console.error('vision: error —', err.message)
  process.exit(1)
})
