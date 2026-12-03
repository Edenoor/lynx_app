// src/Presentation/views/picker/PickerLookupScreen.tsx
// «Consultar»: escaneás un paquete y la tarjeta dice a qué estantería le toca
// ir, en cuál está y si su ubicación es dudosa (sin coordenadas, polígono y
// código postal en estanterías distintas). Consultar no recibe ni registra
// nada, así que se puede escanear las veces que haga falta.
// Si el paquete está fuera de lugar y el usuario puede recibir, la tarjeta
// ofrece «Mover a <la que le toca>»: se confirma escaneando esa estantería
// (con o sin tocar antes el botón; si escanea otra, se avisa y no se mueve).
// Es lo único que registra algo.
// Escaneo continuo, como la recepción: la cámara queda lista para el próximo.

import React, { useCallback, useContext, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useIsFocused } from "@react-navigation/native";

import AppTheme from "../../theme/AppTheme";
import { QrScanner } from "../../components/QrScanner";
import { SafeScreen } from "../../components/SafeScreen";
import type { PickerStackParamList } from "../../navigator/PickerStackNavigator";
import type { OutcomeView } from "./pickerOutcome";
import { OutcomeCard } from "./PickerScanScreen";
import {
  checkDestination,
  moveTarget,
  MoveTarget,
  presentLookup,
  presentLookupError,
  presentMoved,
  presentMoveError,
  SHELF_WITHOUT_PACKAGE,
} from "./lookupView";
import {
  fetchShelvesWithTimeout,
  isShelfQr,
  loadErrorMessage,
  lookupPackage,
  matchShelfQr,
  moveToShelfById,
  Shelf,
  WarehouseApiError,
} from "./warehouseApi";
import { PickerHeader, warehouseLabel } from "./pickerUi";
import { signalScan } from "../../config/ScanSound";
import { UserContext } from "../../context/UserContext";
import { hasPermission, PERMISSION } from "../../navigator/appArea";

type Props = NativeStackScreenProps<PickerStackParamList, "PickerLookupScreen">;

const failureOf = (e: unknown) => (e instanceof WarehouseApiError ? { status: e.status, message: loadErrorMessage(e) } : null);

export default function PickerLookupScreen({ navigation, route }: Props) {
  const focused = useIsFocused();
  const { user } = useContext(UserContext);
  const canMove = hasPermission(user, PERMISSION.RECIBIR);
  const [processing, setProcessing] = useState(false);
  const [view, setView] = useState<OutcomeView | null>(null);
  // Movimiento ofrecido por la última consulta; waiting: se tocó el botón y se
  // muestra «escaneá la estantería». Escanear la estantería confirma igual.
  const [target, setTarget] = useState<MoveTarget | null>(null);
  const [waiting, setWaiting] = useState(false);
  // Estanterías del depósito: se piden al primer movimiento (con tiempo límite)
  // y se guardan solo si vino alguna.
  const shelvesRef = useRef<Shelf[] | null>(null);
  const warehouse = warehouseLabel(route.params.warehouseId);

  const confirmMove = useCallback(async (raw: string, t: MoveTarget) => {
    try {
      if (!shelvesRef.current) {
        const list = (await fetchShelvesWithTimeout()).shelves ?? [];
        if (list.length) shelvesRef.current = list;
      }
    } catch (e) {
      setView(presentMoveError(t, failureOf(e)));
      signalScan("error");
      return;
    }
    const check = checkDestination(matchShelfQr(shelvesRef.current ?? [], raw), t);
    if (check.kind !== "move") {
      setView(check.view);
      signalScan("error");
      return;
    }
    try {
      setView(presentMoved(t, await moveToShelfById(t.deliveryId, check.shelfId)));
      setTarget(null);
      setWaiting(false);
      signalScan("success");
    } catch (e) {
      // El paquete sigue esperando: se puede volver a escanear la estantería.
      setView(presentMoveError(t, failureOf(e)));
      signalScan("error");
    }
  }, []);

  const onScan = useCallback(async (raw: string) => {
    setProcessing(true);
    try {
      if (isShelfQr(raw)) {
        // Escanear la estantería que le toca es la confirmación natural.
        if (target) await confirmMove(raw, target);
        else {
          setView(SHELF_WITHOUT_PACKAGE);
          signalScan("error");
        }
        return;
      }
      // Cualquier otra lectura es una consulta nueva (y cancela el movimiento).
      setWaiting(false);
      try {
        const result = await lookupPackage(raw);
        const shown = presentLookup(result);
        setView(shown);
        setTarget(moveTarget(result, canMove));
        // Verde si la consulta salió; vibra distinto si hay algo que mirar.
        signalScan("success", shown.warnings.length > 0);
      } catch (e) {
        setView(presentLookupError(failureOf(e)));
        setTarget(null);
        signalScan("error");
      }
    } finally {
      setProcessing(false);
    }
  }, [target, canMove, confirmMove]);

  return (
    <SafeScreen>
      <PickerHeader title="Consultar paquete" subtitle={`${warehouse} · solo consulta, no registra nada`} onBack={() => navigation.goBack()} />

      <View style={styles.camera}>
        <QrScanner active={focused} onScan={onScan} />
      </View>

      <View style={styles.panel}>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.panelContent} keyboardShouldPersistTaps="handled">
          {processing ? (
            <Text style={styles.hint}>{target ? "Procesando…" : "Consultando…"}</Text>
          ) : view ? (
            <OutcomeCard view={view} />
          ) : (
            <Text style={styles.hint}>Escaneá la etiqueta del paquete para ver a qué estantería va.</Text>
          )}
          {!processing && target && !waiting ? (
            <Pressable
              style={styles.move}
              onPress={() => setWaiting(true)}
              accessibilityRole="button"
              accessibilityLabel={`Mover a ${target.shelfCode}`}
            >
              <Text style={styles.moveText}>Mover a {target.shelfCode}</Text>
            </Pressable>
          ) : null}
          {!processing && target && !waiting ? (
            <Text style={styles.orScan}>o escaneá directamente la estantería {target.shelfCode}</Text>
          ) : null}
          {!processing && target && waiting ? (
            <View style={styles.waiting}>
              <Text style={styles.waitingText}>Escaneá la estantería {target.shelfCode} para confirmar.</Text>
              <Pressable
                onPress={() => {
                  setWaiting(false);
                  setTarget(null);
                }}
                hitSlop={10}
                accessibilityRole="button"
              >
                <Text style={styles.cancel}>Cancelar</Text>
              </Pressable>
            </View>
          ) : null}
        </ScrollView>
      </View>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  // Igual que la recepción: la tarjeta no pasa del 45% de la pantalla.
  camera: { flex: 1, minHeight: 180 },
  panel: { maxHeight: "45%", backgroundColor: AppTheme.surfaces.screen },
  scroll: { flexGrow: 0 },
  panelContent: { padding: AppTheme.spacing.md, gap: 8 },
  hint: { color: AppTheme.text.secondary, fontSize: 15, textAlign: "center", marginVertical: 16 },
  move: {
    backgroundColor: AppTheme.colors.primary,
    borderRadius: AppTheme.radius.md,
    paddingVertical: 14,
    alignItems: "center",
  },
  moveText: { color: AppTheme.text.onPrimary, fontSize: 16, fontWeight: "700" },
  waiting: { alignItems: "center", gap: 6, paddingVertical: 4 },
  waitingText: { color: AppTheme.colors.warning, fontSize: 14, fontWeight: "700", textAlign: "center" },
  cancel: { color: AppTheme.text.accent, fontSize: 14, fontWeight: "600" },
  orScan: { color: AppTheme.text.secondary, fontSize: 13, textAlign: "center" },
});
