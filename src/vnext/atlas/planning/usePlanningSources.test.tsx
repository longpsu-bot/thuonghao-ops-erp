import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePlanningSources, type PlanningJob } from "./usePlanningSources";
import { createPlanningStoryFixture } from "./planningStoryFixtures";
import {
  createPlanningReviewFixture,
  reviewWeek,
  success,
  unknown,
  stale,
  safeImpact,
  menuPreview,
  attendancePreview,
} from "./planningReviewFixtures";
afterEach(cleanup);
function addValidPantryDraft(result: {
  current: ReturnType<typeof usePlanningSources>;
}) {
  act(() => result.current.addPantryRow("school-0"));
  act(() =>
    result.current.editPantryRow(0, {
      ingredient_id: "ingredient-1",
      requested_quantity: "1",
    }),
  );
}
async function setup() {
  const fixture = createPlanningReviewFixture();
  const props = {
    ...fixture,
    authSubject: "operator",
    initialWeek: reviewWeek,
  };
  const hook = renderHook(() => usePlanningSources(props));
  await waitFor(() => expect(hook.result.current.data).not.toBeNull());
  return { ...hook, fixture };
}
describe("Planning source safety", () => {
  it("retains a manual draft while reviewing a weekly rule and its released date correction", async () => {
    const { result, fixture } = await setup();
    const impact = {
      service_date: reviewWeek,
      operator_message: "Nhu cầu ngày giao đã phát hành.",
      correction_policy: "PLANNING_RELEASE_CORRECTION_REQUIRED",
      chains: [
        {
          need_generation_run_id: "run",
          need_generation_run_version: 5,
          confirmed_need_batch_id: "batch",
          confirmed_need_batch_version: 3,
        },
      ],
    };
    vi.spyOn(fixture.pantryApi, "saveWeeklyRule").mockResolvedValue({
      kind: "backend_error",
      error: {
        success: false,
        error_code: "PLANNING_RELEASE_CORRECTION_REQUIRED",
        safe_message: "",
        blocking_references: [impact],
      },
    });
    const prepare = vi.spyOn(fixture.pantryApi, "prepareCorrection");
    act(() => result.current.transition({ job: "pantry" }));
    addValidPantryDraft(result);
    const manual = structuredClone(result.current.pantryRows);
    act(() => result.current.transition({ weeklyRules: true }));
    await waitFor(() =>
      expect(result.current.weekly.data?.rules).toHaveLength(1),
    );
    expect(result.current.pending).toBeNull();
    act(() =>
      result.current.weekly.start(
        "school-0",
        result.current.weekly.data!.rules[0],
        true,
      ),
    );
    await act(() => result.current.weekly.preview());
    await act(() => result.current.weekly.save());
    expect(result.current.weekly.impacts).toEqual([impact]);
    expect(prepare).not.toHaveBeenCalled();
    await act(() => result.current.weekly.prepareCorrection());
    expect(prepare).toHaveBeenCalledWith(
      "operator",
      expect.any(String),
      impact.chains[0],
      expect.any(String),
    );
    act(() => result.current.weekly.cancel());
    act(() => result.current.transition({ weeklyRules: false }));
    expect(result.current.pantryRows).toEqual(manual);
    expect(result.current.dirty).toBe(true);
  });
  it("reviews an exact weekly rate, saves only its rule and rereads the independent source", async () => {
    const { result, fixture } = await setup();
    const saveManual = vi.spyOn(fixture.pantryApi, "saveCompleted");
    const saveRule = vi.spyOn(fixture.pantryApi, "saveWeeklyRule");
    act(() => result.current.transition({ job: "pantry", weeklyRules: true }));
    await waitFor(() =>
      expect(result.current.weekly.data?.rules).toHaveLength(1),
    );
    act(() =>
      result.current.weekly.start(
        "school-0",
        result.current.weekly.data!.rules[0],
      ),
    );
    act(() => result.current.weekly.edit({ rate: "0,400001" }));
    act(() => result.current.transition({ week: "2026-09-14" }));
    expect(result.current.pending?.week).toBe("2026-09-14");
    act(() => result.current.cancelTransition());
    await act(() => result.current.weekly.preview());
    expect(result.current.weekly.reviewed?.projection?.total_quantity).toBe(
      "0.400001",
    );
    await act(() => result.current.weekly.save());
    expect(saveRule).toHaveBeenCalledWith("operator", 1, {
      week_start: reviewWeek,
      school_id: "school-0",
      ingredient_id: "ingredient-1",
      quantity_per_day: "0.400001",
      enabled: true,
      expected_unit_id: "unit-1",
      expected_menu_token: "review-menu",
    });
    const updated = result.current.weekly.data!.rules[0];
    expect(updated.quantity_per_day).toBe("0.400001");
    act(() => result.current.weekly.start("school-0", updated, true));
    await act(() => result.current.weekly.preview());
    await act(() => result.current.weekly.save());
    expect(saveRule).toHaveBeenLastCalledWith(
      "operator",
      2,
      expect.objectContaining({ enabled: false }),
    );
    expect(result.current.weekly.data?.rules[0].enabled).toBe(false);
    expect(saveManual).not.toHaveBeenCalled();
  });
  it.each([
    [stale, false],
    [unknown, true],
  ] as const)(
    "requires readback following a rejected or uncertain weekly save",
    async (response, uncertain) => {
      const { result, fixture } = await setup();
      const saveRule = vi
        .spyOn(fixture.pantryApi, "saveWeeklyRule")
        .mockResolvedValue(response);
      act(() =>
        result.current.transition({ job: "pantry", weeklyRules: true }),
      );
      await waitFor(() =>
        expect(result.current.weekly.data?.rules).toHaveLength(1),
      );
      act(() =>
        result.current.weekly.start(
          "school-0",
          result.current.weekly.data!.rules[0],
          true,
        ),
      );
      await act(() => result.current.weekly.preview());
      await act(() => result.current.weekly.save());
      expect(result.current.weekly.uncertain).toBe(uncertain);
      expect(result.current.weekly.canEdit).toBe(false);
      expect(result.current.weekly.reviewed).toBeNull();
      await act(() => result.current.weekly.recover());
      expect(saveRule).toHaveBeenCalledOnce();
      expect(result.current.weekly.canEdit).toBe(true);
      expect(result.current.weekly.draft).toBeNull();
    },
  );
  it("keeps read-only rule data visible and blocks authorship without backend capability", async () => {
    const { result, fixture } = await setup();
    vi.spyOn(fixture.pantryApi, "weeklyRules").mockResolvedValue(
      success({ rules: [], menu_token: "token", can_manage: false }),
    );
    act(() => result.current.transition({ job: "pantry", weeklyRules: true }));
    await waitFor(() => expect(result.current.weekly.data).toBeTruthy());
    act(() => result.current.weekly.start("school-0"));
    expect(result.current.weekly.draft).toBeNull();
    expect(result.current.weekly.canEdit).toBe(false);
  });
  it("keeps a weekly rule editable and identifies a rejected device timestamp", async () => {
    const { result, fixture } = await setup();
    vi.spyOn(fixture.pantryApi, "saveWeeklyRule").mockResolvedValue({
      kind: "backend_error",
      error: {
        success: false,
        error_code: "VALIDATION_FAILED",
        safe_message: "The Pantry command envelope is invalid.",
        field_errors: [{ field: "requested_at" }],
      },
    });
    act(() => result.current.transition({ job: "pantry", weeklyRules: true }));
    await waitFor(() => expect(result.current.weekly.canEdit).toBe(true));
    act(() => result.current.weekly.start("school-0"));
    act(() =>
      result.current.weekly.edit({ ingredient_id: "ingredient-1", rate: "1" }),
    );
    await act(() => result.current.weekly.preview());
    await act(() => result.current.weekly.save());
    expect(result.current.weekly.error).toMatch(/Thời gian trên thiết bị/);
    expect(result.current.weekly.draft?.rate).toBe("1");
    expect(result.current.weekly.canEdit).toBe(true);
  });
  it.each([
    ["WEEKLY_SHEET_MISSING", /Kiểm tra.*tuần/],
    ["CAPABILITY_DENIED", /Liên hệ.*quyền/],
    ["CONNECTOR_UNAVAILABLE", /Thử lại/],
    ["CONNECTOR_TIMEOUT", /Thử.*lại/],
    ["GOOGLE_CREDENTIAL_MISSING", /Liên hệ.*quản trị/],
  ] as const)(
    "shows actionable Vietnamese recovery for %s without Preview or Save",
    async (code, action) => {
      const { result, fixture } = await setup();
      const preview = vi.spyOn(fixture.api, "previewMenu");
      const save = vi.spyOn(fixture.api, "saveCompletedMenu");
      const rows = structuredClone(result.current.menuRows);
      fixture.api.syncMenuFromGoogle = vi.fn(async () => ({
        kind: "backend_error" as const,
        error: {
          success: false as const,
          error_code: code,
          safe_message: "private upstream detail",
        },
      }));
      await act(() => result.current.syncGoogle("google-1"));
      expect(result.current.outcome).toMatch(action);
      expect(result.current.outcome).toContain("Dữ liệu chưa được lưu");
      expect(result.current.outcome).not.toContain("private upstream");
      expect(result.current.menuRows).toEqual(rows);
      expect(result.current.busy).toBe(false);
      expect(result.current.syncing).toBe(false);
      expect(fixture.api.syncMenuFromGoogle).toHaveBeenCalledOnce();
      expect(preview).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
    },
  );

  it("allows an explicit successful sync after a temporary source outage", async () => {
    const { result, fixture } = await setup();
    const fetch = fixture.api.syncMenuFromGoogle;
    const save = vi.spyOn(fixture.api, "saveCompletedMenu");
    fixture.api.syncMenuFromGoogle = async () => ({
      kind: "backend_error" as const,
      error: {
        success: false as const,
        error_code: "CONNECTOR_UNAVAILABLE",
        safe_message: "unavailable",
      },
    });
    await act(() => result.current.syncGoogle("google-1"));
    expect(result.current.outcome).toContain("Thử lại");
    expect(save).not.toHaveBeenCalled();
    fixture.api.syncMenuFromGoogle = fetch;
    await act(() => result.current.syncGoogle("google-1"));
    expect(save).toHaveBeenCalledOnce();
    expect(result.current.recoveryKind).toBeNull();
    expect(result.current.busy).toBe(false);
  });
  it("B1 inherits a source once and preserves same-Ingredient sources through Save/readback and deletion", async () => {
    const { result, fixture } = await setup();
    fixture.pantry.purposes = [
      {
        ...fixture.pantry.purposes[0],
        purpose_code: "planning_identified_supplement",
        note_rule: "OPTIONAL",
      },
      {
        ...fixture.pantry.purposes[0],
        pantry_need_purpose_id: "purpose-2",
        purpose_code: "school_requested_supplement",
        note_rule: "OPTIONAL",
      },
    ];
    act(() => result.current.transition({ job: "pantry" }));
    act(() => result.current.transition({ refresh: true }));
    await waitFor(() =>
      expect(result.current.pantryData?.purposes).toHaveLength(2),
    );
    await waitFor(() => expect(result.current.canEdit).toBe(true));
    act(() => result.current.addPantryRow("school-0", "purpose-1"));
    act(() => result.current.addPantryRow("school-0", "purpose-2"));
    act(() => result.current.addPantryRow("school-0", "spoofed-purpose"));
    expect(
      result.current.pantryRows.map((row) => row.pantry_need_purpose_id),
    ).toEqual(["purpose-1", "purpose-2"]);
    act(() =>
      result.current.editPantryRow(0, {
        ingredient_id: "ingredient-1",
        requested_quantity: "5",
        source_request_reference: "planning-request",
      }),
    );
    act(() =>
      result.current.editPantryRow(1, {
        ingredient_id: "ingredient-1",
        requested_quantity: "3",
        source_request_reference: "school-request",
      }),
    );
    const authored = structuredClone(result.current.pantryRows);
    await act(() => result.current.previewChanges());
    await act(() => result.current.save());
    expect(result.current.pantryRows).toEqual(authored);
    act(() => result.current.editPantryRow(1, { requested_quantity: "4" }));
    expect(result.current.pantryRows[0]).toEqual(authored[0]);
    act(() => result.current.removePantryRow(1));
    expect(result.current.pantryRows).toEqual([authored[0]]);
  });
  it("orders the School catalogue independently of incoming payload order", async () => {
    const fixture = createPlanningReviewFixture();
    fixture.planning.schools.reverse();
    const { result } = renderHook(() =>
      usePlanningSources({
        ...fixture,
        authSubject: "operator",
        initialWeek: reviewWeek,
      }),
    );
    await waitFor(() => expect(result.current.data).not.toBeNull());
    expect(result.current.schools.map((s) => s.school_id)).toEqual(
      Array.from({ length: 33 }, (_, i) => `school-${i}`),
    );
    expect(fixture.planning.schools[0].school_id).toBe("school-32");
  });
  it("keeps inactive Schools out of the Weekly Menu catalogue and scope without removing saved source rows", async () => {
    const fixture = createPlanningReviewFixture();
    const { result } = renderHook(() =>
      usePlanningSources({
        ...fixture,
        authSubject: "operator",
        initialWeek: reviewWeek,
        ownerJob: "menu",
      }),
    );
    await waitFor(() => expect(result.current.data).not.toBeNull());
    act(() => result.current.transition({ schoolIds: ["school-1"] }));
    expect(result.current.schoolIds).toEqual(["school-1"]);
    const rowsBefore = result.current.menuRows;
    const refreshed = structuredClone(fixture.planning);
    refreshed.schools[1].school_status = "INACTIVE";
    fixture.api.getWorkbench = vi
      .fn()
      .mockResolvedValue(success({ workbench: refreshed }));
    act(() => result.current.transition({ refresh: true }));
    await waitFor(() =>
      expect(result.current.data?.schools[1].school_status).toBe("INACTIVE"),
    );
    expect(
      result.current.schools.some((school) => school.school_id === "school-1"),
    ).toBe(false);
    await waitFor(() => expect(result.current.schoolIds).toEqual([]));
    expect(result.current.menuRows).toEqual(rowsBefore);
    expect(result.current.data?.schools).toHaveLength(33);
    expect(result.current.dirty).toBe(false);
  });
  it("keeps a fixed source owner on its own job without discarding its draft", async () => {
    const fixture = createPlanningReviewFixture();
    const { result, rerender } = renderHook(
      ({ ownerJob }) =>
        usePlanningSources({
          ...fixture,
          authSubject: "operator",
          initialWeek: reviewWeek,
          initialJob: "menu",
          ownerJob,
        }),
      { initialProps: { ownerJob: "attendance" as PlanningJob } },
    );
    await waitFor(() => expect(result.current.canEdit).toBe(true));
    expect(result.current.job).toBe("attendance");
    act(() => result.current.editAttendance(0, "student_portions", "123"));
    act(() => result.current.transition({ job: "pantry" }));
    expect(result.current.job).toBe("attendance");
    expect(result.current.pending).toBeNull();
    expect(result.current.attendanceRows[0].student_portions).toBe("123");
    expect(result.current.dirty).toBe(true);
    rerender({ ownerJob: "pantry" });
    expect(result.current.job).toBe("attendance");
    act(() => result.current.transition({ job: "pantry" }));
    expect(result.current.pending).toBeNull();
  });
  it("preserves invalid Menu cells through cancelled context/close changes and discards only on confirmation", async () => {
    const { result, fixture } = await setup();
    fixture.api.syncMenuFromGoogle = async () =>
      success({
        source: { source_name: "Google", sheet_name: "Tuần" },
        rows: [
          ["Tên trường", "Ngày", "Món mặn", "Món canh"],
          ["TH001", reviewWeek, "Món sai", "CANH2"],
          ["TH001", reviewWeek, "MAN1", "Canh sai"],
          ["Trường lạ", "31/02/2026", "MAN1", ""],
        ],
      });
    const preview = vi.spyOn(fixture.api, "previewMenu");
    const save = vi.spyOn(fixture.api, "saveCompletedMenu");
    await act(() => result.current.syncGoogle("google-1"));
    const rows = result.current.menuRows;
    const issues = result.current.menuSyncIssues;
    expect(issues.map((issue) => issue.code)).toEqual([
      "UNKNOWN_DISH",
      "UNKNOWN_DISH",
      "UNKNOWN_SCHOOL",
      "INVALID_SERVICE_DATE",
    ]);
    expect(preview).not.toHaveBeenCalled();
    const exit = vi.fn();
    act(() => result.current.requestExit(exit));
    expect(exit).not.toHaveBeenCalled();
    expect(result.current.pending?.exit).toBe(exit);
    act(() => result.current.cancelTransition());
    for (const next of [
      { week: "2026-09-14" },
      { date: "2026-09-08" },
      { schoolIds: ["school-1"] },
    ]) {
      act(() => result.current.transition(next));
      expect(result.current.pending).toEqual(next);
      act(() => result.current.cancelTransition());
      expect(result.current.menuRows).toEqual(rows);
      expect(result.current.menuSyncIssues).toEqual(issues);
      expect(result.current.dirty).toBe(true);
    }
    act(() => result.current.transition({ date: "2026-09-08" }));
    act(() => result.current.discardTransition());
    expect(result.current.date).toBe("2026-09-08");
    expect(result.current.dirty).toBe(false);
    expect(result.current.menuSyncIssues).toEqual([]);
    expect(result.current.menuRows).toEqual(
      fixture.planning.weekly_menu!.lines,
    );
    expect(save).not.toHaveBeenCalled();
  });
  it.each(["UNKNOWN_DISH", "AMBIGUOUS_DISH"])(
    "stops %s source identities before Preview and Save",
    async (code) => {
      const { result, fixture } = await setup();
      const name = "Món chưa rõ";
      if (code === "AMBIGUOUS_DISH")
        fixture.planning.dishes.push(
          ...["dup-1", "dup-2"].map((dish_id) => ({
            ...fixture.planning.dishes[0],
            dish_id,
            dish_code: dish_id,
            dish_name: name,
          })),
        );
      fixture.api.syncMenuFromGoogle = async () =>
        success({
          source: { source_name: "Google", sheet_name: "Tuần" },
          rows: [
            ["Tên trường", "Ngày", "Món mặn"],
            ["TH001", reviewWeek, name],
          ],
        });
      const preview = vi.spyOn(fixture.api, "previewMenu");
      const save = vi.spyOn(fixture.api, "saveCompletedMenu");
      await act(() => result.current.syncGoogle("google-1"));
      expect(preview).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(result.current.menuSyncIssues[0]).toMatchObject({
        code,
        source_value: name,
        menu_slot_name: "Món mặn",
        source_row_number: 4,
      });
      expect(result.current.menuNotification).toBeNull();
      expect(result.current.menuRows[0].dish_id).toBe(
        "unresolved:dish:món chưa rõ",
      );
      expect(result.current.dirty).toBe(true);
      expect(result.current.canEdit).toBe(true);
    },
  );
  it("retains valid neighbors and blocks programmatic review, Save and correction until a corrected resync", async () => {
    const { result, fixture } = await setup();
    const validSource = fixture.api.syncMenuFromGoogle;
    fixture.api.syncMenuFromGoogle = async () =>
      success({
        source: { source_name: "Google", sheet_name: "Tuần" },
        rows: [
          ["Tên trường", "Ngày", "Món mặn", "Món canh"],
          ["TH001", reviewWeek, "Món sai", "CANH2"],
        ],
      });
    const before = structuredClone(fixture.planning.weekly_menu);
    const preview = vi.spyOn(fixture.api, "previewMenu");
    const save = vi.spyOn(fixture.api, "saveCompletedMenu");
    const prepare = vi.spyOn(fixture.api, "prepareCorrection");
    await act(() => result.current.syncGoogle("google-1"));
    expect(result.current.menuRows.map((row) => row.dish_id)).toEqual([
      "unresolved:dish:món sai",
      "dish-2",
    ]);
    expect(result.current.menuSource.name).toBe("Google / Tuần");
    expect(result.current.dirty).toBe(true);
    expect(result.current.data?.weekly_menu).toEqual(before);
    await act(() => result.current.previewChanges());
    await act(() => result.current.save());
    await act(() =>
      result.current.prepareCorrection({
        need_generation_run_id: "unapproved-chain",
      } as never),
    );
    expect(preview).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    for (const next of [
      { job: "attendance" },
      { week: "2026-09-14" },
      { refresh: true },
    ]) {
      act(() => result.current.transition(next));
      expect(result.current.pending).toEqual(next);
      act(() => result.current.cancelTransition());
      expect(result.current.dirty).toBe(true);
    }
    fixture.api.syncMenuFromGoogle = validSource;
    await act(() => result.current.syncGoogle("google-1"));
    expect(preview).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        contract_version: "RMVP-03A.v2",
        expected_version: 4,
        idempotency_key: expect.any(String),
        payload: expect.objectContaining({
          source_signature: "menu-preview",
          expected_source_signature: "menu-authority",
          rows: menuPreview().canonical_rows,
        }),
      }),
    );
    expect(result.current.menuRows).toEqual(menuPreview().canonical_rows);
    expect(result.current.data?.weekly_menu?.source_signature).toBe(
      "menu-preview",
    );
    expect(result.current.menuSyncIssues).toEqual([]);
    expect(result.current.errors).toEqual([]);
    expect(result.current.dirty).toBe(false);
  });
  it.each(["transport", "malformed", "structural"])(
    "preserves unresolved candidate and guards after a %s resync failure",
    async (failure) => {
      const { result, fixture } = await setup();
      fixture.api.syncMenuFromGoogle = async () =>
        success({
          source: { source_name: "Google", sheet_name: "Tuần" },
          rows: [
            ["Tên trường", "Ngày", "Món mặn", "Món canh"],
            ["TH001", reviewWeek, "Món sai", "CANH2"],
          ],
        });
      await act(() => result.current.syncGoogle("google-1"));
      const rows = result.current.menuRows;
      const issues = result.current.menuSyncIssues;
      fixture.api.syncMenuFromGoogle = async () =>
        failure === "transport"
          ? unknown
          : success(
              failure === "malformed"
                ? {}
                : {
                    source: { source_name: "Google", sheet_name: "Tuần" },
                    rows: [["Bad header"]],
                  },
            );
      const preview = vi.spyOn(fixture.api, "previewMenu");
      const save = vi.spyOn(fixture.api, "saveCompletedMenu");
      await act(() => result.current.syncGoogle("google-1"));
      expect(result.current.menuRows).toEqual(rows);
      expect(result.current.menuSyncIssues).toEqual(issues);
      expect(result.current.dirty).toBe(true);
      await act(() => result.current.previewChanges());
      await act(() => result.current.save());
      expect(preview).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
    },
  );
  it("retains a backend-blocked candidate with exact source evidence", async () => {
    const { result, fixture } = await setup();
    fixture.api.previewMenu = async () =>
      success({
        preview: {
          ...menuPreview(),
          can_save: false,
          issues: {
            warnings: [],
            blockers: [
              {
                code: "MISSING_RECIPE",
                message: "raw backend detail",
                source_row_reference: "Thực đơn chính thức:Tuần 37:row:4:soup",
              },
            ],
          },
        },
      });
    const save = vi.spyOn(fixture.api, "saveCompletedMenu");
    await act(() => result.current.syncGoogle("google-1"));
    expect(result.current.menuRows[0].dish_id).toBe("dish-2");
    expect(result.current.dirty).toBe(true);
    expect(result.current.menuSyncIssues[0]).toMatchObject({
      school_id: "school-0",
      service_date: reviewWeek,
      source_row_number: 4,
      source_value: "CANH2",
    });
    await act(() => result.current.previewChanges());
    await act(() => result.current.save());
    expect(save).not.toHaveBeenCalled();
  });
  it("retains the authoritative default Attendance source metadata", async () => {
    const { result, fixture } = await setup();
    fixture.planning.attendance = null;
    act(() => result.current.transition({ job: "attendance" }));
    const save = vi.spyOn(fixture.api, "saveCompletedAttendance");
    await act(() => result.current.previewChanges());
    await act(() => result.current.save());
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          source_type: "SCHOOL_DEFAULTS",
          source_name: "Mặc định theo Thực đơn tuần",
        }),
      }),
    );
  });
  it.each(["inline", "paste"])(
    "retains legacy Attendance source metadata for %s",
    async (mode) => {
      const { result, fixture } = await setup();
      const save = vi.spyOn(fixture.api, "saveCompletedAttendance");
      act(() => result.current.transition({ job: "attendance" }));
      if (mode === "paste")
        act(() => result.current.pasteAttendance("TH001\t2026-09-07\t0\t12"));
      else act(() => result.current.editAttendance(0, "student_portions", "0"));
      await act(() => result.current.previewChanges());
      await act(() => result.current.save());
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({
            source_type: mode === "paste" ? "BULK_PASTE" : "MANUAL",
            source_name:
              mode === "paste"
                ? "Dán hàng loạt Atlas"
                : "Chỉnh sửa trực tiếp Atlas",
          }),
        }),
      );
    },
  );
  it("treats malformed success envelopes as unavailable authority, never as a saved result", async () => {
    const { result, fixture } = await setup();
    fixture.api.previewMenu = async () => success({});
    await act(() => result.current.syncGoogle("google-1"));
    expect(result.current.outcome).not.toContain("Đã hoàn tất");
    expect(result.current.locked).toBe(true);
  });
  it.each(["pantry"])(
    "protects dataset replacement and owner exit for dirty %s drafts",
    async (job) => {
      const { result } = await setup();
      act(() => result.current.transition({ job }));
      addValidPantryDraft(result);
      for (const next of [
        { job: "attendance" },
        { week: "2026-09-14" },
        { refresh: true },
      ]) {
        act(() => result.current.transition(next));
        expect(result.current.pending).toEqual(next);
        act(() => result.current.cancelTransition());
        expect(result.current.dirty).toBe(true);
        expect(result.current.week).toBe(reviewWeek);
      }
    },
  );
  it("retains exact unsaved Pantry rows while School and day filters change", async () => {
    const { result } = await setup();
    act(() => result.current.transition({ job: "pantry" }));
    act(() => result.current.addPantryRow("school-0"));
    act(() =>
      result.current.editPantryRow(0, {
        ingredient_id: "ingredient-1",
        requested_quantity: "123456789.123456",
      }),
    );
    const rows = result.current.pantryRows;
    act(() => result.current.transition({ schoolIds: ["school-1"] }));
    expect(result.current.pending).toBeNull();
    expect(result.current.schoolIds).toEqual(["school-1"]);
    act(() => result.current.transition({ date: "2026-09-08" }));
    expect(result.current.date).toBe("2026-09-08");
    expect(result.current.pantryRows).toEqual(rows);
    expect(result.current.dirty).toBe(true);
    act(() => result.current.transition({ schoolIds: [], date: reviewWeek }));
    expect(result.current.pantryRows[0]).toMatchObject({
      school_id: "school-0",
      service_date: reviewWeek,
      requested_quantity: "123456789.123456",
    });
  });
  it("ends Menu synchronization without a local dirty candidate", async () => {
    const { result } = await setup();
    await act(() => result.current.syncGoogle("google-1"));
    expect(result.current.dirty).toBe(false);
    expect(result.current.preview).toBeNull();
    act(() => result.current.transition({ job: "attendance" }));
    expect(result.current.pending).toBeNull();
    expect(result.current.job).toBe("attendance");
  });
  it("suppresses an obsolete Google response after context changes", async () => {
    const { result, fixture } = await setup();
    let resolve!: (r: ReturnType<typeof success>) => void;
    const response = await fixture.api.syncMenuFromGoogle();
    fixture.api.syncMenuFromGoogle = () =>
      new Promise((r) => {
        resolve = r;
      });
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.syncGoogle("google-1");
    });
    act(() => result.current.transition({ date: "2026-09-08" }));
    await act(async () => {
      resolve(response);
      await pending;
    });
    expect(result.current.menuRows[0].dish_id).toBe("dish-1");
    expect(result.current.dirty).toBe(false);
  });
  it("clears Google sync state when its response becomes obsolete without a replacement sync", async () => {
    const { result, fixture } = await setup();
    let resolve!: (r: ReturnType<typeof success>) => void;
    const response = await fixture.api.syncMenuFromGoogle();
    fixture.api.syncMenuFromGoogle = () =>
      new Promise((r) => {
        resolve = r;
      });
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.syncGoogle("google-1");
    });
    expect(result.current.syncing).toBe(true);
    act(() => result.current.editAttendance(0, "student_portions", "0"));
    await act(async () => {
      resolve(response);
      await pending;
    });
    expect(result.current.syncing).toBe(false);
  });
  it("does not let an older read overwrite a later refresh", async () => {
    const { result, fixture } = await setup();
    let resolve!: (r: ReturnType<typeof success>) => void;
    fixture.api.getWorkbench = () =>
      new Promise((r) => {
        resolve = r;
      });
    act(() => result.current.transition({ refresh: true }));
    const newer = structuredClone(fixture.planning);
    newer.schools[0].school_name = "Trường mới";
    fixture.api.getWorkbench = async () => success({ workbench: newer });
    await act(() => result.current.recover());
    await act(async () => resolve(success({ workbench: fixture.planning })));
    expect(result.current.data?.schools[0].school_name).toBe("Trường mới");
  });
  it("saves Attendance through v2 with exact preview rows and adopts readback", async () => {
    const { result, fixture } = await setup();
    // Deliberately differ from the entered rows to verify backend authority.
    fixture.api.previewAttendance = async () =>
      success({ preview: attendancePreview() });
    const save = vi.spyOn(fixture.api, "saveCompletedAttendance");
    act(() => result.current.transition({ job: "attendance" }));
    act(() => result.current.editAttendance(0, "student_portions", "0"));
    await act(() => result.current.previewChanges());
    await act(() => result.current.save());
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        contract_version: "RMVP-03A.v2",
        expected_version: 3,
        payload: expect.objectContaining({
          source_signature: "attendance-preview",
          expected_source_signature: "attendance-authority",
          rows: [
            expect.objectContaining({
              student_portions: 0,
              teacher_portions: 12,
            }),
          ],
        }),
      }),
    );
    expect(result.current.attendanceRows[0].student_portions).toBe("100");
    expect(result.current.dirty).toBe(false);
  });
  it("retains pre-line Pantry modes by School/date and serializes only represented targets", async () => {
    const fixture = createPlanningReviewFixture();
    fixture.pantry.schools = fixture.pantry.schools.slice(0, 2);
    const preview = vi.spyOn(fixture.pantryApi, "preview");
    const save = vi.spyOn(fixture.pantryApi, "saveCompleted");
    const { result } = renderHook(() =>
      usePlanningSources({
        ...fixture,
        authSubject: "operator",
        initialWeek: reviewWeek,
        initialJob: "pantry",
      }),
    );
    await waitFor(() => expect(result.current.canEdit).toBe(true));
    const modeA = {
      school_id: "school-0",
      service_date: reviewWeek,
      direct_need_mode: "COMPLETE",
    } as const;
    act(() => result.current.setMode("school-0", "COMPLETE"));
    expect(result.current.modes).toEqual([modeA]);
    expect(result.current.pantryRows).toEqual([]);
    expect(result.current.dirty).toBe(false);
    await act(() => result.current.previewChanges());
    await act(() => result.current.save());
    expect(preview).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();

    act(() => result.current.addPantryRow("school-0"));
    act(() =>
      result.current.editPantryRow(0, {
        ingredient_id: "ingredient-1",
        requested_quantity: "12.500001",
      }),
    );
    act(() => result.current.setMode("school-1", "ADDITIVE"));
    act(() => result.current.addPantryRow("school-1"));
    act(() =>
      result.current.editPantryRow(1, {
        ingredient_id: "ingredient-1",
        requested_quantity: "3.000001",
      }),
    );
    const firstDateRows = structuredClone(result.current.pantryRows);
    act(() => result.current.transition({ date: "2026-09-08" }));
    act(() => result.current.setMode("school-0", "ADDITIVE"));
    act(() => result.current.addPantryRow("school-0"));
    act(() =>
      result.current.editPantryRow(2, {
        ingredient_id: "ingredient-1",
        requested_quantity: "4.000001",
      }),
    );
    // A mode-only target must survive as a local choice, without becoming a
    // preview/Save fact for this empty School/date.
    act(() => result.current.setMode("school-1", "COMPLETE"));
    act(() => result.current.transition({ date: reviewWeek }));
    act(() => result.current.transition({ schoolIds: ["school-0"] }));
    expect(result.current.modes).toContainEqual(modeA);
    expect(result.current.pantryRows.slice(0, 2)).toEqual(firstDateRows);
    expect(result.current.pantryRows[2]).toMatchObject({
      school_id: "school-0",
      service_date: "2026-09-08",
      requested_quantity: "4.000001",
    });
    const expectedModes = [
      modeA,
      {
        school_id: "school-1",
        service_date: reviewWeek,
        direct_need_mode: "ADDITIVE",
      },
      {
        school_id: "school-0",
        service_date: "2026-09-08",
        direct_need_mode: "ADDITIVE",
      },
    ];
    await act(() => result.current.previewChanges());
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0][5]).toEqual(expectedModes);
    expect(preview.mock.calls[0][4]).toEqual(
      result.current.pantryRows.map((row) => ({
        ...row,
        note: null,
      })),
    );
    await act(() => result.current.save());
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0]).toMatchObject({
      contract_version: "PANTRY-02.v3",
      expected_version: 1,
      payload: { school_date_modes: expectedModes },
    });
    expect(result.current.modes).toEqual(expectedModes);
    expect(result.current.pantryRows.slice(0, 2)).toEqual(firstDateRows);
    expect(result.current.dirty).toBe(false);
  });
  it("saves and reads back exact Pantry quantities and one School/date mode through v3", async () => {
    const { result, fixture } = await setup();
    const save = vi.spyOn(fixture.pantryApi, "saveCompleted");
    const preview = vi.spyOn(fixture.pantryApi, "preview");
    act(() => result.current.transition({ job: "pantry" }));
    act(() => result.current.addPantryRow("school-0"));
    act(() => result.current.addPantryRow("school-0"));
    act(() =>
      result.current.editPantryRow(0, {
        ingredient_id: "ingredient-1",
        pantry_need_purpose_id: "purpose-1",
        requested_quantity: "123456789.123456",
        note: "Bữa phụ",
      }),
    );
    act(() => result.current.removePantryRow(1));
    act(() => result.current.setMode("school-0", "COMPLETE"));
    expect(result.current.modes).toEqual([
      {
        school_id: "school-0",
        service_date: reviewWeek,
        direct_need_mode: "COMPLETE",
      },
    ]);
    await act(() => result.current.previewChanges());
    await act(() => result.current.save());
    expect(preview).toHaveBeenCalled();
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        contract_version: "PANTRY-02.v3",
        payload: expect.objectContaining({
          no_additions_confirmed: false,
          rows: expect.arrayContaining([
            expect.objectContaining({ requested_quantity: "123456789.123456" }),
          ]),
          school_date_modes: [
            {
              school_id: "school-0",
              service_date: reviewWeek,
              direct_need_mode: "COMPLETE",
            },
          ],
        }),
      }),
    );
    expect(result.current.pantryRows).toHaveLength(1);
    expect(result.current.pantryRows[0]).toMatchObject({
      school_id: "school-0",
      service_date: reviewWeek,
      ingredient_id: "ingredient-1",
      requested_quantity: "123456789.123456",
      note: "Bữa phụ",
    });
    expect(result.current.modes).toEqual([
      {
        school_id: "school-0",
        service_date: reviewWeek,
        direct_need_mode: "COMPLETE",
      },
    ]);
    expect(result.current.dirty).toBe(false);
  });
  it.each(["attendance", "pantry"])(
    "honors correction authority for %s and re-previews after preparation",
    async (job) => {
      const { result, fixture } = await setup();
      act(() => result.current.transition({ job }));
      if (job === "attendance")
        act(() => result.current.editAttendance(0, "student_portions", "0"));
      if (job === "pantry") addValidPantryDraft(result);
      const api = job === "pantry" ? fixture.pantryApi : fixture.api;
      const chain = {
        need_generation_run_id: "chain-1",
        need_generation_run_version: 7,
        run_status: "COMPLETED",
        period_start: reviewWeek,
        period_end: reviewWeek,
        is_legacy_range: false,
        confirmed_need_batch_id: "confirmed-1",
        confirmed_need_batch_version: 8,
        confirmed_need_status: "RELEASED_FOR_PURCHASE_HANDOFF",
        planning_release_occurred: true,
        active_purchase_handoff_exists: false,
        later_downstream_commitment_exists: false,
      };
      api.getCorrectionImpact = async () =>
        success({
          impact: {
            ...safeImpact,
            save_allowed: false,
            date_impacts: [
              {
                service_date: reviewWeek,
                correction_policy: "PLANNING_RELEASE_CORRECTION_REQUIRED",
                operator_message: "Cần mở lại cam kết.",
                chains: [chain],
              },
            ],
          },
        });
      const prepare = vi
        .spyOn(api, "prepareCorrection")
        .mockImplementation(async () => {
          api.getCorrectionImpact = async () => success({ impact: safeImpact });
          return success({});
        });
      await act(() => result.current.previewChanges());
      expect(result.current.impact?.save_allowed).toBe(false);
      await act(() => result.current.prepareCorrection(chain));
      expect(prepare).toHaveBeenCalledWith(
        "operator",
        expect.any(String),
        chain,
        expect.any(String),
      );
      expect(result.current.impact?.save_allowed).toBe(true);
    },
  );
  it("exposes governed correction detail only after the Menu Save is rejected", async () => {
    const { result, fixture } = await setup();
    const chain = {
      need_generation_run_id: "chain-1",
      need_generation_run_version: 7,
      run_status: "COMPLETED",
      period_start: reviewWeek,
      period_end: reviewWeek,
      is_legacy_range: false,
      confirmed_need_batch_id: "confirmed-1",
      confirmed_need_batch_version: 8,
      confirmed_need_status: "RELEASED_FOR_PURCHASE_HANDOFF",
      planning_release_occurred: true,
      active_purchase_handoff_exists: false,
      later_downstream_commitment_exists: false,
    };
    fixture.api.saveCompletedMenu = async () => ({
      kind: "backend_error",
      error: {
        success: false,
        error_code: "PLANNING_RELEASE_CORRECTION_REQUIRED",
        retryable: false,
        safe_message: "Cần chuẩn bị hiệu chỉnh.",
      },
    });
    const impact = vi
      .spyOn(fixture.api, "getCorrectionImpact")
      .mockResolvedValue(
        success({
          impact: {
            ...safeImpact,
            save_allowed: false,
            save_blocker_code: "PLANNING_RELEASE_CORRECTION_REQUIRED",
            date_impacts: [
              {
                service_date: reviewWeek,
                correction_policy: "PLANNING_RELEASE_CORRECTION_REQUIRED",
                operator_message: "Cần mở lại cam kết.",
                chains: [chain],
              },
            ],
          },
        }),
      );
    const prepare = vi.spyOn(fixture.api, "prepareCorrection");

    await act(() => result.current.syncGoogle("google-1"));
    expect(impact).toHaveBeenCalledOnce();
    expect(result.current.impact?.save_allowed).toBe(false);
    expect(result.current.menuRows[0].dish_id).toBe("dish-2");
    expect(result.current.data?.weekly_menu?.lines[0].dish_id).toBe("dish-1");
    expect(result.current.dirty).toBe(true);
    expect(result.current.menuNotification).toBeNull();
    await act(() => result.current.prepareCorrection(chain));
    expect(prepare).toHaveBeenCalledOnce();
    expect(result.current.impact).toBeNull();
    expect(result.current.outcome).toContain("Đã chuẩn bị hiệu chỉnh");
  });
  it.each(["attendance", "pantry"])(
    "locks %s unknown writes until explicit successful recovery",
    async (job) => {
      const { result, fixture } = await setup();
      act(() => result.current.transition({ job }));
      if (job === "attendance") {
        act(() => result.current.editAttendance(0, "student_portions", "0"));
        fixture.api.saveCompletedAttendance = async () => unknown;
      } else {
        addValidPantryDraft(result);
        fixture.pantryApi.saveCompleted = async () => unknown;
      }
      await act(() => result.current.previewChanges());
      await act(() => result.current.save());
      expect(result.current.locked).toBe(true);
      act(() => result.current.transition({ refresh: true }));
      await waitFor(() => expect(result.current.pending).not.toBeNull());
      act(() => result.current.discardTransition());
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.locked).toBe(true);
      await act(() => result.current.recover());
      expect(result.current.locked).toBe(false);
    },
  );
  it("normalizes week and keeps service date inside it", async () => {
    const { result } = await setup();
    act(() => result.current.transition({ week: "2026-09-17" }));
    expect(result.current.week).toBe("2026-09-14");
    expect(result.current.date).toBe("2026-09-14");
  });
  it.each([{ job: "menu" }, { week: "2026-09-14" }, { refresh: true }])(
    "protects and discards attendance edits for %o",
    async (next) => {
      const { result } = await setup();
      act(() => result.current.transition({ job: "attendance" }));
      act(() => result.current.editAttendance(0, "student_portions", "0"));
      act(() => result.current.transition(next));
      expect(result.current.pending).not.toBeNull();
      act(() => result.current.cancelTransition());
      expect(result.current.attendanceRows[0].student_portions).toBe("0");
      expect(result.current.job).toBe("attendance");
      act(() => result.current.transition(next));
      act(() => result.current.discardTransition());
      expect(result.current.dirty).toBe(false);
    },
  );
  it("preserves the weekly paste across day and school filters, including zero and source references", async () => {
    const { result, fixture } = await setup();
    const preview = vi.spyOn(fixture.api, "previewAttendance");
    act(() => result.current.transition({ job: "attendance" }));
    act(() =>
      result.current.pasteAttendance(
        "TH001\t2026-09-07\t0\t12\nTH001\t2026-09-08\t111\t12",
      ),
    );
    const rows = result.current.attendanceRows;
    act(() => result.current.transition({ date: "2026-09-08" }));
    act(() => result.current.transition({ schoolIds: ["school-1"] }));
    expect(result.current.date).toBe("2026-09-08");
    expect(result.current.schoolIds).toEqual(["school-1"]);
    expect(result.current.pending).toBeNull();
    expect(result.current.attendanceRows).toBe(rows);
    expect(result.current.dirty).toBe(true);
    await act(() => result.current.previewChanges());
    expect(preview.mock.calls[0][3]).toEqual([
      expect.objectContaining({
        student_portions: 0,
        source_row_reference: "paste:row:1",
      }),
      expect.objectContaining({
        student_portions: 111,
        source_row_reference: "paste:row:2",
      }),
    ]);
  });
  it("guards unapplied text on exit, refresh and week change without staging it", async () => {
    const { result } = await setup();
    const exit = vi.fn();
    act(() => result.current.transition({ job: "attendance" }));
    act(() => result.current.setPasteText("TH001\t2026-09-07\t1"));
    expect(result.current.dirty).toBe(true);
    expect(result.current.candidate).toBe(false);
    act(() => result.current.requestExit(exit));
    expect(exit).not.toHaveBeenCalled();
    expect(result.current.pending?.exit).toBe(exit);
    act(() => result.current.cancelTransition());
    act(() => result.current.transition({ date: "2026-09-08" }));
    expect(result.current.pending).toBeNull();
    act(() => result.current.transition({ week: "2026-09-14" }));
    expect(result.current.pending?.week).toBe("2026-09-14");
    act(() => result.current.cancelTransition());
    expect(result.current.pasteText).toBe("TH001\t2026-09-07\t1");
    act(() => result.current.transition({ refresh: true }));
    expect(result.current.pending?.refresh).toBe(true);
    act(() => result.current.discardTransition());
    expect(result.current.pasteText).toBe("");
    await waitFor(() => expect(result.current.loading).toBe(false));
  });
  it("performs fetch, preview and canonical Save from one Google action", async () => {
    const { result, fixture } = await setup();
    const fetch = vi.spyOn(fixture.api, "syncMenuFromGoogle");
    const preview = vi.spyOn(fixture.api, "previewMenu");
    const save = vi.spyOn(fixture.api, "saveCompletedMenu");
    act(() => result.current.transition({ schoolIds: ["school-1"] }));
    await act(() => result.current.syncGoogle("google-1"));
    expect(fetch).toHaveBeenCalledOnce();
    expect(preview).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        expected_version: 4,
        contract_version: "RMVP-03A.v2",
        payload: expect.objectContaining({
          source_signature: "menu-preview",
          expected_source_signature: "menu-authority",
          source_type: "GOOGLE_SHEET",
          rows: [
            expect.objectContaining({
              dish_id: "dish-2",
              source_row_reference: "official:4",
            }),
          ],
        }),
      }),
    );
    expect(result.current.menuRows[0].dish_id).toBe("dish-2");
    expect(result.current.dirty).toBe(false);
    expect(result.current.preview).toBeNull();
  });
  it("stops parser and backend preview blockers before Save", async () => {
    const { result, fixture } = await setup();
    const preview = vi.spyOn(fixture.api, "previewMenu");
    const save = vi.spyOn(fixture.api, "saveCompletedMenu");
    fixture.api.syncMenuFromGoogle = async () =>
      success({
        source: { source_name: "Thực đơn chính thức", sheet_name: "Tuần 37" },
        rows: [["Không có tiêu đề hợp lệ"]],
      });
    await act(() => result.current.syncGoogle("google-1"));
    expect(preview).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();

    fixture.api.syncMenuFromGoogle =
      createPlanningReviewFixture().api.syncMenuFromGoogle;
    fixture.api.previewMenu = async () =>
      success({
        preview: {
          ...menuPreview(),
          can_save: false,
          issues: {
            blockers: [
              { code: "UNKNOWN_DISH", message: "Món chưa nhận diện." },
            ],
            warnings: [],
          },
        },
      });
    await act(() => result.current.syncGoogle("google-1"));
    expect(save).not.toHaveBeenCalled();
    expect(result.current.errors).toContain(
      "Không tìm thấy món này trong danh mục Atlas.",
    );
  });
  it("keeps additions quiet and announces replacement/removal only after readback", async () => {
    const { result, fixture } = await setup();
    const before = fixture.planning.weekly_menu!.lines;
    const after = before
      .slice(1)
      .map((row, index) => (index === 0 ? { ...row, dish_id: "dish-2" } : row));
    fixture.api.previewMenu = async () =>
      success({
        preview: {
          ...menuPreview(),
          canonical_rows: after,
          row_count: after.length,
        },
      });
    const readback = structuredClone(fixture.planning);
    readback.weekly_menu!.lines = after;
    readback.weekly_menu!.source_signature = "menu-preview";
    fixture.api.saveCompletedMenu = async () =>
      success({ authoritative_readback: { planning_inputs: readback } });
    await act(() => result.current.syncGoogle("google-1"));
    expect(result.current.menuNotification?.description).toBe(
      "1 món đã được thay đổi · 1 món đã được bỏ.",
    );

    const added = [...after, { ...before[0], menu_slot_code: "main" }];
    fixture.api.previewMenu = async () =>
      success({
        preview: {
          ...menuPreview(),
          canonical_rows: added,
          row_count: added.length,
        },
      });
    const addedReadback = structuredClone(readback);
    addedReadback.weekly_menu!.lines = added;
    fixture.api.saveCompletedMenu = async () =>
      success({ authoritative_readback: { planning_inputs: addedReadback } });
    act(() => result.current.dismissMenuNotification());
    await act(() => result.current.syncGoogle("google-1"));
    expect(result.current.menuNotification).toBeNull();
  });
  it("saves an exact NO_CHANGE candidate without a popup", async () => {
    const { result, fixture } = await setup();
    fixture.api.previewMenu = async () =>
      success({
        preview: {
          ...menuPreview(),
          canonical_rows: fixture.planning.weekly_menu!.lines,
          row_count: fixture.planning.weekly_menu!.lines.length,
        },
      });
    const save = vi.spyOn(fixture.api, "saveCompletedMenu");
    await act(() => result.current.syncGoogle("google-1"));
    expect(save).toHaveBeenCalledOnce();
    expect(result.current.menuNotification).toBeNull();
    expect(result.current.menuSyncedAt).not.toBe("");
  });
  it.each([stale, success({})])(
    "locks stale or missing authoritative readback and retains failed recovery",
    async (response) => {
      const { result, fixture } = await setup();
      fixture.api.saveCompletedMenu = async () => response;
      await act(() => result.current.syncGoogle("google-1"));
      expect(result.current.locked).toBe(true);
      fixture.api.getWorkbench = async () => unknown;
      await act(() => result.current.recover());
      expect(result.current.locked).toBe(true);
      expect(result.current.readError).toBeTruthy();
      fixture.api.getWorkbench = async () =>
        success({ workbench: fixture.planning });
      await act(() => result.current.recover());
      expect(result.current.locked).toBe(false);
    },
  );
  it("resolves an uncertain Save with one authoritative read and no blind retry", async () => {
    const { result, fixture } = await setup();
    fixture.api.saveCompletedMenu = async () => unknown;
    const save = vi.spyOn(fixture.api, "saveCompletedMenu");
    const read = vi.spyOn(fixture.api, "getWorkbench");
    await act(() => result.current.syncGoogle("google-1"));
    expect(save).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
    expect(result.current.locked).toBe(false);
    expect(result.current.outcome).toContain("chưa được xác nhận");
    expect(result.current.menuNotification).toBeNull();
  });
  it("keeps matching transport-uncertain readback quiet and never retries Save", async () => {
    const { result, fixture } = await setup();
    fixture.api.saveCompletedMenu = async () => unknown;
    const reconciled = structuredClone(fixture.planning);
    reconciled.weekly_menu!.lines = menuPreview().canonical_rows;
    fixture.api.getWorkbench = async () => success({ workbench: reconciled });
    const save = vi.spyOn(fixture.api, "saveCompletedMenu");
    await act(() => result.current.syncGoogle("google-1"));
    expect(save).toHaveBeenCalledOnce();
    expect(result.current.outcome).toContain("không tự lưu lần nữa");
    expect(result.current.menuNotification).toBeNull();
    expect(result.current.menuSyncedAt).toBe("");
  });
  it("does not request correction impact for unrelated Save failures", async () => {
    const { result, fixture } = await setup();
    fixture.api.saveCompletedMenu = async () => ({
      kind: "backend_error",
      error: {
        success: false,
        error_code: "PERMISSION_DENIED",
        retryable: false,
        safe_message: "Không có quyền lưu.",
      },
    });
    const impact = vi.spyOn(fixture.api, "getCorrectionImpact");
    await act(() => result.current.syncGoogle("google-1"));
    expect(impact).not.toHaveBeenCalled();
    expect(result.current.menuNotification).toBeNull();
  });
  it("treats a successful Save with mismatched readback as uncertain", async () => {
    const { result, fixture } = await setup();
    fixture.api.saveCompletedMenu = async () =>
      success({
        authoritative_readback: { planning_inputs: fixture.planning },
      });
    await act(() => result.current.syncGoogle("google-1"));
    expect(result.current.locked).toBe(true);
    expect(result.current.menuNotification).toBeNull();
    expect(result.current.outcome).toContain("không khớp");
  });
  it("preserves zero, rejects malformed counts, and keeps unresolved paste errors", async () => {
    const { result } = await setup();
    act(() => result.current.transition({ job: "attendance" }));
    act(() => result.current.editAttendance(0, "student_portions", "oops"));
    expect(result.current.errors.length).toBeGreaterThan(0);
    act(() => result.current.editAttendance(0, "student_portions", "0"));
    expect(result.current.errors).toEqual([]);
    const draft = result.current.attendanceRows;
    const rejected = result.current.pasteAttendance(
      "Unknown\t2026-09-07\tx\t0",
    );
    expect(rejected.kind).toBe("invalid");
    if (rejected.kind === "invalid")
      expect(rejected.errors.join(" ")).toMatch(/chưa nhận diện được trường/);
    expect(result.current.attendanceRows).toBe(draft);
    expect(result.current.errors).toEqual([]);
  });
  it.each([
    "TH001\t2026-09-07\t\t5",
    "TH001\t2026-09-07\t1e3\t5",
    "TH001\t2026-09-07\t2\t0x10",
    "TH001\t2026-09-07\t1.0000000000000001\t5",
    "TH001\t2026-09-07\t2.1\t5",
    "TH001\t2026-09-07\t2\t-1",
    "TH001\t2026-09-14\t2\t5",
    "TH001\t2026-09-07\t2\t5\textra",
    "TH001\t2026-09-07\t2\t5\nUnknown\t2026-09-08\t1\t0",
    "   ",
  ])(
    "keeps the entire week intact when pasted data is invalid (%s)",
    async (text) => {
      const { result } = await setup();
      act(() => result.current.transition({ job: "attendance" }));
      const draft = result.current.attendanceRows;
      expect(result.current.pasteAttendance(text, true).kind).toBe("invalid");
      expect(result.current.attendanceRows).toBe(draft);
      expect(result.current.dirty).toBe(false);
    },
  );
  it("keeps untouched empty additions clean without a confirmation or Save", async () => {
    const { result, fixture } = await setup();
    const save = vi.spyOn(fixture.pantryApi, "saveCompleted");
    act(() => result.current.transition({ job: "pantry" }));
    expect(result.current.dirty).toBe(false);
    expect(result.current.candidate).toBe(false);
    await act(() => result.current.save());
    expect(save).not.toHaveBeenCalled();
    act(() => result.current.addPantryRow("school-0"));
    expect(result.current.pantryRows).toHaveLength(1);
    act(() => result.current.removePantryRow(0));
    expect(result.current.dirty).toBe(false);
    expect(result.current.candidate).toBe(false);
  });
  it("reviews removal of the last saved addition and allows adding after saved zero", async () => {
    const fixture = createPlanningReviewFixture();
    fixture.pantry.batch =
      createPlanningStoryFixture("pantry_review").pantry.batch!;
    fixture.pantry.batch.active_lines = fixture.pantry.batch.active_lines.slice(
      0,
      1,
    );
    const preview = vi.spyOn(fixture.pantryApi, "preview");
    const save = vi.spyOn(fixture.pantryApi, "saveCompleted");
    const { result } = renderHook(() =>
      usePlanningSources({
        ...fixture,
        authSubject: "operator",
        initialWeek: reviewWeek,
        initialJob: "pantry",
      }),
    );
    await waitFor(() => expect(result.current.canEdit).toBe(true));
    expect(result.current.pantryRows).toHaveLength(1);
    act(() => result.current.removePantryRow(0));
    expect(result.current.dirty).toBe(true);
    expect(save).not.toHaveBeenCalled();
    await act(() => result.current.previewChanges());
    expect(preview.mock.calls[0]?.[3]).toBe(true);
    expect(preview.mock.calls[0]?.[4]).toEqual([]);
    const reviewed = result.current.preview;
    expect(
      reviewed &&
        "no_additions_confirmed" in reviewed &&
        reviewed.comparison.omitted_lines,
    ).toHaveLength(1);
    await act(() => result.current.save());
    expect(save.mock.calls[0]?.[0].payload).toMatchObject({
      no_additions_confirmed: true,
      rows: [],
    });
    expect(result.current.dirty).toBe(false);
    act(() => result.current.addPantryRow("school-0"));
    expect(result.current.pantryRows).toHaveLength(1);
    expect(result.current.noAdditions).toBe(false);
  });
  it("lets an existing unfinished empty batch complete through review and Save", async () => {
    const fixture = createPlanningReviewFixture();
    fixture.pantry.batch =
      createPlanningStoryFixture("pantry_zero").pantry.batch!;
    fixture.pantry.batch.pantry_need_batch_status = "DRAFT";
    fixture.pantry.batch.no_additions_confirmed = false;
    const save = vi.spyOn(fixture.pantryApi, "saveCompleted");
    const { result } = renderHook(() =>
      usePlanningSources({
        ...fixture,
        authSubject: "operator",
        initialWeek: reviewWeek,
        initialJob: "pantry",
      }),
    );
    await waitFor(() => expect(result.current.canEdit).toBe(true));
    expect(result.current.dirty).toBe(false);
    expect(result.current.candidate).toBe(true);
    expect(save).not.toHaveBeenCalled();
    await act(() => result.current.previewChanges());
    await act(() => result.current.save());
    expect(save.mock.calls[0]?.[0].payload).toMatchObject({
      no_additions_confirmed: true,
      rows: [],
    });
    expect(result.current.candidate).toBe(false);
  });
});
