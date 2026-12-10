import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { userEvent } from "storybook/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AtlasVNextProvider } from "../AtlasVNextProvider";
import { ProcurementWorkbench } from "./ProcurementWorkbench";
import {
  createProcurementReviewFixture,
  oct12ReviewDate,
  oct12ReviewSchools,
  reviewDate,
  reviewFailure,
  reviewSuccess,
  reviewSchools,
  reviewFamily,
} from "./procurementReviewFixtures";
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function show(
  scenario: Parameters<typeof createProcurementReviewFixture>[0] = "normal",
) {
  const fixture = createProcurementReviewFixture(scenario);
  const read = vi.spyOn(fixture.purchaseReviewApi, "getConfirmedAllocations");
  const save = vi.spyOn(fixture.purchaseReviewApi, "saveConfirmedAllocation");
  const view = render(
    <AtlasVNextProvider>
      <ProcurementWorkbench
        {...fixture}
        authSubject="operator"
        initialServiceDate={reviewDate}
        schools={reviewSchools}
      />
    </AtlasVNextProvider>,
  );
  return { ...view, fixture, read, save };
}
const action = () =>
  screen.findByRole("button", {
    name: /^(Thay đổi|Phân bổ NCC|Xem phân bổ) Gạo thơm · Trường Tiểu học Nguyễn Du · Bếp chính Nguyễn Du$/,
  });
const openFilters = () => {
  const disclosure = screen.getByRole("button", { name: "Bộ lọc" });
  if (disclosure.getAttribute("aria-expanded") === "false")
    fireEvent.click(disclosure);
};
const openAllocationSorts = () => {
  const disclosure = screen.getByRole("button", { name: "Sắp xếp" });
  if (disclosure.getAttribute("aria-expanded") === "false")
    fireEvent.click(disclosure);
};
const openSupplierNote = (name: string) => {
  const disclosure = screen.queryByRole("button", {
    name: `Thêm ghi chú cho ${name}`,
  });
  if (disclosure) fireEvent.click(disclosure);
  return screen.getByRole("textbox", { name: `Ghi chú cho ${name}` });
};
const workbar = () =>
  document.querySelector<HTMLElement>("[data-atlas-workbar]")!;
const workbarControl = <Element extends HTMLElement>(selector: string) =>
  workbar().querySelector<Element>(selector)!;
describe("Procurement vNext operator workbench", () => {
  it("opens a single exception even if the current search hides it", async () => {
    show("needs_reallocation");
    const attention = await screen.findByRole("button", {
      name: "Cần xử lý 1",
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm" }), {
      target: { value: "không khớp" },
    });
    fireEvent.click(attention);
    expect(
      await screen.findByRole("dialog", { name: "Phân bổ Gạo thơm" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    await waitFor(() => expect(attention).toHaveFocus());
  });
  it("shows every counted exception and excludes balanced rows and derived defaults", async () => {
    const fixture = createProcurementReviewFixture();
    const scenarios = [
      "normal",
      "ready",
      "normal",
      "needs_reallocation",
      "rebalance",
      "blocked",
    ] as const;
    fixture.allocation.rows = scenarios.map((scenario, index) => {
      const row = reviewFamily(scenario);
      return {
        ...row,
        ingredient_name: "Mặt hàng " + index,
        recommendation: index === 2 ? null : row.recommendation,
        family: { ...row.family, source_fingerprint: "item-" + index },
      };
    });
    render(
      <AtlasVNextProvider>
        <ProcurementWorkbench
          {...fixture}
          initialServiceDate={reviewDate}
          authSubject="operator"
        />
      </AtlasVNextProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Cần xử lý 4" }));
    const table = within(
      screen.getByRole("table", { name: "Phân bổ nhà cung ứng" }),
    );
    expect(table.getAllByRole("row")).toHaveLength(5);
    for (const index of [2, 3, 4, 5])
      expect(table.getByText("Mặt hàng " + index)).toBeVisible();
    expect(table.queryByText("Mặt hàng 0")).toBeNull();
    expect(table.queryByText("Mặt hàng 1")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cần xử lý 4" }));
    expect(table.getAllByRole("row")).toHaveLength(7);
  });
  it("checks a chosen day, prepares its current batch and returns to the retained weekly allocation", async () => {
    const fixture = createProcurementReviewFixture("ready");
    const end = "2026-09-16";
    const chosen = "2026-09-12";
    const read = vi
      .spyOn(fixture.purchaseReviewApi, "getConfirmedAllocations")
      .mockImplementation(async ({ payload }) => {
        if (!payload || typeof payload !== "object" || Array.isArray(payload))
          throw new Error("Expected a procurement scope");
        const day =
          payload.date_start === chosen && payload.date_end === chosen;
        return reviewSuccess({
          ...fixture.allocation,
          date_start: payload.date_start,
          date_end: payload.date_end,
          preparation: day
            ? {
                ...fixture.allocation.preparation!,
                service_date: chosen,
                confirmed_need_batch_id: "selected-day",
                expected_version: 9,
              }
            : null,
        });
      });
    const orders = vi
      .spyOn(fixture.procurementApi, "getPurchaseOrders")
      .mockResolvedValue(
        reviewSuccess({
          ...fixture.orders,
          date_start: chosen,
          date_end: chosen,
        }),
      );
    const prepare = vi.spyOn(
      fixture.purchaseReviewApi,
      "preparePurchaseOrders",
    );
    const release = vi.spyOn(fixture.procurementApi, "releasePurchaseOrder");
    const opened = vi.fn();
    render(
      <AtlasVNextProvider>
        <ProcurementWorkbench
          {...fixture}
          authSubject="operator"
          ownerStage="allocation"
          initialServiceDate={reviewDate}
          initialRange={{ start: reviewDate, end }}
          initialSchoolIds={["school-0"]}
          onOpenOrders={opened}
        />
      </AtlasVNextProvider>,
    );
    const pickDay = await screen.findByRole("combobox", {
      name: "Ngày chuẩn bị đơn mua",
    });
    fireEvent.change(pickDay, { target: { value: chosen } });
    expect(read.mock.lastCall![0].payload).toMatchObject({
      date_start: chosen,
      date_end: chosen,
      school_ids: [],
    });
    const action = await screen.findByRole("button", {
      name: "Chuẩn bị đơn mua",
    });
    expect(
      screen.getByText(
        "Đơn mua sẽ được chuẩn bị cho tất cả trường trong ngày.",
      ),
    ).toBeVisible();
    expect(prepare).not.toHaveBeenCalled();
    fireEvent.click(action);
    await waitFor(() => expect(opened).toHaveBeenCalledExactlyOnceWith(chosen));
    expect(prepare.mock.calls[0]![0]).toMatchObject({
      expected_version: 9,
      payload: {
        service_date: chosen,
        confirmed_need_batch_id: "selected-day",
      },
    });
    expect(orders.mock.lastCall![0].payload).toMatchObject({
      date_start: chosen,
      date_end: chosen,
    });
    expect(read.mock.lastCall![0].payload).toMatchObject({
      date_start: reviewDate,
      date_end: end,
      school_ids: ["school-0"],
    });
    expect(release).not.toHaveBeenCalled();
  });
  it("keeps a dirty modal draft on sibling invalidation until staff discard it", async () => {
    const fixture = createProcurementReviewFixture("manual_split");
    const read = vi.spyOn(fixture.purchaseReviewApi, "getConfirmedAllocations");
    const content = (revision: number) => (
      <AtlasVNextProvider>
        <ProcurementWorkbench
          {...fixture}
          authSubject="operator"
          initialServiceDate={reviewDate}
          freshnessRevision={revision}
        />
      </AtlasVNextProvider>
    );
    const view = render(content(0));
    fireEvent.click(await action());
    const note = openSupplierNote("NCC An Phú");
    fireEvent.change(note, { target: { value: "Giao trước 05:30" } });
    view.rerender(content(1));
    expect(note).toHaveValue("Giao trước 05:30");
    expect(read).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Lưu phân bổ" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Bỏ thay đổi và đóng" }),
    );
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });
  it("guards a retained dirty allocation before applying the continued School/date context", async () => {
    const fixture = createProcurementReviewFixture("manual_split");
    const read = vi.spyOn(fixture.purchaseReviewApi, "getConfirmedAllocations");
    const content = (continued = false) => (
      <AtlasVNextProvider>
        <ProcurementWorkbench
          {...fixture}
          authSubject="operator"
          initialServiceDate={reviewDate}
          schools={reviewSchools}
          needContinuation={
            continued
              ? {
                  id: "correction-1",
                  range: { start: reviewDate, end: reviewDate },
                  schoolIds: ["school-0"],
                }
              : undefined
          }
        />
      </AtlasVNextProvider>
    );
    const view = render(content());
    fireEvent.click(await action());
    fireEvent.change(
      screen.getByRole("textbox", { name: "Phân bổ NCC An Phú" }),
      { target: { value: "50" } },
    );
    const before = read.mock.calls.length;
    view.rerender(content(true));
    expect(read.mock.calls.length).toBe(before);
    expect(screen.getByRole("button", { name: "Lưu phân bổ" })).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Áp dụng ngữ cảnh nhu cầu và tải lại",
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Có thay đổi phân bổ chưa lưu",
    });
    expect(read.mock.calls.length).toBe(before);
    expect(dialog).toHaveTextContent(/chưa lưu/i);
    fireEvent.click(
      await within(dialog).findByRole("button", { name: /Bỏ thay đổi/ }),
    );
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(before));
    expect(read.mock.lastCall![0].payload).toMatchObject({
      school_ids: ["school-0"],
    });
  });
  it("does not represent initial read failure as successful zero allocations", async () => {
    show("read_failure");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Không tải được dữ liệu hiện tại",
    );
    expect(screen.queryByText(/Cần xử lý/)).not.toBeInTheDocument();
    expect(
      screen.queryByText("Không có nguyên liệu phù hợp trong phạm vi này."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Tải lại dữ liệu hiện tại" }),
    ).toBeEnabled();
  });
  it("keeps successful empty and local filtered-empty allocation states distinct from unavailable data", async () => {
    const first = show("empty");
    await waitFor(() => expect(first.read).toHaveBeenCalledOnce());
    expect(await screen.findByText(/Cần xử lý 0/)).toHaveTextContent("Đã đủ 0");
    expect(
      screen.getByText("Không có nguyên liệu phù hợp trong phạm vi này."),
    ).toBeVisible();
    first.unmount();
    show();
    await action();
    openFilters();
    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm" }), {
      target: { value: "không khớp" },
    });
    expect(
      screen.getByText("Không có nguyên liệu phù hợp trong phạm vi này."),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("keeps the safe preferred-Supplier default consistent with preparation readiness", async () => {
    show();
    await action();
    expect(screen.getByText(/Cần xử lý 0/)).toHaveTextContent("Đã đủ 1");
    expect(
      screen.getByRole("button", { name: "Chuẩn bị đơn mua" }),
    ).toBeEnabled();
    expect(
      screen.queryByText("Tổng phân bổ chưa khớp nhu cầu."),
    ).not.toBeInTheDocument();
  });
  it("opens and closes a clean derived default without any business command", async () => {
    const { fixture, save, read } = show();
    const prepare = vi.spyOn(
      fixture.purchaseReviewApi,
      "preparePurchaseOrders",
    );
    fireEvent.click(await action());
    expect(
      screen.getByRole("textbox", { name: "Phân bổ NCC An Phú" }),
    ).toHaveValue("100");
    expect(screen.getByRole("button", { name: "Lưu phân bổ" })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Dùng đề xuất" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Lưu phân bổ" }));
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Phân bổ Gạo thơm" }),
    ).not.toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledOnce();
  });
  it("uses one Allocation range picker, retains rows on invalid scope, and keeps multi-day search local", async () => {
    const fixture = createProcurementReviewFixture("normal");
    fixture.allocation.preparation = null;
    fixture.allocation.rows = [
      {
        ...reviewFamily(),
        service_date: "2026-09-12",
        family: { ...reviewFamily().family, source_fingerprint: "second-day" },
      },
      reviewFamily(),
    ];
    const read = vi.spyOn(fixture.purchaseReviewApi, "getConfirmedAllocations");
    const prepare = vi.spyOn(
      fixture.purchaseReviewApi,
      "preparePurchaseOrders",
    );
    const openOrders = vi.fn();
    render(
      <AtlasVNextProvider>
        <ProcurementWorkbench
          {...fixture}
          authSubject="operator"
          initialServiceDate={reviewDate}
          ownerStage="allocation"
          onOpenOrders={openOrders}
          initialRange={{ start: reviewDate, end: "2026-09-16" }}
        />
      </AtlasVNextProvider>,
    );
    await screen.findByRole("button", {
      name: /Thay đổi Gạo.*12\/09\/2026/,
    });
    expect(
      screen.getByRole("combobox", { name: "Ngày chuẩn bị đơn mua" }),
    ).toHaveValue("");
    expect(
      screen.queryByRole("button", { name: "Chuẩn bị đơn mua" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Xem đơn mua" }));
    expect(openOrders).toHaveBeenCalledExactlyOnceWith({
      start: reviewDate,
      end: "2026-09-16",
    });
    expect(prepare).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm" }), {
      target: { value: "gao" },
    });
    expect(
      screen.getAllByRole("button", { name: /Thay đổi Gạo/ }),
    ).toHaveLength(2);
    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm" }), {
      target: { value: "không có" },
    });
    expect(
      screen.queryByRole("button", { name: /Thay đổi Gạo/ }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm" }), {
      target: { value: "" },
    });
    openFilters();
    fireEvent.click(
      screen.getByRole("button", { name: "Mở lịch — Khoảng ngày" }),
    );
    const calendar = await screen.findByRole("grid");
    for (const date of [reviewDate, "2026-09-17"])
      fireEvent.click(
        calendar.querySelector<HTMLElement>(
          `[data-part="table-cell-trigger"][data-value="${date}"]`,
        )!,
      );
    expect(await screen.findByText("Chọn tối đa 7 ngày.")).toBeVisible();
    expect(read).toHaveBeenCalledOnce();
    const retainedRows = screen.getAllByRole("button", {
      name: /Thay đổi Gạo/,
    });
    expect(retainedRows).toHaveLength(2);
    retainedRows.forEach((button) => expect(button).toBeDisabled());
    expect(
      screen.getByRole("button", { name: "Mở lịch — Khoảng ngày" }),
    ).toBeEnabled();
  });
  it("preserves selected PO and immutable export scope after an invalid range edit", async () => {
    const fixture = createProcurementReviewFixture("po_released");
    const read = vi.spyOn(fixture.procurementApi, "getPurchaseOrders");
    const xlsx = vi.fn();
    render(
      <AtlasVNextProvider>
        <ProcurementWorkbench
          {...fixture}
          authSubject="operator"
          initialServiceDate={reviewDate}
          ownerStage="orders"
          onExportXlsx={xlsx}
        />
      </AtlasVNextProvider>,
    );
    openFilters();
    fireEvent.click(
      await screen.findByRole("button", { name: /^Xem đơn NCC An Phú/ }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Mở lịch — Khoảng ngày dùng" }),
    );
    const rangeGrid = await screen.findByRole("grid");
    for (const date of ["2026-09-10", "2026-09-17"])
      fireEvent.click(
        rangeGrid.querySelector<HTMLElement>(
          `[data-part="table-cell-trigger"][data-value="${date}"]`,
        )!,
      );
    expect(await screen.findByText("Chọn tối đa 7 ngày.")).toBeVisible();
    expect(read).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("region", { name: "Chi tiết đơn mua NCC An Phú" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Xuất XLSX" }));
    expect(xlsx).toHaveBeenCalledWith(fixture.orders.purchase_orders[0], "all");
  });
  it("aggregates selected Supplier draft status and reports retained date/stage context", async () => {
    const fixture = createProcurementReviewFixture("manual_split");
    const report = vi.fn();
    const context = vi.fn();
    render(
      <AtlasVNextProvider>
        <ProcurementWorkbench
          {...fixture}
          authSubject="operator"
          initialServiceDate={reviewDate}
          schools={reviewSchools}
          onWorkspaceStatus={report}
          onContextChange={context}
        />
      </AtlasVNextProvider>,
    );
    fireEvent.click(await action());
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ unsaved: false, blocked: false }),
    );
    expect(context).toHaveBeenLastCalledWith({
      date: reviewDate,
      range: { start: reviewDate, end: reviewDate },
      stage: "allocation",
    });
    const note = openSupplierNote("NCC An Phú");
    fireEvent.change(note, { target: { value: "Giao sớm" } });
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ unsaved: true }),
    );
    fireEvent.change(note, { target: { value: "" } });
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ unsaved: false }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    fireEvent.click(screen.getByRole("tab", { name: "Đơn mua" }));
    await waitFor(() =>
      expect(context).toHaveBeenLastCalledWith({
        date: reviewDate,
        range: { start: reviewDate, end: reviewDate },
        stage: "orders",
      }),
    );
  });
  it("uses a horizontal Station masthead and attached-detail geometry", async () => {
    show("manual_split");

    const workbench = screen.getByRole("region", {
      name: "Kế hoạch mua hàng",
    });
    const station = workbench.firstElementChild as HTMLElement;
    const context = screen.getByRole("region", {
      name: "Ngữ cảnh công việc mua hàng",
    });
    expect(station).toHaveStyle({
      alignContent: "start",
      gridTemplateRows: "auto minmax(0, 1fr)",
    });
    expect(context.parentElement).toBe(station);
    expect(context).toHaveStyle({
      minHeight: "var(--atlas-task-context-min-height, 56px)",
    });
    expect(
      within(context).getByLabelText(
        "Tóm tắt công việc: 10/09/2026 · Tất cả trường",
      ),
    ).toBeInTheDocument();

    const trigger = await action();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveStyle({
      minHeight: "var(--atlas-layout-mobile-target, 44px)",
    });
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(
      await screen.findByRole("dialog", { name: "Phân bổ Gạo thơm" }),
    ).toBeVisible();
  });

  it("shows stage identity before job tabs and focuses the visible stage heading", async () => {
    show("ready");
    await action();

    const context = screen.getByRole("region", {
      name: "Ngữ cảnh công việc mua hàng",
    });
    const allocationHeading = screen.getByRole("heading", {
      level: 1,
      name: "Phân bổ nhà cung ứng",
    });
    const tabs = screen.getByRole("tablist", { name: "Công việc mua hàng" });
    expect(allocationHeading).toBeVisible();
    expect(
      context.compareDocumentPosition(allocationHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      allocationHeading.compareDocumentPosition(tabs) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Đơn mua" }));
    const ordersHeading = await screen.findByRole("heading", {
      level: 1,
      name: "Đơn mua",
    });
    await waitFor(() => expect(ordersHeading).toHaveFocus());
    expect(ordersHeading).toBeVisible();
  });

  it("keeps search immediate while mobile filters expose a truthful summary", async () => {
    show("ready");
    await action();

    const search = screen.getByRole("textbox", { name: "Tìm kiếm" });
    expect(search).toBeEnabled();
    expect(search.closest('[data-scope="field"]')).toHaveStyle({
      minWidth: "var(--atlas-layout-zero, 0)",
      width: "var(--atlas-sizes-full)",
    });
    expect(search).toHaveStyle({
      minWidth: "var(--atlas-layout-zero, 0)",
      width: "var(--atlas-sizes-full)",
    });
    const disclosure = screen.getByRole("button", { name: "Bộ lọc" });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(disclosure).toHaveAttribute("aria-controls", "procurement-filters");
    expect(
      screen.getByText("Ngày 10/09/2026 · Tất cả trường · Ngoại lệ: Tất cả"),
    ).toBeInTheDocument();

    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    fireEvent.change(screen.getByRole("combobox", { name: "Ngoại lệ" }), {
      target: { value: "blocked" },
    });
    fireEvent.click(disclosure);
    expect(screen.getByText(/Ngoại lệ: Bị chặn/)).toBeInTheDocument();

    fireEvent.click(disclosure);
    fireEvent.change(screen.getByRole("combobox", { name: "Ngoại lệ" }), {
      target: { value: "" },
    });
    fireEvent.click(disclosure);
    fireEvent.click(await action());
    expect(workbar()).toBeVisible();
    expect(disclosure).toBeDisabled();
    expect(
      workbarControl<HTMLSelectElement>('select[aria-label="Ngoại lệ"]'),
    ).toBeDisabled();
  });

  it("tabs from the expanded 390px filter trigger into revealed controls", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    });
    show("ready");
    await action();

    const disclosure = screen.getByRole("button", { name: "Bộ lọc" });
    screen.getByRole("textbox", { name: "Tìm kiếm" }).focus();
    await userEvent.tab();
    expect(disclosure).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(disclosure).toHaveAttribute("aria-expanded", "true");

    const filters = document.getElementById("procurement-filters");
    expect(filters).toContainElement(document.activeElement as HTMLElement);
    while (filters?.contains(document.activeElement)) await userEvent.tab();
    expect(
      screen.getByRole("button", { name: "Làm mới dữ liệu" }),
    ).toHaveFocus();
  });

  it("exits expanded filters while Refresh is loading at 390px and reverses to the trigger", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    });
    const fixture = createProcurementReviewFixture("ready");
    const initialRead = fixture.purchaseReviewApi.getConfirmedAllocations;
    let reads = 0;
    fixture.purchaseReviewApi.getConfirmedAllocations = (...args) => {
      reads += 1;
      return reads === 1 ? initialRead(...args) : new Promise(() => undefined);
    };
    render(
      <AtlasVNextProvider>
        <ProcurementWorkbench
          {...fixture}
          authSubject="operator"
          initialServiceDate={reviewDate}
          schools={reviewSchools}
        />
      </AtlasVNextProvider>,
    );
    await action();
    fireEvent.click(screen.getByRole("button", { name: "Làm mới dữ liệu" }));
    expect(
      screen.getByRole("button", { name: "Làm mới dữ liệu" }),
    ).toBeDisabled();

    const disclosure = screen.getByRole("button", { name: "Bộ lọc" });
    fireEvent.click(disclosure);
    const filters = document.getElementById("procurement-filters")!;
    screen.getByRole("button", { name: "Mở lịch — Khoảng ngày" }).focus();
    for (
      let step = 0;
      step < 20 && filters.contains(document.activeElement);
      step += 1
    )
      await userEvent.tab();

    expect(filters).not.toContainElement(document.activeElement as HTMLElement);
    const onward = document.activeElement as HTMLElement;
    expect(
      disclosure.compareDocumentPosition(onward) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await userEvent.tab({ shift: true });
    expect(disclosure).toHaveFocus();
  });

  it.each(["busy", "locked", "selected"] as const)(
    "retains the locked 390px scope controls behind the dialog when Procurement is %s",
    async (state) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: 390,
      });
      const fixture = createProcurementReviewFixture(
        state === "selected"
          ? "ready"
          : state === "locked"
            ? "unknown"
            : "normal",
      );
      if (state === "busy")
        fixture.purchaseReviewApi.saveConfirmedAllocation = async () =>
          new Promise(() => undefined);
      render(
        <AtlasVNextProvider>
          <ProcurementWorkbench
            {...fixture}
            authSubject="operator"
            initialServiceDate={reviewDate}
            schools={reviewSchools}
          />
        </AtlasVNextProvider>,
      );
      fireEvent.click(await action());
      if (state !== "selected") {
        fireEvent.change(openSupplierNote("NCC An Phú"), {
          target: { value: "Giao trước 05:30" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Lưu phân bổ" }));
      }
      if (state === "locked")
        await screen.findByRole("button", { name: "Tải lại để xác nhận" });
      await waitFor(() => expect(workbar()).toBeVisible());
      expect(
        workbarControl<HTMLButtonElement>(
          'button[aria-label="Làm mới dữ liệu"]',
        ),
      ).toBeDisabled();
      expect(
        screen.getByRole("region", { name: "Phân bổ Gạo thơm" }),
      ).toBeVisible();
    },
  );

  it("shows preparation blockers even when ready but not permitted", async () => {
    const fixture = createProcurementReviewFixture("ready");
    fixture.allocation.preparation!.allowed = false;
    fixture.allocation.preparation!.blockers = [
      "Cần quyền phát hành nhu cầu để lên đơn.",
    ];
    render(
      <AtlasVNextProvider>
        <ProcurementWorkbench
          {...fixture}
          authSubject="operator"
          initialServiceDate={reviewDate}
        />
      </AtlasVNextProvider>,
    );
    await action();
    expect(
      screen.getByText("Cần quyền phát hành nhu cầu để lên đơn."),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Chuẩn bị đơn mua" }),
    ).not.toBeInTheDocument();
  });
  it("protects the editing context until explicit dirty Close completes", async () => {
    const { read, fixture } = show("manual_split");
    const poRead = vi.spyOn(fixture.procurementApi, "getPurchaseOrders");
    openFilters();
    const orders = screen.getByRole("tab", { name: "Đơn mua" });
    const allocation = screen.getByRole("tab", { name: "Phân bổ NCC" });
    fireEvent.click(await action());
    const input = screen.getByRole("textbox", { name: "Phân bổ NCC An Phú" });
    fireEvent.change(input, { target: { value: "48,500001" } });
    expect(workbar()).toBeVisible();
    expect(
      workbarControl<HTMLButtonElement>(
        'button[aria-label="Mở lịch — Khoảng ngày"]',
      ),
    ).toBeDisabled();
    expect(
      workbarControl<HTMLButtonElement>('button[title="Tất cả trường"]'),
    ).toBeDisabled();
    expect(orders).toBeDisabled();
    fireEvent.click(orders);
    expect(allocation).toHaveAttribute("aria-selected", "true");
    expect(
      workbarControl<HTMLInputElement>('input[aria-label="Tìm kiếm"]'),
    ).toBeDisabled();
    expect(
      workbarControl<HTMLSelectElement>('select[aria-label="Ngoại lệ"]'),
    ).toBeDisabled();
    expect(
      workbarControl<HTMLButtonElement>('button[aria-label="Làm mới dữ liệu"]'),
    ).toBeDisabled();
    expect(read).toHaveBeenCalledTimes(1);
    expect(poRead).not.toHaveBeenCalled();
    expect(input).toHaveValue("48,500001");
    expect(screen.getByText("Đang chỉnh sửa · chưa lưu")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Tiếp tục chỉnh sửa",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Có thay đổi phân bổ chưa lưu" }),
      ).not.toBeInTheDocument(),
    );
    expect(input).toHaveValue("48,500001");
    expect(screen.getByText("Đang chỉnh sửa · chưa lưu")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Bỏ thay đổi và đóng",
      }),
    );
    expect(
      screen.queryByText("Đang chỉnh sửa · chưa lưu"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tất cả trường" })).toBeEnabled();
    expect(orders).toBeEnabled();
    const range = screen.getByRole("button", { name: "Mở lịch — Khoảng ngày" });
    expect(range).toBeEnabled();
    fireEvent.click(range);
    const calendar = await screen.findByRole("grid");
    const nextDay = calendar.querySelector<HTMLElement>(
      '[data-part="table-cell-trigger"][data-value="2026-09-11"]',
    )!;
    fireEvent.click(nextDay);
    fireEvent.click(nextDay);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(read.mock.lastCall![0].payload).toMatchObject({
      date_start: "2026-09-11",
    });
    fireEvent.click(orders);
    await waitFor(() => expect(poRead).toHaveBeenCalledTimes(1));
  });
  it("clean Close restores context without a discard Dialog", async () => {
    show("manual_split");
    openFilters();
    fireEvent.click(await action());
    expect(screen.getByRole("tab", { name: "Đơn mua" })).toBeDisabled();
    expect(
      screen.queryByText("Đang chỉnh sửa · chưa lưu"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Đơn mua" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Tất cả trường" })).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Mở lịch — Khoảng ngày" }),
    ).toBeEnabled();
  });
  it("canonicalizes comma quantities before Save and clears dirty state after readback", async () => {
    const { save, read, fixture } = show("manual_split");
    fireEvent.click(await action());
    fireEvent.change(
      screen.getByRole("textbox", { name: "Phân bổ NCC An Phú" }),
      { target: { value: "48,5" } },
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: "Phân bổ NCC Bình Minh" }),
      { target: { value: "51.5" } },
    );
    expect(screen.getByText("Đang chỉnh sửa · chưa lưu")).toBeVisible();
    const authority = structuredClone(fixture.allocation);
    authority.rows[0]!.splits[0]!.allocated_quantity = "48.500000";
    authority.rows[0]!.splits[1]!.allocated_quantity = "51.500000";
    read.mockResolvedValueOnce(reviewSuccess(authority));
    fireEvent.click(screen.getByRole("button", { name: "Lưu phân bổ" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.lastCall![0].payload.splits).toEqual([
      {
        supplier_id: "supplier-a",
        allocated_quantity: "48.500000",
        supplier_note: null,
      },
      {
        supplier_id: "supplier-b",
        allocated_quantity: "51.500000",
        supplier_note: null,
      },
    ]);
    await waitFor(() =>
      expect(
        screen.queryByText("Đang chỉnh sửa · chưa lưu"),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    fireEvent.click(await action());
    expect(
      screen.getByRole("textbox", { name: "Phân bổ NCC An Phú" }),
    ).toHaveValue("48.5");
  });
  it("saves a note-only decision and adopts the authoritative note readback", async () => {
    const { save, read, fixture } = show("manual_split");
    fireEvent.click(await action());
    fireEvent.change(openSupplierNote("NCC An Phú"), {
      target: { value: "  Giao trước 05:30  " },
    });
    const authority = structuredClone(fixture.allocation);
    authority.rows[0]!.splits[0]!.supplier_note = "Giao trước 05:30";
    read.mockResolvedValueOnce(reviewSuccess(authority));
    fireEvent.click(screen.getByRole("button", { name: "Lưu phân bổ" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.lastCall![0].payload.splits[0]).toEqual({
      supplier_id: "supplier-a",
      allocated_quantity: "60.000000",
      supplier_note: "Giao trước 05:30",
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    fireEvent.click(await action());
    await waitFor(() =>
      expect(openSupplierNote("NCC An Phú")).toHaveValue("Giao trước 05:30"),
    );
    expect(
      screen.queryByText("Đang chỉnh sửa · chưa lưu"),
    ).not.toBeInTheDocument();
  });
  it("shows a safe failed recovery read alongside UNKNOWN until authority returns", async () => {
    const { read, save } = show("unknown");
    fireEvent.click(await action());
    fireEvent.change(openSupplierNote("NCC An Phú"), {
      target: { value: "Giao trước 05:30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lưu phân bổ" }));
    const recovery = await screen.findByRole("button", {
      name: "Tải lại để xác nhận",
    });
    const denied = reviewFailure("ACCESS_DENIED");
    if (denied.kind === "backend_error")
      denied.error.safe_message = "Bạn không có quyền xem dữ liệu này.";
    read.mockResolvedValueOnce(denied);
    fireEvent.click(recovery);
    expect(
      await screen.findByText(
        /Không tải được dữ liệu hiện tại: Bạn không có quyền/,
      ),
    ).toBeVisible();
    expect(screen.getByText(/Chưa xác nhận kết quả/)).toBeVisible();
    const retryRead = screen.getByRole("button", {
      name: "Tải lại để xác nhận",
    });
    expect(retryRead).toBeEnabled();
    expect(
      workbarControl<HTMLButtonElement>('button[aria-label="Làm mới dữ liệu"]'),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Lưu phân bổ" }),
    ).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(
      /ACCESS_DENIED|NETWORK_FAILURE|private-|fingerprint/,
    );
    expect(save).toHaveBeenCalledTimes(1);
    fireEvent.click(retryRead);
    await action();
    await waitFor(() =>
      expect(
        screen.queryByText(/Chưa xác nhận kết quả/),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByText(/Không tải được dữ liệu hiện tại:/),
    ).not.toBeInTheDocument();
    fireEvent.click(await action());
    fireEvent.change(openSupplierNote("NCC An Phú"), {
      target: { value: "Giao trước 05:30" },
    });
    expect(screen.getByRole("button", { name: "Lưu phân bổ" })).toBeEnabled();
    expect(save).toHaveBeenCalledTimes(1);
  });
  it("has one h1, two job tabs, canonical columns and no technical identity", async () => {
    show();
    await action();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Phân bổ NCC",
      "Đơn mua",
    ]);
    const region = screen.getByRole("region", {
      name: "Bảng phân bổ nhà cung ứng",
    });
    const table = screen.getByRole("table", {
      name: "Phân bổ nhà cung ứng",
    });
    openAllocationSorts();
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region).toContainElement(table);
    expect(table).toHaveStyle({
      minWidth: "var(--atlas-layout-zero, 0)",
      width: "100%",
      tableLayout: "fixed",
    });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual([
      "Ngày dùng",
      "Trường / điểm giao",
      "Nguyên liệu",
      "Nhu cầu",
      "Nhà cung ứng",
      "Tình trạng / vấn đề",
      "Thao tác",
    ]);
    expect(document.body).not.toHaveTextContent(
      /private-|fingerprint|UUID|phiên bản/i,
    );
    const resolved = within(table).getByText("Đủ");
    expect(resolved).toBeVisible();
    expect(resolved.closest("tr")).not.toHaveAttribute("data-attention");
    expect(within(table).getByText("NCC An Phú")).toBeVisible();
    expect(within(table).getByText("Mặc định #1")).toBeVisible();
  });
  it("keeps search and exception filtering local", async () => {
    const { read } = show();
    await action();
    openFilters();
    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm" }), {
      target: { value: "gao" },
    });
    expect(await action()).toBeVisible();
    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm" }), {
      target: { value: "NCC Thành Công" },
    });
    expect(await action()).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Ngoại lệ" }), {
      target: { value: "blocked" },
    });
    expect(
      screen.queryByRole("button", {
        name: "Thay đổi Gạo thơm · Trường Tiểu học Nguyễn Du · Bếp chính Nguyễn Du",
      }),
    ).not.toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("treats 236 safe backend recommendations as normal resolved rows", async () => {
    const fixture = createProcurementReviewFixture("oct12_recommendations");
    fixture.allocation.rows = Array.from({ length: 236 }, (_, index) => {
      const value = reviewFamily("oct12_recommendations");
      const school = oct12ReviewSchools[index % oct12ReviewSchools.length]!;
      return {
        ...value,
        family: {
          ...value.family,
          ingredient_id: `ingredient-${index}`,
          source_fingerprint: `recommendation-${index}`,
        },
        ingredient_id: `ingredient-${index}`,
        ingredient_name: `Nguyên liệu ${String(index + 1).padStart(3, "0")}`,
        school_id: school.school_id,
        school_name: school.school_name,
        schools: [school],
      };
    });
    fixture.allocation.preparation = {
      ...fixture.allocation.preparation!,
      ready: true,
      allowed: true,
      blockers: [],
    };
    render(
      <AtlasVNextProvider>
        <ProcurementWorkbench
          {...fixture}
          authSubject="operator"
          initialServiceDate={oct12ReviewDate}
          schools={oct12ReviewSchools}
        />
      </AtlasVNextProvider>,
    );

    expect(await screen.findByText(/Cần xử lý 0 ·\s*Đã đủ 236/)).toBeVisible();
    expect(screen.getAllByRole("button", { name: /^Thay đổi / })).toHaveLength(
      236,
    );
    openFilters();
    fireEvent.change(screen.getByRole("combobox", { name: "Ngoại lệ" }), {
      target: { value: "unallocated" },
    });
    expect(
      screen.getByText("Không có nguyên liệu phù hợp trong phạm vi này."),
    ).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Ngoại lệ" }), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm" }), {
      target: { value: "AN THÀNH ĐÔ" },
    });
    expect(screen.getAllByRole("button", { name: /^Thay đổi / })).toHaveLength(
      236,
    );
  }, 20_000);
  it("opens detail, marks selection geometrically and returns focus to the row", async () => {
    show();
    const trigger = await action();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(screen.getByRole("heading", { name: "Gạo thơm" })).toHaveFocus();
    const row = trigger.closest("tr")!;
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(row).toHaveStyle({ background: "var(--atlas-colors-bg-selected)" });
    expect(row.querySelector("[data-allocation-recipient-cell]")).toHaveStyle({
      background: "var(--atlas-colors-bg-selected)",
    });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toBeDisabled();
    expect(row.querySelector("[data-selection-indicator]")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    expect(trigger).toHaveFocus();
    expect(trigger).toBeEnabled();
    openAllocationSorts();
    for (const label of [
      "Trường / điểm giao",
      "Nguyên liệu",
      "Nhu cầu",
      "Nhà cung ứng",
      "Tình trạng / vấn đề",
    ])
      expect(
        screen.getByRole("button", { name: `Sắp xếp theo ${label}` }),
      ).toBeEnabled();
  });
  it("discard/reopen restores the authoritative draft", async () => {
    show("manual_split");
    fireEvent.click(await action());
    fireEvent.change(
      screen.getByRole("textbox", { name: "Phân bổ NCC An Phú" }),
      { target: { value: "20" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Bỏ thay đổi và đóng",
      }),
    );
    fireEvent.click(await action());
    expect(
      screen.getByRole("textbox", { name: "Phân bổ NCC An Phú" }),
    ).toHaveValue("60");
  });
  it("restores surviving Close and row controls after dirty Cancel and Discard settle", async () => {
    show("manual_split");
    const trigger = await action();
    await userEvent.click(trigger);
    fireEvent.change(
      screen.getByRole("textbox", { name: "Phân bổ NCC An Phú" }),
      {
        target: { value: "20" },
      },
    );
    await userEvent.click(screen.getByRole("button", { name: "Đóng" }));
    const cancelled = await screen.findByRole("dialog", {
      name: "Có thay đổi phân bổ chưa lưu",
    });
    await userEvent.click(
      await within(cancelled).findByRole("button", {
        name: "Tiếp tục chỉnh sửa",
      }),
    );
    await waitFor(() => expect(cancelled).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Đóng" })).toHaveFocus();
    expect(
      screen.getByRole("textbox", { name: "Phân bổ NCC An Phú" }),
    ).toHaveValue("20");
    await userEvent.click(screen.getByRole("button", { name: "Đóng" }));
    const discarded = await screen.findByRole("dialog", {
      name: "Có thay đổi phân bổ chưa lưu",
    });
    await userEvent.click(
      await within(discarded).findByRole("button", {
        name: "Bỏ thay đổi và đóng",
      }),
    );
    await waitFor(() => expect(discarded).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement === trigger).toBe(true));
    await userEvent.click(trigger);
    expect(
      screen.getByRole("textbox", { name: "Phân bổ NCC An Phú" }),
    ).toHaveValue("60");
  });
  it("requires explicit School Apply, supports search, and prevents zero-scope application", async () => {
    const { read } = show();
    await action();
    openFilters();
    fireEvent.click(screen.getByRole("button", { name: "Tất cả trường" }));
    const picker = await screen.findByRole("dialog", {
      name: "Trường / điểm giao",
    });
    expect(within(picker).getAllByRole("checkbox")).toHaveLength(33);
    fireEvent.click(
      within(picker).getByRole("button", { name: "Bỏ chọn tất cả" }),
    );
    expect(
      within(picker).getByRole("button", { name: "Áp dụng" }),
    ).toBeDisabled();
    expect(read).toHaveBeenCalledTimes(1);
    fireEvent.change(
      within(picker).getByRole("textbox", { name: "Tìm trường" }),
      { target: { value: "NGUYEN" } },
    );
    expect(within(picker).getAllByRole("checkbox")).toHaveLength(1);
    fireEvent.click(
      within(picker).getByRole("checkbox", {
        name: reviewSchools[0]!.school_name,
      }),
    );
    await waitFor(() =>
      expect(
        within(picker).getByRole("button", { name: "Áp dụng" }),
      ).toBeEnabled(),
    );
    expect(read).toHaveBeenCalledTimes(1);
    fireEvent.click(within(picker).getByRole("button", { name: "Áp dụng" }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(read.mock.lastCall![0].payload).toMatchObject({
      school_ids: ["school-0"],
    });
    expect(
      screen.getByRole("button", { name: reviewSchools[0]!.school_name }),
    ).toBeVisible();
  });
  it("closing the School picker cancels draft changes and selecting all normalizes scope", async () => {
    const { read } = show();
    await action();
    openFilters();
    const trigger = screen.getByRole("button", { name: "Tất cả trường" });
    fireEvent.click(trigger);
    const picker = await screen.findByRole("dialog", {
      name: "Trường / điểm giao",
    });
    fireEvent.click(
      within(picker).getByRole("checkbox", {
        name: reviewSchools[0]!.school_name,
      }),
    );
    fireEvent.click(
      within(picker).getByRole("button", { name: "Đóng bộ chọn trường" }),
    );
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false"),
    );
    expect(read).toHaveBeenCalledTimes(1);
    fireEvent.click(trigger);
    const next = await screen.findByRole("dialog", {
      name: "Trường / điểm giao",
    });
    expect(
      within(next).getByRole("checkbox", {
        name: reviewSchools[0]!.school_name,
      }),
    ).toBeChecked();
    fireEvent.click(within(next).getByRole("button", { name: "Chọn tất cả" }));
    fireEvent.click(within(next).getByRole("button", { name: "Áp dụng" }));
    expect(read).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveFocus();
  });
  it.each([
    ["rebalance", "Cần cập nhật"],
    ["needs_reallocation", "Cần phân bổ lại"],
    ["blocked", "Bị chặn"],
    ["manual_split", "Đủ"],
  ] as const)("shows the %s operator state", async (scenario, label) => {
    show(scenario);
    await action();
    expect(within(screen.getByRole("table")).getByText(label)).toBeVisible();
  });
  it("keeps preparation dominant only when ready and no detail is active", async () => {
    const { fixture } = show("ready");
    const prepare = vi.spyOn(
      fixture.purchaseReviewApi,
      "preparePurchaseOrders",
    );
    const trigger = await action();
    const commandStrip = screen.getByRole("group", {
      name: "Tổng hợp và lệnh mua hàng",
    });
    expect(commandStrip).toHaveTextContent("Cần xử lý 0 · Đã đủ 1");
    expect(
      within(commandStrip).getByRole("button", { name: "Chuẩn bị đơn mua" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Chuẩn bị đơn mua" }),
    ).toHaveAccessibleDescription(/đơn mua nháp/);
    expect(prepare).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    expect(
      screen.queryByRole("button", { name: "Chuẩn bị đơn mua" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
    expect(prepare).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Chuẩn bị đơn mua" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "Đơn mua",
      ),
    );
    expect(prepare).toHaveBeenCalledOnce();
  });
  it("unknown Save shows labeled recovery and disables routine refresh and mutation", async () => {
    const { save } = show("unknown");
    fireEvent.click(await action());
    fireEvent.change(openSupplierNote("NCC An Phú"), {
      target: { value: "Giao trước 05:30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lưu phân bổ" }));
    expect(
      await screen.findByRole("button", { name: "Tải lại để xác nhận" }),
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: "Lưu phân bổ" })).toBeDisabled();
    expect(
      workbarControl<HTMLButtonElement>('button[aria-label="Làm mới dữ liệu"]'),
    ).toBeDisabled();
    expect(save).toHaveBeenCalledTimes(1);
  });
});
