/**
 * Parser e-statement BCA "REKENING TAHAPAN" (PDF, satu rekening).
 *
 * Masukan: potongan teks per halaman dengan posisinya ({ str, x, y }), hasil lib/pdf-text.js.
 * Keluaran sama bentuknya dengan parser Jago pocket supaya bisa dipakai lib/importers/plan.js:
 *   { bank:"bca", holder, pocketName:null, accountNumber, latestBalance, rows, warnings, summary }
 *   row = { ref, date, amount (+masuk / −keluar), balance, kind, name, via, accountNo, isPocketMove:false, notes, page }
 *
 * Angka BCA memakai format US: "9,985,913.61" (koma ribuan, titik desimal) — beda dari Jago.
 * BCA tidak punya nomor transaksi unik, jadi ref dibuat dari tanggal + urutan (stabil saat file sama diimpor ulang).
 */

const MONTHS_ID = { jan: 0, januari: 0, feb: 1, februari: 1, mar: 2, maret: 2, apr: 3, april: 3, mei: 4, jun: 5, juni: 5, jul: 6, juli: 6, agu: 7, agustus: 7, sep: 8, september: 8, okt: 9, oktober: 9, nov: 10, november: 10, des: 11, desember: 11 };
const DATE_RE = /^(\d{2})\/(\d{2})$/;              // TANGGAL: DD/MM
const MONEY_RE = /^\d{1,3}(?:,\d{3})*(?:\.\d{2})?$/; // 9,985,913.61
const SUMMARY_LABELS = ["SALDO AWAL", "MUTASI CR", "MUTASI DB", "SALDO AKHIR"];

const clean = (s) => String(s).normalize("NFKC").replace(/\s+/g, " ").trim();

/** "9,985,913.61" → 9985913.61 */
export function parseBcaMoney(s) {
  const n = Number(String(s).replace(/,/g, ""));
  return Number.isFinite(n) ? n : NaN;
}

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
const cellLines = (items) => toLines(items).map((l) => clean(l.items.sort((a, b) => a.x - b.x).map((i) => i.str).join(" "))).filter(Boolean);

export function isBcaStatement(pages) {
  const all = pages.flat();
  const hasBca = all.some((i) => /\bBCA\b/.test(i.str));
  const hasTitle = all.some((i) => /REKENING TAHAPAN|TAHAPAN XPRESI|TABUNGANKU|REKENING GIRO/i.test(i.str));
  const hasTable = all.some((i) => /^SALDO AWAL$/i.test(clean(i.str))) && all.some((i) => /^MUTASI$/i.test(clean(i.str)));
  return hasBca && (hasTitle || hasTable);
}

/** nama merchant/lawan transaksi dari baris detail menurut jenis transaksi */
function partyFor(kind, detail) {
  const drop = (l) => /^-+$/.test(l) || /^TGL:/i.test(l) || /^\d{3,4}\/[A-Z]{3,}\/[A-Z0-9]+$/.test(l) || /^-?ST\d+-?$/i.test(l) || /^[0-9.,]+$/.test(l) || /^[0-9a-f]{8,}$/i.test(l);
  const keep = detail.filter((l) => !drop(l));
  const afterSlash = (l) => (/^\d{3,6}\/(.+)$/.exec(l)?.[1] || l).trim();
  const notes = detail.filter((l) => !/^-+$/.test(l)).join(" · ").slice(0, 200);

  if (/TRANSAKSI DEBIT/i.test(kind)) {
    const qr = detail.find((l) => /^0*\.?0*\d*\.?\d*[A-Za-z]/.test(l) && /[A-Za-z]/.test(l) && !/^TGL:|^QR /i.test(l));
    const name = qr ? qr.replace(/^[\d.]+/, "").trim() : "";
    return { name: name || "QRIS", via: "", accountNo: "", notes };
  }
  if (/TARIKAN ATM/i.test(kind)) return { name: "Tarikan ATM", via: "", accountNo: "", notes };
  if (/FLAZZ/i.test(kind)) return { name: "Top up Flazz", via: "", accountNo: "", notes };
  if (/KARTU KREDIT/i.test(kind)) return { name: "Pembayaran kartu kredit", via: "BCA", accountNo: "", notes };
  if (/BI-FAST/i.test(kind)) {
    const name = keep.filter((l) => !/TRANSFER|BIAYA/i.test(l)).at(-1) || "";
    const via = detail.find((l) => /^\d{3}$/.test(l)) || "";
    return { name: afterSlash(name), via, accountNo: "", notes };
  }
  if (/TRSF E-BANKING/i.test(kind)) {
    const slash = keep.find((l) => /^\d{3,6}\/[A-Za-z]/.test(l));
    const name = slash ? afterSlash(slash) : keep.at(-1) || "";
    const accountNo = detail.find((l) => /^\d{9,}$/.test(l)) || "";
    return { name, via: "", accountNo, notes };
  }
  if (/KR OTOMATIS|KARTU DEBIT/i.test(kind)) {
    const accountNo = detail.find((l) => /^\d{9,}$/.test(l)) || "";
    return { name: keep[0] || "", via: "", accountNo, notes };
  }
  return { name: keep[0] || "", via: "", accountNo: "", notes };
}

export function parseBcaStatement(pages) {
  const warnings = [];
  if (!isBcaStatement(pages)) throw new Error("NOT_BCA");

  // ---- Kepala dokumen (halaman 1)
  const head = clean((pages[0] || []).map((i) => i.str).join(" "));
  const accountNumber = (/NO\.?\s*REKENING\s*:?\s*(\d{6,})/i.exec(head) || [])[1] || "";
  const period = /PERIODE\s*:?\s*([A-Za-z]+)\s+(\d{4})/i.exec(head);
  const periodYear = period ? Number(period[2]) : new Date().getFullYear();
  const holder = (() => {
    // Nama pemegang: baris kapital di kolom kiri, sebelum alamat. Lewati judul yang di-spasi-huruf (K C P ...).
    const l1 = toLines((pages[0] || []).filter((i) => i.x < 260)).map((l) => clean(l.items.map((i) => i.str).join(" ")));
    const spaced = (s) => s.split(" ").filter((w) => w.length === 1).length >= 4;
    const cand = l1.find((s) => /^[A-Z][A-Z .'-]{2,}$/.test(s) && !spaced(s) && !/BCA|REKENING|TAHAPAN|CATATAN|\bKCP\b|KANTOR|GRAHA/.test(s));
    return cand || "";
  })();

  // ---- Ringkasan akhir (SALDO AWAL / MUTASI CR / MUTASI DB / SALDO AKHIR)
  const summary = {};
  for (const items of pages) {
    for (const l of toLines(items)) {
      const parts = l.items.sort((a, b) => a.x - b.x);
      const label = clean(parts.filter((i) => i.x < 260 && clean(i.str) !== ":").map((i) => i.str).join(" "));
      const key = SUMMARY_LABELS.find((k) => label === k);
      if (!key) continue;
      const val = parts.filter((i) => i.x >= 300 && i.x < 380 && MONEY_RE.test(clean(i.str))).map((i) => parseBcaMoney(i.str))[0];
      const count = parts.filter((i) => i.x >= 380 && /^\d{1,5}$/.test(clean(i.str)))[0];
      if (key === "SALDO AWAL") summary.opening = val;
      else if (key === "SALDO AKHIR") summary.closing = val;
      else if (key === "MUTASI CR") { summary.creditTotal = val; summary.creditCount = count ? Number(clean(count.str)) : undefined; }
      else if (key === "MUTASI DB") { summary.debitTotal = val; summary.debitCount = count ? Number(clean(count.str)) : undefined; }
    }
  }

  const col = (x) => (x < 80 ? "date" : x < 150 ? "type" : x < 300 ? "detail" : x < 360 ? "cbg" : x < 490 ? "mutasi" : "saldo");
  let opening = summary.opening ?? null;
  const rows = [];

  pages.forEach((items, pi) => {
    const header = items.filter((i) => /^(TANGGAL|KETERANGAN|CBG|MUTASI|SALDO)$/.test(clean(i.str)));
    if (header.length < 3) return;
    const headerY = Math.min(...header.map((i) => i.y));
    // Batas bawah tabel: footer "Bersambung…" atau blok ringkasan (label di kolom detail)
    const footerY = Math.max(-1, ...items.filter((i) => /Bersambung ke halaman/i.test(i.str)).map((i) => i.y));
    const summaryY = Math.max(-1, ...items.filter((i) => i.x >= 150 && SUMMARY_LABELS.includes(clean(i.str))).map((i) => i.y));
    const bottom = Math.max(footerY, summaryY);
    const body = items.filter((i) => clean(i.str) && i.y < headerY - 2 && i.y > bottom + 2);

    const starts = body.filter((i) => col(i.x) === "date" && DATE_RE.test(clean(i.str))).sort((a, b) => b.y - a.y);
    starts.forEach((s, k) => {
      const yTop = s.y + 3;
      const yBottom = k + 1 < starts.length ? starts[k + 1].y + 3 : -Infinity;
      const mine = body.filter((i) => i.y <= yTop && i.y > yBottom);
      const by = { date: [], type: [], detail: [], cbg: [], mutasi: [], saldo: [] };
      for (const it of mine) by[col(it.x)].push(it);
      const dateM = DATE_RE.exec(clean(s.str));
      const type = cellLines(by.type).join(" ").replace(/\s*TANGGAL\s*:.*$/i, "").trim();
      const detail = cellLines(by.detail);
      // Nominal dan "DB" adalah dua item terpisah pada baris yang sama → baca mentah, jangan digabung per baris
      const mutasiCells = by.mutasi.map((i) => clean(i.str));
      const isDebit = mutasiCells.some((c) => /^DB$/i.test(c));
      const amtStr = mutasiCells.find((c) => MONEY_RE.test(c));
      const saldoStr = by.saldo.map((i) => clean(i.str)).find((c) => MONEY_RE.test(c));
      const balance = saldoStr ? parseBcaMoney(saldoStr) : null;

      if (/SALDO AWAL/i.test(type)) { if (balance != null) opening = balance; return; }
      if (!amtStr) { // baris tanpa nominal (mis. lanjutan) → abaikan
        if (clean(s.str) && type && !/SALDO/i.test(type)) warnings.push({ code: "ROW_UNREADABLE", page: pi + 1, text: [clean(s.str), type].join(" · ") });
        return;
      }
      const mag = parseBcaMoney(amtStr);
      const amount = isDebit ? -mag : mag;
      const party = partyFor(type, detail);
      const d = new Date(Date.UTC(periodYear, Number(dateM[2]) - 1, Number(dateM[1]), -7, 0, 0));
      rows.push({ date: d, amount, balance, kind: clean(type), ...party, isPocketMove: false, page: pi + 1, _ymd: `${periodYear}${dateM[2]}${dateM[1]}` });
    });
  });

  // ---- Nomor referensi sintetis: akun + tanggal + urutan dalam hari (stabil saat file sama diimpor ulang)
  const perDay = {};
  for (const r of rows) {
    const seq = (perDay[r._ymd] = (perDay[r._ymd] || 0) + 1);
    r.ref = `${accountNumber}-${r._ymd}-${String(seq).padStart(3, "0")}`;
    // Jam dibuat berurutan supaya terurut rapi di aplikasi (BCA tak mencantumkan jam)
    r.date = new Date(r.date.getTime() + seq * 60000);
    delete r._ymd;
  }

  // ---- Cek saldo berjalan: saldo sebelumnya + jumlah = saldo baris ini (kalau saldo dicetak)
  let running = opening;
  for (const r of rows) {
    if (running != null) {
      running += r.amount;
      if (r.balance != null && Math.abs(running - r.balance) > 0.5) {
        warnings.push({ code: "BALANCE_GAP", ref: r.ref, date: r.date, expected: running, got: r.balance });
        running = r.balance; // selaraskan lagi supaya tidak beruntun
      }
    }
  }

  if (!rows.length) warnings.push({ code: "NO_ROWS" });
  const latestBalance = summary.closing ?? rows.filter((r) => r.balance != null).at(-1)?.balance ?? null;
  return { bank: "bca", holder, pocketName: null, accountNumber, latestBalance, period: period ? `${period[1]} ${period[2]}` : "", rows, warnings, summary, openingBalance: opening };
}
