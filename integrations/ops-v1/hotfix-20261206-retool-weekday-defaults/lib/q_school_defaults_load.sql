SELECT
  s.id   AS school_id,
  s.name AS school_name,
  s.display_order,
  s.default_students_num,
  s.default_teacher_num,
  array_to_json(s.default_students_weekday) AS default_students_weekday,
  array_to_json(s.default_teachers_weekday) AS default_teachers_weekday
FROM public.schools s
ORDER BY
  s.display_order NULLS LAST,
  s.name;
