/**
 * Routing layer for ChatDDB.
 *
 * One upstream provider (Wireseal), one wire protocol (OpenAI chat completions).
 * What is left here is the part worth keeping:
 *  - per-isolate in-memory circuit breaker (trips for 60s after 3 failures)
 *  - last-good API key memory per provider, rotated on auth errors and 429
 *  - 30s TTFB deadline separate from the 180s total deadline
 *  - silent failover before the first byte
 *  - the model Wireseal says it actually served, for attribution
 */

import {
  type ModelTarget,
  type ProviderConfig,
  type ProviderKey,
  type PublicModel,
  AUTOPILOT_MODEL,
  AUTOPILOT_VISION_MODEL,
  PROVIDERS,
  resolveModel,
} from './catalog.ts'
import type { ChatMessage, ToolDefinition } from './adapters/types.ts'
import {
  ClassifiedUpstreamError,
  classifyHttpResponse,
  classifyNetworkError,
} from './adapters/errors.ts'
import type { WorkerEnv } from './env.ts'

export interface RouteInput {
  serviceOrKey?: string
  model?: PublicModel
  content?: string
  messages: ChatMessage[]
  hasImages?: boolean
  tools?: ToolDefinition[]
  clientSignal: AbortSignal
  env: WorkerEnv
}

export interface RoutedResult {
  res: Response
  model: PublicModel
  target: ModelTarget
  provider: ProviderConfig
  upstreamModelId: string
  /** The model Wireseal reports it actually used, when it says. */
  servedModelId: string | null
  latencyMs: number
}

// ---------------------------------------------------------------------------
// Per-isolate in-memory state
// ---------------------------------------------------------------------------

interface TargetHealth {
  consecutiveFailures: number
  circuitUntil: number
  lastLatencyMs?: number
}

const healthMap = new Map<string, TargetHealth>()
const lastGoodKeyMap = new Map<ProviderKey, number>()

function targetKey(t: ModelTarget): string {
  return `${t.provider}:${t.upstreamModel}`
}

function isCircuitOpen(t: ModelTarget): boolean {
  const h = healthMap.get(targetKey(t))
  return Boolean(h && h.consecutiveFailures >= 3 && h.circuitUntil > Date.now())
}

function recordSuccess(t: ModelTarget, latencyMs: number): void {
  healthMap.set(targetKey(t), { consecutiveFailures: 0, circuitUntil: 0, lastLatencyMs: latencyMs })
}

function recordFailure(t: ModelTarget): void {
  const k = targetKey(t)
  const current = healthMap.get(k) ?? { consecutiveFailures: 0, circuitUntil: 0 }
  const nextFailures = current.consecutiveFailures + 1
  const trip = nextFailures >= 3
  healthMap.set(k, {
    consecutiveFailures: nextFailures,
    circuitUntil: trip ? Date.now() + 60_000 : current.circuitUntil,
    lastLatencyMs: current.lastLatencyMs,
  })
}

export function getCircuitBreakerStatus(): Record<string, { open: boolean; failures: number; circuitUntil: number }> {
  const result: Record<string, { open: boolean; failures: number; circuitUntil: number }> = {}
  for (const [k, v] of healthMap.entries()) {
    result[k] = {
      open: v.consecutiveFailures >= 3 && v.circuitUntil > Date.now(),
      failures: v.consecutiveFailures,
      circuitUntil: v.circuitUntil,
    }
  }
  return result
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

export function resolveApiKeys(env: WorkerEnv, providerKey: ProviderKey): string[] {
  const cfg = PROVIDERS[providerKey]
  const keys: string[] = []
  for (const name of cfg.keyEnvNames) {
    const val = (env as unknown as Record<string, unknown>)[name]
    if (typeof val === 'string') {
      const trimmed = val.trim().replace(/^Bearer\s+/i, '').replace(/^["']|["']$/g, '')
      if (trimmed && trimmed !== 'sk-replace-me' && !keys.includes(trimmed)) {
        keys.push(trimmed)
      }
    }
  }
  return keys
}

// ---------------------------------------------------------------------------
// Upstream transport
// ---------------------------------------------------------------------------

export async function callUpstream(
  target: ModelTarget,
  provider: ProviderConfig,
  keys: string[],
  request: {
    messages: ChatMessage[]
    tools?: ToolDefinition[]
    clientSignal: AbortSignal
    ttfbTimeoutMs?: number
    totalTimeoutMs?: number
  },
): Promise<{ res: Response; latencyMs: number; servedModelId: string | null }> {
  if (keys.length === 0) {
    throw new ClassifiedUpstreamError({
      publicStatus: 500,
      category: 'not_configured',
      crossable: true,
      publicMessage: `AI provider "${provider.label}" is not configured.`,
      internalDiagnostic: `[${provider.label}] No API keys present in environment`,
    })
  }

  const startIdx = (lastGoodKeyMap.get(provider.key) ?? 0) % keys.length
  const keyOrder = keys.map((_, i) => (startIdx + i) % keys.length)
  const url = `${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`

  const bodyObj: Record<string, unknown> = {
    model: target.upstreamModel,
    stream: true,
    messages: request.messages,
  }
  if (request.tools && request.tools.length > 0) {
    bodyObj.tools = request.tools
    bodyObj.tool_choice = 'auto'
  }
  const bodyJson = JSON.stringify(bodyObj)

  let lastError: ClassifiedUpstreamError | null = null

  for (let attempt = 0; attempt < keyOrder.length; attempt++) {
    const keyIdx = keyOrder[attempt]
    const apiKey = keys[keyIdx]

    if (request.clientSignal.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    const controller = new AbortController()
    const onAbort = () => controller.abort()
    request.clientSignal.addEventListener('abort', onAbort, { once: true })

    let timedOutOnTtfb = false
    const ttfbTimer = setTimeout(() => {
      timedOutOnTtfb = true
      controller.abort()
    }, request.ttfbTimeoutMs ?? provider.ttfbTimeoutMs ?? 30000)

    const totalTimer = setTimeout(() => {
      controller.abort()
    }, request.totalTimeoutMs ?? provider.totalTimeoutMs ?? 180000)

    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...provider.headers,
    }

    const startTime = performance.now()

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: bodyJson,
        signal: controller.signal,
      })

      clearTimeout(ttfbTimer)
      request.clientSignal.removeEventListener('abort', onAbort)
      const latencyMs = Math.round(performance.now() - startTime)

      if (res.ok && res.body) {
        clearTimeout(totalTimer)
        lastGoodKeyMap.set(provider.key, keyIdx)
        const servedModelId = res.headers.get('x-wireseal-model-served')
        // The stream is OpenAI-shaped; Wireseal's `: wireseal-receipt` trailer
        // and other comments are discarded by the SSE parser downstream.
        return { res, latencyMs, servedModelId: servedModelId || null }
      }

      clearTimeout(totalTimer)
      const errText = await res.text().catch(() => '')
      let message = errText
      let code: string | null = null
      try {
        const j = JSON.parse(errText) as {
          error?: { message?: string; code?: string }
          message?: string
          code?: string
        }
        message = j.error?.message ?? j.message ?? errText
        code = j.error?.code ?? j.code ?? null
      } catch {}

      const classified = classifyHttpResponse(
        res.status,
        { message },
        'AI service',
        provider.label,
        target.upstreamModel,
        res.headers.get('retry-after'),
        code,
      )

      if (res.status === 400) {
        console.error(
          `[routing] REQUEST-SHAPE 400 on ${provider.label} ${target.upstreamModel}: ${classified.internalDiagnostic}`,
        )
      }

      lastError = new ClassifiedUpstreamError(classified)

      // Rotate only when the *account key* is at fault. Wireseal reports a
      // missing upstream pool as 401 `user_credential_required`, which no other
      // key of ours can fix.
      const isKeyFault =
        res.status === 429 ||
        (res.status === 401 && (code === null || code === 'invalid_api_key' || code === 'missing_api_key'))

      if (isKeyFault && attempt < keyOrder.length - 1) {
        console.warn(`[${provider.label}] key rotation: key ${attempt + 1}/${keys.length} got HTTP ${res.status}`)
        continue
      }

      throw lastError
    } catch (err) {
      clearTimeout(ttfbTimer)
      clearTimeout(totalTimer)
      request.clientSignal.removeEventListener('abort', onAbort)

      if (request.clientSignal.aborted) {
        throw new DOMException('Aborted', 'AbortError')
      }

      if (timedOutOnTtfb) {
        lastError = new ClassifiedUpstreamError({
          publicStatus: 504,
          category: 'ttfb_timeout',
          crossable: true,
          publicMessage: 'The AI model took too long to begin responding. Failing over.',
          internalDiagnostic: `[${provider.label}] TTFB timed out for ${target.upstreamModel}`,
        })
        throw lastError
      }

      if (err instanceof ClassifiedUpstreamError) {
        throw err
      }

      lastError = new ClassifiedUpstreamError(
        classifyNetworkError(err, 'AI service', provider.label, target.upstreamModel),
      )
      throw lastError
    }
  }

  throw lastError ?? new Error('All keys failed')
}

// ---------------------------------------------------------------------------
// Main router
// ---------------------------------------------------------------------------

export async function routeChat(input: RouteInput): Promise<RoutedResult> {
  const model = input.model ?? resolveModel(input.serviceOrKey ?? 'autopilot')

  // A turn carrying an image cannot go to the Autopilot cascade head, which is
  // text-first: swap in the vision alias so the image is actually read.
  const targets = input.hasImages
    ? model.targets.map((t) =>
        t.upstreamModel === AUTOPILOT_MODEL
          ? { ...t, upstreamModel: AUTOPILOT_VISION_MODEL, vision: true }
          : t,
      )
    : model.targets

  let candidateTargets = targets.filter((t) => resolveApiKeys(input.env, t.provider).length > 0)
  if (input.hasImages) {
    candidateTargets = candidateTargets.filter((t) => t.vision)
  }

  if (candidateTargets.length === 0) {
    throw new ClassifiedUpstreamError({
      publicStatus: 500,
      category: 'not_configured',
      crossable: false,
      publicMessage: 'No AI providers are configured. Set WIRESEAL_API_KEY.',
      internalDiagnostic: 'Zero configured providers found in environment',
    })
  }

  const healthy = candidateTargets.filter((t) => !isCircuitOpen(t))
  let orderedTargets = healthy

  // If every target is tripped, pick the one that recovers soonest.
  if (healthy.length === 0) {
    orderedTargets = [...candidateTargets].sort((a, b) => {
      const uA = healthMap.get(targetKey(a))?.circuitUntil ?? 0
      const uB = healthMap.get(targetKey(b))?.circuitUntil ?? 0
      return uA - uB
    })
  }

  let lastError: ClassifiedUpstreamError | null = null

  for (let idx = 0; idx < orderedTargets.length; idx++) {
    const target = orderedTargets[idx]
    const provider = PROVIDERS[target.provider]
    const keys = resolveApiKeys(input.env, target.provider)

    try {
      const { res, latencyMs, servedModelId } = await callUpstream(target, provider, keys, {
        messages: input.messages,
        tools: input.tools,
        clientSignal: input.clientSignal,
      })

      recordSuccess(target, latencyMs)
      return {
        res,
        model,
        target,
        provider,
        upstreamModelId: target.upstreamModel,
        servedModelId,
        latencyMs,
      }
    } catch (err) {
      if (input.clientSignal.aborted) {
        throw new DOMException('Aborted', 'AbortError')
      }

      const classified =
        err instanceof ClassifiedUpstreamError
          ? err
          : new ClassifiedUpstreamError(
              classifyNetworkError(err, 'AI service', provider.label, target.upstreamModel),
            )

      lastError = classified
      recordFailure(target)

      // Request-shape 400 errors mean the request itself is malformed: fail
      // loudly rather than replay the same body against another route.
      if (
        classified.classification.category === 'bad_request' ||
        classified.classification.category === 'validation_error'
      ) {
        console.error(
          `[routing] Halting on request-shape 400 from ${provider.label} ${target.upstreamModel}: ${classified.classification.internalDiagnostic}`,
        )
        throw classified
      }

      // A model the user picked explicitly (a single target) must not be answered
      // by a different model. Autopilot keeps its failover ladder for every
      // error class, because its answer *is* whichever model came through.
      if (!classified.classification.crossable && orderedTargets.length === 1) {
        throw classified
      }

      if (idx < orderedTargets.length - 1) {
        console.warn(
          `[routing] target failed, failing over silently: ${provider.label} ${target.upstreamModel} (${classified.classification.category}) - ${classified.classification.internalDiagnostic}`,
        )
        continue
      }

      throw classified
    }
  }

  throw (
    lastError ??
    new ClassifiedUpstreamError({
      publicStatus: 502,
      category: 'all_routes_failed',
      crossable: false,
      publicMessage: 'All AI model routes are temporarily unavailable.',
      internalDiagnostic: 'Exhausted all available candidate routes',
    })
  )
}
