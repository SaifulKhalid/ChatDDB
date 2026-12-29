#!/usr/bin/env node

/**
 * Unit test for AI Routing & Catalog core logic:
 * - Error classification (transient vs terminal, crossable vs non-crossable)
 * - Safe message sanitization (no internal model/provider leakage)
 * - Static catalogue resolution & fallback ladder definition
 * - In-memory circuit breaker behavior
 * - Public model key mapping
 */

import { strict as assert } from 'assert'
import { classifyHttpResponse, classifyNetworkError } from '../worker/adapters/errors.ts'
import { MODELS, PROVIDERS, publicNameForServed, publicServices, resolveModel } from '../worker/catalog.ts'
import { getCircuitBreakerStatus } from '../worker/routing.ts'
import { toPublicModelKey } from '../worker/db/messages.ts'

let passed = 0
let failed = 0

function test(label, fn) {
  try {
    fn()
    console.log(`  ✓ ${label}`)
    passed++
  } catch (err) {
    console.log(`  ✗ ${label}: ${err.message}`)
    failed++
  }
}

console.log('\n======================================================')
console.log('AI Routing & Catalog Core Unit Tests')
console.log('======================================================\n')

// 1. Error Classification & Sanitization Tests
test('classifyHttpResponse: 429 Rate Limit is crossable with sanitized message', () => {
  const classified = classifyHttpResponse(
    429,
    { message: 'Rate limit exceeded on upstream model gpt-6.1-sol' },
    'ChatGPT',
    'Wireseal',
    'openai/gpt-6.2-sol',
    '30',
  )
  assert.equal(classified.crossable, true)
  assert.equal(classified.publicStatus, 429)
  assert.equal(classified.category, 'rate_limited')
  assert.equal(classified.retryAfterSeconds, 30)
  // Strict sanitization: must NEVER contain upstream model or provider name
  assert(!classified.publicMessage.includes('openai/gpt-6.2-sol'), 'Should not contain model ID')
  assert(!classified.publicMessage.includes('Wireseal'), 'Should not contain provider name')
  assert(classified.publicMessage.includes('ChatGPT'), 'Should reference public service name')
})

test('classifyHttpResponse: 502/503 Gateway Error is crossable', () => {
  const classified = classifyHttpResponse(
    502,
    { message: 'Bad Gateway from api.wireseal.dev/v1' },
    'ChatGPT',
    'Wireseal',
    'openai/gpt-6.2-sol',
  )
  assert.equal(classified.crossable, true)
  assert.equal(classified.publicStatus, 502)
  assert.equal(classified.category, 'upstream_server_error')
  assert(!classified.publicMessage.includes('wireseal.dev'), 'Should not leak upstream domain')
  assert(!classified.publicMessage.includes('openai/gpt-6.2-sol'), 'Should not leak model ID')
})

test('classifyHttpResponse: 400 Bad Request is NOT crossable (client issue)', () => {
  const classified = classifyHttpResponse(
    400,
    { message: 'Invalid format' },
    'ChatGPT',
    'Wireseal',
    'wireseal/never-stop',
  )
  assert.equal(classified.crossable, false)
  assert.equal(classified.publicStatus, 400)
  assert.equal(classified.category, 'bad_request')
})

test('classifyHttpResponse: 401 Insufficient Quota is crossable to backup provider', () => {
  const classified = classifyHttpResponse(
    401,
    { message: 'insufficient_user_quota: please recharge balance' },
    'ChatGPT',
    'Wireseal',
    'openai/gpt-6.2-sol',
  )
  assert.equal(classified.crossable, true)
  assert.equal(classified.category, 'quota_exhausted')
})

test('classifyNetworkError: Abort / Timeout is crossable', () => {
  const timeoutErr = new Error('The operation was aborted due to timeout')
  timeoutErr.name = 'TimeoutError'
  const classified = classifyNetworkError(timeoutErr, 'ChatGPT', 'Wireseal', 'openai/gpt-6.2-sol')
  assert.equal(classified.crossable, true)
  assert.equal(classified.category, 'timeout')
  assert.equal(classified.publicStatus, 504)
  assert(!classified.publicMessage.includes('Wireseal'))
})

// 2. Static Catalogue Tests
test('catalog: exactly one provider configured (Wireseal)', () => {
  assert.deepEqual(Object.keys(PROVIDERS).sort(), ['wireseal'])
  assert.equal(PROVIDERS.wireseal.protocol, 'chat_completions')
  assert.equal(PROVIDERS.wireseal.baseUrl, 'https://api.wireseal.dev/v1')
  assert.deepEqual(PROVIDERS.wireseal.keyEnvNames, ['WIRESEAL_API_KEY', 'WIRESEAL_API_KEY_2', 'WIRESEAL_API_KEY_3'])
  assert.equal(PROVIDERS.wireseal.headers['User-Agent'], undefined)
})

test('catalog: resolveModel resolves default and aliases', () => {
  const defaultModel = resolveModel()
  assert.equal(defaultModel.key, 'autopilot')
  assert.ok(defaultModel.targets.length >= 2, 'Autopilot has a cascade and a fallback target')

  const auto = resolveModel('auto')
  assert.equal(auto.key, 'autopilot')

  assert.equal(resolveModel('gpt').key, 'chatgpt')
  assert.equal(resolveModel('openai/gpt-6.2-sol').key, 'chatgpt')
  assert.equal(resolveModel('deepseek').key, 'deepseek')
  assert.equal(resolveModel('nope').key, 'autopilot', 'unknown keys decay to the default')
})

test('catalog: every model targets Wireseal with a live id', () => {
  for (const model of MODELS) {
    assert.ok(model.targets.length >= 1)
    for (const tgt of model.targets) {
      assert.equal(tgt.provider, 'wireseal')
      assert.ok(tgt.upstreamModel.length > 0)
      assert.ok(!tgt.upstreamModel.includes(' '), 'upstream ids never contain spaces')
    }
  }
})

test('catalog: exactly three headline entries, in composer order', () => {
  const headlines = MODELS.filter((m) => m.headline).map((m) => m.headline)
  assert.deepEqual(headlines, ['autopilot', 'chatgpt', 'deepseek'])
})

test('catalog: the client projection carries the headline picks and one default', () => {
  const served = publicServices()
  assert.equal(served.length, MODELS.length)
  assert.deepEqual(
    served.filter((s) => s.headline).map((s) => s.headline),
    ['autopilot', 'chatgpt', 'deepseek'],
    'the composer hides its quick picks unless all three arrive',
  )
  assert.deepEqual(served.filter((s) => s.default).map((s) => s.id), ['autopilot'])
  for (const service of served) {
    assert.ok(!JSON.stringify(service).includes('wireseal/'), 'no upstream ids in the projection')
    assert.ok(!('targets' in service), 'no routing table in the projection')
  }
})

test('catalog: vision capability matches every target of that model', () => {
  for (const model of MODELS) {
    for (const tgt of model.targets) {
      assert.equal(tgt.vision, model.capabilities.vision, `${model.key} target vision flag`)
    }
  }
})

test('catalog: publicNameForServed names the model that answered', () => {
  assert.equal(publicNameForServed('openai/gpt-6.2-sol'), 'ChatGPT')
  assert.equal(publicNameForServed('deepseek/deepseek-v4.1-flash-1017'), 'DeepSeek')
  assert.equal(publicNameForServed('z-ai/glm-5.3:free'), 'GLM-5.3')
  assert.equal(publicNameForServed('nvidia/nemotron-3.5-super-vl:free'), 'Nemotron VL')
  assert.equal(publicNameForServed('wireseal/never-stop'), null, 'the router itself is not a model')
  assert.equal(publicNameForServed('totally-unknown'), null)
  assert.equal(publicNameForServed(null), null)
})

test('classifyHttpResponse: missing upstream pool is a 503, not a credential error', () => {
  const classified = classifyHttpResponse(
    401,
    { message: 'no credential for provider' },
    'DeepSeek',
    'Wireseal',
    'deepseek/deepseek-v4.1-flash-1017',
    null,
    'user_credential_required',
  )
  assert.equal(classified.publicStatus, 503)
  assert.equal(classified.category, 'model_unavailable')
  assert.equal(classified.crossable, false)
  assert(!classified.publicMessage.includes('deepseek/'), 'Should not leak the upstream id')
})

// 3. Circuit Breaker & Health Tests
test('circuit breaker: getCircuitBreakerStatus returns object', () => {
  const status = getCircuitBreakerStatus()
  assert.equal(typeof status, 'object')
})

// 4. Public Model Key Mapping Tests
test('toPublicModelKey: maps internal IDs to clean public names', () => {
  assert.equal(toPublicModelKey('gpt-5.6-sol'), 'ChatGPT')
  assert.equal(toPublicModelKey('openai/gpt-6.2-sol'), 'ChatGPT')
  assert.equal(toPublicModelKey('deepseek/deepseek-v4.1-flash-1017'), 'DeepSeek')
  assert.equal(toPublicModelKey('deepseek-v4-flash'), 'DeepSeek')
  assert.equal(toPublicModelKey('z-ai/glm-5.3:free'), 'GLM-5.3')
  assert.equal(toPublicModelKey('nvidia/nemotron-3.5-super-vl:free'), 'Nemotron VL')
  assert.equal(toPublicModelKey('ChatGPT'), 'ChatGPT')
  assert.equal(toPublicModelKey(null), null)
})

test('toPublicModelKey: passes through every seeded public name unchanged', () => {
  // Includes the names the pre-Wireseal catalogue served: old transcript rows
  // still carry them and must keep rendering their badge.
  for (const name of ['Autopilot', 'ChatGPT', 'ChatGPT Terra', 'DeepSeek', 'GLM-5.3', 'Qwen 3.7 Flash', 'Gemini', 'Claude', 'Grok']) {
    assert.equal(toPublicModelKey(name), name)
  }
})

test('toPublicModelKey: anchors on a prefix, so "sol" no longer means ChatGPT', () => {
  assert.equal(toPublicModelKey('solar-10.7b'), null)
  assert.equal(toPublicModelKey('console-preview'), null)
  assert.equal(toPublicModelKey('my-gpt-clone'), null)
  assert.equal(toPublicModelKey('not-a-claude-model'), null)
})

test('toPublicModelKey: never leaks an image vendor or model id', () => {
  assert.equal(toPublicModelKey('@cf/black-forest-labs/flux-1-schnell'), 'Image')
  assert.equal(toPublicModelKey('pollinations/flux'), 'Image')
  assert.equal(toPublicModelKey('pollinations/turbo'), 'Image')
})

test('toPublicModelKey: withholds anything it cannot classify', () => {
  assert.equal(toPublicModelKey('some-unreleased-model-v9'), null)
  assert.equal(toPublicModelKey('gpt'), null)
  assert.equal(toPublicModelKey(undefined), undefined)
  assert.equal(toPublicModelKey(''), '')
})

console.log(`\n======================================================`)
console.log(`Results: ${passed} passed, ${failed} failed`)
console.log(`======================================================\n`)

if (failed > 0) process.exit(1)
