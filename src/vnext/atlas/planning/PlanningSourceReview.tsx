import { Box, Button, Flex, Heading, Table, Text } from "@chakra-ui/react";
import type { Ref } from "react";
import {
  activeMenuRows,
  attendanceReviewChanges,
  menuReviewChanges,
  viDate,
  knownPlanningIssueMessage,
  planningIssueMessage,
  type PlanningIssue,
  type MenuLine,
  type AttendanceLine,
} from "../bridges/planning";
import type { PlanningSourcesController } from "./usePlanningSources";
import { planningPantryReviewRows } from "./planningPantryReviewRows";
import { pantryIssueCopy } from "./pantryIssueCopy";
import { staffReference } from "../atlasStaffReference";

function attendanceSourceLocation(reference: string | null) {
  const row =
    reference?.match(/:row:(\d+)$/) ?? reference?.match(/^sheet:(\d+)$/);
  if (!row) return "Chưa có vị trí nguồn";
  const workbook = reference?.match(/^(.+\.xlsx?):(.+):row:\d+$/i);
  if (workbook && staffReference(workbook[1]) && staffReference(workbook[2]))
    return `${workbook[1]} / ${workbook[2]} · Dòng ${row[1]}`;
  return `Dòng ${row[1]}`;
}

function humanDiagnostic(issue: PlanningIssue) {
  const detail = staffReference(issue.message);
  return detail && detail !== issue.code && !/\b\w+_\w+\b|\brpc\b/i.test(detail)
    ? detail
    : null;
}

function reviewIssueMessage(issue: PlanningIssue) {
  return (
    knownPlanningIssueMessage(issue.code) ??
    humanDiagnostic(issue) ??
    planningIssueMessage(issue)
  );
}
export function PlanningSourceReview({
  c,
  reviewRef,
}: {
  c: PlanningSourcesController;
  reviewRef?: Ref<HTMLElement>;
}) {
  if (!c.preview) return null;
  const school = (id: string) =>
    c.schools.find((s) => s.school_id === id)?.school_name ??
    "Trường chưa nhận diện";
  const dish = (id: string | null) =>
    id
      ? (c.data?.dishes.find((d) => d.dish_id === id)?.dish_name ??
        "Món chưa nhận diện")
      : "—";
  const changes =
    c.job === "menu"
      ? menuReviewChanges(
          activeMenuRows(c.data?.weekly_menu ?? null),
          c.preview.canonical_rows as MenuLine[],
        ).map((r) => ({
          schoolId: r.school_id,
          school: school(r.school_id),
          context: `${viDate(r.service_date)} · ${c.data?.dish_types.find((t) => t.dish_type_code === r.menu_slot_code)?.dish_type_name ?? "Loại món"}`,
          before: dish(r.previous_dish_id),
          after: dish(r.proposed_dish_id),
          action: !r.previous_dish_id
            ? "Thêm"
            : !r.proposed_dish_id
              ? "Bỏ"
              : "Đổi",
        }))
      : c.job === "attendance"
        ? attendanceReviewChanges(
            c.previousAttendance,
            c.preview.canonical_rows as AttendanceLine[],
          ).map((r) => ({
            schoolId: r.school_id,
            school: school(r.school_id),
            context: viDate(r.service_date),
            before: `HS ${r.previous_student_portions ?? "—"} · GV ${r.previous_teacher_portions ?? "—"}`,
            after: `HS ${r.proposed_student_portions ?? "—"} · GV ${r.proposed_teacher_portions ?? "—"}`,
            action:
              r.previous_student_portions === null
                ? "Thêm"
                : r.proposed_student_portions === null
                  ? "Bỏ"
                  : "Đổi",
          }))
        : planningPantryReviewRows(c);
  const attendanceSummary =
    c.job === "attendance"
      ? ["Thêm", "Đổi", "Bỏ"]
          .flatMap((action) => {
            const count = changes.filter((row) => row.action === action).length;
            return count ? [`${action} ${count} dòng`] : [];
          })
          .join(" · ")
      : "";
  const schoolRank = new Map(c.schools.map((s, i) => [s.school_id, i]));
  changes.sort(
    (a, b) =>
      (schoolRank.get(a.schoolId) ?? Infinity) -
      (schoolRank.get(b.schoolId) ?? Infinity),
  );
  const correction =
    c.impact?.date_impacts.flatMap((d) =>
      [
        "PLANNING_RELEASE_CORRECTION_REQUIRED",
        "LEGACY_RANGE_CORRECTION_REQUIRED",
      ].includes(d.correction_policy)
        ? d.chains.filter((chain) => chain.confirmed_need_batch_id)
        : [],
    ) ?? [];
  const nextChain = correction[0];
  const attendanceWarnings = new Map<string, PlanningIssue[]>();
  if (c.job === "attendance")
    for (const warning of c.preview.issues.warnings) {
      const group = attendanceWarnings.get(warning.code) ?? [];
      group.push(warning);
      attendanceWarnings.set(warning.code, group);
    }
  return (
    <Box
      as="aside"
      ref={reviewRef}
      tabIndex={-1}
      aria-label="Xem thay đổi"
      bg="bg.subtle"
      borderLeftWidth={{
        base: "var(--atlas-layout-zero, 0)",
        lg: "var(--atlas-layout-edge, 1px)",
      }}
      borderTopWidth={{
        base: "var(--atlas-layout-edge, 1px)",
        lg: "var(--atlas-layout-zero, 0)",
      }}
      borderColor="border.subtle"
      minW="var(--atlas-layout-zero, 0)"
      display="flex"
      flexDirection="column"
    >
      <Flex p="md" justify="space-between" align="center">
        <Box>
          <Heading as="h2" textStyle="section">
            Xem thay đổi
          </Heading>
          <Text textStyle="helper" color="fg.muted">
            {changes.length} thay đổi · toàn tuần
          </Text>
          {attendanceSummary && (
            <Text textStyle="label" color="fg.default">
              {attendanceSummary}
            </Text>
          )}
        </Box>
        <Button
          variant="tertiary"
          size="sm"
          onClick={c.closeReview}
          minH={{
            base: "var(--atlas-layout-mobile-target, 44px)",
            lg: "compact",
          }}
        >
          Quay lại chỉnh sửa
        </Button>
      </Flex>
      <Box
        overflow="auto"
        flex="1"
        maxH={
          c.locked
            ? "var(--atlas-layout-review-recovery-height, max(160px, calc(100dvh - 620px)))"
            : "var(--atlas-layout-review-height, max(240px, calc(100dvh - 510px)))"
        }
        px="sm"
      >
        {changes.length > 0 && (
          <Table.Root size="sm" aria-label="So sánh thay đổi">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>Trường</Table.ColumnHeader>
                <Table.ColumnHeader>Trước</Table.ColumnHeader>
                <Table.ColumnHeader>Đề xuất</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {changes.map((r, i) => (
                <Table.Row key={i}>
                  <Table.Cell>
                    {r.school}
                    <Text
                      textStyle="helper"
                      color={
                        c.job === "attendance" && r.action === "Bỏ"
                          ? "status.danger"
                          : "fg.muted"
                      }
                    >
                      {r.context} · {r.action}
                    </Text>
                  </Table.Cell>
                  <Table.Cell color="fg.muted">{r.before}</Table.Cell>
                  <Table.Cell fontWeight="semibold" color="fg.primary">
                    {c.job === "attendance" && r.action === "Bỏ"
                      ? "Bỏ dòng"
                      : r.after}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        )}
        {c.job === "pantry" && c.noAdditions && (
          <Text py="sm">
            Sau khi lưu, cả tuần không còn bổ sung hoặc hàng đặt riêng.
          </Text>
        )}
        {c.preview.issues.blockers.map((i, n) => (
          <Text role="alert" key={n} py="xs" color="status.danger">
            {c.job === "pantry" ? pantryIssueCopy(i) : reviewIssueMessage(i)}
          </Text>
        ))}
        {c.job === "attendance" ? (
          <Box role="group" aria-label="Cảnh báo sĩ số" py="sm">
            {[...attendanceWarnings].map(([code, warnings]) => (
              <Box as="details" key={code} py="xs">
                <Text
                  as="summary"
                  textStyle="helper"
                  color="status.warning"
                  cursor="var(--atlas-disclosure-cursor, pointer)"
                >
                  {planningIssueMessage(warnings[0]!)} ({warnings.length} cảnh
                  báo)
                </Text>
                {warnings.map((warning, index) => (
                  <Box key={index} ps="sm" py="xs" textStyle="helper">
                    <Text>
                      {attendanceSourceLocation(warning.source_row_reference)}
                    </Text>
                    {!knownPlanningIssueMessage(warning.code) &&
                      humanDiagnostic(warning) && (
                        <Text color="fg.muted">{humanDiagnostic(warning)}</Text>
                      )}
                  </Box>
                ))}
              </Box>
            ))}
          </Box>
        ) : (
          c.preview.issues.warnings.map((i, n) => (
            <Text key={n} py="xs" textStyle="helper" color="status.warning">
              {c.job === "pantry" ? pantryIssueCopy(i) : reviewIssueMessage(i)}
            </Text>
          ))
        )}
        {c.impact?.date_impacts.map((d) => (
          <Text key={d.service_date} py="sm" textStyle="helper">
            {viDate(d.service_date)} · {d.operator_message}
          </Text>
        ))}
        {!c.impact?.save_allowed && (
          <Text color="status.warning" py="sm">
            Chưa thể lưu; cần kiểm tra điều kiện hoặc hoàn tất hiệu chỉnh.
          </Text>
        )}
      </Box>
      <Flex p="md" gap="sm" justify="end" wrap="wrap">
        <Button
          onClick={c.closeReview}
          minH={{
            base: "var(--atlas-layout-mobile-target, 44px)",
            lg: "control",
          }}
        >
          Quay lại chỉnh sửa
        </Button>
        {nextChain && !c.impact?.save_allowed ? (
          <Button
            variant="businessPrimary"
            disabled={!c.canEdit}
            onClick={() => void c.prepareCorrection(nextChain)}
            minH={{
              base: "var(--atlas-layout-mobile-target, 44px)",
              lg: "control",
            }}
          >
            Chuẩn bị hiệu chỉnh
          </Button>
        ) : (
          <Button
            variant="businessPrimary"
            disabled={
              !c.canEdit || !c.preview.can_save || !c.impact?.save_allowed
            }
            onClick={() => void c.save()}
            minH={{
              base: "var(--atlas-layout-mobile-target, 44px)",
              lg: "control",
            }}
          >
            Lưu
          </Button>
        )}
      </Flex>
    </Box>
  );
}
