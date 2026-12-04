import { requirePageActor as requireActor } from "@/modules/branches/page-context";
import { SalesManager } from "@/components/sales/sales-manager";
import localFont from "next/font/local";
import "@/components/sales/pos.css";

const barlow = localFont({
  src: [
    {
      path: "../../../../public/fonts/barlow-regular.ttf",
      weight: "400",
      style: "normal",
    },
    {
      path: "../../../../public/fonts/barlow-medium.ttf",
      weight: "500",
      style: "normal",
    },
    {
      path: "../../../../public/fonts/barlow-semibold.ttf",
      weight: "600",
      style: "normal",
    },
    {
      path: "../../../../public/fonts/barlow-bold.ttf",
      weight: "700",
      style: "normal",
    },
  ],
  variable: "--font-pos",
  display: "swap",
});
export default async function SalesPage() {
  const actor = await requireActor();
  return (
    <SalesManager
      key={actor.branchId}
      actorId={actor.id}
      branchId={actor.branchId!}
      role={actor.role}
      accountKind={actor.accountKind}
      fontClassName={`${barlow.variable} ${barlow.className}`}
      timeZone={actor.timeZone}
    />
  );
}
