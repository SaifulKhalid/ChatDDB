-- Name every chat that is still sitting in the sidebar as "New chat".
--
-- Titles used to be derived from the reply, and the reply path bailed out on an
-- error, so a first turn that failed left the chat untitled for good: 69 of the
-- 132 untitled sessions in production were that, and the sidebar of a phone is
-- the whole app. New rows are named from the question in the same batch as the
-- insert (see `claimTitleStmt`); this repairs the ones already stored.
--
-- SQLite has no regex, so the leading markdown/numbering that the worker strips
-- is left in place here — a backfilled "## Question 3" is still a better label
-- than "New chat", and the next rename in the app will not fight it.

UPDATE chat_sessions
SET title = (
      SELECT substr(trim(replace(m.message_content, char(10), ' ')), 1, 56)
        FROM chat_messages m
       WHERE m.session_id = chat_sessions.id
         AND m.role = 'user'
         AND length(trim(m.message_content)) > 0
       ORDER BY m.created_at
       LIMIT 1
    ),
    title_source = 'auto'
WHERE title_source = 'placeholder'
  AND EXISTS (
      SELECT 1
        FROM chat_messages m
       WHERE m.session_id = chat_sessions.id
         AND m.role = 'user'
         AND length(trim(m.message_content)) > 0
  );
