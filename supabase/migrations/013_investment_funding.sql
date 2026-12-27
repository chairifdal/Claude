-- =====================================================================
-- 013 — sumber dana akun investasi. Aman dijalankan ulang.
--   accounts.funding_account_id : pocket tabungan yang mengisi akun investasi ini
--   (mis. akun "Bibit Mobil" ← pocket "Mobil"). Dipakai saat impor: pembayaran ke Bibit dari
--   Main dicatat sebagai transfer ke akun investasi yang sumber dananya baru saja mengirim uang ke Main.
-- =====================================================================
alter table public.accounts add column if not exists funding_account_id uuid
  references public.accounts(id) on delete set null;
do $$ begin
  alter table public.accounts add constraint accounts_funding_not_self_chk check (funding_account_id is null or funding_account_id <> id);
exception when duplicate_object then null; end $$;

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
