// src/Presentation/views/picker/PickerScanScreen.tsx
// Recepción y ubicación en planta, para escaneo continuo: cada lectura deja
// su resultado en la tarjeta de abajo y la cámara queda lista para la
// siguiente, sin diálogos que cerrar. Paquete → se recibe y se estantea según
// su CP; estantería → se mueve ahí el último paquete leído.
// Sin colecta elegida, si el paquete es de una colecta de hoy el servidor lo
// frena: la tarjeta ofrece ir a esa colecta (y lo recibe ahí) o «Recibir
// igual, sin colecta» con confirmación.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useIsFocused } from "@react-navigation/native";
import * as Clipboard from "expo-clipboard";

import AppTheme from "../../theme/AppTheme";
import { QrScanner } from "../../components/QrScanner";
import { SafeScreen } from "../../components/SafeScreen";
import type { PickerStackParamList } from "../../navigator/PickerStackNavigator";
import { PendingPackage, processScan, ScanOutcome } from "./pickerScan";
import { OutcomeTone, OutcomeView, presentOutcome } from "./pickerOutcome";
import { loadErrorMessage, fetchColectas, setPackageSize, type Colecta, type PackageSize, type PendingColecta } from "./warehouseApi";
import { PACKAGE_SIZE_OPTIONS, sizeTarget } from "./packageSize";
import { applyAttribution, findColecta } from "./colecta";
import { ColectaProgress } from "./ColectaProgress";
import { PickerHeader, warehouseLabel } from "./pickerUi";
import { signalScan } from "../../config/ScanSound";
import { todayIso } from "../driver/routes/routesApi";

type Props = NativeStackScreenProps<PickerStackParamList, "PickerScanScreen">;

const TONE_COLOR: Record<OutcomeTone, string> = {
  success: AppTheme.colors.success,
  duplicate: AppTheme.colors.warning,
  error: AppTheme.colors.danger,
};

// Una etiqueta rara puede traer un texto enorme: en pantalla se corta, al
// copiar va completo.
const RAW_PREVIEW_CHARS = 400;

export default function PickerScanScreen({ navigation, route }: Props) {
  const focused = useIsFocused();
  const [processing, setProcessing] = useState(false);
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);
  const [pending, setPending] = useState<PendingPackage | null>(null);
  const { warehouseId, target, colecta: chosen, autoQr } = route.params;
  const colectaRouteId = chosen?.routeId ?? null;
  const warehouse = warehouseLabel(warehouseId);
  const view = outcome ? presentOutcome(outcome, warehouse, !!chosen) : null;

  // Tamaño del paquete recién leído. Marcarlo no frena el escaneo: la cámara
  // sigue lista y el próximo paquete arranca otra vez en «Chico».
  const sizeFor = sizeTarget(outcome);
  const sizeDeliveryId = sizeFor?.deliveryId ?? null;
  const [size, setSize] = useState<PackageSize>("CHICO");
  const [sizeError, setSizeError] = useState<string | null>(null);
  const sizeRequest = useRef(0);
  useEffect(() => {
    sizeRequest.current += 1;
    setSize(sizeFor?.size ?? "CHICO");
    setSizeError(null);
    // Solo al cambiar de lectura: la respuesta de un paquete anterior no pisa al actual.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outcome]);
  const chooseSize = async (value: PackageSize) => {
    if (!sizeDeliveryId || value === size) return;
    const previous = size;
    const request = (sizeRequest.current += 1);
    setSize(value);
    setSizeError(null);
    try {
      await setPackageSize(sizeDeliveryId, value);
    } catch (e) {
      if (sizeRequest.current !== request) return;
      setSize(previous);
      setSizeError(`No se guardó el tamaño: ${loadErrorMessage(e)}`);
    }
  };

  // Con colecta: sus contadores, tal como los da el servidor al entrar, al
  // tocar «actualizar» y en la respuesta de cada escaneo.
  const [colecta, setColecta] = useState<Colecta | null>(null);
  const [colectaError, setColectaError] = useState<string | null>(null);
  const [colectaLoading, setColectaLoading] = useState(!!chosen);
  const chosenDate = chosen?.date ?? null;
  const loadColecta = useCallback(async () => {
    if (!colectaRouteId || !chosenDate) return;
    setColectaLoading(true);
    try {
      const found = findColecta(await fetchColectas(chosenDate), colectaRouteId);
      setColecta(found);
      setColectaError(found ? null : "la colecta ya no figura entre las del día");
    } catch (e) {
      setColectaError(loadErrorMessage(e));
    } finally {
      setColectaLoading(false);
    }
  }, [colectaRouteId, chosenDate]);
  useEffect(() => {
    loadColecta();
  }, [loadColecta]);

  // processScan no tira errores (los devuelve como resultado); el finally
  // garantiza igual que la pantalla no quede en "Procesando…".
  // recibirIgual: «Recibir igual, sin colecta» (no le pide al servidor que frene).
  const run = useCallback(
    async (raw: string, recibirIgual = false) => {
      setProcessing(true);
      try {
        const r = await processScan(raw, pending, colectaRouteId, !colectaRouteId && !recibirIgual);
        setOutcome(r.outcome);
        setPending(r.pending);
        if (colectaRouteId && r.outcome.kind === "received") {
          const attribution = r.outcome.result.colecta;
          setColecta((c) => (c ? applyAttribution(c, attribution) : c));
        }
        // Éxito si se recibió o se movió; duplicado (sin bip de error) si ya
        // estaba; cualquier otro resultado, error.
        const done = presentOutcome(r.outcome, warehouse, !!colectaRouteId);
        signalScan(done.tone, done.warnings.length > 0);
      } finally {
        setProcessing(false);
      }
    },
    [pending, warehouse, colectaRouteId],
  );
  const onScan = useCallback((raw: string) => run(raw), [run]);

  // Atajo desde el freno: la etiqueta se recibe en esta colecta al abrir. La
  // cámara arranca recién cuando termina, así no lee la misma etiqueta (que
  // sigue a la vista) y la manda dos veces. Después se relee la colecta para
  // que el contador no quede atrás si su lista llegó antes que la recepción.
  const autoDone = useRef(false);
  const [autoPending, setAutoPending] = useState(!!autoQr && !!colectaRouteId);
  useEffect(() => {
    if (!autoQr || !colectaRouteId || autoDone.current) return;
    autoDone.current = true;
    run(autoQr).finally(() => {
      setAutoPending(false);
      loadColecta();
    });
  }, [autoQr, colectaRouteId, run, loadColecta]);

  // Un solo toque abre la colecta; al volver, la tarjeta del freno ya no está
  // (el paquete se recibió allá) y el botón se puede usar de nuevo.
  const leaving = useRef(false);
  useEffect(() => {
    if (focused) leaving.current = false;
  }, [focused]);
  const goToColecta = (c: PendingColecta, raw: string) => {
    if (leaving.current) return;
    leaving.current = true;
    setOutcome(null);
    navigation.push("PickerScanScreen", {
      warehouseId,
      colecta: { routeId: c.route_id, date: todayIso(), name: c.name },
      autoQr: raw,
    });
  };

  const receiveAnyway = (raw: string) =>
    Alert.alert(
      "¿Recibir sin colecta?",
      "El paquete va a quedar en planta sin sumarse a ninguna colecta, y coordinación lo va a tener que asignar a mano.",
      [
        { text: "Cancelar", style: "cancel" },
        { text: "Recibir igual", style: "destructive", onPress: () => run(raw, true) },
      ],
    );

  return (
    <SafeScreen>
      <PickerHeader
        title={chosen ? `Colecta ${colecta?.name ?? chosen.name}` : "Recepción en planta"}
        subtitle={chosen ? `#${chosen.routeId} · ${warehouse}` : warehouse}
        onBack={() => navigation.goBack()}
      />
      {chosen ? (
        <ColectaProgress colecta={colecta} error={colectaError} loading={colectaLoading} onRefresh={loadColecta} />
      ) : null}
      {target ? (
        <Text style={styles.target}>
          Reubicando {target.tracking ?? "el paquete"}: escaneá el paquete y después la estantería {target.expectedShelf}.
        </Text>
      ) : null}

      <View style={styles.camera}>
        <QrScanner active={focused && !autoPending} onScan={onScan} />
      </View>

      <View style={styles.panel}>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.panelContent} keyboardShouldPersistTaps="handled">
          {processing ? (
            <Text style={styles.hint}>Procesando…</Text>
          ) : view ? (
            <OutcomeCard view={view} />
          ) : (
            <Text style={styles.hint}>Escaneá la etiqueta del paquete (Mercado Libre o Lynx).</Text>
          )}
          {!processing && outcome?.kind === "colectaPending" ? (
            <View style={styles.actions}>
              {outcome.colectas.map((c) => (
                <Pressable
                  key={c.route_stop_id}
                  style={styles.primary}
                  onPress={() => goToColecta(c, outcome.raw)}
                  accessibilityRole="button"
                >
                  <Text style={styles.primaryText}>Ir a la colecta {c.name}</Text>
                </Pressable>
              ))}
              <Pressable onPress={() => receiveAnyway(outcome.raw)} hitSlop={10} accessibilityRole="button">
                <Text style={styles.secondary}>Recibir igual, sin colecta</Text>
              </Pressable>
            </View>
          ) : null}
          {!processing && sizeFor ? (
            <View style={styles.sizeBox}>
              <Text style={styles.sizeLabel}>Tamaño</Text>
              <View style={styles.sizeRow}>
                {PACKAGE_SIZE_OPTIONS.map((o) => {
                  const on = o.value === size;
                  return (
                    <Pressable
                      key={o.value}
                      style={[styles.sizeOption, on ? styles.sizeOptionOn : null]}
                      onPress={() => chooseSize(o.value)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`Tamaño ${o.label}`}
                    >
                      <Text style={[styles.sizeText, on ? styles.sizeTextOn : null]}>{o.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {sizeError ? <Text style={styles.sizeError}>{sizeError}</Text> : null}
            </View>
          ) : null}
          {!processing && pending ? (
            <Text style={styles.next}>Para moverlo, escaneá la estantería. Si no, seguí con el próximo paquete.</Text>
          ) : null}
        </ScrollView>
      </View>
    </SafeScreen>
  );
}

// También la usa «Consultar» (PickerLookupScreen).
export function OutcomeCard({ view }: { view: OutcomeView }) {
  const color = TONE_COLOR[view.tone];
  return (
    <View style={[styles.card, { borderColor: color }]}>
      {view.shelf ? <Text style={[styles.shelf, { color }]}>→ {view.shelf}</Text> : null}
      <Text style={[styles.cardTitle, { color }]}>{view.title}</Text>
      {view.lines.map((line, i) => (
        <Text key={`l${i}`} style={i === 0 ? styles.body : styles.meta}>{line}</Text>
      ))}
      {view.warnings.map((w, i) => (
        <Text key={`w${i}`} style={[styles.meta, { color: AppTheme.colors.warning }]}>⚠ {w}</Text>
      ))}
      {view.raw !== null ? <RawContent raw={view.raw} /> : null}
    </View>
  );
}

// Lo que leyó la cámara, para identificar formatos de etiqueta que el
// servidor no reconoce. Solo en memoria: no se guarda ni se registra.
function RawContent({ raw }: { raw: string }) {
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => setCopy("idle"), [raw]);

  const onCopy = async () => {
    try {
      await Clipboard.setStringAsync(raw);
      setCopy("done");
    } catch {
      setCopy("failed");
    }
  };

  const preview = raw.length > RAW_PREVIEW_CHARS ? `${raw.slice(0, RAW_PREVIEW_CHARS)}… (${raw.length} caracteres)` : raw;
  return (
    <View style={styles.raw}>
      <Text style={styles.rawLabel}>Contenido leído</Text>
      <Text style={styles.rawText} selectable>{preview}</Text>
      <Pressable style={styles.copy} onPress={onCopy} hitSlop={8}>
        <Text style={styles.copyText}>
          {copy === "done" ? "Copiado" : copy === "failed" ? "No se pudo copiar" : "Copiar contenido"}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  target: { color: AppTheme.colors.warning, fontSize: 13, fontWeight: "600", paddingHorizontal: AppTheme.spacing.md, paddingBottom: 10 },
  // La cámara se queda con lo que sobra; la tarjeta nunca pasa del 45% de la
  // pantalla y, si trae mucho texto, se desplaza adentro.
  camera: { flex: 1, minHeight: 180 },
  panel: { maxHeight: "45%", backgroundColor: AppTheme.surfaces.screen },
  scroll: { flexGrow: 0 },
  panelContent: { padding: AppTheme.spacing.md, gap: 8 },
  hint: { color: AppTheme.text.secondary, fontSize: 15, textAlign: "center", marginVertical: 16 },
  next: { color: AppTheme.text.accent, fontSize: 13, textAlign: "center" },
  actions: { gap: 10, alignItems: "stretch" },
  primary: { backgroundColor: AppTheme.colors.primary, borderRadius: AppTheme.radius.md, paddingVertical: 14, alignItems: "center" },
  primaryText: { color: AppTheme.text.onPrimary, fontSize: 16, fontWeight: "700" },
  secondary: { color: AppTheme.text.accent, fontSize: 14, fontWeight: "600", textAlign: "center", paddingVertical: 4 },
  sizeBox: { gap: 6 },
  sizeLabel: { color: AppTheme.text.muted, fontSize: 11, fontWeight: "700", textTransform: "uppercase" },
  sizeRow: { flexDirection: "row", gap: 6 },
  sizeOption: { flex: 1, minHeight: 48, paddingHorizontal: 4, borderRadius: AppTheme.radius.md, borderWidth: 1, borderColor: AppTheme.text.accent, alignItems: "center", justifyContent: "center" },
  sizeOptionOn: { backgroundColor: AppTheme.colors.primary, borderColor: AppTheme.colors.primary },
  sizeText: { color: AppTheme.text.accent, fontSize: 13, fontWeight: "700", textAlign: "center" },
  sizeTextOn: { color: AppTheme.text.onPrimary },
  sizeError: { color: AppTheme.colors.danger, fontSize: 13 },
  card: { borderWidth: 2, borderRadius: AppTheme.radius.lg, padding: AppTheme.spacing.md, gap: 4, backgroundColor: AppTheme.surfaces.card },
  cardTitle: { fontSize: 17, fontWeight: "800" },
  shelf: { fontSize: 30, fontWeight: "800" },
  body: { color: AppTheme.text.primary, fontSize: 15, fontWeight: "600" },
  meta: { color: AppTheme.text.secondary, fontSize: 13 },
  raw: { marginTop: 6, padding: 10, gap: 6, borderRadius: AppTheme.radius.md, backgroundColor: AppTheme.surfaces.input },
  rawLabel: { color: AppTheme.text.muted, fontSize: 11, fontWeight: "700", textTransform: "uppercase" },
  rawText: { color: AppTheme.text.primary, fontSize: 12, fontFamily: "monospace" },
  copy: { alignSelf: "flex-start", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: AppTheme.text.accent },
  copyText: { color: AppTheme.text.accent, fontSize: 13, fontWeight: "700" },
});
