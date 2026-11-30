-- One-off (2026-11-30): remove every video from the shelves except the place value one(s).
-- Run the two parts separately in the SQL Editor.

-- PART 1: look first. Every video, and whether it stays.
select title, created_at, file, thumb, title ilike '%place value%' as stays from videos order by created_at;

-- PART 2: remove the rest. Their view counts go with them; requests they fulfilled stay marked "made".
-- delete from videos where title not ilike '%place value%' returning title, file, thumb;

-- PART 3 (dashboard): Supabase doesn't allow deleting files in SQL. Open Storage > shelf, and in the videos and thumbs
-- folders delete every file except the ones PART 1 listed for the place value video (its file and its thumb).
