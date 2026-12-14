import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { CountPage } from "../../src/components/inventory-counts/count-page";
import { ReviewDetail } from "../../src/components/inventory-counts/review-detail";
import {
  CountClientError,
  type CountCaptureActions,
} from "../../src/components/inventory-counts/capture-state";
import { reviewViewFromDTO } from "../../src/components/inventory-counts/review-model";
import type {
  CountCaptureDTO,
  CountReviewDTO,
} from "../../src/modules/inventory-counts/types";

const endpoint = "/__count-fixture";
async function request<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(endpoint + path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new CountClientError("offline");
  }
  const result = await response.json();
  if (!response.ok)
    throw new CountClientError(
      response.status === 409
        ? "conflict"
        : response.status === 403
          ? "forbidden"
          : response.status === 400
            ? "validation"
            : "unavailable",
      result.invalidEntryIds ?? [],
    );
  return result;
}

const actions: CountCaptureActions = {
  startEntry: (input) => request("/start", input),
  saveEntry: (input) => request("/save", input),
  saveDeclaration: (input) => request("/declaration", input),
  revalidate: (input) => request("/revalidate", input),
  submit: (input) => request("/submit", input),
};

function Fixture() {
  const [capture, setCapture] = useState<CountCaptureDTO | null>(null);
  const [history, setHistory] = useState<CountCaptureDTO[]>([]);
  const [review, setReview] = useState<CountReviewDTO | null>(null);
  const [actorId, setActorId] = useState("manager-fixture");
  const [role, setRole] = useState("manager");
  const [branchId, setBranchId] = useState("branch-fixture");
  const [mode, setMode] = useState("capture");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void request<{
      capture: CountCaptureDTO;
      history: CountCaptureDTO[];
      role: string;
      review: CountReviewDTO | null;
      mode: string;
    }>("/initial")
      .then((data) => {
        if (!active) return;
        setCapture(data.capture);
        setHistory(data.history);
        setRole(data.role);
        setActorId(`${data.role}-fixture`);
        setBranchId(data.capture.branchId);
        setReview(data.review);
        setMode(data.mode);
      })
      .catch(() => setError("No pudimos cargar el control."));
    const context = (event: Event) => {
      const data = (
        event as CustomEvent<{
          actorId: string;
          role: string;
          branchId: string;
          capture: CountCaptureDTO;
        }>
      ).detail;
      setCapture(data.capture);
      setHistory([]);
      setActorId(data.actorId);
      setRole(data.role);
      setBranchId(data.branchId);
      setReview(null);
      setMode("capture");
    };
    window.addEventListener("fixture-count-context", context);
    return () => {
      active = false;
      window.removeEventListener("fixture-count-context", context);
    };
  }, []);
  if (!capture) return <p role="status">{error || "Cargando fixture…"}</p>;
  if (mode === "review" && role === "admin" && review)
    return (
      <ReviewDetail
        identityKey={`${actorId}:${branchId}`}
        review={reviewViewFromDTO(review, capture)}
        timeZone="America/Argentina/Buenos_Aires"
        assignees={[{ id: "manager-fixture", name: "María de prueba" }]}
        actions={{
          recordReview: (input) => request("/review", input),
          requestRecount: (input) => request("/recount", input),
        }}
      />
    );
  return (
    <CountPage
      actorId={actorId}
      branchId={branchId}
      branchName={branchId.endsWith("4") ? "Sucursal Norte" : "Sucursal Centro"}
      timeZone="America/Argentina/Buenos_Aires"
      canReview={role === "admin"}
      capture={capture}
      history={history}
      schedule={{
        openingDate: capture.openingDate,
        state: "pending",
        required: false,
        mode: "monitor",
        opensAt: null,
        deadlineAt: null,
        endsAt: null,
      }}
      actions={actions}
      onStartControl={() => {}}
      onCaptureChange={(next) => {
        setCapture(next);
        if (next.status === "submitted") setHistory([next]);
      }}
      onRequestCorrection={(input) => request("/correction", input)}
    />
  );
}

const root = document.createElement("main");
root.style.padding = "16px";
document.body.appendChild(root);
createRoot(root).render(<Fixture />);
