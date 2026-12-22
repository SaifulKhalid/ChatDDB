import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

// The deployed chat Worker uses a model registry embedded in its bundle.
// Input is the bundle with DEFAULT_MODEL = "gpt-6.2-astra".
const [input, output] = process.argv.slice(2)
assert.ok(input && output, 'Usage: node scripts/build-live-chat-model.mjs <active-bundle> <output>')
const active = readFileSync(input, 'utf8')
assert.equal(createHash('sha256').update(active).digest('hex'),
  'ea42562e99755a0bd494c28e6f9e0b7893c75f042420ddc0eac942bb3fc3ef37',
  'Review the model registry before patching a different release')

const source = active
  .replace('var DEFAULT_MODEL = "gpt-6.2-astra";', 'var DEFAULT_MODEL = "deepseek-v4.1-flash";')
  .replace('label: "GPT-6.2 Astra",', 'label: "DeepSeek V4.1 Flash",')
  .replace('    vision: true,\n    documents: true,\n    contextTokens: 4e5,',
    '    vision: false,\n    documents: true,\n    contextTokens: 4e5,')
  .replace('note: "Image input uses the Responses API; PDFs work via text extraction."',
    'note: "Text and PDF only; image input is not supported."')
  .replace('if (requested === "gpt-5.6-sol") requested = DEFAULT_MODEL;',
    'if (requested === "gpt-5.6-sol" || requested === "gpt-6.2-astra") requested = DEFAULT_MODEL;')

for (const needle of ['"deepseek-v4.1-flash"', '"DeepSeek V4.1 Flash"', 'vision: false,\n    documents: true,\n    contextTokens: 4e5', 'requested === "gpt-6.2-astra"']) {
  assert.ok(source.includes(needle), `Patch did not apply: ${needle}`)
}
writeFileSync(output, source)
