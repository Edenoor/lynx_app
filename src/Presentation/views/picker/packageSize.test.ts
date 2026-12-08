// Pruebas de packageSize.ts: a qué paquete se le ofrece marcar el tamaño y
// con cuál arranca. El repo no tiene Jest: se compila y se corre con node.
//   npx tsc --outDir /tmp/package-size --module commonjs --target es2020 --strict --skipLibCheck --jsx react-native \
//     src/Presentation/views/picker/packageSize.test.ts
//   node /tmp/package-size/packageSize.test.js

import { sizeTarget } from "./packageSize";
import type { ReceiveStatus, ScanOutcome } from "./pickerScan";
import type { ReceiveResult } from "./warehouseApi";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FALLA"} ${name}${ok ? "" : ` → ${JSON.stringify(got)} (esperaba ${JSON.stringify(want)})`}`);
};

const result = (size?: unknown): ReceiveResult => ({
  delivery: { id: 7, tracking: "1", store: null, receiver: null, direccion: null, postal_code: null, tipo_envio: null, is_turbo: false, size: size as any },
  shelf: null,
  ops: { from: "COLLECTED", to: "SHELVED", transitions: ["SHELVED"], already_here: false },
  alerts: [],
});
const received = (status: ReceiveStatus, size?: unknown): ScanOutcome => ({ kind: "received", status, result: result(size) });

eq("recién recibido, servidor sin el dato: chico", sizeTarget(received("received")), { deliveryId: 7, size: "CHICO" });
eq("recién recibido, sin marcar: chico", sizeTarget(received("received", null)), { deliveryId: 7, size: "CHICO" });
eq("ya estaba en planta: el tamaño que tenía", sizeTarget(received("alreadyHere", "GRANDE")), { deliveryId: 7, size: "GRANDE" });
eq("un valor que la app no conoce: chico", sizeTarget(received("received", "GIGANTE")), { deliveryId: 7, size: "CHICO" });
eq("cerrado: no se ofrece", sizeTarget(received("closed")), null);
eq("en recorrido: no se ofrece", sizeTarget(received("inRoute")), null);
eq("sin respuesta: no se ofrece", sizeTarget({ kind: "unknown", message: "x" }), null);
eq("sin lectura: no se ofrece", sizeTarget(null), null);

if (failed) { console.log(`\n${failed} pruebas fallaron`); process.exit(1); }
console.log("\nTodas las pruebas pasaron");
