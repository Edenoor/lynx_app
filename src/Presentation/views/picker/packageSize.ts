// src/Presentation/views/picker/packageSize.ts
// Tamaño del paquete en la recepción: cuatro opciones, «Chico» marcado si
// nadie eligió otra cosa. El Picker solo toca cuando el paquete no es chico.

import type { ScanOutcome } from "./pickerScan";
import type { PackageSize } from "./warehouseApi";

export const PACKAGE_SIZE_OPTIONS: { value: PackageSize; label: string }[] = [
  { value: "CHICO", label: "Chico" },
  { value: "MEDIANO", label: "Mediano" },
  { value: "GRANDE", label: "Grande" },
  { value: "EXTRA_GRANDE", label: "Extra grande" },
];

const VALUES = new Set<string>(PACKAGE_SIZE_OPTIONS.map((o) => o.value));

// A qué paquete se le puede marcar el tamaño: al que quedó en planta con
// esta lectura (recién recibido o ya estanteado acá). Un envío cerrado, en
// recorrido o un error no ofrecen tamaño.
export function sizeTarget(outcome: ScanOutcome | null): { deliveryId: number; size: PackageSize } | null {
  if (!outcome || outcome.kind !== "received") return null;
  if (outcome.status !== "received" && outcome.status !== "alreadyHere") return null;
  const d = outcome.result.delivery;
  const marked = typeof d.size === "string" && VALUES.has(d.size) ? (d.size as PackageSize) : null;
  return { deliveryId: d.id, size: marked ?? "CHICO" };
}
