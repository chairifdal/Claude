"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Impor sekarang terpusat di satu halaman: /impor (deteksi otomatis e-statement / riwayat transaksi)
export default function RedirectToImport() {
  const router = useRouter();
  useEffect(() => { router.replace("/impor"); }, [router]);
  return null;
}
