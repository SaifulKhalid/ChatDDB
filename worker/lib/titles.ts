/**
 * Sidebar names derived from what someone typed.
 *
 * A chat used to be named from the *reply*, which meant a first turn that failed
 * left the session as "New chat" permanently: `autoTitle` bailed on
 * `result.error`, and the `message_count > 0` guard then blocked every later
 * attempt. Production had 132 of 330 sessions untitled and 69 of those were
 * exactly this. The question is always available, always the reader's own
 * words, and a better index than a paraphrase of the answer.
 *
 * Pure functions with no bindings, so `scripts/smoke-titles.mjs` can pin the
 * cases without a Worker or a database.
 */

/** Long enough to identify a chat on a phone sidebar, short enough not to clip. */
export const TITLE_MAX = 56

const GENERIC_FILENAME = /^(image|img|photo|screenshot|untitled|download|file)[\w .-]*$/i

/**
 * A name from the first non-empty line, or null when there is nothing to say.
 *
 * Markdown furniture and list numbering are stripped so "## Question 3" reads as
 * "Question 3". A 56-character cut lands on a word boundary with an ellipsis, so
 * a long prompt does not end mid-word. Null is meaningful: it leaves the reply
 * to name the chat, which is the behaviour for an attachment-only first message.
 */
export function sidebarTitle(text: string): string | null {
  const line =
    text
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean) ?? ''
  // Only structural markers, never bare digits: "312 Lab Manual" is a course
  // code, and a character class that ate leading numbers renamed it "Lab Manual".
  const cleaned = line
    .replace(/^#{1,6}\s*/, '')
    .replace(/^>\s*/, '')
    .replace(/^[-*•]\s+/, '')
    .replace(/^\d{1,2}[.)]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return null
  // "image.png" is a paste, not a subject.
  if (GENERIC_FILENAME.test(cleaned)) return null
  if (cleaned.length <= TITLE_MAX) return cleaned
  const cut = cleaned.slice(0, TITLE_MAX)
  const space = cut.lastIndexOf(' ')
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).replace(/[,.;:]+$/, '')}…`
}

/** A filename makes a reasonable name for a chat that opened with an attachment. */
export function fileTitle(name: string | undefined): string | null {
  if (!name) return null
  return sidebarTitle(name.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_-]+/g, ' '))
}
