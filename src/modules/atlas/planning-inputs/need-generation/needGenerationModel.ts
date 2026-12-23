import type { AtlasRpcResult, JsonValue } from "../../connection/atlasRpc";
import { planningClockSkewMessage } from "../planningInputsModel";

export type NeedGenerationIssue = {
  need_generation_issue_id: string;
  issue_code: string;
  message: string;
  school_id: string | null;
  service_date: string | null;
  ingredient_id: string | null;
  unit_id: string | null;
  theoretical_need_line_id: string | null;
};

export type NeedGenerationGroup = {
  source_breakdown?: NeedGenerationSourceBreakdown;
  service_date: string;
  customer_id: string;
  school_id: string;
  school_name: string;
  display_order?: number | null;
  delivery_location_id: string;
  delivery_location_name: string;
  ingredient_id: string;
  ingredient_name: string;
  unit_id: string;
  unit_name: string;
  total_theoretical_quantity: number;
  recipe_derived_quantity: number;
  pantry_direct_quantity: number;
  active_contribution_count: number;
  removed_contribution_count: number;
  warning_count: number;
};

export type NeedGenerationSourceBreakdown = {
  recipe_derived_quantity: string;
  planning_supplement_quantity: string;
  recipe_associated_quantity: string;
  special_order_quantity: string;
  automatic_pantry_quantity?: string;
  unclassified_direct_quantity: string;
  total_theoretical_quantity: string;
};

export function needGenerationSourceBreakdown(
  value: unknown,
): NeedGenerationSourceBreakdown | null {
  const source = record(value);
  const fields = [
    "recipe_derived_quantity",
    "planning_supplement_quantity",
    "recipe_associated_quantity",
    "special_order_quantity",
    "unclassified_direct_quantity",
    "total_theoretical_quantity",
  ] as const;
  if (
    source?.automatic_pantry_quantity !== undefined &&
    (typeof source.automatic_pantry_quantity !== "string" ||
      !/^\d+(?:\.\d{1,6})?$/.test(source.automatic_pantry_quantity))
  )
    return null;
  return source &&
    fields.every(
      (field) =>
        typeof source[field] === "string" &&
        /^\d+(?:\.\d{1,6})?$/.test(source[field] as string),
    )
    ? (source as unknown as NeedGenerationSourceBreakdown)
    : null;
}

export type NeedGenerationDetail = {
  exact_theoretical_quantity?: string;
  pantry_purpose_code?: string;
  pantry_need_line_id?: string;
  pantry_need_approval_snapshot_id?: string;
  pantry_need_purpose_id?: string;
  recipe_version_id?: string;
  recipe_line_id?: string;
  recipe_line_revision_id?: string;
  need_generation_recipe_line_use_id?: string;
  theoretical_need_line_id: string;
  contribution_family: "RECIPE_DERIVED" | "PANTRY_DIRECT";
  theoretical_quantity: number;
  unit_id: string;
  unit_name: string;
  disposition: "ACTIVE" | "REMOVED";
  dish_name?: string;
  recipe_id?: string;
  pantry_purpose?: string;
  pantry_source_reference?: string;
  counted_menu_days?: string[] | null;
  quantity_per_menu_day?: string | null;
  warning_references: { issue_code: string; message: string }[];
};

export type NeedGenerationRun = {
  need_generation_run_id: string;
  attempt_ordinal: number;
  predecessor_need_generation_run_id: string | null;
  status:
    "GENERATED" | "VALIDATED" | "RELEASED_FOR_CONFIRMATION" | "INVALIDATED";
  version: number;
  generated_line_count: number;
  blocking_issue_count: number;
  warning_count: number;
  generated_at: string;
  validated_at: string | null;
  released_at: string | null;
  invalidated_at: string | null;
  release_snapshot_id?: string | null;
};

export type NeedGenerationWorkbenchData = {
  period: { period_start: string; period_end: string };
  planning_input_set: {
    planning_input_set_id: string;
    readiness_status: string;
    current_evaluation_id: string;
  } | null;
  current_evaluation: {
    planning_input_evaluation_id: string;
    evaluation_version: number;
    evaluation_result: string;
    blocking_issue_count: number;
    warning_count: number;
    evaluated_at: string;
  } | null;
  source_evidence: Record<
    "weekly_menu" | "attendance" | "pantry",
    Record<string, JsonValue>
  >;
  terminal_run_id: string | null;
  selected_run: NeedGenerationRun | null;
  blocking_issues: NeedGenerationIssue[];
  warnings: NeedGenerationIssue[];
  grouped_requirements: NeedGenerationGroup[];
  atomic_detail: NeedGenerationDetail[];
  run_history: NeedGenerationRun[];
  materialization: {
    confirmed_need_batch_id: string | null;
    confirmed_need_batch_version: number | null;
    confirmed_need_status: string | null;
    materialization_mode: "INITIAL" | "CORRECTION" | "NONE";
  };
  allowed_actions: {
    create: boolean;
    validate: boolean;
    release: boolean;
    materialize: boolean;
    invalidate: boolean;
  };
  disabled_reasons: Record<string, string | null>;
  pagination: {
    offset: number;
    limit: number;
    total_groups: number;
    has_more: boolean;
  };
};

export type NeedGenerationContinuitySummary = {
  needsReview: number;
  carriedForward: number;
};

export function contributionSourceLabel(item: NeedGenerationDetail) {
  if (item.contribution_family === "RECIPE_DERIVED") return "Công thức";
  switch (item.pantry_purpose_code) {
    case "planning_identified_supplement":
      return "Bổ sung";
    case "school_requested_supplement":
      return "Hàng đặt riêng thủ công";
    case "auto_weekly_pantry":
      return "Hàng đặt riêng tự động";
    default:
      return "Nguồn trực tiếp (lịch sử)";
  }
}

function record(value: unknown): Record<string, JsonValue> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, JsonValue>)
    : null;
}

function parseWorkbench(value: JsonValue | undefined) {
  const workbench = record(value);
  if (
    !workbench ||
    !record(workbench.period) ||
    !record(workbench.allowed_actions) ||
    !record(workbench.pagination) ||
    !Array.isArray(workbench.grouped_requirements) ||
    !Array.isArray(workbench.blocking_issues) ||
    !Array.isArray(workbench.warnings) ||
    !Array.isArray(workbench.run_history)
  )
    return null;
  return workbench as unknown as NeedGenerationWorkbenchData;
}

export function needGenerationWorkbenchFromResult(result: AtlasRpcResult) {
  return result.kind === "success"
    ? parseWorkbench(result.response.workbench)
    : null;
}

export function needGenerationReadbackFromResult(result: AtlasRpcResult) {
  if (result.kind !== "success") return null;
  const readback = record(result.response.authoritative_readback);
  return parseWorkbench(
    readback?.need_generation ?? result.response.authoritative_readback,
  );
}

export function needGenerationContinuitySummaryFromResult(
  result: AtlasRpcResult,
): NeedGenerationContinuitySummary | null {
  if (result.kind !== "success") return null;
  const counts = record(result.response.result_counts);
  const needsReview = counts?.needs_review_count;
  const carriedForward = counts?.carried_forward_count;
  return Number.isInteger(needsReview) &&
    (needsReview as number) >= 0 &&
    Number.isInteger(carriedForward) &&
    (carriedForward as number) >= 0
    ? {
        needsReview: needsReview as number,
        carriedForward: carriedForward as number,
      }
    : null;
}

export function needGenerationResultAllowsExactRetry(result: AtlasRpcResult) {
  return (
    result.kind === "transport_error" ||
    (result.kind === "backend_error" &&
      result.error.retryable === true &&
      result.error.error_code === "RETRYABLE_CONCURRENCY_FAILURE")
  );
}

export function needGenerationResultIsStale(result: AtlasRpcResult) {
  return (
    result.kind === "backend_error" &&
    ["STALE_VERSION", "STALE_SOURCE_BINDING"].includes(result.error.error_code)
  );
}

export function needGenerationResultMessage(result: AtlasRpcResult) {
  if (result.kind === "success")
    return (
      (typeof result.response.safe_operator_message === "string"
        ? result.response.safe_operator_message
        : null) ?? "Atlas đã tải lại nhu cầu mới nhất."
    );
  if (result.kind === "auth_error")
    return "Phiên làm việc đã hết. Vui lòng đăng nhập lại.";
  if (result.kind === "transport_error")
    return "Chưa xác định kết quả thao tác. Atlas không tự gửi lại; hãy làm mới dữ liệu trước khi thực hiện hành động khác.";
  if (result.kind === "client_error")
    return "Ứng dụng không thể thực hiện yêu cầu tạo nhu cầu này.";
  const clockSkewMessage = planningClockSkewMessage(result);
  if (clockSkewMessage) return clockSkewMessage;
  if (
    result.error.error_code === "NEED_GENERATION_HAS_BLOCKERS" &&
    result.error.blocking_references?.some(
      (reference) =>
        record(reference)?.issue_code === "MISSING_ELIGIBLE_RECIPE",
    )
  )
    return "Có món trong thực đơn chưa có công thức áp dụng cho cấp học của trường. Hãy nhờ người phụ trách kiểm tra công thức, sau đó tải lại dữ liệu.";
  const messages: Record<string, string> = {
    MISSING_PLANNING_QUANTITY_POLICY:
      "Chưa có quy tắc số lượng cho một số đơn vị tính trong ngày đã chọn. Hãy liên hệ quản trị viên để bổ sung.",
    ZERO_ACTIVE_CONTRIBUTION_POLICY_REQUIRED:
      "Dữ liệu nhu cầu không hợp lệ: đóng góp bằng 0 không được đưa vào nhu cầu mua hàng.",
    CAPABILITY_DENIED: "Bạn không có quyền tạo hoặc cập nhật nhu cầu.",
    AUTH_SUBJECT_MISMATCH:
      "Phiên người dùng không khớp yêu cầu. Hãy đăng nhập lại.",
    READINESS_NOT_REQUESTED: "Dữ liệu đầu vào chưa sẵn sàng để tạo nhu cầu.",
    CURRENT_EVALUATION_NOT_READY:
      "Dữ liệu đầu vào còn nội dung cần xử lý trước khi tạo nhu cầu.",
    STALE_VERSION:
      "Nhu cầu đã thay đổi. Hãy làm mới dữ liệu trước khi tiếp tục.",
    STALE_SOURCE_BINDING:
      "Dữ liệu nguồn đã thay đổi. Hãy làm mới trước khi tiếp tục.",
    NEED_GENERATION_RUN_ALREADY_ACTIVE: "Kỳ này đã có nhu cầu đang được xử lý.",
    NEED_GENERATION_HAS_BLOCKERS:
      "Cần kiểm tra lại dữ liệu nguồn của ngày đã chọn. Sau khi xử lý, hãy tải lại dữ liệu.",
    DOWNSTREAM_CORRECTION_REQUIRED:
      "Nhu cầu đã được chuyển sang lên đơn và cần quy trình điều chỉnh riêng.",
    RETRYABLE_CONCURRENCY_FAILURE:
      "Có xung đột tạm thời. Có thể thử lại nếu nội dung yêu cầu không thay đổi.",
    IDEMPOTENCY_CONFLICT:
      "Yêu cầu này không còn khớp với thao tác trước. Hãy làm mới dữ liệu trước khi tiếp tục.",
  };
  return (
    messages[result.error.error_code] ??
    "Không thể thực hiện yêu cầu tạo nhu cầu này. Hãy làm mới dữ liệu trước khi tiếp tục."
  );
}

export function formatQuantity(value: number) {
  return new Intl.NumberFormat("vi-VN", {
    maximumFractionDigits: 6,
  }).format(value);
}
