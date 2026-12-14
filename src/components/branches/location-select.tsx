"use client";
import { Select } from "@/components/ui/select";
import { useErrorFeedback } from "@/components/ui/use-error-feedback";
import { OperationAlert } from "@/components/ui/operation-alert";
import { FieldCaption } from "@/components/ui/field-caption";
import { useEffect, useId, useState } from "react";
import { getJson } from "@/components/inventory/shared";
export function LocationSelect({
  value,
  onChange,
  disabled = false,
  label = "Ubicación",
  className = "space-y-2",
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}) {
  const id = useId();
  const [locations, setLocations] = useState<{ id: string; name: string }[]>(
    [],
  );
  const [error, setError, errorAttempt] = useErrorFeedback();
  useEffect(() => {
    let live = true;
    getJson<{ locations: typeof locations }>("/api/branches/current")
      .then((data) => {
        if (live) setLocations(data.locations);
      })
      .catch(() => {
        if (live)
          setError("Seleccioná una sucursal para cargar sus ubicaciones.");
      });
    return () => {
      live = false;
    };
  }, [setError]);
  return (
    <div className={className}>
      <label htmlFor={id} className="text-sm font-semibold">
        <FieldCaption required>{label}</FieldCaption>
      </label>
      <Select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        required
        className="w-full rounded-lg border bg-white px-3 py-2"
      >
        <option value="">Elegí una ubicación</option>
        {locations.map((location) => (
          <option key={location.id} value={location.id}>
            {location.name}
          </option>
        ))}
      </Select>
      {error && (
        <OperationAlert
          eventKey={errorAttempt}
          tone="error"
          title="No pudimos completar la operación"
          message={error}
        />
      )}
    </div>
  );
}
