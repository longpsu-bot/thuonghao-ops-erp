const data = q_school_defaults_load.data;
const rows = Array.isArray(data) ? data : formatDataAsArray(data || {});
const day = Number(selDefaultDay.value);

if (!Number.isInteger(day) || day < 1 || day > 5) return rows;

return rows.map((school) => ({
  ...school,
  default_students_num: school.default_students_weekday?.[day - 1] ?? null,
  default_teacher_num: school.default_teachers_weekday?.[day - 1] ?? null,
}));
