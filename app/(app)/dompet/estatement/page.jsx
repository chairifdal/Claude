"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Copy, FileUp, Loader2, ShieldCheck } from "lucide-react";
import { useApp } from "@/lib/app-data";
import { monthLabel } from "@/lib/format";
import { isGram } from "@/lib/constants";
import { Money, PageHeader, Segmented } from "@/components/ui";
import { ImportRow, Warn } from "@/components/ImportRow";
import { extractPdfItems } from "@/lib/pdf-text";
import { isJagoEStatement, parseJagoEStatement } from "@/lib/importers/jago";
import { buildEStatementPlan, isReady, matchPocketAccount, toPayload, keepBalancePayload, DUP_WINDOW_MS } from "@/lib/importers/plan";

const CHUNK = 100;
const MAP_KEY = "kk-jago-pocket-map";
const dayMonth = (d) => monthLabel(d, { day: "numeric", month: "short", year: "numeric" });

/** Awal bulan berikutnya (WIB) dari tanggal terakhir di file = batas akhir periode e-statement */
function periodEnd(rows) {
  const last = new Date(Math.max(...rows.map((r) => r.date.getTime())) + 7 * 3600000);
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 1) - 7 * 3600000);
}

/** Pengaruh sebuah item terhadap saldo akun `accId` */
function effect(it, accId) {
  if (it.action === "income") return it.accountId === accId ? it.amount : 0;
  if (it.action === "expense") return it.accountId === accId ? -it.amount : 0;
  if (it.action !== "transfer") return 0;
  const from = it.dir === "out" ? it.accountId : it.counterId;
  const to = it.dir === "out" ? it.counterId : it.accountId;
  return (to === accId ? it.amount : 0) - (from === accId ? it.amount : 0);
}

export default function ImportEStatement() {
  const router = useRouter();
  const { allAccounts, categories, supabase, user, t, notify, refresh, canRecord } = useApp();
  const fileRef = useRef(null);
  const [stage, setStage] = useState("pick"); // pick | reading | review | saving
  const [error, setError] = useState("");
  const [statement, setStatement] = useState(null);
  const [data, setData] = useState(null); // { existing, importedRefs, history, after }
  const [pocketMap, setPocketMap] = useState({});
  const [edits, setEdits] = useState({});
  const [filter, setFilter] = useState("all");

  const accounts = useMemo(() => allAccounts.filter((a) => !isGram(a) && canRecord(a)), [allAccounts, canRecord]);

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(""); setStage("reading");
    try {
      const pages = await extractPdfItems(file);
      if (!isJagoEStatement(pages)) throw new Error(t("File ini bukan e-statement bulanan Bank Jago."));
      const st = parseJagoEStatement(pages);
      const rows = st.pockets.flatMap((p) => p.rows);
      if (!rows.length) throw new Error(t("Tidak ada transaksi yang terbaca di file ini."));

      const times = rows.map((r) => r.date.getTime());
      const from = new Date(Math.min(...times) - DUP_WINDOW_MS).toISOString();
      const to = new Date(Math.max(...times) + DUP_WINDOW_MS).toISOString();
      const end = periodEnd(rows).toISOString();
      const refs = [...new Set(rows.filter((r) => r.ref).map((r) => `${st.bank}:${r.ref}`))];
      const [ex, hist, after, ...refRes] = await Promise.all([
        supabase.from("transactions").select("*").gte("occurred_at", from).lte("occurred_at", to).limit(5000),
        supabase.from("transactions").select("type,note,category_id,occurred_at,account_id")
          .not("category_id", "is", null).order("occurred_at", { ascending: false }).limit(800),
        supabase.from("transactions").select("type,amount,fee,account_id,to_account_id").gte("occurred_at", end).limit(5000),
        ...Array.from({ length: Math.ceil(refs.length / CHUNK) }, (_, i) =>
          supabase.from("transactions").select("external_ref").in("external_ref", refs.slice(i * CHUNK, (i + 1) * CHUNK))),
      ]);
      const failed = [ex, hist, after, ...refRes].find((r) => r.error);
      if (failed) {
        if (/external_ref/.test(failed.error.message)) throw new Error(t("Database belum siap untuk impor. Jalankan migrasi 011_import_ref.sql di Supabase."));
        throw new Error(failed.error.message);
      }
      const map = {};
      // Pilihan pocket → akun yang pernah kamu ubah diingat di perangkat ini
      let saved = {};
      try { saved = JSON.parse(localStorage.getItem(MAP_KEY) || "{}"); } catch {}
      for (const p of st.pockets) {
        const s = saved[p.id];
        map[p.id] = s !== undefined && (s === "" || accounts.some((a) => a.id === s)) ? s : matchPocketAccount(p, accounts, st)?.id || "";
      }
      setStatement(st);
      setPocketMap(map);
      setEdits({});
      setData({
        existing: ex.data, history: hist.data, after: after.data,
        importedRefs: new Set(refRes.flatMap((r) => r.data.map((x) => x.external_ref))),
      });
      setFilter("all");
      setStage("review");
    } catch (err) {
      setError(err?.message === "NOT_ESTATEMENT" ? t("File ini bukan e-statement bulanan Bank Jago.") : err?.message || String(err));
      setStage("pick");
    }
  }

  // Akun diarsipkan hanya ikut kalau memang dipilih untuk sebuah pocket (supaya "Visa Card" tidak tertukar ke akun lama)
  const planAccounts = useMemo(() => {
    const picked = new Set(Object.values(pocketMap));
    return accounts.filter((a) => !a.archived || picked.has(a.id));
  }, [accounts, pocketMap]);
  const base = useMemo(() => (statement && data ? buildEStatementPlan({
    statement, pocketMap, accounts: planAccounts, categories, existing: data.existing, importedRefs: data.importedRefs, history: data.history,
  }) : []), [statement, data, pocketMap, planAccounts, categories]);

  const items = useMemo(() => base.map((it) => (edits[it.key] ? { ...it, ...edits[it.key] } : it)), [base, edits]);

  const update = (key, patch) => setEdits((all) => {
    const it = items.find((x) => x.key === key);
    const next = { ...(all[key] || {}), ...patch };
    if (patch.action && it) {
      if (patch.action !== it.action) next.categoryId = "";
      if (patch.action === "skip") next.selected = false;
      else if (it.action === "skip" && it.status !== "imported") next.selected = true;
    }
    return { ...all, [key]: next };
  });
  const changeMap = (pid, accId) => {
    try { localStorage.setItem(MAP_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(MAP_KEY) || "{}"), [pid]: accId })); } catch {}
    setPocketMap((m) => ({ ...m, [pid]: accId })); setEdits({}); };

  const ready = items.filter(isReady);
  const counts = useMemo(() => ({
    new: items.filter((i) => i.status === "new" && i.action !== "skip").length,
    possible: items.filter((i) => i.status === "possible").length,
    imported: items.filter((i) => i.status === "imported").length,
    skip: items.filter((i) => i.status !== "imported" && i.action === "skip").length,
  }), [items]);
  const needsCounter = items.some((it) => it.selected && it.action === "transfer" && !it.counterId);
  const cats = categories;

  // Saldo akhir tiap pocket di PDF vs saldo aplikasi pada akhir periode (setelah impor)
  const checks = useMemo(() => {
    if (!statement || !data) return {};
    const out = {};
    for (const p of statement.pockets) {
      const accId = pocketMap[p.id];
      const a = accounts.find((x) => x.id === accId);
      if (!a || !p.summary) continue;
      const later = data.after.reduce((s, tx) => {
        const amt = Number(tx.amount), fee = Number(tx.fee) || 0;
        if (tx.type === "income") return s + (tx.account_id === accId ? amt : 0);
        if (tx.type === "expense") return s - (tx.account_id === accId ? amt + fee : 0);
        return s - (tx.account_id === accId ? amt + fee : 0) + (tx.to_account_id === accId ? amt : 0);
      }, 0);
      const atEnd = a.balance - later + ready.reduce((s, it) => s + effect(it, accId), 0);
      out[p.id] = { atEnd, diff: atEnd - p.summary.closing };
    }
    return out;
  }, [statement, data, pocketMap, accounts, ready]);

  const shown = items
    .filter((it) => filter === "all"
      || (filter === "check" && it.status === "possible")
      || (filter === "done" && it.status === "imported")
      || (filter === "skip" && it.status !== "imported" && it.action === "skip"))
    .slice().sort((a, b) => b.date - a.date);

  async function save() {
    if (!ready.length || stage === "saving") return;
    setStage("saving");
    // Transfer ke rekening milik sendiri yang BUKAN salah satu pocket yang diimpor (mis. Jago → BCA)
    // dapat penyesuaian "menjaga saldo": saldo rekening lawan itu dijaga terpisah, jangan ikut berubah.
    const scope = new Set(Object.values(pocketMap).filter(Boolean));
    const adjustIds = new Set(allAccounts.filter((a) => a.owner_id === user?.id && !scope.has(a.id)).map((a) => a.id));
    let inserted = 0;
    const upsert = (rows) => supabase.from("transactions").upsert(rows, { onConflict: "external_ref", ignoreDuplicates: true }).select("id");
    const fail = (error) => { setStage("review"); refresh(); notify(error.message.includes("row-level") ? t("Kamu tidak punya akses untuk akun ini") : error.message, "err"); };
    for (let i = 0; i < ready.length; i += CHUNK) {
      const chunk = ready.slice(i, i + CHUNK);
      const { data: res, error: err } = await upsert(chunk.map((it) => toPayload(it, it.accountId)));
      if (err) return fail(err);
      inserted += res?.length || 0;
      const adj = chunk
        .map((it) => keepBalancePayload(it, adjustIds, t("Penyesuaian otomatis: impor mutasi {name} (menjaga saldo)", { name: it.pocketName || "" })))
        .filter(Boolean);
      if (adj.length) { const { error: e2 } = await upsert(adj); if (e2) return fail(e2); }
    }
    refresh();
    notify(t("{n} transaksi diimpor", { n: inserted }));
    router.push("/dompet");
  }

  const mismatches = statement?.pockets.filter((p) => !p.ok) || [];
  const rowsAll = statement ? statement.pockets.flatMap((p) => p.rows) : [];

  return (
    <div>
      <PageHeader title={t("Impor e-statement")} subtitle={statement ? [statement.period, statement.holder].filter(Boolean).join(" · ") : "Bank Jago"} back="/dompet" />
      <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={onFile} />

      {stage === "pick" || stage === "reading" ? (
        <div className="mx-auto max-w-xl space-y-4">
          <div className="card p-5">
            <div className="flex items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] bg-[#FF9F0A] text-white"><FileUp className="h-6 w-6" /></span>
              <div className="min-w-0">
                <p className="text-[17px] font-semibold">{t("E-statement bulanan Bank Jago")}</p>
                <p className="mt-1 text-[15px] text-ink-soft">
                  {t("Satu file berisi semua pocket. Di aplikasi Jago, buka Profil → Statement → unduh e-statement bulanan, lalu pilih file itu di sini.")}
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
            <p className="flex gap-2"><CheckCircle2 className="h-5 w-5 shrink-0 text-transfer" /> {t("Perpindahan antar-pocket muncul dua kali di file; di sini keduanya digabung menjadi satu transfer.")}</p>
            <p className="flex gap-2"><Copy className="h-5 w-5 shrink-0 text-brand-600" /> {t("Setiap transaksi dicek: yang sudah pernah diimpor ditandai, dan yang mirip catatan manualmu (jumlah sama, tanggal berdekatan) tidak dicentang.")}</p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[380px_minmax(0,1fr)] lg:items-start">
          <div className="space-y-4">
            <div className="card p-5">
              <p className="text-[15px]">
                {t("{n} transaksi", { n: rowsAll.length })} · {statement.pockets.length} pocket · {dayMonth(rowsAll.reduce((m, r) => (r.date < m ? r.date : m), rowsAll[0].date))} – {dayMonth(rowsAll.reduce((m, r) => (r.date > m ? r.date : m), rowsAll[0].date))}
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-3 text-[14px]">
                <div><dt className="text-ink-soft">{t("Siap diimpor")}</dt><dd className="text-[20px] font-semibold">{counts.new}</dd></div>
                <div><dt className="text-ink-soft">{t("Perlu dicek")}</dt><dd className={`text-[20px] font-semibold ${counts.possible ? "text-warn" : ""}`}>{counts.possible}</dd></div>
                <div><dt className="text-ink-soft">{t("Sudah diimpor")}</dt><dd className="text-[20px] font-semibold">{counts.imported}</dd></div>
                <div><dt className="text-ink-soft">{t("Dilewati")}</dt><dd className="text-[20px] font-semibold">{counts.skip}</dd></div>
              </dl>
              <button className="btn-ghost mt-4 h-10 w-full text-[15px]" onClick={() => fileRef.current?.click()}>{t("Ganti file")}</button>
            </div>

            <div className="card p-4">
              <p className="text-[15px] font-semibold">{t("Pocket → akun di aplikasi")}</p>
              <p className="mt-0.5 text-[13px] text-ink-soft">{t("Pocket tanpa akun dilewati. Cek angka di bawah tiap pocket sebelum mengimpor.")}</p>
              <div className="mt-3 space-y-3">
                {statement.pockets.map((p) => {
                  const ck = checks[p.id];
                  return (
                    <div key={p.id}>
                      <div className="flex items-center justify-between gap-2 text-[14px]">
                        <span className="min-w-0 truncate font-medium">{p.name}</span>
                        <span className="shrink-0 text-ink-soft">{t("{n} transaksi", { n: p.rows.length })}</span>
                      </div>
                      <select className="field mt-1 h-10 w-full px-3 text-[15px]" value={pocketMap[p.id] || ""} aria-label={p.name}
                        onChange={(e) => changeMap(p.id, e.target.value)}>
                        <option value="">{t("Lewati pocket ini")}</option>
                        {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.archived ? ` (${t("diarsipkan")})` : ""}</option>)}
                      </select>
                      {ck && (
                        <p className={`mt-1 flex flex-wrap items-center gap-x-1 text-[13px] ${Math.abs(ck.diff) < 0.5 ? "text-income" : "text-warn"}`}>
                          {t("Saldo akhir PDF")} <Money value={p.summary.closing} /> · {t("aplikasi")} <Money value={ck.atEnd} />
                          {Math.abs(ck.diff) < 0.5 ? <CheckCircle2 className="h-4 w-4" /> : <span>· {t("selisih")} <Money value={ck.diff} sign /></span>}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {mismatches.length > 0 && (
              <div className="card space-y-2 p-4 text-[14px]" role="alert">
                {mismatches.map((p) => <Warn key={p.id}>{t("Saldo pocket {name} di PDF tidak nyambung dengan ringkasannya; mungkin ada transaksi yang tidak terbaca.", { name: p.name })}</Warn>)}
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
              <ImportRow key={it.key} it={it} cats={cats.filter((c) => c.owner_id === accounts.find((a) => a.id === it.accountId)?.owner_id)}
                counterAccounts={accounts.filter((a) => a.id !== it.accountId && !a.archived)} onChange={(p) => update(it.key, p)} />
            ))}
          </div>
        </div>
      )}

      {(stage === "review" || stage === "saving") && (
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
