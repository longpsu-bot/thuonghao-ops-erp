import { AtlasOperationStatus } from "../AtlasOperationStatus";
import {
  Box,
  Button,
  Checkbox,
  Field,
  Flex,
  Grid,
  Input,
  NativeSelect,
  Text,
} from "@chakra-ui/react";
import { FileArrowDown } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState, useImperativeHandle } from "react";
import { useAtlasWorkbenchStatus } from "../AtlasModuleExit";
import { AtlasDateRangeInput } from "../AtlasDateRangeInput";
import {
  AtlasWorkbar,
  AtlasWorkbarActions,
  AtlasWorkbarField,
} from "../AtlasWorkbar";
import { AtlasRefreshButton } from "../AtlasRefreshButton";
import { AtlasSchoolScope } from "../AtlasSchoolScope";
import { AtlasTaskContext } from "../AtlasTaskContext";
import { AtlasXlsxPicker } from "../AtlasXlsxPicker";
import {
  useConfirmedNeedWorkbench,
  type ConfirmedNeedWorkbenchProps,
} from "./useConfirmedNeedWorkbench";
import { noDemand, preflightMessage } from "./confirmedNeedAuthority";
import type { ConfirmedNeedLine } from "../bridges/confirmedNeed";
import { ConfirmedNeedTable } from "./ConfirmedNeedTable";
import { ConfirmedNeedIssuedOrders } from "./ConfirmedNeedIssuedOrders";
import { ConfirmedNeedDirtyExitDialog } from "./ConfirmedNeedDirtyExitDialog";
import {
  ConfirmedNeedCorrectionPanel,
  ConfirmedNeedSaveReview,
} from "./ConfirmedNeedCorrection";
import { ConfirmedNeedCommandFeedback } from "./ConfirmedNeedCommandFeedback";
import { ConfirmedNeedSupportDetail } from "./ConfirmedNeedSupportDetail";
import {
  focusFirstCompactFilter,
  preserveCompactFilterFocusOrder,
} from "../compactFilterFocus";
const viDate = (date: string) => date.split("-").reverse().join("/");

function revealSelectedDay(button: HTMLButtonElement | null) {
  const strip = button?.parentElement;
  if (!strip || !button) return;
  const reveal = () => {
    if (strip.scrollWidth > strip.clientWidth)
      strip.scrollLeft =
        button.offsetLeft - (strip.clientWidth - button.offsetWidth) / 2;
  };
  reveal();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(reveal);
  observer.observe(strip);
  return () => observer.disconnect();
}

export function ConfirmedNeedWorkbench(props: ConfirmedNeedWorkbenchProps) {
  const c = useConfirmedNeedWorkbench(props);
  useImperativeHandle(props.exitRef, () => ({ requestExit: c.requestExit }));
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [utilitiesOpen, setUtilitiesOpen] = useState(false);
  const utilitiesId = useId();
  const inputPrefix = useId();
  const [review, setReview] = useState<{
    context: string;
    lines: ConfirmedNeedLine[];
  } | null>(null);
  const reviewTrigger = useRef<HTMLButtonElement | null>(null);
  const [dateReset, setDateReset] = useState(0);
  const dateField = useRef<HTMLDivElement>(null);
  const cancelledDate = useRef(false);
  useEffect(() => {
    if (c.pendingTransition) {
      cancelledDate.current = false;
      return;
    }
    if (!cancelledDate.current) return;
    // Restore after the replacement field commits and the dialog trap closes.
    const frame = requestAnimationFrame(() => {
      dateField.current
        ?.querySelector<HTMLElement>('[data-part="trigger"]')
        ?.focus({ preventScroll: true });
      cancelledDate.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [c.pendingTransition, dateReset]);
  const [workbookBusy, setWorkbookBusy] = useState(false);
  const [workbookError, setWorkbookError] = useState<string | null>(null);
  useAtlasWorkbenchStatus(props.onWorkspaceStatus, {
    unsaved: c.allDirty,
    blocked: c.busy || Boolean(c.lock) || workbookBusy,
    attention: c.lock
      ? "Cần xác nhận dữ liệu hiện tại"
      : c.busy || workbookBusy
        ? "Đang xử lý"
        : undefined,
  });
  const compactFilters = useRef<HTMLDivElement>(null);
  const compactFilterTrigger = useRef<HTMLButtonElement>(null);
  const compactFilterOnward = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (filtersOpen) focusFirstCompactFilter(compactFilters.current);
  }, [filtersOpen]);
  const contextKey = `${c.date}:${c.workbench?.confirmed_need_batch_id}:${c.workbench?.need_generation_source.run_id}:${c.workbench?.batch_version}`;
  const correctionContext = `${props.authSubject}:${contextKey}`;
  const adjustmentLines = c.changedLines.filter((line) => {
    const id = line.confirmed_need_line_id;
    const draft = c.drafts[id]!;
    return (
      c.correctionMode ||
      draft.reason_code !== "PROPOSAL_ACCEPTED" ||
      Boolean(draft.reason_note.trim()) ||
      Boolean(c.errors[id])
    );
  });
  function openReview(trigger: HTMLButtonElement) {
    const lines = adjustmentLines;
    if (!lines.length) {
      void c.save();
      return;
    }
    reviewTrigger.current = trigger;
    setReview({ context: correctionContext, lines });
  }
  const detailOpen = detailKey === contextKey;
  const contextDisabled = c.busy || Boolean(c.lock) || workbookBusy;
  const dateSummary = viDate(c.date);
  const scopeSummary =
    c.readError && !c.workbench
      ? "Không xác định"
      : c.schoolIds.length
        ? `${c.schoolIds.length} trường`
        : "Tất cả trường";
  const filterSummary = {
    all: "Tất cả",
    needs_review: "Cần rà soát",
    carried_forward: "Giữ nguyên",
  }[c.filter];
  const dayControls = (
    <Flex
      role="group"
      aria-label="Ngày trong khoảng"
      minW="var(--atlas-layout-zero, 0)"
      gridColumn="1"
      gridRow="1"
      flexBasis={c.days.length > 1 ? "full" : undefined}
      px="xs"
      py={c.days.length > 1 ? "xs" : undefined}
      gap="xs"
      overflowX={c.days.length > 1 ? "auto" : undefined}
      position="relative"
    >
      {c.days.map((day) => (
        <Button
          key={day.date}
          ref={
            day.date === c.date && c.days.length > 1 && !c.rangeBusy
              ? revealSelectedDay
              : undefined
          }
          size="sm"
          flexShrink="0"
          variant={day.date === c.date ? "secondary" : "tertiary"}
          aria-pressed={day.date === c.date}
          disabled={
            contextDisabled ||
            Boolean(c.rangeError) ||
            c.rangeBusy ||
            (!day.preflight && !day.readError)
          }
          onClick={() => c.selectDay(day.date)}
        >
          {viDate(day.date).slice(0, 5)} ·{" "}
          {day.dirty
            ? "Chưa lưu"
            : day.readError
              ? "Lỗi tải"
              : !day.preflight
                ? "Đang tải"
                : noDemand(day.preflight ?? null)
                  ? "Không có nhu cầu"
                  : day.preflight?.readiness_state === "BLOCKED"
                    ? "Cần kiểm tra"
                    : day.preflight?.downstream_currentness === "CURRENT"
                      ? "Đã lập"
                      : day.preflight?.downstream_currentness === "OUTDATED"
                        ? "Cần cập nhật"
                        : "Chưa lập"}
        </Button>
      ))}
    </Flex>
  );
  return (
    <Box
      h="full"
      as="section"
      aria-label="Xác nhận nhu cầu"
      bg="bg.workbench"
      borderRadius="workbench"
      borderWidth="var(--atlas-layout-edge, 1px)"
      borderColor="border.subtle"
      minW="var(--atlas-layout-zero, 0)"
      minH="var(--atlas-layout-zero, 0)"
    >
      <Grid
        h="full"
        templateColumns="minmax(0, 1fr)"
        templateRows="auto minmax(0, 1fr)"
      >
        <AtlasTaskContext
          ariaLabel="Ngữ cảnh xác nhận nhu cầu"
          moduleLabel="Lập nhu cầu"
          jobLabel="Xác nhận nhu cầu"
          compactSummary={`${dateSummary} · ${scopeSummary}`}
          details={[
            { label: "Ngày phục vụ", value: dateSummary },
            { label: "Trường / điểm giao", value: scopeSummary },
          ]}
        />
        <Flex
          direction="column"
          minH="var(--atlas-layout-zero, 0)"
          minW="var(--atlas-layout-zero, 0)"
          overflowY="auto"
          css={{ "& > *": { flexShrink: 0 } }}
        >
          <AtlasWorkbar
            display="grid"
            role="group"
            aria-label="Phạm vi xác nhận nhu cầu"
            bg="bg.toolbar"
            px={{ base: "sm", md: "md" }}
            py="sm"
            gap="sm"
            borderBottomWidth="var(--atlas-layout-edge, 1px)"
            borderColor="border.default"
            templateColumns={{
              base: "minmax(0, 1fr) auto auto",
              lg: "minmax(270px, 1.3fr) minmax(180px, 1.2fr) minmax(180px, 1.2fr) minmax(130px, 0.8fr) auto",
            }}
          >
            <Box
              ref={compactFilters}
              id="confirmed-need-filters"
              display="contents"
              onKeyDown={(event) => {
                if (filtersOpen)
                  preserveCompactFilterFocusOrder(
                    event,
                    compactFilters.current,
                    compactFilterTrigger.current,
                    compactFilterOnward.current,
                  );
              }}
            >
              <AtlasWorkbarField
                ref={dateField}
                display={{ base: filtersOpen ? "block" : "none", lg: "block" }}
                order={{ base: 4, lg: 1 }}
                gridColumn={{ base: "1 / -1", lg: "auto" }}
              >
                <AtlasDateRangeInput
                  key={dateReset}
                  label="Khoảng ngày"
                  value={c.range}
                  error={c.rangeError}
                  disabled={contextDisabled}
                  onValueChange={c.changeRange}
                />
              </AtlasWorkbarField>
              <Box
                display={{ base: filtersOpen ? "block" : "none", lg: "block" }}
                order={{ base: 5, lg: 2 }}
                gridColumn={{ base: "1 / -1", lg: "auto" }}
              >
                <Text textStyle="label" mb="xs">
                  Trường / điểm giao
                </Text>
                <AtlasSchoolScope
                  schools={c.schools}
                  value={c.schoolIds}
                  disabled={contextDisabled || !c.workbench}
                  onApply={(schoolIds) => c.transition({ schoolIds })}
                />
              </Box>
              <Field.Root
                order={{ base: filtersOpen ? 6 : 0, lg: 3 }}
                gridColumn={{ base: filtersOpen ? "1 / -1" : "1", lg: "auto" }}
                minW="var(--atlas-layout-zero, 0)"
                w="full"
              >
                <Field.Label
                  display={{
                    base: filtersOpen ? "block" : "none",
                    lg: "block",
                  }}
                  color="fg.default"
                >
                  Tìm kiếm
                </Field.Label>
                <Input
                  aria-label="Tìm kiếm"
                  placeholder="Nguyên liệu, nơi nhận…"
                  minW="var(--atlas-layout-zero, 0)"
                  w="full"
                  value={c.search}
                  onChange={(e) => c.setSearch(e.target.value)}
                />
              </Field.Root>
              <Field.Root
                display={{ base: filtersOpen ? "block" : "none", lg: "block" }}
                order={{ base: 7, lg: 4 }}
                gridColumn={{ base: "1 / -1", lg: "auto" }}
              >
                <Field.Label>Tình trạng</Field.Label>
                <NativeSelect.Root>
                  <NativeSelect.Field
                    aria-label="Tình trạng"
                    value={c.filter}
                    onChange={(e) => c.setFilter(e.target.value)}
                  >
                    <option value="all">Tất cả</option>
                    <option value="needs_review">Cần rà soát</option>
                    <option value="carried_forward">Giữ nguyên</option>
                  </NativeSelect.Field>
                  <NativeSelect.Indicator />
                </NativeSelect.Root>
              </Field.Root>
            </Box>
            <Button
              ref={compactFilterTrigger}
              display={{ base: "inline-flex", lg: "none" }}
              order="1"
              gridColumn="2"
              variant="secondary"
              minH="var(--atlas-layout-mobile-target, 44px)"
              aria-expanded={filtersOpen}
              aria-controls="confirmed-need-filters"
              onClick={() => setFiltersOpen((open) => !open)}
            >
              Bộ lọc
            </Button>
            <Text
              display={{
                base: filtersOpen || c.filter === "all" ? "none" : "block",
                lg: "none",
              }}
              order="3"
              gridColumn="1 / -1"
              textStyle="helper"
              color="fg.muted"
            >
              Tình trạng: {filterSummary}
            </Text>
            <AtlasWorkbarActions
              ref={compactFilterOnward}
              order={{ base: 2, lg: 5 }}
              gridColumn={{ base: "3", lg: "auto" }}
            >
              <AtlasRefreshButton
                loading={c.busy}
                disabled={Boolean(c.lock) || Boolean(c.rangeError)}
                onClick={c.requestRefresh}
              />
            </AtlasWorkbarActions>
          </AtlasWorkbar>
          {!c.workbench && <Box px="sm">{dayControls}</Box>}
          <AtlasOperationStatus operation={c.operation} />
          <ConfirmedNeedCommandFeedback
            lock={c.lock}
            notice={c.stale || c.operation.status === "IDLE" ? c.notice : null}
            readError={c.readError}
            busy={c.busy || Boolean(c.rangeError)}
            onRecover={c.requestRefresh}
          />
          {c.busy && !c.workbench && c.operation.status !== "RUNNING" ? (
            <Text
              p="md"
              role="status"
              tabIndex={-1}
              data-compact-filter-fallback
            >
              Đang tải nhu cầu…
            </Text>
          ) : !c.workbench ? (
            <Box p="md">
              {c.operation.status === "IDLE" &&
                !c.lock &&
                !c.readError &&
                !c.stale && <Text>{preflightMessage(c.preflight)}</Text>}
              {c.operation.generationBlocked && !c.lock && (
                <Button
                  disabled={Boolean(c.rangeError)}
                  onClick={c.requestRefresh}
                >
                  Tải lại dữ liệu hiện tại
                </Button>
              )}
              {(c.canGenerate || c.operation.status === "RUNNING") && (
                <Button
                  mt="sm"
                  variant="businessPrimary"
                  loading={c.operation.status === "RUNNING"}
                  disabled={!c.canGenerate}
                  onClick={() => void c.generate()}
                >
                  {c.preflight?.downstream_currentness === "OUTDATED"
                    ? "Cập nhật nhu cầu"
                    : "Tạo nhu cầu"}
                </Button>
              )}
            </Box>
          ) : (
            <>
              <Flex
                role="group"
                aria-label="Tiện ích nhu cầu xác nhận"
                display={{ base: "grid", lg: "flex" }}
                gridTemplateColumns="minmax(0, 1fr) auto"
                px="sm"
                py="xs"
                gap="sm"
                justify="flex-start"
                align="center"
                wrap="wrap"
              >
                {dayControls}
                <Text
                  textStyle="helper"
                  color="fg.muted"
                  gridColumn="1 / -1"
                  minW="var(--atlas-layout-zero, 0)"
                >
                  {c.workbench.line_counts.total} dòng
                  {c.workbench.line_counts.needs_review > 0 &&
                    ` · ${c.workbench.line_counts.needs_review} cần rà soát`}
                  {c.workbench.line_counts.confirmed > 0 &&
                    ` · ${c.workbench.line_counts.confirmed} đã xác nhận`}
                  {c.workbench.line_counts.adjusted > 0 &&
                    ` · ${c.workbench.line_counts.adjusted} đã điều chỉnh`}
                  {c.released &&
                    !c.correctionMode &&
                    " · Đã chuyển sang mua hàng · Chỉ đọc"}
                </Text>
                {(!c.released || c.correctionMode || c.differencesOnly) && (
                  <Checkbox.Root
                    display={{
                      base:
                        c.allDirty || c.differencesOnly || utilitiesOpen
                          ? "inline-flex"
                          : "none",
                      lg: "inline-flex",
                    }}
                    minW="var(--atlas-layout-zero, 0)"
                    checked={c.differencesOnly}
                    onCheckedChange={(d) =>
                      c.setDifferencesOnly(d.checked === true)
                    }
                  >
                    <Checkbox.HiddenInput />
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <Checkbox.Label>
                      Chỉ hiển thị thay đổi chưa lưu
                    </Checkbox.Label>
                  </Checkbox.Root>
                )}
                <Button
                  display={{ base: "inline-flex", lg: "none" }}
                  variant="tertiary"
                  ms="var(--atlas-layout-auto, auto)"
                  gridColumn="2"
                  gridRow="1"
                  aria-expanded={utilitiesOpen}
                  aria-controls={utilitiesId}
                  onClick={() => setUtilitiesOpen((open) => !open)}
                >
                  Tiện ích
                </Button>
                <Flex
                  id={utilitiesId}
                  gridColumn="1 / -1"
                  display={{
                    base: utilitiesOpen ? "flex" : "none",
                    lg: "flex",
                  }}
                  align="center"
                  gap="xs"
                  wrap="wrap"
                  flexBasis={{
                    base: "full",
                    lg: "var(--atlas-layout-auto, auto)",
                  }}
                  ms={{ lg: "var(--atlas-layout-auto, auto)" }}
                >
                  <Button
                    variant="utility"
                    size="sm"
                    data-atlas-action-priority="tertiary"
                    aria-expanded={detailOpen}
                    onClick={() => setDetailKey(detailOpen ? null : contextKey)}
                  >
                    {detailOpen
                      ? "Ẩn cách hình thành nhu cầu"
                      : "Xem cách hình thành nhu cầu"}
                  </Button>
                  {props.onExportShoppingList && props.onImportShoppingList && (
                    <Flex
                      role="group"
                      aria-label="Phiếu đi chợ"
                      align="center"
                      gap="xs"
                    >
                      <Text
                        aria-hidden="true"
                        textStyle="helper"
                        color="fg.muted"
                        px="xs"
                      >
                        Phiếu đi chợ
                      </Text>
                      <Button
                        aria-label="Xuất Phiếu đi chợ"
                        size="sm"
                        variant="tertiary"
                        data-atlas-action-priority="tertiary"
                        disabled={workbookBusy || !c.canExportShoppingList}
                        onClick={() => {
                          setWorkbookError(null);
                          setWorkbookBusy(true);
                          void props.onExportShoppingList!(
                            c.workbench!,
                            c.shoppingRangeContext,
                          )
                            .catch((error: unknown) =>
                              setWorkbookError(
                                error instanceof Error
                                  ? error.message
                                  : "Không thể xuất Phiếu đi chợ. Hãy thử lại.",
                              ),
                            )
                            .finally(() => setWorkbookBusy(false));
                        }}
                      >
                        <FileArrowDown aria-hidden="true" />
                        Xuất
                      </Button>
                      <AtlasXlsxPicker
                        aria-label="Nhập Phiếu đi chợ"
                        size="sm"
                        inputLabel="Nhập Phiếu đi chợ .xlsx"
                        variant="tertiary"
                        data-atlas-action-priority="tertiary"
                        disabled={
                          workbookBusy ||
                          c.released ||
                          c.allDirty ||
                          c.rangeBusy ||
                          c.busy ||
                          Boolean(c.lock) ||
                          !c.editable
                        }
                        onFile={(file) => {
                          const apply = c.captureShoppingListImport();
                          setWorkbookError(null);
                          setWorkbookBusy(true);
                          void props.onImportShoppingList!(
                            file,
                            c.workbench!,
                            c.drafts,
                            c.shoppingRangeContext,
                          )
                            .then(apply)
                            .catch((error: unknown) =>
                              setWorkbookError(
                                error instanceof Error
                                  ? error.message
                                  : "Không thể nhập Phiếu đi chợ.",
                              ),
                            )
                            .finally(() => setWorkbookBusy(false));
                        }}
                      >
                        Nhập
                      </AtlasXlsxPicker>
                    </Flex>
                  )}
                  {c.allDirty && props.onExportShoppingList && (
                    <Text textStyle="helper">
                      Hãy lưu thay đổi trước khi xuất hoặc nhập Phiếu đi chợ.
                      Nếu muốn bỏ thay đổi, hãy tải lại dữ liệu.
                    </Text>
                  )}
                </Flex>
              </Flex>
              {workbookError && (
                <Text px="md" pb="xs" role="alert" color="status.danger">
                  {workbookError}
                </Text>
              )}
              {c.dirty && (!c.released || c.correctionMode) && (
                <Text px="md" pb="xs" textStyle="helper" color="fg.primary">
                  Đang chỉnh sửa · chưa lưu
                </Text>
              )}
              {c.hiddenQuantityErrors.length > 0 ? (
                <Flex px="md" pb="xs" gap="sm" align="center" wrap="wrap">
                  <Text role="alert" textStyle="helper" color="status.danger">
                    Có {c.hiddenQuantityErrors.length} dòng sai số lượng đang bị
                    ẩn. Sửa số lượng để lưu.
                  </Text>
                  <Button
                    size="sm"
                    variant="tertiary"
                    disabled={!c.editable}
                    onClick={() => {
                      const target = c.hiddenQuantityErrors[0]!;
                      c.revealQuantityError();
                      requestAnimationFrame(() =>
                        document
                          .getElementById(
                            `${inputPrefix}-${target.confirmed_need_line_id}`,
                          )
                          ?.focus(),
                      );
                    }}
                  >
                    Đến dòng lỗi
                  </Button>
                </Flex>
              ) : (
                c.hiddenDirtyCount > 0 && (
                  <Text
                    px="md"
                    pb="xs"
                    textStyle="helper"
                    color="status.warning"
                  >
                    Có {c.hiddenDirtyCount} thay đổi chưa lưu ngoài bộ lọc hiện
                    tại.
                  </Text>
                )
              )}
              <ConfirmedNeedCorrectionPanel key={contextKey} c={c}>
                {c.correctionRead && props.procurementApi && c.workbench && (
                  <ConfirmedNeedIssuedOrders
                    api={props.procurementApi}
                    authSubject={props.authSubject}
                    workbench={c.workbench}
                    serviceDate={c.date}
                    schoolIds={c.schoolIds}
                    onOpenOrders={props.onOpenOrders}
                  />
                )}
              </ConfirmedNeedCorrectionPanel>
              <ConfirmedNeedTable
                inputPrefix={inputPrefix}
                lines={c.visibleLines}
                drafts={c.drafts}
                errors={c.errors}
                editable={c.editable}
                onEdit={c.edit}
              />
              {detailOpen && props.authSubject && (
                <ConfirmedNeedSupportDetail
                  key={contextKey}
                  api={props.needGenerationApi}
                  authSubject={props.authSubject}
                  date={c.date}
                  runId={c.workbench.need_generation_source.run_id}
                  batchId={c.workbench.confirmed_need_batch_id}
                  lines={c.workbench.lines}
                />
              )}
              <Flex
                role="group"
                aria-label="Thao tác xác nhận nhu cầu"
                data-atlas-persistent-actions="true"
                px="md"
                py="sm"
                gap="sm"
                justify="flex-end"
                align="center"
                wrap="wrap"
                position="sticky"
                bottom="var(--atlas-layout-zero, 0)"
                zIndex="var(--atlas-layout-sticky-header-z, 3)"
                bg="bg.workbench"
                borderTopWidth="var(--atlas-layout-edge, 1px)"
                borderColor="border.subtle"
              >
                <Flex gap="sm" wrap="wrap">
                  {!c.correctionMode && !c.released && c.dirty && (
                    <Button
                      variant="businessPrimary"
                      data-atlas-action-priority="primary"
                      aria-haspopup={
                        adjustmentLines.length ? "dialog" : undefined
                      }
                      disabled={!c.canReview}
                      onClick={(event) => openReview(event.currentTarget)}
                    >
                      Lưu
                    </Button>
                  )}
                  {!c.correctionMode && (c.released || c.correctionRead) && (
                    <Button
                      variant="secondary"
                      disabled={!c.canStartCorrection}
                      onClick={c.startCorrection}
                    >
                      Điều chỉnh nhu cầu đã phát hành
                    </Button>
                  )}
                  {c.correctionMode && (
                    <Button
                      variant="businessPrimary"
                      aria-haspopup={
                        adjustmentLines.length ? "dialog" : undefined
                      }
                      disabled={!c.canReview}
                      onClick={(event) => openReview(event.currentTarget)}
                    >
                      Xem lại điều chỉnh
                    </Button>
                  )}
                  <Button
                    variant={c.dirty ? "secondary" : "businessPrimary"}
                    data-atlas-action-priority={
                      c.dirty ? "secondary" : "primary"
                    }
                    disabled={!c.canContinue}
                    onClick={c.continueAllocation}
                  >
                    Tiếp tục phân bổ NCC
                  </Button>
                </Flex>
              </Flex>
              {!c.correctionMode &&
                c.dirty &&
                !c.workbench.allowed_actions.save_confirmed_needs &&
                c.workbench.disabled_reasons.save_confirmed_needs && (
                  <Text px="md" pb="sm" color="status.warning">
                    {c.workbench.disabled_reasons.save_confirmed_needs}
                  </Text>
                )}
            </>
          )}
          <ConfirmedNeedDirtyExitDialog
            open={Boolean(c.pendingTransition)}
            onCancel={() => {
              if (c.pendingTransition?.date || c.pendingTransition?.range) {
                cancelledDate.current = true;
                setDateReset((value) => value + 1);
              }
              c.cancelTransition();
            }}
            onDiscard={c.discardTransition}
            finalFocusEl={() =>
              cancelledDate.current
                ? (dateField.current?.querySelector<HTMLElement>(
                    '[data-part="trigger"]',
                  ) ?? null)
                : null
            }
          />
          <ConfirmedNeedSaveReview
            c={c}
            open={Boolean(c.editable && review?.context === correctionContext)}
            lines={
              c.editable && review?.context === correctionContext
                ? review.lines
                : []
            }
            onClose={() => setReview(null)}
            finalFocusEl={() => reviewTrigger.current}
          />
        </Flex>
      </Grid>
    </Box>
  );
}
