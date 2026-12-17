// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  canonicalizeUnitSourceLabel,
  recipeLegacyId,
  recipeLineLegacyId,
  buildOpsV1MasterSnapshotSql,
  normalizeOpsV1MasterSnapshot,
  checksumOpsV1MasterSnapshot,
  extractOpsV1MasterSnapshot,
} from "./ops-v1-master-snapshot-contract.mjs";

const project = "qnthofvccilhnefdcxnz";
function source() {
  return {
    source_project_ref: project,
    exported_at: "2026-09-15T08:00:00.000Z",
    source_access: {
      role_name: "supabase_read_only_user",
      bypass_rls: true,
      superuser: false,
      create_role: false,
      create_db: false,
      has_required_select: true,
      has_non_select_privilege: false,
    },
    schools: [
      {
        id: "21",
        name: "Trường mẫu",
        school_full_name: "Trường mẫu đầy đủ",
        delivery_info: "21 Đường mẫu",
        default_students_num: 420,
        default_teacher_num: 32,
        school_type_id: "1",
        school_type_name: "TIỂU HỌC",
        is_active: true,
        display_order: 1,
        contract_type: 2,
        region_code: 1,
      },
    ],
    ingredient_type: [{ id: "37", name: "Khác" }],
    ingredient_shopping_type: [{ id: "2", name: "Còn lại" }],
    ingredients: ["Kg", "kg", "Hũ", "Hủ"].map((purchase_unit, index) => ({
      id: String(index + 1),
      name: `Nguyên liệu ${index + 1}`,
      purchase_unit,
      ingredient_type_id: "37",
      shopping_type_id: "2",
      is_active: true,
      archived_at: null,
      order_step: "1.000000",
    })),
    suppliers: [
      { id: "12", name: "NCC mẫu", contact_details: "Raw contact evidence" },
    ],
    ingredient_suppliers: [
      {
        ingredient_id: "1",
        supplier_id: "12",
        default_priority: 1,
        lead_time_days: 2,
      },
    ],
    dish_types: [{ id: "1", name: "Canh" }],
    dishes: [
      {
        id: "100",
        name: "Canh mẫu",
        dish_type_id: "1",
        is_active: true,
        archived_at: null,
      },
    ],
    recipes: [1, 2].map((type) => ({
      id: String(199 + type),
      dish_id: "100",
      school_type_id: String(type),
      recipe_name: `Công thức ${type}`,
      school_id: null,
      is_general: true,
      is_active: true,
      is_locked: true,
      archived_at: null,
    })),
    bill_of_materials: [1, 2].map((type) => ({
      id: String(299 + type),
      recipe_id: String(199 + type),
      ingredient_id: "1",
      usable_quantity: "1.500000",
      purchase_unit: "Kg",
      note: null,
    })),
  };
}
const meta = {
  snapshotId: "synthetic-rehearsal-a",
  extractorVersion: "fixture-v1",
};
const normalized = (s = source()) => normalizeOpsV1MasterSnapshot(s, meta);

describe("approved master snapshot contract", () => {
  it.each([
    ["Kg", "kg"],
    ["kg", "kg"],
    [" Hủ ", "Hũ"],
    ["Hũ", "Hũ"],
    ["Túi", "Túi"],
  ])("canonicalizes the approved alias %s", (raw, canonical) => {
    expect(canonicalizeUnitSourceLabel(raw)).toBe(canonical);
  });
  it("rejects unapproved tokens instead of fuzzy matching", () => {
    for (const raw of ["123", "KG", "hu", "", null, "kilogram", "Bao", "Tui"])
      expect(() => canonicalizeUnitSourceLabel(raw)).toThrow(
        /UNSUPPORTED_UNIT/,
      );
  });
  it("maps Ly to the existing Cốc unit for ingredients and both recipe lines", () => {
    const s = source();
    s.ingredients[0].purchase_unit = "Ly";
    s.ingredients[1].purchase_unit = "Cốc";
    for (const line of s.bill_of_materials) {
      line.purchase_unit = "Ly";
      line.usable_quantity = "100.000000";
    }
    const snapshot = normalized(s);
    expect(snapshot.records.ingredients[0].purchase_unit_legacy_id).toBe("Cốc");
    expect(snapshot.records.recipe_lines).toHaveLength(2);
    for (const line of snapshot.records.recipe_lines) {
      expect(line.unit_legacy_id).toBe("Cốc");
      expect(line.quantity_per_basis).toBe("100");
    }
    expect(snapshot.records.units.map((unit) => unit.legacy_id).sort()).toEqual(
      ["Cốc", "Hũ"],
    );
    expect(snapshot.unit_alias_evidence).toContainEqual({
      source_label: "Ly",
      canonical_label: "Cốc",
    });
    expect(() => canonicalizeUnitSourceLabel("ly")).toThrow(/UNSUPPORTED_UNIT/);
  });
  it("keeps Túi as a distinct controlled COUNT Unit shared by Ingredient and source BoM", () => {
    const s = source();
    s.ingredients[0] = {
      ...s.ingredients[0],
      id: "1215",
      name: "Thạch rau câu Zòn Zòn",
      purchase_unit: "Túi",
    };
    s.ingredient_suppliers = [];
    s.dishes[0].id = "2062";
    s.recipes.forEach((r, i) => {
      r.id = String(3510 + i);
      r.dish_id = "2062";
    });
    s.bill_of_materials.forEach((r, i) => {
      r.recipe_id = String(3510 + i);
      r.ingredient_id = "1215";
      r.purchase_unit = "Túi";
      r.usable_quantity = "100.000000";
    });
    const snapshot = normalized(s);
    expect(snapshot.records.units.filter((u) => u.legacy_id === "Túi")).toEqual(
      [
        {
          legacy_id: "Túi",
          unit_code: "v1-unit-67df33ade68a",
          unit_name: "Túi",
          dimension_code: "COUNT",
          decimal_scale: 0,
          unit_status: "ACTIVE",
        },
      ],
    );
    expect(
      snapshot.records.ingredients.find((r) => r.legacy_id === "1215")
        .purchase_unit_legacy_id,
    ).toBe("Túi");
    expect(snapshot.records.recipe_lines).toHaveLength(2);
    for (const line of snapshot.records.recipe_lines) {
      expect(line.unit_legacy_id).toBe("Túi");
      expect(line.quantity_per_basis).toBe("100");
    }
    expect(
      snapshot.source_diagnostics.filter((d) => d.severity === "BLOCKER"),
    ).toEqual([]);
    expect(snapshot.unit_alias_evidence).toContainEqual({
      source_label: "Túi",
      canonical_label: "Túi",
    });
    for (const label of ["Gói", "Cái", "Bịch"])
      expect(canonicalizeUnitSourceLabel(label)).not.toBe("Túi");
  });
  it("preserves active zero-BoM Recipe roots and exact source IDs with INFO evidence", () => {
    const s = source();
    s.bill_of_materials = [];
    const snapshot = normalized(s);
    expect(snapshot.records.recipes).toHaveLength(2);
    expect(snapshot.records.recipe_lines).toEqual([]);
    expect(
      snapshot.source_diagnostics.filter(
        (d) => d.code === "SOURCE_RECIPE_EMPTY",
      ),
    ).toEqual(
      ["200", "201"].map((sourceId, index) => ({
        code: "SOURCE_RECIPE_EMPTY",
        entity: "recipes",
        legacy_id: `dish:100:school-type:${index + 1}`,
        field: "composition",
        detail: sourceId,
        severity: "INFO",
      })),
    );
    expect(snapshot.records.recipes.map((r) => r.source_record_id)).toEqual([
      "200",
      "201",
    ]);
    expect(
      snapshot.source_diagnostics.filter((d) => d.severity === "BLOCKER"),
    ).toEqual([]);
  });
  it("uses Recipe business identity rather than churn-prone source row IDs", () => {
    expect(recipeLegacyId({ dishId: "100", schoolTypeId: 1 })).toBe(
      "dish:100:school-type:1",
    );
    expect(
      recipeLineLegacyId({ dishId: "100", schoolTypeId: 1, ingredientId: "1" }),
    ).toBe("recipe:dish:100:school-type:1:ingredient:1");
  });
  it("covers exactly the ten approved source tables with one SELECT", () => {
    const sql = buildOpsV1MasterSnapshotSql();
    const from = [...sql.matchAll(/from public\.(\w+)/gi)].map((m) => m[1]);
    expect([...new Set(from)].sort()).toEqual(
      Object.keys(source())
        .filter((k) => Array.isArray(source()[k]))
        .sort(),
    );
    expect(sql.trim()).toMatch(/^select\b/i);
    expect(sql).not.toMatch(/;\s*\S/);
    expect(sql).toContain("has_non_select_privilege");
    for (const col of [
      "contract_type",
      "region_code",
      "is_active",
      "archived_at",
      "contact_details",
      "lead_time_days",
      "default_priority",
      "is_locked",
      "purchase_unit",
      "note",
    ])
      expect(sql).toContain(col);
    expect(sql).toContain("usable_quantity::text");
    expect(sql).not.toMatch(
      /public\.(daily_orders|purchase_orders|dispatch_headers)/,
    );
  });
  it("derives both Recipe School Types and a canonical Unit union", () => {
    const result = normalized();
    expect(result.records.school_types.map((r) => r.legacy_id)).toEqual([
      "1",
      "2",
    ]);
    expect(result.records.units.map((r) => r.legacy_id).sort()).toEqual([
      "Hũ",
      "kg",
    ]);
    expect(result.records.schools[0].default_student_portions).toBe(420);
    expect(result.records.schools[0].dispatch_document_issuer_name).toBe(
      "CÔNG TY TNHH MTV TM - DV THƯỢNG HẢO",
    );
    expect(result.records.recipe_lines[0].quantity_per_basis).toBe("1.5");
    expect(
      result.source_diagnostics.filter((d) => d.severity === "BLOCKER"),
    ).toEqual([]);
  });
  it.each([
    ["956", "Kg", "Cái", "kg"],
    ["1045", "Trái", "Quả", "Trái"],
    ["1012", "Chai", "Bịch", "Chai"],
  ])(
    "retains raw BoM Unit evidence for legacy Ingredient %s while preserving purchase Unit authority",
    (ingredientId, purchaseUnit, bomUnit, normalizedPurchaseUnit) => {
      const s = source();
      s.ingredients[0].id = ingredientId;
      s.ingredients[0].purchase_unit = purchaseUnit;
      s.bill_of_materials[0].ingredient_id = ingredientId;
      s.bill_of_materials[0].purchase_unit = bomUnit;
      s.bill_of_materials[0].usable_quantity = "12.000000";

      const snapshot = normalized(s);
      const ingredient = snapshot.records.ingredients.find(
        (row) => row.legacy_id === ingredientId,
      );
      const line = snapshot.records.recipe_lines.find(
        (row) => row.ingredient_legacy_id === ingredientId,
      );

      expect(ingredient.purchase_unit_legacy_id).toBe(normalizedPurchaseUnit);
      expect(line.unit_legacy_id).toBe(bomUnit);
      expect(line.quantity_per_basis).toBe("12");
      expect(ingredient.purchase_unit_legacy_id).not.toBe(line.unit_legacy_id);
      expect(snapshot.unit_alias_evidence).not.toContainEqual({
        source_label: bomUnit,
        canonical_label: normalizedPurchaseUnit,
      });
    },
  );
  it("hashes equivalent reordered source rows identically without mutating input", () => {
    const a = source();
    const before = structuredClone(a);
    const b = structuredClone(a);
    for (const value of Object.values(b))
      if (Array.isArray(value)) value.reverse();
    expect(normalized(a).snapshot_checksum).toBe(
      normalized(b).snapshot_checksum,
    );
    expect(a).toEqual(before);
    expect(checksumOpsV1MasterSnapshot(normalized(a))).toBe(
      normalized(a).snapshot_checksum,
    );
  });
  it("normalizes NFC and outer whitespace deterministically", () => {
    const a = source();
    const b = source();
    b.schools[0].name = `  ${a.schools[0].name.normalize("NFD")} `;
    expect(normalized(a).records.schools).toEqual(
      normalized(b).records.schools,
    );
  });
  it("retains evidence of source ID churn but no changed Recipe business fingerprint", () => {
    const a = source();
    const b = source();
    b.recipes.forEach((r) => {
      r.id = String(Number(r.id) + 1000);
    });
    b.bill_of_materials.forEach((r) => {
      r.id = String(Number(r.id) + 1000);
      r.recipe_id = String(Number(r.recipe_id) + 1000);
    });
    expect(normalized(a).records.recipes.map((r) => r.legacy_id)).toEqual(
      normalized(b).records.recipes.map((r) => r.legacy_id),
    );
    expect(normalized(a).source_fingerprints.recipes).toEqual(
      normalized(b).source_fingerprints.recipes,
    );
    expect(normalized(a).source_fingerprints.recipe_lines).toEqual(
      normalized(b).source_fingerprints.recipe_lines,
    );
    expect(normalized(a).snapshot_checksum).not.toBe(
      normalized(b).snapshot_checksum,
    );
  });
  it("retains inactive roots and diagnoses empty recipes and invalid Units without filtering", () => {
    const s = source();
    s.ingredients[0].is_active = false;
    s.ingredients[0].purchase_unit = "123";
    s.bill_of_materials = s.bill_of_materials.slice(0, 1);
    const n = normalized(s);
    expect(n.records.ingredients).toHaveLength(4);
    expect(n.records.ingredients[0].ingredient_status).toBe("INACTIVE");
    expect(n.records.recipes).toHaveLength(2);
    expect(n.source_diagnostics.map((d) => d.code)).toEqual(
      expect.arrayContaining([
        "UNSUPPORTED_UNIT",
        "SOURCE_RECIPE_EMPTY",
        "INACTIVE_INGREDIENT_REFERENCE",
      ]),
    );
  });
  it("defaults a missing School attendance default to zero with review evidence", () => {
    const s = source();
    s.schools[0].default_students_num = null;
    const n = normalized(s);
    expect(n.records.schools[0].default_student_portions).toBe(0);
    expect(n.source_diagnostics).toContainEqual(
      expect.objectContaining({
        code: "MISSING_SCHOOL_DEFAULT_DEFAULTED_ZERO",
        legacy_id: "21",
        field: "default_students_num",
        severity: "INFO",
      }),
    );
  });
  it("reports duplicate business identities and reference mismatches", () => {
    const s = source();
    s.recipes.push({ ...s.recipes[0], id: "999" });
    s.bill_of_materials[0].ingredient_id = "999";
    expect(normalized(s).source_diagnostics.map((d) => d.code)).toEqual(
      expect.arrayContaining(["DUPLICATE_IDENTITY", "MISSING_INGREDIENT"]),
    );
  });
  it("requires every source relation to be present, even when empty", () => {
    const s = source();
    delete s.suppliers;
    expect(() => normalized(s)).toThrow(/INCOMPLETE_SOURCE/);
  });
  it("rejects unsafe numeric identifiers rather than rounding them", () => {
    const s = source();
    s.schools[0].id = 9007199254740992;
    expect(() => normalized(s)).toThrow(/INVALID_SOURCE_ID/);
  });
  it("enforces a read-only source response and rejects mutable endpoint redirects", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify([{ snapshot: source() }]), { status: 201 }),
    );
    const n = await extractOpsV1MasterSnapshot({
      accessToken: "synthetic-secret",
      ...meta,
      fetchImpl,
    });
    expect(n.records.dishes).toHaveLength(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      `https://api.supabase.com/v1/projects/${project}/database/query/read-only`,
    );
    expect(init.redirect).toBe("error");
    const unsafe = source();
    unsafe.source_access.has_non_select_privilege = true;
    await expect(
      extractOpsV1MasterSnapshot({
        accessToken: "synthetic-secret",
        ...meta,
        fetchImpl: async () =>
          new Response(JSON.stringify([{ snapshot: unsafe }]), { status: 201 }),
      }),
    ).rejects.toThrow(/READ_ONLY/);
  });
  it("rejects the wrong source before making any request and redacts upstream errors", async () => {
    const f = vi.fn();
    await expect(
      extractOpsV1MasterSnapshot({
        projectRef: "rnzxmxiiqgtdevzregff",
        accessToken: "secret",
        ...meta,
        fetchImpl: f,
      }),
    ).rejects.toThrow(/SOURCE_PROJECT/);
    expect(f).not.toHaveBeenCalled();
    await expect(
      extractOpsV1MasterSnapshot({
        accessToken: "synthetic-secret",
        ...meta,
        fetchImpl: async () => {
          throw new Error("synthetic-secret raw upstream");
        },
      }),
    ).rejects.toThrow("SOURCE_FETCH_FAILED");
  });
});

describe("immutable source export CLI", () => {
  it("writes exclusively and refuses an existing output without fetching", async () => {
    const { mkdtemp, readFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { exportOpsV1MasterSnapshotFile } =
      await import("./extract-ops-v1-master-snapshot.mjs");
    const dir = await mkdtemp(join(tmpdir(), "atlas-snapshot-test-"));
    try {
      const path = join(dir, "snapshot.json");
      const get = vi.fn(async () => normalized());
      const result = await exportOpsV1MasterSnapshotFile({
        output: path,
        snapshotId: meta.snapshotId,
        extractorVersion: meta.extractorVersion,
        extract: get,
      });
      const parsed = JSON.parse(await readFile(path, "utf8"));
      expect(parsed.snapshot_checksum).toBe(result.snapshot_checksum);
      await expect(
        exportOpsV1MasterSnapshotFile({
          output: path,
          snapshotId: meta.snapshotId,
          extractorVersion: meta.extractorVersion,
          extract: get,
        }),
      ).rejects.toThrow(/OUTPUT_EXISTS/);
      expect(get).toHaveBeenCalledTimes(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("does not leave a partial snapshot when extraction fails", async () => {
    const { mkdtemp, readdir, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { exportOpsV1MasterSnapshotFile } =
      await import("./extract-ops-v1-master-snapshot.mjs");
    const dir = await mkdtemp(join(tmpdir(), "atlas-snapshot-test-"));
    try {
      await expect(
        exportOpsV1MasterSnapshotFile({
          output: join(dir, "failed.json"),
          snapshotId: "test",
          extractorVersion: "test",
          extract: async () => {
            throw new Error("SOURCE_FETCH_FAILED");
          },
        }),
      ).rejects.toThrow("SOURCE_FETCH_FAILED");
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("full-source integrity", () => {
  it("detects duplicated physical source IDs even across distinct business keys", () => {
    const s = source();
    s.recipes[1].id = s.recipes[0].id;
    expect(normalized(s).source_diagnostics.map((d) => d.code)).toContain(
      "DUPLICATE_SOURCE_ID",
    );
  });
  it("requires unfiltered read-only access before claiming a complete snapshot", () => {
    const s = source();
    s.source_access.bypass_rls = false;
    expect(() => normalized(s)).toThrow(/READ_ONLY/);
    expect(buildOpsV1MasterSnapshotSql()).toContain("role.rolbypassrls");
  });
  it("preserves explicit raw-to-canonical Unit evidence without duplicate Units", () => {
    const n = normalized();
    expect(n.unit_alias_evidence).toContainEqual({
      source_label: "Hủ",
      canonical_label: "Hũ",
    });
    expect(n.unit_alias_evidence).toContainEqual({
      source_label: "Kg",
      canonical_label: "kg",
    });
    expect(n.records.units).toHaveLength(2);
  });
});

describe("School optional migration semantics", () => {
  it("defaults an inactive School missing source display order to zero with INFO evidence", () => {
    const s = source();
    s.schools[0].is_active = false;
    s.schools[0].display_order = null;
    const n = normalized(s);
    expect(n.records.schools[0].display_order).toBe(0);
    expect(n.source_diagnostics).toContainEqual(
      expect.objectContaining({
        code: "INACTIVE_SCHOOL_DISPLAY_ORDER_DEFAULTED",
        entity: "schools",
        legacy_id: "21",
        severity: "INFO",
      }),
    );
    expect(
      n.source_diagnostics.filter((d) => d.code === "INVALID_DISPLAY_ORDER"),
    ).toEqual([]);
  });

  it("still blocks an active School missing display order", () => {
    const s = source();
    s.schools[0].display_order = null;
    const n = normalized(s);
    expect(n.records.schools[0].display_order).toBeNull();
    expect(n.source_diagnostics).toContainEqual(
      expect.objectContaining({
        code: "INVALID_DISPLAY_ORDER",
        severity: "BLOCKER",
      }),
    );
  });

  it("retains missing issuer configuration as INFO with a paired-null Atlas target", () => {
    const s = source();
    s.schools[0].contract_type = null;
    const n = normalized(s);
    expect(n.records.schools[0].dispatch_document_issuer_name).toBeNull();
    expect(n.records.schools[0].dispatch_document_issuer_address).toBeNull();
    expect(n.source_diagnostics).toContainEqual(
      expect.objectContaining({
        code: "MISSING_ISSUER_CONFIGURATION",
        entity: "schools",
        legacy_id: "21",
        severity: "INFO",
      }),
    );
    expect(
      n.source_diagnostics.filter((d) => d.code === "UNKNOWN_ISSUER"),
    ).toEqual([]);
  });

  it("keeps an unknown non-null issuer type as a blocker", () => {
    const s = source();
    s.schools[0].contract_type = 3;
    const n = normalized(s);
    expect(n.source_diagnostics).toContainEqual(
      expect.objectContaining({
        code: "UNKNOWN_ISSUER",
        entity: "schools",
        legacy_id: "21",
        severity: "BLOCKER",
      }),
    );
  });
});

describe("owner-approved source resolutions", () => {
  it("defaults missing School attendance defaults to zero with explicit INFO evidence", () => {
    const s = source();
    s.schools[0].default_students_num = null;
    s.schools[0].default_teacher_num = null;
    const n = normalized(s);
    expect(n.records.schools[0]).toMatchObject({
      default_student_portions: 0,
      default_teacher_portions: 0,
    });
    expect(
      n.source_diagnostics.filter(
        (d) => d.code === "MISSING_SCHOOL_DEFAULT_DEFAULTED_ZERO",
      ),
    ).toHaveLength(2);
    expect(
      n.source_diagnostics.filter((d) => d.code === "INVALID_SCHOOL_DEFAULT"),
    ).toEqual([]);
  });

  it("keeps invalid non-null School attendance defaults fail-closed", () => {
    const s = source();
    s.schools[0].default_students_num = -1;
    expect(normalized(s).source_diagnostics).toContainEqual(
      expect.objectContaining({
        code: "INVALID_SCHOOL_DEFAULT",
        legacy_id: "21",
        field: "default_students_num",
        severity: "BLOCKER",
      }),
    );
  });

  it("excludes only the reviewed Deact Test master artifact cluster", () => {
    const s = source();
    s.ingredients.push({
      id: "1170",
      name: "Deact test",
      purchase_unit: "123",
      ingredient_type_id: "37",
      shopping_type_id: "2",
      is_active: false,
      archived_at: null,
      order_step: "1",
    });
    s.dishes.push({
      id: "1983",
      name: "Deact Test",
      dish_type_id: "1",
      is_active: true,
      archived_at: null,
    });
    s.recipes.push(
      {
        id: "3361",
        dish_id: "1983",
        school_type_id: "1",
        recipe_name: "Deact Test",
        school_id: null,
        is_general: true,
        is_active: true,
        is_locked: false,
        archived_at: null,
      },
      {
        id: "3362",
        dish_id: "1983",
        school_type_id: "2",
        recipe_name: "Deact Test",
        school_id: null,
        is_general: true,
        is_active: true,
        is_locked: false,
        archived_at: null,
      },
    );
    s.bill_of_materials.push({
      id: "13637",
      recipe_id: "3361",
      ingredient_id: "1170",
      usable_quantity: "123",
      purchase_unit: "123",
      note: null,
    });
    const n = normalized(s);
    expect(n.records.dishes.some((r) => r.legacy_id === "1983")).toBe(false);
    expect(n.records.ingredients.some((r) => r.legacy_id === "1170")).toBe(
      false,
    );
    expect(n.records.recipes.some((r) => r.dish_legacy_id === "1983")).toBe(
      false,
    );
    expect(
      n.records.recipe_lines.some((r) => r.ingredient_legacy_id === "1170"),
    ).toBe(false);
    expect(n.records.units.some((r) => r.legacy_id === "123")).toBe(false);
    expect(
      n.source_diagnostics.filter((d) => d.severity === "BLOCKER"),
    ).toEqual([]);
    expect(n.source_diagnostics).toContainEqual(
      expect.objectContaining({
        code: "REVIEWED_TEST_ARTIFACT_IGNORED",
        entity: "dishes",
        legacy_id: "1983",
        severity: "INFO",
      }),
    );
  });

  it("fails closed if a reviewed exclusion ID is reused for a different business object", () => {
    const s = source();
    s.dishes.push({
      id: "1983",
      name: "Real production dish",
      dish_type_id: "1",
      is_active: true,
      archived_at: null,
    });
    const n = normalized(s);
    expect(n.records.dishes.some((r) => r.legacy_id === "1983")).toBe(true);
    expect(n.source_diagnostics).toContainEqual(
      expect.objectContaining({
        code: "REVIEWED_SOURCE_DECISION_ID_REUSED",
        entity: "dishes",
        legacy_id: "1983",
        severity: "BLOCKER",
      }),
    );
  });

  it("preserves current V1 Ingredient 903 lifecycle over the historical Atlas exception", () => {
    const s = source();
    s.ingredients.push({
      id: "903",
      name: "Bột mì",
      purchase_unit: "Kg",
      ingredient_type_id: "37",
      shopping_type_id: "2",
      is_active: false,
      archived_at: null,
      order_step: "1",
    });
    s.bill_of_materials.push({
      id: "90300",
      recipe_id: "200",
      ingredient_id: "903",
      usable_quantity: "0.5",
      purchase_unit: "Kg",
      note: null,
    });
    const n = normalized(s);
    expect(
      n.records.ingredients.find((r) => r.legacy_id === "903")
        ?.ingredient_status,
    ).toBe("INACTIVE");
    expect(
      n.source_diagnostics.some(
        (d) =>
          d.code === "INACTIVE_INGREDIENT_REFERENCE" &&
          String(d.legacy_id).includes("ingredient:903"),
      ),
    ).toBe(true);
  });

  it("uses the actual source name and lifecycle without a pinned Ingredient 903 override", () => {
    const s = source();
    s.ingredients.push({
      id: "903",
      name: "Different ingredient",
      purchase_unit: "Kg",
      ingredient_type_id: "37",
      shopping_type_id: "2",
      is_active: false,
      archived_at: null,
      order_step: "1",
    });
    const n = normalized(s);
    expect(
      n.records.ingredients.find((r) => r.legacy_id === "903")
        ?.ingredient_status,
    ).toBe("INACTIVE");
    expect(n.source_diagnostics).not.toContainEqual(
      expect.objectContaining({
        code: "REVIEWED_SOURCE_DECISION_ID_REUSED",
        entity: "ingredients",
        legacy_id: "903",
        severity: "BLOCKER",
      }),
    );
  });
});
