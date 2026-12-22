/** Build a narrow repair for the older live chat Worker, preserving its other code. */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'

const originalFile = process.argv[2] ?? '.analysis/live-worker/index.js'
const original = fs.readFileSync(originalFile, 'utf8')
const sha = createHash('sha256').update(original).digest('hex')
const expected = '123f8df6362eca901979ac690f8495944e67cd2650129ca2268d0afd7f2154cb'
if (sha !== expected) throw new Error('Live bundle differs from the reviewed version; download and review it before patching.')
let source = original
function replaceOnce(before, after) {
  if (source.split(before).length !== 2) throw new Error('Expected exactly one patch location: ' + before.slice(0, 90))
  source = source.replace(before, after)
}
replaceOnce('res = await fetch(url, {', 'res = await fetchChatCompatible(url, {')
replaceOnce('const res = await fetch(`${cfg.baseUrl}/chat/completions`, {', 'const res = await fetchChatCompatible(`${cfg.baseUrl}/chat/completions`, {')
replaceOnce('id: "gpt-5.6-sol",\n    label: "GPT-5.6 Sol",\n    provider: "agentrouter",\n    vision: false,', 'id: "gpt-5.6-sol",\n    label: "GPT-5.6 Sol",\n    provider: "agentrouter",\n    vision: true,')
replaceOnce('note: "Image input is pending an AgentRouter capability probe; PDFs work via text extraction."', 'note: "Image input uses the Responses API; PDFs work via text extraction."')
replaceOnce(
  'ctx.exec.waitUntil(persistFailure(ctx, session.id, model, failed, err.message));',
  'const publicError = new ApiError(err.status === 429 ? 429 : 502, "upstream_unavailable", "The AI service is temporarily unavailable. Please try again shortly.");\n      ctx.exec.waitUntil(persistFailure(ctx, session.id, model, failed, publicError.message));',
)
replaceOnce(
  '        err.message\n      );\n    }\n    throw err;\n  }\n  const stream = toClientStream(attempt.res',
  '        err.message\n      );\n      throw publicError;\n    }\n    throw err;\n  }\n  const stream = toClientStream(attempt.res',
)
const bridge = path.resolve('worker/adapters/responses.ts').replaceAll('\\', '/')
source = `import { fetchChatCompatible } from ${JSON.stringify(bridge)};\n` + source
const outdir = '.analysis/live-worker/patched'
fs.mkdirSync(outdir, { recursive: true })
fs.writeFileSync(`${outdir}/reviewed-entry.mjs`, source)
const options = { stdin: { contents: source, resolveDir: process.cwd(), sourcefile: 'live-chat-hotfix.mjs' }, bundle: true, format: 'esm', platform: 'browser', target: 'es2023', logLevel: 'warning' }
await build({ ...options, outfile: `${outdir}/index.js` })
await build({ ...options, stdin: { ...options.stdin, contents: source + '\nexport { createChatCompletion, generateTitle, postChat, UpstreamError, MODELS };\n' }, outfile: `${outdir}/test-entry.mjs` })
const patchedSha = createHash('sha256').update(fs.readFileSync(`${outdir}/index.js`)).digest('hex')
fs.writeFileSync(`${outdir}/manifest.json`, JSON.stringify({ worker: 'chat', baseVersion: '62c09233-91b2-481f-9eef-61bdda0d703b', originalSha256: sha, patchedSha256: patchedSha, changes: ['Protocol retry for chat and automatic conversation titles', 'Normalize Responses text, usage, tool calls and stream errors', 'Classify exhausted upstream failures as safe 502/429 errors', 'Enable image input after staged capability verification'] }, null, 2))
console.log(JSON.stringify({ output: `${outdir}/index.js`, originalSha256: sha, patchedSha256: patchedSha, bytes: fs.statSync(`${outdir}/index.js`).size }, null, 2))
