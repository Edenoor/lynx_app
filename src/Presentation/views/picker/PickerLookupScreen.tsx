// src/Presentation/views/picker/PickerLookupScreen.tsx
// «Consultar»: escaneás un paquete y la tarjeta dice a qué estantería le toca
// ir, en cuál está y si su ubicación es dudosa (sin coordenadas, polígono y
// código postal en estanterías distintas). Solo lectura: no recibe, no mueve y
// no registra nada, así que se puede escanear las veces que haga falta.
// Escaneo continuo, como la recepción: la cámara queda lista para el próximo.

import React, { useCallback, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useIsFocused } from "@react-navigation/native";

import AppTheme from "../../theme/AppTheme";
import { QrScanner } from "../../components/QrScanner";
import { SafeScreen } from "../../components/SafeScreen";
import type { PickerStackParamList } from "../../navigator/PickerStackNavigator";
import type { OutcomeView } from "./pickerOutcome";
import { OutcomeCard } from "./PickerScanScreen";
import { presentLookup, presentLookupError } from "./lookupView";
import { loadErrorMessage, lookupPackage, WarehouseApiError } from "./warehouseApi";
import { PickerHeader, warehouseLabel } from "./pickerUi";
import { signalScan } from "../../config/ScanSound";

type Props = NativeStackScreenProps<PickerStackParamList, "PickerLookupScreen">;

export default function PickerLookupScreen({ navigation, route }: Props) {
  const focused = useIsFocused();
  const [processing, setProcessing] = useState(false);
  const [view, setView] = useState<OutcomeView | null>(null);
  const warehouse = warehouseLabel(route.params.warehouseId);

  const onScan = useCallback(async (raw: string) => {
    setProcessing(true);
    try {
      const shown = presentLookup(await lookupPackage(raw));
      setView(shown);
      // Verde si la consulta salió; vibra distinto si hay algo que mirar.
      signalScan("success", shown.warnings.length > 0);
    } catch (e) {
      setView(presentLookupError(e instanceof WarehouseApiError ? { status: e.status, message: loadErrorMessage(e) } : null));
      signalScan("error");
    } finally {
      setProcessing(false);
    }
  }, []);

  return (
    <SafeScreen>
      <PickerHeader title="Consultar paquete" subtitle={`${warehouse} · solo consulta, no registra nada`} onBack={() => navigation.goBack()} />

      <View style={styles.camera}>
        <QrScanner active={focused} onScan={onScan} />
      </View>

      <View style={styles.panel}>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.panelContent}>
          {processing ? (
            <Text style={styles.hint}>Consultando…</Text>
          ) : view ? (
            <OutcomeCard view={view} />
          ) : (
            <Text style={styles.hint}>Escaneá la etiqueta del paquete para ver a qué estantería va.</Text>
          )}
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
});
