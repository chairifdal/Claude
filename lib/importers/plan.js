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
const MEAL_POCKET = /\bmeals?\d*\b|makan|\bfood\b|kuliner/;
// Pocket belanja: kategorinya didefault ke induk "Home"/"Rumah" (sub dipilih manual)
const GROCERY_POCKET = /grocer|skincare/;
const HOME_PARENT = /^home$|^rumah$/;
// Pocket jajan istri: semua pengeluarannya masuk satu kategori khusus ("Wife's Spending" / "Jajan Istri")
const WIFE_POCKET = /\bistri\b|\bwife\b/;
// Gojek/Grab: catatan dikosongkan saat impor supaya bisa diisi tujuan sendiri
const GRAB_GOJEK = /\bgrab\b|\bgojek\b|gofood|goride|gocar|grabfood|grabbike|grabcar/;
export const DUP_WINDOW_MS = 1.5 * DAY;
// Platform investasi (pembayaran/pencairan ke rekening atas nama platform, mis. "Bibit")
const INVEST_PLATFORMS = [
  ["bibit", /\bbibit\b/], ["stockbit", /stockbit/], ["ajaib", /\bajaib\b/], ["bareksa", /bareksa/],
  ["pluang", /\bpluang\b/], ["tanamduit", /tanamduit/], ["ipot", /\bipot\b|indo premier/],
];
// Pindah dana dari pocket sumber ke Main paling lama sekian sebelum dibayarkan ke platform (atau sesudah pencairan)
const INVEST_LINK_MS = 3 * DAY;

/** Platform investasi yang disebut di baris mutasi, atau null */
export function investPlatform(row) {
  const text = norm(`${row.name} ${row.notes} ${row.via} ${row.kind}`);
  return INVEST_PLATFORMS.find(([, re]) => re.test(text))?.[0] || null;
}

/** Akun investasi untuk sebuah platform: yang ber-ikon/bernama platform itu, kalau tidak ada semua akun investasi */
export function investAccountsFor(platform, accounts) {
  const inv = accounts.filter((a) => a.kind === "investment" && !a.archived);
  const named = inv.filter((a) => a.icon === `brand:${platform}` || norm(a.name).split(" ").includes(platform));
  return named.length ? named : inv;
}

/**
 * Pembayaran ke / pencairan dari platform investasi → transfer ke/dari akun investasi yang tepat.
 * Akun dipilih lewat sumber dananya (funding_account_id): pembayaran dari Main ke Bibit masuk ke akun
 * investasi yang pocket sumbernya baru saja memindahkan uang ke Main (jumlah sama lebih diutamakan).
 * Pencairan dari Bibit ke Main ditautkan ke pocket yang menerima uang itu sesudahnya.
 * `moves` = perpindahan antar-akun { from, to, amount, time } dari file ini dan catatan yang sudah ada.
 */
export function linkInvestments(items, accounts, moves, accountOf) {
  const used = new Set();
  for (const it of items) {
    if (it.reason !== "invest" || it.status === "imported") continue;
    const cands = investAccountsFor(it.platform, accounts);
    const byFund = new Map(cands.filter((a) => a.funding_account_id).map((a) => [a.funding_account_id, a]));
    const here = accountOf(it), t = it.date.getTime();
    const near = moves.filter((m) => !used.has(m) && byFund.has(it.dir === "out" ? m.from : m.to)
      && (it.dir === "out" ? m.to === here && m.time <= t + 3600000 && t - m.time <= INVEST_LINK_MS
                           : m.from === here && m.time >= t - 3600000 && m.time - t <= INVEST_LINK_MS)
      && m.amount >= it.amount - 0.5);
    near.sort((a, b) => (Math.abs(a.amount - it.amount) < 0.5 ? 0 : 1) - (Math.abs(b.amount - it.amount) < 0.5 ? 0 : 1)
      || Math.abs(a.time - t) - Math.abs(b.time - t));
    const m = near[0];
    if (m) used.add(m);
    const acct = m ? byFund.get(it.dir === "out" ? m.from : m.to) : cands.length === 1 ? cands[0] : null;
    it.counterId = acct?.id || "";
    it.fundingId = m ? (it.dir === "out" ? m.from : m.to) : "";
  }
  return items;
}

/** Perpindahan antar-akun dari item rencana (transfer) dan catatan transfer yang sudah ada */
export function collectMoves(items, existing, accountOf) {
  const moves = [];
  for (const it of items) {
    if (it.action !== "transfer" || !it.counterId || it.reason === "invest") continue;
    const here = accountOf(it);
    const [from, to] = it.dir === "out" ? [here, it.counterId] : [it.counterId, here];
    moves.push({ from, to, amount: it.amount, time: it.date.getTime() });
  }
  for (const tx of existing) {
    if (tx.type !== "transfer" || !tx.to_account_id) continue;
    moves.push({ from: tx.account_id, to: tx.to_account_id, amount: Number(tx.amount), time: new Date(tx.occurred_at).getTime() });
  }
  return moves;
}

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

/** Akun aplikasi untuk sebuah pocket di e-statement: nomor pocket/rekening, lalu nama; "Main Pocket" = rekening utama */
export function matchPocketAccount(pocket, accounts, statement) {
  const no = digits(pocket.id);
  const byNo = accounts.find((a) => { const an = digits(a.account_number); return an.length >= 6 && no.length >= 6 && (an === no || an.endsWith(no) || no.endsWith(an)); });
  if (byNo) return byNo;
  const byName = matchAccountByName(pocket.name, accounts);
  if (byName) return byName;
  // Riwayat satu pocket juga membawa nomor pocket-nya sendiri sebagai accountNumber, jadi nomor yang sama saja
  // belum berarti rekening utama: namanya harus "Main Pocket" juga.
  if (no && no === digits(statement.accountNumber) && /\bmain\b|utama/.test(norm(pocket.name))) {
    const hits = accounts.filter((a) => /\bmain\b|utama/.test(norm(a.name)));
    if (hits.length === 1) return hits[0];
  }
  return null;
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
// Tebakan kategori dari nama merchant → nama kategori milik pengguna (Indonesia & Inggris).
// `meal: true` = tempat makan: kategorinya ditentukan jam transaksi (sarapan / siang / malam).
const CATEGORY_RULES = [
  // Biaya bank dulu: catatannya bisa menyebut merchant lain (mis. "Visa payment to APPLE.COM ... failed")
  [/\bfee\b|biaya|admin|charge|insufficient/, [/biaya admin|biaya bank|admin bank|bank admin/, /biaya|admin|fee/]],
  [/alfamart|indomaret|alfamidi|superindo|hypermart|transmart|lotte|\bhero\b|giant|ranch|grand lucky|lulu|farmers|sayur|pasar|fresh/, [/belanja dapur|groceries|sembako/, /kitchen supplies/, /^belanja$|^shopping$/]],
  [/cafe|caf|coffee|kopi|starbucks|janji jiwa|kenangan|\bfore\b|point coffee|chatime|boba|\btea\b/, [/^coffee$|^kopi/, /kopi|coffee/, /jajan|snack/, /^food$|^meals?$|^makan$/]],
  [/bakery|roti|donut|gorengan|jajan|martabak|cilok|seblak|es krim|ice cream/, [/snack|cemilan|jajan/, /^food$|^meals?$|^makan$/]],
  [/resto|restaurant|rumah makan|warung|warteg|bakso|\bmie\b|sate|ayam|padang|soto|pizza|burger|kfc|mcd|mcdonald|hokben|solaria|sushi|steak|seafood|food|makan|kitchen|grill|bistro|pagi sore|nasi|bebek|ikan|geprek|ramen|dimsum/, [/makan di luar|restoran|kuliner/, /^food$|^meals?$|^makan$/], { meal: true }],
  [/bluebird|blue bird|taxi|taksi/, [/^taxi$|taksi/, /online transport|ojek/, /transport/]],
  [/grab|gojek|maxim|indrive/, [/online transport|ojek/, /taxi|taksi/, /transport/]],
  [/krl|commuter/, [/^krl$/, /transport/]],
  [/\bmrt\b/, [/^mrt$/, /transport/]],
  [/\blrt\b/, [/^lrt$/, /transport/]],
  [/transjakarta|\btj\b/, [/transjakarta/, /^bus$/, /transport/]],
  [/\bkai\b|damri/, [/kereta|train|^bus$/, /transport/]],
  [/pertamina|shell|\bbp\b|\bvivo\b|spbu|bensin/, [/bensin|bbm|^gas$|fuel/, /transport/]],
  [/parkir|parking|\btol\b|jasa marga|e toll/, [/parkir|parking|\btol\b|toll/, /transport/]],
  [/tokopedia|shopee|lazada|blibli|bukalapak|tiktok|zalora|ikea|\bace\b|informa|uniqlo|\bh m\b|zara/, [/belanja online|online shop/, /^belanja$|^shopping$/]],
  [/\bpln\b|listrik|token listrik/, [/listrik|utilities|electric/]],
  [/indihome|biznet|first media|myrepublic|telkomsel|\bxl\b|indosat|smartfren|\btri\b|pulsa|internet/, [/internet|pulsa|paket data|prepaid/]],
  [/apotek|apotik|kimia farma|guardian|watsons|century|klinik|rumah sakit|hospital|dokter|halodoc/, [/obat|apotek|dokter|medicine/, /kesehatan|health/]],
  [/netflix/, [/netflix/, /langganan|subscription/]],
  [/youtube/, [/youtube/, /langganan|subscription/]],
  [/spotify|apple|itunes|google|disney|vidio/, [/langganan|streaming|subscription/, /hiburan|entertainment/]],
  [/cinema|\bxxi\b|cgv/, [/cinema|bioskop/, /hiburan|entertainment/]],
];

// Kategori makan per jam (WIB). Urutan pola: Inggris lalu Indonesia.
const MEAL_SLOTS = [
  { from: 4, to: 11, re: /^breakfast$|sarapan|makan pagi/ },
  { from: 11, to: 15, re: /^lunch$|makan siang/ },
  { from: 15, to: 17, re: /^snacks?$|cemilan|jajan|snack/ },
  { from: 17, to: 23, re: /^dinner$|makan malam/ },
];
const MEAL_PARENT = /^food$|makan|meal|kuliner/;
const MEAL_CAT = /^(breakfast|lunch|dinner)$|sarapan|makan pagi|makan siang|makan malam/;

/** Jam (WIB, 0–23) sebuah tanggal */
export const wibHour = (d) => (d.getUTCHours() + 7) % 24;

/** Sub-kategori makan sesuai jam, diutamakan yang di bawah induk "Food"/"Makan" (bukan mis. "Date Delights") */
export function mealCategoryAt(date, cats) {
  const h = wibHour(date);
  const slot = MEAL_SLOTS.find((s) => h >= s.from && h < s.to) || MEAL_SLOTS[2]; // larut malam/dini hari → camilan
  const byId = Object.fromEntries(cats.map((c) => [c.id, c]));
  const hits = cats.filter((c) => c.kind === "expense" && slot.re.test(norm(c.name)));
  return hits.find((c) => c.parent_id && MEAL_PARENT.test(norm(byId[c.parent_id]?.name))) || hits.find((c) => c.parent_id) || hits[0] || null;
}

/** Cari kategori dengan beberapa pola berurutan; sub-kategori diutamakan di tiap pola */
function findCategory(cats, patterns) {
  for (const re of [].concat(patterns)) {
    const hit = cats.filter((c) => re.test(norm(c.name)));
    const c = hit.find((x) => x.parent_id) || hit[0];
    if (c) return c;
  }
  return null;
}

/**
 * Tebak kategori → { id, byTime }.
 * Makan (merchant tempat makan, atau semua pengeluaran dari pocket makan/"Meals") ditentukan jam transaksi:
 * pagi → Breakfast, siang → Lunch, sore → Snacks, malam → Dinner. Kopi & camilan tetap kategorinya sendiri.
 */
export function guessCategory(row, kind, cats, learned, { mealPocket = false, groceryPocket = false, wifePocket = false } = {}) {
  const pool = cats.filter((c) => c.kind === kind);
  if (kind === "income") return { id: findCategory(pool, /^lainnya$|^other/)?.id || "", byTime: false };
  const byId = Object.fromEntries(cats.map((c) => [c.id, c]));
  // Pocket belanja (Groceries/Skincare): default ke induk "Home", sub dikosongkan supaya dipilih manual
  if (groceryPocket) {
    const home = pool.find((c) => !c.parent_id && HOME_PARENT.test(norm(c.name)));
    if (home) return { id: home.id, byTime: false };
  }
  const hay = `${norm(row.name)} ${norm(row.kind)} ${norm(row.notes)}`;
  if (wifePocket && !/insufficient|creation fee/.test(hay)) {
    const c = pool.find((x) => WIFE_POCKET.test(norm(x.name)));
    if (c) return { id: c.id, byTime: false };
  }
  const meal = () => {
    const c = mealCategoryAt(row.date, cats);
    return c ? { id: c.id, byTime: true } : null;
  };

  // 1) Kategori yang pernah dipakai untuk merchant ini; kalau itu kategori jam makan, sesuaikan dengan jamnya
  const prev = learned[`${kind}|${norm(row.name)}`];
  if (prev) {
    if (MEAL_CAT.test(norm(byId[prev]?.name))) return meal() || { id: prev, byTime: false };
    return { id: prev, byTime: false };
  }
  // 2) Aturan nama merchant
  const isFood = (c) => c && (MEAL_PARENT.test(norm(c.name)) || MEAL_PARENT.test(norm(byId[c.parent_id]?.name)));
  for (const [merchantRe, catRes, opt] of CATEGORY_RULES) {
    if (!merchantRe.test(hay)) continue;
    if (opt?.meal) { const m = meal(); if (m) return m; }
    const c = findCategory(pool, catRes);
    // Di pocket makan, yang bukan kategori makanan (mis. minimarket) tetap dianggap makan sesuai jam;
    // kopi & camilan (sudah di bawah Food) dibiarkan. Biaya bank tidak ikut.
    if (mealPocket && !isFood(c) && !/fee|biaya|admin|charge|insufficient/.test(hay)) { const m = meal(); if (m) return m; }
    if (c) return { id: c.id, byTime: false };
  }
  // 3) Pocket khusus makan: pengeluaran yang tidak dikenali dianggap makan
  if (mealPocket) { const m = meal(); if (m) return m; }
  return { id: "", byTime: false };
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

export function buildImportPlan({ statement, account, accounts, categories, existing = [], importedRefs = new Set(), history = [], matchRefd = false, ownRefs = new Set(), linkInvest = true }) {
  const others = accounts.filter((a) => a.id !== account.id);
  const cats = categories.filter((c) => c.owner_id === account.owner_id);
  const learned = learnCategories(history);
  const seen = new Set();
  // Pocket untuk uang makan (mis. "Meals1", "Uang Makan", "Food"): pengeluarannya dikategorikan per jam makan
  const mealPocket = MEAL_POCKET.test(norm(statement.pocketName)) || MEAL_POCKET.test(norm(account.name));
  const groceryPocket = GROCERY_POCKET.test(norm(statement.pocketName)) || GROCERY_POCKET.test(norm(account.name));
  const wifePocket = WIFE_POCKET.test(norm(statement.pocketName)) || WIFE_POCKET.test(norm(account.name));

  const items = statement.rows.map((row, i) => {
    const extRef = row.ref ? `${statement.bank}:${row.ref}` : "";
    const dir = row.amount > 0 ? "in" : "out";
    const amount = Math.abs(row.amount);
    let action = dir === "in" ? "income" : "expense";
    let counter = null;
    let reason = "";
    let platform = null;

    if (row.isPocketMove) {
      counter = matchAccountByName(row.name, others);
      action = counter ? "transfer" : "skip";
      reason = counter ? "pocket" : "pocket-unmatched";
    } else if (/transfer|top ?up wallet/i.test(row.kind)) { // termasuk isi saldo OVO/DANA/dll atas nama sendiri
      counter = matchOwnAccount(row, others, statement.holder);
      if (counter) { action = "transfer"; reason = "own"; }
      else if (statement.holder && norm(row.name) === norm(statement.holder)) reason = "own-unmatched";
    }
    // Bayar ke / cair dari platform investasi (mis. Bibit) → transfer ke akun investasi, bukan pengeluaran
    if (!counter && !row.isPocketMove && (platform = investPlatform(row)) && investAccountsFor(platform, others).length) {
      action = "transfer"; reason = "invest";
    } else platform = null;

    // Gojek/Grab: catatan dikosongkan supaya bisa diisi tujuan sendiri
    const note = GRAB_GOJEK.test(`${norm(row.name)} ${norm(row.notes)} ${norm(row.kind)}`)
      ? "" : [row.name, row.notes].filter(Boolean).join(" · ").slice(0, 200);
    const guess = action === "transfer" || action === "skip" ? { id: "", byTime: false } : guessCategory(row, action, cats, learned, { mealPocket, groceryPocket, wifePocket });
    // Akun dengan kategori bawaan (mis. Flazz → Parking & Toll): semua pengeluarannya masuk kategori itu
    const fixed = action === "expense" && account.default_category_id && cats.some((c) => c.id === account.default_category_id);
    const categoryId = fixed ? account.default_category_id : guess.id;
    const dupInFile = extRef && seen.has(extRef);
    if (extRef) seen.add(extRef);

    return {
      key: `${i}-${row.ref}`, row, extRef, dir, amount, date: row.date,
      action, counterId: counter?.id || "", categoryId, catByTime: !fixed && guess.byTime, note, reason, platform,
      status: (extRef && importedRefs.has(extRef)) || dupInFile ? "imported" : "new",
      match: null,
    };
  });

  // Kemungkinan duplikat dengan catatan manual: jumlah & arah sama, selisih waktu ≤ 1,5 hari.
  // Setiap catatan lama hanya boleh "memakan" satu baris mutasi (yang waktunya paling dekat).
  const pool = existing
    // Catatan hasil impor dicek lewat nomor referensinya. Pada e-statement (matchRefd), catatan bernomor referensi
    // dari file lain (mis. sisi pocket lawan) tetap ikut dibandingkan, kecuali yang termasuk dalam file ini.
    .filter((tx) => !tx.external_ref || (matchRefd && !ownRefs.has(tx.external_ref)))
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

  // Order dibatalkan (mis. GoCar/GoRide/Grab): tagihan kartu dan pengembaliannya bernomor referensi sama
  // ("123" & "123~psd02-r"). Kalau jumlahnya sama dan keduanya belum tercatat, lewati sepasang (saldo tetap).
  const charges = new Map(items.filter((it) => it.dir === "out" && it.extRef).map((it) => [it.extRef, it]));
  for (const back of items) {
    if (back.dir !== "in" || !back.extRef.includes("~")) continue;
    const charge = charges.get(back.extRef.split("~")[0]);
    if (!charge || charge.status !== "new" || back.status !== "new" || Math.abs(charge.amount - back.amount) >= 0.5) continue;
    for (const it of [charge, back]) { it.action = "skip"; it.reason = "cancelled"; it.categoryId = ""; it.catByTime = false; }
  }

  if (linkInvest) {
    const accountOf = () => account.id;
    linkInvestments(items, others, collectMoves(items, existing, accountOf), accountOf);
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

const MOVE_PAIR_MS = 3 * 60000;

/**
 * Rencana impor e-statement bulanan (banyak pocket sekaligus).
 *  - pocketMap: { [pocketId]: accountId } — pocket yang tidak dipetakan dilewati
 *  - Perpindahan antar-pocket muncul dua kali di file (keluar di satu pocket, masuk di pocket lain,
 *    dengan nomor ID berbeda). Keduanya digabung jadi SATU transfer.
 * Item membawa `accountId` (akun utama) — pakai toPayload(it, it.accountId).
 */
export function buildEStatementPlan({ statement, pocketMap, accounts, categories, existing = [], importedRefs = new Set(), history = [] }) {
  const accById = Object.fromEntries(accounts.map((a) => [a.id, a]));
  const acc = (p) => accById[pocketMap[p.id]] || null;
  const flat = [];
  for (const p of statement.pockets) for (const row of p.rows) flat.push({ p, row });
  const ownRefs = new Set(flat.filter((x) => x.row.ref).map((x) => `${statement.bank}:${x.row.ref}`));

  // ---- Pasangkan sisi keluar & sisi masuk dari perpindahan antar-pocket (keduanya harus dipetakan ke akun)
  const moves = flat.filter((x) => x.row.isPocketMove && acc(x.p));
  const usedIn = new Set();
  const pairs = [];
  for (const out of moves.filter((x) => x.row.amount < 0).sort((a, b) => a.row.date - b.row.date)) {
    const cands = moves.filter((x) => x.row.amount > 0 && !usedIn.has(x) && x.p.id !== out.p.id && acc(x.p).id !== acc(out.p).id
      && Math.abs(x.row.amount + out.row.amount) < 0.5 && Math.abs(x.row.date - out.row.date) <= MOVE_PAIR_MS);
    const score = (x) => (norm(x.row.name) === norm(out.p.name) ? 0 : 1) + (norm(out.row.name) === norm(x.p.name) ? 0 : 1);
    cands.sort((a, b) => score(a) - score(b) || Math.abs(a.row.date - out.row.date) - Math.abs(b.row.date - out.row.date));
    const pick = cands[0];
    if (!pick || (score(pick) > 0 && cands.length > 1 && score(cands[1]) === score(pick))) continue; // ragu → biarkan satu-satu
    // Nama di baris menyebut pocket lain (mis. "My Emergency Fund" tanpa file-nya, padahal kandidatnya Jajan): jangan dipasangkan
    if (score(pick) > 0) {
      const named = matchAccountByName(out.row.name, accounts), back = matchAccountByName(pick.row.name, accounts);
      if ((named && named.id !== acc(pick.p).id) || (back && back.id !== acc(out.p).id)) continue;
    }
    usedIn.add(pick);
    pairs.push({ out, inn: pick });
  }
  const paired = new Set(pairs.flatMap((x) => [x.out.row, x.inn.row]));

  // ---- Item transfer gabungan
  const usedTx = new Set();
  const items = pairs.map(({ out, inn }) => {
    const from = acc(out.p), to = acc(inn.p);
    const extRef = `${statement.bank}:${out.row.ref}`, extRefB = `${statement.bank}:${inn.row.ref}`;
    return {
      key: `pair:${out.p.id}:${out.row.ref}`, row: out.row, extRef, extRefB, dir: "out", amount: Math.abs(out.row.amount), date: out.row.date,
      action: "transfer", accountId: from.id, counterId: to.id, pocketId: out.p.id, pocketName: out.p.name, counterPocketName: inn.p.name,
      categoryId: "", catByTime: false, note: "", reason: "pocket-pair",
      status: importedRefs.has(extRef) || importedRefs.has(extRefB) ? "imported" : "new", match: null,
    };
  });
  const cand = [];
  for (const it of items) {
    if (it.status !== "new") continue;
    for (const tx of existing) {
      if (tx.type !== "transfer" || tx.account_id !== it.accountId || tx.to_account_id !== it.counterId) continue;
      if (tx.external_ref && ownRefs.has(tx.external_ref)) continue;
      if (Math.abs(Number(tx.amount) - it.amount) >= 0.5) continue;
      const gap = Math.abs(new Date(tx.occurred_at).getTime() - it.date.getTime());
      if (gap <= DUP_WINDOW_MS) cand.push({ it, tx, gap });
    }
  }
  cand.sort((a, b) => a.gap - b.gap);
  const usedItem = new Set();
  for (const { it, tx } of cand) {
    if (usedTx.has(tx.id) || usedItem.has(it.key)) continue;
    usedTx.add(tx.id); usedItem.add(it.key);
    it.status = "possible"; it.match = tx;
  }

  // ---- Baris lain per pocket: pakai rencana impor biasa
  const remaining = existing.filter((tx) => !usedTx.has(tx.id));
  for (const p of statement.pockets) {
    const account = acc(p);
    if (!account) continue;
    const rows = p.rows.filter((r) => !paired.has(r));
    if (!rows.length) continue;
    const plan = buildImportPlan({
      statement: { ...statement, pocketName: p.name, rows }, account, accounts, categories,
      existing: remaining.filter((tx) => tx.account_id === account.id || tx.to_account_id === account.id),
      importedRefs, history: history.filter((h) => h.account_id === account.id), matchRefd: true, ownRefs, linkInvest: false,
    });
    for (const it of plan) items.push({ ...it, key: `${p.id}:${it.key}`, accountId: account.id, pocketId: p.id, pocketName: p.name });
  }
  // Pembayaran ke Bibit dari Main ditautkan ke pocket yang mengisi Main (bisa dari pocket lain di file ini)
  const accountOf = (it) => it.accountId;
  linkInvestments(items, accounts, collectMoves(items, existing, accountOf), accountOf);
  for (const it of items) it.selected = it.status === "new" && it.action !== "skip";
  return items.sort((a, b) => a.date - b.date);
}
