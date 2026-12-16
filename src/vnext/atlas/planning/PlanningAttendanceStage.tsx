import { Input, Table, Text, Button, Flex } from "@chakra-ui/react";
import { useId, useState } from "react";
import { countFields, countLabels, validCount } from "./attendanceDraft";
import type {
  PlanningSourcesController,
  PlanningSourcesProps,
} from "./usePlanningSources";
import { AtlasTableViewport } from "../AtlasTableViewport";
import { AttendanceToolbar } from "./AttendanceToolbar";
export function PlanningAttendanceStage({
  c,
  visibleSchoolIds,
  onExportTemplate,
  clearSearch,
  fitDesktop,
}: {
  c: PlanningSourcesController;
  visibleSchoolIds: string[];
  clearSearch: () => void;
  fitDesktop: boolean;
  onExportTemplate?: PlanningSourcesProps["onExportAttendanceTemplate"];
}) {
  const [pasteOpen, setPasteOpen] = useState(false);
  const prefix = useId();
  const schools = new Map(
    c.schools.map((school, order) => [
      school.school_id,
      { order, name: school.school_name },
    ]),
  );
  const visibleIds = new Set(visibleSchoolIds);
  const visible = c.attendanceRows
    .map((r, index) => ({ r, index }))
    .filter(({ r }) => r.service_date === c.date && visibleIds.has(r.school_id))
    .sort(
      (a, b) =>
        (schools.get(a.r.school_id)?.order ?? Infinity) -
        (schools.get(b.r.school_id)?.order ?? Infinity),
    );
  const valid = visible.every(
    ({ r }) => validCount(r.student_portions) && validCount(r.teacher_portions),
  );
  const students = visible.reduce(
      (sum, { r }) => sum + Number(r.student_portions),
      0,
    ),
    teachers = visible.reduce(
      (sum, { r }) => sum + Number(r.teacher_portions),
      0,
    );
  return (
    <>
      {c.attendanceErrors.map(({ index, field, message }, issueIndex) => {
        const id = `${prefix}-${index}-${field ?? issueIndex}`;
        const row = c.attendanceRows[index]!;
        return (
          <Flex
            key={id}
            align="center"
            px="md"
            gap="sm"
            wrap="wrap"
            flexShrink="0"
          >
            <Text
              role="alert"
              id={id + "-error"}
              textStyle="helper"
              color="status.danger"
            >
              {message}
            </Text>
            {field && (
              <Button
                size="sm"
                variant="tertiary"
                aria-describedby={id + "-error"}
                onClick={() => {
                  if (!visibleIds.has(row.school_id)) clearSearch();
                  c.transition({
                    date: row.service_date,
                    schoolIds: c.schoolIds.includes(row.school_id)
                      ? c.schoolIds
                      : [],
                  });
                  requestAnimationFrame(() =>
                    document.getElementById(id)?.focus(),
                  );
                }}
              >
                Đến ô cần sửa
              </Button>
            )}
          </Flex>
        );
      })}
      <AttendanceToolbar
        key={c.week}
        c={c}
        onExportTemplate={onExportTemplate}
        totals={
          !visible.length ? "empty" : valid ? { students, teachers } : "invalid"
        }
        pasteOpen={pasteOpen}
        setPasteOpen={setPasteOpen}
      />
      <AtlasTableViewport
        fillAvailableHeight={fitDesktop ? "desktop" : false}
        label="Bảng sĩ số theo trường"
        maxH={{
          base: pasteOpen
            ? "var(--atlas-layout-planning-paste-table-height, max(140px, calc(100dvh - 640px)))"
            : c.locked
              ? "var(--atlas-layout-planning-recovery-table-height, max(160px, calc(100dvh - 570px)))"
              : "var(--atlas-layout-planning-table-height, max(240px, calc(100dvh - 480px)))",
          lg: fitDesktop ? "full" : undefined,
        }}
      >
        <Table.Root
          aria-label="Sĩ số theo trường"
          tableLayout="fixed"
          w={{
            base: "full",
            md: "var(--atlas-attendance-table-width, 630px)",
          }}
          minW={{
            base: "var(--atlas-layout-zero, 0)",
            md: "var(--atlas-attendance-table-width, 630px)",
          }}
          size="sm"
          stickyHeader
          css={{
            "@media(min-width:64rem)": {
              ...(c.preview && {
                "--atlas-attendance-table-width": "100%",
                "--atlas-attendance-school-width": "auto",
                "--atlas-attendance-total-width": "15%",
              }),
              "& tbody td": {
                paddingBlock: "calc(var(--atlas-spacing-xs) / 2)",
              },
              "& thead th": { paddingBlock: "var(--atlas-spacing-xs)" },
            },
            "@media(max-width:47.99rem)": {
              "& colgroup": { display: "none" },
              "& thead": {
                position: "absolute",
                width: "1px",
                height: "1px",
                overflow: "hidden",
                clip: "rect(0, 0, 0, 0)",
                whiteSpace: "nowrap",
              },
              "& tbody": { display: "block" },
              "& tr": {
                display: "grid",
                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                gridTemplateAreas:
                  '"school school" "student teacher" "total total"',
                columnGap: "var(--atlas-spacing-sm)",
                rowGap: "var(--atlas-spacing-xs)",
                padding: "var(--atlas-spacing-sm)",
                borderBottom: "1px solid var(--atlas-colors-border-subtle)",
              },
              "& td": {
                display: "block",
                minWidth: 0,
                padding: 0,
                border: 0,
              },
              "& td::after": { display: "none" },
              '& td[data-attendance-field="school"]': {
                gridArea: "school",
                paddingBlockEnd: "var(--atlas-spacing-xs)",
                fontWeight: "600",
              },
              '& td[data-attendance-field="student"]': {
                gridArea: "student",
              },
              '& td[data-attendance-field="teacher"]': {
                gridArea: "teacher",
              },
              '& td[data-attendance-field="total"]': {
                gridArea: "total",
                display: "flex",
                alignItems: "baseline",
                justifyContent: "space-between",
                paddingBlockStart: "var(--atlas-spacing-xs)",
                textAlign: "start",
              },
              "& input": { width: "100%" },
            },
          }}
        >
          <Table.ColumnGroup>
            <Table.Column w="var(--atlas-attendance-school-width, 300px)" />
            <Table.Column w="var(--atlas-attendance-count-width, 110px)" />
            <Table.Column w="var(--atlas-attendance-count-width, 110px)" />
            <Table.Column w="var(--atlas-attendance-total-width, 110px)" />
          </Table.ColumnGroup>
          <Table.Header>
            <Table.Row>
              <Table.ColumnHeader>Trường / điểm giao</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="right">
                Học sinh
              </Table.ColumnHeader>
              <Table.ColumnHeader textAlign="right">
                Giáo viên
              </Table.ColumnHeader>
              <Table.ColumnHeader textAlign="right">Tổng</Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {visible.map(({ r, index }) => {
              const name =
                schools.get(r.school_id)?.name ?? "Trường chưa nhận diện";
              return (
                <Table.Row key={`${r.school_id}:${r.service_date}:${index}`}>
                  <Table.Cell data-attendance-field="school">{name}</Table.Cell>
                  {countFields.map((field, i) => (
                    <Table.Cell
                      key={field}
                      data-attendance-field={i === 0 ? "student" : "teacher"}
                    >
                      <Text
                        hideFrom="md"
                        textStyle="helper"
                        color="fg.muted"
                        mb="xs"
                      >
                        {countLabels[field]}
                      </Text>
                      <Input
                        id={`${prefix}-${index}-${field}`}
                        aria-label={`${countLabels[field]} ${name}`}
                        aria-describedby={
                          !validCount(r[field])
                            ? `${prefix}-${index}-${field}-error`
                            : undefined
                        }
                        inputMode="numeric"
                        value={r[field]}
                        aria-invalid={!validCount(r[field])}
                        disabled={!c.canEdit}
                        onChange={(e) =>
                          c.editAttendance(index, field, e.target.value)
                        }
                        textAlign="right"
                        minW="var(--atlas-layout-count-width, 76px)"
                        maxW={{
                          base: "full",
                          md: "var(--atlas-layout-count-max-width, 140px)",
                        }}
                        display="block"
                        ml="var(--atlas-layout-auto, auto)"
                      />
                    </Table.Cell>
                  ))}
                  <Table.Cell data-attendance-field="total" textAlign="right">
                    <Text hideFrom="md" textStyle="helper" color="fg.muted">
                      Tổng
                    </Text>
                    <Text as="span" fontWeight="semibold">
                      {validCount(r.student_portions) &&
                      validCount(r.teacher_portions)
                        ? Number(r.student_portions) +
                          Number(r.teacher_portions)
                        : "—"}
                    </Text>
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table.Root>
      </AtlasTableViewport>
    </>
  );
}
