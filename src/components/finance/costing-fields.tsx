"use client";
import { Input } from "@/components/ui/input";
import { money, quantity } from "@/lib/number-format";
export function CostField({
  label,
  value,
  onChange,
  placeholder,
  integer = false,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  placeholder?: string;
  integer?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className="grid min-w-0 content-start gap-1 text-sm font-medium text-brand">
      {label}
      <Input
        className="h-11 min-w-0 bg-white tabular-nums"
        inputMode={integer ? "numeric" : "decimal"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={24}
        disabled={disabled}
      />
    </label>
  );
}
export function Stat({
  label,
  value,
  highlight = false,
  percent = false,
}: {
  label: string;
  value: string | null;
  highlight?: boolean;
  percent?: boolean;
}) {
  return (
    <div
      className={
        "min-w-0 rounded-[9px] p-3 " +
        (highlight ? "bg-brand text-white" : "bg-slate-50 text-brand")
      }
    >
      <dt className={"text-xs " + (highlight ? "text-white/80" : "text-muted")}>
        {label}
      </dt>
      <dd className="mt-1 break-words text-lg font-bold tabular-nums">
        {percent && value !== null ? quantity(value) + " %" : money(value)}
      </dd>
    </div>
  );
}
