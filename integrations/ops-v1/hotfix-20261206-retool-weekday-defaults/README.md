# OPS v1 Retool weekday attendance defaults

The ordering app already resolves Monday–Friday defaults when loading
attendance. The Admin app's `Chỉnh sửa sĩ số mặc định` page only edits
general headcounts. This draft adds a day selector to the existing table.

Select **Mặc định chung** or one weekday from **Thứ 2** to **Thứ 6**.
For a weekday, a blank uses the school's corresponding general default and
`0` saves an explicit zero. **Lưu** applies edited cells for the selected day.
**Bỏ thay đổi** restores the displayed values. The day selector stays locked
while there are pending edits.

The existing Retool resource and School columns remain the source of truth.
The weekday write updates the selected cells in the existing Monday–Friday
arrays for existing schools. It uses the attendance app's existing precedence
for saved daily counts. General defaults keep the existing OPS v1 behavior.
Enter a whole number from 0 through 32767 when editing a general default.

## Verification

```powershell
$env:OPS_V1_TEST_CONTAINER = 'supabase_db_atlas-k3-local-01'
node --test integrations/ops-v1/hotfix-20261206-retool-weekday-defaults/*.test.mjs
```

The focused tests cover the day projection, save responses, SQL readback,
blank and zero, preserving unedited cells, rejecting invalid batches, and
concurrent saves to different weekdays of the same school. The SQL tests use
disposable local databases.

## Draft and rollback

1. Export OPS - Admin (in production) to Toolscript ZIP.
2. Create a separate private draft copy of that app.
3. Run `python build-preview.py BASELINE.zip PREVIEW.zip DRAFT_APP_ID`.
4. Replace the **draft** app with the generated archive. Verify load, weekday
   selection, pending edits and discard in Preview. Its existing Thuong Hao
   resource is live, so **Lưu** executes a live write.
5. Verify writes in disposable PostgreSQL and review the weekday screen
   before authorizing a live release.

The builder refuses changed source files and refuses the production app ID
as its target. Keep the original export as the rollback artifact. The draft
requires no schema migration or bulk data correction.
