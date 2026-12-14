"use client";

import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { SearchCombobox } from "@/components/ui/search-combobox";

export function OwnerSelect({
  id,
  label,
  value,
  options,
  onChange,
  disabled = false,
  required = false,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  options: { id: string; name: string; description?: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
}) {
  return (
    <div className="space-y-2 [&_button]:min-h-11 [&_button]:min-w-11 [&_input]:pr-20">
      <Label htmlFor={id} required={required}>
        {label}
      </Label>
      <SearchCombobox
        id={id}
        label={label}
        value={value}
        selectedLabel={
          options.find((option) => option.id === value)?.name ?? ""
        }
        options={options}
        onChange={onChange}
        onSearch={() => {}}
        disabled={disabled}
        required={required}
        inputClassName="h-12 bg-white"
        placeholder={placeholder ?? "Buscá y seleccioná"}
      />
    </div>
  );
}

export function OwnerText({
  id,
  label,
  value,
  onChange,
  disabled = false,
  required = true,
  evidence = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  evidence?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} required={required} optional={!required}>
        {label}
      </Label>
      <textarea
        id={id}
        rows={3}
        className="w-full rounded-[9px] border border-line bg-white p-3 text-sm text-brand focus-visible:outline-2 focus-visible:outline-blue"
        maxLength={evidence ? 4000 : 2000}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export function OwnerSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <details className="rounded-xl border border-line bg-white p-4 sm:p-5">
      <summary className="flex min-h-11 cursor-pointer items-center font-bold text-brand focus-visible:outline-2 focus-visible:outline-blue">
        {title}
      </summary>
      <div className="mt-4 space-y-4 border-t border-line pt-4">{children}</div>
    </details>
  );
}
