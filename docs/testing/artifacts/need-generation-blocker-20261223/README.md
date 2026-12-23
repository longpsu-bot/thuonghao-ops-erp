# Confirmed Need generation failure

Staff select a service date in **Xác nhận nhu cầu** and use **Tạo nhu cầu**
or **Cập nhật nhu cầu**. Input readiness can pass before the command checks
the eligible released Recipe for each Menu assignment.

The local review used the `not_generated` fixture for 7 September and the
existing RMVP-04 failure envelope. The command returned
`NEED_GENERATION_HAS_BLOCKERS`, `retryable: false`, `NO_COMMITTED_CHANGE`
and a `MISSING_ELIGIBLE_RECIPE` entry in `blocking_references`.

| Edge viewport | Before                                                      | After                                       |
| ------------- | ----------------------------------------------------------- | ------------------------------------------- |
| 1366 × 768    | [Generic warning and conflicting readiness](BEFORE1366.png) | [Recipe guidance and reload](AFTER1366.png) |
| 390 × 844     | [Repeat generation offered](BEFORE390.png)                  | [Wrapped guidance and reload](AFTER390.png) |

The images show the workbench area. At both widths Enter submitted the
focused generation button. The failure replaced the input summary and the
generation action. Enter on **Tải lại dữ liệu hiện tại** re-read the date and
restored the action on a ready response. Both views fit without horizontal
scroll. No table rows were present in this state.

The issue reference contains a code and an opaque ID. The UI does not
guess a Dish or School, display internal references or automatically repeat
the write. Reload checks source readiness. The next explicit command checks
Recipe eligibility again. Missing base Recipes on a Dish already used by an
approved Menu remain subject to the
[Dish lock](../../../api/rmvp-02a-recipes-bom.md#dish-wide-lock-coverage).
There is no change to authorization, Recipe selection, data or schema.
Reverting the frontend change restores the previous display.
