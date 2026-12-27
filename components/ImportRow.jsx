"use client";
import { AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import { useApp } from "@/lib/app-data";
import { dateTimeLabel, formatIDR, timeLabel } from "@/lib/format";

export function Warn({ children }) {
  return <p className="flex gap-2 text-warn"><AlertTriangle className="h-4 w-4 shrink-0 translate-y-0.5" /> <span>{children}</span></p>;
}

export function ImportRow({ it, cats, counterAccounts, onChange }) {
  const { t, categoryById } = useApp();
  const locked = it.status === "imported";
  const kind = it.action === "income" ? "income" : "expense";
  const roots = cats.filter((c) => c.kind === kind && !c.parent_id);
  const typeOptions = it.dir === "in"
    ? [["income", t("Pemasukan")], ["transfer", t("Transfer masuk")], ["skip", t("Lewati")]]
    : [["expense", t("Pengeluaran")], ["transfer", t("Transfer keluar")], ["skip", t("Lewati")]];
  const m = it.match;
  const mCat = m?.category_id ? categoryById[m.category_id] : null;

  return (
    <div className={`card p-4 ${locked || it.action === "skip" ? "opacity-60" : ""} ${it.status === "possible" ? "ring-2 ring-warn/60" : ""}`}>
      <div className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-[rgb(var(--brand))]" checked={it.selected} disabled={locked || it.action === "skip"}
          onChange={(e) => onChange({ selected: e.target.checked })} aria-label={t("Impor {name}", { name: it.row.name })} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 truncate text-[16px] font-medium">{it.reason === "pocket-pair" ? `${it.pocketName} → ${it.counterPocketName}` : it.row.name || it.row.kind}</p>
            <span className={`tabular whitespace-nowrap text-[16px] font-semibold ${it.dir === "in" ? "text-income" : ""}`}>
              {it.dir === "in" ? "+" : "−"}{formatIDR(it.amount).replace("-", "")}
            </span>
          </div>
          <p className="truncate text-[13px] text-ink-soft">{it.pocketName && it.reason !== "pocket-pair" ? `${it.pocketName} · ` : ""}{dateTimeLabel(it.date)} · {it.row.kind}{it.row.via ? ` · ${it.row.via}` : ""}</p>
          {it.row.notes && <p className="mt-0.5 line-clamp-2 text-[13px] text-ink-soft">{it.row.notes}</p>}

          {locked ? (
            <p className="mt-2 flex items-center gap-1.5 text-[13px] font-medium text-income"><CheckCircle2 className="h-4 w-4" /> {t("Sudah pernah diimpor")}</p>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <select className="field h-10 px-3 text-[15px]" value={it.action} aria-label={t("Jenis")}
                onChange={(e) => onChange({ action: e.target.value })}>
                {typeOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              {it.action === "transfer" ? (
                <select className={`field h-10 px-3 text-[15px] ${it.selected && !it.counterId ? "ring-2 ring-warn" : ""}`} value={it.counterId}
                  aria-label={it.dir === "in" ? t("Dari akun") : t("Ke akun")} onChange={(e) => onChange({ counterId: e.target.value })}>
                  <option value="">{it.dir === "in" ? t("Dari akun…") : t("Ke akun…")}</option>
                  {counterAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              ) : it.action === "skip" ? (
                <p className="self-center text-[13px] text-ink-soft">
                  {it.reason === "cancelled" ? t("Dibatalkan, uang kembali") : it.reason === "pocket-unmatched" ? t("Pindah antar-pocket") : t("Tidak dicatat")}
                </p>
              ) : (
                <select className="field h-10 px-3 text-[15px]" value={it.categoryId} aria-label={t("Kategori")}
                  onChange={(e) => onChange({ categoryId: e.target.value, catByTime: false })}>
                  <option value="">{t("Tanpa kategori")}</option>
                  {roots.map((r) => {
                    const kids = cats.filter((c) => c.parent_id === r.id);
                    return kids.length ? (
                      <optgroup key={r.id} label={r.name}>
                        <option value={r.id}>{r.name}</option>
                        {kids.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </optgroup>
                    ) : <option key={r.id} value={r.id}>{r.name}</option>;
                  })}
                </select>
              )}
            </div>
          )}

          {!locked && it.action !== "skip" && (
            <input type="text" className="field mt-2 h-10 w-full px-3 text-[15px]" value={it.note || ""}
              placeholder={t("Catatan (opsional)")} aria-label={t("Catatan")} maxLength={200}
              onChange={(e) => onChange({ note: e.target.value })} />
          )}

          {it.catByTime && it.categoryId && !locked && (it.action === "expense") && (
            <p className="mt-2 flex items-center gap-1.5 text-[13px] text-ink-soft">
              <Clock className="h-3.5 w-3.5" /> {t("Kategori dipilih dari jam transaksi ({time})", { time: timeLabel(it.date) })}
            </p>
          )}
          {it.reason === "invest" && !locked && it.action === "transfer" && (
            <p className="mt-2 text-[13px] text-ink-soft">
              {it.fundingId
                ? t("Investasi: dana dari pocket {pocket}.", { pocket: counterAccounts.find((a) => a.id === it.fundingId)?.name || "" })
                : it.counterId ? t("Investasi: dicatat sebagai transfer, bukan pengeluaran.") : t("Investasi: pilih akun investasi tujuannya.")}
            </p>
          )}
          {it.reason === "own-unmatched" && !locked && it.action !== "transfer" && (
            <p className="mt-2 text-[13px] text-ink-soft">{t("Dari/ke rekening atas namamu sendiri. Pilih Transfer kalau rekening itu juga ada di aplikasi.")}</p>
          )}
          {m && (
            <p className="mt-2 rounded-[10px] bg-fill px-3 py-2 text-[13px] text-warn">
              {t("Mungkin sudah dicatat: {what}, {amount} pada {date}. Centang kalau memang transaksi berbeda.", {
                what: m.note || mCat?.name || t("Transfer"),
                amount: formatIDR(Number(m.amount)),
                date: dateTimeLabel(new Date(m.occurred_at)),
              })}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
