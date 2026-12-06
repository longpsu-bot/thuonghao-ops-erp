import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { after, before, beforeEach, test } from "node:test";
import { setTimeout } from "node:timers/promises";

const container =
  process.env.OPS_V1_TEST_CONTAINER ?? "supabase_db_thuonghao-ops-erp";
const database = `ops_v1_school_defaults_${randomBytes(6).toString("hex")}`;
const read = (name) =>
  readFileSync(new URL(`./lib/${name}`, import.meta.url), "utf8");
const upsert = read("q_school_defaults_upsert.sql").replace(
  "{{ upsert_payload.value }}",
  "$1",
);
const load = read("q_school_defaults_load.sql").trim().replace(/;$/, "");

function psqlArgs(target) {
  return [
    "exec",
    "-i",
    container,
    "psql",
    "-X",
    "-qAt",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    "postgres",
    "-d",
    target,
  ];
}

function run(input, target = database) {
  const result = spawnSync("docker", psqlArgs(target), {
    input,
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function saveSql(weekday, changes) {
  const payload = JSON.stringify({ weekday, changes }).replaceAll("'", "''");
  return `PREPARE save(jsonb) AS ${upsert}
    EXECUTE save('${payload}');`;
}

function readSchools() {
  return JSON.parse(
    run(`SELECT jsonb_agg(to_jsonb(row)) FROM (${load}) AS row;`),
  );
}

function observeSqlSession() {
  const child = spawn("docker", psqlArgs(database), {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", (value) => (errors += value));
  return {
    input: child.stdin,
    lines: createInterface({ input: child.stdout })[Symbol.asyncIterator](),
    done: once(child, "close").then(([status]) => ({ status, errors })),
  };
}

before(() => {
  run(`CREATE DATABASE ${database};`, "postgres");
  run(`
    CREATE TABLE public.schools (
      id bigint PRIMARY KEY, name text, display_order integer,
      default_students_num smallint, default_teacher_num smallint,
      default_students_weekday smallint[], default_teachers_weekday smallint[]
    );
    CREATE TABLE general_updates (school_id bigint);
    CREATE FUNCTION record_general_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN INSERT INTO general_updates VALUES (NEW.id); RETURN NEW; END
    $$;
    CREATE TRIGGER general_defaults AFTER UPDATE OF default_students_num, default_teacher_num
      ON public.schools FOR EACH ROW EXECUTE FUNCTION record_general_update();
  `);
});

after(() =>
  run(`DROP DATABASE IF EXISTS ${database} WITH (FORCE);`, "postgres"),
);

beforeEach(() => {
  run(`
    TRUNCATE public.schools, general_updates;
    INSERT INTO public.schools VALUES
      (101, 'Second', 2, 50, 7, ARRAY[0, NULL, 20, NULL, 30], ARRAY[NULL, 3, NULL, 5, NULL]),
      (102, 'First', 1, 40, 6, NULL, NULL),
      (103, 'Last', NULL, 30, 4, ARRAY[NULL, 10, NULL, NULL, NULL], NULL);
  `);
});

test("reload returns exact Monday–Friday JSON arrays and the existing order", () => {
  assert.deepEqual(readSchools(), [
    {
      school_id: 102,
      school_name: "First",
      display_order: 1,
      default_students_num: 40,
      default_teacher_num: 6,
      default_students_weekday: null,
      default_teachers_weekday: null,
    },
    {
      school_id: 101,
      school_name: "Second",
      display_order: 2,
      default_students_num: 50,
      default_teacher_num: 7,
      default_students_weekday: [0, null, 20, null, 30],
      default_teachers_weekday: [null, 3, null, 5, null],
    },
    {
      school_id: 103,
      school_name: "Last",
      display_order: null,
      default_students_num: 30,
      default_teacher_num: 4,
      default_students_weekday: [null, 10, null, null, null],
      default_teachers_weekday: null,
    },
  ]);
});

test("weekday patches affect only the selected day and population", () => {
  const updated = run(
    saveSql(2, [{ school_id: 101, default_students_num: 0 }]),
  );
  assert.equal(updated, "101");
  const school = readSchools()[1];
  assert.deepEqual(school.default_students_weekday, [0, 0, 20, null, 30]);
  assert.deepEqual(school.default_teachers_weekday, [null, 3, null, 5, null]);
  assert.equal(school.default_students_num, 50);
  assert.equal(school.default_teacher_num, 7);
  assert.equal(run("SELECT count(*) FROM general_updates;"), "0");
});

test("clearing the last override restores a null array while zero creates an override", () => {
  run(
    saveSql(2, [
      { school_id: 103, default_students_num: null },
      { school_id: 102, default_teacher_num: 0 },
    ]),
  );
  const [first, , last] = readSchools();
  assert.equal(last.default_students_weekday, null);
  assert.deepEqual(first.default_teachers_weekday, [null, 0, null, null, null]);
});

test("general patches preserve weekday arrays and use the existing general-update path", () => {
  run(saveSql(0, [{ school_id: 101, default_students_num: 45 }]));
  const school = readSchools()[1];
  assert.equal(school.default_students_num, 45);
  assert.equal(school.default_teacher_num, 7);
  assert.deepEqual(school.default_students_weekday, [0, null, 20, null, 30]);
  assert.deepEqual(school.default_teachers_weekday, [null, 3, null, 5, null]);
  assert.equal(run("SELECT school_id FROM general_updates;"), "101");
});

test("a stale school, duplicate row, or negative count blocks the entire batch", () => {
  const before = run("SELECT to_jsonb(s) FROM public.schools s ORDER BY id;");
  for (const invalid of [
    { school_id: 999, default_students_num: 5 },
    { school_id: 101, default_students_num: 5 },
    { school_id: 102, default_students_num: -1 },
  ]) {
    assert.equal(
      run(saveSql(2, [{ school_id: 101, default_students_num: 2 }, invalid])),
      "",
    );
    assert.equal(
      run("SELECT to_jsonb(s) FROM public.schools s ORDER BY id;"),
      before,
    );
  }
});

test("concurrent edits to different weekdays on the same school both persist", async () => {
  const first = observeSqlSession();
  const second = observeSqlSession();
  try {
    first.input.write(`BEGIN;
      ${saveSql(1, [{ school_id: 101, default_students_num: 11 }])}
      SELECT 'locked';\n`);
    let locked = false;
    for await (const line of first.lines) {
      locked = line === "locked";
      if (locked) break;
    }
    assert.equal(locked, true);

    second.input.end(`SET application_name = 'ops_v1_second_editor';
      ${saveSql(2, [{ school_id: 101, default_students_num: 22 }])}\n`);
    let waiting = false;
    for (let attempt = 0; attempt < 25 && !waiting; attempt += 1) {
      waiting =
        run(`SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND application_name = 'ops_v1_second_editor'
          AND wait_event_type = 'Lock'
      );`) === "t";
      if (!waiting) await setTimeout(40);
    }
    assert.equal(
      waiting,
      true,
      "second editor must contend for the locked school row",
    );
  } finally {
    first.input.end("COMMIT;\n");
    second.input.end();
    for (const session of [first, second]) {
      const { status, errors } = await session.done;
      assert.equal(status, 0, errors);
    }
  }
  assert.deepEqual(readSchools()[1].default_students_weekday, [
    11,
    22,
    20,
    null,
    30,
  ]);
});
