import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AtlasVNextProvider } from "../AtlasVNextProvider";
import { DishRecipeWorkbench } from "./DishRecipeWorkbench";
import {
  createRecipeReviewFixture,
  type RecipeScenario,
} from "./recipeReviewFixtures";
afterEach(cleanup);
async function setup(
  scenario: RecipeScenario = "DISH_ACTIVE_EDITABLE",
  configure?: (fixture: ReturnType<typeof createRecipeReviewFixture>) => void,
  onOpenChangeOrders?: () => void,
) {
  const fixture = createRecipeReviewFixture(scenario);
  configure?.(fixture);
  render(
    <AtlasVNextProvider>
      <DishRecipeWorkbench
        authSubject="operator"
        api={fixture.api}
        initialDate="2026-09-12"
        onOpenChangeOrders={onOpenChangeOrders}
      />
    </AtlasVNextProvider>,
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Tạo món mới" })).toBeEnabled(),
  );
  return fixture;
}
async function select(action = "Sửa") {
  fireEvent.click(
    await screen.findByRole("button", {
      name: `${action} công thức Canh bí đỏ thịt bằm`,
    }),
  );
  await screen.findByRole("heading", { name: "Công thức gốc" });
}
describe("Công thức operator workbench", () => {
  it("does not present an unavailable initial catalogue as zero dishes or a successful empty result", async () => {
    const fixture = createRecipeReviewFixture("DISH_ACTIVE_EDITABLE");
    fixture.api.getWorkbench = async () => ({
      kind: "transport_error",
      diagnostic: { code: "NETWORK_FAILURE", safeMessage: "Offline." },
    });
    render(
      <AtlasVNextProvider>
        <DishRecipeWorkbench authSubject="operator" api={fixture.api} />
      </AtlasVNextProvider>,
    );
    expect(
      await screen.findByText(
        "Không tải được công thức đã lưu. Hãy tải lại trước khi tiếp tục.",
      ),
    ).toBeVisible();
    expect(screen.queryByText("0 món")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Chưa có món. Tạo món mới để bắt đầu."),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tạo món mới" })).toBeDisabled();
  });
  it("keeps search, import, creation and count immediate while secondary filters use a focused disclosure", async () => {
    await setup();

    expect(screen.getByLabelText("Tìm món")).toBeEnabled();
    expect(screen.getByRole("button", { name: "Nhập từ Excel" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Tạo món mới" })).toBeEnabled();
    expect(screen.getByText("12 món")).toBeInTheDocument();
    expect(screen.getByText("12 món · 12/09/2026")).toBeVisible();
    expect(screen.getByRole("cell", { name: "Nháp" })).toBeVisible();
    expect(screen.getByRole("cell", { name: "Ngừng dùng" })).toBeVisible();

    const disclosure = screen.getByRole("button", { name: "Bộ lọc" });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(disclosure).toHaveAttribute("aria-controls", "recipe-filters");
    expect(
      screen.getByText("Trạng thái: Tất cả · Loại món: Tất cả"),
    ).toBeInTheDocument();

    fireEvent.click(disclosure);
    await waitFor(() =>
      expect(screen.getByLabelText("Trạng thái")).toHaveFocus(),
    );
    fireEvent.change(screen.getByLabelText("Trạng thái"), {
      target: { value: "INACTIVE" },
    });
    fireEvent.click(disclosure);

    expect(
      screen.getByText("Trạng thái: Ngừng dùng · Loại món: Tất cả"),
    ).toBeInTheDocument();
  });
  it("adds the Ingredient purchase Unit instead of the first active Unit and saves exact readback", async () => {
    const f = await setup("DISH_ACTIVE_EDITABLE", ({ data }) => {
      Object.assign(data.ingredients[3], {
        purchase_unit_id: "litre",
        purchase_unit_name: "Lít",
      });
      data.units.push({
        unit_id: "litre",
        unit_code: "litre",
        unit_name: "Lít",
        unit_status: "ACTIVE",
      });
    });
    expect(
      within(screen.getByRole("table", { name: "Danh mục món" }))
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Món", "Loại món", "Trạng thái", "Công thức", "Thao tác"]);
    await select();
    expect(
      within(screen.getByRole("table", { name: "Công thức gốc" }))
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Nguyên liệu", "Định lượng", "Đơn vị", "Ghi chú", "Thao tác"]);
    fireEvent.change(screen.getByLabelText("Tìm nguyên liệu để thêm"), {
      target: { value: "Cà rốt" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Thêm Cà rốt" }));
    const row = screen.getByLabelText("Định lượng Cà rốt").closest("tr")!;
    expect(within(row).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(row).getByText("Lít")).toBeVisible();
    const save = vi.spyOn(f.api, "saveRecipe");
    fireEvent.click(screen.getByRole("button", { name: "Xem thay đổi" }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu công thức" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0].payload.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ingredient_id: "ingredient-3",
          unit_id: "litre",
        }),
      ]),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Định lượng Cà rốt")).toHaveValue("1"),
    );
    expect(
      within(
        screen.getByLabelText("Định lượng Cà rốt").closest("tr")!,
      ).getByText("Lít"),
    ).toBeVisible();
  });
  it.each(["missing", "inactive"])(
    "blocks saving an added Ingredient with %s purchase Unit",
    async (state) => {
      const f = await setup("DISH_ACTIVE_EDITABLE", ({ data }) => {
        Object.assign(data.ingredients[3], {
          purchase_unit_id: state === "missing" ? null : "old-unit",
          purchase_unit_name: state === "missing" ? null : "Đơn vị cũ",
        });
      });
      await select();
      const save = vi.spyOn(f.api, "saveRecipe");
      fireEvent.change(screen.getByLabelText("Tìm nguyên liệu để thêm"), {
        target: { value: "Cà rốt" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Thêm Cà rốt" }));
      expect(
        screen.getByText(/Nguyên liệu chưa có đơn vị mua đang dùng/),
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Xem thay đổi" }),
      ).toBeDisabled();
      expect(save).not.toHaveBeenCalled();
    },
  );
  it("preserves a historical stored Unit and blocks mismatched normal authoring", async () => {
    await setup("DISH_ACTIVE_EDITABLE", ({ data }) => {
      Object.assign(data.ingredients[0], {
        purchase_unit_id: "litre",
        purchase_unit_name: "Lít",
      });
      data.units.push({
        unit_id: "litre",
        unit_code: "litre",
        unit_name: "Lít",
        unit_status: "ACTIVE",
      });
    });
    await select();
    const row = screen.getByLabelText("Định lượng Bí đỏ").closest("tr")!;
    expect(within(row).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(row).getByText("Kilôgam")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Định lượng Bí đỏ"), {
      target: { value: "2" },
    });
    expect(
      screen.getByText(/Đơn vị đã lưu khác đơn vị mua hiện tại/),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Xem thay đổi" })).toBeDisabled();
  });
  it("shows pending catalogue loading instead of a false empty result", async () => {
    const fixture = createRecipeReviewFixture("DISH_ACTIVE_EDITABLE");
    fixture.api.getWorkbench = async () => new Promise(() => {});
    render(
      <AtlasVNextProvider>
        <DishRecipeWorkbench authSubject="operator" api={fixture.api} />
      </AtlasVNextProvider>,
    );
    expect(await screen.findByText("Đang tải danh mục món…")).toBeVisible();
    expect(
      screen.queryByText("Chưa có món. Tạo món mới để bắt đầu."),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tạo món mới" })).toBeDisabled();
  });
  it("surfaces latest-version lock state and catalogue action before selection", async () => {
    await setup("DISH_ACTIVE_LOCKED", (fixture) => {
      fixture.data.recipe_versions[0]!.recipe_version_status = "LOCKED";
    });
    const row = screen
      .getByText("Canh bí đỏ thịt bằm", { exact: true })
      .closest("tr")!;
    expect(within(row).getByText("Công thức gốc đã khóa")).toBeVisible();
    expect(within(row).getByText("Chỉnh qua Lệnh điều chỉnh")).toBeVisible();
    expect(
      within(row).getByRole("button", { name: /Xem công thức/ }),
    ).toHaveTextContent("Xem công thức");
  });

  it("keeps editable catalogue actions when only a historical predecessor was locked", async () => {
    await setup("DISH_ACTIVE_EDITABLE", (fixture) => {
      const current = fixture.data.recipe_versions[0]!;
      current.recipe_version_status = "LOCKED";
      fixture.data.recipe_versions.push({
        ...structuredClone(current),
        recipe_version_id: "newer-editable-version",
        version_number: current.version_number + 1,
        recipe_version_status: "RELEASED_FOR_PLANNING",
      });
    });
    const row = screen
      .getByText("Canh bí đỏ thịt bằm", { exact: true })
      .closest("tr")!;
    expect(
      within(row).queryByText("Công thức gốc đã khóa"),
    ).not.toBeInTheDocument();
    expect(
      within(row).getByRole("button", { name: /Sửa công thức/ }),
    ).toHaveTextContent("Sửa công thức");
  });
  it("keeps the selected mobile workplane and dirty draft when closing is cancelled", async () => {
    await setup();
    await select();
    fireEvent.change(screen.getByLabelText("Định lượng Bí đỏ"), {
      target: { value: "2,25" },
    });
    expect(
      screen.queryByRole("table", { name: "Danh mục món" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Đóng công thức" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Tiếp tục chỉnh sửa" }),
    );
    await waitFor(() => expect(dialog).toHaveAttribute("data-state", "closed"));
    // jsdom does not run the CSS exit animation; deliver its native completion.
    fireEvent(dialog, new Event("animationcancel", { bubbles: true }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("Không gian công thức")).toBeVisible();
    expect(screen.getByLabelText("Định lượng Bí đỏ")).toHaveValue("2,25");
  });
  it("replaces the catalogue with the selected mobile workplane and restores it on close", async () => {
    await setup();
    const columns = () =>
      within(screen.getByRole("table", { name: "Danh mục món" }))
        .getAllByRole("columnheader", { hidden: true })
        .map((h) => h.textContent);
    expect(columns()).toEqual([
      "Món",
      "Loại món",
      "Trạng thái",
      "Công thức",
      "Thao tác",
    ]);
    expect(
      screen.queryByLabelText("Không gian công thức"),
    ).not.toBeInTheDocument();
    await select();
    expect(
      screen.queryByRole("table", { name: "Danh mục món" }),
    ).not.toBeInTheDocument();
    screen
      .getAllByText("12 món")
      .forEach((count) => expect(count).not.toBeVisible());
    expect(screen.getByLabelText("Không gian công thức")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Đóng công thức" }));
    expect(columns()).toEqual([
      "Món",
      "Loại món",
      "Trạng thái",
      "Công thức",
      "Thao tác",
    ]);
  });
  it.each(["DISH_ACTIVE_EDITABLE", "DISH_INACTIVE"] as const)(
    "keeps %s status factual without promoting lifecycle actions",
    async (scenario) => {
      await setup(scenario);
      await select();
      const workspace = within(screen.getByLabelText("Không gian công thức"));
      expect(
        workspace.getByText(
          scenario === "DISH_INACTIVE" ? "Ngừng dùng" : "Đang dùng",
          { exact: true },
        ),
      ).toBeInTheDocument();
      expect(
        workspace.getByText("Món canh", { exact: true }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /^(Ngừng dùng|Kích hoạt)$/ }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", {
          name: /Lệnh điều chỉnh|Tạo bản nháp|Xác thực|Duyệt|Đưa vào sử dụng/,
        }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    },
  );
  it("keeps matching effective facts quiet while editing an unsaved base draft", async () => {
    await setup();
    await select();
    expect(
      screen.getByText("Đang trùng với công thức gốc"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("table", { name: "Công thức hiệu lực" }),
    ).not.toBeVisible();
    fireEvent.change(screen.getByLabelText("Định lượng Bí đỏ"), {
      target: { value: "40" },
    });
    expect(
      screen.getByText("Đang trùng với công thức gốc"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Công thức hiệu lực có thay đổi so với công thức gốc"),
    ).not.toBeInTheDocument();
    const base = screen.getByRole("heading", { name: "Công thức gốc" });
    const effective = screen.getByRole("heading", {
      name: "Công thức hiệu lực",
    });
    expect(
      base.compareDocumentPosition(effective) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
  it("preserves the original review comparison after successful Save loses readback", async () => {
    await setup("SAVE_SUCCESS_READBACK_FAILURE");
    await select();
    fireEvent.change(screen.getByLabelText("Số suất áp dụng cho định lượng"), {
      target: { value: "120" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Xem thay đổi" }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu công thức" }));
    await screen.findByRole("button", { name: "Tải lại để xác nhận" });
    expect(screen.getByText("Số suất: 80 → 120")).toBeInTheDocument();
  });
  it("renders one h1, derived labels, local filters and hidden technical identities", async () => {
    const f = await setup();
    const read = vi.spyOn(f.api, "getWorkbench");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Công thức",
    );
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByText(/hidden-/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Tìm món"), {
      target: { value: "thit heo kho" },
    });
    expect(
      screen.getAllByRole("button", { name: /^Sửa công thức / }),
    ).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Trạng thái"), {
      target: { value: "INACTIVE" },
    });
    expect(
      screen.queryByRole("button", { name: /^Sửa công thức / }),
    ).not.toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
  });
  it("opens the selected workplane accessibly and restores row focus on close", async () => {
    await setup();
    await select();
    expect(screen.getByLabelText("Không gian công thức")).toHaveFocus();
    expect(
      screen.getByRole("heading", { name: "Công thức hiệu lực" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Loại công thức")).toHaveTextContent(
      "Khối nhỏ",
    );
    fireEvent.click(screen.getByRole("button", { name: "Đóng công thức" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Sửa công thức Canh bí đỏ thịt bằm",
        }),
      ).toHaveFocus(),
    );
  });
  it("shows searchable active Ingredient add, validates quantity/basis and protects removal as a local draft", async () => {
    const f = await setup();
    await select();
    const write = vi.spyOn(f.api, "saveRecipe");
    fireEvent.change(screen.getByLabelText("Tìm nguyên liệu để thêm"), {
      target: { value: "hanh la" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Thêm Hành lá" }));
    fireEvent.change(screen.getByLabelText("Định lượng Hành lá"), {
      target: { value: "0" },
    });
    expect(screen.getByLabelText("Định lượng Hành lá")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(
      screen.getByLabelText("Định lượng Hành lá"),
    ).toHaveAccessibleDescription(
      "Canh bí đỏ thịt bằm · Hành lá 12/09/2026 · Công thức gốc · Khối nhỏ · Kilôgam Nhập định lượng hợp lệ.",
    );
    expect(screen.getByRole("button", { name: "Xem thay đổi" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Định lượng Hành lá"), {
      target: { value: "0,5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Xóa dòng Bí đỏ" }));
    expect(write).not.toHaveBeenCalled();
    expect(screen.getByText("Đang chỉnh sửa · chưa lưu")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Xem thay đổi" }));
    expect(
      screen.getByRole("heading", { name: "Xem thay đổi" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lưu công thức" })).toBeEnabled();
  });
  it("requires dirty confirmation and cancel preserves the exact quantity draft", async () => {
    await setup();
    await select();
    expect(
      screen.getByLabelText("Định lượng Bí đỏ"),
    ).toHaveAccessibleDescription(/Bí đỏ/);
    fireEvent.change(screen.getByLabelText("Định lượng Bí đỏ"), {
      target: { value: "2,25" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sửa thông tin món" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Có thay đổi chưa lưu");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Tiếp tục chỉnh sửa" }),
    );
    await waitFor(() => expect(dialog).toHaveAttribute("data-state", "closed"));
    // jsdom does not run the CSS exit animation; deliver its native completion.
    fireEvent(dialog, new Event("animationcancel", { bubbles: true }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("Định lượng Bí đỏ")).toHaveValue("2,25");
  });
  it("locked base is read-only with future correction guidance and no lifecycle Recipe controls", async () => {
    const openChangeOrders = vi.fn();
    await setup(
      "DISH_ACTIVE_LOCKED",
      (fixture) => {
        fixture.data.recipe_versions[0]!.recipe_version_status = "LOCKED";
      },
      openChangeOrders,
    );
    await select("Xem");
    expect(
      screen.getByText(
        "Công thức này đã được sử dụng trong vận hành. Công thức gốc chỉ đọc; thay đổi tiếp theo được thực hiện bằng Lệnh điều chỉnh.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Định lượng Bí đỏ")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: /Lưu công thức|Tạo bản nháp|Xác thực|Duyệt|Đưa vào sử dụng|kế nhiệm/,
      }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Tạo lệnh điều chỉnh" }),
    );
    expect(openChangeOrders).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("table", { name: "Công thức hiệu lực" }),
    ).toBeInTheDocument();
  });
  it("does not widen locked peer navigation beyond backend-advertised actions", async () => {
    const openChangeOrders = vi.fn();
    await setup("RECIPE_OPERATIONALLY_LOCKED", undefined, openChangeOrders);
    await select("Xem");

    expect(
      screen.queryByRole("button", { name: "Tạo lệnh điều chỉnh" }),
    ).not.toBeInTheDocument();
    expect(openChangeOrders).not.toHaveBeenCalled();
  });
  it("displays authoritative effective differences", async () => {
    await setup("RECIPE_EFFECTIVE_DIFFERS_FROM_BASE");
    await select();
    expect(
      screen.getByText("Công thức hiệu lực có thay đổi so với công thức gốc"),
    ).toBeInTheDocument();
    expect(
      within(
        screen.getByRole("table", { name: "Công thức hiệu lực" }),
      ).getByText("Cà rốt"),
    ).toBeInTheDocument();
    expect(
      within(
        screen.getByRole("table", { name: "Công thức hiệu lực" }),
      ).getByText("19"),
    ).toBeInTheDocument();
    const input = screen.getByLabelText("Định lượng Bí đỏ");
    expect(input).toHaveValue("22.5");
    fireEvent.change(input, { target: { value: "22,5" } });
    expect(
      screen.queryByText("Đang chỉnh sửa · chưa lưu"),
    ).not.toBeInTheDocument();
  });
  it("empty catalogue permits business-only Create with no technical fields", async () => {
    await setup("EMPTY_CATALOG");
    fireEvent.click(screen.getByRole("button", { name: "Tạo món mới" }));
    expect(screen.getByRole("button", { name: "Tạo món" })).toBeDisabled();
    expect(
      screen.queryByLabelText(/Mã món|display_order|requires_need_generation/),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Tên món"), {
      target: { value: "Món mới" },
    });
    fireEvent.change(screen.getByLabelText("Loại món của món"), {
      target: { value: "type-0" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Tạo món" }));
    await screen.findByRole("heading", { name: "Công thức gốc" });
    expect(
      screen.queryByRole("button", { name: /Tạo công thức cho/ }),
    ).not.toBeInTheDocument();
  });
  it("keeps copy and import secondary dialogs, never top-level jobs", async () => {
    await setup();
    await select();
    fireEvent.click(screen.getByRole("button", { name: "Sao chép công thức" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "Lý do sao chép",
    );
    expect(
      screen.getByRole("button", { name: "Xác nhận sao chép" }),
    ).toBeDisabled();
  });
});
