/**
 * Parser "Pocket Transactions History" Bank Jago (PDF dari aplikasi Jago).
 *
 * Masukan: potongan teks per halaman dengan posisinya ({ str, x, y }, y makin besar makin atas),
 * hasil dari lib/pdf-text.js. Fungsi ini murni (tanpa DOM) supaya bisa diuji di Node.
 *
 * Keluaran:
 *   { holder, pocketName, accountNumber, latestBalance, rows: [...], warnings: [...] }
 *   row = { ref, date: Date, kind, name, via, notes, amount (+ masuk / − keluar), balance, raw }
 */

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, mei: 4, jun: 5, jul: 6, aug: 7, agu: 7, agt: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11, des: 11 };
const DATE_RE = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/;
const TIME_RE = /^(\d{1,2})[:.](\d{2})$/;
const MONEY_RE = /^[+-]?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?$/;
const SIGNED_RE = /^[+-]\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?$/;
const FOOTER_RE = /PT Bank Jago|^Disclaimer$|www\.jago\.com/;
const MONTH_HEADING_RE = /^[A-Za-z]+ \d{4}$/;
const POCKET_MOVE = "Movement between Pockets";
// Riwayat pocket menulis "ID# xxx", e-statement bulanan menulis "#ID xxx"
const ID_RE = /^(?:ID#|#ID)\s*/;

/** "1.250.000,50" → 1250000.5 ; "+672" → 672 ; "-3.500.000" → -3500000 */
export function parseJagoMoney(s) {
  const t = String(s).replace(/\s/g, "").replace(/^IDR/i, "");
  const sign = t.startsWith("-") ? -1 : 1;
  const n = Number(t.replace(/^[+-]/, "").replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? sign * n : NaN;
}

/** "27 Nov 2026" + "18:27" → Date (WIB, UTC+7) */
export function jagoDate(dateStr, timeStr = "00:00") {
  const m = DATE_RE.exec(dateStr.trim());
  if (!m) return null;
  const mon = MONTHS[m[2].toLowerCase()];
  if (mon === undefined) return null;
  const t = TIME_RE.exec(timeStr.trim()) || [, "0", "0"];
  return new Date(Date.UTC(Number(m[3]), mon, Number(m[1]), Number(t[1]) - 7, Number(t[2])));
}

const clean = (s) => String(s).normalize("NFKC").replace(/\s+/g, " ").trim();

/** Kumpulkan potongan teks per baris (y sama ±2), urut kiri ke kanan */
function toLines(items) {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) <= 2) last.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  return lines;
}

/** Teks sebuah sel: baris-baris dari atas ke bawah */
function cellLines(items) {
  return toLines(items).map((l) => clean(l.items.sort((a, b) => a.x - b.x).map((i) => i.str).join(" "))).filter(Boolean);
}

/** Pisahkan nama lawan transaksi dari bank/e-wallet & nomor rekening di kolom Source/Destination */
function splitParty(lines) {
  const isPocketMove = lines.includes(POCKET_MOVE);
  const rest = lines.filter((l) => l !== POCKET_MOVE);
  if (isPocketMove) return { name: rest.join(" "), via: "", accountNo: "", isPocketMove };
  const nameParts = [];
  let via = "", accountNo = "";
  for (const l of rest) {
    const num = /(\d{6,})\s*$/.exec(l);
    if (num) {
      accountNo = num[1];
      const bank = clean(l.slice(0, num.index));
      if (bank) via = bank;
    } else if (nameParts.length && KNOWN_VIA.test(l)) {
      via = l;
    } else {
      nameParts.push(l);
    }
  }
  return { name: nameParts.join(" ") || rest[0] || "", via, accountNo, isPocketMove };
}
const KNOWN_VIA = /^(bank .+|bca|bni|bri|btn|bsi|mandiri|bank mandiri|cimb.*|permata|danamon|ocbc.*|jago|dana|ovo|gopay|shopeepay|linkaja|doku|midtrans|xendit|flip|astrapay|i\.saku|isaku|jago( .*)?)$/i;

export function parseJagoStatement(pages, { skipCheck = false } = {}) {
  const warnings = [];
  const all = pages.flat();
  if (!skipCheck && !all.some((i) => /Pocket Transactions History/i.test(i.str)) && !all.some((i) => /Bank Jago/i.test(i.str))) {
    throw new Error("NOT_JAGO");
  }

  // ---- Kepala dokumen (halaman 1)
  const first = toLines(pages[0] || []).map((l) => ({ y: l.y, text: clean(l.items.map((i) => i.str).join(" ")), items: l.items }));
  const headerIdx = first.findIndex((l) => /Date & Time/.test(l.text));
  const top = first.slice(0, headerIdx < 0 ? 6 : headerIdx);
  let holder = "", pocketName = "", accountNumber = "", latestBalance = null;
  for (const l of top) {
    for (const it of l.items) {
      const s = clean(it.str);
      const acc = /^(.*?)\s*(\d{8,16})$/.exec(s);
      if (acc && !accountNumber && !/IDR/.test(s)) { pocketName = acc[1]; accountNumber = acc[2]; continue; }
      const bal = /^IDR\s*([\d.,]+)$/.exec(s);
      if (bal) { latestBalance = parseJagoMoney(bal[1]); continue; }
      if (!holder && /^[A-Z][A-Z .'-]+$/.test(s) && !/Pocket Transactions/i.test(s)) holder = s;
    }
  }

  // ---- Baris transaksi per halaman
  const rows = [];
  pages.forEach((items, pi) => {
    const header = items.filter((i) => /^(Date & Time|Source\/Destination|Transaction Details|Notes|Amount|Balance)$/.test(clean(i.str)));
    const hx = Object.fromEntries(header.map((i) => [clean(i.str), i.x]));
    if (!hx["Date & Time"]) return; // halaman tanpa tabel (mis. hanya disclaimer)
    const headerY = Math.min(...header.map((i) => i.y));
    const footerY = Math.max(-1, ...items.filter((i) => FOOTER_RE.test(clean(i.str))).map((i) => i.y));
    const body = items.filter((i) => clean(i.str) && i.y < headerY - 2 && i.y > footerY + 2);
    const srcX = hx["Source/Destination"] ?? 80, detX = hx["Transaction Details"] ?? 180, noteX = hx["Notes"] ?? 285;
    const amountX = hx["Amount"] ?? 450;
    const col = (it) => {
      const s = clean(it.str);
      if (it.x >= amountX - 80 && MONEY_RE.test(s)) return SIGNED_RE.test(s) ? "amount" : "balance";
      if (it.x >= noteX - 3) return "notes";
      if (it.x >= detX - 3) return "details";
      if (it.x >= srcX - 3) return "party";
      return "date";
    };
    // Awal tiap transaksi = tanggal di kolom pertama
    const starts = body.filter((i) => col(i) === "date" && DATE_RE.test(clean(i.str))).sort((a, b) => b.y - a.y);
    starts.forEach((s, k) => {
      const yTop = s.y + 3;
      const yBottom = k + 1 < starts.length ? starts[k + 1].y + 3 : -Infinity;
      const mine = body.filter((i) => i.y <= yTop && i.y > yBottom && !(col(i) === "date" && MONTH_HEADING_RE.test(clean(i.str)) && !DATE_RE.test(clean(i.str))));
      const by = { date: [], party: [], details: [], notes: [], amount: [], balance: [] };
      for (const it of mine) by[col(it)].push(it);
      const dateL = cellLines(by.date);
      const partyL = cellLines(by.party);
      const detL = cellLines(by.details);
      const notesL = cellLines(by.notes);
      const amountS = cellLines(by.amount)[0];
      const balanceS = cellLines(by.balance)[0];
      const idLine = detL.find((l) => ID_RE.test(l));
      const ref = idLine ? idLine.replace(ID_RE, "").replace(/\s+/g, "") : "";
      const date = jagoDate(dateL[0] || "", dateL.find((l) => TIME_RE.test(l)) || "00:00");
      const amount = amountS ? parseJagoMoney(amountS) : NaN;
      const party = splitParty(partyL);
      const notes = notesL.join(" ").replace(/^-$/, "").trim();
      const row = {
        ref, date, amount,
        balance: balanceS ? parseJagoMoney(balanceS) : null,
        kind: detL.filter((l) => !ID_RE.test(l)).join(" "),
        name: party.name, via: party.via, accountNo: party.accountNo, isPocketMove: party.isPocketMove,
        notes, page: pi + 1,
      };
      if (!date || !Number.isFinite(amount) || !amount) {
        warnings.push({ code: "ROW_UNREADABLE", page: pi + 1, text: [dateL[0], party.name, amountS].filter(Boolean).join(" · ") });
        return;
      }
      rows.push(row);
    });
  });

  // ---- Pengembalian dana (PSD02-R) memakai ID# yang sama dengan transaksi aslinya.
  // Beri akhiran supaya keduanya tetap unik (kalau tidak, pengembalian dianggap "sudah diimpor"
  // dan saldo selisih sebesar nominalnya).
  const byRef = {};
  for (const r of rows) if (r.ref) (byRef[r.ref] ||= []).push(r);
  for (const list of Object.values(byRef)) {
    if (list.length < 2) continue;
    const used = new Set();
    list.forEach((r, i) => {
      let suffix = i === 0 ? "" : "~" + (r.kind.split(" ")[0].replace(/[^A-Za-z0-9-]/g, "").toLowerCase() || i);
      while (used.has(suffix)) suffix += "x";
      used.add(suffix);
      r.ref += suffix;
    });
  }

  // ---- Cek saldo berjalan: saldo sebelumnya + jumlah = saldo baris ini
  rows.sort((a, b) => a.date - b.date);
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1], cur = rows[i];
    if (prev.balance == null || cur.balance == null) continue;
    if (Math.abs(prev.balance + cur.amount - cur.balance) > 0.5) {
      warnings.push({ code: "BALANCE_GAP", ref: cur.ref, date: cur.date, expected: prev.balance + cur.amount, got: cur.balance });
    }
  }
  if (!rows.length) warnings.push({ code: "NO_ROWS" });
  return { bank: "jago", holder, pocketName, accountNumber, latestBalance, rows, warnings };
}

/** E-statement bulanan: satu file berisi ringkasan + tabel untuk setiap pocket */
export function isJagoEStatement(pages) {
  const all = pages.flat();
  return all.some((i) => /Monthly Statements?\s*-/i.test(i.str)) && all.some((i) => /^Pocket ID \d+$/.test(clean(i.str)));
}

/**
 * Baca e-statement bulanan. Keluaran:
 *   { bank, holder, period, pockets: [{ id, name, rows, summary, ok }], warnings }
 * `summary` = { previous, incoming, outgoing, closing } dari ringkasan di halaman awal (kalau ketemu);
 * `ok` = saldo awal, mutasi, dan saldo akhir pocket cocok dengan ringkasan itu.
 */
export function parseJagoEStatement(pages) {
  if (!isJagoEStatement(pages)) throw new Error("NOT_ESTATEMENT");
  const first = pages[0] || [];
  const head = clean(first.map((i) => i.str).join(" "));
  const period = /Monthly Statements?\s*-\s*([A-Za-z]+ \d{4})/i.exec(head)?.[1] || "";
  const hm = /([A-Z][A-Z .'-]{2,})\s*\/\s*(\d{8,})/.exec(head) || [];
  const holder = hm[1]?.trim() || "";
  const accountNumber = hm[2] || ""; // nomor rekening utama (= Main Pocket)

  // Ringkasan per pocket (tabel "PERSONAL POCKETS"): nama + 4 angka, bisa tersebar di beberapa halaman
  const summaries = {};
  for (const items of pages.slice(0, 4)) {
    for (const l of toLines(items)) {
      const parts = l.items.sort((a, b) => a.x - b.x).map((i) => clean(i.str));
      const nums = parts.filter((s) => /^[+-]?\d{1,3}(?:\.\d{3})*,\d\d$/.test(s));
      if (nums.length === 4 && parts.includes("IDR")) {
        (summaries[parts[0]] ||= []).push(nums.map(parseJagoMoney));
      }
    }
  }

  // Pecah tiap halaman jadi "pita" per tabel: satu tabel per judul "Pocket ID …"
  const bands = [];
  let current = null;
  pages.forEach((items, pi) => {
    const titles = items.filter((i) => /^Pocket ID \d+$/.test(clean(i.str))).map((i) => ({
      y: i.y + 14, id: clean(i.str).replace(/\D/g, ""),
      name: clean(items.filter((n) => n.y > i.y && n.y - i.y < 22 && Math.abs(n.x - i.x) < 4 && !/^Pocket/.test(n.str)).sort((a, b) => a.y - b.y)[0]?.str || ""),
    })).sort((a, b) => b.y - a.y);
    const headers = items.filter((i) => clean(i.str) === "Date & Time").sort((a, b) => b.y - a.y);
    const footer = Math.max(-1, ...items.filter((i) => FOOTER_RE.test(clean(i.str))).map((i) => i.y));
    headers.forEach((h) => {
      const title = titles.filter((t) => t.y > h.y).sort((a, b) => a.y - b.y)[0];
      if (title) current = { id: title.id, name: title.name };
      const nextTitle = titles.filter((t) => t.y < h.y).sort((a, b) => b.y - a.y)[0];
      const bottom = nextTitle ? nextTitle.y : footer;
      const hdr = items.filter((i) => Math.abs(i.y - h.y) < 3);
      const body = items.filter((i) => i.y < h.y - 2 && i.y > bottom + 2);
      bands.push({ pocket: current, page: pi + 1, items: [...hdr, ...body] });
    });
  });

  const table = parseJagoStatement(bands.map((b) => b.items), { skipCheck: true });
  const byPocket = new Map();
  for (const r of table.rows) {
    const b = bands[r.page - 1];
    if (!b.pocket) continue;
    if (!byPocket.has(b.pocket.id)) byPocket.set(b.pocket.id, { id: b.pocket.id, name: b.pocket.name, rows: [] });
    byPocket.get(b.pocket.id).rows.push(r);
  }
  const warnings = table.warnings.filter((w) => w.code !== "BALANCE_GAP");
  const pockets = [...byPocket.values()].map((p) => {
    p.rows.sort((a, b) => a.date - b.date);
    const inc = p.rows.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0);
    const out = p.rows.filter((r) => r.amount < 0).reduce((s, r) => s + r.amount, 0);
    const summary = (summaries[p.name] || []).map(([previous, incoming, outgoing, closing]) => ({ previous, incoming, outgoing, closing }))
      .find((s) => Math.abs(s.incoming - inc) < 0.5 && Math.abs(s.outgoing - out) < 0.5) || null;
    let gaps = 0;
    for (let i = 1; i < p.rows.length; i++) if (Math.abs(p.rows[i - 1].balance + p.rows[i].amount - p.rows[i].balance) > 0.5) gaps++;
    const last = p.rows.at(-1), firstRow = p.rows[0];
    const ok = !!summary && !gaps && Math.abs(last.balance - summary.closing) < 0.5 && Math.abs(firstRow.balance - firstRow.amount - summary.previous) < 0.5;
    if (!ok) warnings.push({ code: "POCKET_MISMATCH", pocket: p.name, gaps });
    return { ...p, summary, closing: last.balance, ok };
  });
  if (!pockets.length) warnings.push({ code: "NO_ROWS" });
  return { bank: "jago", kind: "estatement", holder, accountNumber, period, pockets, warnings };
}
