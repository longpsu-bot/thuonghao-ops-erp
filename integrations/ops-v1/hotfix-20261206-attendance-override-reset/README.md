# OPS v1 attendance quantity hotfix

At 400 students the recipe calls for 20 kg of phở. An operator saves 19 kg.
Changing attendance to 300 updates the recipe calculation to 15 kg, while the
saved absolute 19 kg still wins on reload and during allocation.

On a change to saved student or teacher portions, the existing OPS v1
`daily_orders` update trigger clears the affected recipe quantity overrides
for that school and date. The existing deletion audit records the previous
quantity and note. The existing school/day rebalance runs after the reset as
part of the same transaction.

Both saves use the existing daily order's row lock for each school and date.
A quantity saved first is cleared if attendance subsequently changes its
recipe basis. A quantity save that overlaps a locked order stops before any
write and asks the operator to reload and retry. Legacy blank counts compare as
zero, matching the Retool attendance save.

Scope follows the effective recipe for the saved menu. Breakfast excludes
teacher portions. An ingredient used only in Pantry retains its override.
For a combined recipe and Pantry ingredient, its total returns to the recipe
calculation plus the saved Pantry quantity. The existing PO and Dispatch
snapshots retain their issued quantities.

## Implementation and verification

1. Reproduce the 400 → 300 change using the retained attendance trigger and
   the Retool bulk-upsert shape in a disposable PostgreSQL database.
2. Replace the attendance trigger function and the existing bulk quantity save
   function in `apply.sql`. Preserve both originals in `rollback.sql` and
   guard the required audit and trigger bindings.
3. Verify bulk saves, proportional supplier quantities, existing audit notes,
   no-op retries, teacher-only updates, explicit zero, Pantry, issued documents,
   and atomic rollback if allocation fails.
4. Publish a draft PR and let GitHub run the required validation.

Run the isolated regression with the local Docker engine.

```powershell
$env:OPS_V1_TEST_CONTAINER = 'supabase_db_atlas-k3-local-01'
node integrations/ops-v1/hotfix-20261206-attendance-override-reset/regression.mjs
```

The runner creates and drops its own database inside the selected local
container. It runs the retained attendance, audit, and school/day rebalance
functions against synthetic data with a simplified recipe view. Two concurrent
PostgreSQL sessions verify both save orders. The runner checks the source and
trigger guards and compares function identity, ownership, grants, and settings
across apply and rollback.

## Release and rollback

Target OPS v1 project `qnthofvccilhnefdcxnz`. This manual migration package lives
outside Atlas's automated migration path. Hosted application follows the
reviewed OPS v1 release decision. The apply script replaces the two existing
functions, preserving their signatures and privileges. It performs no
backfill. To undo, apply the guarded rollback to restore both prior functions.
Override quantities and notes cleared by attendance saves remain available in
the existing audit log for reviewed recovery.
