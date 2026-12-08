"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Clock, Copy, FileUp, Loader2, ShieldCheck } from "lucide-react";
import { useApp } from "@/lib/app-data";
import { dateTimeLabel, formatIDR, monthLabel, timeLabel } from "@/lib/format";
import { isGram } from "@/lib/constants";
import { Money, PageHeader, Segmented } from "@/components/ui";
import { extractPdfItems } from "@/lib/pdf-text";
import { parseJagoStatement } from "@/lib/importers/jago";
import { buildImportPlan, isReady, toPayload, DUP_WINDOW_MS } from "@/lib/importers/plan";

const CHUNK = 100;
const dayMonth = (d) => monthLabel(d, { day: "numeric", month: "short", year: "numeric" });
const digits = (s) => String(s || "").replace(/\D/g, "");

export default function ImportStatement() {
  const { id } = useParams();
  const router = useRouter();
  const { allAccounts, accounts, categories, supabase, t, notify, refresh, canRecord, loading: appLoading } = useApp();
  const account = allAccounts.find((a) => a.id === id);
  const fileRef = useRef(null);
  const [stage, setStage] = useState("pick"); // pick | reading | review | saving
  const [error, setError] = useState("");
  const [statement, setStatement] = useState(null);
  const [items, setItems] = useState([]);
  const [filter, setFilter] = useState("all");

  useEffect(() => {
    if (!appLoading && account && !canRecord(account)) router.replace(`/dompet/${id}`);
  }, [appLoading, account, canRecord, id, router]);

  const counterAccounts = useMemo(() => accounts.filter((a) => a.id !== id && !isGram(a)), [accounts, id]);
  const cats = useMemo(() => categories.filter((c) => c.owner_id === account?.owner_id), [categories, account]);

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !account) return;
    setError(""); setStage("reading");
    try {
      const pages = await extractPdfItems(file);
      let st;
      try { st = parseJagoStatement(pages); } catch (err) {
        if (err.message === "NOT_JAGO") throw new Error(t("File ini bukan riwayat transaksi pocket Bank Jago."));
        throw err;
      }
      if (!st.rows.length) throw new Error(t("Tidak ada transaksi yang terbaca di file ini."));

      // Data pembanding dari aplikasi
      const times = st.rows.map((r) => r.date.getTime());
      const from = new Date(Math.min(...times) - DUP_WINDOW_MS).toISOString();
      const to = new Date(Math.max(...times) + DUP_WINDOW_MS).toISOString();
      const refs = [...new Set(st.rows.filter((r) => r.ref).map((r) => `${st.bank}:${r.ref}`))];
      const [ex, hist, ...refRes] = await Promise.all([
        supabase.from("transactions").select("*").or(`account_id.eq.${id},to_account_id.eq.${id}`)
          .gte("occurred_at", from).lte("occurred_at", to).limit(3000),
        supabase.from("transactions").select("type,note,category_id,occurred_at").eq("account_id", id)
          .not("category_id", "is", null).order("occurred_at", { ascending: false }).limit(500),
        ...Array.from({ length: Math.ceil(refs.length / CHUNK) }, (_, i) =>
          supabase.from("transactions").select("external_ref").in("external_ref", refs.slice(i * CHUNK, (i + 1) * CHUNK))),
      ]);
      const failed = [ex, hist, ...refRes].find((r) => r.error);
      if (failed) {
        if (/external_ref/.test(failed.error.message)) throw new Error(t("Database belum siap untuk impor. Jalankan migrasi 011_import_ref.sql di Supabase."));
        throw new Error(failed.error.message);
      }
      const importedRefs = new Set(refRes.flatMap((r) => r.data.map((x) => x.external_ref)));
      const plan = buildImportPlan({
        statement: st, account, accounts: counterAccounts, categories: cats,
        existing: ex.data, importedRefs, history: hist.data,
      });
      setStatement(st);
      setItems(plan);
      setFilter("all");
      setStage("review");
    } catch (err) {
      setError(err?.message || String(err));
      setStage("pick");
    }
  }

  const update = (key, patch) => setItems((list) => list.map((it) => {
    if (it.key !== key) return it;
    const next = { ...it, ...patch };
    // Ganti jenis: kosongkan isian yang tidak berlaku, centang otomatis kecuali "lewati"
    if (patch.action) {
      if (patch.action !== it.action) { next.categoryId = ""; next.catByTime = false; }
      if (patch.action === "skip") next.selected = false;
      else if (it.action === "skip" && it.status !== "imported") next.selected = true;
    }
    return next;
  }));

  const ready = items.filter(isReady);
  const counts = useMemo(() => ({
    new: items.filter((i) => i.status === "new" && i.action !== "skip").length,
    possible: items.filter((i) => i.status === "possible").length,
    imported: items.filter((i) => i.status === "imported").length,
    skip: items.filter((i) => i.status !== "imported" && i.action === "skip").length,
  }), [items]);
  const net = ready.reduce((s, it) => s + (it.dir === "in" ? it.amount : -it.amount), 0);
  const needsCounter = items.some((it) => it.selected && it.action === "transfer" && !it.counterId);

  const shown = items
    .filter((it) => filter === "all"
      || (filter === "check" && it.status === "possible")
      || (filter === "done" && it.status === "imported")
      || (filter === "skip" && it.status !== "imported" && it.action === "skip"))
    .slice().sort((a, b) => b.date - a.date);

  async function save() {
    if (!ready.length || stage === "saving") return;
    setStage("saving");
    let inserted = 0;
    for (let i = 0; i < ready.length; i += CHUNK) {
      const payload = ready.slice(i, i + CHUNK).map((it) => toPayload(it, id));
      // Nomor referensi yang sudah ada dilewati diam-diam (pengaman terakhir terhadap catatan ganda)
      const { data, error } = await supabase.from("transactions")
        .upsert(payload, { onConflict: "external_ref", ignoreDuplicates: true }).select("id");
      if (error) {
        setStage("review");
        refresh();
        return notify(error.message.includes("row-level") ? t("Kamu tidak punya akses untuk akun ini") : error.message, "err");
      }
      inserted += data?.length || 0;
    }
    refresh();
    notify(t("{n} transaksi diimpor", { n: inserted }));
    router.push(`/dompet/${id}`);
  }

  if (!account) return <PageHeader title="…" back="/dompet" />;

  const acctMismatch = statement?.accountNumber && digits(account.account_number).length >= 6
    && !digits(account.account_number).endsWith(statement.accountNumber) && !statement.accountNumber.endsWith(digits(account.account_number));
  const gaps = statement?.warnings.filter((w) => w.code === "BALANCE_GAP") || [];
  const unreadable = statement?.warnings.filter((w) => w.code === "ROW_UNREADABLE") || [];
  const lastRow = statement?.rows[statement.rows.length - 1];

  return (
    <div>
      <PageHeader title={t("Impor mutasi")} subtitle={account.name} back={`/dompet/${id}`} />
      <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={onFile} />

      {stage === "pick" || stage === "reading" ? (
        <div className="mx-auto max-w-xl space-y-4">
          <div className="card p-5">
            <div className="flex items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] bg-[#FF9F0A] text-white"><FileUp className="h-6 w-6" /></span>
              <div className="min-w-0">
                <p className="text-[17px] font-semibold">{t("Riwayat transaksi Bank Jago")}</p>
                <p className="mt-1 text-[15px] text-ink-soft">
                  {t("Di aplikasi Jago, buka pocket → Riwayat Transaksi → unduh PDF. Lalu pilih file itu di sini.")}
                </p>
              </div>
            </div>
            <button className="btn-primary mt-5 w-full" disabled={stage === "reading"} onClick={() => fileRef.current?.click()}>
              {stage === "reading" ? <><Loader2 className="h-5 w-5 animate-spin" /> {t("Membaca file…")}</> : t("Pilih file PDF")}
            </button>
            {error && <p className="mt-3 rounded-[12px] bg-expense-soft px-4 py-3 text-[15px] text-expense" role="alert">{error}</p>}
          </div>
          <div className="card space-y-3 p-5 text-[15px] text-ink-soft">
            <p className="flex gap-2"><ShieldCheck className="h-5 w-5 shrink-0 text-income" /> {t("File dibaca di HP ini saja dan tidak diunggah ke mana pun.")}</p>
            <p className="flex gap-2"><Copy className="h-5 w-5 shrink-0 text-brand-600" /> {t("Sebelum disimpan, setiap transaksi dicek: yang sudah pernah diimpor ditandai, dan yang mirip catatan manualmu (jumlah sama, tanggal berdekatan) tidak dicentang.")}</p>
            <p className="flex gap-2"><CheckCircle2 className="h-5 w-5 shrink-0 text-transfer" /> {t("Perpindahan antar-pocket menjadi transfer bila nama pocket-nya ada di aplikasi; kalau tidak, dilewati supaya tidak terhitung pengeluaran.")}</p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[360px_minmax(0,1fr)] lg:items-start">
          <div className="space-y-4">
            <div className="card p-5">
              <p className="text-[14px] text-ink-soft">{[statement.pocketName, statement.accountNumber].filter(Boolean).join(" · ")}</p>
              <p className="mt-1 text-[15px]">
                {t("{n} transaksi", { n: statement.rows.length })} · {dayMonth(statement.rows[0].date)} – {dayMonth(lastRow.date)}
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-3 text-[14px]">
                <div><dt className="text-ink-soft">{t("Siap diimpor")}</dt><dd className="text-[20px] font-semibold">{counts.new}</dd></div>
                <div><dt className="text-ink-soft">{t("Perlu dicek")}</dt><dd className={`text-[20px] font-semibold ${counts.possible ? "text-warn" : ""}`}>{counts.possible}</dd></div>
                <div><dt className="text-ink-soft">{t("Sudah diimpor")}</dt><dd className="text-[20px] font-semibold">{counts.imported}</dd></div>
                <div><dt className="text-ink-soft">{t("Dilewati")}</dt><dd className="text-[20px] font-semibold">{counts.skip}</dd></div>
              </dl>
              {statement.latestBalance != null && (
                <div className="mt-4 border-t border-line pt-3 text-[14px]">
                  <div className="flex justify-between gap-2"><span className="text-ink-soft">{t("Saldo akhir di PDF")}</span><Money value={statement.latestBalance} /></div>
                  <div className="flex justify-between gap-2"><span className="text-ink-soft">{t("Saldo di aplikasi setelah impor")}</span><Money value={account.balance + net} /></div>
                </div>
              )}
              <button className="btn-ghost mt-4 h-10 w-full text-[15px]" onClick={() => fileRef.current?.click()}>{t("Ganti file")}</button>
            </div>

            {(acctMismatch || gaps.length > 0 || unreadable.length > 0) && (
              <div className="card space-y-2 p-4 text-[14px]" role="alert">
                {acctMismatch && <Warn>{t("Nomor rekening di PDF ({no}) berbeda dengan nomor di akun ini. Pastikan kamu mengimpor ke akun yang benar.", { no: statement.accountNumber })}</Warn>}
                {gaps.length > 0 && <Warn>{t("Saldo berjalan di PDF tidak nyambung di {n} baris; mungkin ada transaksi yang tidak terbaca.", { n: gaps.length })}</Warn>}
                {unreadable.map((w, i) => <Warn key={i}>{t("Baris tidak terbaca di halaman {page}: {text}", { page: w.page, text: w.text })}</Warn>)}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <Segmented value={filter} onChange={setFilter} options={[
              { value: "all", label: t("Semua") },
              { value: "check", label: `${t("Cek")}${counts.possible ? ` (${counts.possible})` : ""}` },
              { value: "skip", label: t("Dilewati") },
              { value: "done", label: t("Sudah ada") },
            ]} />
            {shown.length === 0 && <p className="card p-5 text-center text-[15px] text-ink-soft">{t("Tidak ada transaksi di sini.")}</p>}
            {shown.map((it) => (
              <ImportRow key={it.key} it={it} cats={cats} counterAccounts={counterAccounts} onChange={(p) => update(it.key, p)} />
            ))}
          </div>
        </div>
      )}

      {(stage === "review" || stage === "saving") && (
        // Menempel di atas tab bar (HP) / di dasar layar (desktop)
        <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+60px)] z-30 mt-4 lg:bottom-4">
          <div className="mx-auto max-w-xl rounded-[18px] bg-canvas/90 p-2 shadow-float backdrop-blur-xl">
            {needsCounter && <p className="px-2 pb-2 text-[13px] text-warn">{t("Pilih akun tujuan untuk transfer yang dicentang.")}</p>}
            <button className="btn-primary w-full" disabled={!ready.length || stage === "saving"} onClick={save}>
              {stage === "saving" ? <Loader2 className="h-5 w-5 animate-spin" /> : t("Impor {n} transaksi", { n: ready.length })}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Warn({ children }) {
  return <p className="flex gap-2 text-warn"><AlertTriangle className="h-4 w-4 shrink-0 translate-y-0.5" /> <span>{children}</span></p>;
}

function ImportRow({ it, cats, counterAccounts, onChange }) {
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
            <p className="min-w-0 truncate text-[16px] font-medium">{it.row.name || it.row.kind}</p>
            <span className={`tabular whitespace-nowrap text-[16px] font-semibold ${it.dir === "in" ? "text-income" : ""}`}>
              {it.dir === "in" ? "+" : "−"}{formatIDR(it.amount).replace("-", "")}
            </span>
          </div>
          <p className="truncate text-[13px] text-ink-soft">{dateTimeLabel(it.date)} · {it.row.kind}{it.row.via ? ` · ${it.row.via}` : ""}</p>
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
                  {it.reason === "pocket-unmatched" ? t("Pindah antar-pocket") : t("Tidak dicatat")}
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

          {it.catByTime && it.categoryId && !locked && (it.action === "expense") && (
            <p className="mt-2 flex items-center gap-1.5 text-[13px] text-ink-soft">
              <Clock className="h-3.5 w-3.5" /> {t("Kategori dipilih dari jam transaksi ({time})", { time: timeLabel(it.date) })}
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
