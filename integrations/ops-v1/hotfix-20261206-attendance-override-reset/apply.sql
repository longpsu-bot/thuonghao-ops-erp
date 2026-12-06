-- OPS v1 only. Keep outside Atlas Supabase migrations.
begin;

do $guard$
declare
  expected record;
begin
  for expected in select * from (values
    ('public.tg_rebalance_pa_on_daily_orders_upd_stmt()', '89bf54b0af784efbdfbab4204db89d88'),
    ('public.app_upsert_actual_need_overrides_bulk(jsonb,uuid)', '665feb157487b618264755a4d7eeac26')
  ) sources(signature, body_hash)
  loop
    if not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid = to_regprocedure(expected.signature)
        and md5(replace(p.prosrc, chr(13), '')) = expected.body_hash
        and pg_get_userbyid(p.proowner) = 'postgres'
        and p.prosecdef
        and p.provolatile = 'v'
        and not p.proisstrict
        and p.prolang = (select oid from pg_catalog.pg_language where lanname = 'plpgsql')
        and p.proconfig = array['search_path=public']
    ) then
      raise exception 'OPS_V1_ATTENDANCE_HOTFIX_SOURCE_MISMATCH: %', expected.signature
        using errcode = '55000';
    end if;
  end loop;

  if not exists (
    select 1 from pg_catalog.pg_trigger t
    where t.tgfoid = 'public.tg_rebalance_pa_on_daily_orders_upd_stmt()'::regprocedure
      and t.tgrelid = 'public.daily_orders'::regclass
      and t.tgname = 'trg_rebalance_pa_on_daily_orders_upd_stmt'
      and t.tgtype = 16 -- AFTER UPDATE, FOR EACH STATEMENT
      and t.tgenabled in ('O', 'A')
      and t.tgqual is null
      and t.tgoldtable = 'oldtab'
      and t.tgnewtable = 'newtab'
  ) then
    raise exception 'OPS_V1_ATTENDANCE_HOTFIX_SOURCE_MISMATCH: attendance trigger'
      using errcode = '55000';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_proc p on p.oid = t.tgfoid
    where t.tgrelid = 'public.actual_need_overrides'::regclass
      and t.tgname = 'trg_an_override_log'
      and p.oid = 'public.tg_log_an_override()'::regprocedure
      and md5(replace(p.prosrc, chr(13), '')) = '34c10bf91cb50ba27f13653a28881a10'
      and t.tgtype = 29 -- AFTER INSERT OR DELETE OR UPDATE, FOR EACH ROW
      and t.tgenabled in ('O', 'A')
      and t.tgqual is null
  ) or not exists (
    select 1
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_proc p on p.oid = t.tgfoid
    where t.tgrelid = 'public.actual_need_overrides'::regclass
      and t.tgname = 'trg_rebalance_pa_on_actual_need_override_del_stmt'
      and p.oid = 'public.tg_rebalance_pa_on_actual_need_override_del_stmt()'::regprocedure
      and md5(replace(p.prosrc, chr(13), '')) = '346f7a99acc6c465e8f2deb05faa09a5'
      and t.tgtype = 8 -- AFTER DELETE, FOR EACH STATEMENT
      and t.tgenabled in ('O', 'A')
      and t.tgqual is null
      and t.tgoldtable = 'old_rows'
  ) then
    raise exception 'OPS_V1_ATTENDANCE_HOTFIX_SOURCE_MISMATCH: override audit or rebalance trigger'
      using errcode = '55000';
  end if;
end;
$guard$;

CREATE OR REPLACE FUNCTION public.tg_rebalance_pa_on_daily_orders_upd_stmt()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  v_skip_rebalance text := COALESCE(current_setting('ops.skip_rebalance', true), 'false');
BEGIN
  IF TG_RELID <> 'public.daily_orders'::regclass
     OR TG_NAME <> 'trg_rebalance_pa_on_daily_orders_upd_stmt' THEN
    RAISE EXCEPTION 'OPS_V1_ATTENDANCE_HOTFIX_UNEXPECTED_TRIGGER'
      USING ERRCODE = '55000';
  END IF;

  IF v_skip_rebalance = 'true' THEN
    RETURN NULL;
  END IF;

  -- The row-level DELETE audit still runs. Suppress the second rebalance
  -- that the override table's statement trigger would otherwise request.
  PERFORM set_config('ops.skip_rebalance', 'true', true);

  WITH changed_attendance AS MATERIALIZED (
    SELECT n.id, n.service_date, n.school_id,
           COALESCE(n.student_portions, 0) <> COALESCE(o.student_portions, 0) AS students_changed,
           COALESCE(n.teacher_portions, 0) <> COALESCE(o.teacher_portions, 0) AS teachers_changed
    FROM newtab n
    JOIN oldtab o USING (id, service_date, school_id)
    WHERE (COALESCE(n.student_portions, 0), COALESCE(n.teacher_portions, 0))
          <> (COALESCE(o.student_portions, 0), COALESCE(o.teacher_portions, 0))
  )
  DELETE FROM public.actual_need_overrides a
  USING changed_attendance c
  WHERE a.service_date = c.service_date
    AND a.school_id = c.school_id
    AND EXISTS (
      SELECT 1
      FROM public.daily_order_dishes od
      JOIN public.dishes d ON d.id = od.dish_id
      JOIN public.v_effective_bom_dish b
        ON b.school_id = c.school_id AND b.dish_id = od.dish_id
      WHERE od.order_id = c.id
        AND b.ingredient_id = a.ingredient_id
        AND (c.students_changed OR (c.teachers_changed AND d.dish_type_id IS DISTINCT FROM 5))
    );

  PERFORM set_config('ops.skip_rebalance', v_skip_rebalance, true);

  FOR r IN
    WITH changed AS (
      SELECT service_date, school_id FROM newtab
      UNION
      SELECT service_date, school_id FROM oldtab
    )
    SELECT DISTINCT service_date, school_id
    FROM changed
    WHERE service_date IS NOT NULL
      AND school_id IS NOT NULL
    ORDER BY service_date, school_id
  LOOP
    PERFORM public.fn_rebalance_purchase_assignments_for_schoolday(r.service_date, r.school_id);
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.app_upsert_actual_need_overrides_bulk(payload jsonb, p_user uuid DEFAULT NULL::uuid)
 RETURNS TABLE(input_rows integer, canonical_rows integer, upserted integer, deleted integer, rebalance_keys integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_payload          jsonb := COALESCE(payload, '[]'::jsonb);
  v_user             uuid  := COALESCE(p_user, auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid);
  v_input_rows       integer := 0;
  v_canonical_rows   integer := 0;
  v_upserted         integer := 0;
  v_deleted          integer := 0;
  v_rebalance_keys   integer := 0;
  v_keys             jsonb := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(v_payload) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'payload must be a JSON array';
  END IF;

  SELECT COUNT(*)
  INTO v_input_rows
  FROM jsonb_array_elements(v_payload);

  -- Attendance already locks these rows when it writes the counts. Fail before
  -- writing quantities if another save owns a row in this batch.
  BEGIN
    PERFORM d.id
    FROM public.daily_orders d
    JOIN (
      SELECT DISTINCT NULLIF(e.obj->>'school_id', '')::bigint AS school_id,
                      NULLIF(e.obj->>'service_date', '')::date AS service_date
      FROM jsonb_array_elements(v_payload) AS e(obj)
      WHERE NULLIF(e.obj->>'ingredient_id', '') IS NOT NULL
    ) k USING (school_id, service_date)
    ORDER BY d.id
    FOR NO KEY UPDATE OF d NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION USING ERRCODE = '55P03',
      MESSAGE = 'Sĩ số hoặc số lượng đang được lưu. Tải lại trước khi lưu số lượng.';
  END;

  PERFORM set_config('ops.skip_rebalance', 'true', true);

  WITH raw_rows AS (
    SELECT
      e.ord::bigint AS ord,
      NULLIF(e.obj->>'service_date', '')::date    AS service_date,
      NULLIF(e.obj->>'school_id', '')::bigint     AS school_id,
      NULLIF(e.obj->>'ingredient_id', '')::bigint AS ingredient_id,
      CASE
        WHEN e.obj ? 'qty_actual'
         AND NULLIF(e.obj->>'qty_actual', '') IS NOT NULL
        THEN (e.obj->>'qty_actual')::numeric
        ELSE NULL
      END AS qty_actual,
      CASE
        WHEN e.obj ? 'note' THEN e.obj->>'note'
        ELSE NULL
      END AS note
    FROM jsonb_array_elements(v_payload) WITH ORDINALITY AS e(obj, ord)
  ),

  valid_rows AS (
    SELECT *
    FROM raw_rows
    WHERE service_date  IS NOT NULL
      AND school_id     IS NOT NULL
      AND ingredient_id IS NOT NULL
  ),

  canon AS (
    SELECT DISTINCT ON (service_date, school_id, ingredient_id)
      service_date,
      school_id,
      ingredient_id,
      qty_actual,
      note
    FROM valid_rows
    ORDER BY service_date, school_id, ingredient_id, ord DESC
  ),

  up AS (
    INSERT INTO public.actual_need_overrides AS o
      (service_date, school_id, ingredient_id, qty_actual, note, updated_by, updated_at)
    SELECT
      c.service_date,
      c.school_id,
      c.ingredient_id,
      c.qty_actual,   -- exact decimal, no rounding/ceiling
      c.note,
      v_user,
      now()
    FROM canon c
    WHERE c.qty_actual IS NOT NULL
    ON CONFLICT (service_date, school_id, ingredient_id)
    DO UPDATE SET
      qty_actual = EXCLUDED.qty_actual,
      note       = EXCLUDED.note,
      updated_by = v_user,
      updated_at = now()
    RETURNING 1
  ),

  del AS (
    DELETE FROM public.actual_need_overrides o
    USING canon c
    WHERE c.qty_actual IS NULL
      AND o.service_date  = c.service_date
      AND o.school_id     = c.school_id
      AND o.ingredient_id = c.ingredient_id
    RETURNING 1
  ),

  keyset AS (
    SELECT DISTINCT
      c.service_date,
      c.school_id
    FROM canon c
  )

  SELECT
    (SELECT COUNT(*) FROM canon),
    (SELECT COUNT(*) FROM up),
    (SELECT COUNT(*) FROM del),
    (SELECT COUNT(*) FROM keyset),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'service_date', k.service_date,
            'school_id',    k.school_id
          )
          ORDER BY k.service_date, k.school_id
        )
        FROM keyset k
      ),
      '[]'::jsonb
    )
  INTO
    v_canonical_rows,
    v_upserted,
    v_deleted,
    v_rebalance_keys,
    v_keys;

  PERFORM set_config('ops.skip_rebalance', 'false', true);

  IF v_keys <> '[]'::jsonb THEN
    PERFORM public.fn_rebalance_purchase_assignments_for_keys_fast(v_keys);
  END IF;

  RETURN QUERY
  SELECT
    COALESCE(v_input_rows, 0),
    COALESCE(v_canonical_rows, 0),
    COALESCE(v_upserted, 0),
    COALESCE(v_deleted, 0),
    COALESCE(v_rebalance_keys, 0);
END;
$function$;

commit;
