"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Plus, Eye, EyeOff, ChevronRight, Wallet } from "lucide-react";
import { useApp } from "@/lib/app-data";
import { ACCOUNT_GROUPS, ACCOUNT_KINDS } from "@/lib/constants";
import { firstName } from "@/lib/format";
import { Money, PageHeader, Empty, AccountGlyph, BrandTile } from "@/components/ui";
import { brandGroups, groupId, KIND_ORDER, kindOf } from "@/lib/wallet-groups";

// Warna per kelompok untuk bar alokasi
const GROUP_COLOR = { liquid: "#2563EB", investment: "#AF52DE", credit: "#FF453A" };

export default function WalletPage() {
  const { accounts, allAccounts, openAccount, hidden, toggleHidden, user, people, t, scopeId } = useApp();
  const sum = (list) => list.reduce((s, a) => s + a.balance, 0);
  const mine = accounts.filter((a) => a.owner_id === user?.id);
  const shared = accounts.filter((a) => a.owner_id !== user?.id);
  const groups = ACCOUNT_GROUPS.map((g) => ({ ...g, items: accounts.filter((a) => ACCOUNT_KINDS[a.kind]?.group === g.key) })).filter((g) => g.items.length);

  // Jenis dulu (Bank, E-Wallet, …), lalu di dalamnya per merek. Tiap merek jadi satu kartu;
  // yang berisi banyak akun dibuka ke halaman grup, yang satu akun langsung ke akunnya.
  const kinds = useMemo(() => {
    const order = [...KIND_ORDER, ...Object.keys(ACCOUNT_KINDS).filter((k) => !KIND_ORDER.includes(k))];
    return order.map((k) => ({ key: k, kind: ACCOUNT_KINDS[k], items: accounts.filter((a) => kindOf(a) === k) }))
      .filter((g) => g.items.length)
      .map((g) => ({ ...g, groups: brandGroups(g.items) }));
  }, [accounts]);

  const archived = allAccounts.filter((a) => a.archived && (a.owner_id === user?.id || a.owner_id === scopeId));
  // Akun diarsipkan disembunyikan secara bawaan; pilihan tampil/sembunyi diingat per perangkat
  const [showArchived, setShowArchived] = useState(false);
  useEffect(() => { try { setShowArchived(localStorage.getItem("kk-show-archived") === "1"); } catch {} }, []);
  const toggleArchived = () => setShowArchived((v) => { try { localStorage.setItem("kk-show-archived", v ? "0" : "1"); } catch {} return !v; });

  // Alokasi: aset positif per kelompok + utang kartu kredit
  const parts = groups.map((g) => ({ key: g.key, label: g.label, value: Math.abs(sum(g.items)), color: GROUP_COLOR[g.key] })).filter((p) => p.value > 0);
  const partsTotal = parts.reduce((s, p) => s + p.value, 0) || 1;

  return (
    <div>
      <PageHeader title={t("Dompet")} subtitle={t("{n} akun · {m} dibagikan ke kamu", { n: accounts.length, m: shared.length })}
        right={<>
          <button className="icon-btn" onClick={toggleHidden} aria-label={hidden ? t("Tampilkan saldo") : t("Sembunyikan saldo")}>{hidden ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}</button>
          <button className="icon-btn" onClick={() => openAccount({})} aria-label={t("Akun baru")}><Plus className="h-5 w-5" strokeWidth={2.4} /></button>
        </>} />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[400px_minmax(0,1fr)] lg:items-start">
        <section className="relative overflow-hidden rounded-[26px] bg-gradient-to-br from-[#1C1C1E] via-[#2C2C54] to-[#5856D6] p-5 text-white shadow-float lg:sticky lg:top-6">
          <div className="pointer-events-none absolute -right-14 -top-16 h-52 w-52 rounded-full bg-[#AF52DE]/40 blur-2xl" />
          <p className="relative text-[15px] font-medium text-white/75">{t("Kekayaan bersih, semua akun yang kamu lihat")}</p>
          <Money value={sum(accounts)} className="relative mt-1 block text-[34px] font-bold leading-tight tracking-tight" />

          {parts.length > 0 && (
            <div className="relative mt-4">
              <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-white/10">
                {parts.map((p) => <div key={p.key} style={{ width: `${(p.value / partsTotal) * 100}%`, background: p.color }} />)}
              </div>
              <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1">
                {parts.map((p) => (
                  <span key={p.key} className="flex items-center gap-1.5 text-[13px] text-white/80">
                    <i className="h-2 w-2 rounded-full" style={{ background: p.color }} />
                    {t(p.label)} <Money value={p.key === "credit" ? -p.value : p.value} compact className="font-semibold text-white" dots={3} />
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="relative mt-4 grid grid-cols-2 gap-2">
            <div className="rounded-[16px] bg-white/10 p-3">
              <p className="text-[13px] text-white/70">{t("milik kamu")}</p>
              <Money value={sum(mine)} compact className="text-[18px] font-bold" dots={5} />
            </div>
            <div className="rounded-[16px] bg-white/10 p-3">
              <p className="text-[13px] text-white/70">{t("dibagikan")}</p>
              <Money value={sum(shared)} compact className="text-[18px] font-bold" dots={5} />
            </div>
          </div>
        </section>

        <div className="space-y-7">
          {accounts.length === 0 && (
            <Empty title={t("Belum ada akun")} text={t("Buat rekening, e-wallet, atau pocket tabungan.")}
              action={<button className="btn-primary h-11 text-[16px]" onClick={() => openAccount({})}>{t("Buat akun")}</button>} />
          )}

          {kinds.map((k) => {
            const KindIcon = k.kind.icon;
            return (
              <section key={k.key}>
                <div className="mb-3 flex items-center gap-2.5 px-1">
                  <span className="grid h-8 w-8 place-items-center rounded-[9px] bg-fill text-brand-600"><KindIcon className="h-[18px] w-[18px]" /></span>
                  <h2 className="min-w-0 flex-1 truncate section-title">{t(k.kind.label)}</h2>
                  <Money value={sum(k.items)} compact className="flex-none text-[15px] font-semibold text-ink-soft" dots={5} />
                </div>
                <div className="space-y-2">
                  {k.groups.map((g) => <GroupCard key={g.key} g={g} kind={k.key} user={user} people={people} />)}
                </div>
              </section>
            );
          })}

          {accounts.length > 0 && (
            <button onClick={() => openAccount({})}
              className="flex h-14 w-full items-center justify-center gap-2 rounded-[18px] border-2 border-dashed border-control text-[15px] font-medium text-ink-soft active:scale-[.98]">
              <Plus className="h-5 w-5" /> {t("Akun / pocket baru")}
            </button>
          )}

          {archived.length > 0 && (showArchived ? (
            <section>
              <div className="mb-2 flex items-center justify-between px-1">
                <h2 className="section-title">{t("Diarsipkan")}</h2>
                <button onClick={toggleArchived} className="flex items-center gap-1.5 text-[15px] font-medium text-brand-600">
                  <EyeOff className="h-4 w-4" /> {t("Sembunyikan")}
                </button>
              </div>
              <div className="card p-1">
                {archived.map((a) => <AccountRow key={a.id} a={a} user={user} people={people} />)}
              </div>
            </section>
          ) : (
            <button onClick={toggleArchived} className="mx-auto flex items-center gap-1.5 py-2 text-[14px] font-medium text-ink-mute">
              <Eye className="h-4 w-4" /> {t("Tampilkan akun diarsipkan ({n})", { n: archived.length })}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Satu baris di Dompet: merek berisi banyak akun → halaman grup; satu akun → langsung ke akun. */
function GroupCard({ g, kind, user, people }) {
  const { t } = useApp();
  const sum = g.items.reduce((s, a) => s + a.balance, 0);
  const Glyph = g.brand
    ? <BrandTile icon={g.icon} size={40} />
    : <span className="grid h-10 w-10 place-items-center rounded-[11px] bg-fill text-ink-soft"><Wallet className="h-5 w-5" /></span>;

  if (g.items.length === 1) {
    const a = g.items[0];
    const meta = a.owner_id !== user?.id ? t("Milik {name}", { name: firstName(people[a.owner_id]) }) : a.member_count > 0 ? t("Bersama") : g.brand?.name || "";
    return (
      <Link href={`/dompet/${a.id}`} className="card flex items-center gap-3 px-3 py-3 active:bg-fill">
        <AccountGlyph account={a} size={40} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[17px]">{a.name}</span>
          {meta && <span className="block truncate text-[13px] text-ink-soft">{meta}</span>}
        </span>
        <Money value={a.balance} className="flex-none text-[16px] font-semibold" dots={5} />
        <ChevronRight className="h-5 w-5 flex-none text-ink-mute" />
      </Link>
    );
  }
  return (
    <Link href={`/dompet/grup/${encodeURIComponent(groupId(kind, g.key))}`} className="card flex items-center gap-3 px-3 py-3 active:bg-fill">
      {Glyph}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[17px]">{g.brand ? g.brand.name : t("Lainnya")}</span>
        <span className="block truncate text-[13px] text-ink-soft">{t("{n} akun", { n: g.items.length })}</span>
      </span>
      <Money value={sum} className="flex-none text-[16px] font-semibold" dots={5} />
      <ChevronRight className="h-5 w-5 flex-none text-ink-mute" />
    </Link>
  );
}

function AccountRow({ a, user, people }) {
  const { t } = useApp();
  const meta = a.owner_id !== user?.id ? t("Milik {name}", { name: firstName(people[a.owner_id]) }) : a.member_count > 0 ? t("Bersama") : t("Pribadi");
  return (
    <Link href={`/dompet/${a.id}`} className="flex min-h-[60px] items-center gap-3 rounded-[14px] px-3 py-2.5 opacity-70 active:bg-fill">
      <AccountGlyph account={a} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[17px]">{a.name}</span>
        <span className="block truncate text-[14px] text-ink-soft">{t(ACCOUNT_KINDS[a.kind]?.label)} · {meta}</span>
      </span>
      <Money value={a.balance} className="flex-none text-[16px] font-semibold" dots={5} />
    </Link>
  );
}
