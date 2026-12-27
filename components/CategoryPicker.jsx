"use client";
import { Fragment } from "react";
import { Check } from "lucide-react";
import { CategoryIcon, Reveal } from "./ui";

const COLS = 4;

/**
 * Pilihan kategori: satu baris chip "terakhir dipakai" lalu grid ringkas tanpa geser halaman.
 * Sub-kategori muncul tepat di bawah baris kategori induk yang dipilih.
 *  - roots: kategori induk; childrenOf(id): sub-kategorinya; recent: kategori (induk/sub) yang baru dipakai
 *  - value: id kategori terpilih (induk atau sub); onChange(id | "")
 */
export default function CategoryPicker({ roots, childrenOf, recent = [], value, onChange, byId, t }) {
  const selected = byId[value];
  const activeRootId = selected ? selected.parent_id || selected.id : null;
  const rows = [];
  for (let i = 0; i < roots.length; i += COLS) rows.push(roots.slice(i, i + COLS));
  const label = (c) => (c.parent_id && byId[c.parent_id] ? `${byId[c.parent_id].name} › ${c.name}` : c.name);

  return (
    <div className="space-y-3">
      {recent.length > 0 && (
        <div className="-mx-4 overflow-x-auto px-4 no-scrollbar" role="group" aria-label={t("Terakhir dipakai")}>
          <div className="flex w-max gap-2">
            {recent.map((c) => {
              const active = value === c.id;
              return (
                <button key={c.id} type="button" aria-pressed={active} onClick={() => onChange(active ? "" : c.id)}
                  className={`chip h-9 gap-1.5 border pl-1.5 text-[14px] ${active ? "border-brand-600 bg-brand-600 text-white" : "border-transparent bg-fill text-ink"}`}>
                  <CategoryIcon category={c.parent_id ? { ...byId[c.parent_id], ...c, icon: c.icon || byId[c.parent_id]?.icon, color: c.color || byId[c.parent_id]?.color } : c} size={22} />
                  {label(c)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-4 gap-x-1 gap-y-0.5">
        {rows.map((row, ri) => {
          const open = row.some((c) => c.id === activeRootId);
          const kids = open ? childrenOf(activeRootId) : [];
          return (
            <Fragment key={ri}>
              {row.map((c) => {
                const active = c.id === activeRootId;
                return (
                  <button key={c.id} type="button" aria-pressed={active} aria-expanded={childrenOf(c.id).length ? active : undefined}
                    onClick={() => onChange(active && value === c.id ? "" : c.id)}
                    className={`flex min-w-0 flex-col items-center gap-1 rounded-control px-0.5 py-1.5 transition ${active ? "bg-brand-50 ring-1 ring-brand-600" : "active:bg-fill"}`}>
                    <CategoryIcon category={c} size={30} />
                    <span className={`line-clamp-2 w-full text-center text-[12px] leading-tight ${active ? "font-semibold text-brand-600" : ""}`}>{c.name}</span>
                  </button>
                );
              })}
              <Reveal open={kids.length > 0} className="col-span-4">
                <div className="my-1 rounded-control bg-raised p-2">
                  <div className="flex flex-wrap gap-1.5">
                    {kids.map((c) => {
                      const active = value === c.id;
                      return (
                        <button key={c.id} type="button" aria-pressed={active} onClick={() => onChange(active ? c.parent_id : c.id)}
                          className={`chip h-8 border px-3 text-[14px] ${active ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-canvas text-ink"}`}>
                          {active && <Check className="h-3.5 w-3.5" />} {c.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </Reveal>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
