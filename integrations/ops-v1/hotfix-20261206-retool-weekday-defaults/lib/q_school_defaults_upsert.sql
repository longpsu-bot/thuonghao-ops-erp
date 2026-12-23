WITH request AS (
  SELECT {{ upsert_payload.value }}::jsonb AS payload
),
patches AS MATERIALIZED (
  SELECT
    (request.payload ->> 'weekday')::integer AS weekday,
    x.school_id,
    edits.patch ? 'default_students_num' AS edit_students,
    edits.patch ? 'default_teacher_num' AS edit_teachers,
    x.default_students_num,
    x.default_teacher_num
  FROM request
  CROSS JOIN LATERAL jsonb_array_elements(request.payload -> 'changes') AS edits(patch)
  CROSS JOIN LATERAL jsonb_to_record(edits.patch) AS x(
    school_id bigint,
    default_students_num smallint,
    default_teacher_num smallint
  )
),
locked_schools AS MATERIALIZED (
  -- Derive patches from the current locked row so edits to other days survive.
  SELECT
    p.*,
    s.default_students_num AS current_students,
    s.default_teacher_num AS current_teachers,
    s.default_students_weekday AS current_students_weekday,
    s.default_teachers_weekday AS current_teachers_weekday
  FROM patches p
  JOIN public.schools s ON s.id = p.school_id
  WHERE p.weekday BETWEEN 0 AND 5
    AND p.school_id > 0
    AND (p.edit_students OR p.edit_teachers)
    AND (NOT p.edit_students OR p.default_students_num >= 0
         OR (p.weekday > 0 AND p.default_students_num IS NULL))
    AND (NOT p.edit_teachers OR p.default_teacher_num >= 0
         OR (p.weekday > 0 AND p.default_teacher_num IS NULL))
  ORDER BY s.id
  FOR NO KEY UPDATE OF s
),
batch AS (
  -- Missing, duplicate, or invalid rows reject the entire batch.
  SELECT count(*) = (SELECT count(*) FROM patches)
     AND count(*) = count(DISTINCT school_id) AS valid
  FROM locked_schools
),
general_updates AS (
  UPDATE public.schools s
  SET
    default_students_num = CASE WHEN p.edit_students
      THEN p.default_students_num ELSE p.current_students END,
    default_teacher_num = CASE WHEN p.edit_teachers
      THEN p.default_teacher_num ELSE p.current_teachers END
  FROM locked_schools p, batch
  WHERE batch.valid AND p.weekday = 0 AND s.id = p.school_id
  RETURNING s.id AS school_id
),
weekday_updates AS (
  -- Keep weekday edits out of the existing general-default attendance trigger.
  UPDATE public.schools s
  SET
    default_students_weekday = CASE WHEN p.edit_students THEN NULLIF(
      ARRAY(
        SELECT CASE WHEN d.day = p.weekday THEN p.default_students_num
          ELSE p.current_students_weekday[d.day] END
        FROM generate_series(1, 5) AS d(day)
        ORDER BY d.day
      ),
      ARRAY[NULL, NULL, NULL, NULL, NULL]::smallint[]
    ) ELSE p.current_students_weekday END,
    default_teachers_weekday = CASE WHEN p.edit_teachers THEN NULLIF(
      ARRAY(
        SELECT CASE WHEN d.day = p.weekday THEN p.default_teacher_num
          ELSE p.current_teachers_weekday[d.day] END
        FROM generate_series(1, 5) AS d(day)
        ORDER BY d.day
      ),
      ARRAY[NULL, NULL, NULL, NULL, NULL]::smallint[]
    ) ELSE p.current_teachers_weekday END
  FROM locked_schools p, batch
  WHERE batch.valid AND p.weekday > 0 AND s.id = p.school_id
  RETURNING s.id AS school_id
)
SELECT school_id FROM general_updates
UNION ALL
SELECT school_id FROM weekday_updates
ORDER BY school_id;
