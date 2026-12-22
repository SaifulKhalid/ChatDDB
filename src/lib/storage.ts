import type { Conversation } from '../types'

const CONVERSATIONS_KEY = 'chatddb.conversations'
export const THEME_KEY = 'chatddb.theme'

export function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(CONVERSATIONS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed as Conversation[]
  } catch {
    return []
  }
}

/**
 * Marks the pre-Phase-2 local history as imported.
 *
 * A flag rather than deleting the blob: the import inserts in chunks, so a
 * failure part-way leaves some conversations on the server and some not. Keeping
 * the original means that is recoverable by hand instead of being data loss.
 */
const IMPORTED_KEY = 'chatddb.importedAt'

export function localHistoryImported(): boolean {
  try {
    return localStorage.getItem(IMPORTED_KEY) !== null
  } catch {
    return true
  }
}

export function markLocalHistoryImported(): void {
  try {
    localStorage.setItem(IMPORTED_KEY, String(Date.now()))
  } catch {
    /* ignore */
  }
}

export type Theme = 'light' | 'dark'

export function loadTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_KEY)
    if (t === 'light' || t === 'dark') return t
  } catch {
    /* ignore */
  }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme)
  } catch {
    /* ignore */
  }
}

/**
 * The composer's service choice. A missing preference uses the catalogue default.
 * The value `auto` lets the server choose a service per message.
 *
 * Stored as a service key rather than an index so that reordering the catalogue
 * cannot silently switch someone's choice, and read back through the live
 * `services` list: a key that has since left the catalogue falls back to the default
 * instead of sending something the backend would answer with a 400.
 *
 * The storage key keeps its `chatddb.model` name: it is already in browsers, and
 * renaming it would silently reset every existing user's pick.
 */
const MODEL_KEY = 'chatddb.model'

export function loadModelChoice(): string | null {
  try {
    return localStorage.getItem(MODEL_KEY)
  } catch {
    return null
  }
}

export function saveModelChoice(modelId: string | null): void {
  try {
    if (modelId === null) localStorage.removeItem(MODEL_KEY)
    else localStorage.setItem(MODEL_KEY, modelId)
  } catch {
    /* ignore */
  }
}
