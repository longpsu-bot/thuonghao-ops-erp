const fields = {
  default_students_num: "Số học sinh",
  default_teacher_num: "Số giáo viên",
};
const changes = [];
let weekday;

try {
  const selectedDay = String(selDefaultDay.value ?? 0);
  if (!/^[0-5]$/.test(selectedDay)) {
    throw new Error(
      "Hãy chọn Mặc định chung hoặc một ngày từ Thứ 2 đến Thứ 6.",
    );
  }
  weekday = Number(selectedDay);

  for (const [schoolId, patch] of Object.entries(
    tbl_school_defaults.changesetObject ?? {},
  )) {
    if (!/^[1-9]\d{0,18}$/.test(schoolId)) {
      throw new Error("Mã trường không hợp lệ. Hãy tải lại danh sách.");
    }

    const change = { school_id: schoolId };
    for (const [field, label] of Object.entries(fields)) {
      if (!Object.hasOwn(patch ?? {}, field)) continue;

      const raw = patch[field];
      const value = typeof raw === "string" ? raw.trim() : raw;
      if (weekday > 0 && (value == null || value === "")) {
        change[field] = null;
        continue;
      }

      const count =
        typeof value === "string" && /^\d+$/.test(value)
          ? Number(value)
          : value;
      if (!Number.isInteger(count) || count < 0 || count > 32767) {
        throw new Error(
          `${label} (mã trường ${schoolId}) phải là số nguyên từ 0 đến 32767.`,
        );
      }
      change[field] = count;
    }
    if (Object.keys(change).length > 1) changes.push(change);
  }
} catch (error) {
  utils.showNotification({
    title: "Dữ liệu chưa hợp lệ",
    body: error.message,
    notificationType: "error",
  });
  return;
}

if (!changes.length) {
  utils.showNotification({
    title: "Không có thay đổi",
    body: "Bạn chưa chỉnh sửa dữ liệu nào.",
    notificationType: "info",
  });
  return;
}

try {
  await upsert_payload.setValue(JSON.stringify({ weekday, changes }));
  const result = await q_school_defaults_upsert.trigger({ throwOnError: true });
  const savedIds = Array.isArray(result)
    ? result.map((row) => row.school_id)
    : (result?.school_id ?? []);
  const saved = new Set(savedIds.map(String));
  if (
    saved.size !== changes.length ||
    !changes.every((row) => saved.has(row.school_id))
  ) {
    throw new Error("Không thể xác nhận tất cả các trường đã được cập nhật.");
  }
} catch {
  utils.showNotification({
    title: "Chưa xác nhận đã lưu",
    body: "Các chỉnh sửa vẫn còn trong bảng. Hãy kiểm tra danh sách trường trước khi thử lại.",
    notificationType: "error",
  });
  return;
}

let reloaded = false;
try {
  reloaded = Boolean(
    await q_school_defaults_load.trigger({ throwOnError: true }),
  );
} catch {
  // The write was confirmed. Report the reload separately to avoid a repeat save.
}
tbl_school_defaults.clearChangeset();

if (!reloaded) {
  utils.showNotification({
    title: "Đã lưu nhưng chưa tải lại bảng",
    body: "Hãy tải lại danh sách để xem sĩ số vừa lưu.",
    notificationType: "warning",
  });
  return;
}

utils.showNotification({
  title: "Đã lưu",
  body: `Đã cập nhật ${changes.length} trường.`,
  notificationType: "success",
});
