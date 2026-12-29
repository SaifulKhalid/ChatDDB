#!/usr/bin/env node

/**
 * Pins the sidebar name derived from the reader's own words.
 *
 * The rule that matters: a chat gets a name from the *question*, so a first turn
 * that fails still has one. Production had 132 of 330 sessions called "New
 * chat", and 69 of those were untitled precisely because the reply errored and
 * the old auto-title bailed on the error.
 *
 * Usage:
 *   npm run smoke:titles
 */

import { fileTitle, sidebarTitle, TITLE_MAX } from '../worker/lib/titles.ts'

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

console.log('\nworker/lib/titles.ts — naming a chat from what was typed\n')

// ---------------------------------------------------------------------------
console.log('  1. ordinary questions become names')
// ---------------------------------------------------------------------------
check(
  'Nyquist plot question',
  sidebarTitle('Sketch the Nyquist plot for K = 8') === 'Sketch the Nyquist plot for K = 8',
  String(sidebarTitle('Sketch the Nyquist plot for K = 8')),
)
check(
  'only the first non-empty line',
  sidebarTitle('\n\n  Explain LoRa in bengali\nand keep it short') === 'Explain LoRa in bengali',
)
check(
  'markdown heading is stripped',
  sidebarTitle('## Question 3: find the transfer function') === 'Question 3: find the transfer function',
  String(sidebarTitle('## Question 3: find the transfer function')),
)
check(
  'numbered list marker is stripped',
  sidebarTitle('1. Derive the state-space model') === 'Derive the state-space model',
)
check(
  'a leading course code is not mistaken for a list marker',
  sidebarTitle('312 Lab Manual, experiment 1') === '312 Lab Manual, experiment 1',
  String(sidebarTitle('312 Lab Manual, experiment 1')),
)
check(
  'Bangla survives untouched',
  sidebarTitle('স্মার্ট কৃষি: মাটির আর্দ্রতা মাপা') === 'স্মার্ট কৃষি: মাটির আর্দ্রতা মাপা',
)

// ---------------------------------------------------------------------------
console.log('\n  2. long prompts are cut on a word boundary')
// ---------------------------------------------------------------------------
const source =
  'Assuming K = 8, sketch the Nyquist plot of the open loop transfer function and identify every key point on the real axis'
const long = sidebarTitle(source)
check('ends with an ellipsis', long?.endsWith('…') === true, String(long))
check('within the cap once the ellipsis is removed', (long?.length ?? 0) <= TITLE_MAX + 1, String(long?.length))
check(
  'the cut lands on a space, not mid-word',
  long !== null && source.startsWith(long.slice(0, -1)) && source[long.length - 1] === ' ',
  String(long),
)
check('a short prompt is left alone', sidebarTitle('Solve this') === 'Solve this')

// ---------------------------------------------------------------------------
console.log('\n  3. nothing to name')
// ---------------------------------------------------------------------------
check('empty text yields null', sidebarTitle('') === null)
check('whitespace yields null', sidebarTitle('   \n\t ') === null)
check('a pasted image name yields null', sidebarTitle('image.png') === null)
check('a screenshot name yields null', sidebarTitle('Screenshot_2026_0803_001454.jpg') === null)

// ---------------------------------------------------------------------------
console.log('\n  4. an attachment can name a chat when the text cannot')
// ---------------------------------------------------------------------------
check(
  'course code and experiment survive',
  fileTitle('312 Lab Manual - Experiment 1 (Amplifiers).pdf') ===
    '312 Lab Manual Experiment 1 (Amplifiers)',
  String(fileTitle('312 Lab Manual - Experiment 1 (Amplifiers).pdf')),
)
check('extension is dropped', !String(fileTitle('Digital_Electronics_Lab_manual.pdf')).includes('.pdf'))
check('underscores read as spaces', String(fileTitle('EEE515_CT2_Answers.pdf')).includes('EEE515 CT2 Answers'))
check('no filename yields null', fileTitle(undefined) === null)
check('a generic filename yields null', fileTitle('image.png') === null)

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed === 0 ? 0 : 1)
