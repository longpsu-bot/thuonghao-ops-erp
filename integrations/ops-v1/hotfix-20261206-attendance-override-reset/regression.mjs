import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { setTimeout } from "node:timers/promises";

const container =
  process.env.OPS_V1_TEST_CONTAINER ?? "supabase_db_thuonghao-ops-erp";
const database = `ops_v1_attendance_${randomBytes(8).toString("hex")}`;
const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");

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

function psql(target, input) {
  const result = spawnSync("docker", psqlArgs(target), {
    input,
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.ifError(result.error);
  return result;
}

function run(target, input) {
  const result = psql(target, input);
  assert.equal(result.status, 0, result.stderr.trim());
  return result.stdout.trim();
}

function assertSourceRejected(filename) {
  const result = psql(database, read(filename));
  assert.equal(result.status, 3, result.stderr.trim());
  assert.match(result.stderr, /OPS_V1_ATTENDANCE_HOTFIX_SOURCE_MISMATCH/);
}

const checkRetainedBehavior = () => {
  const result = psql(database, read("regression.sql"));
  assert.equal(result.status, 3, result.stderr.trim());
  assert.match(
    result.stderr,
    /attendance regression: the saved 19 kg still masks the new 15 kg/,
  );
};

const triggerFunctionAttributes = `
select jsonb_build_array(oid, proowner, proacl, prosecdef, proconfig, provolatile)
from pg_catalog.pg_proc
where oid in ('public.tg_rebalance_pa_on_daily_orders_upd_stmt()'::regprocedure,
              'public.app_upsert_actual_need_overrides_bulk(jsonb,uuid)'::regprocedure)
order by oid;
`;

const attendanceQuery =
  "update public.daily_orders set student_portions = 300 where school_id = 1;";
const quantityQuery = `
  do $quantity$
  begin
    perform public.app_upsert_actual_need_overrides_bulk(
      '[{"service_date":"2030-01-07","school_id":1,"ingredient_id":100,"qty_actual":19}]'::jsonb,
      auth.uid());
  end;
  $quantity$;
`;

async function checkConcurrentSaves(
  expected,
  expectedLock,
  attendanceFirst = false,
) {
  run(
    database,
    `
    insert into public.daily_orders (school_id, service_date, student_portions, teacher_portions)
    values (1, '2030-01-07', 400, 0);
    insert into public.dishes values (10, 5);
    insert into public.daily_order_dishes select id, 10 from public.daily_orders;
    insert into public.fixture_bom values (1, 10, 100, 0.05);
    insert into public.purchase_assignments values ('2030-01-07', 1, 100, 'pho', 1, 20);
  `,
  );

  const first = spawn("docker", psqlArgs(database));
  const firstClosed = once(first, "close");
  const firstOutput = createInterface({ input: first.stdout });
  first.stderr.pipe(process.stderr, { end: false });
  let secondClosed;

  try {
    first.stdin.write(`
      begin;
      set local idle_in_transaction_session_timeout = '10s';
      ${attendanceFirst ? attendanceQuery : quantityQuery}
      select 'ready';
    `);
    const [ready] = await Promise.race([
      once(firstOutput, "line"),
      firstClosed,
    ]);
    assert.equal(
      ready,
      "ready",
      "the first save did not reach its commit barrier",
    );

    const second = spawn("docker", psqlArgs(database));
    secondClosed = once(second, "close");
    second.stdout.resume();
    let secondErrors = "";
    second.stderr.setEncoding("utf8").on("data", (chunk) => {
      secondErrors += chunk;
    });
    second.stdin.end(`
      set application_name = 'attendance-concurrency-fixture';
      set statement_timeout = '10s';
      ${attendanceFirst ? quantityQuery : attendanceQuery}
    `);

    if (attendanceFirst) {
      assert.equal((await secondClosed)[0], 3, secondErrors);
      assert.match(secondErrors, /Tải lại trước khi lưu số lượng/);
    } else {
      const deadline = Date.now() + 6000;
      let waitEvent;
      do {
        waitEvent = run(
          database,
          `
        select wait_event from pg_stat_activity
        where datname = current_database() and application_name = 'attendance-concurrency-fixture'
          and wait_event_type = 'Lock';
      `,
        );
        if (waitEvent) break;
        await setTimeout(100);
      } while (Date.now() < deadline);
      assert.equal(
        waitEvent,
        expectedLock,
        secondErrors || "attendance did not wait for the quantity writer",
      );
    }

    first.stdin.end("commit;\n");
    assert.equal((await firstClosed)[0], 0);
    if (!attendanceFirst)
      assert.equal((await secondClosed)[0], 0, secondErrors);
    assert.equal(
      run(
        database,
        `
      select f.qty_final::numeric(12,2), p.split_qty::numeric(12,2)
      from public.v_purchase_assignments_feed f join public.purchase_assignments p
      using (service_date, school_id, ingredient_id);
    `,
      ),
      expected,
      "effective need and supplier allocation after overlapping saves",
    );
    if (attendanceFirst) {
      run(database, quantityQuery);
      assert.equal(
        run(database, "select split_qty from public.purchase_assignments;"),
        "19",
      );
    }
  } finally {
    first.stdin.end();
    await firstClosed;
    await secondClosed;
    run(
      database,
      `
      truncate public.daily_orders restart identity;
      truncate public.dishes, public.daily_order_dishes, public.fixture_bom,
        public.actual_need_overrides, public.actual_need_overrides_log, public.purchase_assignments;
    `,
    );
  }
}

run("postgres", `create database ${database} template template0;`);
try {
  run(database, read("fixture.sql"));
  checkRetainedBehavior();
  console.log(
    "Reproduced on retained source: 19 kg masks the recalculated 15 kg.",
  );
  await checkConcurrentSaves("19.00|15.00", "transactionid");
  console.log(
    "Reproduced the overlapping save: effective need 19 kg, supplier allocation 15 kg.",
  );

  if (!process.argv.includes("--baseline")) {
    const retainedAttributes = run(database, triggerFunctionAttributes);
    assert.ok(retainedAttributes, "expected attendance trigger attributes");
    assertSourceRejected("rollback.sql");
    run(database, read("apply.sql"));
    assert.equal(run(database, triggerFunctionAttributes), retainedAttributes);
    assertSourceRejected("apply.sql");
    run(database, read("regression.sql"));
    await checkConcurrentSaves("15.00|15.00", "transactionid");
    await checkConcurrentSaves("15.00|15.00", null, true);
    console.log(
      "Pass: overlapping saves serialize or give a reload-and-retry message.",
    );
    console.log(
      "Pass: attendance, allocation, audit, Pantry and issued documents.",
    );

    run(database, read("rollback.sql"));
    assert.equal(run(database, triggerFunctionAttributes), retainedAttributes);
    checkRetainedBehavior();
    console.log(
      "Pass: apply and rollback preserve both function identities and privileges.",
    );

    run(
      database,
      "alter table public.daily_orders disable trigger trg_rebalance_pa_on_daily_orders_upd_stmt;",
    );
    assertSourceRejected("apply.sql");
    run(
      database,
      `
      alter table public.daily_orders enable trigger trg_rebalance_pa_on_daily_orders_upd_stmt;
      alter table public.actual_need_overrides disable trigger trg_an_override_log;
    `,
    );
    assertSourceRejected("apply.sql");
    console.log(
      "Pass: source guards reject an unexpected body or trigger binding.",
    );
  }
} finally {
  run("postgres", `drop database ${database};`);
}
