// Pengelompokan akun di Dompet: per jenis (bank, e-wallet, …) lalu per merek.
// Dipakai halaman Dompet (daftar kartu grup) dan halaman grup (daftar pocket di dalamnya).
import { parseIcon } from "@/lib/brands";
import { ACCOUNT_KINDS } from "@/lib/constants";

export const KIND_ORDER = ["bank", "ewallet", "cash", "investment", "credit"];

/** Jenis akun yang dikenal, selain itu dianggap "bank" */
export const kindOf = (a) => (ACCOUNT_KINDS[a?.kind] ? a.kind : "bank");

/**
 * Kelompokkan akun satu jenis per merek (dari ikon "brand:<id>").
 * Tiap merek jadi satu grup (termasuk yang cuma punya satu akun); akun tanpa merek
 * atau berikon unggahan masuk grup "_other". Urutan mengikuti urutan akun.
 */
export function brandGroups(accounts) {
  const map = new Map();
  const other = { key: "_other", brand: null, icon: null, items: [] };
  for (const a of accounts) {
    const p = parseIcon(a.icon);
    if (p?.type === "brand") {
      if (!map.has(p.brand.id)) map.set(p.brand.id, { key: p.brand.id, brand: p.brand, icon: a.icon, items: [] });
      map.get(p.brand.id).items.push(a);
    } else {
      other.items.push(a);
    }
  }
  const out = [...map.values()];
  if (other.items.length) out.push(other);
  return out;
}

/** Semua grup lintas-jenis, berurutan. Tiap entri: { gid, kind, group } */
export function walletGroups(accounts) {
  const order = [...KIND_ORDER, ...Object.keys(ACCOUNT_KINDS).filter((k) => !KIND_ORDER.includes(k))];
  const res = [];
  for (const kind of order) {
    const items = accounts.filter((a) => kindOf(a) === kind);
    for (const g of brandGroups(items)) res.push({ gid: `${kind}~${g.key}`, kind, group: g });
  }
  return res;
}

export const groupId = (kind, key) => `${kind}~${key}`;

/** Cari satu grup dari gid "kind~key" */
export function findGroup(accounts, gid) {
  return walletGroups(accounts).find((x) => x.gid === gid) || null;
}
