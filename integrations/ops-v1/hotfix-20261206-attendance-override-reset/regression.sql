begin;
set local ops.skip_rebalance = 'false';

insert into public.daily_orders (school_id, service_date, student_portions, teacher_portions)
values (1, '2030-01-07', 400, 0), (1, '2030-01-08', null, 0),
       (2, '2030-01-07', 400, 0), (3, '2030-01-07', 400, 0);
insert into public.dishes values (10, 5), (20, 2);
insert into public.daily_order_dishes
select o.id, d.id from public.daily_orders o cross join public.dishes d;
insert into public.fixture_bom
select s.id, b.* from (values (1), (2), (3)) s(id)
cross join (values (10, 100, 0.05), (20, 200, 0.10), (20, 201, 0.01)) b;
-- 300 is Pantry-only. 201 has both a recipe quantity and a fixed Pantry addition.
insert into public.pantry_needs values ('2030-01-07', 1, 300, 7), ('2030-01-07', 1, 201, 2);
insert into public.actual_need_overrides values
  ('2030-01-07', 1, 100, 19, 'prior pho quantity'),
  ('2030-01-07', 1, 200, 39, 'prior lunch quantity'),
  ('2030-01-07', 1, 201, 8, 'prior combined quantity'),
  ('2030-01-07', 1, 300, 6, 'pantry only'),
  ('2030-01-08', 1, 100, 18, 'other date'),
  ('2030-01-07', 2, 100, 17, 'other school'),
  ('2030-01-07', 3, 100, 14, 'another changed school');
insert into public.purchase_assignments values
  ('2030-01-07', 1, 100, 'pho-a', 1, 10), ('2030-01-07', 1, 100, 'pho-b', 2, 9),
  ('2030-01-07', 1, 200, 'lunch', 1, 39), ('2030-01-07', 1, 201, 'recipe-plus-pantry', 1, 8),
  ('2030-01-07', 1, 300, 'pantry-only', 1, 6), ('2030-01-07', 3, 100, 'other-pho', 1, 14);
insert into public.purchase_orders values (1, '2030-01-07');
insert into public.purchase_order_lines values (1, 1, 19);
insert into public.dispatch_headers values (1, '2030-01-07');
insert into public.dispatch_lines values (1, 1, 19);
truncate public.actual_need_overrides_log;

-- Retool uses a bulk upsert with both portion columns, including unchanged rows.
insert into public.daily_orders (school_id, service_date, student_portions, teacher_portions)
values (1, '2030-01-07', 300, 0), (2, '2030-01-07', 400, 0),
       (3, '2030-01-07', 320, 0), (4, '2030-01-07', 400, 0)
on conflict (school_id, service_date) do update set
  student_portions = excluded.student_portions,
  teacher_portions = excluded.teacher_portions;

select public.test_assert(
  (select qty_final = 15 from public.v_purchase_assignments_feed
   where school_id = 1 and service_date = '2030-01-07' and ingredient_id = 100),
  'attendance regression: the saved 19 kg still masks the new 15 kg recipe quantity'
);
select public.test_assert(
  (select array_agg(split_qty order by supplier_id) = array[7.894737, 7.105263]
   from public.purchase_assignments where school_id = 1 and ingredient_id = 100),
  'supplier quantities did not rebalance proportionally to 15 kg'
);
select public.test_assert(
  (select split_qty = 16 from public.purchase_assignments where group_token = 'other-pho')
  and (select count(*) = 1 from public.daily_orders where school_id = 4),
  'bulk save missed a changed school or failed to insert a new school/day'
);
select public.test_assert(
  (select array_agg(qty_actual order by qty_actual) = array[6, 17, 18]::numeric[]
   from public.actual_need_overrides),
  'unrelated school/day or Pantry-only override changed'
);
select public.test_assert(
  (select count(*) = 4 from public.actual_need_overrides_log)
  and exists (
    select 1 from public.actual_need_overrides_log
    where school_id = 1 and ingredient_id = 100 and qty_actual_old = 19 and qty_actual_new is null
      and note_old = 'prior pho quantity' and changed_by = auth.uid()
  ),
  'attendance reset did not preserve the previous quantity, note and actor in the audit'
);
select public.test_assert(
  (select split_qty = 5 from public.purchase_assignments where group_token = 'recipe-plus-pantry')
  and (select split_qty = 6 from public.purchase_assignments where group_token = 'pantry-only')
  and (select qty_pantry = 2 from public.pantry_needs where ingredient_id = 201),
  'the mixed recipe should recalculate with its original fixed Pantry addition'
);

-- An override newly entered against 300 students survives a retry at 300.
insert into public.actual_need_overrides values
  ('2030-01-07', 1, 100, 14, 'new breakfast override'),
  ('2030-01-07', 1, 200, 29, 'new lunch override');
update public.daily_orders set student_portions = 300, teacher_portions = 0
where school_id = 1 and service_date = '2030-01-07';
select public.test_assert(
  (select count(*) = 2 from public.actual_need_overrides
   where school_id = 1 and service_date = '2030-01-07' and ingredient_id in (100, 200)),
  'an unchanged attendance replay discarded a new override'
);

-- Failure in the existing rebalance must also roll back attendance and the override audit.
create function public.test_reject_rebalance() returns trigger language plpgsql as $$
begin
  raise exception 'fixture rebalance failure' using errcode = '23514';
end;
$$;
create trigger test_reject_rebalance before update on public.purchase_assignments
for each row execute function public.test_reject_rebalance();
do $$
begin
  begin
    update public.daily_orders set student_portions = 250
    where school_id = 1 and service_date = '2030-01-07';
    raise exception 'expected rebalance failure';
  exception when check_violation then
    perform public.test_assert(sqlerrm = 'fixture rebalance failure', sqlerrm);
  end;
end;
$$;
drop trigger test_reject_rebalance on public.purchase_assignments;
select public.test_assert(
  (select student_portions = 300 from public.daily_orders where school_id = 1 and service_date = '2030-01-07')
  and (select qty_actual = 14 from public.actual_need_overrides
       where school_id = 1 and service_date = '2030-01-07' and ingredient_id = 100)
  and not exists (
    select 1 from public.actual_need_overrides_log
    where school_id = 1 and service_date = '2030-01-07' and ingredient_id = 100
      and qty_actual_old = 14 and qty_actual_new is null
  ),
  'rebalance failure left partial attendance, override, or audit changes'
);

-- Breakfast excludes teachers in the retained recipe calculation.
update public.daily_orders set teacher_portions = 20
where school_id = 1 and service_date = '2030-01-07';
select public.test_assert(
  (select qty_actual = 14 from public.actual_need_overrides
   where school_id = 1 and service_date = '2030-01-07' and ingredient_id = 100)
  and (select split_qty = 32 from public.purchase_assignments where group_token = 'lunch'),
  'a teacher-only edit affected breakfast or failed to recalculate lunch'
);

-- Retool normalizes a saved null student count to zero even on a teacher-only edit.
insert into public.actual_need_overrides values ('2030-01-08', 1, 200, 3, 'lunch on legacy day');
insert into public.daily_orders (school_id, service_date, student_portions, teacher_portions)
values (1, '2030-01-08', 0, 20)
on conflict (school_id, service_date) do update set
  student_portions = excluded.student_portions, teacher_portions = excluded.teacher_portions;
select public.test_assert(
  (select qty_actual = 18 from public.actual_need_overrides
   where school_id = 1 and service_date = '2030-01-08' and ingredient_id = 100)
  and not exists (
    select 1 from public.actual_need_overrides
    where school_id = 1 and service_date = '2030-01-08' and ingredient_id = 200
  ),
  'legacy null normalized to zero should not affect breakfast on a teacher-only edit'
);

update public.daily_orders set student_portions = 0, teacher_portions = 0
where school_id = 1 and service_date = '2030-01-07';
select public.test_assert(
  not exists (select 1 from public.purchase_assignments where school_id = 1 and ingredient_id in (100, 200))
  and (select split_qty = 2 from public.purchase_assignments where group_token = 'recipe-plus-pantry'),
  'explicit zero should remove recipe demand and retain the fixed Pantry quantity'
);
select public.test_assert(
  (select qty = 19 from public.purchase_order_lines where id = 1)
  and (select qty = 19 from public.dispatch_lines where id = 1)
  and (select count(*) = 1 from public.purchase_orders)
  and (select count(*) = 1 from public.dispatch_headers),
  'issued PO or Dispatch content changed'
);
select public.test_assert(
  current_setting('ops.skip_rebalance', true) = 'false',
  'attendance reset leaked its rebalance setting'
);
rollback;
