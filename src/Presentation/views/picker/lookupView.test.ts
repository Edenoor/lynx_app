// Pruebas de lookupView.ts: la tarjeta de «Consultar». El repo no tiene Jest:
// se compila y se corre con node.
//   npx tsc --outDir /tmp/lookup-view --module commonjs --target es2020 --strict --skipLibCheck --jsx react-native \
//     src/Presentation/views/picker/lookupView.test.ts
//   node /tmp/lookup-view/Presentation/views/picker/lookupView.test.js

import { checkDestination, moveTarget, presentLookup, presentLookupError, presentMoved, presentMoveError, SHELF_WITHOUT_PACKAGE } from "./lookupView";
import type { LookupResult, Shelf } from "./warehouseApi";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FALLA"} ${name}${ok ? "" : ` → ${JSON.stringify(got)} (esperaba ${JSON.stringify(want)})`}`);
};

const CBM = { id: 156, code: "LOG-CBM", name: "CBM", unclassified: false };
const AURA = { id: 157, code: "LOG-AURA", name: "Aura", unclassified: false };
const res = (over: Partial<LookupResult> = {}): LookupResult => ({
  delivery: {
    id: 811916, tracking: "45000000001", lynx_code: "LP000000001", store: "Tienda", receiver: "Ana",
    address: "Calle 123", locality: "Pacheco", postal_code: "1617", ops_status: "SHELVED", has_coords: true,
  },
  expected_shelf: { ...CBM, matched_by: "polygon" },
  by_postal_code: CBM,
  current_shelf: { ...CBM, warehouse_id: 1 },
  warnings: [],
  ...over,
});

// Todo en orden.
const ok = presentLookup(res());
eq("en su estantería: título", ok.title, "Está en LOG-CBM, donde le toca");
eq("en su estantería: estantería grande", ok.shelf, "Le toca LOG-CBM");
eq("en su estantería: verde y sin avisos", [ok.tone, ok.warnings], ["success", []]);
eq("líneas", ok.lines, ["45000000001 · Tienda", "La decide el polígono de la dirección.", "Ana · Calle 123 · Pacheco · CP 1617"]);

// Fuera de lugar + cruce polígono/CP: el título dice dónde está; el cruce va como aviso.
const mal = presentLookup(res({
  expected_shelf: { ...AURA, matched_by: "polygon" },
  warnings: [
    { code: "MISPLACED", level: "warning", text: "Está en LOG-CBM y le toca LOG-AURA: se corrige con «Mover de estantería»." },
    { code: "POLYGON_CP_MISMATCH", level: "warning", text: "Por la ubicación va a LOG-AURA, pero por el código postal iría a LOG-CBM: revisá la dirección." },
  ],
}));
eq("fuera de lugar: título", mal.title, "Está en LOG-CBM: no le toca ahí");
eq("fuera de lugar: le toca", mal.shelf, "Le toca LOG-AURA");
eq("fuera de lugar: los dos avisos", mal.warnings.length, 2);

// Sin estantería, sin coordenadas: por CP.
const sinEst = presentLookup(res({
  current_shelf: null,
  delivery: { ...res().delivery, ops_status: "ARRIVED_WAREHOUSE", has_coords: false },
  expected_shelf: { ...AURA, matched_by: "postal_code" },
  warnings: [
    { code: "NOT_SHELVED", level: "info", text: "Llegó a planta pero no está en ninguna estantería." },
    { code: "NO_COORDS", level: "warning", text: "No tiene coordenadas: se ubica solo por código postal." },
  ],
}));
eq("sin estantería: título", sinEst.title, "Llegó a planta, sin estantería");
eq("sin estantería: decide el CP", sinEst.lines[1], "La decide el código postal (1617).");
eq("sin estantería: aviso de coordenadas", sinEst.warnings, ["No tiene coordenadas: se ubica solo por código postal."]);

// Fuera de planta, con un aviso informativo que no está en el título.
const fuera = presentLookup(res({
  current_shelf: null,
  delivery: { ...res().delivery, ops_status: "OUT_FOR_DELIVERY" },
  expected_shelf: { ...CBM, matched_by: "postal_code" },
  warnings: [
    { code: "NOT_IN_PLANT", level: "info", text: "No está en planta (estado: OUT_FOR_DELIVERY)." },
    { code: "NO_POLYGON", level: "info", text: "La ubicación no cae en ningún polígono: se ubica por código postal." },
  ],
}));
eq("fuera de planta: título con estado", fuera.title.startsWith("No está en planta ("), true);
eq("fuera de planta: el informativo va como línea", fuera.lines[fuera.lines.length - 1], "La ubicación no cae en ningún polígono: se ubica por código postal.");
eq("fuera de planta: sin avisos amarillos", fuera.warnings, []);

// Sin clasificar.
const sc = presentLookup(res({ expected_shelf: { id: 1, code: "SIN-CLAS", name: null, unclassified: true, matched_by: null }, current_shelf: null, delivery: { ...res().delivery, ops_status: "COLLECTED" } }));
eq("sin clasificar: decide", sc.lines[1], "Ninguna estantería le corresponde.");

// Errores.
const err = (status: number, message: string) => presentLookupError({ status, message });
eq("404: no está en Lynx", err(404, "El envío 4500 no está en Lynx").title, "El envío no está en Lynx");
eq("400: etiqueta, con el texto del servidor", [err(400, "Eso es el QR de una estantería, no de un paquete").title, err(400, "Eso es el QR de una estantería, no de un paquete").lines[0]], ["No reconocemos esta etiqueta", "Eso es el QR de una estantería, no de un paquete"]);
eq("409 (LightData sin activar): etiqueta", err(409, "La lectura de etiquetas de LightData no está activada").title, "No reconocemos esta etiqueta");
eq("403", err(403, "Tu usuario no tiene permiso para esto: pedíselo a quien administra los usuarios.").title, "Tu usuario no puede consultar");
eq("401", err(401, "token vencido").title, "Tu sesión expiró");
eq("500", err(500, "Error en el depósito").title, "Error del servidor: no se pudo consultar");
eq("sin red: rojo y se puede repetir", [presentLookupError(null).tone, presentLookupError(null).title], ["error", "Sin respuesta del servidor"]);

// ---------- Mover desde la tarjeta ----------
const misplaced = res({
  expected_shelf: { ...AURA, matched_by: "polygon" },
  warnings: [{ code: "MISPLACED", level: "warning", text: "Está en LOG-CBM y le toca LOG-AURA." }],
});
const t = moveTarget(misplaced, true);
eq("mover: se ofrece si está fuera de lugar y puede recibir", t, { deliveryId: 811916, tracking: "45000000001", from: "LOG-CBM", shelfId: 157, shelfCode: "LOG-AURA" });
eq("mover: sin permiso no se ofrece", moveTarget(misplaced, false), null);
eq("mover: en su estantería no se ofrece", moveTarget(res(), true), null);
eq("mover: sin estantería actual no se ofrece", moveTarget(res({ current_shelf: null, warnings: [{ code: "NOT_SHELVED", level: "info", text: "x" }] }), true), null);
eq("mover: fuera de planta no se ofrece", moveTarget(res({ expected_shelf: { ...AURA, matched_by: "polygon" }, delivery: { ...res().delivery, ops_status: "OUT_FOR_DELIVERY" }, warnings: [{ code: "NOT_IN_PLANT", level: "info", text: "x" }] }), true), null);

const shelf = (id: number, code: string) => ({ id, code, name: null, active: true, unclassified: false } as unknown as Shelf);
const tt = t!;
eq("destino: la que le toca → mover por id", checkDestination({ kind: "shelf", shelf: shelf(157, "LOG-AURA") }, tt), { kind: "move", shelfId: 157 });
const wrong = checkDestination({ kind: "shelf", shelf: shelf(156, "LOG-CBM") }, tt);
eq("destino: otra estantería → no mueve y avisa", [wrong.kind, wrong.kind === "wrong" ? wrong.view.title : ""], ["wrong", "Escaneaste LOG-CBM: no lo muevo"]);
const unk = checkDestination({ kind: "unknown" }, tt);
eq("destino: de otro depósito → no mueve", [unk.kind, unk.kind === "unknown" ? unk.view.title : ""], ["unknown", "Esa estantería no es de este depósito"]);
const bad = checkDestination({ kind: "not_shelf" }, tt);
eq("destino: QR de estantería ilegible → rojo, no mueve", [bad.kind, bad.kind === "bad" ? bad.view.tone : "", bad.kind === "bad" ? bad.view.title : ""], ["bad", "error", "No se pudo leer el QR de la estantería"]);

const moved = presentMoved(tt, { from: "LOG-CBM", shelf: { id: 157, code: "LOG-AURA", name: null } });
eq("movido: verde, título y de dónde venía", [moved.tone, moved.title, moved.lines[0]], ["success", "Movido a LOG-AURA", "45000000001 · antes en LOG-CBM"]);
eq("mover sin respuesta: se puede repetir", presentMoveError(tt, null).title, "No sabemos si se movió");
eq("mover 409: texto del servidor", presentMoveError(tt, { status: 409, message: "El envío está bajo custodia de otro Warehouse" }).lines[0], "El envío está bajo custodia de otro Warehouse");
eq("mover 403", presentMoveError(tt, { status: 403, message: "sin permiso" }).title, "Tu usuario no puede mover paquetes");

// Correcciones de la auditoría del 3-dic.
eq("fuera de lugar: amarillo", mal.tone, "duplicate");
eq("fuera de planta: amarillo", fuera.tone, "duplicate");
eq("mover: no ofrece mandarlo a «Sin clasificar»", moveTarget(res({
  expected_shelf: { id: 1, code: "SIN-CLAS", name: null, unclassified: true, matched_by: null },
  warnings: [{ code: "MISPLACED", level: "warning", text: "x" }],
}), true), null);
eq("400 sin depósito: lo dice", err(400, "No tenés un depósito asignado: pedile a quien administra los usuarios que te asigne uno").title, "Tu usuario no tiene un depósito activo");
eq("400 de etiqueta sigue siendo etiqueta", err(400, "El código no se pudo leer").title, "No reconocemos esta etiqueta");
eq("estantería sin paquete: rojo", [SHELF_WITHOUT_PACKAGE.tone, SHELF_WITHOUT_PACKAGE.title], ["error", "Eso es una estantería"]);

if (failed) { console.log(`\n${failed} FALLAS`); process.exit(1); }
console.log("\nTodo OK");
