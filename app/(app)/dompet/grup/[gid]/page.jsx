"use client";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useMemo } from "react";
import { FileUp, Plus, ChevronRight, Wallet } from "lucide-react";
import { useApp } from "@/lib/app-data";
import { ACCOUNT_KINDS } from "@/lib/constants";
import { Money, PageHeader, Empty, BrandTile } from "@/components/ui";
import WalletTile from "@/components/WalletTile";
import { findGroup } from "@/lib/wallet-groups";

export default function WalletGroupPage() {
  const { gid } = useParams();
  const pathname = usePathname();
  const { accounts, openAccount, user, people, t } = useApp();
  const found = useMemo(() => findGroup(accounts, decodeURIComponent(gid)), [accounts, gid]);

  if (!found) {
    return (
      <div>
        <PageHeader title={t("Grup")} back="/dompet" />
        <Empty title={t("Grup tidak ditemukan")} text={t("Mungkin akunnya sudah dipindah atau diarsipkan.")}
          action={<Link href="/dompet" className="btn-primary h-11 text-[16px]">{t("Ke Dompet")}</Link>} />
      </div>
    );
  }

  const { group, kind } = found;
  const name = group.brand ? group.brand.name : t("Lainnya");
  const total = group.items.reduce((s, a) => s + a.balance, 0);
  const isJago = group.brand?.id === "jago";
  const KindIcon = ACCOUNT_KINDS[kind]?.icon || Wallet;

  return (
    <div>
      <PageHeader title={name} subtitle={`${t(ACCOUNT_KINDS[kind]?.label || "")} · ${t("{n} akun", { n: group.items.length })}`} back="/dompet"
        right={<button className="icon-btn" onClick={() => openAccount({})} aria-label={t("Akun / pocket baru")}><Plus className="h-5 w-5" strokeWidth={2.4} /></button>} />

      <div className="space-y-4">
        <div className="card flex items-center gap-3 p-4">
          {group.brand ? <BrandTile icon={group.icon} size={44} /> : (
            <span className="grid h-11 w-11 place-items-center rounded-[12px] bg-fill text-ink-soft"><KindIcon className="h-6 w-6" /></span>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-[14px] text-ink-soft">{t("Total saldo")}</p>
            <Money value={total} className="text-[22px] font-bold leading-tight" dots={6} />
          </div>
        </div>

        {isJago && (
          <Link href="/dompet/estatement" className="card flex w-full items-center gap-3 px-4 py-3 text-left active:bg-fill">
            <span className="grid h-[30px] w-[30px] place-items-center rounded-[8px] bg-[#FF9F0A] text-white"><FileUp className="h-[17px] w-[17px]" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[17px]">{t("Impor e-statement")}</span>
              <span className="block text-[13px] text-ink-soft">{t("E-statement bulanan Bank Jago, semua pocket sekaligus")}</span>
            </span>
            <ChevronRight className="h-5 w-5 flex-none text-ink-mute" />
          </Link>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {group.items.map((a) => <WalletTile key={a.id} account={a} from={pathname} />)}
        </div>

        <button onClick={() => openAccount({})}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-[18px] border-2 border-dashed border-control text-[15px] font-medium text-ink-soft active:scale-[.98]">
          <Plus className="h-5 w-5" /> {t("Akun / pocket baru")}
        </button>
      </div>
    </div>
  );
}
