import {
  viDate,
  type AttendanceLine,
  type PlanningInputsWorkbenchData,
} from "../bridges/planning";

export const countFields = ["student_portions", "teacher_portions"] as const;
export type CountField = (typeof countFields)[number];
export const countLabels = {
  student_portions: "Học sinh",
  teacher_portions: "Giáo viên",
};
export type AttendanceDraft = Omit<AttendanceLine, CountField> &
  Record<CountField, string>;
export const validCount = (s: string) =>
  /^\d+$/.test(s) && Number.isSafeInteger(Number(s));

export function attendanceDraft(rows: AttendanceLine[]): AttendanceDraft[] {
  return rows.map((r) => ({
    ...r,
    student_portions: Number.isFinite(r.student_portions)
      ? String(r.student_portions)
      : "",
    teacher_portions: Number.isFinite(r.teacher_portions)
      ? String(r.teacher_portions)
      : "",
  }));
}

type Issue = { index: number; field?: CountField; message: string };

// Validate local input only. The backend still owns Preview and Save.
export function attendanceIssues(
  rows: AttendanceDraft[],
  data: PlanningInputsWorkbenchData,
  week: string,
) {
  const schools = new Map(
    data.schools.map((s) => [s.school_id, s.school_name]),
  );
  const issues: Issue[] = [];
  const firstLines = new Map<string, number>();
  rows.forEach((row, index) => {
    const line = Number(
      row.source_row_reference?.match(/:row:(\d+)$/)?.[1] ?? index + 1,
    );
    const name = schools.get(row.school_id);
    if (!name)
      issues.push({
        index,
        message: `Dòng ${line}: chưa nhận diện được trường.`,
      });
    const date = row.service_date;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      date < week ||
      date > data.week_end
    ) {
      issues.push({
        index,
        message: `Dòng ${line}: ngày phục vụ phải thuộc tuần đang chọn.`,
      });
    } else if (name) {
      const key = `${row.school_id}:${date}`;
      const first = firstLines.get(key);
      if (first !== undefined)
        issues.push({
          index,
          message: `Dòng ${first} và ${line} trùng sĩ số của ${name} ngày ${viDate(date)}. Chỉ giữ một dòng.`,
        });
      else firstLines.set(key, line);
    }
    for (const field of countFields) {
      if (!validCount(row[field]))
        issues.push({
          index,
          field,
          message: `Dòng ${line} · ${name ?? "Trường chưa nhận diện"} · ${viDate(date)} · ${countLabels[field]}: nhập số nguyên không âm.`,
        });
    }
  });
  return issues;
}
