import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useProcurementWorkbench,
  type ProcurementControllerProps,
} from "./useProcurementWorkbench";
import {
  createProcurementReviewFixture,
  reviewFailure,
  reviewFamily,
  reviewSuccess,
  reviewUnknown,
  reviewDate,
} from "./procurementReviewFixtures";
import type { AtlasRpcResult } from "../bridges/procurement";
afterEach(cleanup);
function deferred() {
  let resolve!: (value: AtlasRpcResult) => void;
  const promise = new Promise<AtlasRpcResult>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function setup(
  scenario: Parameters<typeof createProcurementReviewFixture>[0] = "normal",
  owner: Pick<
    ProcurementControllerProps,
    "ownerStage" | "onOpenOrders" | "initialRange" | "onCommitted"
  > = {},
) {
  const fixture = createProcurementReviewFixture(scenario);
  const read = vi.spyOn(fixture.purchaseReviewApi, "getConfirmedAllocations");
  const save = vi.spyOn(fixture.purchaseReviewApi, "saveConfirmedAllocation");
  const poRead = vi.spyOn(fixture.procurementApi, "getPurchaseOrders");
  const prepare = vi.spyOn(fixture.purchaseReviewApi, "preparePurchaseOrders");
  const hook = renderHook(() =>
    useProcurementWorkbench({
      authSubject: "operator",
      ...fixture,
      initialServiceDate: reviewDate,
      ...owner,
    }),
  );
  return { ...hook, fixture, read, save, poRead, prepare };
}
const ready = async (result: ReturnType<typeof setup>["result"]) =>
  waitFor(() => expect(result.current.current).toBe(true));
const splits = [
  { supplier_id: "supplier-a", allocated_quantity: "100.000000" },
];

describe("Procurement authoritative scope", () => {
  it("applies the continued School/date context and refreshes even when the date is retained", async () => {
    const h = setup();
    await ready(h.result);
    const before = h.read.mock.calls.length;
    act(() =>
      h.result.current.applyNeedScope({ start: reviewDate, end: reviewDate }, [
        "school-0",
      ]),
    );
    await waitFor(() =>
      expect(h.read.mock.calls.length).toBeGreaterThan(before),
    );
    expect(h.read.mock.lastCall![0].payload).toMatchObject({
      date_start: reviewDate,
      date_end: reviewDate,
      school_ids: ["school-0"],
    });
    await ready(h.result);
    const repeated = h.read.mock.calls.length;
    act(() =>
      h.result.current.applyNeedScope({ start: reviewDate, end: reviewDate }, [
        "school-0",
      ]),
    );
    await waitFor(() =>
      expect(h.read.mock.calls.length).toBeGreaterThan(repeated),
    );
  });
  it.each([
    ["2026-10-12", "2026-10-12"],
    ["2026-10-12", "2026-10-18"],
    ["2026-09-29", "2026-10-05"],
  ])("reads the exact Allocation range %s to %s", async (start, end) => {
    const h = setup("normal", {
      ownerStage: "allocation",
      initialRange: { start, end },
    });
    await ready(h.result);
    expect(h.read.mock.lastCall![0].payload).toMatchObject({
      date_start: start,
      date_end: end,
    });
  });
  it("retains last valid Allocation authority without reads or writes for eight days", async () => {
    const h = setup("ready");
    await ready(h.result);
    const loaded = h.result.current.allocation;
    act(() =>
      h.result.current.changeRange({ start: "2026-10-12", end: "2026-10-19" }),
    );
    await act(async () => {
      await h.result.current.reload();
      await h.result.current.prepare(false);
      await h.result.current.save(reviewFamily(), splits);
    });
    expect(h.result.current.rangeError).toBe("Chọn tối đa 7 ngày.");
    expect(h.result.current.allocation).toBe(loaded);
    expect(h.read).toHaveBeenCalledOnce();
    expect(h.save).not.toHaveBeenCalled();
    expect(h.prepare).not.toHaveBeenCalled();
  });
  it("saves only the selected daily family and never prepares a multi-day range", async () => {
    const h = setup("ready");
    await ready(h.result);
    const second = {
      ...reviewFamily(),
      service_date: "2026-09-12",
      family: { ...reviewFamily().family, source_fingerprint: "second-date" },
    };
    h.read.mockResolvedValue(
      reviewSuccess({
        ...h.fixture.allocation,
        preparation: null,
        rows: [reviewFamily(), second],
      }),
    );
    act(() =>
      h.result.current.changeRange({ start: reviewDate, end: "2026-09-16" }),
    );
    await ready(h.result);
    expect(h.read.mock.lastCall![0].payload).toMatchObject({
      date_start: reviewDate,
      date_end: "2026-09-16",
    });
    expect(h.result.current.allocation?.rows).toHaveLength(2);
    await act(async () => h.result.current.save(second, splits));
    expect(h.save).toHaveBeenCalledOnce();
    expect(h.save.mock.lastCall![0].payload).toMatchObject({
      family: {
        service_date: "2026-09-12",
        expected_source_fingerprint: "second-date",
      },
    });
    await act(async () => h.result.current.prepare(false));
    expect(h.prepare).not.toHaveBeenCalled();
  });
  it("rejects an older range response when the next range finishes first", async () => {
    const h = setup();
    await ready(h.result);
    const old = deferred();
    const latest = deferred();
    h.read.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
    act(() =>
      h.result.current.changeRange({ start: "2026-10-12", end: "2026-10-18" }),
    );
    act(() =>
      h.result.current.changeRange({ start: "2026-10-19", end: "2026-10-25" }),
    );
    await act(async () =>
      latest.resolve(reviewSuccess({ ...h.fixture.allocation, rows: [] })),
    );
    await ready(h.result);
    await act(async () => old.resolve(reviewSuccess(h.fixture.allocation)));
    expect(h.result.current.range).toEqual({
      start: "2026-10-19",
      end: "2026-10-25",
    });
    expect(h.result.current.allocation?.rows).toEqual([]);
  });
  it.each([
    ["po_draft", "releasePurchaseOrder"],
    ["po_stale", "createPurchaseOrderDrafts"],
    ["replacement_required", "createPurchaseOrderReplacement"],
  ] as const)(
    "keeps %s actions on the selected order inside a multi-day read",
    async (scenario, method) => {
      const h = setup(scenario, { ownerStage: "orders" });
      await ready(h.result);
      const selected = {
        ...h.fixture.orders.purchase_orders[0]!,
        service_date: "2026-09-12",
        purchase_order_id: "selected-order",
      };
      h.poRead.mockResolvedValue(
        reviewSuccess({
          ...h.fixture.orders,
          date_start: "2026-09-08",
          date_end: "2026-09-14",
          purchase_orders: [h.fixture.orders.purchase_orders[0]!, selected],
        }),
      );
      act(() =>
        h.result.current.changeRange({
          start: "2026-09-08",
          end: "2026-09-14",
        }),
      );
      await ready(h.result);
      const command = vi
        .spyOn(h.fixture.procurementApi, method)
        .mockResolvedValue(reviewSuccess({}));
      await act(async () => h.result.current.orderAction(selected));
      expect(command).toHaveBeenCalledTimes(1);
      expect(command.mock.lastCall![0].payload).toEqual(
        scenario === "po_stale"
          ? { date_start: "2026-09-12", date_end: "2026-09-12" }
          : scenario === "po_draft"
            ? {
                purchase_order_id: "selected-order",
                expected_purchase_order_revision_id:
                  selected.current_revision.purchase_order_revision_id,
              }
            : {
                replaced_purchase_order_id: "selected-order",
                expected_purchase_order_revision_id:
                  selected.current_revision.purchase_order_revision_id,
              },
      );
      expect(h.poRead.mock.lastCall![0].payload).toMatchObject({
        date_start: "2026-09-08",
        date_end: "2026-09-14",
      });
    },
  );
  it.each([
    ["2026-10-10", "2026-10-10"],
    ["2026-10-10", "2026-10-11"],
    ["2026-10-10", "2026-10-16"],
    ["2026-09-29", "2026-10-05"],
  ])("reads exact PO range %s to %s", async (start, end) => {
    const h = setup("normal", { ownerStage: "orders" });
    await ready(h.result);
    act(() => h.result.current.changeRange({ start, end }));
    await ready(h.result);
    expect(h.poRead.mock.lastCall![0].payload).toMatchObject({
      date_start: start,
      date_end: end,
    });
  });
  it.each([
    ["2026-10-10", "2026-10-17"],
    ["2026-10-10", "2026-10-09"],
  ])(
    "preserves loaded PO authority and blocks invalid range %s to %s before reads",
    async (start, end) => {
      const h = setup("normal", { ownerStage: "orders" });
      await ready(h.result);
      const loaded = h.result.current.orders;
      act(() => h.result.current.changeRange({ start, end }));
      await act(async () => h.result.current.reload());
      expect(h.poRead).toHaveBeenCalledTimes(1);
      expect(h.result.current.orders).toBe(loaded);
      expect(h.result.current.current).toBe(true);
      expect(h.result.current.rangeError).toBeTruthy();
    },
  );
  it("loads the confirmed single-date path with an all-school scope", async () => {
    const { result, read } = setup();
    await ready(result);
    expect(read.mock.calls[0]![0]).toMatchObject({
      contract_version: "CONFIRMED-SUPPLIER-ALLOCATION.v1",
      requested_by_auth_subject: "operator",
      payload: {
        date_start: reviewDate,
        date_end: reviewDate,
        school_ids: [],
        states: [],
        search: null,
      },
    });
  });
  it("invalidates a date synchronously and rejects an older scoped response", async () => {
    const { result, read, fixture } = setup();
    await ready(result);
    const old = deferred();
    const latest = deferred();
    read.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
    act(() => result.current.changeDate("2026-09-11"));
    expect(result.current.current).toBe(false);
    expect(result.current.allocation).toBeNull();
    act(() => result.current.changeDate("2026-09-12"));
    await act(async () =>
      latest.resolve(
        reviewSuccess({
          ...fixture.allocation,
          rows: [{ ...reviewFamily(), ingredient_name: "Mới nhất" }],
        }),
      ),
    );
    await ready(result);
    await act(async () => old.resolve(reviewSuccess(fixture.allocation)));
    expect(result.current.allocation?.rows[0]?.ingredient_name).toBe(
      "Mới nhất",
    );
  });
  it("commits exact School scope and leaves failed reads unactionable", async () => {
    const { result, read } = setup();
    await ready(result);
    read.mockResolvedValueOnce(reviewFailure("ACCESS_DENIED"));
    await act(async () =>
      result.current.changeSchools(["school-1", "school-2"]),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(read.mock.lastCall![0].payload).toMatchObject({
      school_ids: ["school-1", "school-2"],
    });
    expect(result.current.current).toBe(false);
    expect(result.current.locked).toBe(true);
  });
  it("does not accept an obsolete mutation result after a stage change", async () => {
    const { result, save } = setup();
    await ready(result);
    const pending = deferred();
    save.mockReturnValueOnce(pending.promise);
    act(() => {
      void result.current.save(reviewFamily(), splits);
    });
    act(() => result.current.changeStage("orders"));
    await ready(result);
    await act(async () => pending.resolve(reviewUnknown));
    expect(result.current.stage).toBe("orders");
    expect(result.current.feedback).toBeNull();
  });
});

describe("Procurement command safety", () => {
  it("cannot replace UNKNOWN recovery with a continued Need scope", async () => {
    const h = setup("unknown");
    await ready(h.result);
    await act(async () => h.result.current.save(reviewFamily(), splits));
    expect(h.result.current.locked).toBe(true);
    const before = h.read.mock.calls.length;
    act(() =>
      h.result.current.applyNeedScope({ start: reviewDate, end: reviewDate }, [
        "school-0",
      ]),
    );
    expect(h.result.current.schoolIds).toEqual([]);
    expect(h.read.mock.calls.length).toBe(before);
    expect(h.result.current.feedback?.kind).toBe("unknown");
  });
  it("retains UNKNOWN and safe read failure, never retries write, and recovers permissions", async () => {
    const { result, read, save, fixture } = setup("unknown");
    await ready(result);
    await act(async () => result.current.save(reviewFamily(), splits));
    const denied = reviewFailure("ACCESS_DENIED");
    if (denied.kind === "backend_error")
      denied.error.safe_message = "Bạn không có quyền xem dữ liệu này.";
    read.mockResolvedValueOnce(denied);
    await act(async () => result.current.reload());
    expect(result.current.feedback?.kind).toBe("unknown");
    expect(result.current.readError).toBe(
      "Bạn không có quyền xem dữ liệu này.",
    );
    expect(result.current.locked).toBe(true);
    await act(async () => result.current.save(reviewFamily(), splits));
    expect(save).toHaveBeenCalledTimes(1);
    fixture.allocation.rows[0]!.allowed_actions.save_allocation = false;
    await act(async () => result.current.reload());
    expect(result.current.feedback).toBeNull();
    expect(result.current.readError).toBeNull();
    expect(result.current.current).toBe(true);
    expect(
      result.current.allocation?.rows[0]?.allowed_actions.save_allocation,
    ).toBe(false);
    await act(async () => result.current.save(reviewFamily(), splits));
    expect(save).toHaveBeenCalledTimes(1);
  });
  it("saves the exact confirmed source request and replaces the read with authority", async () => {
    const { result, fixture, read, save } = setup();
    await ready(result);
    fixture.allocation = {
      ...fixture.allocation,
      rows: [reviewFamily("manual_split")],
    };
    await act(async () => result.current.save(reviewFamily(), splits));
    expect(save).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]![0]).toMatchObject({
      contract_version: "CONFIRMED-SUPPLIER-ALLOCATION.v1",
      expected_version: 0,
      requested_by_auth_subject: "operator",
      idempotency_key: expect.any(String),
      correlation_id: expect.any(String),
      payload: {
        family: {
          expected_source_batch_id: "private-batch",
          expected_source_batch_version: 3,
          expected_source_fingerprint: "private-fingerprint",
        },
        splits,
      },
    });
    expect(
      result.current.allocation?.rows[0]?.splits[0]?.allocated_quantity,
    ).toBe("60.000000");
  });
  it("uses the existing Handoff writer only for returned Handoff authority", async () => {
    const { result, fixture, save } = setup();
    await ready(result);
    const row = reviewFamily();
    row.family.source_kind = "PURCHASE_HANDOFF";
    fixture.allocation.rows = [row];
    await act(async () => result.current.reload());
    const handoff = vi.spyOn(fixture.procurementApi, "saveAllocation");
    await act(async () => result.current.save(row, splits));
    expect(save).not.toHaveBeenCalled();
    expect(handoff.mock.calls[0]![0].contract_version).toBe(
      "SCHOOL-CATERING-PROCUREMENT.v1",
    );
  });
  it("rejects invalid, ineligible or unbalanced input even if called outside the editor", async () => {
    const { result, save } = setup();
    await ready(result);
    for (const input of [
      [{ supplier_id: "supplier-a", allocated_quantity: "99" }],
      [{ supplier_id: "other", allocated_quantity: "100" }],
      [{ supplier_id: "supplier-a", allocated_quantity: "1e2" }],
    ]) {
      await act(async () => result.current.save(reviewFamily(), input));
    }
    expect(save).not.toHaveBeenCalled();
  });
  it.each([reviewFailure(), reviewFailure("SOURCE_CHANGED"), reviewUnknown])(
    "locks uncertain/stale mutation until successful reload",
    async (failure) => {
      const { result, fixture, save, read } = setup();
      await ready(result);
      fixture.commandResult = failure;
      await act(async () => result.current.save(reviewFamily(), splits));
      expect(result.current.locked).toBe(true);
      await act(async () => result.current.save(reviewFamily(), splits));
      expect(save).toHaveBeenCalledTimes(1);
      read.mockResolvedValueOnce(reviewFailure("ACCESS_DENIED"));
      await act(async () => result.current.reload());
      expect(result.current.locked).toBe(true);
      await act(async () => result.current.reload());
      expect(result.current.locked).toBe(false);
    },
  );
  it("treats a rejected command promise as unknown, never as a safe failure", async () => {
    const { result, save } = setup();
    await ready(result);
    save.mockRejectedValueOnce(new Error("private internal error"));
    await act(async () => result.current.save(reviewFamily(), splits));
    expect(result.current.feedback?.kind).toBe("unknown");
    expect(result.current.locked).toBe(true);
  });
  it("requires explicit retry and preserves the entire original request", async () => {
    const { result, fixture, save } = setup("retryable_failure");
    await ready(result);
    await act(async () => result.current.save(reviewFamily(), splits));
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.locked).toBe(true);
    fixture.commandResult = reviewSuccess();
    await act(async () => result.current.retry());
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]![0]).toBe(save.mock.calls[0]![0]);
    expect(result.current.locked).toBe(false);
  });
  it("discards retry when authoritative scope changes", async () => {
    const { result, save } = setup("retryable_failure");
    await ready(result);
    await act(async () => result.current.save(reviewFamily(), splits));
    act(() => result.current.changeDate("2026-09-11"));
    await ready(result);
    await act(async () => result.current.retry());
    expect(save).toHaveBeenCalledTimes(1);
  });
  it("suppresses duplicate command activation immediately", async () => {
    const { result, save } = setup();
    await ready(result);
    const pending = deferred();
    save.mockReturnValue(pending.promise);
    act(() => {
      void result.current.save(reviewFamily(), splits);
      void result.current.save(reviewFamily(), splits);
    });
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve(reviewSuccess()));
  });
  it("does not claim success if successful Save readback fails", async () => {
    const { result, read } = setup();
    await ready(result);
    read.mockResolvedValueOnce(reviewFailure("ACCESS_DENIED"));
    await act(async () => result.current.save(reviewFamily(), splits));
    expect(result.current.feedback?.kind).toBe("unknown");
    expect(result.current.locked).toBe(true);
  });
});

describe("Preparation and PO actions", () => {
  it("keeps only the latest day's authority and rejects mismatched, blocked and unauthorized day reads", async () => {
    const end = "2026-09-16";
    const chosen = "2026-09-12";
    const h = setup("ready", {
      ownerStage: "allocation",
      initialRange: { start: reviewDate, end },
    });
    await ready(h.result);
    const older = deferred();
    h.read.mockReturnValueOnce(older.promise);
    let pending!: Promise<void>;
    act(() => {
      pending = h.result.current.checkPreparationDay(reviewDate, false);
    });
    const day = {
      ...h.fixture.allocation,
      date_start: chosen,
      date_end: chosen,
      preparation: {
        ...h.fixture.allocation.preparation!,
        service_date: chosen,
        expected_version: 5,
      },
    };
    for (const response of [
      { ...day, date_end: end },
      { ...day, preparation: { ...day.preparation, service_date: reviewDate } },
      { ...day, preparation: null },
      { ...day, blockers: ["ALLOCATION_IMBALANCED"] },
      {
        ...day,
        preparation: { ...day.preparation, blockers: ["NO_ELIGIBLE_SUPPLIER"] },
      },
      { ...day, preparation: { ...day.preparation, ready: false } },
      { ...day, preparation: { ...day.preparation, allowed: false } },
    ]) {
      h.read.mockResolvedValueOnce(reviewSuccess(response));
      await act(async () =>
        h.result.current.checkPreparationDay(chosen, false),
      );
      expect(h.result.current.dayPreparation?.message).toBeTruthy();
      await act(async () => h.result.current.prepare(false));
      expect(h.prepare).not.toHaveBeenCalled();
    }
    await act(async () => {
      older.resolve(reviewSuccess(h.fixture.allocation));
      await pending;
    });
    expect(h.result.current.dayPreparation?.date).toBe(chosen);
    expect(h.result.current.canPrepare).toBe(false);
    const denied = "Bạn không có quyền với toàn bộ nhu cầu này.";
    h.read.mockResolvedValueOnce(
      reviewSuccess({
        ...day,
        preparation: { ready: false, allowed: false, blockers: [denied] },
      }),
    );
    await act(async () => h.result.current.checkPreparationDay(chosen, false));
    expect(h.result.current.dayPreparation?.message).toBe(denied);
    h.read.mockResolvedValueOnce(reviewSuccess(day));
    await act(async () => h.result.current.checkPreparationDay(chosen, false));
    expect(h.result.current.canPrepare).toBe(true);
    await act(async () => h.result.current.prepare(true));
    expect(h.prepare).not.toHaveBeenCalled();
    await act(async () => h.result.current.reload());
    expect(h.result.current.canPrepare).toBe(false);
  });
  it("recovers an unknown daily preparation by reading that day's orders and the original week without replay", async () => {
    const chosen = "2026-09-12";
    const range = { start: reviewDate, end: "2026-09-16" };
    const onOpenOrders = vi.fn();
    const h = setup("ready", {
      ownerStage: "allocation",
      initialRange: range,
      onOpenOrders,
    });
    await ready(h.result);
    h.read.mockResolvedValueOnce(
      reviewSuccess({
        ...h.fixture.allocation,
        date_start: chosen,
        date_end: chosen,
        preparation: {
          ...h.fixture.allocation.preparation!,
          service_date: chosen,
        },
      }),
    );
    await act(async () => h.result.current.checkPreparationDay(chosen, false));
    h.prepare.mockResolvedValueOnce(reviewUnknown);
    await act(async () => h.result.current.prepare(false));
    expect(h.result.current.locked).toBe(true);
    expect(onOpenOrders).not.toHaveBeenCalled();
    h.poRead.mockResolvedValueOnce(
      reviewSuccess({
        ...h.fixture.orders,
        date_start: chosen,
        date_end: chosen,
      }),
    );
    await act(async () => h.result.current.reload());
    expect(h.poRead.mock.lastCall![0].payload).toMatchObject({
      date_start: chosen,
      date_end: chosen,
    });
    expect(h.read.mock.lastCall![0].payload).toMatchObject({
      date_start: range.start,
      date_end: range.end,
    });
    expect(onOpenOrders).toHaveBeenCalledExactlyOnceWith(chosen);
    expect(h.prepare).toHaveBeenCalledOnce();
  });
  it("does not reuse single-day preparation authority in a multi-day scope", async () => {
    const h = setup("ready", {
      initialRange: { start: reviewDate, end: "2026-09-16" },
    });
    await ready(h.result);
    // Even a stale/malformed read must not turn a date range into preparation authority.
    expect(h.result.current.allocation?.preparation?.ready).toBe(true);
    await act(async () => h.result.current.prepare(false));
    expect(h.prepare).not.toHaveBeenCalled();
    expect(h.poRead).not.toHaveBeenCalled();
  });
  it("keeps Allocation identity and opens Orders only after both authoritative readbacks", async () => {
    const onOpenOrders = vi.fn();
    const { result, prepare, poRead, read, fixture } = setup("ready", {
      ownerStage: "allocation",
      onOpenOrders,
    });
    await ready(result);
    act(() => result.current.changeStage("orders"));
    expect(result.current.stage).toBe("allocation");
    const allocationReadback = deferred();
    read.mockReturnValueOnce(allocationReadback.promise);
    let command!: Promise<void>;
    act(() => {
      command = result.current.prepare(false);
    });
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(poRead).toHaveBeenCalledOnce();
    expect(onOpenOrders).not.toHaveBeenCalled();
    expect(result.current.locked).toBe(true);
    await act(async () => {
      allocationReadback.resolve(
        reviewSuccess({ ...fixture.allocation, rows: [] }),
      );
      await command;
    });
    expect(prepare).toHaveBeenCalledOnce();
    expect(result.current.stage).toBe("allocation");
    expect(result.current.allocation?.rows).toEqual([]);
    expect(onOpenOrders).toHaveBeenCalledExactlyOnceWith(reviewDate);
  });
  it.each(["unknown", "orders-readback", "allocation-readback"])(
    "recovers %s preparation without retrying or changing Allocation identity",
    async (failure) => {
      const onOpenOrders = vi.fn();
      const onCommitted = vi.fn();
      const { result, prepare, poRead, read } = setup("ready", {
        ownerStage: "allocation",
        onOpenOrders,
        onCommitted,
      });
      await ready(result);
      if (failure === "unknown") prepare.mockResolvedValueOnce(reviewUnknown);
      if (failure === "orders-readback")
        poRead.mockResolvedValueOnce(reviewFailure("ACCESS_DENIED"));
      if (failure === "allocation-readback")
        read.mockResolvedValueOnce(reviewFailure("ACCESS_DENIED"));
      await act(async () => result.current.prepare(false));
      expect(result.current.stage).toBe("allocation");
      expect(result.current.locked).toBe(true);
      expect(onOpenOrders).not.toHaveBeenCalled();
      await act(async () => result.current.prepare(false));
      expect(prepare).toHaveBeenCalledOnce();
      await act(async () => result.current.reload());
      expect(onCommitted).toHaveBeenCalledOnce();
      expect(result.current.stage).toBe("allocation");
      expect(result.current.locked).toBe(false);
      expect(onOpenOrders).toHaveBeenCalledExactlyOnceWith(reviewDate);
      expect(prepare).toHaveBeenCalledOnce();
    },
  );
  it("retries the exact preparation request while retaining Allocation ownership", async () => {
    const onOpenOrders = vi.fn();
    const { result, prepare, fixture } = setup("ready", {
      ownerStage: "allocation",
      onOpenOrders,
    });
    await ready(result);
    fixture.commandResult = reviewFailure("RETRY", true);
    await act(async () => result.current.prepare(false));
    expect(result.current.locked).toBe(true);
    expect(onOpenOrders).not.toHaveBeenCalled();
    fixture.commandResult = reviewSuccess();
    await act(async () => result.current.retry());
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(prepare.mock.calls[1]![0]).toBe(prepare.mock.calls[0]![0]);
    expect(result.current.stage).toBe("allocation");
    expect(onOpenOrders).toHaveBeenCalledExactlyOnceWith(reviewDate);
  });
  it("prepares only ready authority without an active editor and reads orders before switching", async () => {
    const { result, prepare, poRead } = setup("ready");
    await ready(result);
    await act(async () => result.current.prepare(true));
    expect(prepare).not.toHaveBeenCalled();
    await act(async () => result.current.prepare(false));
    expect(prepare.mock.calls[0]![0]).toMatchObject({
      contract_version: "PURCHASE-COMMITMENT.v1",
      expected_version: 3,
      payload: {
        confirmed_need_batch_id: "private-batch",
        service_date: reviewDate,
      },
    });
    expect(poRead).toHaveBeenCalledTimes(1);
    expect(result.current.stage).toBe("orders");
    expect(result.current.current).toBe(true);
  });
  it("does not prepare when backend readiness or permission is absent", async () => {
    const { result, prepare } = setup("needs_reallocation");
    await ready(result);
    await act(async () => result.current.prepare(false));
    expect(prepare).not.toHaveBeenCalled();
  });
  it("keeps failed preparation readback uncertain and recovers by reading orders", async () => {
    const { result, poRead } = setup("ready");
    await ready(result);
    poRead.mockResolvedValueOnce(reviewFailure("ACCESS_DENIED"));
    await act(async () => result.current.prepare(false));
    expect(result.current.stage).toBe("allocation");
    expect(result.current.locked).toBe(true);
    expect(result.current.feedback?.kind).toBe("unknown");
    await act(async () => result.current.reload());
    expect(result.current.stage).toBe("orders");
    expect(result.current.locked).toBe(false);
  });
  it.each([
    ["po_draft", "releasePurchaseOrder"],
    ["po_stale", "createPurchaseOrderDrafts"],
    ["replacement_required", "createPurchaseOrderReplacement"],
  ] as const)(
    "uses authoritative %s command and PO readback",
    async (scenario, method) => {
      const { result, fixture, poRead } = setup(scenario);
      await ready(result);
      act(() => result.current.changeStage("orders"));
      await ready(result);
      const command = vi.spyOn(fixture.procurementApi, method);
      await act(async () =>
        result.current.orderAction(fixture.orders.purchase_orders[0]!),
      );
      expect(command).toHaveBeenCalledTimes(1);
      expect(poRead).toHaveBeenCalledTimes(2);
      expect(command.mock.calls[0]![0]).toMatchObject({
        requested_by_auth_subject: "operator",
        correlation_id: expect.any(String),
        idempotency_key: expect.any(String),
        expected_version: scenario === "po_stale" ? 1 : 4,
      });
      if (scenario === "po_draft")
        expect(command.mock.calls[0]![0].payload).toEqual({
          purchase_order_id: "private-order",
          expected_purchase_order_revision_id: "private-order-revision",
        });
      if (scenario === "replacement_required")
        expect(command.mock.calls[0]![0].payload).toEqual({
          replaced_purchase_order_id: "private-order",
          expected_purchase_order_revision_id: "private-order-revision",
        });
    },
  );
  it.each(["cancellation_required", "superseded", "po_released"] as const)(
    "never invents a write for %s",
    async (scenario) => {
      const { result, fixture } = setup(scenario);
      await ready(result);
      act(() => result.current.changeStage("orders"));
      await ready(result);
      const release = vi.spyOn(fixture.procurementApi, "releasePurchaseOrder");
      const replace = vi.spyOn(
        fixture.procurementApi,
        "createPurchaseOrderReplacement",
      );
      await act(async () =>
        result.current.orderAction(fixture.orders.purchase_orders[0]!),
      );
      expect(release).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
    },
  );
});
