import {
  Box,
  Button,
  Field,
  Flex,
  Grid,
  Input,
  NativeSelect,
  Tabs,
  Text,
} from "@chakra-ui/react";
import { useEffect, useRef, useState, useImperativeHandle, useId } from "react";
import { useAtlasWorkbenchStatus } from "../AtlasModuleExit";
import type { CSSProperties } from "react";
import { AtlasWeekRangeInput } from "../AtlasWeekRangeInput";
import {
  atlasSecondaryTabList,
  atlasSecondaryTabTrigger,
} from "../AtlasTaskTabs";
import { AtlasRefreshButton } from "../AtlasRefreshButton";
import { AtlasWorkbar, AtlasWorkbarActions } from "../AtlasWorkbar";
import { AtlasSchoolScope } from "../AtlasSchoolScope";
import { foldVietnameseSearch } from "../foldVietnameseSearch";
import { viDate } from "../bridges/planning";
import { PlanningMenuStage } from "./PlanningMenuStage";
import { PlanningAttendanceStage } from "./PlanningAttendanceStage";
import { PlanningPantryStage } from "./PlanningPantryStage";
import { PlanningSourceReview } from "./PlanningSourceReview";
import { PlanningDirtyExitDialog } from "./PlanningDirtyExitDialog";
import {
  usePlanningSources,
  type PlanningSourcesProps,
} from "./usePlanningSources";
import { AtlasTaskContext } from "../AtlasTaskContext";
import { AtlasNotificationPortal } from "../AtlasNotificationPortal";
import { useAtlasWorkbenchActive } from "../AtlasVNextProvider";
import {
  focusFirstCompactFilter,
  preserveCompactFilterFocusOrder,
} from "../compactFilterFocus";
const jobs = {
  menu: "Thực đơn",
  attendance: "Sĩ số",
  pantry: "Hàng đặt riêng",
};
export function PlanningSourcesWorkbench(props: PlanningSourcesProps) {
  const c = usePlanningSources(props);
  const active = useAtlasWorkbenchActive();
  const label = props.ownerJob ? jobs[c.job] : "Thực đơn";
  const filterId = useId();
  useImperativeHandle(props.exitRef, () => ({ requestExit: c.requestExit }));
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const compactFilters = useRef<HTMLDivElement>(null);
  const compactFilterTrigger = useRef<HTMLButtonElement>(null);
  const compactFilterOnward = useRef<HTMLDivElement>(null);
  const previousJob = useRef(c.job);
  const reviewPanel = useRef<HTMLElement>(null);
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const wasReviewOpen = useRef(false);
  const reviewOpen = c.job !== "menu" && Boolean(c.preview);
  const reviewReady =
    c.candidate && c.canEdit && !c.syncing && c.errors.length === 0;
  const fitMenu = props.ownerJob === "menu";
  const fitAttendance = props.ownerJob === "attendance" && !reviewOpen;
  const fitHeight = fitMenu
    ? "full"
    : fitAttendance
      ? { lg: "full" as const }
      : undefined;
  const weeklyPantry = c.job === "pantry" && c.weeklyRulesOpen;
  useAtlasWorkbenchStatus(props.onWorkspaceStatus, {
    unsaved: c.dirty,
    blocked: c.exitBlocked || c.syncing || reviewOpen,
    attention: c.exitBlocked
      ? "Cần hoàn tất xử lý nguồn"
      : c.syncing
        ? "Đang đồng bộ"
        : reviewOpen
          ? "Đang xem thay đổi"
          : undefined,
  });
  useEffect(() => {
    if (filtersOpen) focusFirstCompactFilter(compactFilters.current);
  }, [filtersOpen]);
  useEffect(() => {
    if (active && reviewOpen)
      reviewPanel.current?.focus({ preventScroll: true });
    else if (active && wasReviewOpen.current)
      reviewTrigger.current?.focus({ preventScroll: true });
    wasReviewOpen.current = reviewOpen;
  }, [reviewOpen, active]);
  useEffect(() => {
    setSearch("");
    if (previousJob.current !== c.job) heading.current?.focus();
    previousJob.current = c.job;
  }, [c.job]);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${c.week}T12:00:00`);
    d.setDate(d.getDate() + i);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const visibleSchoolIds = c.schools
    .filter(
      (s) =>
        (!c.schoolIds.length || c.schoolIds.includes(s.school_id)) &&
        foldVietnameseSearch(s.school_name).includes(
          foldVietnameseSearch(search.trim()),
        ),
    )
    .map((s) => s.school_id);
  const scopeSummary = c.schoolIds.length
    ? c.schoolIds.length === 1
      ? (c.schools.find((school) => school.school_id === c.schoolIds[0])
          ?.school_name ?? "1 trường")
      : `${c.schoolIds.length} trường`
    : "Tất cả trường";
  const dateSummary = viDate(c.date);
  const weekSummary = `${viDate(c.week)} – ${viDate(days[6]!)}`;
  const sourceContent = c.authority ? (
    <Grid
      data-testid="planning-source-editor-review"
      style={
        {
          "--atlas-planning-review-columns":
            "minmax(330px, .9fr) minmax(440px, 1.1fr)",
        } as CSSProperties
      }
      templateColumns={{
        base: "minmax(0, 1fr)",
        lg: reviewOpen
          ? "var(--atlas-planning-review-columns)"
          : "minmax(0, 1fr)",
      }}
      alignItems="stretch"
      flex={fitMenu ? "1" : fitAttendance ? { lg: "1" } : undefined}
      minH="var(--atlas-layout-zero, 0)"
      templateRows={
        fitMenu
          ? "minmax(0, 1fr)"
          : fitAttendance
            ? { lg: "minmax(0, 1fr)" }
            : undefined
      }
    >
      <Box
        minW="var(--atlas-layout-zero, 0)"
        display={
          fitMenu
            ? "flex"
            : {
                base: reviewOpen ? "none" : "block",
                lg: fitAttendance ? "flex" : "block",
              }
        }
        flexDirection="column"
      >
        {c.job === "menu" ? (
          <PlanningMenuStage
            c={c}
            days={days}
            visibleSchoolIds={visibleSchoolIds}
            fitWorkspace={fitMenu}
          />
        ) : c.job === "attendance" ? (
          <PlanningAttendanceStage
            c={c}
            clearSearch={() => setSearch("")}
            fitDesktop={fitAttendance}
            visibleSchoolIds={visibleSchoolIds}
            onExportTemplate={props.onExportAttendanceTemplate}
          />
        ) : (
          <PlanningPantryStage
            c={c}
            visibleSchoolIds={visibleSchoolIds}
            primaryAdd={!reviewReady && !reviewOpen}
          />
        )}
        {(!fitMenu || c.dirty) && (
          <Flex
            display={
              fitAttendance && !c.candidate && !c.dirty
                ? { base: "flex", lg: "none" }
                : "flex"
            }
            flexShrink="0"
            px="md"
            py={fitAttendance ? { base: "md", lg: "xs" } : "md"}
            justify="space-between"
            align="center"
            gap="sm"
            wrap="wrap"
          >
            <Text textStyle="helper" color="fg.muted">
              {c.dirty ? "Đang chỉnh sửa · chưa lưu" : ""}
            </Text>
            {c.job !== "menu" && c.candidate && (
              <Button
                ref={reviewTrigger}
                display={c.preview ? "none" : "inline-flex"}
                variant="businessPrimary"
                disabled={!reviewReady}
                onClick={() => void c.previewChanges()}
              >
                Xem thay đổi
              </Button>
            )}
          </Flex>
        )}
      </Box>
      {reviewOpen && <PlanningSourceReview c={c} reviewRef={reviewPanel} />}
    </Grid>
  ) : (
    c.loading && <Text p="md">Đang tải nguồn kế hoạch…</Text>
  );
  return (
    <Box
      as="section"
      h={fitHeight}
      aria-label={label}
      bg="bg.workbench"
      borderRadius="workbench"
      borderWidth="var(--atlas-layout-edge, 1px)"
      borderColor="border.subtle"
      minW="var(--atlas-layout-zero, 0)"
    >
      <Grid
        h={fitHeight}
        templateColumns="minmax(0, 1fr)"
        templateRows="auto minmax(0, 1fr)"
      >
        <AtlasTaskContext
          ariaLabel={`Ngữ cảnh ${label.toLocaleLowerCase("vi")}`}
          moduleLabel={label}
          jobLabel={jobs[c.job]}
          compactSummary={`${weeklyPantry || c.job === "menu" ? weekSummary : dateSummary} · ${scopeSummary}`}
          headingRef={heading}
          details={[
            { label: "Tuần phục vụ", value: weekSummary },
            ...(weeklyPantry || c.job === "menu"
              ? []
              : [{ label: "Ngày phục vụ", value: dateSummary }]),
            { label: "Trường / điểm giao", value: scopeSummary },
          ]}
        />
        <Box minW="var(--atlas-layout-zero, 0)" bg="bg.workbench">
          <Tabs.Root
            h={fitHeight}
            _horizontal={
              fitMenu
                ? { display: "flex", flexDirection: "column" }
                : fitAttendance
                  ? { display: { lg: "flex" }, flexDirection: "column" }
                  : undefined
            }
            value={c.job}
            onValueChange={(d) => c.transition({ job: d.value })}
            variant="line"
          >
            {!props.ownerJob && (
              <Box>
                <Tabs.List
                  aria-label="Công việc thực đơn"
                  {...atlasSecondaryTabList}
                >
                  {Object.entries(jobs).map(([value, label]) => (
                    <Tabs.Trigger
                      key={value}
                      value={value}
                      {...atlasSecondaryTabTrigger}
                    >
                      {label}
                    </Tabs.Trigger>
                  ))}
                </Tabs.List>
              </Box>
            )}
            <AtlasWorkbar
              display="grid"
              role="group"
              aria-label="Phạm vi nguồn lập nhu cầu"
              bg="bg.toolbar"
              px={{ base: "sm", md: "md" }}
              py={{ base: "sm", md: "var(--atlas-workbar-y, 12px)", lg: "xs" }}
              flexShrink="0"
              gap="sm"
              borderBottomWidth="var(--atlas-layout-edge, 1px)"
              borderColor="border.default"
              templateColumns={{
                base: "minmax(0, 1fr) auto auto",
                md: "repeat(2, minmax(0, 1fr))",
                lg:
                  weeklyPantry || c.job === "menu"
                    ? "repeat(3, minmax(0, 1fr)) auto"
                    : "minmax(256px, 1fr) minmax(150px, 0.8fr) minmax(190px, 1.2fr) minmax(150px, 1fr) auto",
              }}
            >
              <Box
                ref={compactFilters}
                id={filterId}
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
                <Box
                  display={{
                    base: filtersOpen ? "block" : "none",
                    md: "block",
                  }}
                  order={{ base: 5, md: 1 }}
                  gridColumn={{ base: "1 / -1", md: "auto" }}
                >
                  <AtlasWeekRangeInput
                    label="Tuần phục vụ"
                    value={c.week}
                    onValueChange={(week) => c.transition({ week })}
                  />
                </Box>
                <Field.Root
                  display={
                    weeklyPantry || c.job === "menu"
                      ? "none"
                      : {
                          base: filtersOpen ? "block" : "none",
                          md: "block",
                        }
                  }
                  order={{ base: 6, md: 2 }}
                  gridColumn={{ base: "1 / -1", md: "auto" }}
                >
                  <Field.Label>Ngày phục vụ</Field.Label>
                  <NativeSelect.Root>
                    <NativeSelect.Field
                      aria-label="Ngày phục vụ"
                      value={c.date}
                      onChange={(e) => c.transition({ date: e.target.value })}
                    >
                      {days.map((d, i) => (
                        <option key={d} value={d}>
                          {
                            [
                              "Thứ Hai",
                              "Thứ Ba",
                              "Thứ Tư",
                              "Thứ Năm",
                              "Thứ Sáu",
                              "Thứ Bảy",
                              "Chủ Nhật",
                            ][i]
                          }{" "}
                          · {viDate(d).slice(0, 5)}
                        </option>
                      ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                  </NativeSelect.Root>
                </Field.Root>
                <Box
                  display={{
                    base: filtersOpen ? "block" : "none",
                    md: "block",
                  }}
                  order={{ base: 7, md: 3 }}
                  gridColumn={{ base: "1 / -1", md: "auto" }}
                >
                  <Text textStyle="label" mb="xs">
                    Trường / điểm giao
                  </Text>
                  <AtlasSchoolScope
                    schools={c.schools}
                    value={c.schoolIds}
                    onApply={(schoolIds) => c.transition({ schoolIds })}
                  />
                </Box>
              </Box>
              <Field.Root
                order={{ base: 1, md: 4 }}
                gridColumn={{ base: "1", md: "auto" }}
                minW="var(--atlas-layout-zero, 0)"
                w="full"
              >
                <Field.Label
                  display={{ base: "none", md: "block" }}
                  color="fg.default"
                >
                  Tìm trường
                </Field.Label>
                <Input
                  aria-label="Tìm trong công việc"
                  placeholder="Tên trường…"
                  minW="var(--atlas-layout-zero, 0)"
                  w="full"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </Field.Root>
              <Button
                ref={compactFilterTrigger}
                display={{ base: "inline-flex", md: "none" }}
                order="2"
                gridColumn="2"
                variant="secondary"
                minH="var(--atlas-layout-mobile-target, 44px)"
                aria-expanded={filtersOpen}
                aria-controls={filterId}
                onClick={() => setFiltersOpen((open) => !open)}
              >
                Bộ lọc
              </Button>
              <AtlasWorkbarActions
                ref={compactFilterOnward}
                order={{ base: 3, md: 5 }}
                gridColumn={{ base: "3", md: "auto" }}
              >
                <AtlasRefreshButton
                  loading={c.loading}
                  disabled={
                    c.busy ||
                    c.weekly.busy ||
                    c.weekly.uncertain ||
                    c.locked ||
                    reviewOpen
                  }
                  onClick={() => c.transition({ refresh: true })}
                />
              </AtlasWorkbarActions>
              <Text
                display={{ base: filtersOpen ? "none" : "block", md: "none" }}
                order="4"
                gridColumn="1 / -1"
                textStyle="helper"
                color="fg.muted"
              >
                Tuần {weekSummary}
              </Text>
            </AtlasWorkbar>
            {c.outcome &&
              !(c.job === "menu" && c.impact && !c.impact.save_allowed) && (
                <Text
                  role="status"
                  p="sm"
                  color={c.locked ? "status.warning" : "fg.muted"}
                >
                  {c.outcome}
                </Text>
              )}
            {c.readError && (
              <Text role="alert" p="sm" color="status.danger">
                {c.readError}
              </Text>
            )}
            {(c.locked || c.readError) && (
              <Button
                m="sm"
                disabled={c.loading}
                onClick={() => void c.recover()}
              >
                {c.recoveryKind === "READ_FAILURE"
                  ? "Thử tải lại dữ liệu"
                  : c.recoveryKind === "STALE"
                    ? "Tải lại dữ liệu hiện tại"
                    : "Tải lại để xác nhận"}
              </Button>
            )}
            {props.ownerJob ? (
              sourceContent
            ) : (
              <Tabs.Content value={c.job} p="var(--atlas-layout-zero, 0)">
                {sourceContent}
              </Tabs.Content>
            )}
            <PlanningDirtyExitDialog
              open={!!c.pending}
              onCancel={c.cancelTransition}
              onDiscard={c.discardTransition}
            />
          </Tabs.Root>
        </Box>
      </Grid>
      <AtlasNotificationPortal
        message={c.menuNotification}
        onDismiss={c.dismissMenuNotification}
      />
    </Box>
  );
}
