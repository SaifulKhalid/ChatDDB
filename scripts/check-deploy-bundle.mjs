#!/usr/bin/env node

/**
 * Refuses to deploy a bundle built without Firebase client config.
 *
 * Vite silently inlines nothing when `VITE_FIREBASE_*` is unset, so a deploy
 * from a clean checkout ships an app whose login screen says sign-in is not
 * configured — and the build succeeds, so nothing catches it. The values are
 * public identifiers, not secrets: `.env.local.example` lists them and
 * `https://<project>.firebaseapp.com/__/firebase/init.json` publishes them.
 *
 * Set SKIP_AUTH_CHECK=1 for a deliberate no-auth deployment.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

if (process.env.SKIP_AUTH_CHECK === '1') {
  console.log('deploy check: skipped (SKIP_AUTH_CHECK=1)')
  process.exit(0)
}

const dist = 'dist'
const assets = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js'))
const hasConfig = assets.some((file) =>
  readFileSync(join(dist, 'assets', file), 'utf8').includes('AIza'),
)

if (!hasConfig) {
  console.error(
    [
      'deploy check: dist/assets has no Firebase API key, so the login screen would ship broken.',
      'Add the VITE_FIREBASE_* values from .env.local.example to .env.local and rebuild,',
      'or set SKIP_AUTH_CHECK=1 if this deployment is meant to run without sign-in.',
    ].join('\n'),
  )
  process.exit(1)
}

console.log(`deploy check: Firebase client config present in ${assets.length} JS chunks`)
