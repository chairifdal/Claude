-- Akun utama: anggota (member) mengikuti semua yang ada di akun utama (main).
-- Semua akun milik main otomatis dibagikan ke member (termasuk akun baru), dan anggarannya ikut terbaca.
-- Kategori & profil sudah terbaca lewat is_connected(). Aplikasi memakai pengaturan milik main untuk member.
-- Tabel ini sengaja tidak punya policy tulis: hubungan hanya bisa dibuat dari sisi server.
create table if not exists public.household_links (
  member_id uuid primary key references public.profiles(id) on delete cascade,
  main_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'viewer' check (role in ('viewer', 'editor')),
  created_at timestamptz not null default now(),
  check (member_id <> main_id)
);
alter table public.household_links enable row level security;
revoke all on public.household_links from anon, authenticated;
grant select on public.household_links to authenticated;
drop policy if exists household_links_select on public.household_links;
create policy household_links_select on public.household_links for select to authenticated
  using (member_id = auth.uid() or main_id = auth.uid());

-- Hubungan baru: bagikan semua akun main yang sudah ada (peran yang sudah diatur tidak diubah)
create or replace function public.share_main_accounts() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  insert into account_members(account_id, user_id, role)
    select a.id, new.member_id, new.role from accounts a where a.owner_id = new.main_id
    on conflict (account_id, user_id) do nothing;
  return new;
end $$;
drop trigger if exists share_main_accounts on public.household_links;
create trigger share_main_accounts after insert on public.household_links
  for each row execute function public.share_main_accounts();

-- Akun baru milik main: langsung dibagikan ke semua member
create or replace function public.share_new_account() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  insert into account_members(account_id, user_id, role)
    select new.id, l.member_id, l.role from household_links l where l.main_id = new.owner_id
    on conflict (account_id, user_id) do nothing;
  return new;
end $$;
drop trigger if exists share_new_account on public.accounts;
create trigger share_new_account after insert on public.accounts
  for each row execute function public.share_new_account();
revoke execute on function public.share_main_accounts() from public, anon, authenticated;
revoke execute on function public.share_new_account() from public, anon, authenticated;

-- Anggaran main terbaca oleh member (mengubah tetap hanya pemiliknya)
drop policy if exists budgets_select_main on public.budgets;
create policy budgets_select_main on public.budgets for select to authenticated
  using (exists (select 1 from public.household_links l where l.member_id = auth.uid() and l.main_id = budgets.owner_id));
