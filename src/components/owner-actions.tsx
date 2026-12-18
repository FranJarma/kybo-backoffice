"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Bell, CircleAlert } from "lucide-react";
import type { nextActions } from "@/modules/operations/owner-overview";

export function OwnerActions({
  items,
}: {
  items: ReturnType<typeof nextActions>;
}) {
  const [activated, setActivated] = useState(false);
  useEffect(() => {
    const handle = (event: Event) =>
      setActivated((event as CustomEvent<boolean>).detail);
    window.addEventListener("kybo:push-activated", handle);
    return () => window.removeEventListener("kybo:push-activated", handle);
  }, []);
  const pending = items.filter((i) => !activated || i.href !== "#avisos");
  if (!pending.length) return null;
  return (
    <section
      className="surface-panel p-4"
      aria-label="Pendientes de administración"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-brand">
          Pendientes de administración · {pending.length}
        </h2>
        <Link
          href="/finance/costing?view=fudo"
          className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-blue"
        >
          Analizar ventas de Fudo <ArrowRight size={16} />
        </Link>
      </div>
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {pending.map((item) => {
          const mobile = item.href === "#avisos";
          const style =
            "flex min-h-11 items-center justify-between gap-3 rounded-[9px] border p-3 text-left text-sm " +
            (item.urgent
              ? "border-red-200 bg-red-50 text-red-800 hover:border-red-400"
              : "border-line text-brand hover:border-blue");
          const body = (
            <>
              <span className="min-w-0">
                <span className="block font-semibold">{item.title}</span>
                <span
                  className={
                    "mt-1 block text-xs leading-relaxed " +
                    (item.urgent ? "text-red-800" : "text-muted")
                  }
                >
                  {item.hint}
                </span>
              </span>
              {mobile ? (
                <Bell size={18} className="shrink-0 text-blue" />
              ) : item.urgent ? (
                <CircleAlert size={18} className="shrink-0" />
              ) : (
                <ArrowRight size={16} className="shrink-0 text-blue" />
              )}
            </>
          );
          return mobile ? (
            <button
              key={item.title}
              className={style}
              type="button"
              onClick={() =>
                window.dispatchEvent(new Event("kybo:open-inventory-bell"))
              }
            >
              {body}
            </button>
          ) : (
            <Link key={item.title} href={item.href} className={style}>
              {body}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
