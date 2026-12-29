-- How long the document was, as well as how much of it was read.
--
-- Extraction stops at `PDF_MAX_PAGES` (50 by default) and the row only recorded
-- the pages it read, so a 120-page textbook and a 50-page one looked identical
-- and the attachment chip claimed "50 pages" for both. The model was told the
-- excerpt was the "complete extracted text", so it answered chapter-7 questions
-- from chapter 1 without a hint that anything was missing.
--
-- Nullable: rows written before this migration have no total, and so does any
-- file whose extraction is still pending.

ALTER TABLE files ADD COLUMN total_pages INTEGER;
