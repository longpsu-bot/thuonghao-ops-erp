import {
  operatorDateRangeError,
  type AtlasOperatorDateRange,
} from "../atlasOperatorDateRange";
import type { AtlasOperation } from "../AtlasOperationStatus";
import type { AtlasModuleExitProps } from "../AtlasModuleExit";
import {
  useAtlasAuthorityFreshness,
  useAtlasAuthorityRefresh,
  staleAuthorityMessage,
} from "../AtlasModuleExit";
import { useConfirmedNeedDraft } from "./useConfirmedNeedDraft";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  confirmedNeedReadbackFromResult,
  confirmedNeedResultHasUnknownWriteOutcome,
  confirmedNeedResultIsStale,
  confirmedNeedResultMessage,
  confirmedNeedResultRequiresEligibilityRefresh,
  confirmedNeedSaveV2Request,
  confirmedNeedSaveV3Request,
  confirmedNeedCorrectionFromWorkbench,
  exactDecimalEqual,
  normalizeConfirmedNeedQuantity,
  loadCompleteConfirmedNeedReview,
  releasedShoppingListReadable,
  shoppingListRangeDates,
  initialConfirmedNeedDraft,
  defaultConfirmedNeedReason,
  type ShoppingListRangeContext,
  needGenerationContinuitySummaryFromResult,
  needGenerationExecutionRequest,
  needGenerationReadbackFromResult,
  needGenerationResultIsStale,
  needGenerationResultMessage,
  planningInputPreflightFromResult,
  type AtlasRpcResult,
  type ConfirmedNeedApi,
  type ConfirmedNeedDraftLine,
  type ConfirmedNeedWorkbenchData,
  type NeedGenerationApi,
  type PlanningInputPreflightData,
  type PreflightApi,
} from "../bridges/confirmedNeed";
import {
  correctionBlocked,
  mondayOf,
  noDemand,
  generatedNoDemand,
  validBatch,
  validPreflight,
} from "./confirmedNeedAuthority";
import { draftLineRequest, historicalQuantity } from "./confirmedNeedDraft";
import type { SchoolCateringProcurementApi } from "../bridges/procurement";
import type { ConfirmedNeedShoppingListImport } from "../bridges/confirmedNeed";
export type ConfirmedNeedWorkbenchProps = AtlasModuleExitProps & {
  authSubject: string | null;
  initialServiceDate: string;
  onServiceDateChange?: (date: string) => void;
  preflightApi: PreflightApi;
  needGenerationApi: NeedGenerationApi;
  confirmedNeedApi: ConfirmedNeedApi;
  onContinueAllocation?: (
    range: AtlasOperatorDateRange,
    schoolIds?: string[],
  ) => void;
  procurementApi?: SchoolCateringProcurementApi;
  onOpenOrders?: (date: string) => void;
  onExportShoppingList?: (
    workbench: ConfirmedNeedWorkbenchData,
    context?: ShoppingListRangeContext,
  ) => Promise<void>;
  onImportShoppingList?: (
    file: File,
    workbench: ConfirmedNeedWorkbenchData,
    drafts: Record<string, ConfirmedNeedDraftLine>,
    context?: ShoppingListRangeContext,
  ) => Promise<ConfirmedNeedShoppingListImport>;
};
type Transition = {
  cancelCorrection?: boolean;
  range?: AtlasOperatorDateRange;
  exit?: () => void;
  date?: string;
  week?: string;
  schoolIds?: string[];
  refresh?: boolean;
};
type Lock = "unknown" | "stale" | "eligibility" | null;
type CorrectionDraft = { context: string; reason: string } | null;
const readFailure = "Không thể tải dữ liệu hiện tại. Hãy thử tải lại.";
export function useConfirmedNeedWorkbench({
  authSubject,
  initialServiceDate,
  onServiceDateChange,
  preflightApi,
  needGenerationApi,
  confirmedNeedApi,
  onContinueAllocation,
  onCommitted,
  freshnessRevision,
}: ConfirmedNeedWorkbenchProps) {
  const freshness = useAtlasAuthorityFreshness(freshnessRevision);
  const [date, setDate] = useState(initialServiceDate);
  const [range, setRange] = useState<AtlasOperatorDateRange>({
    start: initialServiceDate,
    end: initialServiceDate,
  });
  const [rangeError, setRangeError] = useState<string | null>(null);
  const invalidRange = useRef<string | null>(null);
  invalidRange.current = rangeError;
  const [rangeBusy, setRangeBusy] = useState(false);
  const [, updateDays] = useState(0);
  type Day = {
    authorityRevision: number;
    preflight: PlanningInputPreflightData | null;
    workbench: ConfirmedNeedWorkbenchData | null;
    drafts: Record<string, ConfirmedNeedDraftLine>;
    dirty: boolean;
    lock: Lock;
    readError: string | null;
    correction: CorrectionDraft;
    saveReason?: string;
  };
  const days = useRef<Record<string, Day>>({});
  const loadedDate = useRef<string | null>(null);
  const rangeEpoch = useRef(0);
  const dates = shoppingListRangeDates(range);

  useEffect(() => {
    onServiceDateChange?.(date);
  }, [date, onServiceDateChange]);
  const week = mondayOf(date);
  const [schoolIds, setSchoolIds] = useState<string[]>([]);
  const [preflight, setPreflight] = useState<PlanningInputPreflightData | null>(
    null,
  );
  const [workbench, setWorkbench] = useState<ConfirmedNeedWorkbenchData | null>(
    null,
  );
  const [saveReason, setSaveReason] = useState("");
  const [correctionDraft, setCorrectionDraft] = useState<CorrectionDraft>(null);
  const correctionRequest = useRef<{
    signature: string;
    request: ReturnType<typeof confirmedNeedSaveV3Request>;
  } | null>(null);
  const correctionContext = `${authSubject}:${date}:${workbench?.confirmed_need_batch_id}:${workbench?.need_generation_source.run_id}:${workbench?.batch_version}`;
  const correctionMode = correctionDraft?.context === correctionContext;
  const correctionReason = correctionMode ? correctionDraft.reason : "";
  const correctionRead = confirmedNeedCorrectionFromWorkbench(workbench);
  const [operation, setOperation] = useState<
    AtlasOperation & { generationBlocked?: boolean }
  >({
    status: "IDLE",
  });
  const [busy, setBusy] = useState(true);
  const [lock, setLock] = useState<Lock>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [pendingTransition, setPendingTransition] = useState<Transition | null>(
    null,
  );
  const [correlation] = useState(() => crypto.randomUUID());
  const epoch = useRef(0);
  const inFlight = useRef(false);
  const saveNeedsReadback = useRef(false);
  const recoveryInvalidation = useRef(false);
  const {
    drafts,
    setDrafts,
    resetDrafts,
    search,
    setSearch,
    filter,
    setFilter,
    differencesOnly,
    setDifferencesOnly,
    changedLines,
    dirty: quantityDirty,
    errors,
    schools,
    visibleLines,
    hiddenDirtyCount,
    hiddenQuantityErrors,
  } = useConfirmedNeedDraft(
    workbench,
    schoolIds,
    correctionMode ? correctionReason : undefined,
  );
  const dirty =
    quantityDirty || Boolean(correctionMode && correctionReason.trim());
  if (loadedDate.current === date)
    days.current[date] = {
      authorityRevision: freshness.accepted,
      preflight,
      workbench,
      drafts,
      dirty,
      lock,
      readError,
      saveReason,
      correction: correctionMode ? correctionDraft : null,
    };
  const allDirty =
    dirty ||
    Object.entries(days.current).some(
      ([d, day]) => d !== date && dates.includes(d) && day.dirty,
    );
  useEffect(() => {
    days.current = {};
    loadedDate.current = null;
  }, [authSubject, preflightApi, confirmedNeedApi]);
  const shoppingContext = useRef({
    freshnessRevision: freshness.revision,
    stale: freshness.stale,
    range,
    allDirty,
    rangeBusy,
    rangeError,
    date,
    workbench,
    drafts,
    dirty,
    busy,
    lock,
    authSubject,
  });
  shoppingContext.current = {
    freshnessRevision: freshness.revision,
    stale: freshness.stale,
    range,
    allDirty,
    rangeBusy,
    rangeError,
    date,
    workbench,
    drafts,
    dirty,
    busy,
    lock,
    authSubject,
  };
  const adopt = useCallback(
    (b: ConfirmedNeedWorkbenchData) => {
      correctionRequest.current = null;
      setWorkbench(b);
      resetDrafts(b);
      setSaveReason("");
      setCorrectionDraft(null);
    },
    [resetDrafts],
  );
  const loadBatch = useCallback(
    async (p: PlanningInputPreflightData) => {
      if (!authSubject || !p.current_need?.confirmed_need_batch_id) return null;
      const b = await loadCompleteConfirmedNeedReview(
        confirmedNeedApi,
        authSubject,
        p.current_need.confirmed_need_batch_id,
        date,
      );
      if (!validBatch(b, p, date)) throw new Error(readFailure);
      return b;
    },
    [authSubject, confirmedNeedApi, correlation, date],
  );
  const failRead = useCallback((message: string) => {
    setReadError(message);
    setLock((current) => current ?? "eligibility");
  }, []);
  const recover = useCallback(async () => {
    if (inFlight.current || invalidRange.current) return;
    const readRevision = freshness.capture();
    const requestEpoch = ++epoch.current;
    inFlight.current = true;
    setBusy(true);
    setReadError(null);
    try {
      if (!authSubject) {
        failRead("Vui lòng đăng nhập để xem nhu cầu.");
        return;
      }
      const r = await preflightApi.preflight(
        authSubject,
        correlation,
        date,
        date,
      );
      if (epoch.current !== requestEpoch || invalidRange.current) return;
      const p = planningInputPreflightFromResult(r);
      if (!validPreflight(p, date)) {
        failRead(
          r.kind === "success" ? readFailure : confirmedNeedResultMessage(r),
        );
        return;
      }
      const requiresBatch =
        (p.downstream_currentness === "CURRENT" && !generatedNoDemand(p)) ||
        saveNeedsReadback.current;
      const b = requiresBatch ? await loadBatch(p) : null;
      if (epoch.current !== requestEpoch) return;
      if (requiresBatch && !b) {
        failRead(readFailure);
        return;
      }
      loadedDate.current = date;
      setPreflight(p);
      if (b && p.downstream_currentness === "CURRENT") adopt(b);
      else {
        setWorkbench(null);
        setSaveReason("");
        setDrafts({});
      }
      setLock(null);
      freshness.acknowledge(readRevision);
      if (recoveryInvalidation.current) {
        recoveryInvalidation.current = false;
        onCommitted?.();
      }
      saveNeedsReadback.current = false;
      setNotice(null);
      setOperation({ status: "IDLE" });
    } catch (e) {
      if (epoch.current === requestEpoch) {
        failRead(e instanceof Error ? e.message : readFailure);
      }
    } finally {
      if (epoch.current === requestEpoch) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }, [
    authSubject,
    preflightApi,
    correlation,
    date,
    loadBatch,
    adopt,
    failRead,
  ]);
  useEffect(() => {
    const cached = days.current[date];
    if (cached) {
      inFlight.current = false;
      saveNeedsReadback.current = false;
      loadedDate.current = date;
      setPreflight(cached.preflight);
      setWorkbench(cached.workbench);
      setDrafts(cached.drafts);
      setLock(cached.lock);
      setReadError(cached.readError);
      setSaveReason(cached.saveReason ?? "");
      setCorrectionDraft(cached.correction);
      freshness.acknowledge(cached.authorityRevision);
      setBusy(false);
      setNotice(null);
      setOperation({ status: "IDLE" });
      return () => {
        epoch.current++;
      };
    }
    loadedDate.current = null;
    setOperation({ status: "IDLE" });
    setPreflight(null);
    setWorkbench(null);
    setSaveReason("");
    setCorrectionDraft(null);
    setDrafts({});
    setLock(null);
    setNotice(null);
    inFlight.current = false;
    saveNeedsReadback.current = false;
    void recover();
    return () => {
      epoch.current++;
    };
  }, [recover]);
  useEffect(() => {
    for (const [day, cached] of Object.entries(days.current))
      if (
        !cached.dirty &&
        !cached.lock &&
        cached.authorityRevision !== freshness.revision
      )
        delete days.current[day];
  }, [freshnessRevision]);
  useAtlasAuthorityRefresh(
    freshness,
    allDirty || busy || Boolean(lock) || Boolean(readError) || rangeBusy,
    recover,
  );
  useEffect(() => {
    const readRevision = freshness.capture();
    const token = ++rangeEpoch.current;
    const pending = shoppingListRangeDates(range).filter(
      (d) => d !== date && !days.current[d],
    );
    if (invalidRange.current || !authSubject || !pending.length) {
      setRangeBusy(false);
      return;
    }
    setRangeBusy(true);
    void Promise.all(
      pending.map(async (day) => {
        try {
          const p = planningInputPreflightFromResult(
            await preflightApi.preflight(authSubject, correlation, day, day),
          );
          if (token !== rangeEpoch.current) return;
          if (!validPreflight(p, day)) throw new Error(readFailure);
          const b =
            p.downstream_currentness === "CURRENT" &&
            !generatedNoDemand(p) &&
            p.current_need?.confirmed_need_batch_id
              ? await loadCompleteConfirmedNeedReview(
                  confirmedNeedApi,
                  authSubject,
                  p.current_need.confirmed_need_batch_id,
                  day,
                )
              : null;
          if (
            p.downstream_currentness === "CURRENT" &&
            !generatedNoDemand(p) &&
            (!b || !validBatch(b, p, day))
          )
            throw new Error(readFailure);
          if (token !== rangeEpoch.current) return;
          days.current[day] = {
            authorityRevision: readRevision,
            preflight: p,
            workbench: b,
            drafts: Object.fromEntries(
              (b?.lines ?? []).map((l) => [
                l.confirmed_need_line_id,
                initialConfirmedNeedDraft(l),
              ]),
            ),
            dirty: false,
            lock: null,
            readError: null,
            correction: null,
          };
        } catch (error) {
          if (token !== rangeEpoch.current) return;
          days.current[day] = {
            authorityRevision: readRevision,
            preflight: null,
            workbench: null,
            drafts: {},
            dirty: false,
            lock: "eligibility",
            readError: error instanceof Error ? error.message : readFailure,
            correction: null,
          };
        }
      }),
    ).then(() => {
      if (token === rangeEpoch.current) {
        setRangeBusy(false);
        updateDays((v) => v + 1);
      }
    });
    return () => {
      rangeEpoch.current++;
    };
  }, [
    range,
    authSubject,
    preflightApi,
    confirmedNeedApi,
    correlation,
    freshnessRevision,
  ]);
  const released =
    workbench?.authoritative_batch_status === "RELEASED_FOR_PURCHASE_HANDOFF";
  const sourceCurrent = Boolean(
    authSubject &&
    preflight?.downstream_currentness === "CURRENT" &&
    workbench &&
    validBatch(workbench, preflight, date) &&
    preflight.readiness_state === "READY" &&
    !workbench.lines.some((l) => l.source_stale || l.blockers.length > 0),
  );
  const current = sourceCurrent && workbench?.blockers.length === 0;
  // This legacy blocker describes ordinary v2 review. Only the separate backend
  // v3 action can admit correction, with every other blocker still respected.
  const correctionCurrent =
    sourceCurrent &&
    correctionRead?.allowed === true &&
    workbench?.blockers.every(
      (issue) => issue.code === "CONFIRMED_NEED_BATCH_NOT_REVIEWABLE",
    );
  const editable =
    !freshness.stale &&
    !rangeError &&
    ((correctionMode && correctionCurrent) ||
      (!correctionMode &&
        current &&
        !released &&
        workbench?.editing_allowed === true &&
        workbench.allowed_actions.save_confirmed_needs === true)) &&
    !busy &&
    !lock;
  const canReview =
    editable &&
    changedLines.length > 0 &&
    !Object.values(errors).some((error) => error.field === "quantity");
  const canSave =
    canReview &&
    (!correctionMode || Boolean(correctionReason.trim())) &&
    !Object.keys(errors).length;
  const hasAdjustedDraft = changedLines.some(
    (line) =>
      drafts[line.confirmed_need_line_id]?.reason_code !== "PROPOSAL_ACCEPTED",
  );
  useEffect(() => {
    if (!hasAdjustedDraft) setSaveReason("");
  }, [hasAdjustedDraft]);
  const canStartCorrection =
    !freshness.stale &&
    correctionCurrent &&
    !rangeError &&
    !busy &&
    !lock &&
    !dirty &&
    correctionRead?.allowed === true;
  const canContinue =
    !freshness.stale &&
    !rangeError &&
    (current || correctionCurrent) &&
    !allDirty &&
    !rangeBusy &&
    !Object.keys(errors).length &&
    !busy &&
    !lock &&
    Boolean(onContinueAllocation);
  const canGenerate = Boolean(
    !operation.generationBlocked &&
    !freshness.stale &&
    !rangeError &&
    authSubject &&
    preflight &&
    validPreflight(preflight, date) &&
    preflight.readiness_state === "READY" &&
    !noDemand(preflight) &&
    ["NOT_GENERATED", "OUTDATED"].includes(preflight.downstream_currentness) &&
    (preflight.downstream_currentness !== "OUTDATED" ||
      Boolean(preflight.current_need?.need_generation_run_id)) &&
    !correctionBlocked(preflight) &&
    !busy &&
    !lock,
  );
  const edit = (id: string, change: Partial<ConfirmedNeedDraftLine>) => {
    const line = workbench?.lines.find((l) => l.confirmed_need_line_id === id);
    if (invalidRange.current || !editable || !line || historicalQuantity(line))
      return;
    const accepted = correctionMode
      ? {
          ...(change.exact_quantity !== undefined
            ? { exact_quantity: change.exact_quantity }
            : {}),
          ...(change.quantity_entered !== undefined
            ? { quantity_entered: change.quantity_entered }
            : {}),
        }
      : change;
    setDrafts((d) => {
      const draft = { ...d[id]!, ...accepted };
      if (
        !correctionMode &&
        change.exact_quantity !== undefined &&
        change.reason_code === undefined
      ) {
        draft.reason_code = defaultConfirmedNeedReason(
          line,
          draft,
          change.exact_quantity,
        );
        if (
          !line.current_decision_id &&
          draft.reason_code === "PROPOSAL_ACCEPTED" &&
          change.reason_note === undefined
        )
          draft.reason_note = "";
      }
      return { ...d, [id]: draft };
    });
  };
  const classifyFailure = (r: AtlasRpcResult, generation = false) => {
    recoveryInvalidation.current = confirmedNeedResultHasUnknownWriteOutcome(r);
    if (generation) {
      const unknown =
        r.kind === "success" || confirmedNeedResultHasUnknownWriteOutcome(r);
      const message = unknown
        ? "Chưa xác định được kết quả. Tải lại để xác nhận trước khi gửi yêu cầu khác."
        : needGenerationResultMessage(r);
      setOperation(
        unknown
          ? { status: "UNKNOWN_OUTCOME", message }
          : {
              status: "FAILED",
              message,
              generationBlocked:
                r.kind === "backend_error" &&
                r.error.error_code === "NEED_GENERATION_HAS_BLOCKERS" &&
                !r.error.retryable,
              failureKind:
                r.kind === "backend_error" && r.error.retryable === true
                  ? "retryable"
                  : "business",
            },
      );
    }
    if (
      confirmedNeedResultIsStale(r) ||
      (generation && needGenerationResultIsStale(r))
    )
      setLock("stale");
    else if (
      confirmedNeedResultRequiresEligibilityRefresh(r) ||
      r.kind === "auth_error"
    )
      setLock("eligibility");
    else if (
      r.kind === "success" ||
      confirmedNeedResultHasUnknownWriteOutcome(r)
    )
      setLock("unknown");
    setNotice(
      r.kind === "success"
        ? "Chưa xác định được kết quả. Tải lại để xác nhận."
        : generation
          ? needGenerationResultMessage(r)
          : confirmedNeedResultMessage(r),
    );
  };
  const save = async () => {
    if (
      invalidRange.current ||
      !canSave ||
      !authSubject ||
      !workbench ||
      !preflight ||
      inFlight.current
    )
      return;
    setOperation({ status: "IDLE" });
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    const requestEpoch = epoch.current;
    const lines = changedLines
      .filter(
        (line) =>
          !correctionMode ||
          !exactDecimalEqual(
            line.confirmed_quantity_after ?? "",
            normalizeConfirmedNeedQuantity(
              drafts[line.confirmed_need_line_id]!.exact_quantity,
            ) ?? "",
          ),
      )
      .map((line) => {
        const draft = drafts[line.confirmed_need_line_id]!;
        return draftLineRequest(
          line,
          correctionMode
            ? {
                ...draft,
                reason_code: "OPERATIONAL_QUANTITY_ADJUSTMENT",
                reason_note: correctionReason,
              }
            : draft,
        );
      });
    if (correctionMode && (!correctionRead?.allowed || !lines.length)) {
      inFlight.current = false;
      setBusy(false);
      return;
    }
    const signature = correctionMode
      ? JSON.stringify([
          authSubject,
          workbench.confirmed_need_batch_id,
          workbench.batch_version,
          lines,
          correctionRead!.binding,
        ])
      : null;
    const request = correctionMode
      ? correctionRequest.current?.signature === signature
        ? correctionRequest.current.request
        : confirmedNeedSaveV3Request(
            authSubject,
            correlation,
            workbench.confirmed_need_batch_id,
            workbench.batch_version,
            lines,
            correctionRead!.binding,
          )
      : confirmedNeedSaveV2Request(
          authSubject,
          correlation,
          workbench.confirmed_need_batch_id,
          workbench.batch_version,
          lines,
          hasAdjustedDraft ? saveReason : null,
        );
    if (correctionMode)
      correctionRequest.current = {
        signature: signature!,
        request: request as ReturnType<typeof confirmedNeedSaveV3Request>,
      };
    let correctionCommitted = false;
    try {
      saveNeedsReadback.current = true;
      recoveryInvalidation.current = true;
      const r = await confirmedNeedApi.save(request);
      if (r.kind === "success") {
        recoveryInvalidation.current = false;
        onCommitted?.();
      }
      if (epoch.current !== requestEpoch) return;
      const b = confirmedNeedReadbackFromResult(r);
      if (
        validBatch(b, preflight, date) &&
        b.batch_version > workbench.batch_version
      ) {
        if (correctionMode) {
          correctionCommitted = true;
          const fresh = planningInputPreflightFromResult(
            await preflightApi.preflight(authSubject, correlation, date, date),
          );
          if (epoch.current !== requestEpoch) return;
          if (
            !validPreflight(fresh, date) ||
            fresh.downstream_currentness !== "CURRENT"
          )
            throw new Error(readFailure);
          const canonical = await loadBatch(fresh);
          if (epoch.current !== requestEpoch) return;
          if (!canonical || canonical.batch_version < b.batch_version)
            throw new Error(readFailure);
          setPreflight(fresh);
          adopt(canonical);
        } else adopt(b);
        saveNeedsReadback.current = false;
        setLock(null);
        setNotice(
          correctionMode
            ? "Đã lưu điều chỉnh nhu cầu. Đơn nhà cung cấp chưa được phát hành lại; kiểm tra phân bổ và mua hàng."
            : "Đã lưu thay đổi.",
        );
      } else classifyFailure(r);
    } catch {
      if (epoch.current === requestEpoch) {
        setLock(correctionCommitted ? "eligibility" : "unknown");
        setNotice(
          correctionCommitted
            ? "Đã lưu điều chỉnh. Chưa tải được dữ liệu hiện tại; tải lại trước khi tiếp tục."
            : "Chưa xác định được kết quả lưu. Tải lại để xác nhận.",
        );
      }
    } finally {
      if (epoch.current === requestEpoch) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  };
  const generate = async () => {
    if (
      invalidRange.current ||
      !canGenerate ||
      !authSubject ||
      !preflight ||
      inFlight.current
    )
      return;
    inFlight.current = true;
    setBusy(true);
    setOperation({
      status: "RUNNING",
      startedAt: Date.now(),
      action:
        preflight.downstream_currentness === "OUTDATED"
          ? "Đang cập nhật nhu cầu…"
          : "Đang tạo nhu cầu…",
    });
    setNotice(null);
    const requestEpoch = epoch.current;
    const request = needGenerationExecutionRequest(
      authSubject,
      correlation,
      preflight.current_need?.need_generation_run_version ?? 1,
      date,
      preflight.current_need?.need_generation_run_id ?? null,
    );
    try {
      recoveryInvalidation.current = true;
      const r = await needGenerationApi.execute(request);
      if (r.kind === "success") {
        recoveryInvalidation.current = false;
        onCommitted?.();
      }
      if (epoch.current !== requestEpoch) return;
      if (r.kind !== "success") {
        classifyFailure(r, true);
        return;
      }
      const p = planningInputPreflightFromResult(r);
      const need = needGenerationReadbackFromResult(r);
      if (
        !validPreflight(p, date) ||
        p.downstream_currentness !== "CURRENT" ||
        !p.current_need ||
        !need ||
        need.period.period_start !== date ||
        need.period.period_end !== date ||
        need.selected_run?.need_generation_run_id !==
          p.current_need.need_generation_run_id ||
        need.materialization.confirmed_need_batch_id !==
          p.current_need.confirmed_need_batch_id
      ) {
        classifyFailure(r, true);
        return;
      }
      if (generatedNoDemand(p)) {
        if (
          need.selected_run?.status !== "RELEASED_FOR_CONFIRMATION" ||
          need.selected_run.version !==
            p.current_need.need_generation_run_version ||
          !need.selected_run.release_snapshot_id ||
          need.selected_run.release_snapshot_id !==
            p.current_need.need_generation_release_snapshot_id ||
          need.grouped_requirements.some(
            (group) => group.total_theoretical_quantity !== 0,
          )
        ) {
          classifyFailure(r, true);
          return;
        }
        setPreflight(p);
        setWorkbench(null);
        setSaveReason("");
        setDrafts({});
        setLock(null);
        setOperation({ status: "SUCCEEDED", message: "Không có nhu cầu." });
        setNotice("Không có nhu cầu.");
        return;
      }
      const b = await loadBatch(p);
      if (epoch.current !== requestEpoch) return;
      if (!b) {
        classifyFailure(r, true);
        return;
      }
      setPreflight(p);
      adopt(b);
      setLock(null);
      const counts = needGenerationContinuitySummaryFromResult(r);
      setOperation({
        status: "SUCCEEDED",
        message:
          `${preflight.downstream_currentness === "OUTDATED" ? "Đã cập nhật nhu cầu." : "Đã tạo nhu cầu."} ${b.line_counts.total} dòng nhu cầu đã sẵn sàng để xác nhận.` +
          (preflight.downstream_currentness === "OUTDATED" && counts
            ? ` ${counts.needsReview} dòng cần rà soát · ${counts.carriedForward} xác nhận được giữ nguyên.`
            : ""),
      });
      setNotice(
        preflight.downstream_currentness === "OUTDATED" && counts
          ? `Đã cập nhật nhu cầu · ${counts.needsReview} dòng cần rà soát · ${counts.carriedForward} xác nhận được giữ nguyên`
          : "Đã tạo nhu cầu.",
      );
    } catch {
      if (epoch.current === requestEpoch) {
        setLock("unknown");
        setOperation({
          status: "UNKNOWN_OUTCOME",
          message:
            "Chưa xác định được kết quả tạo nhu cầu. Tải lại để xác nhận trước khi gửi yêu cầu khác.",
        });
        setNotice(
          "Chưa xác định được kết quả tạo nhu cầu. Tải lại để xác nhận.",
        );
      }
    } finally {
      if (epoch.current === requestEpoch) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  };
  const applyTransition = (t: Transition) => {
    if (t.cancelCorrection || t.schoolIds || t.exit || t.date || t.week)
      setCorrectionDraft(null);
    if (t.cancelCorrection && workbench) resetDrafts(workbench);
    if (t.exit) {
      t.exit();
      return;
    }
    if (t.range) {
      for (const key of Object.keys(days.current))
        if (key < t.range.start || key > t.range.end) delete days.current[key];
      setRange(t.range);
      if (date < t.range.start || date > t.range.end) setDate(t.range.start);
    }
    if (t.schoolIds) setSchoolIds(t.schoolIds);
    if (t.week) setDate(mondayOf(t.week));
    else if (t.date) {
      setDate(t.date);
      setRange({ start: t.date, end: t.date });
    }
    if (t.refresh) void recover();
  };
  const transition = (t: Transition) => {
    if (
      busy ||
      lock ||
      (invalidRange.current && (t.refresh || t.date || t.week))
    )
      return;
    const leavesDirty = t.range
      ? Object.entries(days.current).some(
          ([day, state]) =>
            state.dirty && (day < t.range!.start || day > t.range!.end),
        )
      : t.exit || t.date || t.week
        ? allDirty
        : dirty;
    if (leavesDirty) setPendingTransition(t);
    else applyTransition(t);
  };
  const discardTransition = () => {
    if (!pendingTransition) return;
    const shouldDiscard = (day: string) =>
      pendingTransition.range
        ? day < pendingTransition.range.start ||
          day > pendingTransition.range.end
        : pendingTransition.exit ||
            pendingTransition.date ||
            pendingTransition.week
          ? true
          : day === date;
    if (workbench && shouldDiscard(date)) {
      resetDrafts(workbench);
      setSaveReason("");
    }
    for (const [dayDate, day] of Object.entries(days.current))
      if (day.workbench && shouldDiscard(dayDate)) {
        day.correction = null;
        day.saveReason = "";
        day.drafts = Object.fromEntries(
          day.workbench.lines.map((l) => [
            l.confirmed_need_line_id,
            initialConfirmedNeedDraft(l),
          ]),
        );
        day.dirty = false;
      }
    const next = pendingTransition;
    setPendingTransition(null);
    applyTransition(next);
  };
  const requestRefresh = () => {
    if (busy || invalidRange.current) return;
    if (dirty) setPendingTransition({ refresh: true });
    else void recover();
  };
  useEffect(() => {
    if (!allDirty && !lock && operation.status !== "RUNNING") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [allDirty, lock, operation.status]);
  return {
    range,
    rangeError,
    rangeBusy,
    allDirty,
    days: dates.map((day) => ({
      date: day,
      ...(day === date
        ? { preflight, workbench, drafts, dirty, lock, readError }
        : days.current[day]),
    })),
    changeRange: (next: AtlasOperatorDateRange) => {
      const error = operatorDateRangeError(next);
      setRangeError(error);
      invalidRange.current = error;
      if (error) {
        rangeEpoch.current++;
        setRangeBusy(false);
        return;
      }
      transition({ range: next });
    },
    selectDay: (next: string) => {
      if (
        !busy &&
        !inFlight.current &&
        !rangeError &&
        !lock &&
        dates.includes(next) &&
        days.current[next]
      )
        setDate(next);
    },
    shoppingRangeContext: {
      range,
      workbenches: dates.flatMap((d) =>
        days.current[d]?.workbench ? [days.current[d]!.workbench!] : [],
      ),
      drafts: Object.assign(
        {},
        ...dates.map((d) => days.current[d]?.drafts ?? {}),
      ),
      onSkippedDates: (skipped: string[]) =>
        setNotice(
          skipped.length
            ? `Không có nhu cầu: ${skipped.join(", ")}. Đã bỏ qua khi xuất.`
            : null,
        ),
      isCurrent: () =>
        !shoppingContext.current.stale &&
        !invalidRange.current &&
        !shoppingContext.current.rangeError &&
        shoppingContext.current.authSubject === authSubject &&
        shoppingContext.current.workbench === workbench &&
        shoppingContext.current.range === range &&
        !shoppingContext.current.allDirty &&
        !shoppingContext.current.rangeBusy &&
        shoppingContext.current.date === date &&
        shoppingContext.current.drafts === drafts &&
        !shoppingContext.current.dirty &&
        !shoppingContext.current.busy &&
        !shoppingContext.current.lock &&
        !rangeBusy &&
        !allDirty,
    } satisfies ShoppingListRangeContext,
    canExportShoppingList:
      !allDirty &&
      !rangeBusy &&
      !busy &&
      !lock &&
      !freshness.stale &&
      !rangeError &&
      (editable ||
        (sourceCurrent &&
          workbench &&
          releasedShoppingListReadable(workbench))),
    operation,
    date,
    week,
    schoolIds,
    preflight,
    workbench,
    drafts,
    busy,
    lock,
    notice: freshness.stale && !lock ? staleAuthorityMessage : notice,
    stale: freshness.stale,
    requestRefresh,
    readError,
    search,
    setSearch,
    filter,
    setFilter,
    differencesOnly,
    setDifferencesOnly,
    schools,
    visibleLines,
    changedLines,
    hiddenDirtyCount,
    hiddenQuantityErrors,
    revealQuantityError: () => {
      const line = hiddenQuantityErrors[0];
      if (!line) return;
      setSearch("");
      setFilter("all");
      if (schoolIds.length && !schoolIds.includes(line.school.id))
        setSchoolIds([]);
    },
    dirty,
    saveReason,
    setSaveReason,
    correctionRead,
    correctionMode,
    correctionReason,
    canStartCorrection,
    startCorrection: () => {
      if (canStartCorrection && !inFlight.current)
        setCorrectionDraft({ context: correctionContext, reason: "" });
    },
    setCorrectionReason: (reason: string) => {
      if (correctionMode && editable)
        setCorrectionDraft({ context: correctionContext, reason });
    },
    cancelCorrection: () => transition({ cancelCorrection: true }),
    errors,
    released,
    editable,
    canReview,
    canSave,
    canGenerate,
    canContinue,
    edit,
    save,
    generate,
    recover,
    requestExit: (exit: () => void) => {
      if (busy || inFlight.current || lock) return;
      transition({ exit });
    },
    transition,
    pendingTransition,
    cancelTransition: () => setPendingTransition(null),
    discardTransition,
    continueAllocation: () => {
      if (!invalidRange.current && canContinue && !inFlight.current)
        onContinueAllocation?.(range, schoolIds);
    },
    captureShoppingListImport: () => {
      const expected = shoppingContext.current;
      return (imported: ConfirmedNeedShoppingListImport) => {
        const current = shoppingContext.current;
        if (
          allDirty ||
          rangeBusy ||
          expected.rangeError ||
          expected.stale ||
          current.stale ||
          current.freshnessRevision !== expected.freshnessRevision ||
          current.rangeError ||
          expected.dirty ||
          expected.busy ||
          expected.lock ||
          !expected.workbench?.editing_allowed ||
          current.range !== expected.range ||
          current.allDirty ||
          current.rangeBusy ||
          current.date !== expected.date ||
          current.workbench !== expected.workbench ||
          current.drafts !== expected.drafts ||
          current.authSubject !== expected.authSubject ||
          current.dirty ||
          current.busy ||
          current.lock
        )
          throw new Error(
            "Dữ liệu hoặc bản nháp đã thay đổi trong khi nhập. Hãy tải lại và chọn file một lần nữa.",
          );
        setOperation({ status: "IDLE" });
        if (imported.changedLineIds.length) {
          for (const day of Object.values(days.current))
            if (day.workbench) {
              day.drafts = Object.fromEntries(
                day.workbench.lines.map((l) => [
                  l.confirmed_need_line_id,
                  imported.drafts[l.confirmed_need_line_id] ??
                    day.drafts[l.confirmed_need_line_id]!,
                ]),
              );
              day.dirty = day.workbench.lines.some((l) =>
                imported.changedLineIds.includes(l.confirmed_need_line_id),
              );
            }
          setDrafts(days.current[date]?.drafts ?? imported.drafts);
          updateDays((v) => v + 1);
        }
        setNotice(
          `Đã nhập ${imported.changedLineIds.length} thay đổi vào bản nháp.`,
        );
      };
    },
  };
}
