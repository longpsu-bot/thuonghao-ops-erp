import { Box, Button, Flex, Text, Textarea } from "@chakra-ui/react";
import { ClipboardText, FileArrowDown } from "@phosphor-icons/react";
import { useId, useRef, useState } from "react";
import {
  type PlanningSourcesController,
  type PlanningSourcesProps,
} from "./usePlanningSources";

import { atlasWorkbarControlHeight } from "../AtlasWorkbar";
import { AtlasXlsxPicker } from "../AtlasXlsxPicker";
export function AttendanceToolbar({
  c,
  onExportTemplate,
  totals,
  pasteOpen,
  setPasteOpen,
}: {
  c: PlanningSourcesController;
  onExportTemplate?: PlanningSourcesProps["onExportAttendanceTemplate"];
  totals: { students: number; teachers: number } | "empty" | "invalid";
  pasteOpen: boolean;
  setPasteOpen: (open: boolean) => void;
}) {
  const paste = c.pasteText;
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [confirmation, setConfirmation] = useState<{
    draft: typeof c.attendanceRows;
    count: number;
  } | null>(null);
  const confirming = confirmation?.draft === c.attendanceRows && c.dirty;
  const pasteRef = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  function applyPaste(replace = false) {
    const result = c.pasteAttendance(paste, replace);
    if (result.kind === "invalid") {
      setProblems(result.errors);
      setConfirmation(null);
      pasteRef.current?.focus();
    } else if (result.kind === "confirm") {
      setConfirmation({ draft: c.attendanceRows, count: result.count });
    } else {
      setProblems([]);
      setConfirmation(null);
      setPasteOpen(false);
      trigger.current?.focus();
    }
  }
  const [templatePending, setTemplatePending] = useState(false);
  const [templateNotice, setTemplateNotice] = useState("");
  return (
    <Box
      flexShrink="0"
      borderBottomWidth="var(--atlas-layout-edge, 1px)"
      borderColor="border.subtle"
      css={{ containerType: "inline-size" }}
    >
      <Box
        display="grid"
        gridTemplateAreas={'"totals" "upload" "help" "actions"'}
        gridTemplateColumns="minmax(0, 1fr)"
        alignItems="center"
        columnGap="md"
        rowGap="xs"
        pb="md"
        css={{
          "@container (min-width: 881px)": {
            paddingInline: "var(--atlas-spacing-md)",
            gridTemplateAreas: '"totals upload actions" "totals help help"',
            gridTemplateColumns: "minmax(0, 1fr) auto auto",
            paddingBlock: "var(--atlas-spacing-xs)",
            rowGap: "var(--atlas-layout-zero, 0)",
          },
          "@container (max-width: 880px)": {
            "& > [data-totals]": {
              paddingInline: "var(--atlas-spacing-md)",
              paddingBlock: "var(--atlas-spacing-sm)",
              marginBottom: "var(--atlas-spacing-sm)",
              borderBottom: "1px solid var(--atlas-colors-border-subtle)",
            },
            "& > :not([data-totals])": {
              marginInline: "var(--atlas-spacing-md)",
            },
          },
        }}
      >
        <Box gridArea="totals" data-totals="">
          <Text textStyle="label" color="fg.default">
            {totals === "empty" ? (
              "Không có sĩ số phù hợp bộ lọc trong ngày."
            ) : totals !== "invalid" ? (
              <>
                Học sinh{" "}
                <Text as="span" textStyle="quantityInline">
                  {totals.students}
                </Text>
                {" · "}Giáo viên{" "}
                <Text as="span" textStyle="quantityInline">
                  {totals.teachers}
                </Text>
                {" · "}Tổng{" "}
                <Text as="span" textStyle="quantityInline">
                  {totals.students + totals.teachers}
                </Text>
              </>
            ) : (
              "Cần sửa số suất trước khi tính tổng."
            )}
          </Text>
        </Box>
        <AtlasXlsxPicker
          inputLabel="Nhập sĩ số XLSX"
          variant="secondary"
          size="sm"
          h={atlasWorkbarControlHeight}
          gridArea="upload"
          justifySelf="start"
          disabled={!c.canEdit || c.dirty || c.attendanceImporting}
          aria-describedby={id + "-help"}
          onFile={(file) => void c.importAttendanceWorkbook(file)}
        >
          Nhập sĩ số XLSX
        </AtlasXlsxPicker>
        <Text
          id={id + "-help"}
          textStyle="helper"
          color="fg.muted"
          gridArea="help"
        >
          {c.attendanceImporting
            ? "Đang đọc tệp…"
            : c.pendingPaste
              ? "Áp dụng hoặc xóa nội dung dán trước khi tiếp tục."
              : c.dirty
                ? "Lưu hoặc bỏ thay đổi trước khi nhập tệp khác."
                : "Thay thế sĩ số cả tuần trong bản nháp; rà soát trước khi Lưu."}
        </Text>
        <Flex gap="sm" wrap="wrap" align="center" gridArea="actions">
          <Button
            size="sm"
            h={atlasWorkbarControlHeight}
            disabled={!c.data || !onExportTemplate || templatePending}
            onClick={async () => {
              setTemplatePending(true);
              setTemplateNotice("");
              try {
                await onExportTemplate!(c.week, c.data!.schools);
                setTemplateNotice(
                  "Đã tải mẫu nhập. Sĩ số chỉ được ghi nhận sau khi rà soát và Lưu.",
                );
              } catch {
                setTemplateNotice("Không thể tải mẫu nhập sĩ số. Hãy thử lại.");
              } finally {
                setTemplatePending(false);
              }
            }}
          >
            <FileArrowDown aria-hidden="true" />
            Tải mẫu sĩ số XLSX
          </Button>
          <Button
            size="sm"
            h={atlasWorkbarControlHeight}
            ref={trigger}
            aria-expanded={pasteOpen}
            disabled={!c.canEdit || c.attendanceImporting || !!c.preview}
            onClick={() => {
              setConfirmation(null);
              setPasteOpen(!pasteOpen);
            }}
          >
            <ClipboardText aria-hidden="true" />
            Dán hàng loạt
          </Button>
        </Flex>
      </Box>
      {templateNotice && (
        <Text role="status" px="md" pb="sm" textStyle="helper">
          {templateNotice}
        </Text>
      )}
      {pasteOpen && (
        <Box p="md" bg="bg.subtle">
          <Text textStyle="helper">
            Mỗi dòng: Trường · Ngày · Học sinh · Giáo viên (cách bằng Tab).{" "}
            <Text
              as="span"
              display={{ base: "inline", lg: "block" }}
              textStyle={{ base: "helper", lg: "label" }}
            >
              Thay thế dữ liệu cả tuần.
            </Text>
          </Text>
          <Textarea
            ref={pasteRef}
            aria-label="Dữ liệu dán"
            aria-invalid={!!problems.length}
            aria-describedby={problems.length ? id + "-errors" : undefined}
            value={paste}
            onChange={(e) => {
              c.setPasteText(e.target.value);
              setProblems([]);
              setConfirmation(null);
            }}
            rows={3}
            disabled={!c.canEdit || c.attendanceImporting || !!c.preview}
          />
          {problems.length > 0 && (
            <Box
              id={id + "-errors"}
              role="alert"
              color="status.danger"
              textStyle="helper"
            >
              <Text>Bản nháp vẫn được giữ nguyên.</Text>
              {problems.slice(0, 4).map((problem, i) => (
                <Text key={i}>{problem}</Text>
              ))}
              {problems.length > 4 && (
                <Text>Còn {problems.length - 4} lỗi khác.</Text>
              )}
            </Box>
          )}
          {confirming ? (
            <Box>
              <Text role="alert" textStyle="label">
                Thay toàn bộ bản nháp trong tuần bằng {confirmation.count} dòng
                vừa dán? Các thay đổi chưa lưu sẽ bị mất.
              </Text>
              <Flex gap="sm" wrap="wrap">
                <Button
                  autoFocus
                  onClick={() => {
                    setConfirmation(null);
                    pasteRef.current?.focus();
                  }}
                >
                  Giữ bản nháp
                </Button>
                <Button
                  variant="destructive"
                  disabled={!c.canEdit || c.attendanceImporting}
                  onClick={() => applyPaste(true)}
                >
                  Thay bản nháp cả tuần
                </Button>
              </Flex>
            </Box>
          ) : (
            <Button
              size="sm"
              h={atlasWorkbarControlHeight}
              disabled={!paste.trim() || !c.canEdit || c.attendanceImporting}
              onClick={() => applyPaste()}
            >
              Dùng dữ liệu dán
            </Button>
          )}
        </Box>
      )}
    </Box>
  );
}
