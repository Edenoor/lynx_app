// src/Presentation/views/picker/lookupView.ts
// Tarjeta de «Consultar»: a qué estantería le toca ir el paquete, en cuál está
// y qué tiene de raro su ubicación. Usa la misma tarjeta que la recepción
// (OutcomeView); separado de la pantalla para probar los textos con node.

import { OPS_LABEL } from "../driver/routes/stopView";
import type { OutcomeView } from "./pickerOutcome";
import type { LookupResult, MoveResult, ShelfQrMatch } from "./warehouseApi";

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
  // Verde solo si está todo en orden; amarillo si hay algo que mirar
  // (fuera de lugar, ubicación dudosa) o si no está en planta.
  const outOfPlant = r.warnings.some((w) => w.code === "NOT_IN_PLANT");
  return {
    tone: problems.length || outOfPlant ? "duplicate" : "success",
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
  // El servidor usa 400 también para «sin depósito asignado / inactivo»;
  // como en la recepción (errorCategory), el texto es lo único que lo distingue.
  if (status === 400 && /dep[oó]sito|warehouse/i.test(message)) return { ...base, title: "Tu usuario no tiene un depósito activo", lines: [message] };
  if (status === 404) return { ...base, title: "El envío no está en Lynx", lines: [message] };
  if (status === 400 || status === 409 || status === 422) return { ...base, title: "No reconocemos esta etiqueta", lines: [message] };
  return { ...base, title: "Error del servidor: no se pudo consultar", lines: [message] };
}

// ---------- Mover desde la tarjeta ----------
// Si el paquete está en una estantería que no le toca, la tarjeta ofrece
// «Mover a <la que le toca>». Para confirmar, se escanea la estantería de
// destino: si es otra, se avisa y no se mueve. Es lo único de «Consultar»
// que registra algo, y solo con el permiso de recepción (el mismo que pide
// el servidor para mover).

export type MoveTarget = { deliveryId: number; tracking: string | null; from: string; shelfId: number; shelfCode: string };

export function moveTarget(r: LookupResult, canMove: boolean): MoveTarget | null {
  if (!canMove || !r.current_shelf) return null;
  // Sacarlo de una estantería real para mandarlo a «Sin clasificar» no es una
  // corrección: eso lo decide alguien mirando el paquete, no la tarjeta.
  if (r.expected_shelf.unclassified) return null;
  if (!r.warnings.some((w) => w.code === "MISPLACED")) return null;
  return {
    deliveryId: r.delivery.id,
    tracking: r.delivery.tracking ?? r.delivery.lynx_code,
    from: r.current_shelf.code,
    shelfId: r.expected_shelf.id,
    shelfCode: r.expected_shelf.code,
  };
}

// Qué hacer con un QR de estantería (prefijo LYNX:SHELF:) cuando hay un
// movimiento ofrecido; escanear la estantería es la confirmación:
// - move: es la estantería que le toca; se mueve por id.
// - wrong: es otra estantería del depósito; no se mueve.
// - unknown: QR de estantería que no es de este depósito (o no existe).
// - bad: tiene el prefijo pero no se puede leer el código.
export type DestinationCheck =
  | { kind: "move"; shelfId: number }
  | { kind: "wrong"; view: OutcomeView }
  | { kind: "unknown"; view: OutcomeView }
  | { kind: "bad"; view: OutcomeView };

export function checkDestination(match: ShelfQrMatch, target: MoveTarget): DestinationCheck {
  const base = { shelf: `Le toca ${target.shelfCode}`, warnings: [], raw: null, tone: "duplicate" as const };
  if (match.kind === "not_shelf") {
    return { kind: "bad", view: { ...base, tone: "error", title: "No se pudo leer el QR de la estantería", lines: [`Volvé a escanear la estantería ${target.shelfCode}.`] } };
  }
  if (match.kind === "unknown") {
    return { kind: "unknown", view: { ...base, title: "Esa estantería no es de este depósito", lines: [`Escaneá la estantería ${target.shelfCode}.`] } };
  }
  if (match.shelf.id === target.shelfId) return { kind: "move", shelfId: match.shelf.id };
  return {
    kind: "wrong",
    view: { ...base, title: `Escaneaste ${match.shelf.code}: no lo muevo`, lines: [`A este paquete le toca ${target.shelfCode}. Escaneá esa estantería.`] },
  };
}

export function presentMoved(target: MoveTarget, result: MoveResult): OutcomeView {
  return {
    tone: "success",
    title: `Movido a ${result.shelf.code}`,
    shelf: result.shelf.code,
    lines: [joined(target.tracking, `antes en ${result.from ?? target.from}`)],
    warnings: [],
    raw: null,
  };
}

// Error al mover: sin respuesta (null) o el texto del servidor (custodia,
// estado o permiso). Repetir es seguro: mover a la misma estantería no
// cambia nada.
export function presentMoveError(target: MoveTarget, failure: LookupFailure): OutcomeView {
  const base = { shelf: null, warnings: [], raw: null, tone: "error" as const };
  if (!failure) {
    return { ...base, title: "No sabemos si se movió", lines: [`Volvé a escanear la estantería ${target.shelfCode}: repetirlo no lo mueve dos veces.`] };
  }
  if (failure.status === 403) return { ...base, title: "Tu usuario no puede mover paquetes", lines: [failure.message] };
  return { ...base, title: "No se pudo mover", lines: [failure.message] };
}

// Un QR de estantería sin un paquete consultado antes (o con el paquete ya en
// su lugar): en «Consultar» se escanean paquetes.
export const SHELF_WITHOUT_PACKAGE: OutcomeView = {
  tone: "error",
  title: "Eso es una estantería",
  shelf: null,
  lines: ["Para consultar, escaneá la etiqueta de un paquete. Para mover uno, consultalo primero."],
  warnings: [],
  raw: null,
};
