import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(
  new URL("./lib/js_save_school_defaults.js", import.meta.url),
  "utf8",
);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function save({
  day = "2",
  changeset = { 101: { default_students_num: 0 } },
  upsert = { school_id: ["101"] },
  reload = { school_id: ["101"] },
} = {}) {
  const events = [];
  const scope = {
    selDefaultDay: { value: day },
    tbl_school_defaults: {
      changesetObject: changeset,
      data: [
        { school_id: "101", default_students_num: 8, default_teacher_num: 2 },
      ],
      refresh: () => events.push("table-refresh"),
      clearChangeset: () => events.push("clear"),
    },
    upsert_payload: {
      async setValue(value) {
        await Promise.resolve();
        events.push(JSON.parse(value));
      },
    },
    q_school_defaults_upsert: {
      async trigger() {
        events.push("write");
        if (upsert instanceof Error) throw upsert;
        return upsert;
      },
    },
    q_school_defaults_load: {
      async trigger() {
        events.push("load");
        if (reload instanceof Error) throw reload;
        return reload;
      },
    },
    utils: {
      showNotification({ body, notificationType }) {
        assert.ok(body);
        events.push(notificationType);
      },
    },
  };

  await new AsyncFunction(...Object.keys(scope), source)(
    ...Object.values(scope),
  );
  return events;
}

test("sends an explicit weekday zero without sending the untouched teacher count", async () => {
  const [payload, ...actions] = await save();
  assert.deepEqual(payload, {
    weekday: 2,
    changes: [{ school_id: "101", default_students_num: 0 }],
  });
  assert.deepEqual(actions, ["write", "load", "clear", "success"]);
});

test("sends a blank weekday cell as an explicit null", async () => {
  const [payload] = await save({
    day: 5,
    changeset: { 101: { default_teacher_num: "" } },
  });
  assert.deepEqual(payload, {
    weekday: 5,
    changes: [{ school_id: "101", default_teacher_num: null }],
  });
});

test("preserves general scope and normalizes a valid integer from the editor", async () => {
  const [payload] = await save({
    day: 0,
    changeset: { 101: { default_students_num: "32767" } },
    upsert: [{ school_id: 101 }],
  });
  assert.deepEqual(payload, {
    weekday: 0,
    changes: [{ school_id: "101", default_students_num: 32767 }],
  });
});

test("keeps all edits when any count or the selected weekday is invalid", async () => {
  for (const value of [-1, 1.5, 32768, "abc", true]) {
    assert.deepEqual(
      await save({ changeset: { 101: { default_students_num: value } } }),
      ["error"],
    );
  }
  assert.deepEqual(
    await save({
      day: "0",
      changeset: { 101: { default_students_num: null } },
    }),
    ["error"],
  );
  assert.deepEqual(await save({ day: "6" }), ["error"]);
});

test("keeps edits after a failed write or a response missing the edited school", async () => {
  assert.deepEqual((await save({ upsert: Error("test failure") })).slice(1), [
    "write",
    "error",
  ]);
  assert.deepEqual((await save({ upsert: { school_id: ["102"] } })).slice(1), [
    "write",
    "error",
  ]);
});

test("clears a committed patch and reports a separate reload failure", async () => {
  assert.deepEqual((await save({ reload: Error("test failure") })).slice(1), [
    "write",
    "load",
    "clear",
    "warning",
  ]);
});
