import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export type StockVerification = {
  checked: boolean;
  onChange: (checked: boolean) => void;
};

export function StockShortageNotice({
  message,
  onConfirm,
  verification,
  disabled,
}: {
  message: string;
  onConfirm?: () => void;
  verification?: StockVerification;
  disabled?: boolean;
}) {
  const [verified, setVerified] = useState(false);
  if (onConfirm || verification)
    return (
      <section className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
        <h3 role="alert" className="flex items-center gap-2 font-bold">
          <CircleAlert size={19} aria-hidden="true" />
          Falta stock en Kybo
        </h3>
        <ul className="max-h-40 list-disc space-y-1 overflow-y-auto pl-5">
          {message
            .split("\n")
            .slice(1)
            .map((line, index) => (
              <li className="break-words" key={index}>
                {line.replace(/^• /, "")}
              </li>
            ))}
        </ul>
        <p>
          Kybo sumará solo lo que falta para este pedido. El ajuste quedará a tu
          nombre y se pedirá un recuento en el próximo control.
        </p>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 font-semibold">
          <input
            className="size-5 shrink-0 accent-brand"
            type="checkbox"
            checked={verification?.checked ?? verified}
            onChange={(e) =>
              (verification?.onChange ?? setVerified)(e.target.checked)
            }
          />
          Verifiqué que tengo estos insumos libres para este pedido.
        </label>
        {onConfirm && (
          <Button
            type="button"
            className="min-h-11 w-full"
            disabled={disabled || !verified}
            onClick={onConfirm}
          >
            Confirmar venta con diferencia
          </Button>
        )}
      </section>
    );
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      <p role="alert" className="flex items-center gap-2 font-semibold">
        <CircleAlert size={20} aria-hidden="true" /> Falta stock para completar
        el pedido.
      </p>
      <details>
        <summary className="min-h-12 cursor-pointer content-center font-semibold underline underline-offset-4">
          Ver detalle de insumos faltantes
        </summary>
        <p className="whitespace-pre-line break-words">{message}</p>
      </details>
      <p>
        Volvé al pedido para ajustar las cantidades o revisar la reposición.
      </p>
    </div>
  );
}
