import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "storybook/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AtlasVNextProvider } from "../AtlasVNextProvider";
import { ConfirmedNeedWorkbench } from "./ConfirmedNeedWorkbench";
import type { ConfirmedNeedWorkbenchProps } from "./useConfirmedNeedWorkbench";
import {
  createConfirmedNeedReviewFixture,
  createConfirmedNeedCorrectionFixture,
  reviewFailure,
  reviewDate,
  type ConfirmedReviewScenario,
} from "./confirmedNeedReviewFixtures";
beforeEach(() =>
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  ),
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function show(
  scenario: ConfirmedReviewScenario = "normal",
  workbookProps: Pick<
    ConfirmedNeedWorkbenchProps,
    "onExportShoppingList" | "onImportShoppingList" | "onWorkspaceStatus"
  > = {},
  prepare?: (
    fixture: ReturnType<typeof createConfirmedNeedReviewFixture>,
  ) => void,
) {
  const f = createConfirmedNeedReviewFixture(scenario);
  prepare?.(f);
  const navigate = vi.fn();
  const detail = vi.spyOn(f.needGenerationApi, "getWorkbench");
  const save = vi.spyOn(f.confirmedNeedApi, "save");
  render(
    <AtlasVNextProvider>
      <ConfirmedNeedWorkbench
        {...f}
        authSubject="operator"
        initialServiceDate={reviewDate}
        onContinueAllocation={navigate}
        {...workbookProps}
      />
    </AtlasVNextProvider>,
  );
  return { f, navigate, detail, save };
}
async function quantity() {
  return screen.findByRole("textbox", { name: "Số lượng xác nhận Gạo thơm" });
}
function openSaveReview() {
  fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
  return screen.findByRole("dialog", { name: "Lý do điều chỉnh" });
}
async function backToEditing() {
  fireEvent.click(screen.getByRole("button", { name: "Quay lại chỉnh sửa" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}
async function submitReviewed() {
  fireEvent.click(
    within(await openSaveReview()).getByRole("button", {
      name: "Lưu điều chỉnh",
    }),
  );
}
it("drops the shared reason when staff revert to accepting the proposal", async () => {
  const h = show("needs_review");
  const input = await quantity();
  const proposed = (input as HTMLInputElement).value;
  fireEvent.change(input, { target: { value: "12" } });
  expect(
    screen.queryByRole("textbox", { name: "Lý do chung (tùy chọn)" }),
  ).toBeNull();
  await openSaveReview();
  fireEvent.change(
    screen.getByRole("textbox", { name: "Lý do chung (tùy chọn)" }),
    {
      target: { value: "Bếp đề nghị tăng" },
    },
  );
  await backToEditing();
  expect(h.save).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: proposed } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
  await waitFor(() => expect(h.save).toHaveBeenCalledOnce());
  expect(h.save.mock.calls[0]![0].reason_note).toBeNull();
});
function openUtilities() {
  const button = screen.getByRole("button", { name: "Tiện ích" });
  if (button.getAttribute("aria-expanded") === "false") fireEvent.click(button);
}

describe("K3 explicit released correction UI", () => {
  it("loads the source history on demand and leaves the released quantities locked", async () => {
    show("released", {}, (f) => {
      Object.assign(f.batch, createConfirmedNeedCorrectionFixture().batch);
      Object.assign(f.batch.need_correction_authority!, {
        current_lines: [
          {
            confirmed_need_line_id: "line-0",
            current_revision_id: "private-revision",
            predecessor_revision_id: "private-predecessor",
            current_decision_id: "private-decision",
            predecessor_decision_id: null,
            old_confirmed_quantity: "99",
            new_confirmed_quantity: "100",
            difference: "1",
            reason_code: null,
            reason_note: "Tăng suất ăn",
            decided_by_actor_id: "private-actor",
            decided_at: "2026-09-07T07:00:00Z",
          },
        ],
      });
    });
    const input = await quantity();
    const summary = screen.getByText("Lịch sử xác nhận");
    expect(
      screen.queryByRole("table", {
        name: "Lịch sử xác nhận và điều chỉnh",
        hidden: true,
      }),
    ).not.toBeInTheDocument();
    await userEvent.click(summary);
    expect(
      await screen.findByRole("table", {
        name: "Lịch sử xác nhận và điều chỉnh",
      }),
    ).toBeVisible();
    expect(screen.getByText("Tăng suất ăn")).toBeVisible();
    expect(summary.parentElement).not.toHaveTextContent(
      /b6500000-|private-|line-0|Phiên bản/,
    );
    expect(input).toBeDisabled();
    await userEvent.click(summary);
    await waitFor(() =>
      expect(
        screen.queryByRole("table", {
          name: "Lịch sử xác nhận và điều chỉnh",
          hidden: true,
        }),
      ).not.toBeInTheDocument(),
    );
  });
  it("requires a reason and a separate exact-quantity review before writing", async () => {
    const h = show("released", {}, (f) =>
      Object.assign(f.batch, createConfirmedNeedCorrectionFixture().batch),
    );
    h.save.mockResolvedValue(reviewFailure("UNREVIEWED_RESULT", "UNKNOWN"));
    const input = await quantity();
    expect(input).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Điều chỉnh nhu cầu đã phát hành" }),
    );
    expect(input).not.toBeDisabled();
    fireEvent.change(input, { target: { value: "110" } });
    const review = screen.getByRole("button", { name: "Xem lại điều chỉnh" });
    expect(review).toBeEnabled();
    fireEvent.click(review);
    await screen.findByRole("dialog", {
      name: "Xác nhận điều chỉnh nhu cầu đã phát hành",
    });
    expect(
      screen.getByRole("button", { name: "Lưu điều chỉnh" }),
    ).toBeDisabled();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Lý do điều chỉnh sau phát hành" }),
      { target: { value: "Bếp xác nhận tăng 10 kg" } },
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Xác nhận điều chỉnh nhu cầu đã phát hành",
    });
    expect(within(dialog).getByText("100")).toBeInTheDocument();
    expect(within(dialog).getByText("110")).toBeInTheDocument();
    expect(h.save).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Lưu điều chỉnh" }),
    );
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    expect(h.save.mock.calls[0]![0].contract_version).toBe("RMVP-05.v3");
    expect(h.save.mock.calls[0]![0].payload.lines).toHaveLength(1);
    expect(h.save.mock.calls[0]![0].payload.lines[0]?.reason_note).toBe(
      "Bếp xác nhận tăng 10 kg",
    );
  });
  it("keeps an unavailable correction action disabled on a released batch", async () => {
    show("released");
    await quantity();
    expect(
      screen.getByRole("button", { name: "Điều chỉnh nhu cầu đã phát hành" }),
    ).toBeDisabled();
  });
  it("re-exports a released batch with ordinary edits and import locked", async () => {
    const onExportShoppingList = vi.fn().mockResolvedValue(undefined);
    const h = show(
      "released",
      { onExportShoppingList, onImportShoppingList: vi.fn() },
      (f) => {
        f.batch.blockers = [
          { code: "CONFIRMED_NEED_BATCH_NOT_REVIEWABLE", message: "Released" },
        ];
      },
    );
    expect(await quantity()).toBeDisabled();
    openUtilities();
    expect(
      screen.getByRole("button", { name: "Nhập Phiếu đi chợ" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Xuất Phiếu đi chợ" }));
    await waitFor(() => expect(onExportShoppingList).toHaveBeenCalledOnce());
    expect(h.save).not.toHaveBeenCalled();
  });
});
async function editValid() {
  fireEvent.change(await quantity(), { target: { value: "12,5" } });
}
function enterReason() {
  fireEvent.change(
    screen.getByRole("textbox", { name: "Lý do chung (tùy chọn)" }),
    {
      target: { value: "Bếp yêu cầu" },
    },
  );
}
it("records one save reason for visible and filtered adjustments without changing their line notes", async () => {
  const h = show();
  await editValid();
  fireEvent.change(
    screen.getByRole("textbox", { name: "Số lượng xác nhận Thịt heo" }),
    { target: { value: "14" } },
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm" }), {
    target: { value: "gao" },
  });
  const dialog = await openSaveReview();
  expect(within(dialog).getAllByRole("textbox")).toHaveLength(1);
  expect(within(dialog).queryByRole("combobox")).toBeNull();
  expect(
    within(dialog).getByText("2 dòng điều chỉnh trong lần lưu này."),
  ).toBeVisible();
  enterReason();
  expect(h.save).not.toHaveBeenCalled();
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Lưu điều chỉnh" }),
  );
  await waitFor(() => expect(h.save).toHaveBeenCalledOnce());
  expect(h.save.mock.calls[0]![0].reason_note).toBe("Bếp yêu cầu");
  expect(h.save.mock.calls[0]![0].payload.lines).toEqual([
    expect.objectContaining({
      reason_code: "OPERATIONAL_QUANTITY_ADJUSTMENT",
      reason_note: null,
    }),
    expect.objectContaining({
      reason_code: "OPERATIONAL_QUANTITY_ADJUSTMENT",
      reason_note: null,
    }),
  ]);
});
describe("Confirmed Need Chakra operator surface", () => {
  it("distinguishes recipe-associated need and special orders from a final human quantity", async () => {
    show("normal", {}, (f) => {
      f.batch.lines[0]!.theoretical_quantity = "28";
      f.batch.lines[0]!.confirmed_quantity_after = "30";
      Object.assign(f.need.grouped_requirements[0]!, {
        total_theoretical_quantity: 28,
        recipe_derived_quantity: 20,
        pantry_direct_quantity: 8,
        source_breakdown: {
          recipe_derived_quantity: "20.000000",
          planning_supplement_quantity: "5.000000",
          recipe_associated_quantity: "25.000000",
          special_order_quantity: "1.400000",
          automatic_pantry_quantity: "1.600000",
          unclassified_direct_quantity: "0",
          total_theoretical_quantity: "28.000000",
        },
      });
      const original = f.needGenerationApi.getWorkbench.bind(
        f.needGenerationApi,
      );
      f.needGenerationApi.getWorkbench = async (...args) => {
        if (args[5]?.contribution_family)
          Object.assign(f.need.grouped_requirements[0]!.source_breakdown!, {
            recipe_derived_quantity: "0",
            recipe_associated_quantity: "5",
            total_theoretical_quantity: "8",
          });
        return original(...args);
      };
    });
    await quantity();
    openUtilities();
    fireEvent.click(
      screen.getByRole("button", { name: "Xem cách hình thành nhu cầu" }),
    );
    const evidence = within(
      await screen.findByRole("table", { name: "Cách hình thành nhu cầu" }),
    );
    expect(evidence.getByText("Từ công thức: 20 kg")).toBeVisible();
    expect(evidence.getByText("Bổ sung: 5 kg")).toBeVisible();
    expect(evidence.getByText("Công thức + Bổ sung: 25 kg")).toBeVisible();
    expect(evidence.getByText("Hàng đặt riêng thủ công: 1,4 kg")).toBeVisible();
    expect(evidence.getByText("Hàng đặt riêng tự động: 1,6 kg")).toBeVisible();
    expect(
      within(
        screen.getByRole("table", { name: "Cách hình thành nhu cầu" }),
      ).getByText("Nhu cầu lý thuyết: 28 kg"),
    ).toBeVisible();
    expect(evidence.getByText("Đã xác nhận: 30 kg")).toBeVisible();
    expect(evidence.queryByText("Bổ sung: 8 kg")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Nguồn đóng góp" }), {
      target: { value: "PANTRY_DIRECT" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Áp dụng chi tiết" }));
    expect(await screen.findByText("Tổng nguồn đã lọc: 8 kg")).toBeVisible();
    expect(
      within(
        screen.getByRole("table", { name: "Cách hình thành nhu cầu" }),
      ).getByText("Nhu cầu lý thuyết: 28 kg"),
    ).toBeVisible();
  });
  it("does not invent a purpose breakdown when old source reads lack it", async () => {
    show("normal", {}, (f) => {
      delete f.need.grouped_requirements[0]!.source_breakdown;
    });
    await quantity();
    openUtilities();
    fireEvent.click(
      screen.getByRole("button", { name: "Xem cách hình thành nhu cầu" }),
    );
    const evidence = within(
      await screen.findByRole("table", { name: "Cách hình thành nhu cầu" }),
    );
    expect(evidence.getByText("Chưa có phân tách nguồn.")).toBeVisible();
    expect(evidence.queryByText(/^Bổ sung:/)).not.toBeInTheDocument();
  });
  it("keeps date, recipient, Ingredient, Unit and the saved quantity with an edited line after sort", async () => {
    show();
    const input = await quantity();
    fireEvent.change(input, { target: { value: "12.500001" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Sắp xếp theo Nguyên liệu" }),
    );
    const row = input.closest("tr")!;
    expect(row).toHaveTextContent("07/09/2026");
    expect(row).toHaveTextContent("Trường Nguyễn Du");
    expect(row).toHaveTextContent("Gạo thơm");
    expect(row.querySelector('[data-field="saved"]')).toHaveTextContent(
      "10,25 kg",
    );
    expect(input).toHaveValue("12.500001");
    expect(input).toHaveAccessibleDescription(/Trường Nguyễn Du.*Gạo thơm/);
    expect(input).toHaveAccessibleDescription(/07\/09\/2026/);
  });
  it("reports local quantities and unknown Save recovery to the workspace", async () => {
    const report = vi.fn();
    show("normal", { onWorkspaceStatus: report }, (f) => {
      f.confirmedNeedApi.save = async () =>
        reviewFailure("UNREVIEWED_RESULT", "UNKNOWN");
    });
    await quantity();
    await waitFor(() =>
      expect(report).toHaveBeenLastCalledWith(
        expect.objectContaining({ unsaved: false, blocked: false }),
      ),
    );
    await editValid();
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ unsaved: true, blocked: false }),
    );
    await submitReviewed();
    await waitFor(() =>
      expect(report).toHaveBeenLastCalledWith(
        expect.objectContaining({ unsaved: true, blocked: true }),
      ),
    );
  });
  it("reveals a partially clipped authoring control at the nearest local horizontal edge", async () => {
    show();
    await editValid();
    const viewport = screen.getByRole("region", {
      name: "Bảng xác nhận nhu cầu",
    });
    const reason = await quantity();
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue({
      left: 10,
      right: 378,
    } as DOMRect);
    vi.spyOn(reason, "getBoundingClientRect").mockReturnValue({
      left: 320,
      right: 616,
    } as DOMRect);
    fireEvent.focus(reason);
    expect(viewport.scrollLeft).toBe(238);
    expect(viewport.scrollTop).toBe(0);
    vi.spyOn(reason, "getBoundingClientRect").mockReturnValue({
      left: 22,
      right: 318,
    } as DOMRect);
    fireEvent.focus(reason);
    expect(viewport.scrollLeft).toBe(238);
    vi.spyOn(reason, "getBoundingClientRect").mockReturnValue({
      left: -90,
      right: 206,
    } as DOMRect);
    fireEvent.focus(reason);
    expect(viewport.scrollLeft).toBe(138);
    const stickyIdentity = reason
      .closest("tr")!
      .querySelector<HTMLElement>('[data-field="identity"]')!;
    vi.spyOn(stickyIdentity, "getBoundingClientRect").mockReturnValue({
      left: 19,
      right: 239,
    } as DOMRect);
    vi.spyOn(reason, "getBoundingClientRect").mockReturnValue({
      left: 132,
      right: 258,
    } as DOMRect);
    viewport.scrollLeft = 238;
    fireEvent.focus(reason);
    expect(viewport.scrollLeft).toBe(131);
    expect(await quantity()).toHaveValue("12,5");
  });
  it("composes a School-first table with a sticky recipient identity and separate Ingredient", async () => {
    show();
    await quantity();

    const context = screen.getByRole("region", {
      name: "Ngữ cảnh xác nhận nhu cầu",
    });
    expect(context.parentElement).toHaveStyle({
      gridTemplateRows: "auto minmax(0, 1fr)",
    });
    expect(
      within(context).getByRole("heading", { level: 1 }),
    ).toHaveAccessibleDescription("Lập nhu cầu");
    expect(context).toHaveTextContent("Xác nhận nhu cầu");
    expect(
      within(context).getByLabelText(
        "Tóm tắt công việc: 07/09/2026 · Tất cả trường",
      ),
    ).toBeInTheDocument();

    const viewport = screen.getByRole("region", {
      name: "Bảng xác nhận nhu cầu",
    });
    expect(viewport).toHaveAttribute("tabindex", "0");
    expect(
      within(viewport).getByRole("table", { name: "Nhu cầu xác nhận" }),
    ).toHaveStyle({
      minWidth: "var(--atlas-layout-confirmed-need-table-min, 910px)",
      width: "100%",
      tableLayout: "fixed",
    });
    expect(within(viewport).getAllByRole("columnheader")).toHaveLength(6);
    expect(within(viewport).getAllByRole("columnheader")[3]).toHaveTextContent(
      "Đã lưu",
    );
    expect(
      within(viewport)
        .getAllByRole("columnheader")
        .slice(0, 2)
        .map((header) => header.textContent),
    ).toEqual(["Trường / nơi nhận", "Nguyên liệu"]);
    expect(
      within(viewport).getByRole("columnheader", {
        name: "Trường / nơi nhận",
      }),
    ).toHaveStyle({
      position: "sticky",
      left: "var(--atlas-layout-zero, 0)",
      background: "var(--atlas-colors-bg-table-header)",
      zIndex: "var(--atlas-layout-sticky-identity-header-z, 5)",
    });
    const firstRow = (await quantity()).closest("tr")!;
    expect(firstRow.querySelector('[data-field="identity"]')).toHaveStyle({
      position: "sticky",
      left: "var(--atlas-layout-zero, 0)",
      background: "var(--atlas-colors-bg-workbench)",
      zIndex: "var(--atlas-layout-sticky-identity-z, 2)",
    });
    expect(
      firstRow.querySelector('[data-field="ingredient"]'),
    ).toHaveTextContent("Gạo thơm");
    expect(
      within(firstRow.querySelector('[data-field="identity"]')!).queryByText(
        "Đã lưu",
      ),
    ).not.toBeInTheDocument();
  });

  it("deduplicates exact destinations and defaults to School then Ingredient order", async () => {
    show("normal", {}, (fixture) => {
      const [first, second, third] = fixture.batch.lines;
      Object.assign(first!, {
        school: {
          id: "school-b",
          name: "BÌNH MỸ - BÌNH DƯƠNG",
          display_order: 1,
        },
        delivery_location: {
          id: "location-b",
          name: "BINH MY - BINH DUONG",
        },
        ingredient: { id: "ingredient-c", name: "Cà rốt" },
      });
      Object.assign(second!, {
        school: { id: "school-a", name: "AN PHÚ (BD)", display_order: 2 },
        delivery_location: { id: "location-a2", name: "PHÂN HIỆU 2" },
        ingredient: { id: "ingredient-g", name: "Gạo thơm" },
      });
      Object.assign(third!, {
        school: { id: "school-a", name: "AN PHÚ (BD)", display_order: 2 },
        delivery_location: { id: "location-a", name: "AN PHÚ (BD)" },
        ingredient: { id: "ingredient-b", name: "Bí đỏ" },
      });
      fixture.batch.lines = [first!, second!, third!];
      fixture.batch.line_counts.total = 3;
      fixture.batch.line_counts.confirmed = 3;
      fixture.batch.pagination.total_lines = 3;
    });
    await screen.findByRole("table", { name: "Nhu cầu xác nhận" });

    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(
      rows.map((row) => {
        const cells = within(row).getAllByRole("cell");
        return `${cells[0]!.textContent}|${cells[1]!.textContent}`;
      }),
    ).toEqual([
      "BÌNH MỸ - BÌNH DƯƠNG07/09/2026BINH MY - BINH DUONG|Cà rốt",
      "AN PHÚ (BD)07/09/2026|Bí đỏ",
      "AN PHÚ (BD)07/09/2026PHÂN HIỆU 2|Gạo thơm",
    ]);
    expect(within(rows[1]!).getAllByText("AN PHÚ (BD)")).toHaveLength(1);
    expect(within(rows[2]!).getByText("PHÂN HIỆU 2")).toHaveAttribute(
      "data-row-secondary",
      "",
    );
    expect(within(rows[0]!).getByText("BINH MY - BINH DUONG")).toHaveAttribute(
      "data-row-secondary",
      "",
    );
  });

  it("keeps search and refresh immediate while compact filters disclose a truthful scope summary", async () => {
    show();
    await quantity();

    const compactSearch = screen.getByRole("textbox", { name: "Tìm kiếm" });
    expect(compactSearch).toBeEnabled();
    expect(compactSearch).toHaveStyle({
      minWidth: "var(--atlas-layout-zero, 0)",
      width: "var(--atlas-sizes-full)",
    });
    expect(
      compactSearch.closest('[data-scope="field"][data-part="root"]'),
    ).toHaveStyle({
      minWidth: "var(--atlas-layout-zero, 0)",
      width: "var(--atlas-sizes-full)",
    });
    expect(
      screen.getByRole("button", { name: "Làm mới dữ liệu" }),
    ).toBeEnabled();
    const disclosure = screen.getByRole("button", { name: "Bộ lọc" });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(disclosure).toHaveAttribute(
      "aria-controls",
      "confirmed-need-filters",
    );
    expect(screen.getByText("Tình trạng: Tất cả")).toBeInTheDocument();

    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    fireEvent.change(screen.getByRole("combobox", { name: "Tình trạng" }), {
      target: { value: "needs_review" },
    });
    fireEvent.click(disclosure);
    expect(screen.getByText(/Tình trạng: Cần rà soát/)).toBeInTheDocument();
  });

  it.each([390, 768])(
    "tabs from the expanded compact filter trigger into revealed controls at %ipx",
    async (width) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      });
      show();
      await quantity();

      const disclosure = screen.getByRole("button", { name: "Bộ lọc" });
      screen.getByRole("textbox", { name: "Tìm kiếm" }).focus();
      await userEvent.tab();
      expect(disclosure).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      expect(disclosure).toHaveAttribute("aria-expanded", "true");

      const filters = document.getElementById("confirmed-need-filters");
      expect(filters).toContainElement(document.activeElement as HTMLElement);
      while (filters?.contains(document.activeElement)) await userEvent.tab();
      expect(
        screen.getByRole("button", { name: "Làm mới dữ liệu" }),
      ).toHaveFocus();
    },
  );

  it.each([
    [390, "busy"],
    [768, "busy"],
    [390, "locked"],
    [768, "locked"],
  ] as const)(
    "keeps the %ipx onward path reversible when Confirmed Need is %s",
    async (width, state) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      });
      if (state === "busy") {
        show("normal", {}, (fixture) => {
          const initialRead = fixture.confirmedNeedApi.getReview;
          let reads = 0;
          fixture.confirmedNeedApi.getReview = (...args) => {
            reads += 1;
            return reads === 1
              ? initialRead(...args)
              : new Promise(() => undefined);
          };
        });
        await quantity();
        fireEvent.click(
          screen.getByRole("button", { name: "Làm mới dữ liệu" }),
        );
      } else {
        show("stale");
        await editValid();
        await submitReviewed();
        await screen.findByRole("button", {
          name: "Tải lại dữ liệu hiện tại",
        });
      }
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Làm mới dữ liệu" }),
        ).toBeDisabled(),
      );

      const disclosure = screen.getByRole("button", { name: "Bộ lọc" });
      fireEvent.click(disclosure);
      const status = screen.getByRole("combobox", { name: "Tình trạng" });
      status.focus();
      await userEvent.tab();
      expect(status).not.toHaveFocus();
      expect(
        document.getElementById("confirmed-need-filters"),
      ).not.toContainElement(document.activeElement as HTMLElement);
      await userEvent.tab({ shift: true });
      expect(disclosure).toHaveFocus();
    },
  );

  it.each([390, 768])(
    "exits loading compact filters when Refresh is disabled at %ipx and reverses to the trigger",
    async (width) => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: width,
      });
      show("loading");

      const disclosure = screen.getByRole("button", { name: "Bộ lọc" });
      fireEvent.click(disclosure);
      const status = screen.getByRole("combobox", { name: "Tình trạng" });
      status.focus();
      expect(
        screen.getByRole("button", { name: "Làm mới dữ liệu" }),
      ).toBeDisabled();
      await userEvent.tab();

      expect(status).not.toHaveFocus();
      expect(
        document.getElementById("confirmed-need-filters"),
      ).not.toContainElement(document.activeElement as HTMLElement);
      const onward = document.activeElement as HTMLElement;
      expect(
        disclosure.compareDocumentPosition(onward) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      await userEvent.tab({ shift: true });
      expect(disclosure).toHaveFocus();
    },
  );

  it("reports an unknown Station scope when the authoritative read fails", async () => {
    show("read_failure");

    const context = await screen.findByRole("region", {
      name: "Ngữ cảnh xác nhận nhu cầu",
    });
    await screen.findByRole("alert");
    expect(context).toHaveTextContent("Không xác định");
    expect(context).not.toHaveTextContent("0 trường");
  });

  it("keeps utilities secondary and exposes the persistent decision footer", async () => {
    show("normal", {
      onExportShoppingList: vi.fn().mockResolvedValue(undefined),
      onImportShoppingList: vi.fn().mockResolvedValue({
        drafts: {},
        changedLineIds: [],
      }),
    });
    await quantity();

    const utilities = screen.getByRole("group", {
      name: "Tiện ích nhu cầu xác nhận",
    });
    expect(
      within(utilities).getByRole("group", { name: "Ngày trong khoảng" }),
    ).toBeVisible();
    const disclosure = within(utilities).getByRole("button", {
      name: "Tiện ích",
    });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    const controls = document.getElementById(
      disclosure.getAttribute("aria-controls")!,
    );
    expect(controls).toContainElement(
      within(utilities).getByRole("button", {
        name: "Xuất Phiếu đi chợ",
        hidden: true,
      }),
    );
    disclosure.focus();
    await userEvent.keyboard("{Enter}");
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(
      within(utilities).getByRole("button", { name: "Xuất Phiếu đi chợ" }),
    ).toHaveAttribute("data-atlas-action-priority", "tertiary");
    expect(
      within(utilities).getByRole("button", {
        name: "Xem cách hình thành nhu cầu",
      }),
    ).toHaveAttribute("data-atlas-action-priority", "tertiary");

    const footer = screen.getByRole("group", {
      name: "Thao tác xác nhận nhu cầu",
    });
    expect(footer).toHaveAttribute("data-atlas-persistent-actions", "true");
    expect(
      within(footer).getByRole("button", { name: "Tiếp tục phân bổ NCC" }),
    ).toHaveAttribute("data-atlas-action-priority", "primary");
    await userEvent.keyboard("{Enter}");
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(disclosure).toHaveFocus();
  });

  it("styles a valid adjustment as a decision and only invalid input as danger", async () => {
    show();
    const input = await quantity();

    expect(input.closest('[data-field="confirmation"]')).toHaveAttribute(
      "data-adjustment-state",
      "unchanged",
    );

    await editValid();
    expect(
      screen.getByRole("region", { name: "Bảng xác nhận nhu cầu" }),
    ).toHaveStyle({ maxHeight: "var(--atlas-sizes-full)" });
    expect(input.closest('[data-field="confirmation"]')).toHaveAttribute(
      "data-adjustment-state",
      "valid",
    );
    expect(input.closest('[data-field="confirmation"]')).toHaveStyle({
      background: "var(--atlas-colors-bg-selected)",
    });
    expect(screen.getByRole("button", { name: "Lưu" })).toHaveAttribute(
      "data-atlas-action-priority",
      "primary",
    );
    expect(
      screen.getByRole("button", { name: "Tiếp tục phân bổ NCC" }),
    ).toHaveAttribute("data-atlas-action-priority", "secondary");

    fireEvent.change(input, { target: { value: "10,123" } });
    expect(input.closest('[data-field="confirmation"]')).toHaveAttribute(
      "data-adjustment-state",
      "invalid",
    );
    expect(input.closest('[data-field="confirmation"]')).toHaveStyle({
      background: "var(--atlas-colors-bg-danger)",
    });
  });

  it("provides certified review evidence without rendering historical identities as current rows", () => {
    const fixture = createConfirmedNeedReviewFixture(
      "certified_shape" as ConfirmedReviewScenario,
    ) as ReturnType<typeof createConfirmedNeedReviewFixture> & {
      reviewEvidence: {
        currentDecisionCount: number;
        proposalAcceptanceCount: number;
        adjustedLineId: string;
        retainedHistoricalIdentities: Array<{
          confirmedNeedLineId: string;
          decisionId: string;
          exactQuantity: string;
        }>;
      };
    };

    expect(fixture.batch.lines).toHaveLength(248);
    expect(fixture.reviewEvidence.currentDecisionCount).toBe(248);
    expect(
      fixture.batch.lines.filter((line) => line.current_decision_id !== null),
    ).toHaveLength(248);
    expect(fixture.reviewEvidence.proposalAcceptanceCount).toBe(247);
    expect(
      fixture.batch.lines.filter(
        (line) => line.current_decision_kind === "PROPOSAL_ACCEPTED",
      ),
    ).toHaveLength(247);
    expect(
      fixture.batch.lines.filter(
        (line) => line.current_decision_kind === "OPERATIONAL_ADJUSTMENT",
      ),
    ).toHaveLength(1);
    expect(fixture.reviewEvidence.adjustedLineId).toBe(
      fixture.batch.lines[247]!.confirmed_need_line_id,
    );
    expect(fixture.reviewEvidence.retainedHistoricalIdentities).toHaveLength(
      249,
    );
    expect(
      fixture.batch.lines.some(
        (line) =>
          line.confirmed_need_line_id ===
          fixture.reviewEvidence.retainedHistoricalIdentities[248]!
            .confirmedNeedLineId,
      ),
    ).toBe(false);
    expect(
      fixture.reviewEvidence.retainedHistoricalIdentities[248]!.exactQuantity,
    ).toBe("10.123456");
    expect(
      fixture.batch.lines.some((line) => line.controlled_unit.code === "Quả"),
    ).toBe(true);
    expect(fixture.batch.lines[0]!.ingredient.name.length).toBeGreaterThan(60);
    expect(
      fixture.reviewEvidence.retainedHistoricalIdentities.some(
        ({ confirmedNeedLineId, decisionId }) =>
          /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(confirmedNeedLineId) ||
          /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(decisionId),
      ),
    ).toBe(false);
  });

  it("exposes authoritative stable line identity across controlled rerenders", async () => {
    show();
    const input = await quantity();
    expect(input.closest("tr")).toHaveAttribute(
      "data-confirmed-need-line-id",
      "line-0",
    );
    fireEvent.change(input, { target: { value: "12,5" } });
    expect((await quantity()).closest("tr")).toHaveAttribute(
      "data-confirmed-need-line-id",
      "line-0",
    );
    expect(await quantity()).toBeEnabled();
  });
  it("imports Phiếu đi chợ changes into local drafts and leaves Save as the sole write", async () => {
    const onExportShoppingList = vi.fn().mockResolvedValue(undefined);
    const onImportShoppingList = vi
      .fn()
      .mockImplementation(
        async (
          _file,
          _workbench,
          drafts: Parameters<
            NonNullable<ConfirmedNeedWorkbenchProps["onImportShoppingList"]>
          >[2],
        ) => ({
          drafts: {
            ...drafts,
            "line-0": {
              ...drafts["line-0"]!,
              exact_quantity: "12,5",
              quantity_entered: true,
              reason_code: "OPERATIONAL_QUANTITY_ADJUSTMENT",
            },
          },
          changedLineIds: ["line-0"],
        }),
      );
    const h = show("normal", {
      onExportShoppingList,
      onImportShoppingList,
    });
    await quantity();

    openUtilities();
    fireEvent.click(screen.getByRole("button", { name: "Xuất Phiếu đi chợ" }));
    await waitFor(() => expect(onExportShoppingList).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText("Nhập Phiếu đi chợ .xlsx"), {
      target: {
        files: [
          new File([new Uint8Array([1, 2, 3])], "shopping-list.xlsx", {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          }),
        ],
      },
    });

    expect(
      await screen.findByText("Đã nhập 1 thay đổi vào bản nháp."),
    ).toBeVisible();
    expect(await quantity()).toHaveValue("12,5");
    expect(h.save).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Lưu" })).toBeEnabled();
    await openSaveReview();
    expect(
      screen.getByRole("textbox", { name: "Lý do chung (tùy chọn)" }),
    ).toHaveValue("");
    await backToEditing();
    expect(
      screen.getByRole("button", { name: "Xuất Phiếu đi chợ" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Nhập Phiếu đi chợ" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "Hãy lưu thay đổi trước khi xuất hoặc nhập Phiếu đi chợ. Nếu muốn bỏ thay đổi, hãy tải lại dữ liệu.",
      ),
    ).toBeVisible();
    await editValid();
    expect(screen.getByRole("button", { name: "Lưu" })).toBeEnabled();
    expect(h.save).not.toHaveBeenCalled();
  });
  it("displays an exact cent delta beyond binary floating-point precision", async () => {
    const h = show();
    await quantity();
    h.f.batch.lines[0]!.confirmed_quantity_after = "99999999999999.980000";
    h.f.batch.lines[0]!.proposed_confirmed_quantity = "99999999999999.980000";
    h.f.batch.lines[0]!.effective_policy!.planning_step = "0.010000";
    fireEvent.click(screen.getByRole("button", { name: "Làm mới dữ liệu" }));
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "Số lượng xác nhận Gạo thơm" }),
      ).toHaveValue("99999999999999.98"),
    );
    fireEvent.change(await quantity(), {
      target: { value: "99999999999999,99" },
    });
    expect(screen.getByRole("cell", { name: "+0,01 kg" })).toBeVisible();
  });
  it("pages Need detail through bounded backend reads and applies school/ingredient filters explicitly", async () => {
    const h = show();
    await quantity();
    h.f.need.pagination.has_more = true;
    h.f.need.pagination.total_groups = 26;
    openUtilities();
    fireEvent.click(
      screen.getByRole("button", { name: "Xem cách hình thành nhu cầu" }),
    );
    await screen.findByRole("table", { name: "Cách hình thành nhu cầu" });
    fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));
    await waitFor(() => expect(h.detail).toHaveBeenCalledTimes(2));
    expect(h.detail.mock.calls[1]!.slice(6, 8)).toEqual([25, 25]);
    await screen.findByRole("table", { name: "Cách hình thành nhu cầu" });
    fireEvent.change(
      screen.getByRole("combobox", { name: "Trường chi tiết" }),
      { target: { value: "school-0" } },
    );
    fireEvent.change(
      screen.getByRole("combobox", { name: "Nguyên liệu chi tiết" }),
      { target: { value: "ingredient-0" } },
    );
    expect(h.detail).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Áp dụng chi tiết" }));
    await waitFor(() => expect(h.detail).toHaveBeenCalledTimes(3));
    expect(h.detail.mock.calls[2]![5]).toMatchObject({
      service_date: reviewDate,
      school_id: "school-0",
      ingredient_id: "ingredient-0",
    });
    expect(h.detail.mock.calls[2]![6]).toBe(0);
  });
  it.each([
    ["no_demand", "Không có nhu cầu cần lập cho ngày này."],
    ["blocked", "Cần lưu sĩ số trước khi tạo nhu cầu."],
  ] as const)(
    "shows compact %s state without an empty table",
    async (scenario, message) => {
      show(scenario);
      expect(await screen.findByText(message)).toBeVisible();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    },
  );
  it.each([
    ["not_generated", "Tạo nhu cầu"],
    ["outdated", "Cập nhật nhu cầu"],
  ] as const)(
    "opens generated Confirmed Need directly from %s",
    async (scenario, label) => {
      show(scenario);
      fireEvent.click(await screen.findByRole("button", { name: label }));
      expect(
        await screen.findByRole("table", { name: "Nhu cầu xác nhận" }),
      ).toBeVisible();
      expect(screen.queryByText("Mở xác nhận")).not.toBeInTheDocument();
    },
  );
  it.each([
    ["not_generated", "Tạo nhu cầu"],
    ["outdated", "Cập nhật nhu cầu"],
  ] as const)(
    "explains a missing recipe and rechecks without resubmitting from %s",
    async (scenario, label) => {
      const { f } = show(scenario, {}, (fixture) => {
        vi.spyOn(fixture.needGenerationApi, "execute").mockResolvedValueOnce({
          kind: "backend_error",
          error: {
            success: false,
            error_code: "NEED_GENERATION_HAS_BLOCKERS",
            safe_message:
              "Resolve blocking issues through corrected source evidence before validation.",
            write_certainty: "NO_COMMITTED_CHANGE",
            retryable: false,
            blocking_references: [
              {
                issue_code: "MISSING_ELIGIBLE_RECIPE",
                need_generation_issue_id: "private-reference",
              },
            ],
          },
        });
      });
      fireEvent.click(await screen.findByRole("button", { name: label }));
      expect(
        await screen.findByText(/chưa có công thức áp dụng/i),
      ).toBeVisible();
      expect(
        screen.queryByText(
          /Dữ liệu đã sẵn sàng|Đã kiểm tra dữ liệu đầu vào|Dữ liệu nguồn đã thay đổi|private-reference|MISSING_ELIGIBLE_RECIPE|Resolve blocking/,
        ),
      ).toBeNull();
      expect(screen.queryByRole("button", { name: label })).toBeNull();
      fireEvent.click(
        screen.getByRole("button", { name: "Tải lại dữ liệu hiện tại" }),
      );
      expect(await screen.findByRole("button", { name: label })).toBeEnabled();
      expect(screen.queryByText(/chưa có công thức áp dụng/i)).toBeNull();
      expect(f.needGenerationApi.execute).toHaveBeenCalledTimes(1);
    },
  );
  it("has one h1, quiet summary, semantic table and no technical identifiers", async () => {
    show();
    await quantity();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Xác nhận nhu cầu",
    );
    expect(screen.getAllByRole("columnheader")).toHaveLength(6);
    expect(document.body.textContent).not.toMatch(
      /batch-current|line-0|revision-0|decision-0|DRAFT_REVIEW/,
    );
    expect(screen.getByText(/6 dòng/)).toBeVisible();
  });
  it.each([
    [true, "Rau nêm làm tròn lên theo nấc 0,1 kg"],
    [false, "Làm tròn lên theo bước nguyên liệu:"],
  ] as const)(
    "explains the current rounding step for herb membership %s",
    async (herb, message) => {
      show("needs_review", {}, (fixture) => {
        Object.assign(fixture.batch.lines[0]!, {
          proposal_rounding_step: "0.100000",
          proposal_whole_round_from: "2.000000",
          proposal_is_kilogram: true,
          proposal_herb_ceiling: herb,
        });
      });
      await quantity();
      openUtilities();
      fireEvent.click(
        screen.getByRole("button", { name: "Xem cách hình thành nhu cầu" }),
      );
      const evidence = await screen.findByRole("table", {
        name: "Cách hình thành nhu cầu",
      });
      expect(evidence).toHaveTextContent(message);
      expect(evidence).not.toHaveTextContent("đến số nguyên gần nhất");
    },
  );
  it("keeps the primary table on proposal and human confirmation while moving raw and step evidence to progressive detail", async () => {
    show("needs_review", {}, (fixture) => {
      Object.assign(fixture.batch.lines[0]!, {
        theoretical_quantity: "0.025500",
        proposed_confirmed_quantity: "0.100000",
        proposal_rounding_step: "0.100000",
        proposal_whole_round_from: "2.000000",
        proposal_is_kilogram: true,
      });
      fixture.batch.lines[0]!.effective_policy!.planning_step = "0.010000";
      Object.assign(fixture.need.grouped_requirements[0]!, {
        total_theoretical_quantity: 0.0255,
        recipe_derived_quantity: 0.0255,
        pantry_direct_quantity: 0,
        source_breakdown: {
          recipe_derived_quantity: "0.025500",
          planning_supplement_quantity: "0",
          recipe_associated_quantity: "0.025500",
          special_order_quantity: "0",
          unclassified_direct_quantity: "0",
          total_theoretical_quantity: "0.025500",
        },
      });
    });
    const input = await quantity();
    const row = input.closest("tr")!;
    expect(row.querySelector('[data-field="saved"]')).toHaveTextContent(
      "Chưa lưu",
    );
    expect(
      screen.queryByRole("columnheader", { name: "Nhu cầu tính" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Đề xuất vận hành" }),
    ).toBeVisible();
    expect(
      screen.getByRole("columnheader", { name: "Số lượng xác nhận" }),
    ).toBeVisible();
    expect(row.querySelector('[data-field="raw-requirement"]')).toBeNull();
    expect(
      row.querySelector('[data-field="operational-proposal"]'),
    ).toHaveTextContent("0,1");
    expect(row).not.toHaveTextContent("Làm tròn:");
    expect(row).not.toHaveTextContent("Bước xác nhận:");
    expect(input).toHaveValue("0.1");
    openUtilities();
    fireEvent.click(
      screen.getByRole("button", { name: "Xem cách hình thành nhu cầu" }),
    );
    const evidence = await screen.findByRole("table", {
      name: "Cách hình thành nhu cầu",
    });
    expect(evidence).toHaveTextContent("Từ 2 kg sau bước trên");
    expect(evidence).toHaveTextContent(
      "Dưới 2 kg, làm tròn đến một chữ số thập phân.",
    );
    const persistentActions = screen.getByRole("group", {
      name: "Thao tác xác nhận nhu cầu",
    });
    expect(
      evidence.compareDocumentPosition(persistentActions) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Cách hình thành nhu cầu",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("region", {
        name: "Bằng chứng hình thành nhu cầu",
      }),
    ).toHaveAttribute("tabindex", "0");
    const evidenceRow = within(evidence).getByText("Gạo thơm").closest("tr")!;
    expect(evidenceRow).toHaveTextContent("Từ công thức: 0,0255 kg");
    expect(evidenceRow).toHaveTextContent("Bổ sung: 0 kg");
    expect(evidenceRow).toHaveTextContent("0,0255 kg");
    expect(evidenceRow).toHaveTextContent("0,1 kg");
    expect(evidenceRow).toHaveTextContent("0,01 kg");
  });
  it("fails closed when Need detail cannot distinguish two customers with the exposed detail identity", async () => {
    show("normal", {}, (fixture) => {
      const group = fixture.need.grouped_requirements[0]!;
      fixture.need.grouped_requirements.push({
        ...group,
        customer_id: "customer-other",
      });
      fixture.need.pagination.total_groups = 2;
    });
    await quantity();
    openUtilities();
    fireEvent.click(
      screen.getByRole("button", { name: "Xem cách hình thành nhu cầu" }),
    );
    const evidence = await screen.findByRole("table", {
      name: "Cách hình thành nhu cầu",
    });
    for (const ingredient of within(evidence).getAllByRole("button", {
      name: "Xem chi tiết Gạo thơm",
    }))
      expect(ingredient).toBeDisabled();
    expect(
      within(evidence).getAllByText(
        "Không đối chiếu được đầy đủ bằng chứng của dòng nhu cầu hiện tại.",
      ),
    ).toHaveLength(2);
  });
  it("does not classify a fresh six-place proposal as historical", async () => {
    show("needs_review", {}, (fixture) => {
      fixture.batch.lines[0]!.proposed_confirmed_quantity = "10.123456";
      fixture.batch.lines[0]!.effective_policy!.planning_step = "0.000001";
    });
    expect(await quantity()).toHaveValue("10.123456");
    expect(await quantity()).not.toHaveAttribute("readonly");
    expect(await quantity()).toBeEnabled();
  });
  it("keeps a fresh exact proposal acceptance quiet while preserving its required first Save", async () => {
    const h = show("needs_review");
    const input = await quantity();
    const row = input.closest("tr")!;
    expect(within(row).queryByRole("combobox")).toBeNull();
    expect(
      within(row).queryByRole("combobox", { name: "Lý do Gạo thơm" }),
    ).not.toBeInTheDocument();
    expect(
      within(row).queryByRole("textbox", { name: "Lý do chung (tùy chọn)" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lưu" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(h.save).toHaveBeenCalledOnce());
  });
  it("links invalid quantity to its error and disables Save/Continue", async () => {
    show();
    const input = await quantity();
    fireEvent.change(input, { target: { value: "10,123" } });
    expect(input).toHaveAttribute("aria-invalid", "true");
    const descriptions = input
      .getAttribute("aria-describedby")!
      .split(/\s+/)
      .map((id) => document.getElementById(id));
    expect(descriptions).toHaveLength(2);
    descriptions.forEach((description) =>
      expect(description).toBeInTheDocument(),
    );
    expect(descriptions[1]!.textContent).toBe(
      "Số lượng xác nhận phải theo bước 0,25 kg.",
    );
    expect(input).toHaveAccessibleDescription(
      /Trường Nguyễn Du.*Gạo thơm.*Số lượng xác nhận phải theo bước 0,25 kg\.$/,
    );
    expect(screen.getByRole("button", { name: "Lưu" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Tiếp tục phân bổ NCC" }),
    ).toBeDisabled();
  });
  it("renders historical six-place authority read-only without rounding", async () => {
    show("historical");
    expect(await quantity()).toHaveValue("10,123456");
    expect(await quantity()).toHaveAttribute("readonly");
  });
  it("saves valid changes and adopts the returned value", async () => {
    const h = show();
    await editValid();
    await openSaveReview();
    enterReason();
    fireEvent.click(screen.getByRole("button", { name: "Lưu điều chỉnh" }));
    expect(await screen.findByText("Đã lưu thay đổi.")).toBeVisible();
    expect(await quantity()).toHaveValue("12.5");
    expect(screen.getByText(/1 đã điều chỉnh/)).toBeVisible();
    const row = (await quantity()).closest("tr")!;
    expect(h.save.mock.calls[0]![0].reason_note).toBe("Bếp yêu cầu");
    expect(row.querySelector('[data-field="delta"]')).toHaveTextContent(
      "+2,25 kg",
    );
    expect(h.f.batch.lines[0]!.confirmed_quantity_after).toBe("10.250000");
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(await h.save.mock.results[0]!.value).toMatchObject({
      kind: "success",
      response: {
        authoritative_readback: {
          line_counts: { adjusted: 1 },
          lines: expect.arrayContaining([
            expect.objectContaining({
              confirmed_quantity_after: "12.500000",
              current_decision_kind: "OPERATIONAL_ADJUSTMENT",
              decision_history: expect.arrayContaining([
                expect.objectContaining({
                  decision_kind: "OPERATIONAL_ADJUSTMENT",
                  confirmed_quantity_after: "12.500000",
                  reason_code: "OPERATIONAL_QUANTITY_ADJUSTMENT",
                  reason_note: null,
                }),
              ]),
            }),
          ]),
        },
      },
    });
  });
  it("protects refresh through one dialog, preserving draft on cancel", async () => {
    show();
    fireEvent.change(await quantity(), { target: { value: "12,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Làm mới dữ liệu" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "Có thay đổi chưa lưu. Bỏ thay đổi và tiếp tục?",
    );
    fireEvent.click(screen.getByRole("button", { name: "Tiếp tục chỉnh sửa" }));
    expect(await quantity()).toHaveValue("12,5");
    fireEvent.click(screen.getByRole("button", { name: "Làm mới dữ liệu" }));
    fireEvent.click(await screen.findByRole("button", { name: "Bỏ thay đổi" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(await quantity()).toHaveValue("10.25");
  });
  it("uses the same dirty dialog for committed School Apply", async () => {
    show();
    fireEvent.change(await quantity(), { target: { value: "12,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Bộ lọc" }));
    fireEvent.click(screen.getByRole("button", { name: "Tất cả trường" }));
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Trường Nguyễn Du" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Áp dụng" }));
    expect(
      await screen.findByRole("dialog", {
        name: "Có thay đổi chưa lưu. Bỏ thay đổi và tiếp tục?",
      }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Tiếp tục chỉnh sửa" }));
    expect(await quantity()).toHaveValue("12,5");
  });
  it("reveals the hidden quantity blocking Save and focuses it without losing the draft", async () => {
    show();
    fireEvent.change(await quantity(), { target: { value: "10,11" } });
    const search = screen.getByRole("textbox", { name: "Tìm kiếm" });
    fireEvent.change(search, { target: { value: "thit" } });
    expect(screen.getByText(/1 dòng sai số lượng đang bị ẩn/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Lưu" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Đến dòng lỗi" }));
    const field = await quantity();
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveValue("10,11");
    expect(search).toHaveValue("");
    fireEvent.change(field, { target: { value: "12,5" } });
    expect(screen.getByRole("button", { name: "Lưu" })).toBeEnabled();
  });
  it("shows hidden changes while search stays local", async () => {
    show();
    fireEvent.change(await quantity(), { target: { value: "12,5" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm" }), {
      target: { value: "thit" },
    });
    expect(
      screen.getByText("Có 1 thay đổi chưa lưu ngoài bộ lọc hiện tại."),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("retains exact draft and reason through table panning, sorting and local filtering", async () => {
    show();
    await editValid();
    await openSaveReview();
    enterReason();
    await backToEditing();
    const viewport = screen.getByRole("region", {
      name: "Bảng xác nhận nhu cầu",
    });
    viewport.scrollLeft = 400;
    fireEvent.scroll(viewport);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Sắp xếp theo Trường / nơi nhận",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Sắp xếp theo Nguyên liệu" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Sắp xếp theo Đề xuất vận hành" }),
    );
    expect(await quantity()).toHaveValue("12,5");
    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm" }), {
      target: { value: "thit" },
    });
    expect(
      screen.getByText("Có 1 thay đổi chưa lưu ngoài bộ lọc hiện tại."),
    ).toBeVisible();
    await openSaveReview();
    expect(
      screen.queryByRole("combobox", { name: "Lý do Gạo thơm" }),
    ).toBeNull();
    expect(
      screen.getByRole("textbox", { name: "Lý do chung (tùy chọn)" }),
    ).toHaveValue("Bếp yêu cầu");
    await backToEditing();
    fireEvent.change(screen.getByRole("textbox", { name: "Tìm kiếm" }), {
      target: { value: "" },
    });
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Chỉ hiển thị thay đổi chưa lưu" }),
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole("textbox", { name: /^Số lượng xác nhận/ }),
      ).toHaveLength(1),
    );
    expect(await quantity()).toHaveValue("12,5");
  });
  it.each(["stale", "unknown", "recovery_failed"] as const)(
    "exposes accessible %s recovery and locks writes",
    async (scenario) => {
      show(scenario);
      await editValid();
      await submitReviewed();
      const recovery = await screen.findByRole("button", {
        name:
          scenario === "stale"
            ? "Tải lại dữ liệu hiện tại"
            : "Tải lại để xác nhận",
      });
      expect(
        screen.getByRole("button", { name: "Tiếp tục phân bổ NCC" }),
      ).toBeDisabled();
      fireEvent.click(recovery);
      await screen.findByRole("dialog", {
        name: "Có thay đổi chưa lưu. Bỏ thay đổi và tiếp tục?",
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Tiếp tục chỉnh sửa" }),
      );
      expect(await quantity()).toHaveValue("12,5");
      expect(
        screen.getByRole("button", { name: "Tiếp tục phân bổ NCC" }),
      ).toBeDisabled();
      fireEvent.click(recovery);
      fireEvent.click(
        await screen.findByRole("button", { name: "Bỏ thay đổi" }),
      );
      if (scenario === "recovery_failed") {
        expect(
          await screen.findByText(
            "Không thể thực hiện yêu cầu. Hãy tải lại dữ liệu.",
          ),
        ).toBeVisible();
        expect(
          screen.getByRole("button", { name: "Tải lại để xác nhận" }),
        ).toBeVisible();
      } else
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Tiếp tục phân bổ NCC" }),
          ).toBeEnabled(),
        );
    },
  );
  it("released authority is read-only but navigates directly without a dialog", async () => {
    const h = show("released");
    expect(await quantity()).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Lưu" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Tiếp tục phân bổ NCC" }),
    );
    expect(h.navigate).toHaveBeenCalledWith(
      { start: reviewDate, end: reviewDate },
      [],
    );
    expect(h.navigate).toHaveBeenCalledTimes(1);
    expect(h.save).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("loads grouped Need only on disclosure with exact date and backend page bounds", async () => {
    const h = show();
    await quantity();
    expect(h.detail).not.toHaveBeenCalled();
    openUtilities();
    fireEvent.click(
      screen.getByRole("button", { name: "Xem cách hình thành nhu cầu" }),
    );
    expect(
      await screen.findByRole("table", { name: "Cách hình thành nhu cầu" }),
    ).toBeVisible();
    expect(h.detail).toHaveBeenCalledWith(
      "operator",
      expect.any(String),
      reviewDate,
      reviewDate,
      "run-current",
      {
        service_date: reviewDate,
        school_id: null,
        ingredient_id: null,
        contribution_family: null,
      },
      0,
      25,
      null,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Nguồn đóng góp" }), {
      target: { value: "PANTRY_DIRECT" },
    });
    expect(h.detail).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Áp dụng chi tiết" }));
    await waitFor(() => expect(h.detail).toHaveBeenCalledTimes(2));
    expect(h.detail.mock.calls[1]![5].contribution_family).toBe(
      "PANTRY_DIRECT",
    );
    fireEvent.click(
      within(
        screen.getByRole("table", { name: "Cách hình thành nhu cầu" }),
      ).getByRole("button", { name: "Xem chi tiết Gạo thơm" }),
    );
    expect(await screen.findByText(/Cơm trắng/)).toBeVisible();
    expect(screen.getByText(/Bổ sung suất ăn/)).toBeVisible();
    expect(document.body.textContent).not.toContain("atomic-private");
  });
});

it("keeps the initiating action loading and disabled while a long generation is pending", async () => {
  let finish!: () => void;
  let calls = 0;
  show("not_generated", {}, (f) => {
    const execute = f.needGenerationApi.execute.bind(f.needGenerationApi);
    f.needGenerationApi.execute = async (request) => {
      calls++;
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return execute(request);
    };
  });
  const button = await screen.findByRole("button", { name: "Tạo nhu cầu" });
  vi.useFakeTimers();
  try {
    fireEvent.click(button);
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(calls).toBe(1);
    expect(screen.queryByText(/Đang xử lý…/)).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByText(/Đang xử lý…/)).toBeVisible();
    expect(screen.getByText("Đã xử lý 2 giây")).toBeVisible();
    await act(async () => {
      finish();
    });
    expect(screen.getByText("✓ Hoàn tất")).toBeVisible();
    expect(screen.getByText(/6 dòng nhu cầu đã sẵn sàng/)).toBeVisible();
    expect(calls).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

it("retains Update Need continuity counts in the authoritative completion feedback", async () => {
  show("outdated");
  fireEvent.click(
    await screen.findByRole("button", { name: "Cập nhật nhu cầu" }),
  );
  await screen.findByText("✓ Hoàn tất");
  expect(screen.getByText(/5 xác nhận được giữ nguyên/)).toBeVisible();
});
