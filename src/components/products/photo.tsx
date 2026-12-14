"use client";
import Image from "next/image";
import { useState } from "react";
import { ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldCaption } from "@/components/ui/field-caption";
import { OperationAlert } from "@/components/ui/operation-alert";
import { useErrorFeedback } from "@/components/ui/use-error-feedback";
import type { PhotoVariant } from "@/modules/media/photo-variants";
export function ProductPhoto({
  id,
  src,
  name,
  variant = "thumbnail",
  sizes,
}: {
  id?: string | null;
  src?: string | null;
  name: string;
  variant?: Exclude<PhotoVariant, "original">;
  sizes?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const imageSrc = src ?? (id ? `/api/media/${id}?size=${variant}` : null);
  return (
    <span className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl bg-slate-50 text-muted">
      {imageSrc && failed !== imageSrc ? (
        <Image
          unoptimized={!src}
          src={imageSrc}
          alt={name}
          fill
          sizes={sizes ?? (variant === "preview" ? "128px" : "64px")}
          className="object-cover"
          onError={() => setFailed(imageSrc)}
        />
      ) : (
        <ImageIcon size={28} aria-label="Sin foto" />
      )}
    </span>
  );
}
export function PhotoEditor({
  value,
  onChange,
  onBusy,
  disabled,
  category,
  automaticPhotoSrc,
  automaticImageAssetId,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  onBusy: (busy: boolean) => void;
  disabled: boolean;
  category?: boolean;
  automaticPhotoSrc?: string | null;
  automaticImageAssetId?: string | null;
}) {
  const [error, setError, errorAttempt] = useErrorFeedback();
  return (
    <fieldset
      className="space-y-5 rounded-xl border border-line p-5 sm:p-6"
      disabled={disabled}
    >
      <legend className="px-2 font-semibold text-brand">
        {category ? "Foto de la categoría" : "Foto principal"}
      </legend>
      <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center">
        <div className="w-28 shrink-0 sm:w-32">
          <ProductPhoto
            id={value ?? automaticImageAssetId}
            src={value ? undefined : automaticPhotoSrc}
            name={
              category
                ? "Vista previa de la categoría"
                : "Vista previa del producto"
            }
            variant="preview"
          />
        </div>
        <div className="min-w-0 w-full space-y-4">
          <label className="block text-sm font-semibold">
            <FieldCaption optional>
              {value ? "Reemplazar foto" : "Subir foto"}
            </FieldCaption>
            <input
              className="mt-2 block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-blue-50 file:p-2 file:text-brand"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setError("");
                if (
                  file.size > 4 * 1024 * 1024 ||
                  !["image/jpeg", "image/png", "image/webp"].includes(file.type)
                ) {
                  setError(
                    "Usá JPEG, PNG o WebP de hasta 4 MB. Si es HEIC, convertí la foto a JPEG.",
                  );
                  return;
                }
                onBusy(true);
                try {
                  const res = await fetch("/api/media", {
                    method: "POST",
                    headers: { "Content-Type": file.type },
                    body: file,
                  });
                  const data = await res.json();
                  if (!res.ok)
                    throw new Error(data.error ?? "No se pudo subir la foto.");
                  onChange(data.id);
                } catch (e) {
                  setError(
                    e instanceof Error
                      ? e.message
                      : "No se pudo subir la foto.",
                  );
                } finally {
                  onBusy(false);
                }
              }}
            />
          </label>
          <p className="text-xs text-muted">
            JPEG, PNG o WebP · hasta 4 MB. Guardá la ficha para confirmar el
            cambio.
          </p>
          {value && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onChange(null)}
            >
              {category ? "Usar foto automática" : "Quitar foto"}
            </Button>
          )}
        </div>
      </div>
      {disabled && (
        <p role="status" className="text-sm text-muted">
          Procesando…
        </p>
      )}
      <OperationAlert
        title="No pudimos subir la foto"
        message={error}
        eventKey={errorAttempt}
        tone="error"
      />
    </fieldset>
  );
}
