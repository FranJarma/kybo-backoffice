"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import {
  Camera,
  CameraOff,
  Info,
  Download,
  Expand,
  FileUp,
  LoaderCircle,
  LockKeyhole,
  PenLine,
  ScanLine,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Pick = (file: File) => void;

// Native capture keeps the phone's focus, flash, crop and retake controls.
// A separate input lets the user pick a saved image on the same device.
export function InvoiceActions({
  pick,
  manual,
  disabled = false,
}: {
  pick: Pick;
  manual?: () => void;
  disabled?: boolean;
}) {
  const camera = useRef<HTMLInputElement>(null),
    upload = useRef<HTMLInputElement>(null);
  const [live, setLive] = useState(false);
  function choose(e: ChangeEvent<HTMLInputElement>) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (file) pick(file);
  }
  return (
    <>
      <input
        hidden
        type="file"
        accept="image/*"
        capture="environment"
        ref={camera}
        onChange={choose}
        aria-label="Cámara del dispositivo"
        disabled={disabled}
      />
      <input
        hidden
        type="file"
        accept="image/jpeg,image/png,image/webp"
        ref={upload}
        onChange={choose}
        aria-label="Archivo del comprobante"
        disabled={disabled}
      />
      <div
        className={cn(
          "grid min-w-0 grid-cols-2 gap-2",
          manual && "sm:flex sm:flex-wrap sm:items-center",
        )}
      >
        <Button
          type="button"
          variant={manual ? "default" : "outline"}
          disabled={disabled}
          className="min-w-0 px-2 has-[>svg]:px-2 sm:has-[>svg]:px-4"
          onClick={() => {
            if (
              window.matchMedia("(pointer: coarse)").matches ||
              (navigator.maxTouchPoints > 0 &&
                !navigator.mediaDevices?.getUserMedia)
            )
              camera.current?.click();
            else setLive(true);
          }}
        >
          <Camera aria-hidden="true" />
          Sacar foto
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          className="min-w-0 px-2 has-[>svg]:px-2 sm:has-[>svg]:px-4"
          onClick={() => upload.current?.click()}
        >
          <FileUp aria-hidden="true" />
          Subir archivo
        </Button>
        {manual && (
          <Button
            type="button"
            className="col-span-2"
            disabled={disabled}
            variant="ghost"
            onClick={manual}
          >
            <PenLine aria-hidden="true" />
            Carga manual
          </Button>
        )}
      </div>
      {live && (
        <DesktopCamera
          close={() => setLive(false)}
          pick={(file) => {
            setLive(false);
            pick(file);
          }}
          upload={() => {
            setLive(false);
            upload.current?.click();
          }}
        />
      )}
    </>
  );
}

type CameraProps = { close: () => void; pick: Pick; upload: () => void };
function DesktopCamera(props: CameraProps) {
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) props.close();
      }}
    >
      <DialogContent className="gap-4 p-4 text-brand sm:max-w-2xl sm:p-6">
        <CameraPreview {...props} />
      </DialogContent>
    </Dialog>
  );
}
// Mount the video and the media stream in the same portal lifecycle.
function CameraPreview({ close, pick, upload }: CameraProps) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState(""),
    [ready, setReady] = useState(false),
    [taking, setTaking] = useState(false);
  useEffect(() => {
    let closed = false,
      stream: MediaStream | undefined;
    const player = video.current!;
    const stop = (s?: MediaStream) => s?.getTracks().forEach((t) => t.stop());
    const leave = () => {
      if (document.hidden) {
        closed = true;
        stop(stream);
        setError(
          "La cámara se cerró al salir de la pestaña. Volvé a abrirla para sacar la foto.",
        );
      }
    };
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error();
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          },
        });
        if (closed) {
          stop(stream);
          return;
        }
        player.srcObject = stream;
        stream.getVideoTracks()[0]?.addEventListener("ended", () => {
          if (!closed)
            setError(
              "Se desconectó la cámara. Podés subir el archivo o volver a abrirla.",
            );
        });
        await player.play();
      } catch (e) {
        stop(stream);
        if (closed) return;
        setError(
          e instanceof DOMException && e.name === "NotAllowedError"
            ? "El navegador bloqueó la cámara. Habilitá el permiso del sitio o subí una imagen."
            : "No pudimos abrir la cámara. Comprobá que esté conectada y libre, o subí una imagen.",
        );
      }
    }
    document.addEventListener("visibilitychange", leave);
    void start();
    return () => {
      closed = true;
      stop(stream);
      player.srcObject = null;
      document.removeEventListener("visibilitychange", leave);
    };
  }, []);
  function take() {
    const v = video.current;
    if (!v || !v.videoWidth || !v.videoHeight || taking) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setError("No pudimos preparar la foto. Subí una imagen.");
      return;
    }
    setTaking(true);
    ctx.drawImage(v, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!v.isConnected) return;
        setTaking(false);
        if (!blob) {
          setError("No pudimos capturar la foto. Volvé a intentarlo.");
          return;
        }
        pick(new File([blob], "comprobante.jpg", { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.96,
    );
  }
  return (
    <>
      <DialogHeader className="pr-10 text-left">
        <DialogTitle>Sacar foto del comprobante</DialogTitle>
        <DialogDescription>
          Encuadrá el ticket completo. Revisá que se lean la fecha y el total.
        </DialogDescription>
      </DialogHeader>
      <div
        className={cn(
          "relative grid min-h-40 place-items-center overflow-hidden rounded-lg",
          error ? "bg-surface" : "bg-brand",
        )}
      >
        <video
          ref={video}
          muted
          playsInline
          autoPlay
          onPlaying={() => setReady(true)}
          className={cn(
            "max-h-[54dvh] w-full object-contain",
            error && "hidden",
          )}
          aria-label="Vista previa de cámara"
        />
        {error ? (
          <p
            role="alert"
            className="grid max-w-sm justify-items-center gap-3 p-4 text-center text-sm"
          >
            <CameraOff />
            {error}
          </p>
        ) : !ready ? (
          <p
            role="status"
            className="absolute p-4 text-center text-sm text-white"
          >
            Esperando acceso a la cámara…
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={close}>
          Cancelar
        </Button>
        {error ? (
          <Button type="button" onClick={upload}>
            <FileUp />
            Subir archivo
          </Button>
        ) : (
          <Button type="button" onClick={take} disabled={!ready || taking}>
            <Camera />
            Capturar foto
          </Button>
        )}
      </div>
    </>
  );
}
export function DropArea({
  pick,
  children,
  className,
}: {
  pick: Pick;
  children: ReactNode;
  className?: string;
}) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={cn(
        className,
        over && "bg-secondary outline-2 -outline-offset-2 outline-blue",
      )}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!(
          e.relatedTarget instanceof Node &&
          e.currentTarget.contains(e.relatedTarget)
        ))
          setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files[0];
        if (file) pick(file);
      }}
    >
      {children}
    </div>
  );
}

export function InvoicePhoto({
  url,
  text,
  reading,
  message,
  pick,
  clear,
  skip,
  review,
}: {
  url: string;
  text: string;
  reading: boolean;
  message: string;
  pick: Pick;
  clear: () => void;
  skip: () => void;
  review: boolean;
}) {
  const [zoom, setZoom] = useState(false);
  return (
    <aside
      className="min-w-0 space-y-2 lg:space-y-3 border-b border-line bg-surface p-4 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:border-r lg:border-b-0 lg:p-5"
      aria-label="Imagen del comprobante"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold text-brand">
          {url ? "Foto del comprobante" : "Adjuntar imagen"}
          {!url && <span className="font-medium text-muted"> · Opcional</span>}
        </h3>
        {url && !reading && !review && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-my-2 text-muted hover:bg-red-50 hover:text-red-800"
            aria-label="Quitar foto y conservar datos"
            title="Quitar foto y conservar datos"
            onClick={clear}
          >
            <Trash2 />
          </Button>
        )}
      </div>
      {url ? (
        <div>
          <button
            type="button"
            aria-label="Ampliar comprobante"
            className="group relative grid w-full place-items-center overflow-hidden rounded-[9px] border border-input bg-white focus-visible:outline-2 focus-visible:outline-blue"
            onClick={() => setZoom(true)}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- Only a local data URL until confirmation. */}
            <img
              alt="Comprobante para contrastar con la carga"
              className="h-28 w-full object-contain lg:h-[clamp(12rem,39dvh,31rem)]"
              src={url}
            />
            <span className="absolute right-2 bottom-2 flex items-center gap-1.5 rounded-md bg-brand/90 px-3 py-2 text-xs font-bold text-white group-hover:bg-brand">
              <Expand size={15} />
              Ampliar
            </span>
          </button>
          <Dialog open={zoom} onOpenChange={setZoom}>
            <DialogContent
              className="flex max-h-[94dvh] flex-col gap-2 p-3 sm:max-w-4xl"
              showCloseButton={false}
            >
              <DialogHeader className="flex-row items-center justify-between text-left">
                <DialogTitle>Comprobante</DialogTitle>
                <DialogDescription className="sr-only">
                  Imagen para comparar con los datos de la factura.
                </DialogDescription>
                <div className="flex gap-2">
                  <Button variant="outline" size="icon" asChild>
                    <a
                      href={url}
                      download="comprobante.jpg"
                      aria-label="Descargar comprobante"
                    >
                      <Download />
                    </a>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    type="button"
                    aria-label="Cerrar imagen"
                    onClick={() => setZoom(false)}
                  >
                    <X />
                  </Button>
                </div>
              </DialogHeader>
              <div className="overflow-auto overscroll-contain rounded-md bg-surface">
                {/* eslint-disable-next-line @next/next/no-img-element -- Local preview. */}
                <img
                  src={url}
                  className="mx-auto max-w-full"
                  alt="Comprobante ampliado"
                />
              </div>
            </DialogContent>
          </Dialog>
        </div>
      ) : (
        !reading && (
          <DropArea
            pick={pick}
            className="hidden min-h-52 flex-col items-center justify-center gap-3 rounded-[10px] border border-dashed border-slate-300 bg-white p-5 text-center lg:flex"
          >
            <ScanLine className="size-10 text-blue" strokeWidth={1.5} />
            <div>
              <p className="font-bold">Arrastrá el comprobante acá</p>
              <p className="mt-1 text-xs text-muted">
                JPG, PNG o WebP de hasta 16 MB
              </p>
            </div>
          </DropArea>
        )
      )}
      {reading ? (
        <div role="status">
          <p className="flex items-center gap-2 text-sm font-semibold text-blue">
            <LoaderCircle className="size-4 motion-safe:animate-spin" />
            {url ? "Leyendo comprobante…" : "Preparando imagen…"}
          </p>
          {url && (
            <Button
              variant="link"
              type="button"
              className="px-0"
              onClick={skip}
            >
              Omitir lectura y completar a mano
            </Button>
          )}
        </div>
      ) : (
        message && (
          <div
            role="status"
            className="flex items-start gap-2 text-sm leading-5 text-ink"
          >
            <Info
              className="mt-0.5 size-4 shrink-0 text-blue"
              aria-hidden="true"
            />
            {message}
          </div>
        )
      )}
      {!review && !reading && <InvoiceActions pick={pick} />}
      {!review && !url && !reading && (
        <p className="text-xs text-muted lg:hidden">
          JPG, PNG o WebP de hasta 16 MB
        </p>
      )}
      {text && (
        <details>
          <summary className="cursor-pointer py-1 font-semibold text-blue">
            Ver texto reconocido
          </summary>
          <pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap break-words font-sans text-xs">
            {text}
          </pre>
        </details>
      )}
      {!review && (
        <p
          className={cn(
            "items-start gap-2 text-xs leading-5 text-muted",
            url ? "flex" : "hidden lg:flex",
          )}
        >
          <LockKeyhole className="mt-0.5 size-4 shrink-0" />
          Lectura en tu dispositivo. Solo los administradores de la sucursal
          verán la foto guardada. Evitá datos de tarjeta.
        </p>
      )}
    </aside>
  );
}
