"use client";
import { useMemo, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { useApp } from "@/lib/app-data";
import { firstName } from "@/lib/format";
import { ACCOUNT_KINDS } from "@/lib/constants";
import { walletGroups } from "@/lib/wallet-groups";
import { AccountGlyph, Money, Reveal } from "./ui";

// Daftar sepanjang ini atau lebih: tampilkan kolom cari
const SEARCH_FROM = 8;

/**
 * Pemilih akun: satu baris berisi akun terpilih; ketuk untuk membuka daftar.
 * Daftar: kolom cari, chip "Terakhir dipakai" (recentIds), lalu akun per jenis & merek
 * (mis. semua pocket Jago di bawah "Jago") dalam kotak yang bisa di-scroll.
 */
export default function AccountPicker({ id, label, accounts, value, onChange, placeholder, recentIds = [] }) {
  const { user, people, t } = useApp();
  const [open, setOpen] = useState(!value);
  const [query, setQuery] = useState("");
  const selected = accounts.find((a) => a.id === value);
  const meta = (a) => (a.owner_id !== user?.id ? t("Milik {name}", { name: firstName(people[a.owner_id]) }) : null);

  const q = query.trim().toLowerCase();
  const shown = q ? accounts.filter((a) => a.name.toLowerCase().includes(q)) : accounts;
  const sections = useMemo(() => walletGroups(shown).map(({ gid, kind, group }) => ({
    key: gid,
    title: group.brand ? group.brand.name : t(ACCOUNT_KINDS[kind]?.label.split(" /")[0] || "Lainnya"),
    items: group.items,
  })), [shown, t]);
  const recent = useMemo(() => {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    return [...new Set(recentIds)].map((x) => byId.get(x)).filter(Boolean).slice(0, 6);
  }, [recentIds, accounts]);

  const pick = (a) => { onChange(a.id); setOpen(false); setQuery(""); };

  return (
    <div>
      {label && <p id={`${id}-label`} className="label">{label}</p>}
      <div className="rounded-control bg-surface shadow-card">
        <button type="button" aria-expanded={open} aria-labelledby={label ? `${id}-label` : undefined} onClick={() => setOpen((o) => !o)}
          className="flex min-h-[60px] w-full items-center gap-3 px-3 py-2 text-left">
          {selected ? (
            <>
              <AccountGlyph account={selected} size={36} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] font-medium">{selected.name}</span>
                <span className="block truncate text-[14px] text-ink-soft">{meta(selected) || <Money value={selected.balance} dots={5} />}</span>
              </span>
            </>
          ) : (
            <span className="flex-1 text-[16px] text-ink-soft">{placeholder || t("Pilih akun")}</span>
          )}
          <ChevronDown className={`h-5 w-5 flex-none text-ink-soft transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        <Reveal open={open}>
          <div className="border-t border-rule">
            {accounts.length >= SEARCH_FROM && (
              <div className="relative px-2 pt-2">
                <Search className="pointer-events-none absolute left-5 top-1/2 mt-1 h-4 w-4 -translate-y-1/2 text-ink-mute" />
                <input type="search" className="field h-10 pl-9 pr-9 text-[16px]" placeholder={t("Cari akun")} aria-label={t("Cari akun")}
                  value={query} onChange={(e) => setQuery(e.target.value)} />
                {query && (
                  <button type="button" onClick={() => setQuery("")} aria-label={t("Hapus pencarian")}
                    className="absolute right-4 top-1/2 mt-1 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full bg-fill text-ink-soft">
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
            {!q && recent.length > 0 && (
              <div className="px-2 pt-2">
                <p className="px-1 pb-1.5 text-[13px] text-ink-soft">{t("Terakhir dipakai")}</p>
                <div className="-mx-2 overflow-x-auto px-2 no-scrollbar">
                  <div className="flex w-max gap-2">
                    {recent.map((a) => (
                      <button key={a.id} type="button" aria-pressed={a.id === value} onClick={() => pick(a)}
                        className={`chip h-9 gap-1.5 border pl-1.5 text-[14px] ${a.id === value ? "border-brand-600 bg-brand-600 text-white" : "border-transparent bg-fill text-ink"}`}>
                        <AccountGlyph account={a} size={22} /> {a.name}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            <div className="max-h-[46vh] overflow-y-auto overscroll-contain p-1" role="listbox" aria-labelledby={label ? `${id}-label` : undefined}>
              {sections.map((s) => (
                <div key={s.key}>
                  <p className="sticky top-0 z-[1] bg-surface px-3 pb-1 pt-2.5 text-[13px] font-semibold text-ink-soft">
                    {s.title}{s.items.length > 1 && <span className="font-normal"> · {s.items.length}</span>}
                  </p>
                  {s.items.map((a) => {
                    const active = a.id === value;
                    return (
                      <button key={a.id} type="button" role="option" aria-selected={active} onClick={() => pick(a)}
                        className={`flex min-h-[48px] w-full items-center gap-3 rounded-[8px] px-3 py-1.5 text-left ${active ? "bg-fill" : "hover:bg-canvas"}`}>
                        <AccountGlyph account={a} size={28} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[16px]">{a.name}</span>
                          {meta(a) && <span className="block truncate text-[13px] text-ink-soft">{meta(a)}</span>}
                        </span>
                        {!meta(a) && <Money value={a.balance} className="flex-none text-[14px] text-ink-soft" dots={4} />}
                        <Check className={`h-5 w-5 flex-none text-ink ${active ? "" : "invisible"}`} />
                      </button>
                    );
                  })}
                </div>
              ))}
              {!accounts.length && <p className="px-3 py-3 text-[14px] text-ink-soft">{t("Belum ada akun yang bisa dipilih.")}</p>}
              {accounts.length > 0 && !shown.length && <p className="px-3 py-3 text-[14px] text-ink-soft">{t("Tidak ada akun bernama \"{q}\".", { q: query.trim() })}</p>}
            </div>
          </div>
        </Reveal>
      </div>
    </div>
  );
}
