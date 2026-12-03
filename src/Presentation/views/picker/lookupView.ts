// src/Presentation/views/picker/lookupView.ts
// Tarjeta de «Consultar»: a qué estantería le toca ir el paquete, en cuál está
// y qué tiene de raro su ubicación. Usa la misma tarjeta que la recepción
// (OutcomeView); separado de la pantalla para probar los textos con node.

import { OPS_LABEL } from "../driver/routes/stopView";
import type { OutcomeView } from "./pickerOutcome";
import type { LookupResult } from "./warehouseApi";

// Avisos que ya dice el título de la tarjeta.
const IN_TITLE = new Set(["NOT_IN_PLANT", "NOT_SHELVED", "MISPLACED"]);

const joined = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

function title(r: LookupResult): string {
  const current = r.current_shelf;
  if (current) return current.id === r.expected_shelf.id ? `Está en ${current.code}, donde le toca` : `Está en ${current.code}: no le toca ahí`;
  if (r.warnings.some((w) => w.code === "NOT_SHELVED")) return "Llegó a planta, sin estantería";
  const status = r.delivery.ops_status;
  return `No está en planta (${status ? OPS_LABEL[status] ?? status : "sin estado"})`;
}

function decidedBy(r: LookupResult): string {
  const e = r.expected_shelf;
  if (e.matched_by === "polygon") return "La decide el polígono de la dirección.";
  if (e.matched_by === "postal_code") return `La decide el código postal${r.delivery.postal_code ? ` (${r.delivery.postal_code})` : ""}.`;
  return "Ninguna estantería le corresponde.";
}

export function presentLookup(r: LookupResult): OutcomeView {
  const d = r.delivery;
  const problems = r.warnings.filter((w) => w.level === "warning").map((w) => w.text);
  const notes = r.warnings.filter((w) => w.level === "info" && !IN_TITLE.has(w.code)).map((w) => w.text);
  return {
    tone: "success",
    title: title(r),
    shelf: `Le toca ${r.expected_shelf.code}`,
    lines: [
      joined(d.tracking ?? d.lynx_code, d.store),
      decidedBy(r),
      joined(d.receiver, d.address, d.locality, d.postal_code ? `CP ${d.postal_code}` : null),
      ...notes,
    ].filter(Boolean),
    warnings: problems,
    raw: null,
  };
}

// Un error de la consulta: status y texto del servidor (el texto ya pasado por
// loadErrorMessage, que explica la falta de permiso), o null si no hubo
// respuesta. Repetir es seguro: consultar no registra nada.
export type LookupFailure = { status: number; message: string } | null;

export function presentLookupError(failure: LookupFailure): OutcomeView {
  const base = { shelf: null, warnings: [], raw: null, tone: "error" as const };
  if (!failure) {
    return { ...base, title: "Sin respuesta del servidor", lines: ["Volvé a escanear el paquete: consultar no registra nada."] };
  }
  const { status, message } = failure;
  if (status === 401) return { ...base, title: "Tu sesión expiró", lines: [message] };
  if (status === 403) return { ...base, title: "Tu usuario no puede consultar", lines: [message] };
  if (status === 404) return { ...base, title: "El envío no está en Lynx", lines: [message] };
  if (status === 400 || status === 409 || status === 422) return { ...base, title: "No reconocemos esta etiqueta", lines: [message] };
  return { ...base, title: "Error del servidor: no se pudo consultar", lines: [message] };
}
