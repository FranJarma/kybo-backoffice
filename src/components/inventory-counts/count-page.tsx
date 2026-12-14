"use client";

import Link from "next/link";
import { useState } from "react";
import { ClipboardList, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import type {
  CountCaptureDTO,
  CountSchedule,
} from "@/modules/inventory-counts/types";
import { CountForm } from "./count-form";
import { CountHistory, type CountCorrectionRequest } from "./count-history";
import {
  captureIdentity,
  countDateLabel,
  type CountCaptureActions,
} from "./capture-state";

export type CountPageProps = {
  actorId: string;
  branchId: string;
  branchName: string;
  timeZone: string;
  canReview: boolean;
  capture: CountCaptureDTO | null;
  history: CountCaptureDTO[];
  schedule: CountSchedule;
  actions: CountCaptureActions;
  loading?: boolean;
  error?: string | null;
  starting?: boolean;
  onStartControl: () => void;
  onCaptureChange?: (capture: CountCaptureDTO) => void;
  onRequestCorrection?: (input: CountCorrectionRequest) => Promise<void>;
};

export function CountPage(props: CountPageProps) {
  return (
    <CountPageContent
      key={captureIdentity(props.actorId, props.branchId)}
      {...props}
    />
  );
}

function CountPageContent(props: CountPageProps) {
  const [tab, setTab] = useState("capture");
  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-6 text-brand">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
            Control de Inventario Diario
          </h1>
          <p className="mt-2 text-sm text-muted">
            {props.branchName}
            {props.capture
              ? ` · ${countDateLabel(props.capture.openingDate)}`
              : props.schedule.openingDate
                ? ` · ${countDateLabel(props.schedule.openingDate)}`
                : ""}
          </p>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            Contá los insumos de cada ubicación y registrá la cantidad física
            que encontrás.
          </p>
        </div>
        {props.canReview && (
          <nav
            aria-label="Administración del control"
            className="flex flex-wrap gap-3"
          >
            <Button asChild variant="outline">
              <Link
                href="/operations/inventory-control/reviews"
                prefetch={false}
              >
                Revisión privada
              </Link>
            </Button>
            <Button asChild variant="ghost">
              <Link
                href="/operations/inventory-control/settings"
                prefetch={false}
              >
                Configurar control
              </Link>
            </Button>
          </nav>
        )}
      </header>
      {props.error && (
        <p
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
        >
          {props.error}
        </p>
      )}
      <Tabs.Root value={tab} onValueChange={setTab} className="space-y-5">
        <Tabs.List aria-label="Control de inventario">
          <Tabs.Trigger value="capture">
            <ClipboardList className="size-4" aria-hidden="true" />
            Planilla de hoy
          </Tabs.Trigger>
          <Tabs.Trigger value="history">
            <History className="size-4" aria-hidden="true" />
            Mis declaraciones
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="capture">
          {props.loading ? (
            <p
              role="status"
              className="rounded-xl border border-line bg-white p-6 text-sm text-muted"
            >
              Cargando el control de esta sucursal…
            </p>
          ) : props.capture ? (
            <CountForm
              identityKey={captureIdentity(props.actorId, props.branchId)}
              capture={props.capture}
              actions={props.actions}
              onCaptureChange={props.onCaptureChange}
            />
          ) : (
            <section className="rounded-xl border border-line bg-white p-6">
              <h2 className="text-lg font-bold">
                {props.schedule.state === "disabled"
                  ? "El control está desactivado"
                  : props.schedule.state === "inactive" ||
                      props.schedule.state === "closed"
                    ? "No hay una apertura pendiente"
                    : "Prepará el control de apertura"}
              </h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
                {props.schedule.state === "disabled"
                  ? "Administración puede configurar la jornada y las ubicaciones de esta sucursal."
                  : props.schedule.state === "inactive" ||
                      props.schedule.state === "closed"
                    ? "Podés consultar tus declaraciones anteriores."
                    : "La planilla incluirá los insumos y las ubicaciones de la jornada. Las cantidades empiezan vacías."}
              </p>
              {(props.schedule.state === "pending" ||
                props.schedule.state === "overdue") && (
                <Button
                  type="button"
                  size="lg"
                  className="mt-4"
                  disabled={props.starting}
                  onClick={props.onStartControl}
                >
                  {props.starting
                    ? "Preparando planilla…"
                    : "Iniciar control de apertura"}
                </Button>
              )}
            </section>
          )}
        </Tabs.Content>
        <Tabs.Content value="history">
          <CountHistory
            captures={props.history}
            timeZone={props.timeZone}
            onRequestCorrection={props.onRequestCorrection}
          />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
