import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(
  new URL("./lib/tr_school_defaults_for_day.js", import.meta.url),
  "utf8",
);
const project = new Function(
  "q_school_defaults_load",
  "selDefaultDay",
  "formatDataAsArray",
  source,
);
const school = {
  school_id: "42",
  school_name: "Fixture",
  default_students_num: 400,
  default_teacher_num: 20,
  default_students_weekday: [390, null, null, 0, 300],
  default_teachers_weekday: null,
};
function read(day, data = [school]) {
  return project({ data }, { value: day }, () => [school])[0];
}

test("projects the selected weekday without turning a blank into zero", () => {
  assert.equal(read("1").default_students_num, 390);
  assert.equal(read("2").default_students_num, null);
  assert.equal(read("1").default_teacher_num, null);
  assert.equal(read("4").default_students_num, 0);
  assert.equal(read("5").default_students_num, 300);
});

test("keeps general defaults and adapts Retool SQL column data", () => {
  assert.deepEqual(read("0"), school);
  assert.equal(read("5", { school_id: ["42"] }).default_students_num, 300);
  assert.equal(school.default_students_num, 400);
});
