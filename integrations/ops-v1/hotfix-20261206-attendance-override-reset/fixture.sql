-- Synthetic OPS v1 schema in a disposable database. No production data.
create schema auth;
create function auth.uid() returns uuid language sql stable
as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;

create table public.daily_orders (
  id bigint generated always as identity primary key,
  school_id bigint not null,
  service_date date not null,
  student_portions numeric,
  teacher_portions numeric,
  unique (school_id, service_date)
);
create table public.dishes (id bigint primary key, dish_type_id bigint);
create table public.daily_order_dishes (order_id bigint, dish_id bigint);
create table public.fixture_bom (
  school_id bigint, dish_id bigint, ingredient_id bigint, usable_quantity numeric
);
create view public.v_effective_bom_dish as select * from public.fixture_bom;
create table public.pantry_needs (
  service_date date, school_id bigint, ingredient_id bigint, qty_pantry numeric
);
create table public.actual_need_overrides (
  service_date date, school_id bigint, ingredient_id bigint,
  qty_actual numeric not null, note text, updated_by uuid, updated_at timestamptz,
  primary key (service_date, school_id, ingredient_id)
);
create table public.actual_need_overrides_log (
  service_date date, school_id bigint, ingredient_id bigint,
  qty_actual_old numeric, qty_actual_new numeric, note_old text, note_new text, changed_by uuid
);
create table public.purchase_assignments (
  service_date date, school_id bigint, ingredient_id bigint,
  group_token text primary key, supplier_id bigint, split_qty numeric
);
create table public.purchase_orders (id bigint primary key, service_date date);
create table public.purchase_order_lines (id bigint primary key, order_id bigint, qty numeric);
create table public.dispatch_headers (id bigint primary key, service_date date);
create table public.dispatch_lines (id bigint primary key, dispatch_id bigint, qty numeric);

-- Retained scope and precedence, with a constant per-portion fixture recipe.
create view public.v_purchase_assignments_feed as
with sources as (
  select o.service_date, o.school_id, b.ingredient_id,
         (o.student_portions + case when d.dish_type_id = 5 then 0 else o.teacher_portions end)
           * b.usable_quantity as qty
  from public.daily_orders o
  join public.daily_order_dishes od on od.order_id = o.id
  join public.dishes d on d.id = od.dish_id
  join public.v_effective_bom_dish b on b.school_id = o.school_id and b.dish_id = d.id
  union all
  select service_date, school_id, ingredient_id, qty_pantry from public.pantry_needs
)
select s.service_date, s.school_id, s.ingredient_id, coalesce(a.qty_actual, sum(s.qty)) as qty_final
from sources s
left join public.actual_need_overrides a using (service_date, school_id, ingredient_id)
group by s.service_date, s.school_id, s.ingredient_id, a.qty_actual;

-- This fixture fails if the override DELETE invokes a second rebalance.
create function public.fn_rebalance_purchase_assignments_for_keys(jsonb)
returns void language plpgsql as $$
begin
  raise exception 'duplicate rebalance from override deletion';
end;
$$;

-- Live functions captured read-only on 2026-12-06.
CREATE OR REPLACE FUNCTION public.fn_rebalance_purchase_assignments_for_schoolday(p_service_date date, p_school_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.purchase_assignments pa
    WHERE pa.service_date = p_service_date
      AND pa.school_id    = p_school_id
  ) THEN
    RETURN;
  END IF;

  WITH feed AS MATERIALIZED (
    SELECT
      f.service_date,
      f.school_id,
      f.ingredient_id,
      MAX(f.qty_final) AS qty_final
    FROM public.v_purchase_assignments_feed f
    WHERE f.service_date = p_service_date
      AND f.school_id    = p_school_id
      AND f.qty_final > 0
    GROUP BY
      f.service_date,
      f.school_id,
      f.ingredient_id
  ),

  del AS (
    DELETE FROM public.purchase_assignments pa
    WHERE pa.service_date = p_service_date
      AND pa.school_id    = p_school_id
      AND NOT EXISTS (
        SELECT 1
        FROM feed f
        WHERE f.service_date  = pa.service_date
          AND f.school_id     = pa.school_id
          AND f.ingredient_id = pa.ingredient_id
      )
    RETURNING pa.service_date, pa.school_id, pa.ingredient_id
  ),

  base AS (
    SELECT
      pa.service_date,
      pa.school_id,
      pa.ingredient_id,
      pa.group_token,
      pa.supplier_id,
      pa.split_qty,
      f.qty_final AS new_total,
      SUM(pa.split_qty) OVER (
        PARTITION BY pa.service_date, pa.school_id, pa.ingredient_id
      ) AS old_total,
      ROW_NUMBER() OVER (
        PARTITION BY pa.service_date, pa.school_id, pa.ingredient_id
        ORDER BY pa.supplier_id, pa.group_token
      ) AS rn,
      COUNT(*) OVER (
        PARTITION BY pa.service_date, pa.school_id, pa.ingredient_id
      ) AS cnt
    FROM public.purchase_assignments pa
    JOIN feed f
      ON f.service_date  = pa.service_date
     AND f.school_id     = pa.school_id
     AND f.ingredient_id = pa.ingredient_id
    WHERE pa.service_date = p_service_date
      AND pa.school_id    = p_school_id
  ),

  calc AS (
    SELECT
      service_date,
      school_id,
      ingredient_id,
      group_token,
      new_total,
      old_total,
      rn,
      cnt,
      CASE
        WHEN old_total IS NULL OR old_total <= 0 THEN
          CASE WHEN rn = 1 THEN new_total ELSE 0 END
        WHEN rn < cnt THEN ROUND(split_qty * new_total / old_total, 6)
        ELSE NULL
      END AS new_pre
    FROM base
  ),

  sum_pre AS (
    SELECT
      service_date,
      school_id,
      ingredient_id,
      COALESCE(SUM(new_pre), 0) AS s
    FROM calc
    WHERE rn < cnt
    GROUP BY 1, 2, 3
  ),

  final AS (
    SELECT
      c.group_token,
      CASE
        WHEN c.old_total IS NULL OR c.old_total <= 0 THEN c.new_pre
        WHEN c.rn < c.cnt THEN c.new_pre
        ELSE (c.new_total - COALESCE(sp.s, 0))
      END AS new_split_qty
    FROM calc c
    LEFT JOIN sum_pre sp
      ON sp.service_date  = c.service_date
     AND sp.school_id     = c.school_id
     AND sp.ingredient_id = c.ingredient_id
  )

  UPDATE public.purchase_assignments pa
  SET split_qty = f.new_split_qty
  FROM final f
  WHERE pa.group_token = f.group_token
    AND pa.split_qty IS DISTINCT FROM f.new_split_qty;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_log_an_override()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  insert into public.actual_need_overrides_log
  (service_date, school_id, ingredient_id,
   qty_actual_old, qty_actual_new, note_old, note_new, changed_by)
  values
  (coalesce(old.service_date,new.service_date),
   coalesce(old.school_id,new.school_id),
   coalesce(old.ingredient_id,new.ingredient_id),
   old.qty_actual, new.qty_actual,
   old.note, new.note,
   auth.uid());
  return new;
end$function$;

CREATE OR REPLACE FUNCTION public.tg_rebalance_pa_on_actual_need_override_del_stmt()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_keys jsonb;
BEGIN
  IF COALESCE(current_setting('ops.skip_rebalance', true), 'false') = 'true' THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'service_date', k.service_date,
        'school_id',    k.school_id
      )
      ORDER BY k.service_date, k.school_id
    ),
    '[]'::jsonb
  )
  INTO v_keys
  FROM (
    SELECT DISTINCT
      o.service_date,
      o.school_id
    FROM old_rows o
    WHERE o.service_date IS NOT NULL
      AND o.school_id    IS NOT NULL
  ) k;

  IF v_keys <> '[]'::jsonb THEN
    PERFORM public.fn_rebalance_purchase_assignments_for_keys(v_keys);
  END IF;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_rebalance_pa_on_daily_orders_upd_stmt()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record;
BEGIN
  IF COALESCE(current_setting('ops.skip_rebalance', true), 'false') = 'true' THEN
    RETURN NULL;
  END IF;

  FOR r IN
    WITH changed AS (
      SELECT service_date, school_id FROM newtab
      UNION
      SELECT service_date, school_id FROM oldtab
    )
    SELECT DISTINCT service_date, school_id
    FROM changed
    WHERE service_date IS NOT NULL
      AND school_id    IS NOT NULL
  LOOP
    PERFORM public.fn_rebalance_purchase_assignments_for_schoolday(r.service_date, r.school_id);
  END LOOP;

  RETURN NULL;
END;
$function$;

create trigger trg_an_override_log
after insert or delete or update on public.actual_need_overrides
for each row execute function public.tg_log_an_override();

create trigger trg_rebalance_pa_on_actual_need_override_del_stmt
after delete on public.actual_need_overrides
referencing old table as old_rows
for each statement execute function public.tg_rebalance_pa_on_actual_need_override_del_stmt();

create trigger trg_rebalance_pa_on_daily_orders_upd_stmt
after update on public.daily_orders
referencing old table as oldtab new table as newtab
for each statement execute function public.tg_rebalance_pa_on_daily_orders_upd_stmt();

-- The active override writer calls the legacy fast rebalance. Reuse the retained
-- school/day rebalance in this fixture for the single-supplier race.
create function public.fn_rebalance_purchase_assignments_for_keys_fast(jsonb)
returns void language plpgsql as $$
declare
  key record;
begin
  for key in select * from jsonb_to_recordset($1) as k(service_date date, school_id bigint) loop
    perform public.fn_rebalance_purchase_assignments_for_schoolday(key.service_date, key.school_id);
  end loop;
end;
$$;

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

grant execute on function public.tg_rebalance_pa_on_daily_orders_upd_stmt() to public;

create function public.test_assert(p_pass boolean, p_message text)
returns void language plpgsql as $$
begin
  if p_pass is distinct from true then
    raise exception '%', p_message;
  end if;
end;
$$;
