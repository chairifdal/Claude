"use client";
import { Link2 } from "lucide-react";
import { useApp } from "@/lib/app-data";
import { firstName } from "@/lib/format";

/** Keterangan di layar pengaturan milik anggota yang mengikuti akun utama. Kosong bila mengatur sendiri. */
export default function FollowNote({ className = "" }) {
  const { mainProfile, t } = useApp();
  if (!mainProfile) return null;
  return (
    <p className={`flex items-start gap-3 rounded-[14px] bg-fill px-4 py-3 text-[14px] text-ink-soft ${className}`}>
      <Link2 className="mt-0.5 h-4 w-4 flex-none" /> {t("Mengikuti pengaturan {name}. Hanya {name} yang bisa mengubahnya.", { name: firstName(mainProfile) })}
    </p>
  );
}
