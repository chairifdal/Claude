"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { useApp } from "@/lib/app-data";
import { parseAmount, amountToInput, toLocalInput, firstName, formatIDR } from "@/lib/format";
import { Segmented, Sheet, Switch } from "./ui";
import CategoryPicker from "./CategoryPicker";
import AmountInput, { GramInput, parseGram, gramToInput } from "./AmountInput";
import { isGram } from "@/lib/constants";
import AccountPicker from "./AccountPicker";

const QUICK = [10000, 20000, 50000, 100000];
// Biaya transfer umum di Indonesia: BI-FAST Rp 2.500, transfer online antarbank Rp 6.500
const FEES = [0, 2500, 6500];

export default function TransactionSheet() {
  const { txSheet, closeTx, t } = useApp();
  const title = txSheet?.tx ? t("Ubah catatan") : t("Catat");
  return (
    <Sheet open={!!txSheet} onClose={closeTx} title={title} full>
      {txSheet && <TxForm key={txSheet.tx?.id || `${txSheet.type}-${txSheet.billId || ""}`} init={txSheet} />}
    </Sheet>
  );
}

function TxForm({ init }) {
  const { supabase, user, accounts, accountById, categories, people, closeTx, notify, refresh, t, canRecord, lastAccountId, rememberAccount } = useApp();
  const editing = init.tx || null;

  const [type, setType] = useState(editing?.type || init.type || "expense");
  // Pemasukan/pengeluaran butuh akses catat; transfer cukup akses lihat (peran "Lihat & transfer")
  const sources = useMemo(() => (type === "transfer" ? accounts : accounts.filter(canRecord)), [accounts, type, canRecord]);
  const pickDefault = () => {
    const prefer = [editing?.account_id, init.accountId, lastAccountId()];
    // Akun asal tidak boleh sama dengan akun tujuan (mis. bayar tagihan kartu dari kartu itu sendiri)
    const ok = (id) => id && id !== init.toAccountId && sources.some((a) => a.id === id);
    return prefer.find(ok) || sources.find((a) => a.id !== init.toAccountId && a.kind !== "credit")?.id || sources.find((a) => a.id !== init.toAccountId)?.id || "";
  };

  const [amount, setAmount] = useState(editing ? amountToInput(editing.amount) : init.amount ? amountToInput(init.amount) : "");
  const [accountId, setAccountId] = useState(pickDefault);
  const [toAccountId, setToAccountId] = useState(editing?.to_account_id || init.toAccountId || "");
  const [categoryId, setCategoryId] = useState(editing?.category_id || init.categoryId || "");
  const [occurredAt, setOccurredAt] = useState(toLocalInput(editing?.occurred_at || new Date()));
  const [note, setNote] = useState(editing?.note || init.note || "");
  const [fee, setFee] = useState(editing?.fee ? amountToInput(editing.fee) : "");
  const [customFee, setCustomFee] = useState(!!editing?.fee && !FEES.includes(Number(editing.fee)));
  const [qty, setQty] = useState(gramToInput(editing?.quantity));
  const [repeat, setRepeat] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!sources.some((a) => a.id === accountId)) setAccountId(pickDefault());
  }, [type, sources]); // eslint-disable-line react-hooks/exhaustive-deps

  const from = accountById[accountId];
  const ownerId = from?.owner_id || user?.id;
  const kindCats = useMemo(() => categories.filter((c) => c.kind === type && c.owner_id === ownerId), [categories, type, ownerId]);
  const roots = kindCats.filter((c) => !c.parent_id);
  const catById = useMemo(() => Object.fromEntries(categories.map((c) => [c.id, c])), [categories]);
  const selected = catById[categoryId];

  // Kategori yang baru dipakai (jenis & pemilik yang sama), maksimal 6, untuk baris chip di atas grid
  const [recentIds, setRecentIds] = useState([]);
  useEffect(() => {
    if (type === "transfer") return;
    let live = true;
    supabase.from("transactions").select("category_id").eq("type", type).eq("is_adjustment", false)
      .not("category_id", "is", null).order("occurred_at", { ascending: false }).limit(80)
      .then(({ data }) => { if (live && data) setRecentIds([...new Set(data.map((r) => r.category_id))]); });
    return () => { live = false; };
  }, [supabase, type]);
  // Akun yang baru dipakai untuk jenis catatan ini (asal) dan tujuan transfer terakhir
  const [recentAcc, setRecentAcc] = useState({ from: [], to: [] });
  useEffect(() => {
    let live = true;
    supabase.from("transactions").select("account_id,to_account_id").eq("type", type).eq("is_adjustment", false)
      .order("occurred_at", { ascending: false }).limit(60)
      .then(({ data }) => { if (live && data) setRecentAcc({ from: data.map((r) => r.account_id), to: data.map((r) => r.to_account_id).filter(Boolean) }); });
    return () => { live = false; };
  }, [supabase, type]);

  const recent = useMemo(() => {
    const own = new Set(kindCats.map((c) => c.id));
    const def = type === "expense" && from?.default_category_id;
    return [...new Set([def, ...recentIds].filter((id) => id && own.has(id)))].slice(0, 6).map((id) => catById[id]);
  }, [recentIds, kindCats, catById, type, from]);

  // Kategori bawaan akun (mis. Flazz → Parking & Toll): dipasang saat akun dipilih, selama kategori belum diubah sendiri
  const autoCat = useRef(!editing && !init.categoryId);
  useEffect(() => {
    if (!autoCat.current || type !== "expense") return;
    const def = from?.default_category_id;
    setCategoryId(def && kindCats.some((c) => c.id === def) ? def : "");
  }, [accountId, type]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickCategory = (id) => { autoCat.current = false; setCategoryId(id); };

  useEffect(() => {
    if (selected && (selected.kind !== type || selected.owner_id !== ownerId)) setCategoryId("");
  }, [type, ownerId]); // eslint-disable-line react-hooks/exhaustive-deps

  const destinations = accounts.filter((a) => a.id !== accountId);
  // Akun emas bersatuan gram yang terlibat: tujuan transfer (beli) atau akun asal (jual / masuk / keluar)
  const gramAcc = type === "transfer" && isGram(accountById[toAccountId]) ? accountById[toAccountId] : isGram(from) ? from : null;
  const qtyValue = gramAcc ? parseGram(qty) : 0;
  const value = parseAmount(amount);
  const feeValue = type === "transfer" ? parseAmount(fee) : 0;
  const valid = value > 0 && accountId && (type === "transfer" ? toAccountId && toAccountId !== accountId : true) && (!gramAcc || qtyValue > 0);

  // Tanggal: Hari ini / Kemarin / tanggal lain
  const dayOffset = (() => {
    const d = new Date(occurredAt); const n = new Date();
    const a = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const b = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    return Math.round((b - a) / 86400000);
  })();
  const [customDate, setCustomDate] = useState(dayOffset > 1 || dayOffset < 0);
  const setDay = (offset) => {
    const d = new Date(); d.setDate(d.getDate() - offset);
    setOccurredAt(toLocalInput(d)); setCustomDate(false);
  };

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    const payload = {
      type, amount: value, account_id: accountId,
      to_account_id: type === "transfer" ? toAccountId : null,
      category_id: type === "transfer" ? null : categoryId || null,
      occurred_at: new Date(occurredAt).toISOString(),
      note: note.trim() || null,
      fee: feeValue,
      // Kolom gram (migrasi 010) hanya dikirim bila akun emas-gram terlibat
      ...(gramAcc ? { quantity: qtyValue } : editing?.quantity ? { quantity: null } : {}),
      ...(init.billId && !editing ? { bill_id: init.billId } : {}),
    };
    const { error } = editing
      ? await supabase.from("transactions").update(payload).eq("id", editing.id)
      : await supabase.from("transactions").insert(payload);
    setBusy(false);
    if (error) return notify(error.message.includes("row-level") ? t("Kamu tidak punya akses untuk akun ini") : error.message, "err");
    if (repeat && !editing) {
      // Jadwal mulai bulan depan; catatan bulan ini sudah dibuat barusan
      const d = new Date(occurredAt);
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
      const { error: e2 } = await supabase.from("recurring").insert({
        type, amount: value, fee: feeValue, account_id: accountId, to_account_id: payload.to_account_id,
        category_id: payload.category_id, note: payload.note, day_of_month: d.getDate(),
        start_date: `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`, // taste-skill-ignore: tanggal
      });
      if (e2) notify(e2.message, "err");
    }
    rememberAccount(accountId);
    notify(editing ? t("Catatan diperbarui") : t("Tersimpan"));
    refresh();
    closeTx();
  }

  async function remove() {
    setBusy(true);
    const { error } = await supabase.from("transactions").delete().eq("id", editing.id);
    setBusy(false);
    if (error) return notify(error.message, "err");
    notify(t("Catatan dihapus")); refresh(); closeTx();
  }

  const verb = init.pay && !editing ? t("Bayar") : t("Simpan");

  // Tombol simpan menempel di bawah layar (sticky di dalam area scroll)
  const footer = (
      <div className="sticky bottom-0 -mx-4 mt-6 flex gap-2 border-t border-line bg-canvas/90 px-4 pt-3 pb-safe backdrop-blur-xl">
        {editing && (confirmDelete
          ? <button className="btn-danger" onClick={remove} disabled={busy}>{t("Yakin hapus?")}</button>
          : <button className="btn-danger w-12 px-0" onClick={() => setConfirmDelete(true)} aria-label={t("Hapus")}><Trash2 className="h-5 w-5" /></button>)}
        <button className="btn-primary flex-1" disabled={!valid || busy} onClick={save}>
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : value > 0 ? `${verb} ${formatIDR(value + feeValue)}` : verb}
        </button>
      </div>
  );

  if (!sources.length) {
    return <p className="py-8 text-[16px] text-ink-soft">{t("Buat akun dulu, atau minta akses \"Lihat, catat & ubah\" dari pasanganmu.")}</p>;
  }

  return (
    <div className="space-y-6">
      {/* Peran "Lihat & transfer" hanya boleh transfer: jangan tawarkan ganti jenis saat mengubah transfernya */}
      {editing && editing.type === "transfer" && !canRecord(accountById[editing.account_id]) ? (
        <p className="rounded-[12px] bg-fill px-4 py-2.5 text-[15px] font-semibold">{t("Transfer")}</p>
      ) : editing?.is_adjustment ? (
        <p className="rounded-[12px] bg-fill px-4 py-2.5 text-[15px] font-semibold">{t("Penyesuaian saldo")}</p>
      ) : (
        <Segmented value={type} onChange={setType} options={[
          { value: "expense", label: t("Pengeluaran") },
          { value: "income", label: t("Pemasukan") },
          { value: "transfer", label: t("Transfer") },
        ]} />
      )}

      <div>
        <label htmlFor="tx-amount" className="label">{t("Jumlah")}</label>
        <AmountInput id="tx-amount" large value={amount} onChange={setAmount}
          tone={type === "income" ? "text-income" : "text-ink"} className="border-b-2 border-line pb-2 focus-within:border-ink" />
        <div className="mt-3 flex flex-wrap gap-2">
          {QUICK.map((q) => (
            <button key={q} type="button" onClick={() => setAmount(amountToInput(value + q))}
              className="chip h-9 border border-transparent bg-fill text-ink">+{formatIDR(q, { compact: true }).replace("Rp ", "")}</button>
          ))}
        </div>
      </div>

      <AccountPicker id="tx-from" label={type === "transfer" ? t("Dari akun") : t("Akun")} accounts={sources} value={accountId} onChange={setAccountId} recentIds={recentAcc.from} />
      {type === "transfer" && (
        <AccountPicker id="tx-to" label={t("Ke akun")} accounts={destinations} value={toAccountId} onChange={setToAccountId} placeholder={t("Pilih akun tujuan")} recentIds={recentAcc.to.filter((x) => x !== accountId)} />
      )}
      {gramAcc && (
        <div>
          <label htmlFor="tx-qty" className="label">{t("Jumlah emas")} · {gramAcc.name}</label>
          <GramInput id="tx-qty" value={qty} onChange={setQty} />
          <p className="mt-2 text-[14px] text-ink-soft">
            {qtyValue > 0 && value > 0
              ? t("Setara {price} per gram", { price: formatIDR(Math.round(value / qtyValue)) })
              : type === "transfer" && gramAcc.id === toAccountId ? t("Berapa gram yang kamu dapat dari pembelian ini?") : t("Berapa gram yang keluar/masuk dari akun emas ini?")}
          </p>
        </div>
      )}
      {type === "transfer" && (
        <div>
          <p className="label">{t("Biaya transfer")}</p>
          <div className="flex flex-wrap gap-2">
            {FEES.map((f) => {
              const active = !customFee && parseAmount(fee) === f;
              return (
                <button key={f} type="button" aria-pressed={active} onClick={() => { setFee(f ? amountToInput(f) : ""); setCustomFee(false); }}
                  className={`chip h-10 border ${active ? "border-brand-600 bg-brand-600 text-white" : "border-transparent bg-fill text-ink"}`}>
                  {f === 0 ? t("Gratis") : `${formatIDR(f)} · ${f === 2500 ? "BI-FAST" : t("Online")}`}
                </button>
              );
            })}
            <button type="button" aria-pressed={customFee} onClick={() => setCustomFee(true)}
              className={`chip h-10 border ${customFee ? "border-brand-600 bg-brand-600 text-white" : "border-transparent bg-fill text-ink"}`}>{t("Lainnya")}</button>
          </div>
          {customFee && <AmountInput id="tx-fee" aria-label={t("Biaya transfer")} value={fee} onChange={setFee} className="mt-3" />}
          {feeValue > 0 && <p className="mt-2 text-[14px] text-ink-soft">{t("Saldo {name} berkurang {amount}", { name: from?.name || "", amount: formatIDR(value + feeValue) })}</p>}
        </div>
      )}

      {type !== "transfer" && (
        <div>
          <p className="label">
            {t("Kategori")} {from && from.owner_id !== user?.id && <span className="font-normal text-ink-soft">· {t("milik {name}", { name: firstName(people[from.owner_id]) })}</span>}
          </p>
          <CategoryPicker key={`${type}-${ownerId}`} roots={roots} childrenOf={(id) => kindCats.filter((c) => c.parent_id === id)}
            recent={recent} value={categoryId} onChange={pickCategory} byId={catById} t={t} />
        </div>
      )}

      <div>
        <p className="label">{t("Tanggal")}</p>
        <div className="flex flex-wrap gap-2">
          {[[0, t("Hari ini")], [1, t("Kemarin")]].map(([o, l]) => (
            <button key={o} type="button" aria-pressed={!customDate && dayOffset === o} onClick={() => setDay(o)}
              className={`chip h-10 border ${!customDate && dayOffset === o ? "border-brand-600 bg-brand-600 text-white" : "border-transparent bg-fill text-ink"}`}>{l}</button>
          ))}
          <button type="button" aria-pressed={customDate} onClick={() => setCustomDate(true)}
            className={`chip h-10 border ${customDate ? "border-brand-600 bg-brand-600 text-white" : "border-transparent bg-fill text-ink"}`}>{t("Tanggal lain")}</button>
        </div>
        {customDate && (
          <input type="datetime-local" aria-label={t("Tanggal")} className="field mt-3" value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />
        )}
      </div>

      <div>
        <label htmlFor="tx-note" className="label">{t("Catatan")} <span className="font-normal text-ink-soft">({t("opsional")})</span></label>
        <input id="tx-note" className="field" placeholder={t("mis. belanja mingguan")} value={note} onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && save()} />
      </div>
      {!editing && (
        <Switch id="tx-repeat" checked={repeat} onChange={setRepeat} label={t("Ulangi tiap bulan")}
          description={t("Dicatat otomatis setiap tanggal {day}, mulai bulan depan. Bisa diubah di Pengaturan, Transaksi berulang.", { day: new Date(occurredAt).getDate() })} />
      )}
      {footer}
    </div>
  );
}
