/**
 * Mengubah baris mutasi bank menjadi rencana impor: jenis catatan (pengeluaran / pemasukan /
 * transfer / lewati), akun lawan, kategori tebakan, dan status duplikat.
 * Murni (tanpa Supabase / DOM) supaya mudah diuji.
 *
 * Status:
 *   new       — belum ada di aplikasi
 *   imported  — nomor referensi bank ini sudah pernah diimpor (tidak bisa diimpor lagi)
 *   possible  — ada catatan manual dengan jumlah & arah sama, tanggal berdekatan (default tidak dicentang)
 */

const norm = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const digits = (s) => String(s || "").replace(/\D/g, "");
const DAY = 86400000;
export const DUP_WINDOW_MS = 1.5 * DAY;

/** Akun yang namanya sama / memuat nama pocket (mis. pocket "Meals1" ↔ akun "Jago Meals1") */
export function matchAccountByName(name, accounts) {
  const n = norm(name);
  if (!n) return null;
  const exact = accounts.find((a) => norm(a.name) === n);
  if (exact) return exact;
  const strip = (s) => norm(s).replace(/\b(jago|pocket|kantong)\b/g, "").replace(/\s+/g, " ").trim();
  const sn = strip(name);
  if (sn.length < 3) return null;
  const hits = accounts.filter((a) => {
    const an = strip(a.name);
    return an.length >= 3 && (an === sn || an.includes(sn) || sn.includes(an));
  });
  return hits.length === 1 ? hits[0] : null;
}

const BANK_HINTS = [
  [/\bbca\b/, /\bbca\b/],
  [/syariah indonesia|\bbsi\b/, /\bbsi\b|syariah/],
  [/mandiri/, /mandiri/],
  [/\bbri\b/, /\bbri\b/],
  [/\bbni\b/, /\bbni\b/],
  [/\bbtn\b/, /\bbtn\b/],
  [/cimb/, /cimb/],
  [/permata/, /permata/],
  [/jenius|btpn/, /jenius|btpn/],
  [/seabank/, /seabank/],
  [/\bdana\b/, /\bdana\b/],
  [/gopay/, /gopay/],
  [/\bovo\b/, /\bovo\b/],
  [/shopeepay/, /shopeepay/],
];

/** Rekening milik sendiri: nomor rekening sama, atau (atas nama pemilik) nama bank cocok dengan satu akun */
export function matchOwnAccount(row, accounts, holder) {
  const no = digits(row.accountNo);
  if (no.length >= 6) {
    const byNo = accounts.find((a) => {
      const an = digits(a.account_number);
      return an.length >= 6 && (an === no || an.endsWith(no) || no.endsWith(an));
    });
    if (byNo) return byNo;
  }
  if (!holder || norm(row.name) !== norm(holder)) return null;
  const via = norm(row.via);
  for (const [viaRe, accRe] of BANK_HINTS) {
    if (!viaRe.test(via)) continue;
    const hits = accounts.filter((a) => accRe.test(norm(a.name)));
    return hits.length === 1 ? hits[0] : null;
  }
  return null;
}

// Tebakan kategori dari nama merchant → nama kategori milik pengguna
const CATEGORY_RULES = [
  [/alfamart|indomaret|alfamidi|superindo|hypermart|transmart|lotte|\bhero\b|giant|ranch|grand lucky|lulu|farmers|sayur|pasar|fresh/, [/belanja dapur|groceries|sembako/, /^belanja$/]],
  [/cafe|caf|coffee|kopi|starbucks|janji jiwa|kenangan|\bfore\b|point coffee|chatime|boba|\btea\b|bakery|roti|donut|gorengan|jajan/, [/kopi|jajan|snack|cemilan/, /makan/]],
  [/resto|restaurant|rumah makan|warung|warteg|bakso|\bmie\b|sate|ayam|padang|soto|pizza|burger|kfc|mcd|mcdonald|hokben|solaria|sushi|steak|seafood|food|makan|kitchen|grill|bistro|pagi sore/, [/makan di luar|restoran|kuliner/, /makan/]],
  [/bluebird|blue bird|taxi|taksi|grab|gojek|maxim|indrive|krl|\bkai\b|\bmrt\b|transjakarta|\blrt\b|damri/, [/ojek|taksi|taxi/, /transport/]],
  [/pertamina|shell|\bbp\b|\bvivo\b|spbu|bensin/, [/bensin|bbm/, /transport/]],
  [/parkir|parking|\btol\b|jasa marga|e toll/, [/parkir|\btol\b/, /transport/]],
  [/tokopedia|shopee|lazada|blibli|bukalapak|tiktok|zalora|ikea|\bace\b|informa|uniqlo|\bh m\b|zara/, [/belanja online|online shop/, /^belanja$|shopping/]],
  [/\bpln\b|listrik|token listrik/, [/listrik/]],
  [/indihome|biznet|first media|myrepublic|telkomsel|\bxl\b|indosat|smartfren|\btri\b|pulsa|internet/, [/internet|pulsa|paket data/]],
  [/apotek|apotik|kimia farma|guardian|watsons|century|klinik|rumah sakit|hospital|dokter|halodoc/, [/obat|apotek|dokter/, /kesehatan/]],
  [/netflix|spotify|youtube|apple|itunes|google|disney|vidio|cinema|\bxxi\b|cgv/, [/langganan|streaming|subscription/, /hiburan/]],
  [/\bfee\b|biaya|admin|charge|insufficient/, [/biaya admin|biaya bank|admin bank/, /biaya|admin/]],
];

/** Cari kategori dengan beberapa pola berurutan; sub-kategori diutamakan di tiap pola */
function findCategory(cats, patterns) {
  for (const re of [].concat(patterns)) {
    const hit = cats.filter((c) => re.test(norm(c.name)));
    const c = hit.find((x) => x.parent_id) || hit[0];
    if (c) return c;
  }
  return null;
}

export function guessCategory(row, kind, cats, learned) {
  const key = norm(row.name);
  if (learned[`${kind}|${key}`]) return learned[`${kind}|${key}`];
  const pool = cats.filter((c) => c.kind === kind);
  const hay = `${norm(row.name)} ${norm(row.kind)} ${norm(row.notes)}`;
  if (kind === "income") return findCategory(pool, /^lainnya$|^other/)?.id || "";
  for (const [merchantRe, catRes] of CATEGORY_RULES) {
    if (!merchantRe.test(hay)) continue;
    const c = findCategory(pool, catRes);
    if (c) return c.id;
  }
  return "";
}

/** Kategori yang terakhir dipakai per nama merchant (dari catatan lama di akun ini) */
export function learnCategories(history) {
  const out = {};
  // history: terbaru dulu → simpan yang pertama ketemu
  for (const tx of history) {
    if (!tx.category_id || tx.type === "transfer" || !tx.note) continue;
    const key = `${tx.type}|${norm(tx.note.split(" · ")[0])}`;
    if (!out[key]) out[key] = tx.category_id;
  }
  return out;
}

/** Arah sebuah catatan dari sudut pandang akun `accountId`: "in" | "out" | null */
export function txDirFor(tx, accountId) {
  if (tx.type === "income") return tx.account_id === accountId ? "in" : null;
  if (tx.type === "expense") return tx.account_id === accountId ? "out" : null;
  if (tx.to_account_id === accountId) return "in";
  if (tx.account_id === accountId) return "out";
  return null;
}

export function buildImportPlan({ statement, account, accounts, categories, existing = [], importedRefs = new Set(), history = [] }) {
  const others = accounts.filter((a) => a.id !== account.id);
  const cats = categories.filter((c) => c.owner_id === account.owner_id);
  const learned = learnCategories(history);
  const seen = new Set();

  const items = statement.rows.map((row, i) => {
    const extRef = row.ref ? `${statement.bank}:${row.ref}` : "";
    const dir = row.amount > 0 ? "in" : "out";
    const amount = Math.abs(row.amount);
    let action = dir === "in" ? "income" : "expense";
    let counter = null;
    let reason = "";

    if (row.isPocketMove) {
      counter = matchAccountByName(row.name, others);
      action = counter ? "transfer" : "skip";
      reason = counter ? "pocket" : "pocket-unmatched";
    } else if (/transfer/i.test(row.kind)) {
      counter = matchOwnAccount(row, others, statement.holder);
      if (counter) { action = "transfer"; reason = "own"; }
      else if (statement.holder && norm(row.name) === norm(statement.holder)) reason = "own-unmatched";
    }

    const note = [row.name, row.notes].filter(Boolean).join(" · ").slice(0, 200);
    const categoryId = action === "transfer" || action === "skip" ? "" : guessCategory(row, action, cats, learned);
    const dupInFile = extRef && seen.has(extRef);
    if (extRef) seen.add(extRef);

    return {
      key: `${i}-${row.ref}`, row, extRef, dir, amount, date: row.date,
      action, counterId: counter?.id || "", categoryId, note, reason,
      status: (extRef && importedRefs.has(extRef)) || dupInFile ? "imported" : "new",
      match: null,
    };
  });

  // Kemungkinan duplikat dengan catatan manual: jumlah & arah sama, selisih waktu ≤ 1,5 hari.
  // Setiap catatan lama hanya boleh "memakan" satu baris mutasi (yang waktunya paling dekat).
  const pool = existing
    .filter((tx) => !tx.external_ref) // catatan hasil impor sudah dicek lewat nomor referensinya
    .map((tx) => ({ tx, dir: txDirFor(tx, account.id), time: new Date(tx.occurred_at).getTime() }))
    .filter((e) => e.dir);
  const pairs = [];
  for (const it of items) {
    if (it.status !== "new") continue;
    for (const e of pool) {
      if (e.dir !== it.dir) continue;
      const amt = Number(e.tx.amount), fee = Number(e.tx.fee) || 0;
      const same = Math.abs(amt - it.amount) < 0.5 || (it.dir === "out" && fee > 0 && Math.abs(amt + fee - it.amount) < 0.5);
      if (!same) continue;
      const gap = Math.abs(e.time - it.date.getTime());
      if (gap <= DUP_WINDOW_MS) pairs.push({ it, e, gap });
    }
  }
  pairs.sort((a, b) => a.gap - b.gap);
  const usedTx = new Set(), usedItem = new Set();
  for (const { it, e } of pairs) {
    if (usedTx.has(e.tx.id) || usedItem.has(it.key)) continue;
    usedTx.add(e.tx.id); usedItem.add(it.key);
    it.status = "possible";
    it.match = e.tx;
  }

  for (const it of items) it.selected = it.status === "new" && it.action !== "skip";
  return items;
}

/** Payload Supabase untuk satu baris rencana */
export function toPayload(it, accountId) {
  const base = { amount: it.amount, occurred_at: it.date.toISOString(), note: it.note || null, external_ref: it.extRef || null, fee: 0 };
  if (it.action === "transfer") {
    return it.dir === "in"
      ? { ...base, type: "transfer", account_id: it.counterId, to_account_id: accountId, category_id: null }
      : { ...base, type: "transfer", account_id: accountId, to_account_id: it.counterId, category_id: null };
  }
  return { ...base, type: it.action, account_id: accountId, to_account_id: null, category_id: it.categoryId || null };
}

/** Baris siap diimpor? */
export function isReady(it) {
  if (!it.selected || it.status === "imported" || it.action === "skip") return false;
  if (it.action === "transfer") return !!it.counterId;
  return true;
}
