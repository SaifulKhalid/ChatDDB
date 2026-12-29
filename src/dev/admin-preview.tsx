/**
 * Dev-only admin preview.
 *
 * The admin panel cannot be opened without a real Firebase admin session, so
 * `npm run dev` → `/preview.html` renders it against canned API responses
 * instead. That keeps the panel reviewable at phone and desktop widths without
 * a Google account, and it never ships: the production build only takes
 * `index.html` as an entry.
 *
 * Not a test — the fixtures are shaped by eye from `lib/adminApi.ts`. If a
 * response shape changes, this drifts silently and the panel is the thing that
 * will look wrong.
 */

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import { AuthContext } from '../lib/auth'
import type { AuthState } from '../lib/auth'
import { configureApiClient } from '../lib/apiClient'
import { AdminPanel } from '../components/admin/AdminPanel'

const DAY = 86_400_000
const now = Date.now()

const NAMES = [
  'Saiful Khalid', 'Html Withkhalid', 'Sharif Hasan', 'Motinur Sarkar', 'Ami Claude',
  'Itanvirul Haque', 'Proplayer Ishere', 'Safia Soha', 'Tanvir Ahmed', 'Nusrat Jahan',
  'Rakibul Islam', 'Mehedi Hasan',
]

const users = NAMES.map((name, i) => ({
  id: `u-${String(i + 1).padStart(3, '0')}-9c4a-4b21-8f3e-77d2a1b0${String(i).padStart(4, '0')}`,
  email: i === 3 || i === 7 ? '' : `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`,
  name: i === 3 || i === 7 ? null : name,
  picture: null,
  role: i === 0 ? 'admin' : 'user',
  status: i === 5 ? 'suspended' : 'active',
  isGuest: i === 3 || i === 7,
  createdAt: now - (i + 2) * DAY,
  lastLogin: now - i * 3_600_000,
  loginCount: 40 - i * 3,
  counts: { sessions: 24 - i, messages: 180 - i * 11, files: (i * 3) % 7 },
}))

const sessions = Array.from({ length: 9 }, (_, i) => ({
  id: `s-${i}-9f8e-4c1a-b7d2-${String(1000 + i)}`,
  title: [
    'Explain how databases index data, in simple terms',
    'TypeScript debounce function',
    'Five names for a weekend coding project',
    'A fluffy orange cat asleep on a sunny windowsill',
    'Debug my Cloudflare Worker deploy',
    'Summarise this PDF into five bullets',
    'SQL window functions cheat sheet',
    'Convert this SVG into a clean diagram',
    'Untitled conversation',
  ][i],
  titleSource: 'first-message' as const,
  model: 'gpt-5.2',
  messageCount: 18 - i,
  createdAt: now - (i + 1) * DAY,
  updatedAt: now - i * 2_600_000,
  deletedAt: i === 8 ? now - DAY : null,
  user: {
    id: users[i % users.length].id,
    email: users[i % users.length].email || `guest-${i}@guest.invalid`,
    name: users[i % users.length].name,
    isGuest: users[i % users.length].isGuest,
  },
}))

const ACTIONS = [
  'login', 'chat_message', 'guest_created', 'identity_reconciled', 'admin_user_patch',
  'file_upload', 'suspicious_activity', 'transcript_read', 'image_generated',
]

const activity = Array.from({ length: 14 }, (_, i) => ({
  id: `a-${i}`,
  action: ACTIONS[i % ACTIONS.length],
  severity: (['info', 'info', 'warn', 'alert'] as const)[i % 4],
  timestamp: now - i * 1_800_000,
  metadata: { note: 'sample payload', count: i },
  ipHash: `9c4a4b21${i}`,
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
  user: {
    id: users[i % users.length].id,
    email: users[i % users.length].email || `guest-${i}@guest.invalid`,
    name: users[i % users.length].name,
    isGuest: users[i % users.length].isGuest,
  },
}))

const files = Array.from({ length: 7 }, (_, i) => ({
  id: `f-${i}`,
  filename: i % 2 === 0 ? `report-${i}.pdf` : `diagram-${i}.png`,
  type: (i % 2 === 0 ? 'pdf' : 'image') as 'pdf' | 'image',
  mimeType: i % 2 === 0 ? 'application/pdf' : 'image/png',
  size: 120_000 + i * 44_000,
  uploadStatus: 'stored' as const,
  processingStatus: (i === 5 ? 'failed' : 'done') as 'failed' | 'done',
  extractedChars: 12_000,
  extractedPages: 8,
  extractionSource: 'client' as const,
  createdAt: now - i * DAY,
  sessionId: sessions[i % sessions.length].id,
  messageId: `m-${i}`,
  sha256: 'e3b0c44298fc1c149afbf4c8996fb924',
  user: sessions[i % sessions.length].user,
}))

const transcript = {
  session: sessions[0],
  user: users[0],
  audited: true,
  messages: [
    {
      id: 'm-1', role: 'user' as const, createdAt: now - 3_600_000, attachmentCount: 0,
      content: 'Explain how databases index data, in simple terms.', attachments: [],
      tokens: { prompt: 18, completion: null, total: null, source: null },
    },
    {
      id: 'm-2', role: 'assistant' as const, createdAt: now - 3_500_000, model: 'gpt-5.2',
      content: 'Think of an index as the index at the back of a book: instead of reading every page, you jump straight to the right one. A B-tree keeps keys sorted, so a lookup walks a few levels instead of scanning every row.',
      attachmentCount: 0, attachments: [],
      tokens: { prompt: 412, completion: 208, total: 620, source: 'upstream' },
    },
  ],
}

const stats = {
  platform: {
    totalUsers: 57, guestUsers: 4, registeredUsers: 53, activeUsers: 55, suspendedUsers: 2,
    adminUsers: 1, newUsersToday: 3, totalSessions: 214, totalMessages: 3_840, messagesToday: 128,
    totalFiles: 46, storageBytes: 18_432_000,
    // Aligned to UTC midnight, the way the worker's `dau` query groups rows.
    dau: Array.from({ length: 14 }, (_, i) => ({
      day: Math.floor(now / DAY) * DAY - (13 - i) * DAY,
      users: 6 + ((i * 7) % 11),
    })),
  },
  storage: {
    totalFiles: 46, totalBytes: 18_432_000, images: 31, pdfs: 15, pendingProcessing: 2,
    failedProcessing: 1, orphans: 3,
    topUsers: users.slice(0, 4).map((u, i) => ({ userId: u.id, email: u.email || null, files: 9 - i, bytes: 5_000_000 - i * 900_000 })),
  },
  actions: ACTIONS.map((action, i) => ({ action, n: 40 - i * 3 })),
  generatedAt: now,
}

const providerHealth = {
  providers: {
    wireseal: {
      label: 'Wireseal', baseUrl: 'https://api.wireseal.dev/v1', protocol: 'openai',
      configured: true, keysCount: 1,
    },
  },
  circuits: {},
  models: [
    { publicKey: 'chatgpt', name: 'ChatGPT', description: 'Flagship general reasoning.', targets: [{ provider: 'wireseal', upstreamModel: 'gpt-5.2' }] },
    { publicKey: 'deepseek', name: 'DeepSeek', description: 'Strong at code and maths.', targets: [{ provider: 'wireseal', upstreamModel: 'deepseek-v4' }] },
    { publicKey: 'qwen', name: 'Qwen', description: 'Fast and cheap.', targets: [{ provider: 'wireseal', upstreamModel: 'qwen3-235b' }] },
  ],
}

function respond(path: string): unknown {
  if (path.startsWith('/api/admin/stats')) return stats
  if (path.startsWith('/api/admin/provider-health')) return providerHealth
  if (/^\/api\/admin\/users\/[^?]+/.test(path)) {
    const id = path.split('/')[4]?.split('?')[0]
    const user = users.find((u) => u.id === id) ?? users[0]
    return {
      user,
      usage: { sessions: user.counts.sessions, messages: user.counts.messages, messagesToday: 12, files: user.counts.files, storageBytes: 2_400_000 },
      activity: activity.slice(0, 6),
      sessions: sessions.slice(0, 5),
    }
  }
  if (path.startsWith('/api/admin/users')) return { users, total: 57, limit: 20, offset: 0 }
  if (path.startsWith('/api/admin/activity')) return { activity, total: 128, limit: 50, offset: 0, actions: ACTIONS }
  if (/^\/api\/admin\/sessions\/[^?]+/.test(path)) return transcript
  if (path.startsWith('/api/admin/sessions')) return { sessions, total: 214, limit: 50, offset: 0 }
  if (path.startsWith('/api/admin/files')) return { files, total: 46, limit: 50, offset: 0 }
  return {}
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  const path = url.replace(/^https?:\/\/[^/]+/, '')
  const patch = /^\/api\/admin\/users\/([^?]+)$/.exec(path)

  // PATCH is applied to the fixture so suspend/promote can be reviewed by hand.
  if (init?.method === 'PATCH' && patch) {
    const user = users.find((u) => u.id === patch[1])
    if (user) Object.assign(user, JSON.parse(String(init.body ?? '{}')))
    return new Response(JSON.stringify({ user }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }

  return new Response(JSON.stringify(respond(path)), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

configureApiClient({ getToken: async () => 'preview-token', onSessionLost: () => {} })

const authState = {
  initialising: false,
  busy: false,
  firebaseUser: null,
  profile: {
    id: users[0].id, email: users[0].email, name: users[0].name, picture: null,
    role: 'admin', status: 'active', isGuest: false, createdAt: now, lastLogin: now,
  },
  error: null,
} as unknown as AuthState

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthContext.Provider value={authState}>
      <AdminPanel onExit={() => {}} />
    </AuthContext.Provider>
  </StrictMode>,
)
