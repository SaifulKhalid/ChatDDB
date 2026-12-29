/**
 * Static catalogue of the upstream AI provider and the models ChatDDB exposes.
 *
 * One upstream provider: Wireseal (`https://api.wireseal.dev/v1`), an
 * OpenAI-compatible gateway that routes a request across free-tier pools and
 * reports which model actually answered in `X-Wireseal-Model-Served`.
 *
 * Zero D1 queries on the routing path: everything here is a constant.
 */

export type ProviderKey = 'wireseal'

export interface ProviderConfig {
  key: ProviderKey
  label: string
  baseUrl: string
  protocol: 'chat_completions'
  headers: Record<string, string>
  keyEnvNames: string[]
  ttfbTimeoutMs: number
  totalTimeoutMs: number
  tokenParam: 'max_tokens'
}

export interface ModelTarget {
  provider: ProviderKey
  upstreamModel: string
  vision: boolean
}

export interface ModelCapabilities {
  vision: boolean
  documents: boolean
  reasoning: boolean
  tools: boolean
}

/** The three entries the composer surfaces as one-tap buttons. */
export type HeadlineKey = 'autopilot' | 'chatgpt' | 'deepseek'

export interface PublicModel {
  key: string
  name: string
  description: string
  aliases: string[]
  capabilities: ModelCapabilities
  targets: ModelTarget[]
  default?: boolean
  /** Present only on the three headline entries. */
  headline?: HeadlineKey
}

export const PROVIDERS: Record<ProviderKey, ProviderConfig> = {
  wireseal: {
    key: 'wireseal',
    label: 'Wireseal',
    baseUrl: 'https://api.wireseal.dev/v1',
    protocol: 'chat_completions',
    headers: {},
    keyEnvNames: ['WIRESEAL_API_KEY', 'WIRESEAL_API_KEY_2', 'WIRESEAL_API_KEY_3'],
    // 30s of silence before failing over: the `never-stop` cascade retries
    // across pools itself, so a tighter deadline would cancel turns that were
    // about to succeed.
    ttfbTimeoutMs: 30000,
    totalTimeoutMs: 180000,
    tokenParam: 'max_tokens',
  },
}

/** Autopilot: Wireseal's own 8-model cross-provider cascade. */
export const AUTOPILOT_MODEL = 'wireseal/never-stop'
/** Autopilot on a turn carrying an image, where the cascade head cannot see. */
export const AUTOPILOT_VISION_MODEL = 'wireseal/vision'

function target(upstreamModel: string, vision: boolean): ModelTarget {
  return { provider: 'wireseal', upstreamModel, vision }
}

/**
 * Every model this deployment can reach.
 *
 * `upstreamModel` is the live Wireseal id. Pinned entries are exact ids, so
 * Wireseal answers with that model or fails — it does not silently substitute.
 * `vision` mirrors the upstream capability flag, because ChatDDB refuses an
 * image attachment for a model that cannot read one.
 */
export const MODELS: PublicModel[] = [
  {
    key: 'autopilot',
    name: 'Autopilot',
    description: 'Picks the best available model for each message and fails over automatically.',
    aliases: ['autopilot', 'auto', 'default'],
    capabilities: { vision: true, documents: true, reasoning: true, tools: true },
    targets: [target(AUTOPILOT_MODEL, true), target('wireseal/flagship', true)],
    default: true,
    headline: 'autopilot',
  },
  {
    key: 'chatgpt',
    name: 'ChatGPT',
    description: 'Flagship general reasoning, coding, and vision.',
    aliases: ['chatgpt', 'gpt', 'gpt-6.2-sol'],
    capabilities: { vision: true, documents: true, reasoning: true, tools: true },
    targets: [target('openai/gpt-6.2-sol', true)],
    headline: 'chatgpt',
  },
  {
    key: 'deepseek',
    name: 'DeepSeek',
    description: 'Long-context reasoning and code at high throughput.',
    aliases: ['deepseek', 'deepseek-v4'],
    capabilities: { vision: true, documents: true, reasoning: true, tools: true },
    targets: [target('deepseek/deepseek-v4.1-flash-1017', true)],
    headline: 'deepseek',
  },
  {
    key: 'chatgpt-6.1',
    name: 'ChatGPT 6.1',
    description: 'Previous-generation flagship; steady when 6.2 is rate-limited.',
    aliases: ['chatgpt-6.1', 'gpt-6.1-sol'],
    capabilities: { vision: true, documents: true, reasoning: true, tools: true },
    targets: [target('openai/gpt-6.1-sol', true)],
  },
  {
    key: 'chatgpt-terra',
    name: 'ChatGPT Terra',
    description: 'Balanced flagship tuned for everyday chat and analysis.',
    aliases: ['chatgpt-terra', 'gpt-6.1-terra'],
    capabilities: { vision: true, documents: true, reasoning: true, tools: true },
    targets: [target('openai/gpt-6.1-terra', true)],
  },
  {
    key: 'chatgpt-luna',
    name: 'ChatGPT Luna',
    description: 'Lightweight flagship for quick answers.',
    aliases: ['chatgpt-luna', 'gpt-6-luna'],
    capabilities: { vision: true, documents: true, reasoning: false, tools: true },
    targets: [target('openai/gpt-6-luna', true)],
  },
  {
    key: 'glm',
    name: 'GLM-5.3',
    description: 'Large mixture-of-experts model that is strong at coding.',
    aliases: ['glm', 'glm-5.3'],
    capabilities: { vision: false, documents: true, reasoning: true, tools: true },
    targets: [target('z-ai/glm-5.3:free', false)],
  },
  {
    key: 'nemotron-ultra',
    name: 'Nemotron Ultra',
    description: '550B reasoning model for hard problems.',
    aliases: ['nemotron', 'nemotron-ultra'],
    capabilities: { vision: false, documents: true, reasoning: true, tools: true },
    targets: [target('nvidia/nemotron-3-ultra-550b-a55b:free', false)],
  },
  {
    key: 'nemotron-vl',
    name: 'Nemotron VL',
    description: 'Vision and video model for describing images and charts.',
    aliases: ['nemotron-vl'],
    capabilities: { vision: true, documents: true, reasoning: true, tools: true },
    targets: [target('nvidia/nemotron-3.5-super-vl:free', true)],
  },
  {
    key: 'nemotron-lightning',
    name: 'Nemotron Lightning',
    description: 'Fast 1M-context model for long documents.',
    aliases: ['nemotron-lightning'],
    capabilities: { vision: false, documents: true, reasoning: true, tools: true },
    targets: [target('nvidia/nemotron-3.5-lightning:free', false)],
  },
  {
    key: 'nemotron-omni',
    name: 'Nemotron Omni',
    description: 'Compact omni-modal model for mixed text and image input.',
    aliases: ['nemotron-omni'],
    capabilities: { vision: true, documents: true, reasoning: true, tools: true },
    targets: [target('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', true)],
  },
  {
    key: 'gemma-31b',
    name: 'Gemma 4 31B',
    description: 'Open-weights vision model with predictable behaviour.',
    aliases: ['gemma', 'gemma-31b'],
    capabilities: { vision: true, documents: true, reasoning: false, tools: true },
    targets: [target('google/gemma-4-31b-it:free', true)],
  },
  {
    key: 'gemma-26b',
    name: 'Gemma 4 26B',
    description: 'Faster Gemma variant for high-volume chat.',
    aliases: ['gemma-26b'],
    capabilities: { vision: true, documents: true, reasoning: false, tools: true },
    targets: [target('google/gemma-4-26b-a4b-it:free', true)],
  },
  {
    key: 'intellect',
    name: 'INTELLECT-4',
    description: '284B reasoning model with a 1M-token context.',
    aliases: ['intellect', 'intellect-4'],
    capabilities: { vision: false, documents: true, reasoning: true, tools: true },
    targets: [target('prime-intellect/intellect-4:free', false)],
  },
  {
    key: 'flint',
    name: 'Flint 1.1',
    description: 'Open coding model for short, focused edits.',
    aliases: ['flint'],
    capabilities: { vision: false, documents: true, reasoning: false, tools: true },
    targets: [target('recursive/flint-v1.1:free', false)],
  },
  {
    key: 'toolcall',
    name: 'ScaleDown Toolcall',
    description: 'Tuned for tool use and agent-style steps.',
    aliases: ['toolcall'],
    capabilities: { vision: false, documents: true, reasoning: false, tools: true },
    targets: [target('scaledown/toolcall:free', false)],
  },
  {
    key: 'particle',
    name: 'Particle-1',
    description: 'Agentic coding model with a 1M-token context.',
    aliases: ['particle'],
    capabilities: { vision: true, documents: true, reasoning: false, tools: true },
    targets: [target('particle-ai/particle-1:free', true)],
  },
  {
    key: 'lfm',
    name: 'LFM-3',
    description: 'Very fast small model for short exchanges.',
    aliases: ['lfm'],
    capabilities: { vision: false, documents: true, reasoning: false, tools: true },
    targets: [target('liquid/lfm-3-1.7b:free', false)],
  },
  {
    key: 'beam',
    name: 'Beam Contributor',
    description: 'General-purpose model on a separate provider pool.',
    aliases: ['beam'],
    capabilities: { vision: false, documents: true, reasoning: false, tools: true },
    targets: [target('reflection/beam-contributor', false)],
  },
  {
    key: 'glyph',
    name: 'Glyph Cluster',
    description: 'General-purpose model on a separate provider pool.',
    aliases: ['glyph'],
    capabilities: { vision: false, documents: true, reasoning: false, tools: true },
    targets: [target('stealth/glyph-cluster', false)],
  },
  {
    key: 'qwen',
    name: 'Qwen 3.7 Flash',
    description: 'Fast vision model with a large context.',
    aliases: ['qwen', 'qwen-3.7-flash'],
    capabilities: { vision: true, documents: true, reasoning: false, tools: true },
    targets: [target('qwen/qwen3.7-flash:free', true)],
  },
]

/** The catalogue as the browser sees it. Carries no upstream ids or keys. */
export interface PublicAiService {
  id: string
  name: string
  description: string | null
  vision: boolean
  documents: boolean
  reasoning: boolean
  tools: boolean
  default: boolean
  headline?: HeadlineKey
}

/**
 * The one projection of `MODELS` served to clients.
 *
 * `/api/ai-services` and `/api/me` both call this: they drifted once, and the
 * composer's headline picks vanished on the endpoint the app actually reads.
 */
export function publicServices(): PublicAiService[] {
  const defaultKey = (MODELS.find((m) => m.default) ?? MODELS[0]).key
  return MODELS.map((m) => ({
    id: m.key,
    name: m.name,
    description: m.description,
    vision: m.capabilities.vision,
    documents: m.capabilities.documents,
    reasoning: m.capabilities.reasoning,
    tools: m.capabilities.tools,
    default: m.key === defaultKey,
    ...(m.headline ? { headline: m.headline } : {}),
  }))
}

/**
 * Resolves a model key or alias to a PublicModel.
 * Zero database lookup. Unknown keys fall back to the default entry.
 */
export function resolveModel(requestedKey?: string | null): PublicModel {
  const req = requestedKey?.trim().toLowerCase()
  const fallback = MODELS.find((m) => m.default) ?? MODELS[0]
  if (!req || req === 'auto' || req === 'default' || req === 'autopilot') return fallback

  const direct = MODELS.find((m) => m.key === req)
  if (direct) return direct

  const alias = MODELS.find((m) => m.aliases.includes(req))
  if (alias) return alias

  // A pasted upstream id is a legitimate way to ask for a model.
  const byTarget = MODELS.find((m) => m.targets.some((t) => t.upstreamModel.toLowerCase() === req))
  if (byTarget) return byTarget

  return fallback
}

/**
 * Maps the model Wireseal says it served to the public name shown to the user.
 *
 * Exact ids first, then family prefixes, so a peer model inside the Autopilot
 * cascade (`openai/gpt-6.1-sol` answering an Autopilot turn) still gets a name.
 * Null means "we cannot say" — the caller falls back to what the user chose.
 */
export function publicNameForServed(servedModelId: string | null | undefined): string | null {
  if (!servedModelId) return null
  const id = servedModelId.trim().toLowerCase()
  if (!id) return null

  for (const model of MODELS) {
    if (model.targets.some((t) => t.upstreamModel.toLowerCase() === id)) {
      // Autopilot is a router, not a model: report the model that answered.
      return model.headline === 'autopilot' ? null : model.name
    }
  }

  const FAMILIES: readonly (readonly [string, string])[] = [
    ['openai/gpt-', 'ChatGPT'],
    ['gpt-', 'ChatGPT'],
    ['deepseek/', 'DeepSeek'],
    ['deepseek-', 'DeepSeek'],
    ['z-ai/glm', 'GLM-5.3'],
    ['glm', 'GLM-5.3'],
    ['nvidia/nemotron-3-ultra', 'Nemotron Ultra'],
    ['nvidia/nemotron-3.5-super-vl', 'Nemotron VL'],
    ['nvidia/nemotron-3.5-lightning', 'Nemotron Lightning'],
    ['nvidia/nemotron-3-nano-omni', 'Nemotron Omni'],
    ['nvidia/nemotron', 'Nemotron'],
    ['google/gemma', 'Gemma'],
    ['gemma', 'Gemma'],
    ['qwen/', 'Qwen'],
    ['qwen', 'Qwen'],
    ['prime-intellect/', 'INTELLECT-4'],
    ['recursive/', 'Flint'],
    ['scaledown/', 'ScaleDown Toolcall'],
    ['particle-ai/', 'Particle-1'],
    ['liquid/', 'LFM-3'],
    ['reflection/', 'Beam Contributor'],
    ['stealth/', 'Glyph Cluster'],
  ]

  for (const [prefix, name] of FAMILIES) {
    if (id.startsWith(prefix)) return name
  }
  return null
}
