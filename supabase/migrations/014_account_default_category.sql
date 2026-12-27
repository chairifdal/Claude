-- =====================================================================
-- 014 — kategori bawaan per akun. Aman dijalankan ulang.
--   accounts.default_category_id : kategori pengeluaran yang otomatis terpilih saat mencatat dari akun ini
--   (mis. Flazz → Transport › Parking & Toll). Juga dipakai saat impor mutasi akun tersebut.
-- =====================================================================
alter table public.accounts add column if not exists default_category_id uuid
  references public.categories(id) on delete set null;

-- View saldo dibuat ulang supaya kolom baru ikut (a.* dibekukan saat view dibuat)
drop view if exists public.account_balances;
create view public.account_balances
with (security_invoker = true) as
select
  a.*,
  a.initial_balance
    + coalesce((select sum(case when t.type = 'income' then t.amount else -(t.amount + t.fee) end)
                from public.transactions t where t.account_id = a.id), 0)
    + coalesce((select sum(t.amount) from public.transactions t
                where t.to_account_id = a.id and t.type = 'transfer'), 0)
    as balance,
  a.initial_qty
    + coalesce((select sum(case when t.type = 'income' then t.quantity else -t.quantity end)
                from public.transactions t where t.account_id = a.id and t.quantity is not null), 0)
    + coalesce((select sum(t.quantity) from public.transactions t
                where t.to_account_id = a.id and t.type = 'transfer' and t.quantity is not null), 0)
    as qty_balance,
  case when a.owner_id = auth.uid() then 'owner'
       else (select m.role from public.account_members m
             where m.account_id = a.id and m.user_id = auth.uid())
  end as my_role,
  (select count(*) from public.account_members m where m.account_id = a.id) as member_count
from public.accounts a;
grant select on public.account_balances to authenticated;
