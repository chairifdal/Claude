-- =====================================================================
-- 011 — impor mutasi bank (PDF). Aman dijalankan ulang.
--   transactions.external_ref : nomor referensi dari bank, mis. "jago:261130-84PW-4ALBRL".
--   Unik, supaya mutasi yang sama tidak pernah tercatat dua kali walaupun file diimpor ulang
--   (atau mutasi pocket yang sama muncul di riwayat dua pocket).
-- =====================================================================
alter table public.transactions add column if not exists external_ref text;
create unique index if not exists tx_external_ref_uniq on public.transactions(external_ref);
