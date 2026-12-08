// Pruebas de las pantallas Driver con el tema dinámico (Mi cuenta, Envíos,
// Recorridos, Alertas, Mi domicilio, Turbo, QR, escaneo y chat): las 18
// combinaciones, cambio en vivo sin perder estado, contraste de lo que se
// dibuja, radios, y que acciones, rutas y pedidos a la API sigan iguales.
// También lo de tema fijo: login, registro, recuperar, aviso de versión y
// onboarding en Light; visor de cámara oscuro; Seller/Picker con el de
// siempre; la transición entre lo público y Driver y la preferencia guardada.
// El repo no tiene Jest: se compila y se corre con node, desde la raíz:
//   npx tsc --outDir /tmp/driver-screens --module commonjs --target es2020 --strict --skipLibCheck \
//     src/Presentation/views/driver/driverScreens.theme.test.ts
//   node /tmp/driver-screens/driverScreens.theme.test.js
// Los archivos se transpilan al vuelo con el `typescript` del proyecto. Corren
// con un renderizador mínimo con hooks de verdad: cada componente guarda su
// estado, los setters vuelven a dibujar y los efectos corren después de cada
// render. Las pruebas buscan por texto y tocan botones; no siembran estados.
// La API, la navegación y lo nativo están simulados: nada sale del proceso.

export {};

const path = require("path");
const fs = require("fs");
const Module = require("module");

const APP = process.cwd();
const ts = require(path.join(APP, "node_modules", "typescript"));
const appRequire = Module.createRequire(path.join(APP, "package.json"));
const RealReact = appRequire("react");

// ---------- Renderizador mínimo con hooks ----------
type Slot = { v?: any; deps?: any[]; cleanup?: any; current?: any };
const instances = new Map<string, Slot[]>();
let hooks: Slot[] = [];
let hookIdx = 0;
let pending: (() => void)[] = [];
let dirty = false;
const contextOverride = new Map<any, any>();
const sameDeps = (a?: any[], b?: any[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
const slot = (): Slot => (hooks[hookIdx] ??= {}) && hooks[hookIdx++];

const FakeReact = {
  ...RealReact,
  useState: (init: any) => {
    const s = slot();
    if (!("v" in s)) s.v = typeof init === "function" ? init() : init;
    return [s.v, (x: any) => { const nv = typeof x === "function" ? x(s.v) : x; if (!Object.is(nv, s.v)) { s.v = nv; dirty = true; } }];
  },
  useEffect: (f: () => any, deps?: any[]) => {
    const s = slot();
    if (deps && sameDeps(s.deps, deps)) return;
    s.deps = deps;
    pending.push(() => { if (typeof s.cleanup === "function") s.cleanup(); s.cleanup = f(); });
  },
  useMemo: (f: () => any, deps?: any[]) => {
    const s = slot();
    if (!deps || !sameDeps(s.deps, deps)) { s.v = f(); s.deps = deps; }
    return s.v;
  },
  useCallback: (f: any, deps?: any[]) => FakeReact.useMemo(() => f, deps),
  useRef: (v: any) => { const s = slot(); if (!("current" in s)) s.current = v; return s; },
  useContext: (ctx: any) => (contextOverride.has(ctx) ? contextOverride.get(ctx) : ctx._currentValue),
};

// <Contexto.Provider value>: vale para lo que se dibuja adentro.
const CONTEXT_TYPES = [Symbol.for("react.context"), Symbol.for("react.provider")];

function draw(node: any, at: string): any {
  if (node === null || node === undefined || typeof node === "boolean") return null;
  if (Array.isArray(node)) return node.map((n, i) => draw(n, `${at}.${n?.key ?? i}`)).filter((x) => x !== null);
  if (typeof node !== "object") return String(node);
  if (node.type === RealReact.Fragment) return draw(node.props.children, at);
  if (node.type && CONTEXT_TYPES.includes(node.type.$$typeof)) {
    const ctx = node.type._context ?? node.type;
    const had = contextOverride.has(ctx);
    const prev = contextOverride.get(ctx);
    contextOverride.set(ctx, node.props.value);
    try {
      return draw(node.props.children, at);
    } finally {
      if (had) contextOverride.set(ctx, prev);
      else contextOverride.delete(ctx);
    }
  }
  // React.memo (las paradas del recorrido): se dibuja el componente de adentro.
  if (node.type?.$$typeof === Symbol.for("react.memo")) return draw({ ...node, type: node.type.type }, at);
  if (typeof node.type === "function") {
    const key = `${at}>${node.type.name}`;
    if (!instances.has(key)) instances.set(key, []);
    const [prevHooks, prevIdx] = [hooks, hookIdx];
    hooks = instances.get(key)!; hookIdx = 0;
    const out = node.type(node.props);
    [hooks, hookIdx] = [prevHooks, prevIdx];
    return draw(out, key);
  }
  const { children, ...props } = node.props ?? {};
  return { type: node.type, props, children: draw(children, `${at}>${node.type}`) };
}
const tick = () => new Promise((r) => setImmediate(r));
let rootEl: any;
// Remontar desmonta lo anterior: corren los cleanups (intervalos, suscripciones).
// Las cachés compartidas entre pantallas (trabajo del chofer, ofertas) se
// vacían en cada montaje, como al entrar con otra sesión.
let resetCaches = () => {};
async function mount(el: any) {
  for (const slots of instances.values()) for (const s of slots) if (typeof s.cleanup === "function") s.cleanup();
  resetCaches();
  instances.clear();
  preventers.clear();
  pending = [];
  rootEl = el;
  return settle();
}
async function settle() {
  let tree: any;
  for (let n = 0; n < 40; n++) {
    dirty = false;
    drawPass++;
    tree = draw(rootEl, "root");
    const run = pending; pending = [];
    run.forEach((f) => f());
    await tick(); await tick();
    if (!dirty && !pending.length) return tree;
  }
  throw new Error("el render no se estabiliza");
}

// ---------- Simulaciones ----------
// La barra cambia de sección con un reset del stack (navigator/driverTabs.ts):
// el stack simulado es [Inicio, otra pantalla] y se anota como «stackReset».
// routes: otro stack para «<<» del chat (vacío = el de siempre).
const HOME_ROUTE = { key: "home", name: "DriverScreen" };
const nav = {
  calls: [] as any[], routes: [] as { name: string }[], navigate: (...a: any[]) => nav.calls.push(["navigate", ...a]), goBack: () => nav.calls.push(["goBack"]), addListener: () => () => {},
  getParent: () => ({ reset: (a: any) => nav.calls.push(["reset", a]) }),
  getState: () => (nav.routes.length ? { index: nav.routes.length - 1, routes: nav.routes } : { index: 1, routes: [HOME_ROUTE, { key: "here", name: "Here" }] }),
  popTo: (...a: any[]) => nav.calls.push(["popTo", ...a]), replace: (...a: any[]) => nav.calls.push(["replace", ...a]),
  push: (...a: any[]) => nav.calls.push(["push", ...a]),
  reset: (s: any) => nav.calls.push(["stackReset", s]),
  dispatch: (a: any) => nav.calls.push(["dispatch", a]),
};
const tabNav = (screen: string) => ["stackReset", screen === "DriverScreen" ? { index: 0, routes: [HOME_ROUTE] } : { index: 1, routes: [HOME_ROUTE, { name: screen }] }];
// usePreventRemove (pendingWork.tsx): uno por componente, y cuenta lo que se
// dibujó en la última pasada (un formulario que se cerró ya no frena nada).
const preventers = new Map<any, { prevent: boolean; cb: (e: any) => void; pass: number }>();
let drawPass = 0;
const preventRemove = {
  get current() {
    const hit = [...preventers.values()].find((p) => p.pass === drawPass && p.prevent);
    return { prevent: !!hit, cb: hit?.cb ?? (() => {}) };
  },
};
const alerts: any[] = [];
// Sonidos de resultado del escáner, en orden.
const sounds: string[] = [];
const signals: string[] = [];
const lastNav = () => nav.calls[nav.calls.length - 1];
const api = { calls: [] as string[], replies: {} as Record<string, any>, bodies: [] as [string, any][] };
// Una respuesta armada que es un Error rechaza (sin red, sin respuesta a
// tiempo); una lista se consume de a una por pedido (la última se repite).
const reply = (method: string, p: string) => {
  api.calls.push(`${method} ${p}`);
  const key = Object.keys(api.replies).find((k) => `${method} ${p}`.startsWith(k));
  const armed = key ? api.replies[key] : { ok: true };
  const r = Array.isArray(armed) ? (armed.length > 1 ? armed.shift() : armed[0]) : armed;
  return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
};
const host = (name: string) => name;
// Esquema nativo: lo que se le pide a Appearance y lo que informa useColorScheme.
// Como en Android, fijar un esquema hace que useColorScheme informe el fijado,
// y soltarlo (null) no lo corrige hasta que llega el aviso del sistema.
const native = { calls: [] as (string | null)[], reported: "dark" as string | null };
const camera = { permission: { granted: true } as any, request: async () => ({ granted: false, canAskAgain: true }) as any };
// Subidas al Storage (uploadDriverDocument): nada sale a Firebase. `fail` hace fallar la próxima.
const uploads = { calls: [] as any[], fail: false, url: "" };
const RN = {
  StyleSheet: { create: (s: any) => s, hairlineWidth: 0.5, flatten: (s: any) => flat(s), absoluteFill: {}, absoluteFillObject: {} },
  View: "View", Text: "Text", ScrollView: "ScrollView", Pressable: "Pressable", TouchableOpacity: "TouchableOpacity",
  Image: "Image", ImageBackground: "ImageBackground", SafeAreaView: "SafeAreaView", ActivityIndicator: "ActivityIndicator",
  RefreshControl: "RefreshControl", TextInput: "TextInput", KeyboardAvoidingView: "KeyboardAvoidingView",
  Linking: { openSettings: () => {}, openURL: () => {} },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  ToastAndroid: { show: () => {}, LONG: 1 },
  Vibration: { vibrate: () => {} },
  Appearance: { setColorScheme: (s: string | null) => { native.calls.push(s ?? null); if (s) native.reported = s; } },
  useColorScheme: () => native.reported,
  Animated: {
    Value: class { constructor(public v: number) {} interpolate() { return 0; } },
    View: "Animated.View",
    loop: () => ({ start: () => {}, stop: () => {} }),
    sequence: () => ({}), parallel: () => ({}), timing: () => ({ start: (done?: () => void) => done?.() }), delay: () => ({}),
  },
  AccessibilityInfo: { isReduceMotionEnabled: async () => false, announceForAccessibility: (m: string) => { announced.push(m); } },
  Easing: { inOut: () => ({}), ease: {} },
  Modal: ({ visible, children }: any) => (visible ? RealReact.createElement("Modal", null, children) : null),
  // Como en React Native: el encabezado arriba y, sin datos, el vacío.
  FlatList: ({ data, renderItem, ListEmptyComponent, ListHeaderComponent, keyExtractor }: any) =>
    RealReact.createElement("FlatList", null, ListHeaderComponent ?? null, data.length
      ? data.map((item: any, index: number) => RealReact.createElement("Item", { key: keyExtractor ? keyExtractor(item, index) : index }, renderItem({ item, index })))
      : ListEmptyComponent),
  Alert: { alert: (...a: any[]) => alerts.push(a) },
  Platform: { OS: "android", select: (o: any) => o.android ?? o.default },
  Dimensions: { get: () => ({ width: 360, height: 800 }) },
  useWindowDimensions: () => ({ width: 360, height: 800 }),
  StatusBar: { currentHeight: 24 },
};
const envios: any = { list: [], currentDeliveries: [], loading: false, error: null, currentError: null, reload: () => {}, username: "driver1" };
// Archivos que lee expo-file-system (la foto de Sugerencias y errores): un Error rechaza.
const fsFiles: Record<string, string | Error> = {};
const MOCKS: Record<string, any> = {
  "react-native": RN,
  "@expo/vector-icons": { Ionicons: "Ionicons", MaterialCommunityIcons: "MaterialCommunityIcons" },
  "expo-status-bar": { StatusBar: "StatusBar" },
  "@react-navigation/native": {
    useNavigation: () => nav,
    // Alertas abre la pestaña pedida en route.params.tab (fase 2: Ofertas es una pestaña).
    useRoute: () => ({ params: alertsParams.current }),
    useFocusEffect: (cb: any) => FakeReact.useEffect(cb, [cb]),
    usePreventRemove: (prevent: boolean, cb: (e: any) => void) => { preventers.set(hooks, { prevent, cb, pass: drawPass }); },
    useIsFocused: () => true,
    DarkTheme: { dark: true, colors: {} },
    DefaultTheme: { dark: false, colors: {} },
    NavigationContainer: ({ theme, children }: any) => RealReact.createElement("NavigationContainer", { navTheme: theme }, children),
  },
  // Stack: dibuja solo las pantallas pedidas en stackScreens.
  "@react-navigation/native-stack": {
    createNativeStackNavigator: () => ({
      Navigator: ({ screenOptions, children }: any) => RealReact.createElement("Navigator", { style: screenOptions?.contentStyle }, children),
      Screen: ({ name, component }: any) => (registeredScreens.add(name), stackScreens.has(name) ? RealReact.createElement(component, { navigation: nav, route: { params: stackParams[name] ?? {} } }) : null),
    }),
  },
  "@react-native-community/datetimepicker": host("DateTimePicker"),
  "expo-file-system/next": { File: class {}, Paths: {} },
  "expo-file-system/legacy": {
    EncodingType: { Base64: "base64" },
    readAsStringAsync: async (uri: string) => { const f = fsFiles[uri]; if (f instanceof Error) throw f; return f ?? ""; },
  },
  "expo-location": { requestForegroundPermissionsAsync: async () => ({ status: "denied", canAskAgain: true }), Accuracy: { High: 4 } },
  "expo-camera": { CameraView: "CameraView", useCameraPermissions: () => [camera.permission, camera.request] },
  "expo-clipboard": { setStringAsync: async () => true },
  // Push del Picker (pickerPush.ts): los manejadores quedan en `notif` para simular un aviso que llega o se toca.
  "expo-notifications": {
    addNotificationReceivedListener: (cb: any) => (notif.received.push(cb), { remove: () => {} }),
    addNotificationResponseReceivedListener: (cb: any) => (notif.tapped.push(cb), { remove: () => {} }),
    getLastNotificationResponseAsync: async () => null,
  },
  "react-native-safe-area-context": { SafeAreaView: "SafeAreaView", useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
  "expo-splash-screen": { preventAutoHideAsync: () => Promise.resolve(), hideAsync: () => Promise.resolve() },
  "react-native-maps": { __esModule: true, default: "MapView", Marker: "Marker", Polyline: "Polyline" },
  "react-native-svg": { __esModule: true, default: "Svg", Circle: "Circle" },
  "expo-constants": { __esModule: true, default: { expoConfig: { version: "1.0.0" } } },
  "expo-device": { osVersion: "14", manufacturer: "samsung", modelName: "SM-A155M", deviceName: "Teléfono de Ana", isDevice: true },
  "expo-updates": { isEnabled: true, channel: "preview", updateId: "1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d", isEmbeddedLaunch: false, isEmergencyLaunch: false, runtimeVersion: "0ffd0b43565ee42cd72d1aeaec6be1a6c4f2a6e8" },
};
// Lo que se anunció al lector de pantalla (confirmaciones breves).
const announced: string[] = [];
const alertsParams: { current: any } = { current: {} };
const stackScreens = new Set<string>();
// Pantallas que registró el último stack dibujado.
const registeredScreens = new Set<string>();
// Cierres de sesión pedidos (el simulado no borra nada).
const session = { removed: 0 };
const stackParams: Record<string, any> = { Doc: { docKey: "dni_front" } };
const notis: any = { items: [], calls: [] as any[] };
["add", "markRead", "markAllRead", "remove", "clear"].forEach((fn) => (notis[fn] = (...a: any[]) => notis.calls.push([fn, ...a])));
const onboarding = {
  state: { acceptedTerms: true, files: {}, completedLocal: false, vehicle: { type: "moto", brand: "Honda", model: "Wave", plate: "AB123CD", dni: "30111222", cuil: "20301112223" } },
  dispatch: () => {},
  userKey: "u1",
};
const UserContext = RealReact.createContext({ user: null, isAuthLoading: false });
// Preferencia guardada en el dispositivo (AsyncStorage) y lo que se escribe.
const storage = { stored: { version: 1, colorMode: "system", style: "marble", radius: "rounded" } as any, saved: [] as any[] };
const gpsPolicy = { refreshes: 0 };
const push: { handlers: any } = { handlers: null };
const notif = { received: [] as any[], tapped: [] as any[] };
// Los toques ya atendidos (Push.claimNotificationResponse): uno por notificación.
const claimed = new Set<string>();
// La charla abierta que informa ChatScreen (silencia sus push).
const openChats: (number | null)[] = [];
const RELATIVE_MOCKS: [string, any][] = [
  ["config/Api", {
    getJson: (p: string) => reply("GET", p),
    postJson: (p: string, b?: any) => { api.bodies.push([`POST ${p}`, b]); return reply("POST", p); },
    putJson: (p: string, b?: any) => { api.bodies.push([`PUT ${p}`, b]); return reply("PUT", p); },
    getJsonWithTimeout: (p: string) => reply("GET", p),
    postJsonWithTimeout: (p: string, b?: any) => { api.bodies.push([`POST ${p}`, b]); return reply("POST", p); },
    putJsonWithTimeout: (p: string, b?: any) => { api.bodies.push([`PUT ${p}`, b]); return reply("PUT", p); },
  }],
  ["Envios/ViewModel", { __esModule: true, default: () => envios }],
  ["client/Landing/ViewModel", { __esModule: true, default: () => ({ user: { id: 7, username: "vendedor", rol: "SELLER" }, removeUserSession: () => { session.removed++; return Promise.resolve(); } }) }],
  // Los manejadores de push que registra Inicio, para simular una oferta que llega.
  ["config/Push", { setupPushAndRegisterDevice: async () => null, attachNotificationListeners: (h: any) => { push.handlers = h; return () => {}; }, setOpenConversation: (id: number | null) => { openChats.push(id); },
    claimNotificationResponse: (id?: string | null) => (!id || claimed.has(id) ? false : (claimed.add(id), true)) }],
  // Cuántas veces una pantalla pidió la política del GPS (franja horaria).
  ["config/DriverLocation", {
    refreshTrackingPolicy: () => { gpsPolicy.refreshes++; return Promise.resolve(); },
    startDriverTracking: async () => ({ ok: true, mode: "background" }), flushDriverPositions: async () => {},
    readCurrentPosition: async () => null, onTrackingChange: () => () => {},
  }],
  ["landing/ViewModel", { __esModule: true, default: () => ({ user: { id: 7, first_name: "Ana María", email: "ana@lynx.test", username: "ana" }, removeUserSession: () => { session.removed++; return Promise.resolve(); } }) }],
  ["firebase/uploadDriverDocument", {
    uploadDriverDocument: async (input: any) => {
      uploads.calls.push(input);
      if (uploads.fail) throw new Error("storage/unauthorized");
      return { documentType: input.documentType, storagePath: `drivers/${input.driverId}/documents/x.jpg`, fileUrl: uploads.url, mimeType: input.mimeType };
    },
  }],
  ["remote/api/ApiDelivery", { ApiDelivery: { post: () => { throw new Error("sin red en la prueba"); } } }],
  ["components/LynxPulseLoader", { LynxPulseLoader: host("LynxPulseLoader") }],
  ["context/NotificationContext", { useNotifications: () => notis }],
  ["context/UserContext", { UserContext, UserProvider: ({ children }: any) => children }],
  ["config/ScanSound", {
    playScanError: () => { sounds.push("error"); },
    playScanSuccess: () => { sounds.push("success"); },
    // Como signalScan: el duplicado no suena (ni con el bip de error).
    signalScan: (kind: string) => { signals.push(kind); if (kind !== "duplicate") sounds.push(kind); },
  }],
  ["home/ViewModel", { __esModule: true, default: () => ({ values: { username: "", password: "" }, onChange: () => {}, login: async () => ({ ok: false }), errorMessage: "", clearError: () => {} }) }],
  ["onboarding/OnboardingContext", { useOnboarding: () => onboarding, OnboardingProvider: ({ children }: any) => children }],
  ["onboarding/UploadDriverDocuments", { uploadDriverDocuments: () => new Promise(() => {}) }],
  ["onboarding/SaveDriverOnboardingBackend", { saveDriverOnboardingBackend: () => new Promise(() => {}) }],
  ["local/AppearanceStorage", { loadAppearance: () => Promise.resolve(storage.stored), saveAppearance: (v: any) => { storage.saved.push(v); return Promise.resolve(); } }],
];

const cache = new Map<string, { exports: any }>();
function load(file: string): any {
  const hit = cache.get(file);
  if (hit) return hit.exports;
  const out = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} as any };
  cache.set(file, mod);
  const req = (spec: string) => {
    if (spec in MOCKS) return MOCKS[spec];
    if (spec === "react") return FakeReact;
    if (spec.startsWith(".")) {
      if (/\.(png|jpg)$/.test(spec)) return { asset: spec };
      const base = path.resolve(path.dirname(file), spec).replace(/\\/g, "/");
      const mock = RELATIVE_MOCKS.find(([end]) => base.endsWith(end));
      if (mock) return mock[1];
      for (const ext of [".ts", ".tsx"]) if (fs.existsSync(base + ext)) return load(base + ext);
      throw new Error("no encuentro " + spec + " desde " + file);
    }
    try {
      return appRequire(spec);
    } catch (e: any) {
      throw new Error(`módulo sin simular: ${spec} (desde ${path.relative(APP, file)}): ${String(e?.message ?? e).split(/\r?\n/)[0]}`);
    }
  };
  new Function("require", "module", "exports", out)(req, mod, mod.exports);
  return mod.exports;
}
const L = (rel: string) => load(path.join(APP, rel).replace(/\\/g, "/"));

// ---------- Búsquedas en el árbol ----------
const flat = (style: any): any => (Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style || {});
const textOf = (n: any): string => (n === null ? "" : typeof n === "string" ? n : Array.isArray(n) ? n.map(textOf).join("") : textOf(n.children));
const all = (n: any, pred: (x: any) => boolean, out: any[] = []): any[] => {
  if (Array.isArray(n)) n.forEach((c) => all(c, pred, out));
  else if (n && typeof n === "object") { if (pred(n)) out.push(n); all(n.children, pred, out); }
  return out;
};
// El elemento tocable más chico que contiene el texto.
const pressable = (tree: any, text: string) => {
  const hits = all(tree, (x) => typeof x.props?.onPress === "function" && textOf(x).includes(text));
  if (!hits.length) throw new Error(`no hay botón con «${text}»`);
  return hits.reduce((a, b) => (textOf(b).length < textOf(a).length ? b : a));
};
async function press(tree: any, text: string) { pressable(tree, text).props.onPress(); return settle(); }
const byLabel = (tree: any, prefix: string) => all(tree, (x) => String(x.props?.accessibilityLabel ?? "").startsWith(prefix));

// ---------- Contraste (WCAG 2) ----------
const rgba = (s: string) => {
  if (s.startsWith("#")) return [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)).concat(s.length === 9 ? parseInt(s.slice(7, 9), 16) / 255 : 1);
  const [r, g, b, a = 1] = (s.match(/[\d.]+/g) ?? []).map(Number);
  return [r, g, b, a];
};
const over = (fg: string, bg: string) => {
  const [r, g, b, a] = rgba(fg);
  const base = rgba(bg);
  return "#" + [r, g, b].map((v, i) => Math.round(v * a + base[i] * (1 - a)).toString(16).padStart(2, "0")).join("");
};
const lum = (s: string) =>
  rgba(s).slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// Cada texto contra el fondo que realmente tiene debajo (capas compuestas desde
// el fondo de la pantalla). Textos ≥ 4.5:1, íconos ≥ 3:1.
function legibility(tree: any, screenBg: string) {
  const bad: string[] = [];
  let texts = 0;
  const walk = (n: any, bg: string, inherited?: string) => {
    if (Array.isArray(n)) return n.forEach((c) => walk(c, bg, inherited));
    if (!n || typeof n !== "object") return;
    if (n.type === "Modal") bg = screenBg;
    const st = flat(n.props.style);
    const here = st.backgroundColor && st.backgroundColor !== "transparent" ? over(st.backgroundColor, bg) : bg;
    if (n.type === "Text") {
      const color = st.color ?? inherited;
      const own = textOf(n).trim();
      if (own) {
        texts++;
        if (!color) bad.push(`«${own}» sin color`);
        else if (contrast(over(color, here), here) < 4.5) bad.push(`«${own}» ${contrast(over(color, here), here).toFixed(2)}`);
      }
      return walk(n.children, here, color);
    }
    if (n.type === "Ionicons" && n.props.color && contrast(over(n.props.color, here), here) < 3) bad.push(`ícono ${n.props.name} ${contrast(over(n.props.color, here), here).toFixed(2)}`);
    walk(n.children, here, inherited);
  };
  walk(tree, screenBg);
  return { bad, texts };
}

// Todos los colores dibujados salen del tema (nada fijo de la paleta oscura).
const themeStrings = (t: any) => {
  const set = new Set<string>();
  const add = (o: any) => Object.values(o).forEach((v) => (typeof v === "string" ? set.add(v) : v && typeof v === "object" && add(v)));
  add(t);
  return set;
};
function foreignColors(tree: any, t: any) {
  const own = themeStrings(t);
  const out = new Set<string>();
  for (const n of all(tree, () => true)) {
    const st = flat(n.props.style);
    for (const [k, v] of Object.entries({ ...st, iconColor: n.props.color, tint: n.props.tintColor })) {
      if (typeof v === "string" && /color$|^iconColor$|^tint$/i.test(k) && k !== "shadowColor" && !own.has(v)) out.add(`${n.type}.${k}=${v}`);
    }
  }
  return [...out];
}

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FALLA"} ${name}${ok || !detail ? "" : ` → ${detail}`}`);
};

// ---------- Datos de prueba ----------
const TODAY = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
const UPDATED = new Date().toISOString();
const DELIVERIES = [
  { id: 1, numero_tracking: "T1", direccion: "Av. Corrientes 1234", nombre_fantasia: "Tienda Uno", estado: "En camino", precio_chofer: "1000", porcentaje_chofer: "10", metodo_envio: "flex", updated_at: UPDATED },
  { id: 2, numero_tracking: "T2", direccion: "Mitre 55", nombre_fantasia: "Tienda Dos", estado: "Pendiente", precio_chofer: "800", porcentaje_chofer: "0", metodo_envio: "turbo", updated_at: UPDATED },
  { id: 3, numero_tracking: "T3", direccion: "Belgrano 900", nombre_fantasia: "Tienda Tres", estado: "Entregado", precio_chofer: "1200", porcentaje_chofer: "0", updated_at: UPDATED },
  { id: 4, numero_tracking: "T4", direccion: "San Martín 10", nombre_fantasia: "Tienda Cuatro", estado: "Reprogramado", precio_chofer: "500", porcentaje_chofer: "0", updated_at: UPDATED },
  // Forma real de /v2/drivers/:id/deliveries (caso Dancona): id es el de delivery_status.
  { id: 1384, delivery_id: 24385, numero_tracking: "T5", direccion: "Lavalle 300", nombre_fantasia: "Tienda Cinco", status: "Entregado", status_ml: "delivered", ops_status: "DELIVERED", precio_chofer: "0", porcentaje_chofer: "0", updated_at: UPDATED },
];
const ROUTES = [
  { id: 11, type: "DELIVERY", status: "ASSIGNED", scheduled_date: TODAY, stops_count: 3, deliveries_count: 7, load_expected_count: 7, load_confirmed_count: null },
  { id: 12, type: "TURBO", status: "IN_PROGRESS", scheduled_date: TODAY, stops_count: 1, deliveries_count: 1, load_expected_count: null, load_confirmed_count: null },
  { id: 13, type: "PICKUP", status: "ASSIGNED", scheduled_date: TODAY, stops_count: 2, deliveries_count: 0, load_expected_count: null, load_confirmed_count: null },
  { id: 14, type: "DELIVERY", status: "COMPLETED", scheduled_date: TODAY, stops_count: 4, deliveries_count: 9, load_expected_count: 9, load_confirmed_count: 9 },
];
const shiftIso = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const YESTERDAY = shiftIso(TODAY, -1);
const TOMORROW = shiftIso(TODAY, 1);
// Un reparto que quedó abierto de ayer (en la calle) y su detalle.
const OLD_ROUTE = { id: 8, type: "DELIVERY", status: "IN_PROGRESS", scheduled_date: YESTERDAY, stops_count: 3, deliveries_count: 3, load_expected_count: 3, load_confirmed_count: 3 };
const ROUTE_OFFER = { id: 5, route_id: 77, kind: "ROUTE", scheduled_date: TODAY, expires_at: new Date(Date.now() + 300_000).toISOString(), seconds_left: 300, deliveries: 4, first_addresses: ["Calle 1"] };
const stopOf = (id: number, sequence: number, type: string, status: string, extra: any = {}) => ({ id, route_id: 8, sequence, type, status, arrived_at: null, completed_at: null, notes: null, deliveries: [], ...extra });
// Envíos: los recorridos de hoy, uno abierto de ayer, el detalle de los que están en la calle y las ofertas.
const setEnviosApi = (over: Record<string, any> = {}) => {
  api.calls = [];
  api.replies = {
    ...over,
    [`GET /v2/routes/mine?date=${TODAY}`]: over[`GET /v2/routes/mine?date=${TODAY}`] ?? { ok: true, routes: ROUTES },
    [`GET /v2/routes/mine?date=${YESTERDAY}`]: over[`GET /v2/routes/mine?date=${YESTERDAY}`] ?? { ok: true, routes: [OLD_ROUTE] },
    "GET /v2/routes/mine": over["GET /v2/routes/mine"] ?? { ok: true, routes: [] },
    "GET /v2/routes/8": { ok: true, route: { ...OLD_ROUTE, qr_token: "q", notes: null, started_at: null, completed_at: null,
      stops: [stopOf(1, 1, "DELIVERY", "DONE", { address: "Mitre 10" }), stopOf(2, 2, "DELIVERY", "PENDING", { address: "Paso 5" }), stopOf(3, 3, "DELIVERY", "PENDING", { address: "Olazábal 7" })] } },
    "GET /v2/routes/12": { ok: true, route: { ...ROUTES[1], qr_token: "q", notes: null, started_at: null, completed_at: null,
      stops: [stopOf(4, 1, "PICKUP", "DONE", { store_name: "Tienda Turbo" }), stopOf(5, 2, "DELIVERY", "PENDING", { address: "Sarmiento 20" })] } },
    "GET /v2/turbo/groups/mine": over["GET /v2/turbo/groups/mine"] ?? { ok: true, groups: [], load: null },
    "POST /driver/availability/get": over["POST /driver/availability/get"] ?? { ok: true, turbo_enabled: true, turbo_active: false },
    "GET /v2/turbo/offers/mine": { ok: true, offers: turbos() },
    "GET /v2/offers/mine": { ok: true, offers: [ROUTE_OFFER] },
  };
};
const setRoutesApi = () => {
  api.calls = [];
  api.replies = {
    "GET /v2/routes/mine": { ok: true, routes: ROUTES },
    "GET /v2/turbo/offers/mine": { ok: true, offers: [{ route_id: 90 }] },
    "GET /v2/offers/mine": { ok: true, offers: [{ id: 5, route_id: 77, kind: "ROUTE", scheduled_date: TODAY, expires_at: new Date().toISOString(), seconds_left: 300, deliveries: 4, first_addresses: ["Calle 1"] }] },
  };
};

const NOW = Date.now();
const NOTIS = [
  { id: "a", kind: "PICKUP_ASSIGNED", title: "Colecta asignada", body: "MAÑANERO 02 para hoy", read: false, createdAt: NOW - 1000, data: { route_id: 31, template_name: "MAÑANERO 02" } },
  { id: "b", kind: "ASSIGNMENT_ACCEPTED", title: "Envío aceptado", body: "T9 quedó a tu nombre", read: true, createdAt: NOW - 2000, data: { tracking: "T9" } },
  { id: "c", kind: "ASSIGNMENT_REJECTED", title: "Envío rechazado", body: "T8 vuelve a la lista", read: true, createdAt: NOW - 3000, data: {} },
  { id: "d", kind: "TURBO_OFFER", title: "Turbo disponible", body: "Retiro a 2 km", read: false, createdAt: NOW - 4000, data: {} },
  { id: "e", kind: "PICKUP_REASSIGNED", title: "Colecta quitada", body: "TARDE 01", read: true, createdAt: NOW - 5000, data: { route_id: 32 } },
  { id: "f", kind: "INFO", title: "Aviso", body: "Mantenimiento programado", read: true, createdAt: NOW - 6000, data: {} },
];
// Vencimientos relativos a cuando se arma la respuesta: 2 min y 9 s (urgente).
const turbos = (now = Date.now()) => [
  { route_id: 90, expires_at: new Date(now + 120_000).toISOString(), store_name: "Tienda Turbo", store_address: "Rivadavia 100", receiver_name: "Comprador", delivery_address: "Sarmiento 20", delivery_postal_code: "1000", distance_km: 2.5, deadline_at: new Date(now + 3_600_000).toISOString() },
  { route_id: 91, expires_at: new Date(now + 9_000).toISOString(), store_name: "Tienda Apurada", store_address: "Mitre 1", receiver_name: "Otro", delivery_address: "Paso 5", delivery_postal_code: null, distance_km: 1, deadline_at: null },
];
const setDriverApi = () => {
  api.calls = [];
  api.replies = {
    "GET /v2/driver-home/me": { ok: true, home: { address: "Lavalle 300" } },
    "GET /v2/driver-home/geo/search": { ok: true, candidates: [{ latitude: -34.6, longitude: -58.4, displayName: "Lavalle 300, CABA", road: "Lavalle", houseNumber: "300", city: "CABA" }] },
    "PUT /v2/driver-home/me": { ok: true, home: { address: "Lavalle 300, CABA" } },
    "GET /v2/turbo/offers/mine": { ok: true, offers: turbos() },
    "POST /v2/turbo/offers/90/accept": { ok: true, route: { id: 90 } },
    "POST /v2/turbo/offers/90/decline": { ok: true },
    "GET /v2/routes/31": { ok: true, route: { id: 31, type: "PICKUP", status: "ASSIGNED", scheduled_date: TODAY, stops: [], driver_confirmation: "PENDING" } },
    "GET /v2/offers/mine": { ok: true, offers: [] },
  };
  notis.items = NOTIS;
  notis.calls = [];
};

(async () => {
  const { createTheme } = L("src/Presentation/theme/createTheme.ts");
  const { ThemeContext } = L("src/Presentation/theme/ThemeContext.ts");
  const { RADIUS_PRESETS, VISUAL_STYLES } = L("src/Presentation/theme/appearance.ts");
  const Account = L("src/Presentation/views/driver/account/DriverAccountScreen.tsx").default;
  const { EnviosScreen } = L("src/Presentation/views/driver/Envios/EnviosScreen.tsx");
  const Routes = L("src/Presentation/views/driver/routes/RoutesScreen.tsx").default;
  const Alerts = L("src/Presentation/views/common/NotificationScreen.tsx").default;
  const Home = L("src/Presentation/views/driver/account/DriverHomeScreen.tsx").default;
  // La bandeja de ofertas es la pestaña «Ofertas» de Alertas.
  const Turbo = () => { alertsParams.current = { tab: "offers" }; return RealReact.createElement(Alerts); };
  const ScanOptions = L("src/Presentation/views/driver/scan/DriverScanOptionsScreen.tsx").default;
  const Scan = L("src/Presentation/views/driver/scan/DriverScanScreen.tsx").default;
  const { DriverScreen: HomeScreen } = L("src/Presentation/views/driver/landing/Driver.tsx");
  const OfferBanner = L("src/Presentation/components/driver/OfferNoticeBanner.tsx").default;
  const { resetDriverWork } = L("src/Presentation/views/driver/work/workSource.ts");
  const { resetOfferStore } = L("src/Presentation/views/driver/offers/offerStore.ts");
  const { resetDriverProfile } = L("src/Presentation/views/driver/account/driverProfileApi.ts");
  const { resetChatStore } = L("src/Presentation/views/driver/chat/chatStore.ts");
  resetCaches = () => { resetDriverWork(); resetOfferStore(); resetDriverProfile(); resetChatStore(); };

  const useTheme = (t: any) => contextOverride.set(ThemeContext, { theme: t, preferences: {}, setAppearance: () => {}, resetAppearance: () => {} });
  const screens: [string, () => any, () => void][] = [
    ["Mi cuenta", () => RealReact.createElement(Account), () => { api.replies = { "GET /v2/driver-home/me": { ok: true, home: { address: "Lavalle 300" } } }; }],
    ["Envíos", () => RealReact.createElement(EnviosScreen, { navigation: nav }), () => { envios.currentDeliveries = DELIVERIES; envios.list = []; setEnviosApi(); }],
    ["Recorridos", () => RealReact.createElement(Routes, { navigation: nav, route: { params: undefined } }), setRoutesApi],
    ["Alertas", () => { alertsParams.current = {}; return RealReact.createElement(Alerts); }, setDriverApi],
    ["Mi domicilio", () => RealReact.createElement(Home), setDriverApi],
    ["Ofertas", () => Turbo(), setDriverApi],
    ["QR", () => RealReact.createElement(ScanOptions, { navigation: nav, route: { params: undefined } }), setDriverApi],
  ];

  // 1) Las 18 combinaciones: dibuja, fondo del tema, legible y sin colores fijos.
  for (const scheme of ["dark", "light"]) for (const style of VISUAL_STYLES) for (const radius of RADIUS_PRESETS) {
    const t = createTheme({ scheme, style, radius });
    useTheme(t);
    for (const [name, el, prepare] of screens) {
      prepare();
      const tree = await mount(el());
      const combo = `${name} ${scheme}/${style}/${radius}`;
      const root = flat(tree.props.style);
      const { bad, texts } = legibility(tree, t.surfaces.screen);
      check(`${combo}: fondo de pantalla del tema`, root.backgroundColor === t.surfaces.screen, root.backgroundColor);
      check(`${combo}: ${texts} textos legibles`, texts > 5 && bad.length === 0, bad.slice(0, 4).join(" · "));
      const foreign = foreignColors(tree, t);
      check(`${combo}: todos los colores salen del tema`, foreign.length === 0, foreign.slice(0, 4).join(" · "));
      check(`${combo}: barra de estado según el esquema`, all(tree, (x) => x.type === "StatusBar").some((x) => x.props.style === (scheme === "dark" ? "light" : "dark")));
    }
  }

  // 2) Estilos y bordes: listas en filas en Minimal, tarjetas en Classic, radios del preset.
  for (const radius of RADIUS_PRESETS) {
    const t = createTheme({ scheme: "dark", style: "classic", radius });
    useTheme(t);
    const acc = await mount(screens[0][1]());
    const profile = all(acc, (x) => x.type === "Image")[0];
    const card = all(acc, (x) => x.type === "View" && all(x, (y) => y === profile).length > 0 && flat(x.props.style).borderRadius !== undefined && x !== profile).pop();
    check(`Mi cuenta ${radius}: tarjeta de perfil con radio xxl del preset (${t.radius.xxl})`, flat(card.props.style).borderRadius === t.radius.xxl);
    screens[2][2]();
    const rt = await mount(screens[2][1]());
    const row = pressable(rt, "Reparto #11");
    check(`Recorridos ${radius}: fila con radio lg del preset (${t.radius.lg})`, flat(row.props.style).borderRadius === t.radius.lg);
  }
  for (const style of VISUAL_STYLES) {
    const t = createTheme({ scheme: "light", style, radius: "balanced" });
    useTheme(t);
    screens[1][2]();
    const env = await press(await mount(screens[1][1]()), "Flex");
    // Envíos muestra solo recorridos: la tarjeta es la del recorrido.
    const card = flat(pressable(env, "Reparto #11").props.style);
    check(`Envíos ${style}: solo recorridos, sin tarjetas de envíos sueltos`, !textOf(env).includes("Av. Corrientes 1234"));
    setRoutesApi();
    const rt = await mount(screens[2][1]());
    const routeRow = flat(pressable(rt, "Reparto #11").props.style);
    if (style === "minimal") {
      check("Minimal: recorrido de Envíos como fila plana con separador", card.backgroundColor === "transparent" && card.borderBottomWidth === t.separator.width);
      check("Minimal: recorrido como fila plana con separador", routeRow.backgroundColor === "transparent" && routeRow.borderBottomWidth === t.separator.width);
    } else {
      check(`${style}: recorrido de Envíos como tarjeta del tema`, card.backgroundColor === t.surfaces.card && card.borderRadius === t.radius.lg);
      check(`${style}: recorrido como tarjeta del tema`, routeRow.backgroundColor === t.surfaces.card && routeRow.borderRadius === t.radius.lg);
    }
    if (style === "marble") check("Marble: tarjeta de recorrido igual a la de Recorridos", card.backgroundColor === routeRow.backgroundColor && card.borderRadius === routeRow.borderRadius);
  }

  // 3) Cambio en vivo: otro tema sin remontar; el estado de la pantalla se conserva.
  {
    const dark = createTheme({ scheme: "dark", style: "classic" });
    const marble = createTheme({ scheme: "dark", style: "marble", radius: "rounded" });
    const light = createTheme({ scheme: "light", style: "minimal", radius: "square" });
    useTheme(dark);
    screens[1][2]();
    let tree = await press(await mount(screens[1][1]()), "Flex");
    tree = await press(tree, "Finalizados");
    check("Envíos: «Finalizados» muestra los recorridos cerrados, sin envíos sueltos", textOf(tree).includes("Reparto #14") && !textOf(tree).includes("Belgrano 900") && !textOf(tree).includes("Av. Corrientes 1234"));
    useTheme(marble);
    tree = await settle();
    check("en vivo: Marble + Redondeado se aplica sin remontar", flat(tree.props.style).backgroundColor === marble.surfaces.screen && flat(pressable(tree, "Reparto #14").props.style).borderRadius === marble.radius.lg);
    check("en vivo: la modalidad y la pestaña elegidas se conservan", textOf(tree).includes("Recorridos finalizados") && !textOf(tree).includes("Reparto #11"));
    useTheme(light);
    tree = await settle();
    check("en vivo: Claro + Minimal + Recto", flat(tree.props.style).backgroundColor === light.surfaces.screen && flat(pressable(tree, "Reparto #14").props.style).backgroundColor === "transparent");
    check("en vivo: legible en claro", legibility(tree, light.surfaces.screen).bad.length === 0, legibility(tree, light.surfaces.screen).bad.join(" · "));
  }

  // 4) Acciones y rutas: las mismas que antes del cambio visual.
  useTheme(createTheme({ scheme: "dark" }));
  {
    nav.calls = []; alerts.length = 0;
    screens[0][2]();
    let tree = await mount(screens[0][1]());
    check("Mi cuenta: domicilio leído de la API", textOf(tree).includes("Lavalle 300"));
    tree = await press(tree, "Configuración");
    check("Mi cuenta: Configuración abre Apariencia", JSON.stringify(lastNav()) === JSON.stringify(["navigate", "AppearanceScreen"]));
    tree = await press(tree, "Mi domicilio");
    check("Mi cuenta: Mi domicilio abre su pantalla", JSON.stringify(lastNav()) === JSON.stringify(["navigate", "DriverHomeScreen"]));
    for (const [tab, route] of [["Envíos", "EnviosScreen"], ["QR", "DriverScanOptionsScreen"], ["Colectas", "CollectionsScreen"], ["Alertas", "NotificationsScreen"]]) {
      tree = await press(tree, tab);
      check(`Mi cuenta: barra → ${tab}`, JSON.stringify(lastNav()) === JSON.stringify(tabNav(route)));
    }
    tree = await press(tree, "Cerrar sesión");
    check("Mi cuenta: cerrar sesión pide confirmación (sin cerrar)", alerts.length === 1 && alerts[0][0] === "Cerrar sesión" && alerts[0][2].map((b: any) => b.text).join("|") === "Cancelar|Cerrar sesión" && !nav.calls.some((c) => c[0] === "reset"));
    nav.calls = []; session.removed = 0;
    await alerts[0][2].find((b: any) => b.text === "Cerrar sesión").onPress();
    tree = await settle();
    check("Mi cuenta: confirmar cierra la sesión sin navegar a mano (sin RESET a HomeScreen)", session.removed === 1 && nav.calls.length === 0, JSON.stringify(nav.calls));
    check("Mi cuenta: filas con el separador del tema", all(tree, (x) => x.type === "Pressable" && textOf(x).includes("Vehículo")).every((x) => flat(x.props.style).borderBottomWidth === 0.5));
  }
  // 4b) Envíos por modalidad: Turbo, Flex, Baúl y Tradicionales, con la
  // bandeja de ofertas arriba y «Continuar» si hay un recorrido en la calle.
  {
    const js = (x: any) => JSON.stringify(x);
    const dark = createTheme({ scheme: "dark" });
    useTheme(dark);
    nav.calls = [];
    screens[1][2]();
    let tree = await mount(screens[1][1]());
    const modalityRow = all(tree, (x) => x.props?.accessibilityRole === "tablist")[0];
    const modalities = all(modalityRow, (x) => x.props?.accessibilityRole === "tab").map(textOf);
    check("Envíos: cuatro modalidades; Turbo porque el chofer está habilitado", js(modalities) === js(["Turbo", "Flex", "Baúl", "Tradicionales"]), modalities.join(", "));
    check("Envíos: las modalidades en una fila de anchos iguales, sin scroll horizontal ni cortes", all(modalityRow, (x) => x.props?.accessibilityRole === "tab").every((x) => flat(x.props.style).flex === 1)
      && all(modalityRow, (x) => x.type === "Text").every((x) => x.props.numberOfLines === 1 && x.props.adjustsFontSizeToFit === true) && !all(tree, (x) => x.type === "ScrollView" && x.props.horizontal && all(x, (y) => y === modalityRow).length).length);
    const prev = Array.from({ length: 7 }, (_, i) => `GET /v2/routes/mine?date=${shiftIso(TODAY, -(i + 1))}`);
    check("Envíos: hoy (pidiendo también los abiertos), los 7 días anteriores, grupos, habilitación, el detalle de lo que está en la calle y las ofertas",
      [`GET /v2/routes/mine?date=${TODAY}&open=1`, ...prev, `GET /v2/turbo/groups/mine?date=${TODAY}`, "POST /driver/availability/get", "GET /v2/routes/8", "GET /v2/routes/12", "GET /v2/turbo/offers/mine", "GET /v2/offers/mine"].every((c) => api.calls.includes(c)), api.calls.join(", "));
    check("Envíos: ni rutas administrativas ni el Baúl de admin", !api.calls.some((c) => /\/v2\/baul\/(?!me$)|\/v2\/routes\?|\/v2\/drivers\/\d+\/legacy/.test(c)), api.calls.join(", "));
    check("Envíos: un solo pedido por día (sin duplicados)", new Set(api.calls).size === api.calls.length, api.calls.join(", "));

    // Turbo en curso: el Turbo en la calle; ni repartos ni colectas.
    check("Turbo › En curso: el Turbo en la calle, sin repartos ni colectas", textOf(tree).includes("Turbo #12") && !textOf(tree).includes("Reparto #11") && !textOf(tree).includes("Colecta #13"));
    tree = await press(tree, "Turbo #12");
    check("Turbo › En curso: abre el recorrido", js(lastNav()) === js(["navigate", "RouteDetailScreen", { routeId: 12 }]));

    // Continuar: el recorrido más viejo en la calle, y los demás en Inicio.
    const [cont] = byLabel(tree, "Continuar ");
    check("Envíos: «Continuar» lleva al reparto que quedó abierto de ayer", !!cont && textOf(cont).includes("Reparto #8") && textOf(cont).includes("Entregá en Paso 5"), cont ? textOf(cont) : "sin barra");
    cont.props.onPress();
    check("Envíos: «Continuar» abre ese recorrido", js(lastNav()) === js(["navigate", "RouteDetailScreen", { routeId: 8 }]));
    tree = await press(tree, "+1");
    check("Envíos: con dos en la calle, «+1» los muestra en Inicio (sin otro Inicio encima)", js(lastNav()) === js(tabNav("DriverScreen")));

    // Ofertas: sin botón propio; un aviso discreto (2 Turbos sueltos + 1
    // recorrido) que lleva a Alertas › Ofertas, y el contador en la barra.
    check("Envíos: sin botón «Ofertas» en el encabezado", !all(tree, (x) => x.type === "Pressable" && textOf(x) === "Ofertas").length);
    check("Envíos: el contador de ofertas está en «Alertas» de la barra", byLabel(tree, "Alertas: 3").length === 1);
    // Cada pestaña avisa solo de lo suyo (10-nov): en Turbo, los 2 Turbos (no el recorrido).
    check("Envíos › Turbo: el aviso cuenta solo las ofertas Turbo", textOf(tree).includes("Tenés 2 ofertas Turbo sin contestar") && !textOf(tree).includes("Tenés 3 ofertas"));
    tree = await press(tree, "Tenés 2 ofertas Turbo sin contestar: ver en Alertas");
    check("Envíos: el aviso abre Alertas › Ofertas", js(lastNav()) === js(["navigate", "NotificationsScreen", { tab: "offers" }]));

    // Flex en curso: repartos abiertos (también de ayer) y sus envíos.
    tree = await press(tree, "Flex");
    check("Envíos › Flex: el aviso cuenta solo el recorrido ofrecido, no los Turbos", textOf(tree).includes("Tenés un recorrido ofrecido sin contestar") && !textOf(tree).includes("ofertas Turbo"));
    const txt = textOf(tree);
    check("Flex › En curso: el reparto de ayer (lo dice) y el de hoy; sin Turbos", txt.includes("Reparto #8") && txt.includes("Abierto desde ayer") && txt.includes("Reparto #11") && !txt.includes("Turbo #12"), txt.slice(0, 300));
    // Solo recorridos (10-nov): ni envíos sueltos ni su vacío; cada envío se ve dentro de su recorrido.
    check("Flex › En curso: solo recorridos, sin envíos sueltos ni «No hay envíos…»",
      !["Av. Corrientes 1234", "San Martín 10", "Mitre 55", "Belgrano 900", "Lavalle 300"].some((x) => txt.includes(x)) && !/No hay envíos/.test(txt));
    const chips = byLabel(tree, "Estado: ").map((x) => x.props.accessibilityLabel);
    check("Flex › En curso: solo los estados de los recorridos", js(chips) === js(["Estado: Asignado", "Estado: En curso"]), chips.join(", "));
    check("Flex › En curso: sin la tarjeta de totales de envíos sueltos", !txt.includes("Neto") && !txt.includes("Pendientes"));
    check("Flex › En curso: primero lo de hoy; el abierto de un día anterior va aparte, con aviso (no se esconde)",
      txt.indexOf("Reparto #11") < txt.indexOf("Quedó abierto un recorrido de días anteriores") && txt.indexOf("Quedó abierto un recorrido de días anteriores") < txt.indexOf("Reparto #8"), txt.slice(0, 400));
    check("Flex › En curso: sin controles para buscar días anteriores", !txt.includes("Buscar más atrás") && !txt.includes("Revisamos recorridos abiertos"));
    tree = await press(tree, "Reparto #11");
    check("Flex: tocar un reparto abre su detalle", js(lastNav()) === js(["navigate", "RouteDetailScreen", { routeId: 11 }]));

    // Flex finalizados: hoy por defecto, ayer y rango.
    api.calls = [];
    tree = await press(tree, "Finalizados");
    let fin = textOf(tree);
    check("Flex › Finalizados: el reparto completado de hoy, sin envíos sueltos ni «No hay envíos finalizados»",
      fin.includes("Reparto #14") && !fin.includes("Belgrano 900") && !fin.includes("Lavalle 300") && !fin.includes("Reparto #11") && !fin.includes("No hay envíos finalizados"), fin.slice(0, 300));
    check("Flex › Finalizados: pide los recorridos del día", api.calls.includes(`GET /v2/routes/mine?date=${TODAY}`), api.calls.join(", "));
    api.calls = [];
    tree = await press(tree, "Ayer");
    fin = textOf(tree);
    check("Flex › Finalizados › Ayer: otro día, sin los de hoy", api.calls.includes(`GET /v2/routes/mine?date=${YESTERDAY}`) && !fin.includes("Belgrano 900") && fin.includes("No hay recorridos finalizados en este período"), api.calls.join(", "));
    api.calls = [];
    tree = await press(tree, "Últimos 7 días");
    check("Flex › Finalizados › Últimos 7 días: pide los 7 días, hoy incluido", Array.from({ length: 7 }, (_, i) => `GET /v2/routes/mine?date=${shiftIso(TODAY, -i)}`).every((c) => api.calls.includes(c)) && !api.calls.includes(`GET /v2/routes/mine?date=${shiftIso(TODAY, -7)}`), api.calls.join(", "));
    tree = await press(tree, "Rango");
    check("Flex › Finalizados: «Rango» abre el selector de fechas", all(tree, (x) => x.type === "Modal").some((m) => textOf(m).includes("Seleccionar rango")));
    tree = await press(all(tree, (x) => x.type === "Modal")[0], "Cancelar");

    // Sin «Historial» de envíos sueltos (legacy /v1) ni sección alternativa.
    check("Flex: solo «En curso» y «Finalizados» (sin «Historial» ni Excel de envíos sueltos)",
      !all(tree, (x) => typeof x.props?.onPress === "function" && textOf(x) === "Historial").length && !byLabel(tree, "Descargar Excel semanal").length);

    // Baúl: lo propio del chofer (GET /v2/baul/me); la app no deduce nada de los envíos.
    api.calls = [];
    api.replies["GET /v2/baul/me"] = {
      ok: true, start_at: "2026-11-01",
      totals: { cash_count: 1, cash_amount: 1500, transfer_count: 0, transfer_amount: 0, parcels: 3, items: 1 },
      cash: [{ delivery_id: 1, tracking: "C1", store: "Tienda Uno", expected_amount: 1500, declared_amount: null, declared_method: null }],
      parcels: [
        { delivery_id: 2, tracking: "P-CANC", store: "Tienda Dos", kind: "CANCELLED", attempted: false },
        { delivery_id: 3, tracking: "P-INT", store: "Tienda Tres", kind: "NOT_DELIVERED", attempted: true },
        { delivery_id: 4, tracking: "P-CUST", store: "Tienda Cuatro", kind: "NOT_DELIVERED", attempted: false },
      ],
      items: [{ delivery_id: 5, tracking: "I1", store: "Tienda Cinco", closure: "CAMBIO", return_item: "zapatillas" }],
      to_verify: [{ delivery_id: 6, tracking: "V1", store: "Tienda Seis", reverse_kind: "OTRO", reverse_note: "control remoto" }],
    };
    tree = await press(tree, "Baúl");
    const baulTxt = textOf(tree);
    check("Baúl: sin aviso de ofertas (ni Turbo ni recorridos)", !baulTxt.includes("sin contestar"));
    check("Baúl: un solo pedido, el propio (/v2/baul/me)", js(api.calls) === js(["GET /v2/baul/me"]), api.calls.join(", "));
    check("Baúl: totales y cada sección", ["Tu Baúl", "Efectivo por rendir: $1.500 (1)", "Paquetes para devolver: 3", "Cambios, retiros y remitos: 1", "Cambio: zapatillas"].every((x) => baulTxt.includes(x)), baulTxt.slice(0, 400));
    check("Baúl: el cancelado no se vuelve a entregar; la custodia sin intento no es «No entregado»",
      byLabel(tree, "P-CANC: Cancelado: devolvelo en planta, no se vuelve a entregar").length === 1
      && byLabel(tree, "P-INT: No entregado").length === 1
      && byLabel(tree, "P-CUST: Sin entregar (quedó con vos, sin intento)").length === 1);
    check("Baúl: no mezcla los envíos de Flex", !baulTxt.includes("San Martín 10"));
    check("Baúl: lo pedido y no declarado va aparte, «a verificar», sin sumar a los totales",
      byLabel(tree, "V1: Pidieron traer: control remoto. No lo declaraste: si lo tenés, entregalo en planta.").length === 1 && !baulTxt.includes("traer Otro") && baulTxt.includes("A verificar con coordinación") && baulTxt.includes("Cambios, retiros y remitos: 1"));
    const baulRefresh = async (r: any) => {
      api.replies["GET /v2/baul/me"] = r;
      const sv = all(tree, (x) => x.type === "ScrollView" && !!x.props.refreshControl)[0];
      await sv.props.refreshControl.props.onRefresh();
      return settle();
    };
    tree = await baulRefresh({ ok: false, status: 404, invalidResponse: true, error: "x" });
    check("Baúl: servidor sin el contrato (404) → función pendiente, sin error", textOf(tree).includes("Función pendiente") && textOf(tree).includes("Pronto vas a ver acá"));
    tree = await baulRefresh(new Error("Network request failed"));
    check("Baúl: sin red → aviso y reintento, sin datos viejos", textOf(tree).includes("Sin conexión") && !textOf(tree).includes("P-CANC"));
    tree = await baulRefresh({ ok: true, totals: { cash_count: 0, cash_amount: 0, transfer_count: 0, transfer_amount: 0, parcels: 0, items: 0 }, cash: [], parcels: [], items: [] });
    check("Baúl vacío: lo dice", textOf(tree).includes("No tenés nada pendiente"));
    delete api.replies["GET /v2/baul/me"];
    tree = await press(tree, "Tradicionales");
    check("Tradicionales: «Próximamente»", textOf(tree).includes("Próximamente") && textOf(tree).includes("Envíos tradicionales"));
    check("Tradicionales: no hereda el aviso de ofertas Turbo", !textOf(tree).includes("sin contestar"));
    for (const scheme of ["dark", "light"]) {
      const th = createTheme({ scheme });
      useTheme(th);
      tree = await settle();
      check(`Tradicionales ${scheme}: legible`, legibility(tree, th.surfaces.screen).bad.length === 0, legibility(tree, th.surfaces.screen).bad.join(" · "));
      tree = await press(tree, "Baúl");
      check(`Baúl ${scheme}: legible`, legibility(tree, th.surfaces.screen).bad.length === 0, legibility(tree, th.surfaces.screen).bad.join(" · "));
      tree = await press(tree, "Tradicionales");
    }
    useTheme(dark);

    // Turbo › Mañana: separado de lo de hoy; servidor sin grupos (404 en HTML) ≠ error.
    setEnviosApi({
      [`GET /v2/routes/mine?date=${TOMORROW}`]: { ok: true, routes: [{ id: 20, type: "TURBO", status: "ASSIGNED", scheduled_date: TOMORROW, stops_count: 2, deliveries_count: 1, load_expected_count: null, load_confirmed_count: null }] },
      [`GET /v2/turbo/groups/mine?date=${TOMORROW}`]: { ok: false, status: 404, invalidResponse: true, error: "Respuesta inesperada del servidor (404)", message: "Respuesta inesperada del servidor (404)" },
    });
    tree = await mount(screens[1][1]());
    check("Turbo › En curso: lo de mañana no se mezcla con hoy", !textOf(tree).includes("Turbo #20"));
    tree = await press(tree, "Mañana");
    check("Turbo › Mañana: mis Turbos programados", textOf(tree).includes("Programados para mañana") && textOf(tree).includes("Turbo #20"));
    check("Turbo › Mañana: un servidor sin grupos se informa como no soportado, no como error", textOf(tree).includes("todavía no agrupa los Turbos") && !textOf(tree).includes("Respuesta inesperada"));
    tree = await press(tree, "Tomar Turbos de mañana disponibles");
    check("Turbo › Mañana: acceso a los Turbos de mañana para tomar", js(lastNav()) === js(["navigate", "TurboTomorrowScreen"]));

    // Errores reales: se muestran como error, no como «no tenés nada».
    setEnviosApi({
      [`GET /v2/routes/mine?date=${TODAY}`]: { ok: false, status: 500, error: "Error interno del servidor" },
      "GET /v2/turbo/groups/mine": { ok: false, status: 500, error: "Falla en grupos" },
    });
    tree = await mount(screens[1][1]());
    let e = textOf(tree);
    check("Error: sin los recorridos de hoy, el error con «Reintentar» (no «sin recorridos»)", e.includes("Error interno del servidor") && e.includes("Reintentar") && !e.includes("No tenés Turbos en curso"), e.slice(0, 300));
    tree = await press(tree, "Flex");
    e = textOf(tree);
    check("Error: en Flex tampoco dice que no hay repartos", e.includes("Error interno del servidor") && !e.includes("No tenés recorridos de reparto abiertos"));
    setEnviosApi({ "GET /v2/turbo/groups/mine": { ok: false, status: 500, error: "Falla en grupos" } });
    tree = await mount(screens[1][1]());
    check("Error: un 5xx de grupos es un error a la vista, no «no soportado»", textOf(tree).includes("Falla en grupos") && !textOf(tree).includes("todavía no agrupa"));
    setEnviosApi({ [`GET /v2/routes/mine?date=${shiftIso(TODAY, -3)}`]: new Error("sin red") });
    tree = await press(await mount(screens[1][1]()), "Flex");
    check("Error: un día anterior que no se pudo leer se avisa", textOf(tree).includes("No pudimos revisar un día"));
    for (const scheme of ["dark", "light"]) {
      const th = createTheme({ scheme });
      useTheme(th);
      setEnviosApi({ [`GET /v2/routes/mine?date=${TODAY}`]: { ok: false, status: 500, error: "Error interno del servidor" } });
      tree = await mount(screens[1][1]());
      check(`Error ${scheme}: legible`, legibility(tree, th.surfaces.screen).bad.length === 0, legibility(tree, th.surfaces.screen).bad.join(" · "));
    }
    useTheme(dark);

    // Cargando: mientras no llegan los de hoy.
    setEnviosApi({ [`GET /v2/routes/mine?date=${TODAY}`]: new Promise(() => {}) });
    tree = await press(await mount(screens[1][1]()), "Flex");
    check("Cargando: «Cargando recorridos…» y sin «no tenés»", textOf(tree).includes("Cargando recorridos") && !textOf(tree).includes("No tenés recorridos de reparto abiertos"));

    // Envíos en recorrido sin recorrido abierto a la vista: se avisa (no se esconde).
    setEnviosApi({ [`GET /v2/routes/mine?date=${TODAY}`]: { ok: true, routes: [] }, [`GET /v2/routes/mine?date=${YESTERDAY}`]: { ok: true, routes: [] } });
    envios.currentDeliveries = [{ id: 40, numero_tracking: "T40", direccion: "Viamonte 40", nombre_fantasia: "Tienda", ops_status: "OUT_FOR_DELIVERY", status_ml: "shipped", updated_at: UPDATED }];
    tree = await press(await mount(screens[1][1]()), "Flex");
    check("Flex: envíos en recorrido sin recorrido abierto a la vista → aviso con «Actualizar» (no se esconden)", textOf(tree).includes("en recorrido y no encontramos su recorrido abierto") && byLabel(tree, "Buscar más atrás").length === 0 && textOf(tree).includes("Actualizar"));
    check("Flex: sin nada en la calle, sin «Continuar»", !byLabel(tree, "Continuar ").length);
    setEnviosApi({ [`GET /v2/routes/mine?date=${TODAY}`]: { ok: true, routes: [] }, [`GET /v2/routes/mine?date=${YESTERDAY}`]: { ok: true, routes: [] } });
    envios.currentDeliveries = [{ id: 41, numero_tracking: "T41", direccion: "Viamonte 41", nombre_fantasia: "Tienda", ops_status: "ASSIGNED_TO_ROUTE", is_turbo: true, updated_at: UPDATED }];
    tree = await mount(screens[1][1]());
    check("Turbo: un Turbo en recorrido sin el recorrido a la vista también se avisa", textOf(tree).includes("en recorrido y no encontramos su recorrido abierto") && !textOf(tree).includes("No tenés Turbos en curso"));

    // Sin Turbo habilitado ni Turbos: no aparece la modalidad.
    setEnviosApi({ "POST /driver/availability/get": { ok: true, turbo_enabled: false }, [`GET /v2/routes/mine?date=${TODAY}`]: { ok: true, routes: [ROUTES[0]] } });
    envios.currentDeliveries = DELIVERIES.filter((d: any) => d.metodo_envio !== "turbo");
    tree = await mount(screens[1][1]());
    check("Sin Turbo habilitado ni Turbos: arranca en Flex y no muestra Turbo", !all(tree, (x) => x.props?.accessibilityRole === "tab").some((x) => textOf(x) === "Turbo") && textOf(tree).includes("Reparto #11"));
    envios.currentDeliveries = DELIVERIES;

    // Cerrar sesión desmonta el stack del chofer: lo leído no queda para el próximo.
    // (Sin el vaciado de cada montaje de la prueba: lo tiene que hacer el stack.)
    {
      const { DriverStackNavigator } = L("src/Presentation/navigator/DriverStackNavigator.tsx");
      const keep = resetCaches;
      setEnviosApi();
      await mount(screens[1][1]());
      resetCaches = () => {};
      await mount(RealReact.createElement(DriverStackNavigator));
      await mount(RealReact.createElement("View"));
      setEnviosApi({ [`GET /v2/routes/mine?date=${TODAY}`]: new Promise(() => {}) });
      tree = await mount(screens[1][1]());
      check("Sesión: al desmontar el stack del chofer no quedan recorridos del anterior (no hay «Continuar» ni Turbo #12)",
        !byLabel(tree, "Continuar ").length && !textOf(tree).includes("Turbo #12") && api.calls.some((c) => c.startsWith(`GET /v2/routes/mine?date=${TODAY}`)));
      check("Sesión: tampoco el contador de ofertas del anterior antes de leerlo de nuevo", byLabel(tree, "Ofertas")[0]?.props.accessibilityLabel !== "Ofertas: 3 sin contestar" || api.calls.includes("GET /v2/turbo/offers/mine"));
      resetCaches = keep;
    }

    // Barra: Inicio, QR y Alertas.
    nav.calls = [];
    for (const [tab, route] of [["Inicio", "DriverScreen"], ["QR", "DriverScanOptionsScreen"], ["Alertas", "NotificationsScreen"]]) {
      tree = await press(tree, tab);
      check(`Envíos: barra → ${tab}`, js(lastNav()) === js(tabNav(route)));
    }
  }
  {
    nav.calls = [];
    setRoutesApi();
    let tree = await mount(screens[2][1]());
    // Más los grupos Turbo del día (varios Turbos de una tienda se ven como uno).
    check("Recorridos: mismos pedidos a la API", JSON.stringify([...api.calls].sort()) === JSON.stringify([`GET /v2/routes/mine?date=${TODAY}`, "GET /v2/offers/mine", "GET /v2/turbo/offers/mine", `GET /v2/turbo/groups/mine?date=${TODAY}`].sort()), api.calls.join(", "));
    const order = all(tree, (x) => x.type === "Item").map((x) => textOf(x).match(/#\d+/)?.[0]);
    check("Recorridos: sin colectas y en el orden del servidor", JSON.stringify(order) === JSON.stringify(["#11", "#12", "#14"]), order.join(", "));
    const chips = byLabel(tree, "Estado: ").map((x) => x.props.accessibilityLabel);
    check("Recorridos: estado con chip y el texto de siempre", JSON.stringify(chips) === JSON.stringify(["Estado: Asignado", "Estado: En curso", "Estado: Completado"]), chips.join(", "));
    tree = await press(tree, "Turbo #12");
    check("Recorridos: tocar un recorrido abre su detalle", JSON.stringify(lastNav()) === JSON.stringify(["navigate", "RouteDetailScreen", { routeId: 12 }]));
    check("Recorridos: las ofertas no se contestan acá (sin botones duplicados)", !all(tree, (x) => typeof x.props?.onPress === "function" && ["Aceptar", "No"].includes(textOf(x))).length);
    tree = await press(tree, "2 ofertas sin contestar");
    check("Recorridos: el acceso con el contador (Turbo + recorrido) abre Alertas › Ofertas", JSON.stringify(lastNav()) === JSON.stringify(["navigate", "NotificationsScreen", { tab: "offers" }]));
  }

  const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);

  // 5) Alertas: tono por tipo, no leídas, detalle y acciones de siempre.
  {
    const t = createTheme({ scheme: "dark" });
    useTheme(t);
    nav.calls = []; setDriverApi();
    let tree = await mount(screens[3][1]());
    const txt = textOf(tree);
    check("Alertas: cuenta las sin leer", txt.includes("2 notificaci") && txt.includes("sin leer"));
    check("Alertas: la más nueva primero", txt.indexOf("Colecta asignada") < txt.indexOf("Mantenimiento programado"));
    const icon = (title: string) => all(pressable(tree, title), (x) => x.type === "Ionicons")[0].props.color;
    check("Alertas: tono por tipo (aceptado, rechazado, quitada, info, asignada)",
      icon("Envío aceptado") === t.status.confirmed.icon && icon("Envío rechazado") === t.status.rejected.icon &&
      icon("Colecta quitada") === t.status.pending.icon && icon("Mantenimiento") === t.status.neutral.icon && icon("MAÑANERO 02 para hoy") === t.status.inTransit.icon);
    check("Alertas: punto en las 2 sin leer", all(tree, (x) => x.type === "View" && flat(x.props.style).width === 7 && flat(x.props.style).backgroundColor === t.status.rejected.text).length === 2);
    tree = await press(tree, "Marcar leídas");
    tree = await press(tree, "Vaciar");
    check("Alertas: marcar leídas y vaciar llaman al contexto", same(notis.calls, [["markAllRead"], ["clear"]]));
    notis.calls = []; api.calls = [];
    tree = await press(tree, "MAÑANERO 02 para hoy");
    const modal = () => all(tree, (x) => x.type === "Modal")[0];
    check("Alertas: abrir marca leída y consulta el recorrido en vivo", same(notis.calls, [["markRead", "a"]]) && api.calls.includes("GET /v2/routes/31"));
    check("Alertas: el detalle muestra la colecta", !!modal() && textOf(modal()).includes("MAÑANERO 02"));
    tree = await press(modal(), "Ver colecta");
    check("Alertas: «Ver colecta» abre el detalle del recorrido", same(lastNav(), ["navigate", "RouteDetailScreen", { routeId: 31, name: "MAÑANERO 02" }]) && !modal());
    tree = await press(tree, "Retiro a 2 km");
    nav.calls = [];
    tree = await press(modal(), "Ver ofertas");
    check("Alertas: Turbo → la pestaña Ofertas, sin salir de Alertas", !nav.calls.length && !modal() && textOf(tree).includes("Si no contestás a tiempo")
      && all(tree, (x) => x.props?.accessibilityRole === "tab" && x.props?.accessibilityState?.selected && textOf(x).startsWith("Ofertas")).length === 1);
    tree = await press(tree, "Notificaciones");
    check("Alertas: «Notificaciones» vuelve a la lista", textOf(tree).includes("TARDE 01") && !textOf(tree).includes("Si no contestás a tiempo"));
    tree = await press(tree, "TARDE 01");
    tree = await press(modal(), "Ver colectas");
    check("Alertas: colecta quitada → Colectas", same(lastNav(), ["navigate", "CollectionsScreen"]));
    notis.calls = [];
    tree = await press(tree, "Mantenimiento programado");
    tree = await press(modal(), "Eliminar");
    check("Alertas: eliminar quita esa alerta (ya leída: no se vuelve a marcar)", same(notis.calls, [["remove", "f"]]));
    for (const [tab, route] of [["Inicio", "DriverScreen"], ["Envíos", "EnviosScreen"], ["QR", "DriverScanOptionsScreen"]]) {
      tree = await press(tree, tab);
      check(`Alertas: barra → ${tab}`, same(lastNav(), tabNav(route)));
    }
    for (const scheme of ["dark", "light"]) for (const style of VISUAL_STYLES) {
      const th = createTheme({ scheme, style });
      useTheme(th); setDriverApi();
      tree = await mount(screens[3][1]());
      tree = await press(tree, "MAÑANERO 02 para hoy");
      const { bad, texts } = legibility(modal(), th.surfaces.screen);
      check(`Alertas ${scheme}/${style}: detalle legible (${texts} textos)`, texts > 5 && !bad.length, bad.join(" · "));
      const rowStyle = flat(pressable(tree, "Envío aceptado").props.style);
      check(`Alertas ${scheme}/${style}: fila del tema`, style === "minimal" ? rowStyle.backgroundColor === "transparent" && rowStyle.borderBottomWidth === th.separator.width : rowStyle.backgroundColor === th.surfaces.card);
    }
  }

  // 6) Mi domicilio: los mismos pedidos y validaciones.
  {
    const t = createTheme({ scheme: "light", style: "marble" });
    useTheme(t);
    nav.calls = []; alerts.length = 0; setDriverApi();
    let tree = await mount(screens[4][1]());
    check("Mi domicilio: lee el domicilio cargado", textOf(tree).includes("Lavalle 300") && api.calls[0] === "GET /v2/driver-home/me");
    all(tree, (x) => x.type === "TextInput")[0].props.onChangeText("Lavalle 300, CABA");
    tree = await settle();
    byLabel(tree, "Buscar dirección")[0].props.onPress();
    tree = await settle();
    check("Mi domicilio: busca con el mismo pedido", api.calls.some((c) => c.startsWith("GET /v2/driver-home/geo/search?")));
    check("Mi domicilio: con un resultado lo propone", textOf(tree).includes("Se guarda:"));
    tree = await press(tree, "Guardar domicilio");
    check("Mi domicilio: guarda con PUT y avisa", api.calls.includes("PUT /v2/driver-home/me") && alerts.some((a) => a[0] === "Domicilio guardado"));
    tree = await press(tree, "Borrar");
    check("Mi domicilio: borrar pide confirmación (sin borrar)", alerts[alerts.length - 1][0] === "Borrar domicilio" && api.calls.filter((c) => c === "PUT /v2/driver-home/me").length === 1);
    tree = await press(tree, "Estoy en mi casa");
    const err = all(tree, (x) => x.type === "Text" && textOf(x).startsWith("Sin permiso de ubicación"))[0];
    check("Mi domicilio: sin permiso, el error de siempre con el rojo del tema", !!err && flat(err.props.style).color === t.status.rejected.text);
    check("Mi domicilio: el error es legible", legibility(tree, t.surfaces.screen).bad.length === 0, legibility(tree, t.surfaces.screen).bad.join(" · "));
    tree = await press(tree, "Mi cuenta");
    check("Mi domicilio: volver", same(lastNav(), ["goBack"]));
  }

  // 7) Turbo: contador y urgencia visibles en los tres estilos; mismos pedidos.
  for (const style of VISUAL_STYLES) {
    const t = createTheme({ scheme: "light", style });
    useTheme(t);
    setDriverApi();
    const tree = await mount(screens[5][1]());
    const card = (id: number) => all(tree, (x) => x.type === "View" && flat(x.props.style).borderWidth === 1 && textOf(x).includes(id === 90 ? "Tienda Turbo" : "Tienda Apurada"))[0];
    const [calm, urgent] = [flat(card(90).props.style), flat(card(91).props.style)];
    check(`Turbo ${style}: la oferta conserva el contorno`, calm.borderWidth === 1 && calm.borderColor === t.colors.primary);
    check(`Turbo ${style}: la que vence pronto se marca en rojo`, urgent.borderWidth === 1 && urgent.borderColor === t.status.rejected.text);
    const badge = all(card(91), (x) => x.type === "Text" && /s para responder/.test(textOf(x)))[0];
    check(`Turbo ${style}: contador urgente en rojo y con cifras fijas`, flat(badge.props.style).color === t.status.rejected.text && flat(badge.props.style).fontVariant?.[0] === "tabular-nums");
  }
  {
    useTheme(createTheme({ scheme: "dark" }));
    nav.calls = []; setDriverApi();
    let tree = await mount(screens[5][1]());
    check("Turbo: consulta las mismas ofertas (y la habilitación, una vez al entrar)", api.calls.includes("GET /v2/turbo/offers/mine") && api.calls.filter((c) => c === "POST /driver/availability/get").length === 1);
    const card90 = () => all(tree, (x) => x.type === "View" && flat(x.props.style).borderWidth === 1 && textOf(x).includes("Tienda Turbo"))[0];
    api.calls = []; gpsPolicy.refreshes = 0;
    pressable(card90(), "Acepto").props.onPress();
    tree = await settle();
    check("Turbo: aceptado, pregunta la política del GPS (un Turbo asignado lo mantiene prendido)", gpsPolicy.refreshes === 1, String(gpsPolicy.refreshes));
    check("Turbo: aceptar hace el mismo pedido y abre el recorrido", api.calls[0] === "POST /v2/turbo/offers/90/accept" && same(lastNav(), ["navigate", "RouteDetailScreen", { routeId: 90 }]));
    setDriverApi();
    tree = await mount(screens[5][1]());
    api.calls = [];
    pressable(card90(), "Paso").props.onPress();
    tree = await settle();
    check("Turbo: pasar hace el mismo pedido y saca la oferta", api.calls[0] === "POST /v2/turbo/offers/90/decline" && !textOf(tree).includes("Tienda Turbo"));

    // La cuenta regresiva la manda el servidor (seconds_left): con el reloj del
    // teléfono adelantado, expires_at ya pasó pero la oferta sigue viva.
    setDriverApi();
    api.replies["GET /v2/turbo/offers/mine"] = { ok: true, offers: [{ ...turbos()[0], expires_at: new Date(Date.now() - 60_000).toISOString(), seconds_left: 40 }] };
    tree = await mount(screens[5][1]());
    const left = textOf(all(card90(), (x) => x.type === "Text" && /para responder|vencida/.test(textOf(x)))[0]);
    check("Turbo: con el reloj del teléfono adelantado cuenta con seconds_left (no «vencida»)", /^(39|40) s para responder$/.test(left), left);
    check("Turbo: y «Acepto» queda habilitado", pressable(card90(), "Acepto").props.disabled === false);

    // «Acepto» sin respuesta: la tarjeta queda confirmando y se reintenta; el
    // servidor contesta «ya es tuyo» y se abre el recorrido.
    setDriverApi();
    api.replies["POST /v2/turbo/offers/90/accept"] = [new Error("sin red"), { ok: true, already: true, route: { id: 90 } }];
    tree = await mount(screens[5][1]());
    nav.calls = []; api.calls = [];
    pressable(card90(), "Acepto").props.onPress();
    tree = await settle();
    check("Turbo: sin respuesta al aceptar, la tarjeta queda «Confirmando el Turbo…» y no navega", textOf(card90()).includes("Confirmando el Turbo") && !nav.calls.length, textOf(card90()));
    check("Turbo: mientras confirma, las otras ofertas no se pueden aceptar", all(tree, (x) => x.type === "Pressable" && textOf(x) === "Acepto").every((x) => x.props.disabled === true));
    await new Promise((r) => setTimeout(r, 1700));
    tree = await settle();
    check("Turbo: el reintento responde «ya es tuyo» y abre el recorrido", api.calls.filter((c) => c === "POST /v2/turbo/offers/90/accept").length === 2 && same(lastNav(), ["navigate", "RouteDetailScreen", { routeId: 90 }]), api.calls.join(", "));

    // Ningún intento responde: aviso con «Reintentar» y «Ver recorridos».
    setDriverApi();
    api.replies["POST /v2/turbo/offers/90/accept"] = [new Error("sin red"), new Error("sin respuesta en 15000 ms"), new Error("sin red"), { ok: true, route: { id: 90 } }];
    tree = await mount(screens[5][1]());
    nav.calls = []; api.calls = [];
    pressable(card90(), "Acepto").props.onPress();
    await new Promise((r) => setTimeout(r, 3300));
    tree = await settle();
    check("Turbo: sin confirmar después de 3 intentos, lo dice y ofrece «Reintentar» y «Ver recorridos»", textOf(card90()).includes("No pudimos confirmar el Turbo #90") && api.calls.filter((c) => c.endsWith("/90/accept")).length === 3 && !nav.calls.length, textOf(card90()));
    tree = await press(card90(), "Ver recorridos");
    check("Turbo: «Ver recorridos» abre Recorridos", same(lastNav(), ["navigate", "RoutesScreen"]));
    tree = await press(card90(), "Reintentar");
    check("Turbo: «Reintentar» vuelve a aceptar y abre el recorrido", same(lastNav(), ["navigate", "RouteDetailScreen", { routeId: 90 }]));

    // Respuesta final del servidor: la tarjeta se va con su mensaje, sin reintentar.
    setDriverApi();
    api.replies["POST /v2/turbo/offers/90/accept"] = { ok: false, status: 409, code: "TAKEN", error: "ya lo tomó otro chofer" };
    tree = await mount(screens[5][1]());
    api.calls = []; gpsPolicy.refreshes = 0;
    pressable(card90(), "Acepto").props.onPress();
    tree = await settle();
    check("Turbo: si el Turbo ya no está (409), no pregunta la política del GPS", gpsPolicy.refreshes === 0, String(gpsPolicy.refreshes));
    check("Turbo: 409 TAKEN saca la tarjeta con el mensaje del servidor, sin reintentar", !textOf(tree).includes("Tienda Turbo") && textOf(tree).includes("ya lo tomó otro chofer") && api.calls.filter((c) => c.endsWith("/accept")).length === 1);

    // «Paso» sin respuesta: la tarjeta sigue (si no, vuelve en el próximo sondeo).
    setDriverApi();
    api.replies["POST /v2/turbo/offers/90/decline"] = new Error("sin red");
    tree = await mount(screens[5][1]());
    pressable(card90(), "Paso").props.onPress();
    tree = await settle();
    check("Turbo: si «Paso» no llega, la tarjeta sigue y avisa en castellano", !!card90() && textOf(tree).includes("No se pudo avisar que pasás") && textOf(tree).includes("Sin conexión"), textOf(tree));
    setDriverApi();
    api.replies["POST /v2/turbo/offers/90/decline"] = { ok: false, status: 409, code: "NOT_OFFERED", error: "no tenés una oferta pendiente de este turbo" };
    tree = await mount(screens[5][1]());
    pressable(card90(), "Paso").props.onPress();
    tree = await settle();
    check("Turbo: «Paso» de una oferta que ya no está (409) la saca", !card90());
  }

  // 7b) Bandeja de ofertas: Turbos, lotes y recorridos ofrecidos en una sola
  // lista, lo que vence primero arriba; cada uno con su contrato de siempre.
  {
    const js = (x: any) => JSON.stringify(x);
    useTheme(createTheme({ scheme: "dark" }));
    const withRouteOffer = () => { setDriverApi(); api.replies["GET /v2/offers/mine"] = { ok: true, offers: [{ ...ROUTE_OFFER, seconds_left: 60 }] }; };
    const routeCard = (tree: any) => all(tree, (x) => x.type === "View" && flat(x.props.style).borderWidth === 1 && textOf(x).includes("Calle 1"))[0];
    withRouteOffer(); nav.calls = [];
    let tree = await mount(screens[5][1]());
    const order = all(tree, (x) => x.type === "Item").map((x) => textOf(x).match(/Tienda Apurada|Calle 1|Tienda Turbo/)?.[0]);
    check("Bandeja: Turbos y recorridos juntos, lo que vence primero arriba", js(order) === js(["Tienda Apurada", "Calle 1", "Tienda Turbo"]), order.join(", "));
    check("Bandeja: es la pestaña Ofertas de Alertas (Turbos y recorridos)", textOf(tree).includes("Alertas") && textOf(tree).includes("Turbos y recorridos ofrecidos"));
    check("Bandeja: pide las dos fuentes de siempre", api.calls.includes("GET /v2/turbo/offers/mine") && api.calls.includes("GET /v2/offers/mine"), api.calls.join(", "));
    check("Bandeja: el recorrido ofrecido muestra envíos, direcciones y plazo", textOf(routeCard(tree)).includes("4 envíos") && textOf(routeCard(tree)).includes("Calle 1") && /para responder/.test(textOf(routeCard(tree))));
    api.calls = []; gpsPolicy.refreshes = 0;
    api.replies["POST /v2/offers/77/accept"] = { ok: true };
    tree = await press(routeCard(tree), "Aceptar");
    check("Bandeja: aceptar un recorrido usa POST /v2/offers/77/accept y abre el recorrido", api.calls[0] === "POST /v2/offers/77/accept" && js(lastNav()) === js(["navigate", "RouteDetailScreen", { routeId: 77 }]) && gpsPolicy.refreshes === 1, api.calls.join(", "));
    withRouteOffer();
    tree = await mount(screens[5][1]());
    api.calls = [];
    tree = await press(routeCard(tree), "Rechazar");
    check("Bandeja: rechazar usa POST /v2/offers/77/decline y saca la tarjeta", api.calls[0] === "POST /v2/offers/77/decline" && !routeCard(tree));
    withRouteOffer();
    api.replies["POST /v2/offers/77/accept"] = { ok: false, status: 409, error: "La oferta ya no está disponible" };
    tree = await mount(screens[5][1]());
    tree = await press(routeCard(tree), "Aceptar");
    check("Bandeja: 409 saca la tarjeta con el mensaje del servidor", !routeCard(tree) && textOf(tree).includes("La oferta ya no está disponible"));
    withRouteOffer();
    api.replies["POST /v2/offers/77/accept"] = new Error("sin red");
    tree = await mount(screens[5][1]());
    api.calls = []; nav.calls = [];
    tree = await press(routeCard(tree), "Aceptar");
    check("Bandeja: sin respuesta al aceptar un recorrido no se reintenta solo y lo dice", api.calls.filter((c) => c === "POST /v2/offers/77/accept").length === 1 && !!routeCard(tree) && textOf(tree).includes("No pudimos confirmar el recorrido") && !nav.calls.length);
    setDriverApi();
    api.replies["GET /v2/offers/mine"] = { ok: false, status: 500, error: "Falla de ofertas" };
    tree = await mount(screens[5][1]());
    check("Bandeja: si fallan los recorridos ofrecidos, los Turbos se ven igual y el error está a la vista", textOf(tree).includes("Tienda Turbo") && textOf(tree).includes("No se pudieron cargar los recorridos ofrecidos") && textOf(tree).includes("Falla de ofertas"));
    setDriverApi();
    api.replies["GET /v2/turbo/offers/mine"] = { ok: true, offers: turbos().map((o) => ({ ...o, group_id: 7 })) };
    tree = await mount(screens[5][1]());
    check("Bandeja: un lote va en una sola tarjeta", textOf(tree).includes("Lote de 2 Turbos") && all(tree, (x) => x.type === "Item").length === 1);
    setDriverApi();
    api.replies["GET /v2/turbo/offers/mine"] = { ok: true, offers: [] };
    tree = await mount(screens[5][1]());
    check("Bandeja: vacía, lo dice", textOf(tree).includes("No tenés ofertas ahora"));
    for (const scheme of ["dark", "light"]) {
      const th = createTheme({ scheme });
      useTheme(th);
      withRouteOffer();
      tree = await mount(screens[5][1]());
      check(`Bandeja ${scheme}: legible con Turbos y recorridos`, legibility(tree, th.surfaces.screen).bad.length === 0, legibility(tree, th.surfaces.screen).bad.join(" · "));
    }
  }

  // 7c) Inicio: la misión activa arriba (varias a la vez), acceso a ofertas
  // con el contador, y las ofertas que llegan con la app abierta como aviso
  // que no bloquea.
  {
    const js = (x: any) => JSON.stringify(x);
    const dark = createTheme({ scheme: "dark" });
    useTheme(dark);
    const homeEl = () => RealReact.createElement(RealReact.Fragment, null,
      RealReact.createElement(HomeScreen, { navigation: nav, route: { params: {} } }),
      RealReact.createElement(OfferBanner));
    setEnviosApi(); nav.calls = []; alerts.length = 0; push.handlers = null;
    let tree = await mount(homeEl());
    const txt = textOf(tree);
    check("Inicio: misión activa con lo que sigue y el progreso", ["EN CURSO", "Reparto #8", "Desde ayer", "Entregá en Paso 5", "1 de 3 paradas"].every((x) => txt.includes(x)), txt.slice(0, 400));
    // Diseño de Inicio (nov-2026): Turbo se maneja desde el rayito (panel), no con una tarjeta.
    check("Inicio: la misión arriba y el historial abajo; Turbo en el rayito, con el panel cerrado", txt.indexOf("EN CURSO") >= 0 && txt.indexOf("EN CURSO") < txt.indexOf("Historial completo") && byLabel(tree, "Opciones Turbo").length === 1 && !txt.includes("Disponible para Turbo"), txt.slice(0, 300));
    check("Inicio: sin tarjeta de ofertas; el contador va en «Alertas» de la barra", !byLabel(tree, "Ofertas").length && byLabel(tree, "Alertas: 3").length === 1);
    check("Inicio: Turbo compacto, sin los contadores «Llevás…»", !txt.includes("Llevás") && !txt.includes("de 10 a la mañana"));
    check("Inicio: el historial de rendimiento a la vista, con su período", txt.includes("Historial completo"));
    check("Inicio: sin envíos en el historial no se muestran ceros como medición («Atención», 0%)",
      txt.includes("Todavía no hay envíos en tu historial para medir el rendimiento.") && !txt.includes("Atención") && !txt.includes("0%"), txt.slice(-300));
    envios.error = "Network Error";
    check("Inicio: si el historial no carga, lo dice (sin ceros)", textOf(await mount(homeEl())).includes("No pudimos cargar tu historial"));
    envios.error = "No se encontraron envíos Flex para: driver1";
    check("Inicio: «No se encontraron…» del legacy es historial vacío, no una falla", textOf(await mount(homeEl())).includes("Todavía no hay envíos en tu historial"));
    envios.error = null;
    tree = await mount(homeEl());
    tree = await press(tree, "Continuar recorrido");
    check("Inicio: «Continuar recorrido» abre el recorrido", js(lastNav()) === js(["navigate", "RouteDetailScreen", { routeId: 8 }]));
    const [second] = byLabel(tree, "Continuar Turbo #12");
    check("Inicio: el segundo recorrido en la calle, en una fila", !!second);
    second.props.onPress();
    check("Inicio: la fila abre ese recorrido", js(lastNav()) === js(["navigate", "RouteDetailScreen", { routeId: 12 }]));
    byLabel(tree, "Alertas: 3")[0].props.onPress();
    check("Inicio: «Alertas» de la barra abre Alertas", js(lastNav()) === js(tabNav("NotificationsScreen")));
    // Deslizar hacia abajo en Inicio: vuelve a pedir recorridos y ofertas al momento;
    // sin red, lo que se veía queda con el aviso.
    {
      tree = await mount(homeEl());
      const sv = () => all(tree, (x) => x.type === "ScrollView" && !!x.props.refreshControl)[0];
      check("Inicio: se puede deslizar para actualizar", !!sv());
      api.calls = [];
      await sv().props.refreshControl.props.onRefresh(); tree = await settle();
      check("Inicio: actualizar vuelve a pedir los recorridos y las ofertas (sin esperar la caché)",
        api.calls.some((c) => c.startsWith(`GET /v2/routes/mine?date=${TODAY}`)) && api.calls.includes("GET /v2/turbo/offers/mine") && api.calls.includes("GET /v2/offers/mine"), api.calls.join(", "));
      check("Inicio: al terminar, el indicador se apaga", sv().props.refreshControl.props.refreshing === false);
      api.replies[`GET /v2/routes/mine?date=${TODAY}`] = new Error("Network request failed");
      await sv().props.refreshControl.props.onRefresh(); tree = await settle();
      const after = textOf(tree);
      check("Inicio: actualizar sin red deja los recorridos que se veían y avisa", after.includes("Reparto #8") && /Sin conexión|No se pudieron cargar tus recorridos/.test(after) && sv().props.refreshControl.props.refreshing === false, after.slice(0, 300));
      setEnviosApi();
    }
    for (const scheme of ["dark", "light"]) {
      const th = createTheme({ scheme });
      useTheme(th);
      tree = await settle();
      const card = all(tree, (x) => x.type === "View" && textOf(x).startsWith("EN CURSO") && flat(x.props.style).backgroundColor === th.surfaces.card)[0];
      check(`Inicio ${scheme}: tarjeta de misión legible`, !!card && legibility(card, th.surfaces.screen).bad.length === 0, card ? legibility(card, th.surfaces.screen).bad.join(" · ") : "sin tarjeta");
      byLabel(tree, "Opciones Turbo")[0].props.onPress(); tree = await settle();
      const panel = all(tree, (x) => x.type === "Modal" && textOf(x).includes("Ver ofertas"))[0];
      check(`Inicio ${scheme}: panel Turbo del rayito legible`, !!panel && legibility(panel, th.surfaces.screen).bad.length === 0, panel ? legibility(panel, th.surfaces.screen).bad.join(" · ") : "sin panel");
      byLabel(tree, "Cerrar opciones Turbo")[0].props.onPress(); tree = await settle();
    }
    useTheme(dark);

    // Ofertas que llegan con la app abierta: aviso arriba, sin diálogo.
    check("Inicio: se registran los avisos de push", !!push.handlers?.onTurboOffer && !!push.handlers?.onRouteNotice);
    // Las ofertas se gestionan en Ofertas: el push no se repite en Notificaciones; un aviso de coordinación sí.
    notis.calls = [];
    for (const kind of ["TURBO_OFFER", "ROUTE_OFFER", "PICKUP_ASSIGNED"]) push.handlers.onAny({ kind, title: kind, body: "", data: {} });
    check("Notificaciones: una oferta (Turbo o recorrido) no se agrega a la lista; un aviso de coordinación sí",
      JSON.stringify(notis.calls.filter((c: any[]) => c[0] === "add").map((c: any[]) => c[1].kind)) === JSON.stringify(["PICKUP_ASSIGNED"]), JSON.stringify(notis.calls));
    nav.calls = []; alerts.length = 0;
    push.handlers.onTurboOffer({ routeId: 90, source: "received", raw: { storeName: "Tienda Uno" } });
    tree = await settle();
    const banner = () => byLabel(tree, "Turbo disponible. Ver ofertas")[0];
    check("Push Turbo con la app abierta: aviso que no bloquea (sin diálogo ni cambio de pantalla)", !alerts.length && !nav.calls.length && !!banner() && textOf(tree).includes("Tienda Uno. El primero que acepta se lo queda."));
    for (const scheme of ["dark", "light"]) {
      const th = createTheme({ scheme });
      useTheme(th);
      tree = await settle();
      const node = all(tree, (x) => x.props?.accessibilityRole === "alert")[0];
      check(`Aviso de oferta ${scheme}: legible`, !!node && legibility(node, th.surfaces.screen).bad.length === 0, node ? legibility(node, th.surfaces.screen).bad.join(" · ") : "sin aviso");
    }
    useTheme(dark);
    banner().props.onPress();
    tree = await settle();
    check("Aviso: tocarlo abre Alertas › Ofertas y se cierra", js(lastNav()) === js(["navigate", "NotificationsScreen", { tab: "offers" }]) && !banner());
    push.handlers.onRouteNotice({ kind: "ROUTE_OFFER", routeId: 77, source: "received", raw: {} });
    tree = await settle();
    check("Push recorrido ofrecido: aviso, sin diálogo", !alerts.length && byLabel(tree, "Te ofrecieron un recorrido. Ver ofertas").length === 1);
    byLabel(tree, "Cerrar aviso")[0].props.onPress();
    tree = await settle();
    check("Aviso: se puede cerrar", !byLabel(tree, "Te ofrecieron un recorrido").length);
    nav.calls = [];
    push.handlers.onRouteNotice({ kind: "ROUTE_OFFER", routeId: 77, source: "response", raw: {} });
    push.handlers.onTurboOffer({ routeId: 90, source: "response", raw: {} });
    check("Push tocada (recorrido o Turbo): abre Alertas › Ofertas", js(nav.calls) === js([["navigate", "NotificationsScreen", { tab: "offers" }], ["navigate", "NotificationsScreen", { tab: "offers" }]]), js(nav.calls));
    push.handlers.onRouteNotice({ kind: "PICKUP_ASSIGNED", routeId: 31, source: "received", raw: {} });
    check("Push colecta asignada: sigue con su confirmación de siempre", alerts.length === 1 && alerts[0][0] === "Colecta asignada");

    // Sin nada en la calle: sin tarjeta de misión.
    setEnviosApi({ [`GET /v2/routes/mine?date=${TODAY}`]: { ok: true, routes: [ROUTES[0]] }, [`GET /v2/routes/mine?date=${YESTERDAY}`]: { ok: true, routes: [] } });
    tree = await mount(homeEl());
    check("Inicio: sin recorridos en la calle, sin misión (y el contador de ofertas sigue en la barra)", !textOf(tree).includes("EN CURSO") && byLabel(tree, "Alertas: 3").length === 1);
  }


  // 8) QR: mismas opciones y destinos; Colectar sigue derivando a LightData,
  // ahora con el modal de Lynx «Registro de colecta» (no un diálogo del sistema).
  {
    const LightDataModal = L("src/Presentation/components/driver/CollectInLightDataModal.tsx").default;
    const { hideCollectInLightData } = L("src/Presentation/views/driver/collectionMode.ts");
    for (const scheme of ["dark", "light"]) {
      const th = createTheme({ scheme, style: "minimal" });
      useTheme(th);
      nav.calls = []; alerts.length = 0; hideCollectInLightData();
      let tree = await mount(RealReact.createElement(RealReact.Fragment, null, screens[6][1](), RealReact.createElement(LightDataModal)));
      const modal = () => all(tree, (x) => x.type === "Modal")[0];
      check(`QR ${scheme}: el modal de LightData arranca cerrado`, !modal());
      tree = await press(tree, "Colectar");
      check(`QR ${scheme}: Colectar abre «Registro de colecta» (sin diálogo del sistema ni cámara)`, !!modal() && !alerts.length && !nav.calls.length && textOf(modal()).includes("Registro de colecta"));
      check(`QR ${scheme}: el modal es legible`, legibility(modal(), th.surfaces.screen).bad.length === 0, legibility(modal(), th.surfaces.screen).bad.join(" · "));
      tree = await press(modal(), "Entendido");
      check(`QR ${scheme}: «Entendido» lo cierra`, !modal());
    }
    useTheme(createTheme({ scheme: "dark", style: "minimal" }));
    nav.calls = []; alerts.length = 0;
    let tree = await mount(screens[6][1]());
    for (const [label, call] of [["Asignar envío", ["navigate", "DriverScanScreen", { mode: "asignarme" }]], ["Planta", ["navigate", "DriverScanScreen", { mode: "planta" }]], ["Pendientes", ["navigate", "EnviosScreen"]]] as const) {
      tree = await press(tree, label);
      check(`QR: ${label}`, same(lastNav(), call));
    }
  }

  // 9) Escaneo: visor oscuro fijo sobre la cámara; permiso con la apariencia elegida.
  {
    const { DEFAULT_THEME } = L("src/Presentation/theme/FixedTheme.tsx");
    const light = createTheme({ scheme: "light", style: "marble", radius: "rounded" });
    useTheme(light);
    camera.permission = { granted: true };
    let tree = await mount(RealReact.createElement(Scan, { navigation: nav, route: { params: { mode: "asignarme" } } }));
    const cam = all(tree, (x) => x.type === "CameraView")[0];
    check("Escaneo: la cámara lee QR igual que antes", !!cam && same(cam.props.barcodeScannerSettings, { barcodeTypes: ["qr"] }) && typeof cam.props.onBarcodeScanned === "function");
    const bgs = all(tree, () => true).map((x) => flat(x.props.style).backgroundColor);
    check("Escaneo: el visor sigue oscuro, pero la barra de abajo sigue el tema del chofer (claro)", bgs.includes(light.surfaces.cardElevated) && !bgs.includes(DEFAULT_THEME.surfaces.cardElevated));
    check("Escaneo: el visor es legible sobre la cámara", legibility(tree, "#000000").bad.length === 0, legibility(tree, "#000000").bad.join(" · "));
    camera.permission = null;
    camera.request = () => new Promise(() => {}); // el permiso todavía se está pidiendo
    tree = await mount(RealReact.createElement(Scan, { navigation: nav, route: { params: { mode: "planta" } } }));
    const box = all(tree, (x) => x.type === "View" && all(x, (y) => y.type === "LynxPulseLoader").length > 0).pop();
    check("Escaneo: preparando la cámara, con la apariencia elegida", flat(box.props.style).backgroundColor === light.surfaces.screen);
    camera.permission = { granted: true };
  }

  // 9b) Planta: la estantería mueve solo el bulto que quedó en planta, con la
  // regla del Picker (pickerScan). Cada lectura deja su resultado en la
  // tarjeta, sin diálogos: la cámara sigue lista para la siguiente.
  {
    useTheme(createTheme({ scheme: "dark" }));
    const SHELF = "LYNX:SHELF:3f2c1a9e-8b7d-4c6e-9f10-2a3b4c5d6e7f";
    const received = (id: number, tracking: string) => ({
      ok: true, delivery: { id, tracking, store: "Tienda Uno", receiver: "Ana", direccion: null, postal_code: "1000", tipo_envio: "flex", is_turbo: false },
      shelf: { id: 3, code: "NORTE-1", name: null, unclassified: false, suggested: null },
      ops: { from: "ENTERED", to: "SHELVED", transitions: ["ARRIVED_WAREHOUSE", "SHELVED"], already_here: false }, alerts: [],
    });
    const cards: string[] = [];
    const scanAll = async (codes: string[]) => {
      api.calls = []; alerts.length = 0; cards.length = 0;
      let tree = await mount(RealReact.createElement(Scan, { navigation: nav, route: { params: { mode: "planta" } } }));
      for (const data of codes) {
        all(tree, (x) => x.type === "CameraView")[0].props.onBarcodeScanned({ data });
        tree = await settle();
        cards.push(String(all(tree, (x) => x.props?.accessibilityRole === "alert")[0]?.props.accessibilityLabel ?? ""));
      }
    };
    const lastCard = () => cards[cards.length - 1] ?? "";

    api.replies = { "POST /v2/warehouse/receive": [received(1, "T-A"), { ok: false, status: 404, error: "El envío no está en Lynx" }] };
    await scanAll(["46001", "46002", SHELF]);
    check("Planta: si la recepción del siguiente falla, la estantería no mueve el bulto anterior", !api.calls.some((c) => c.startsWith("PUT ")), api.calls.join(", "));
    check("Planta: y pide escanear primero el paquete", lastCard().startsWith("Escaneá primero el paquete"), lastCard());
    check("Planta: sin diálogos", alerts.length === 0, JSON.stringify(alerts));

    api.replies = { "POST /v2/warehouse/receive": { ...received(2, "T-C"), shelf: null, ops: { from: "DELIVERED", to: "DELIVERED", transitions: [], already_here: false }, alerts: [{ code: "CLOSED", text: "Envío entregado" }] } };
    await scanAll(["46003", SHELF]);
    check("Planta: un bulto cerrado no queda para mover", !api.calls.some((c) => c.startsWith("PUT ")), api.calls.join(", "));

    api.replies = { "POST /v2/warehouse/receive": received(1, "T-A"), "PUT /v2/warehouse/deliveries/1/shelf": new Error("sin respuesta en 15000 ms") };
    await scanAll(["46001", SHELF]);
    check("Planta: sin respuesta al mover, avisa que no se sabe si se movió (no «ninguna modificación»)", lastCard().includes("No sabemos si se movió") && !lastCard().includes("No se realizó ninguna modificación"), lastCard());

    api.replies = { "POST /v2/warehouse/receive": received(1, "T-A"), "PUT /v2/warehouse/deliveries/1/shelf": { ok: true, from: "NORTE-1", shelf: { id: 4, code: "NORTE-2", name: null } } };
    await scanAll(["46001", SHELF]);
    check("Planta: bulto y después estantería lo mueve, con el mismo pedido", api.calls.includes("PUT /v2/warehouse/deliveries/1/shelf") && lastCard().startsWith("Estantería NORTE-2"), `${api.calls.join(", ")} | ${lastCard()}`);
    check("Planta: la recepción muestra la estantería", cards[0].startsWith("Estantería NORTE-1. Ingresó a planta"), cards[0]);
    check("Planta: no muestra el contenido leído de la etiqueta", !cards.some((c) => c.includes("Leído") || c.includes(SHELF)), cards.join(" | "));
    // Ya estaba en planta (ops.already_here) y la misma estantería (from = destino):
    // amarillo, sin bip de error. Un error real: rojo con bip de error.
    {
      const already = { ...received(1, "T-A"), ops: { from: "SHELVED", to: "SHELVED", transitions: [], already_here: true } };
      api.replies = {
        "POST /v2/warehouse/receive": [received(1, "T-A"), already, { ok: false, status: 409, error: "El envío está bajo custodia de otro Warehouse" }],
        "PUT /v2/warehouse/deliveries/1/shelf": { ok: true, from: "NORTE-1", shelf: { id: 3, code: "NORTE-1", name: null } },
      };
      sounds.length = 0; signals.length = 0;
      await scanAll(["46001", "46002", SHELF, "46003"]);
      check("Planta ya estaba: amarillo con su estantería", cards[1].startsWith("Estantería NORTE-1. Ya estaba en planta"), cards[1]);
      check("Planta misma estantería: no se movió", cards[2].startsWith("Estantería NORTE-1. Ya estaba en NORTE-1. T-A ya estaba en esa estantería"), cards[2]);
      check("Planta 409: rojo con el motivo (no es duplicado)", cards[3].includes("No se puede recibir este envío") && cards[3].includes("custodia de otro Warehouse"), cards[3]);
      check("Planta: verde, amarillo, amarillo, rojo; sin bip de error en los duplicados", same(signals, ["success", "duplicate", "duplicate", "error"]) && same(sounds, ["success", "error"]), `${signals.join(",")} | ${sounds.join(",")}`);
      check("Planta: escaneos seguidos sin diálogos ni bloqueo", api.calls.length === 4 && alerts.length === 0, api.calls.join(", "));
    }
  }

  // 9b') Picker: recepción en planta y Baúl con el mismo verde / amarillo / rojo.
  {
    const AppTheme = L("src/Presentation/theme/AppTheme.tsx").default;
    const PickerScan = L("src/Presentation/views/picker/PickerScanScreen.tsx").default;
    const PickerBaulScan = L("src/Presentation/views/picker/PickerBaulScanScreen.tsx").default;
    const colorOf = (tree: any, text: string) => flat(all(tree, (x) => x.type === "Text" && textOf(x) === text)[0]?.props.style).color;
    const read = async (tree: any, data: string) => {
      all(tree, (x) => x.type === "CameraView")[0].props.onBarcodeScanned({ data });
      return settle();
    };

    {
      const rec = (already: boolean) => ({
        ok: true, delivery: { id: 1, tracking: "T-A", store: "Tienda Uno", receiver: "Ana", direccion: null, postal_code: "1000", tipo_envio: "flex", is_turbo: false },
        shelf: { id: 3, code: "NORTE-1", name: null, unclassified: false, suggested: null },
        ops: already ? { from: "SHELVED", to: "SHELVED", transitions: [], already_here: true } : { from: "ENTERED", to: "SHELVED", transitions: ["ARRIVED_WAREHOUSE", "SHELVED"], already_here: false },
        alerts: [],
      });
      api.calls = []; alerts.length = 0; sounds.length = 0; signals.length = 0;
      api.replies = { "POST /v2/warehouse/receive": [rec(false), rec(true), { ok: false, status: 404, error: "El envío no está en Lynx" }, rec(false)] };
      let tree = await mount(RealReact.createElement(PickerScan, { navigation: nav, route: { params: { warehouseId: 1 } } }));
      tree = await read(tree, "46001");
      check("Picker recepción: correcto en verde con bip de éxito", colorOf(tree, "Ingresó a planta") === AppTheme.colors.success && same(sounds, ["success"]), sounds.join(","));
      tree = await read(tree, "46002");
      check("Picker recepción: ya estaba en planta en amarillo, sin bip de error", colorOf(tree, "Ya estaba en planta") === AppTheme.colors.warning && same(sounds, ["success"]) && signals[1] === "duplicate", `${sounds.join(",")} | ${signals.join(",")}`);
      tree = await read(tree, "46003");
      check("Picker recepción: error real en rojo con el motivo y bip de error", colorOf(tree, "El envío no está en Lynx") === AppTheme.colors.danger && textOf(tree).includes("El envío no está en Lynx") && sounds[sounds.length - 1] === "error", sounds.join(","));
      tree = await read(tree, "46004");
      check("Picker recepción: después de un error sigue escaneando", colorOf(tree, "Ingresó a planta") === AppTheme.colors.success && api.calls.length === 4 && alerts.length === 0, api.calls.join(", "));
    }

    {
      const parcel = { delivery_id: 7, tracking: "4700", lynx_code: null, store: "Tienda", driver_id: 5, rsd_id: 70, kind: "NOT_DELIVERED", declared_closure: "REENTREGA", attempted: true };
      const lookup = (id: number, parcels: any[], message: string) => ({
        ok: true, delivery: { id, tracking: String(4700 + id), lynx_code: null, store: "Tienda", ops_status: "NOT_DELIVERED" },
        drivers: [{ id: 5, username: "juan", first_name: "Juan", last_name: null }], cash: [], parcels, items: [], to_verify: [], other_warehouse: false, message,
      });
      api.calls = []; alerts.length = 0; sounds.length = 0; signals.length = 0;
      api.replies = {
        "GET /v2/baul/lookup?qr=A7": [lookup(7, [parcel], "Pendiente en el Baúl de Juan: paquete sin entregar que tiene el chofer."), lookup(7, [], "Este envío no tiene nada pendiente en el Baúl.")],
        "GET /v2/baul/lookup?qr=B8": lookup(8, [], "Este envío no tiene nada pendiente en el Baúl."),
        "POST /v2/baul/drivers/5/parcels": { ok: true, destination: "REPARTO", shelf: { code: "C3" } },
      };
      let tree = await mount(RealReact.createElement(PickerBaulScan, { navigation: nav, route: { params: { driverId: 5, name: "Juan" } } }));
      tree = await read(tree, "A7");
      check("Baúl: algo para recibir en verde con bip de éxito", colorOf(tree, "Tiene algo para recibir") === AppTheme.colors.success && same(sounds, ["success"]), sounds.join(","));
      tree = await press(tree, "Recibir paquete");
      check("Baúl: confirmado, sin cambiar el aviso de siempre", textOf(tree).includes("4700: Recibido: va a la estantería C3.") && !textOf(tree).includes("Tiene algo para recibir"), textOf(tree));
      tree = await read(tree, "B8");
      check("Baúl: nada para recibir en rojo con bip de error", colorOf(tree, "No hay nada para recibir") === AppTheme.colors.danger && sounds[sounds.length - 1] === "error", sounds.join(","));
      const soundsBefore = sounds.length;
      tree = await read(tree, "A7");
      check("Baúl: lo recibido acá, otra vez: amarillo y sin bip de error", colorOf(tree, "Este paquete ya fue escaneado") === AppTheme.colors.warning && textOf(tree).includes("Ya recibiste lo pendiente de este envío.") && sounds.length === soundsBefore && signals[signals.length - 1] === "duplicate", `${sounds.join(",")} | ${signals.join(",")}`);
      check("Baúl: no se vuelve a confirmar nada", api.calls.filter((c) => c.startsWith("POST ")).length === 1, api.calls.join(", "));
    }

    // Picker «Consultar» (POST /v2/warehouse/lookup, solo lectura) y el freno de
    // colecta de «Recepcionar» (409 COLECTA_PENDIENTE).
    {
      const js = JSON.stringify;
      const picker = { id: 7, rol: "ADMIN", profile: "PICKER", username: "p" };
      const asUser = (u: any) => contextOverride.set(UserContext, { user: u, isAuthLoading: false });
      const PickerOptions = L("src/Presentation/views/picker/PickerScanOptionsScreen.tsx").default;
      const PickerLookup = L("src/Presentation/views/picker/PickerLookupScreen.tsx").default;
      const hasConsultar = (t: any) => all(t, (x) => typeof x.props?.onPress === "function" && textOf(x).startsWith("Consultar")).length > 0;
      const openMenu = (u: any) => { asUser(u); return mount(RealReact.createElement(PickerOptions, { navigation: nav, route: { params: { warehouseId: 1 } } })); };

      let tree = await openMenu(picker);
      check("Consultar: Picker sin lista de permisos (servidor anterior) lo ve", hasConsultar(tree));
      tree = await openMenu({ ...picker, permissions: ["deposito.recibir"] });
      check("Consultar: sin deposito.ver no se ofrece", !hasConsultar(tree));
      tree = await openMenu({ ...picker, permissions: ["deposito.ver"] });
      nav.calls = [];
      tree = await press(tree, "Consultar");
      check("Consultar: con deposito.ver abre la consulta del depósito", same(lastNav(), ["navigate", "PickerLookupScreen", { warehouseId: 1 }]), js(lastNav()));

      const SHELF_N = "LYNX:SHELF:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
      const SHELF_S = "LYNX:SHELF:bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
      const shelves = { ok: true, warehouse_id: 1, shelves: [
        { id: 3, code: "NORTE-1", name: null, unclassified: false, qr_token: SHELF_N.slice(11) },
        { id: 4, code: "SUR-2", name: null, unclassified: false, qr_token: SHELF_S.slice(11) },
      ] };
      const found = (over: any = {}) => ({
        ok: true,
        delivery: { id: 61, tracking: "46100", lynx_code: null, store: "Tienda Uno", receiver: "Ana", address: "Calle 1", locality: "CABA", postal_code: "1000", ops_status: "SHELVED", has_coords: true },
        expected_shelf: { id: 3, code: "NORTE-1", name: null, unclassified: false, matched_by: "postal_code" },
        by_postal_code: null, current_shelf: { id: 3, code: "NORTE-1", name: null, unclassified: false, warehouse_id: 1 }, warnings: [], ...over,
      });
      const misplaced = () => found({
        current_shelf: { id: 4, code: "SUR-2", name: null, unclassified: false, warehouse_id: 1 },
        warnings: [{ code: "MISPLACED", level: "warning", text: "Está en SUR-2 y le toca NORTE-1." }],
      });
      const openLookup = (u: any) => { asUser(u); return mount(RealReact.createElement(PickerLookup, { navigation: nav, route: { params: { warehouseId: 1 } } })); };

      // Solo ver: consulta, avisos y errores; nunca escribe.
      api.calls = []; api.bodies = [];
      api.replies = { "POST /v2/warehouse/lookup": [
        found(), misplaced(), { ok: false, status: 404, error: "El envío no está en Lynx" },
        { ok: false, status: 403, error: "Sin permiso" }, new Error("sin red"),
      ] };
      tree = await openLookup({ ...picker, permissions: ["deposito.ver"] });
      tree = await read(tree, "46100");
      check("Consultar: manda el QR tal cual a /v2/warehouse/lookup", same(api.bodies, [["POST /v2/warehouse/lookup", { qr: "46100" }]]), js(api.bodies));
      check("Consultar: en su lugar, verde con la estantería", textOf(tree).includes("Está en NORTE-1, donde le toca") && textOf(tree).includes("Le toca NORTE-1"), textOf(tree).slice(0, 300));
      tree = await read(tree, "46101");
      check("Consultar: fuera de lugar se avisa y, sin permiso de recepción, no ofrece mover", textOf(tree).includes("Está en SUR-2: no le toca ahí") && !byLabel(tree, "Mover a").length, textOf(tree).slice(0, 300));
      tree = await read(tree, "46102");
      check("Consultar: 404 dice que el envío no está en Lynx", textOf(tree).includes("El envío no está en Lynx"));
      tree = await read(tree, "46103");
      check("Consultar: 403 explica que el usuario no puede consultar", textOf(tree).includes("Tu usuario no puede consultar"));
      tree = await read(tree, "46104");
      check("Consultar: sin red avisa y se puede repetir", textOf(tree).includes("Sin respuesta del servidor") && textOf(tree).includes("consultar no registra nada"));
      tree = await read(tree, SHELF_N);
      check("Consultar: una estantería sin paquete consultado se avisa", textOf(tree).includes("Eso es una estantería"));
      check("Consultar: solo lectura, nunca recibe ni mueve", api.calls.every((c) => c === "POST /v2/warehouse/lookup"), api.calls.join(", "));

      // Con permiso de recepción: «Mover a» se confirma escaneando la estantería que le toca.
      api.calls = []; api.bodies = [];
      api.replies = {
        "POST /v2/warehouse/lookup": misplaced(),
        "GET /v2/warehouse/shelves": shelves,
        "PUT /v2/warehouse/deliveries/61/shelf": { ok: true, shelf: { id: 3, code: "NORTE-1" }, from: "SUR-2" },
      };
      tree = await openLookup({ ...picker, permissions: ["deposito.ver", "deposito.recibir"] });
      tree = await read(tree, "46110");
      check("Consultar: con recepción ofrece «Mover a NORTE-1»", byLabel(tree, "Mover a NORTE-1").length === 1);
      tree = await read(tree, SHELF_S);
      check("Consultar: otra estantería no mueve", textOf(tree).includes("Escaneaste SUR-2: no lo muevo") && !api.calls.some((c) => c.startsWith("PUT")), api.calls.join(", "));
      tree = await read(tree, SHELF_N);
      check("Consultar: la que le toca mueve por id", same(api.bodies.filter(([k]) => k.startsWith("PUT")), [["PUT /v2/warehouse/deliveries/61/shelf", { shelf_id: 3 }]]) && textOf(tree).includes("Movido a NORTE-1"), js(api.bodies));
      contextOverride.delete(UserContext);

      // Recepcionar sin colecta: el servidor frena un paquete de una colecta de hoy.
      const recOk = { ok: true, delivery: { id: 62, tracking: "46200", store: "Dress", receiver: "Ana", direccion: null, postal_code: "1000", tipo_envio: "flex", is_turbo: false },
        shelf: { id: 3, code: "NORTE-1", name: null, unclassified: false, suggested: null },
        ops: { from: "ENTERED", to: "SHELVED", transitions: ["ARRIVED_WAREHOUSE", "SHELVED"], already_here: false }, alerts: [] };
      const frenado = { ok: false, status: 409, code: "COLECTA_PENDIENTE", error: "Este paquete es de la colecta MAÑANERO 02 de hoy.",
        colectas: [{ route_id: 586, route_stop_id: 2, name: "MAÑANERO 02", store_name: "Dress" }] };
      api.calls = []; api.bodies = []; alerts.length = 0; nav.calls = [];
      api.replies = { "POST /v2/warehouse/receive": [frenado, recOk] };
      tree = await mount(RealReact.createElement(PickerScan, { navigation: nav, route: { params: { warehouseId: 1 } } }));
      tree = await read(tree, "46200");
      check("Freno: «Recepcionar» pide avisar_colecta", same(api.bodies, [["POST /v2/warehouse/receive", { qr: "46200", avisar_colecta: true }]]), js(api.bodies));
      check("Freno: amarillo, no lo recibió y ofrece la colecta", textOf(tree).includes("Es de una colecta: no lo recibí") && textOf(tree).includes("Ir a la colecta MAÑANERO 02") && textOf(tree).includes("Recibir igual, sin colecta"), textOf(tree).slice(0, 300));
      tree = await press(tree, "Ir a la colecta MAÑANERO 02");
      const go = lastNav();
      check("Freno: «Ir a la colecta» abre esa colecta con la etiqueta", go?.[0] === "push" && go[1] === "PickerScanScreen" && go[2]?.colecta?.routeId === 586 && go[2]?.autoQr === "46200", js(go));
      api.replies = { "POST /v2/warehouse/receive": [frenado, recOk] };
      tree = await read(tree, "46201");
      tree = await press(tree, "Recibir igual, sin colecta");
      const confirm = alerts[alerts.length - 1];
      check("Freno: «Recibir igual» pide confirmación", confirm?.[0] === "¿Recibir sin colecta?");
      confirm?.[2]?.find((b: any) => b.text === "Recibir igual")?.onPress(); tree = await settle();
      check("Freno: confirmado, se reenvía sin avisar_colecta", same(api.bodies[api.bodies.length - 1], ["POST /v2/warehouse/receive", { qr: "46201" }]), js(api.bodies));

      // La colecta abierta desde el freno recibe la etiqueta una sola vez, con su colecta.
      api.calls = []; api.bodies = [];
      api.replies = { "POST /v2/warehouse/receive": recOk };
      tree = await mount(RealReact.createElement(PickerScan, { navigation: nav, route: { params: { warehouseId: 1, colecta: { routeId: 586, date: "2026-12-03", name: "MAÑANERO 02" }, autoQr: "46200" } } }));
      tree = await settle();
      check("Freno: la colecta recibe la etiqueta una vez, con colecta_route_id", same(api.bodies.filter(([k]) => k.startsWith("POST")), [["POST /v2/warehouse/receive", { qr: "46200", colecta_route_id: 586 }]]), js(api.bodies));
      check("Freno: después la cámara queda lista", all(tree, (x) => x.type === "CameraView").length === 1);
    }

    // Tamaño del paquete al recibir (PUT /v2/warehouse/deliveries/:id/size):
    // «Chico» marcado, un toque guarda el otro, sin frenar el escaneo.
    {
      const js = JSON.stringify;
      const rec = (id: number, already: boolean, size?: string | null) => ({
        ok: true, delivery: { id, tracking: String(46300 + id), store: "Tienda Uno", receiver: "Ana", direccion: null, postal_code: "1000", tipo_envio: "flex", is_turbo: false, ...(size === undefined ? {} : { size }) },
        shelf: { id: 3, code: "NORTE-1", name: null, unclassified: false, suggested: null },
        ops: already ? { from: "SHELVED", to: "SHELVED", transitions: [], already_here: true } : { from: "ENTERED", to: "SHELVED", transitions: ["ARRIVED_WAREHOUSE", "SHELVED"], already_here: false },
        alerts: [],
      });
      const sizes = (t: any) => byLabel(t, "Tamaño ").map((x) => textOf(x));
      const marked = (t: any) => byLabel(t, "Tamaño ").filter((x) => x.props.accessibilityState?.selected).map((x) => textOf(x));
      const puts = () => api.bodies.filter(([k]) => k.startsWith("PUT"));
      const frenado = { ok: false, status: 409, code: "COLECTA_PENDIENTE", error: "Este paquete es de la colecta MAÑANERO 02 de hoy.",
        colectas: [{ route_id: 586, route_stop_id: 2, name: "MAÑANERO 02", store_name: "Dress" }] };

      api.calls = []; api.bodies = []; alerts.length = 0;
      api.replies = {
        "POST /v2/warehouse/receive": [rec(1, false), rec(2, true, "GRANDE"), rec(3, false, null), rec(4, false), { ok: false, status: 404, error: "El envío no está en Lynx" }, frenado],
        "PUT /v2/warehouse/deliveries/1/size": { ok: true, delivery: { id: 1, size: "MEDIANO" } },
        "PUT /v2/warehouse/deliveries/3/size": { ok: false, status: 404, error: "Not Found" },
        "PUT /v2/warehouse/deliveries/4/size": new Error("sin red"),
      };
      let tree = await mount(RealReact.createElement(PickerScan, { navigation: nav, route: { params: { warehouseId: 1 } } }));
      check("Tamaño: sin lectura no se ofrece", sizes(tree).length === 0);
      tree = await read(tree, "46301");
      check("Tamaño: recién recibido ofrece los cuatro con «Chico» marcado", same(sizes(tree), ["Chico", "Mediano", "Grande", "Extra grande"]) && same(marked(tree), ["Chico"]), `${js(sizes(tree))} | ${js(marked(tree))}`);
      check("Tamaño: recibir no manda el tamaño", puts().length === 0, js(api.bodies));
      byLabel(tree, "Tamaño Mediano")[0].props.onPress(); tree = await settle();
      check("Tamaño: tocar «Mediano» lo guarda por id del envío", same(puts(), [["PUT /v2/warehouse/deliveries/1/size", { size: "MEDIANO" }]]) && same(marked(tree), ["Mediano"]), js(api.bodies));
      byLabel(tree, "Tamaño Mediano")[0].props.onPress(); tree = await settle();
      check("Tamaño: tocar el ya marcado no vuelve a pedir", puts().length === 1, js(api.bodies));
      check("Tamaño: marcar no frena el escaneo (cámara lista, sin diálogos)", all(tree, (x) => x.type === "CameraView").length === 1 && alerts.length === 0);

      tree = await read(tree, "46302");
      check("Tamaño: ya en planta muestra el que tenía", same(marked(tree), ["Grande"]), js(marked(tree)));
      tree = await read(tree, "46303");
      check("Tamaño: la lectura siguiente arranca otra vez en «Chico»", same(marked(tree), ["Chico"]), js(marked(tree)));
      byLabel(tree, "Tamaño Extra grande")[0].props.onPress(); tree = await settle();
      check("Tamaño: servidor sin el contrato: vuelve al anterior y avisa", same(marked(tree), ["Chico"]) && textOf(tree).includes("No se guardó el tamaño") && colorOf(tree, "Ingresó a planta") === AppTheme.colors.success, textOf(tree).slice(0, 400));
      tree = await read(tree, "46304");
      check("Tamaño: el aviso no pasa a la lectura siguiente", !textOf(tree).includes("No se guardó el tamaño") && same(marked(tree), ["Chico"]));
      byLabel(tree, "Tamaño Grande")[0].props.onPress(); tree = await settle();
      check("Tamaño: sin red vuelve al anterior y avisa", same(marked(tree), ["Chico"]) && textOf(tree).includes("No se guardó el tamaño"), textOf(tree).slice(0, 400));
      check("Tamaño: un fallo no reintenta solo", puts().length === 3, js(puts()));

      tree = await read(tree, "46305");
      check("Tamaño: un error de recepción no ofrece tamaño", sizes(tree).length === 0 && textOf(tree).includes("El envío no está en Lynx"));
      tree = await read(tree, "46306");
      check("Tamaño: el freno de colecta no ofrece tamaño", sizes(tree).length === 0 && textOf(tree).includes("Es de una colecta: no lo recibí"), textOf(tree).slice(0, 300));
      check("Tamaño: cada lectura recibe una sola vez", api.calls.filter((c) => c === "POST /v2/warehouse/receive").length === 6, api.calls.join(", "));
    }

    // Recepción por colecta: menú QR con las dos opciones, lista del día,
    // detalle, y el mismo escáner con colecta_route_id. Los contadores son
    // los del servidor; la atribución nunca cambia el color de la recepción.
    {
      const PickerOptions = L("src/Presentation/views/picker/PickerScanOptionsScreen.tsx").default;
      const PickerColectas = L("src/Presentation/views/picker/PickerColectasScreen.tsx").default;
      const PickerColectaDetail = L("src/Presentation/views/picker/PickerColectaDetailScreen.tsx").default;
      const js = JSON.stringify;
      const AR_TODAY = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
      const LIST = `GET /v2/warehouse/colectas?date=${AR_TODAY}`;
      const st = (id: number, name: string, declarado: number | null, recibido: number, reception_status = "PENDIENTE") =>
        ({ route_stop_id: id, store_id: id * 10, store_name: name, declarado, recibido, reception_status });
      const mananero = (fix = 0) => ({ route_id: 586, status: "IN_PROGRESS", qr_token: null, name: "MAÑANERO 02",
        stops: [st(1, "Insuoffice", 47, 10), st(2, "Dress", 48, 0), st(3, "Fix Salud", 102, fix)] });
      const cerrada = { route_id: 590, status: "COMPLETED", qr_token: null, name: "TARDE SUR", stops: [st(9, "Ropa Linda", 5, 5, "CORRECTA")] };
      const list = (m = mananero()) => ({ ok: true, date: AR_TODAY, colectas: [m, cerrada] });

      // Menú QR: Recepcionar sigue igual; Recepcionar colecta abre la lista.
      // Las opciones salen de los permisos del usuario (navigator/appArea.ts):
      // un Picker de un servidor sin lista de permisos ve todo, como siempre.
      const picker = { id: 7, rol: "ADMIN", profile: "PICKER", username: "p" };
      const asUser = (u: any) => contextOverride.set(UserContext, { user: u, isAuthLoading: false });
      const options = (t: any) => all(t, (x) => typeof x.props?.onPress === "function").map(textOf);
      const DEPOSITO = ["Recepcionar", "Recepcionar colecta", "Mover de estantería", "Baúl del chofer"];
      const shown = (t: any) => DEPOSITO.filter((label) => options(t).includes(label));
      const openMenu = (u: any) => { asUser(u); return mount(RealReact.createElement(PickerOptions, { navigation: nav, route: { params: { warehouseId: 1 } } })); };

      nav.calls = [];
      let tree = await openMenu(picker);
      check("Permisos: Picker sin lista de permisos (servidor anterior) ve todo el depósito", same(shown(tree), DEPOSITO), js(shown(tree)));
      tree = await press(tree, "Recepcionar colecta");
      check("Colecta: el menú QR abre la lista de colectas", same(lastNav(), ["navigate", "PickerColectasScreen", { warehouseId: 1 }]), js(lastNav()));
      const recv = all(tree, (x) => typeof x.props?.onPress === "function" && textOf(x) === "Recepcionar")[0];
      recv.props.onPress(); await settle();
      check("Colecta: «Recepcionar» abre el escáner de siempre, sin colecta", same(lastNav(), ["navigate", "PickerScanScreen", { warehouseId: 1 }]), js(lastNav()));

      tree = await openMenu({ ...picker, permissions: ["deposito.recibir"] });
      check("Permisos: con deposito.recibir, recibir, recibir colecta y mover; sin Baúl", same(shown(tree), ["Recepcionar", "Recepcionar colecta", "Mover de estantería"]), js(shown(tree)));
      nav.calls = [];
      tree = await press(tree, "Recepcionar colecta");
      check("Permisos: con deposito.recibir, «Recepcionar colecta» abre la lista", same(lastNav(), ["navigate", "PickerColectasScreen", { warehouseId: 1 }]), js(lastNav()));
      all(tree, (x) => typeof x.props?.onPress === "function" && textOf(x) === "Recepcionar")[0].props.onPress(); await settle();
      check("Permisos: con deposito.recibir, «Recepcionar» abre el escáner sin colecta", same(lastNav(), ["navigate", "PickerScanScreen", { warehouseId: 1 }]), js(lastNav()));

      tree = await openMenu({ ...picker, permissions: ["deposito.baul_operar"] });
      check("Permisos: con deposito.baul_operar, solo el Baúl (sin recibir ni colecta)", same(shown(tree), ["Baúl del chofer"]), js(shown(tree)));

      tree = await openMenu({ ...picker, permissions: ["deposito.recibir", "deposito.baul_operar"] });
      check("Permisos: con los dos, todo el depósito", same(shown(tree), DEPOSITO), js(shown(tree)));

      tree = await openMenu({ ...picker, permissions: [] });
      check("Permisos: lista vacía, no se ofrece operar", same(shown(tree), []), js(shown(tree)));
      contextOverride.delete(UserContext);

      // Lista del día (Argentina): abiertas y cerradas, con búsqueda local.
      api.calls = []; api.replies = { [LIST]: list() };
      tree = await mount(RealReact.createElement(PickerColectas, { navigation: nav, route: { params: { warehouseId: 1 } } }));
      check("Colecta: pide las colectas del día de Argentina, una vez", same(api.calls, [LIST]), api.calls.join(", "));
      check("Colecta: lista abiertas y cerradas con su estado", textOf(tree).includes("MAÑANERO 02") && textOf(tree).includes("Recepción abierta") && textOf(tree).includes("TARDE SUR") && textOf(tree).includes("Recepción cerrada"), textOf(tree));
      check("Colecta: la fila dice declarados y atribuidos", textOf(tree).includes("Declarados 197 · Atribuidos 10"), textOf(tree));
      all(tree, (x) => x.type === "TextInput")[0].props.onChangeText("fix"); tree = await settle();
      check("Colecta: buscar por tienda deja solo la que la tiene", textOf(tree).includes("MAÑANERO 02") && !textOf(tree).includes("TARDE SUR"), textOf(tree));
      check("Colecta: buscar no vuelve a pedir", api.calls.length === 1, api.calls.join(", "));
      byLabel(tree, "Ver colecta MAÑANERO 02")[0].props.onPress(); await settle();
      check("Colecta: tocarla abre el detalle", same(lastNav(), ["navigate", "PickerColectaDetailScreen", { warehouseId: 1, routeId: 586, date: AR_TODAY, name: "MAÑANERO 02" }]), js(lastNav()));
      api.replies = { [LIST]: { ok: true, date: AR_TODAY, colectas: [] } };
      tree = await mount(RealReact.createElement(PickerColectas, { navigation: nav, route: { params: { warehouseId: 1 } } }));
      check("Colecta: día sin colectas lo dice", textOf(tree).includes("No hay colectas de tiendas para hoy."), textOf(tree));
      api.replies = { [LIST]: new Error("sin red") };
      tree = await mount(RealReact.createElement(PickerColectas, { navigation: nav, route: { params: { warehouseId: 1 } } }));
      check("Colecta: sin red muestra el error y cómo reintentar", textOf(tree).includes("Sin conexión con el servidor.") && textOf(tree).includes("Deslizá hacia abajo para reintentar."), textOf(tree));

      // Detalle: tiendas, declarados, atribuidos, estado y total.
      api.calls = []; api.replies = { [LIST]: list() };
      const detailParams = { warehouseId: 1, routeId: 586, date: AR_TODAY, name: "MAÑANERO 02" };
      tree = await mount(RealReact.createElement(PickerColectaDetail, { navigation: nav, route: { params: detailParams } }));
      const dt = textOf(tree);
      check("Colecta: detalle con id, fecha, tiendas y declarados", ["#586", "Insuoffice", "47", "Dress", "48", "Fix Salud", "102"].every((t) => dt.includes(t)), dt);
      check("Colecta: total declarado 197 y atribuidos aparte", dt.includes("Total declarado: 197") && dt.includes("Atribuidos a la colecta: 10") && dt.includes("Atribuidos 10"), dt);
      check("Colecta: estado de la colecta y de la recepción", dt.includes("Recepción abierta") && dt.includes("En curso · 3 tiendas"), dt);
      tree = await press(tree, "Continuar");
      check("Colecta: «Continuar» abre el mismo escáner con la colecta", same(lastNav(), ["navigate", "PickerScanScreen", { warehouseId: 1, colecta: { routeId: 586, date: AR_TODAY, name: "MAÑANERO 02" } }]), js(lastNav()));
      api.replies = { [LIST]: list() };
      tree = await mount(RealReact.createElement(PickerColectaDetail, { navigation: nav, route: { params: { ...detailParams, routeId: 590, name: "TARDE SUR" } } }));
      check("Colecta: una cerrada se ve como cerrada y avisa que no suma", textOf(tree).includes("Cerrada: correcta") && textOf(tree).includes("La recepción está cerrada"), textOf(tree));

      // Escaneo con colecta: el mismo motor, el body lleva colecta_route_id.
      const rec = (already: boolean, colecta?: any) => ({
        ok: true, delivery: { id: 1, tracking: "T-A", store: "Fix Salud", receiver: "Ana", direccion: null, postal_code: "1000", tipo_envio: "flex", is_turbo: false },
        shelf: { id: 3, code: "NORTE-1", name: null, unclassified: false, suggested: null },
        ops: already ? { from: "SHELVED", to: "SHELVED", transitions: [], already_here: true } : { from: "ENTERED", to: "SHELVED", transitions: ["ARRIVED_WAREHOUSE", "SHELVED"], already_here: false },
        alerts: [], ...(colecta === undefined ? {} : { colecta }),
      });
      const fixStop = (recibido: number) => ({ route_id: 586, route_stop_id: 3, store_id: 30, store_name: "Fix Salud", declarado: 102, recibido, reception_status: "PENDIENTE" });
      api.calls = []; api.bodies = []; alerts.length = 0; sounds.length = 0; signals.length = 0;
      api.replies = {
        [LIST]: [list(), list(mananero(1))],
        "POST /v2/warehouse/receive": [
          rec(false, { status: "ATRIBUIDO", evidence: "ESCANEO_COLECTA", ...fixStop(1) }),
          rec(true, { status: "YA_CONTADO", ...fixStop(1) }),
          rec(false, { status: "RECHAZADO", reason: "OTRA_TIENDA", text: "no es de ninguna tienda de esta colecta", route_id: 586, route_stop_id: null }),
          rec(false, { status: "ERROR", text: "no se pudo registrar a qué colecta pertenece: la recepción quedó hecha", route_id: 586 }),
          rec(false),
          { ok: false, status: 404, error: "la colecta elegida no existe" },
        ],
      };
      const scanParams = { warehouseId: 1, colecta: { routeId: 586, date: AR_TODAY, name: "MAÑANERO 02" } };
      tree = await mount(RealReact.createElement(PickerScan, { navigation: nav, route: { params: scanParams } }));
      check("Colecta: el escáner muestra declarados y atribuidos del servidor", textOf(tree).includes("Declarados 197 · Atribuidos 10") && textOf(tree).includes("0 de 102"), textOf(tree));
      tree = await read(tree, "46001");
      check("Colecta: el body lleva colecta_route_id", same(api.bodies.filter(([k]) => k.startsWith("POST")).map(([, b]) => b), [{ qr: "46001", colecta_route_id: 586 }]), js(api.bodies));
      check("Colecta ATRIBUIDO: verde, bip de éxito y la línea de la tienda", colorOf(tree, "Ingresó a planta") === AppTheme.colors.success && textOf(tree).includes("Atribuido a Fix Salud: 1 de 102") && same(sounds, ["success"]), `${sounds} | ${textOf(tree)}`);
      check("Colecta ATRIBUIDO: el total sube con el dato del servidor", textOf(tree).includes("Declarados 197 · Atribuidos 11"), textOf(tree));
      tree = await read(tree, "46001 ");
      check("Colecta reescaneo: amarillo, sin bip de error, no suma", colorOf(tree, "Ya estaba en planta") === AppTheme.colors.warning && textOf(tree).includes("Ya estaba atribuido a Fix Salud (1 de 102)") && textOf(tree).includes("Atribuidos 11") && signals[signals.length - 1] === "duplicate" && !sounds.includes("error"), `${signals} | ${textOf(tree)}`);
      tree = await read(tree, "46002");
      check("Colecta otra tienda: se recibió (verde) y avisa que no se sumó", colorOf(tree, "Ingresó a planta") === AppTheme.colors.success && textOf(tree).includes("No se sumó a la colecta: no es de ninguna tienda de esta colecta.") && textOf(tree).includes("Atribuidos 11"), textOf(tree));
      tree = await read(tree, "46003");
      check("Colecta ERROR de atribución: la recepción física queda (verde) con aviso", colorOf(tree, "Ingresó a planta") === AppTheme.colors.success && textOf(tree).includes("la recepción quedó hecha"), textOf(tree));
      tree = await read(tree, "46004");
      check("Colecta sin campo colecta: recibido, pero no se da por atribuido", colorOf(tree, "Ingresó a planta") === AppTheme.colors.success && textOf(tree).includes("El servidor no confirmó la atribución"), textOf(tree));
      tree = await read(tree, "46005");
      check("Colecta 404: rojo, no se recibió, bip de error", colorOf(tree, "La colecta elegida no existe: no se recibió") === AppTheme.colors.danger && sounds[sounds.length - 1] === "error", `${sounds} | ${textOf(tree)}`);
      check("Colecta: escaneos seguidos sin diálogos", alerts.length === 0 && api.calls.filter((c) => c.startsWith("POST")).length === 6, api.calls.join(", "));
      byLabel(tree, "Actualizar contadores de la colecta")[0].props.onPress(); tree = await settle();
      check("Colecta: actualizar vuelve a pedir y muestra lo del servidor (retomar)", api.calls.filter((c) => c === LIST).length === 2 && textOf(tree).includes("Declarados 197 · Atribuidos 11"), api.calls.join(", "));

      // Sin colecta: { qr, avisar_colecta } (que el servidor frene uno de una colecta de hoy) y no se piden colectas.
      api.calls = []; api.bodies = []; api.replies = { "POST /v2/warehouse/receive": rec(false, { status: "ATRIBUIDO", evidence: "ESCANEO_TIENDA", ...fixStop(2) }) };
      tree = await mount(RealReact.createElement(PickerScan, { navigation: nav, route: { params: { warehouseId: 1 } } }));
      tree = await read(tree, "46009");
      check("Recepción normal: body { qr, avisar_colecta }, sin pedir colectas", same(api.bodies.map(([, b]) => b), [{ qr: "46009", avisar_colecta: true }]) && same(api.calls, ["POST /v2/warehouse/receive"]), `${js(api.bodies)} | ${api.calls}`);
      check("Recepción normal: tarjeta de siempre, sin líneas de colecta", colorOf(tree, "Ingresó a planta") === AppTheme.colors.success && !textOf(tree).includes("Atribuido") && !textOf(tree).includes("Declarados"), textOf(tree));
    }
  }

  // 9c) Escaneo continuo (Asignarme y Colecta): verde o rojo sin diálogos,
  // contador de la sesión, sin lecturas duplicadas ni reintentos solos. Solo
  // la sesión vencida frena con un diálogo.
  {
    const dark = createTheme({ scheme: "dark" });
    useTheme(dark);
    camera.permission = { granted: true };
    contextOverride.set(UserContext, { user: { id: 38, rol: "DRIVER" }, isAuthLoading: false, getUserSession: async () => ({ id: 38 }) });
    const ROLE = { ok: true, rol: "DRIVER", data: { id: 49, active: true, vehiculo: "Moto", patente: "AB123CD" } };
    const ML = (id: string) => `{"id":"${id}","sender_id":777,"hash_code":"h","security_digit":"0"}`;
    const cardNode = (tree: any) => all(tree, (x) => x.props?.accessibilityRole === "alert")[0];
    const card = (tree: any) => String(cardNode(tree)?.props.accessibilityLabel ?? "");
    const summary = (tree: any) => String(all(tree, (x) => /escaneado/.test(String(x.props?.accessibilityLabel ?? "")))[0]?.props.accessibilityLabel ?? "");
    const writes = () => api.calls.filter((c) => c.startsWith("PUT /v2/deliveries/self-assign") || c.startsWith("POST /v2/deliveries/scan")).length;
    const open = async (mode: string) => {
      api.calls = []; alerts.length = 0; sounds.length = 0; signals.length = 0; nav.calls = [];
      return mount(RealReact.createElement(Scan, { navigation: nav, route: { params: { mode } } }));
    };
    const scan = async (tree: any, data: string) => {
      all(tree, (x) => x.type === "CameraView")[0].props.onBarcodeScanned({ data });
      return settle();
    };

    // Éxito: verde, sonido, sin diálogo, cámara lista, contador.
    api.replies = { "GET /v2/users/38/role": ROLE, "PUT /v2/deliveries/self-assign": { ok: true, result: "claimed", delivery_id: 24385, route: { id: 900 } } };
    let tree = await open("asignarme");
    tree = await scan(tree, ML("47000000101"));
    check("Asignarme: éxito en verde, sin diálogo", card(tree) === "Envío asignado. 47000000101" && alerts.length === 0, `${card(tree)} | ${JSON.stringify(alerts)}`);
    check("Asignarme: color de éxito del visor oscuro", flat(cardNode(tree).props.style).borderColor === dark.status.delivered.text);
    check("Asignarme: sonido de éxito", same(sounds, ["success"]), sounds.join(","));
    check("Asignarme: la cámara sigue lista", all(tree, (x) => x.type === "CameraView").length === 1);
    check("Asignarme: contador de la sesión", summary(tree) === "1 escaneado", summary(tree));
    check("Asignarme: mismo pedido que antes (rol + self-assign)", same(api.calls, ["GET /v2/users/38/role", "PUT /v2/deliveries/self-assign"]), api.calls.join(", "));
    check("Asignarme: manda el QR completo ({ qr }), sin parsearlo", same(api.bodies.filter(([k]) => k === "PUT /v2/deliveries/self-assign").map(([, b]) => b), [{ qr: ML("47000000101") }]), JSON.stringify(api.bodies));
    check("Asignarme: sin ids internos, patente ni vehículo en pantalla", !/24385|AB123CD|Moto|driver_data|user\.id|Backend|PRODUCCIÓN/.test(textOf(tree)), textOf(tree));

    // Tema claro: el visor sobre la cámara sigue oscuro; la barra de abajo, clara.
    {
      const light = createTheme({ scheme: "light" });
      useTheme(light);
      let t2 = await open("asignarme");
      t2 = await scan(t2, ML("47000000101"));
      check("Escáner en claro: el resultado se sigue viendo sobre el visor oscuro", card(t2) === "Envío asignado. 47000000101");
      t2 = await press(t2, "Colectas");
      check("Escáner: «Colectas» de la barra cierra el visor y abre Colectas (el Modal no queda encima)",
        !all(t2, (x) => x.type === "Modal").length && same(lastNav(), tabNav("CollectionsScreen")), JSON.stringify(nav.calls));
      useTheme(dark);
      // Lo que siguen esperando las pruebas de abajo: un escaneo hecho en esta pantalla.
      tree = await open("asignarme");
      tree = await scan(tree, ML("47000000101"));
    }

    // Dos códigos distintos seguidos: los dos se procesan; el rol se pide una vez.
    tree = await scan(tree, ML("47000000102"));
    check("Asignarme: segundo código distinto, sin tocar nada", writes() === 2 && summary(tree) === "2 escaneados", `${api.calls.join(", ")} | ${summary(tree)}`);
    check("Asignarme: el chofer se resuelve una sola vez por pantalla", api.calls.filter((c) => c.startsWith("GET /v2/users/")).length === 1, api.calls.join(", "));

    // Lectura repetida del mismo código (sigue a la vista): no se reenvía.
    tree = await scan(tree, ML("47000000102"));
    tree = await scan(tree, ML("47000000102"));
    check("Asignarme: el mismo código a la vista no se vuelve a enviar", writes() === 2, api.calls.join(", "));

    // Mientras hay un pedido en curso no se lee otra etiqueta.
    let release: (v: any) => void = () => {};
    api.replies["PUT /v2/deliveries/self-assign"] = new Promise((r) => (release = r));
    tree = await scan(tree, ML("47400000001"));
    check("Asignarme: «Asignando envío...» mientras espera", all(tree, (x) => x.type === "LynxPulseLoader" && x.props.message === "Asignando envío...").length === 1);
    tree = await scan(tree, ML("47400000002"));
    check("Asignarme: con un pedido en curso no se lee otro código", writes() === 3, api.calls.join(", "));
    // Respuesta tardía: llega y se muestra igual, sin diálogo. Es «already»
    // (ya lo tenía retirado): duplicado amarillo, sin bip de error y sin sumar.
    const soundsBeforeAlready = sounds.length;
    release({ ok: true, result: "already", route: { id: 900 } });
    tree = await settle();
    check("Asignarme: respuesta tardía se muestra al llegar", card(tree) === "Este paquete ya fue escaneado. 47400000001 · ya lo tenías cargado en tu recorrido #900" && alerts.length === 0, card(tree));
    check("Asignarme duplicado: amarillo", flat(cardNode(tree).props.style).borderColor === dark.status.pending.text);
    check("Asignarme duplicado: sin sonido (ni de error), con su vibración", sounds.length === soundsBeforeAlready && signals[signals.length - 1] === "duplicate", `${sounds.join(",")} | ${signals.join(",")}`);
    check("Asignarme duplicado: no suma al contador", summary(tree) === "2 escaneados", summary(tree));
    check("Asignarme duplicado: la cámara sigue lista", all(tree, (x) => x.type === "CameraView").length === 1);

    // Error recuperable: rojo con el texto del servidor, error en el resumen, cámara lista.
    api.replies["PUT /v2/deliveries/self-assign"] = { ok: false, status: 409, error: "El envío está entregado: no sale a reparto" };
    tree = await scan(tree, ML("47400000003"));
    check("Asignarme: error recuperable en rojo, sin diálogo", card(tree) === "No se pudo asignar. El envío está entregado: no sale a reparto" && alerts.length === 0, card(tree));
    check("Asignarme: color de error", flat(cardNode(tree).props.style).borderColor === dark.status.rejected.text);
    check("Asignarme: sonido de error", sounds[sounds.length - 1] === "error", sounds.join(","));
    check("Asignarme: el error queda en el resumen", summary(tree).startsWith("2 escaneados · 1 con error"), summary(tree));
    tree = await press(tree, "✓ 2");
    check("Asignarme: el resumen lista los errores con el tracking", textOf(tree).includes("Errores de esta sesión") && textOf(tree).includes("47400000003 · No se pudo asignar"), textOf(tree));
    const before = writes();
    tree = await scan(tree, ML("47400000004"));
    check("Asignarme: después del error se sigue escaneando", writes() === before + 1);

    // Pérdida de conexión después de enviar: rojo (error de comunicación), no se sabe si se aplicó, sin reintento.
    api.replies["PUT /v2/deliveries/self-assign"] = new Error("sin red");
    const sent = writes();
    tree = await scan(tree, ML("47400000005"));
    check("Asignarme: sin red después de enviar avisa que no se sabe si quedó", card(tree) === "Sin respuesta del servidor. No sabemos si quedó asignado. Revisalo antes de volver a escanearlo.", card(tree));
    check("Asignarme: sin red en rojo, con sonido de error", flat(cardNode(tree).props.style).borderColor === dark.status.rejected.text && sounds[sounds.length - 1] === "error", sounds.join(","));
    tree = await settle();
    check("Asignarme: sin reintento automático", writes() === sent + 1, api.calls.join(", "));

    // 5xx: genérico, sin el texto interno.
    api.replies["PUT /v2/deliveries/self-assign"] = { ok: false, status: 500, error: "duplicate key value violates unique constraint" };
    tree = await scan(tree, ML("47400000006"));
    check("Asignarme: 500 sin el error interno", card(tree) === "No se pudo asignar. Error del servidor. Probá de nuevo en un momento.", card(tree));

    // Sesión vencida: el único diálogo; la cámara se apaga.
    api.replies["PUT /v2/deliveries/self-assign"] = { ok: false, status: 401, sessionExpired: true };
    tree = await scan(tree, ML("47400000007"));
    check("Asignarme: sesión vencida → diálogo bloqueante", alerts.length === 1 && alerts[0][0] === "Tu sesión expiró", JSON.stringify(alerts));
    check("Asignarme: con la sesión vencida la cámara se apaga", all(tree, (x) => x.type === "CameraView").length === 0);
    alerts[0][2].find((b: any) => b.text === "Entendido").onPress();
    tree = await settle();
    check("Asignarme: «Entendido» cierra el escáner", same(lastNav(), ["goBack"]), JSON.stringify(nav.calls));

    // LightData y Lynx: llegan al servidor completos (antes la app rechazaba
    // LightData y le sacaba el prefijo a Lynx).
    {
      const LD = '{"local":"1","did":1600274,"cliente":812,"empresa":72}';
      api.replies = { "GET /v2/users/38/role": ROLE, "PUT /v2/deliveries/self-assign": { ok: true, result: "claimed", delivery_id: 1, route: { id: 900 } } };
      tree = await open("asignarme"); api.bodies = [];
      tree = await scan(tree, LD);
      check("Asignarme LightData: llega al servidor con el QR entero y se nombra por su número", card(tree) === "Envío asignado. LightData 1600274"
        && same(api.bodies.map(([, b]) => b), [{ qr: LD }]), `${card(tree)} | ${JSON.stringify(api.bodies)}`);
      tree = await scan(tree, "LYNX:PKG:LP000012345");
      check("Asignarme Lynx: con su prefijo, nombrada por su código", card(tree) === "Envío asignado. LP000012345"
        && same(api.bodies.map(([, b]) => b)[1], { qr: "LYNX:PKG:LP000012345" }), `${card(tree)} | ${JSON.stringify(api.bodies)}`);
      api.replies["PUT /v2/deliveries/self-assign"] = { ok: false, status: 400, code: "UNKNOWN_FORMAT", error: "El código no se pudo leer: no es una etiqueta de Mercado Libre, ni de Lynx, ni de LightData, ni un tracking" };
      tree = await scan(tree, "CUALQUIER-COSA-123");
      check("Asignarme código desconocido: lo decide el servidor y se muestra su motivo", card(tree).startsWith("No se pudo asignar. El código no se pudo leer") && writes() === 3, card(tree));
      api.replies["PUT /v2/deliveries/self-assign"] = { ok: false, status: 409, code: "RESERVED", error: "Este paquete está asignado a otro chofer (recorrido #77). Si te lo tenés que llevar, pedíselo al coordinador." };
      tree = await scan(tree, "LYNX:PKG:LP000099998");
      check("Asignarme ya asignado a otro: rojo con el motivo del servidor, sin reasignar", card(tree).includes("asignado a otro chofer") && alerts.length === 0, card(tree));
      api.replies["PUT /v2/deliveries/self-assign"] = { ok: false, status: 409, code: "NOT_IN_WAREHOUSE", error: "El envío todavía no está en un depósito (ENTERED): primero lo tiene que recibir un picker" };
      tree = await scan(tree, "LD:1600275");
      check("Asignarme estado no permitido: rojo con el motivo", card(tree).includes("primero lo tiene que recibir un picker"), card(tree));
    }

    // Colecta: POST /v2/deliveries/scan con el QR completo (el servidor lo resuelve).
    api.replies = { "POST /v2/deliveries/scan": { ok: true, status: 200, success: true } };
    tree = await open("colecta"); api.bodies = [];
    tree = await scan(tree, ML("47411111111"));
    check("Colecta: éxito en verde, sin diálogo", card(tree) === "Envío ingresado. 47411111111" && alerts.length === 0, card(tree));
    check("Colecta: un solo pedido, sin buscar el rol, con { qr }", same(api.calls, ["POST /v2/deliveries/scan"]) && same(api.bodies.map(([, b]) => b), [{ qr: ML("47411111111") }]), `${api.calls.join(", ")} | ${JSON.stringify(api.bodies)}`);
    tree = await scan(tree, "47422222222");
    check("Colecta: tracking pelado → lo resuelve el servidor (la app no lo rechaza)", card(tree) === "Envío ingresado. 47422222222" && api.calls.length === 2 && alerts.length === 0, card(tree));
    // El servidor responde igual si ya estaba: el mismo bulto otra vez en la sesión es duplicado.
    {
      const soundsBeforeRepeat = sounds.length;
      tree = await scan(tree, ML("47411111111"));
      check("Colecta repetida en la sesión: amarillo con el motivo", card(tree) === "Este paquete ya fue escaneado. 47411111111 · ya lo ingresaste en esta sesión", card(tree));
      check("Colecta repetida: sin sonido de error y sin sumar", sounds.length === soundsBeforeRepeat && summary(tree) === "2 escaneados", `${sounds.join(",")} | ${summary(tree)}`);
      check("Colecta repetida: el pedido va igual (la regla es del servidor)", api.calls.length === 3, api.calls.join(", "));
      tree = await scan(tree, "47422222299");
      check("Colecta: después del duplicado se sigue escaneando", card(tree) === "Envío ingresado. 47422222299" && summary(tree) === "3 escaneados", `${card(tree)} | ${summary(tree)}`);
    }
    api.replies["POST /v2/deliveries/scan"] = { ok: true, status: 200, success: false, error: "No se encontró la cuenta del vendedor" };
    tree = await scan(tree, ML("47433333333"));
    check("Colecta: success:false en rojo con el motivo", card(tree) === "No se pudo ingresar. No se encontró la cuenta del vendedor", card(tree));

    // Cambio de modo en la misma pantalla: sesión nueva; lo que llega tarde del modo anterior se descarta.
    let late: (v: any) => void = () => {};
    api.replies = { "POST /v2/deliveries/scan": new Promise((r) => (late = r)) };
    tree = await scan(tree, ML("47444444444"));
    rootEl = RealReact.createElement(Scan, { navigation: nav, route: { params: { mode: "asignarme" } } });
    tree = await settle();
    check("Cambio de modo: título y resumen nuevos", textOf(tree).includes("Asignar envío") && !summary(tree) && !card(tree), `${summary(tree)} | ${card(tree)}`);
    const soundsBefore = sounds.length;
    late({ ok: true, status: 200, success: true });
    tree = await settle();
    check("Cambio de modo: la respuesta tardía del modo anterior no se muestra ni suena", !card(tree) && !summary(tree) && sounds.length === soundsBefore, `${card(tree)} | ${sounds.join(",")}`);

    // Cierre con un pedido pendiente: al llegar la respuesta no hay diálogo, sonido ni error.
    let pendingReply: (v: any) => void = () => {};
    api.replies = { "GET /v2/users/38/role": ROLE, "PUT /v2/deliveries/self-assign": new Promise((r) => (pendingReply = r)) };
    tree = await open("asignarme");
    tree = await scan(tree, ML("47455555555"));
    tree = await press(tree, "Inicio");
    check("Cierre: la barra navega con el pedido en curso", same(lastNav(), tabNav("DriverScreen")));
    tree = await mount(RealReact.createElement("View", null));
    let crashed = "";
    try { pendingReply({ ok: false, status: 401, sessionExpired: true }); await settle(); } catch (e: any) { crashed = String(e?.message ?? e); }
    check("Cierre: la respuesta tardía no abre diálogos ni suena", !crashed && alerts.length === 0 && sounds.length === 0, `${crashed} | ${JSON.stringify(alerts)} | ${sounds.join(",")}`);

    // Light/Dark: el visor es oscuro fijo y legible con cualquier apariencia, también con la tarjeta y el resumen.
    for (const scheme of ["light", "dark"]) {
      useTheme(createTheme({ scheme, style: "marble" }));
      api.replies = { "GET /v2/users/38/role": ROLE, "PUT /v2/deliveries/self-assign": [{ ok: true, result: "claimed" }, { ok: false, status: 409, error: "Este paquete lo tiene otro chofer" }] };
      tree = await open("asignarme");
      tree = await scan(tree, ML("47466666661"));
      const okLeg = legibility(tree, "#000000");
      tree = await scan(tree, ML("47466666662"));
      tree = await press(tree, "✓ 1");
      const errLeg = legibility(tree, "#000000");
      check(`Escaneo ${scheme}: tarjeta verde, roja y resumen legibles sobre la cámara`, okLeg.bad.length === 0 && errLeg.bad.length === 0 && okLeg.texts > 2, [...okLeg.bad, ...errLeg.bad].join(" · "));
      check(`Escaneo ${scheme}: mismos colores del visor oscuro`, flat(cardNode(tree).props.style).borderColor === dark.status.rejected.text);
    }
    contextOverride.delete(UserContext);
  }

  // 10) Cargador compartido: el logo (silueta blanca) se ve también en claro.
  {
    const { LynxPulseLoader } = L("src/Presentation/components/LynxPulseLoader.tsx");
    for (const scheme of ["dark", "light"]) {
      const t = createTheme({ scheme });
      useTheme(t);
      const tree = await mount(RealReact.createElement("View", { style: { backgroundColor: t.surfaces.screen } }, RealReact.createElement(LynxPulseLoader, { message: "Cargando..." })));
      const logo = all(tree, (x) => x.type === "Image")[0];
      check(`Cargador ${scheme}: logo teñido con el texto y legible`, flat(logo.props.style).tintColor === t.text.primary && legibility(tree, t.surfaces.screen).bad.length === 0);
    }
  }

  // 11) Tema fijo (FixedTheme): lo de adentro ve el fijo, no puede cambiar la
  // apariencia, fija lo nativo y soltarlo vuelve a la preferencia sin remontar.
  const { FixedTheme, PUBLIC_THEME, DEFAULT_THEME } = L("src/Presentation/theme/FixedTheme.tsx");
  const { NativeSchemeContext } = L("src/Presentation/theme/ThemeContext.ts");
  const seen: any[] = [];
  let ctxSeen: any;
  function Probe() {
    const ctx = FakeReact.useContext(ThemeContext);
    const [n, setN] = FakeReact.useState(0);
    seen.push(ctx.theme);
    ctxSeen = { ...ctx, bump: () => setN(n + 1), n };
    return RealReact.createElement("Probe", null);
  }
  {
    const outer = createTheme({ scheme: "dark", style: "marble", radius: "rounded" });
    const writes: any[] = [];
    contextOverride.set(ThemeContext, { theme: outer, preferences: storage.stored, setAppearance: (p: any) => writes.push(p), resetAppearance: () => writes.push("reset") });
    const locks: any[] = [];
    contextOverride.set(NativeSchemeContext, (s: any) => locks.push(s));
    let fixed: any = PUBLIC_THEME;
    const el = () => RealReact.createElement(FixedTheme, { theme: fixed, native: true }, RealReact.createElement(Probe));
    await mount(el());
    check("FixedTheme: adentro se ve Light + Classic + Equilibrado", ctxSeen.theme === PUBLIC_THEME && PUBLIC_THEME.scheme === "light" && PUBLIC_THEME.style === "classic" && PUBLIC_THEME.radiusPreset === "balanced");
    ctxSeen.setAppearance({ style: "minimal" }); ctxSeen.resetAppearance();
    check("FixedTheme: desde adentro no se cambia la apariencia guardada", writes.length === 0);
    check("FixedTheme: fija lo nativo en claro", same(locks, ["light"]));
    ctxSeen.bump(); await settle();
    fixed = null; rootEl = el(); await settle();
    check("FixedTheme: sin tema fijo vuelve la preferencia", ctxSeen.theme === outer);
    check("FixedTheme: el cambio no remonta (se conserva el estado)", ctxSeen.n === 1);
    check("FixedTheme: suelta lo nativo", same(locks, ["light", null]));
    contextOverride.delete(NativeSchemeContext);
  }

  // 12) Pantallas públicas: Light fijo sin importar la preferencia ni el teléfono.
  {
    const { HomeScreen } = L("src/Presentation/views/auth/home/Home.tsx");
    const { RegisterScreen } = L("src/Presentation/views/auth/register/Register.tsx");
    const { RecuperarScreen } = L("src/Presentation/views/auth/recuperar/Recuperar.tsx");
    const publics: [string, any][] = [["Login", HomeScreen], ["Crear cuenta", RegisterScreen], ["Recuperar", RecuperarScreen]];
    for (const [name, C] of publics) {
      const outputs: string[] = [];
      for (const outer of [createTheme({ scheme: "dark", style: "marble", radius: "rounded" }), createTheme({ scheme: "light", style: "minimal", radius: "square" })]) {
        useTheme(outer);
        const tree = await mount(RealReact.createElement(FixedTheme, { theme: PUBLIC_THEME, native: true }, RealReact.createElement(C, { navigation: nav })));
        outputs.push(JSON.stringify(tree));
        const { bad, texts } = legibility(tree, PUBLIC_THEME.surfaces.screen);
        check(`${name} (con ${outer.scheme}/${outer.style} guardado): fondo claro y legible (${texts} textos)`, flat(tree.props.style).backgroundColor === PUBLIC_THEME.surfaces.screen && !bad.length, bad.join(" · "));
        const foreign = foreignColors(tree, PUBLIC_THEME);
        check(`${name}: todos los colores del tema claro`, !foreign.length, foreign.join(" · "));
        check(`${name}: barra de estado con íconos oscuros`, all(tree, (x) => x.type === "StatusBar").some((x) => x.props.style === "dark"));
      }
      check(`${name}: igual con cualquier preferencia`, outputs[0] === outputs[1]);
      if (C !== HomeScreen) {
        nav.calls = [];
        const t = await mount(RealReact.createElement(FixedTheme, { theme: PUBLIC_THEME }, RealReact.createElement(C, { navigation: nav })));
        await press(t, "Entendido");
        check(`${name}: «Entendido» vuelve al login`, JSON.stringify(nav.calls) === JSON.stringify([["goBack"]]), JSON.stringify(nav.calls));
      }
    }
    useTheme(createTheme({ scheme: "dark" }));
    const tree = await mount(RealReact.createElement(FixedTheme, { theme: PUBLIC_THEME }, RealReact.createElement(HomeScreen, { navigation: nav })));
    const logo = all(tree, (x) => x.type === "Image")[0];
    check("Login: el logo con el color de marca sobre claro", flat(logo.props.style).tintColor === PUBLIC_THEME.colors.primary);
  }

  // 13) Aviso de versión: pantalla pública, Light fijo.
  {
    const { AppVersionGate } = L("src/Presentation/components/AppVersionGate.tsx");
    const realFetch = (globalThis as any).fetch;
    (globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ min: "9.0.0", updateUrl: "https://example.test/lynx.apk" }) });
    useTheme(createTheme({ scheme: "dark", style: "marble" }));
    const locks: any[] = [];
    contextOverride.set(NativeSchemeContext, (s: any) => locks.push(s));
    const tree = await mount(RealReact.createElement(AppVersionGate, null, RealReact.createElement("App", null)));
    (globalThis as any).fetch = realFetch;
    contextOverride.delete(NativeSchemeContext);
    check("Versión vieja: bloquea con el aviso", textOf(tree).includes("Actualizá Lynx") && !all(tree, (x) => x.type === "App").length);
    check("Versión vieja: en Light fijo, legible", flat(tree.props.style).backgroundColor === PUBLIC_THEME.surfaces.screen && legibility(tree, PUBLIC_THEME.surfaces.screen).bad.length === 0);
    check("Versión vieja: barra de estado oscura y nativo en claro", all(tree, (x) => x.type === "StatusBar")[0]?.props.style === "dark" && same(locks, ["light"]));
  }

  // 14) Onboarding del chofer: Light fijo aunque el chofer tenga otra apariencia.
  {
    const { OnboardingStackNavigator } = L("src/Presentation/navigator/OnboardingStackNavigator.tsx");
    useTheme(createTheme({ scheme: "dark", style: "marble", radius: "rounded" }));
    const locks: any[] = [];
    contextOverride.set(NativeSchemeContext, (s: any) => locks.push(s));
    for (const [name, rel] of [["Intro", "IntroScreen"], ["Terms", "TermsScreen"], ["Vehicle", "VehicleScreen"], ["Home", "HomeStepScreen"], ["Review", "ReviewSubmitScreen"], ["Submit", "SubmitScreen"]]) {
      stackScreens.clear(); stackScreens.add(name);
      locks.length = 0;
      const tree = await mount(RealReact.createElement(OnboardingStackNavigator));
      const screen = tree.children;
      const { bad, texts } = legibility(screen, PUBLIC_THEME.surfaces.screen);
      check(`Onboarding ${rel}: claro y legible (${texts} textos)`, texts > 2 && !bad.length, bad.slice(0, 4).join(" · "));
      const foreign = foreignColors(screen, PUBLIC_THEME);
      check(`Onboarding ${rel}: todos los colores del tema claro`, !foreign.length, foreign.slice(0, 4).join(" · "));
      check(`Onboarding ${rel}: barra de estado oscura`, all(screen, (x) => x.type === "StatusBar").some((x) => x.props.style === "dark"));
      check(`Onboarding ${rel}: fondo del stack claro y nativo en claro`, flat(tree.props.style).backgroundColor === PUBLIC_THEME.colors.background && locks[locks.length - 1] === "light");
    }
    stackScreens.clear();
    contextOverride.delete(NativeSchemeContext);
  }

  // 15) App completa: tema por área, transición sin cuadro intermedio y la
  // preferencia guardada intacta. Preferencia: «Sistema» + Marble + Redondeado;
  // teléfono en oscuro. Fijar lo nativo en claro hace que useColorScheme
  // informe claro; al soltarlo sigue informando claro hasta el aviso real.
  {
    RELATIVE_MOCKS.unshift(["components/AppVersionGate", { AppVersionGate: ({ children }: any) => children }]);
    RELATIVE_MOCKS.unshift(["navigator/MainStackNavigator", { MainStackNavigator: Probe }]);
    contextOverride.delete(ThemeContext);
    native.calls = []; native.reported = "dark"; storage.saved = [];
    const App = L("App.tsx").default;
    const user = (u: any, isAuthLoading = false) => contextOverride.set(UserContext, { user: u, isAuthLoading });
    const driverTheme = createTheme({ scheme: "dark", style: "marble", radius: "rounded" });
    const DRIVER = { rol: "DRIVER", username: "ana", token: "x" };

    user(null, true);
    let tree = await mount(RealReact.createElement(App));
    check("App: mientras se lee la sesión, lo público", ctxSeen.theme === PUBLIC_THEME);
    check("App: mientras se lee la sesión no se fija lo nativo", !native.calls.includes("light"));
    user(null);
    tree = await settle();
    check("App: login en Light fijo", ctxSeen.theme === PUBLIC_THEME && all(tree, (x) => x.type === "NavigationContainer")[0].props.navTheme.colors.background === PUBLIC_THEME.colors.background);
    check("App: en el login lo nativo va en claro", native.calls[native.calls.length - 1] === "light" && native.reported === "light");
    ctxSeen.setAppearance({ style: "minimal" });
    tree = await settle();
    check("App: desde el login no se cambia la apariencia", storage.saved.length === 0 && ctxSeen.theme === PUBLIC_THEME);

    seen.length = 0;
    user(DRIVER);
    tree = await settle();
    check("App: al entrar, la apariencia del chofer desde el primer cuadro (sin flash claro)", seen.length > 0 && seen.every((x) => x === driverTheme), seen.map((x) => `${x.scheme}/${x.style}`).join(", "));
    check("App: al entrar se suelta lo nativo (vuelve a «Sistema»)", native.calls[native.calls.length - 1] === null);
    check("App: navegación con los colores del chofer", all(tree, (x) => x.type === "NavigationContainer")[0].props.navTheme.colors.background === driverTheme.colors.background);
    native.reported = "dark";
    tree = await settle();
    check("App: llega el aviso real del sistema y sigue igual", ctxSeen.theme === driverTheme);
    native.reported = "light";
    tree = await settle();
    check("App: «Sistema» sigue al teléfono después del login", ctxSeen.theme === createTheme({ scheme: "light", style: "marble", radius: "rounded" }));
    native.reported = "dark";
    tree = await settle();

    user(null);
    tree = await settle();
    check("App: al cerrar sesión, otra vez Light fijo", ctxSeen.theme === PUBLIC_THEME && native.calls[native.calls.length - 1] === "light");
    check("App: login y logout no escriben la preferencia", storage.saved.length === 0);
    seen.length = 0;
    user(DRIVER);
    tree = await settle();
    check("App: al volver a entrar, la misma apariencia", seen.every((x) => x === driverTheme) && ctxSeen.theme === driverTheme);
    ctxSeen.setAppearance({ style: "classic" });
    tree = await settle();
    check("App: el chofer cambia la apariencia y se guarda con la misma clave y forma", same(storage.saved, [{ version: 1, colorMode: "system", style: "classic", radius: "rounded" }]) && ctxSeen.theme === createTheme({ scheme: "dark", style: "classic", radius: "rounded" }));
    for (const [area, u] of [["Seller", { rol: "SELLER", username: "s", token: "x" }], ["Picker", { rol: "ADMIN", profile: "PICKER", username: "p", token: "x" }]] as const) {
      user(u);
      tree = await settle();
      check(`App: ${area} con el oscuro de siempre (no toma la apariencia del chofer)`, ctxSeen.theme === DEFAULT_THEME && native.calls[native.calls.length - 1] === "dark");
    }
    user(DRIVER);
    tree = await settle();
    check("App: Driver después de otra área, con su apariencia", ctxSeen.theme === createTheme({ scheme: "dark", style: "classic", radius: "rounded" }) && native.calls[native.calls.length - 1] === null);
  }

  // 16) Login: un solo panel (opaco y sin sombra) entre el fondo y los campos.
  // En Android, una superficie translúcida con elevation se ve como dos recuadros.
  {
    const { HomeScreen } = L("src/Presentation/views/auth/home/Home.tsx");
    useTheme(createTheme({ scheme: "dark" }));
    const tree = await mount(RealReact.createElement(FixedTheme, { theme: PUBLIC_THEME }, RealReact.createElement(HomeScreen, { navigation: nav })));
    const input = all(tree, (x) => x.type === "TextInput")[0];
    const path: any[] = [];
    const find = (n: any, trail: any[]): boolean => {
      if (Array.isArray(n)) return n.some((c) => find(c, trail));
      if (!n || typeof n !== "object") return false;
      if (n === input) { path.push(...trail); return true; }
      return find(n.children, [...trail, n]);
    };
    find(tree, []);
    const surfaces = path.slice(1).filter((n) => { const bg = flat(n.props.style).backgroundColor; return bg && bg !== "transparent"; });
    const panel = flat(surfaces[0]?.props.style ?? {});
    check("Login: un solo panel entre el fondo y los campos", surfaces.length === 1, surfaces.map((n) => flat(n.props.style).backgroundColor).join(" · "));
    check("Login: el panel es opaco y sin sombra", rgba(panel.backgroundColor ?? "")[3] === 1 && !panel.elevation && !panel.shadowOpacity, JSON.stringify(panel));
    const field = flat(input.props.style);
    check("Login: el campo se distingue del panel sin ser otra tarjeta", field.backgroundColor !== panel.backgroundColor && rgba(field.backgroundColor)[3] === 1 && !field.elevation);
  }

  // 17) Onboarding con cámara: interfaz en claro (encabezado, pie, permiso);
  // solo el área del video queda oscura.
  {
    const { OnboardingStackNavigator } = L("src/Presentation/navigator/OnboardingStackNavigator.tsx");
    useTheme(createTheme({ scheme: "dark", style: "marble" }));
    for (const [name, label] of [["Selfie", "Selfie"], ["Doc", "DNI"]]) {
      stackScreens.clear(); stackScreens.add(name);
      camera.permission = { granted: true };
      let tree = await mount(RealReact.createElement(OnboardingStackNavigator));
      const cam = all(tree, (x) => x.type === "CameraView")[0];
      const opaque = all(tree, (x) => x.type === "View" && flat(x.props.style).backgroundColor === PUBLIC_THEME.colors.surface);
      check(`${label}: la cámara sigue igual`, !!cam && typeof cam.props.facing === "string");
      check(`${label}: pantalla clara y pie claro con el botón de captura`, flat(tree.children[0].props.style).backgroundColor === PUBLIC_THEME.surfaces.screen && opaque.some((v) => textOf(v).includes("Capturar")));
      const lg = legibility(tree, PUBLIC_THEME.surfaces.screen);
      check(`${label}: textos legibles`, lg.bad.length === 0, lg.bad.join(" · "));
      check(`${label}: barra de estado con íconos oscuros`, all(tree, (x) => x.type === "StatusBar").some((x) => x.props.style === "dark"));
      const videoArea = all(tree, (x) => x.type === "View" && flat(x.props.style).overflow === "hidden" && all(x, (y) => y === cam).length > 0)[0];
      check(`${label}: el área del video queda oscura`, !!videoArea && flat(videoArea.props.style).backgroundColor === DEFAULT_THEME.surfaces.screenDeep);
      camera.permission = { granted: false };
      tree = await mount(RealReact.createElement(OnboardingStackNavigator));
      const lp = legibility(tree, PUBLIC_THEME.surfaces.screen);
      check(`${label}: permiso de cámara en claro y legible`, textOf(tree).includes("Permiso de cámara") && flat(tree.children[0].props.style).backgroundColor === PUBLIC_THEME.surfaces.screen && lp.bad.length === 0, lp.bad.join(" · "));
      check(`${label}: «Dar permiso» sigue pidiendo el permiso`, typeof pressable(tree, "Dar permiso").props.onPress === "function");
    }
    stackScreens.clear();
    camera.permission = { granted: true };
  }

  // 18) Recorridos: «volver» y el selector de días, separados y de 44 px; la
  // fecha con mayúscula solo al principio; mismos pedidos al cambiar de día.
  for (const style of VISUAL_STYLES) {
    const t = createTheme({ scheme: "light", style });
    useTheme(t);
    nav.calls = []; setRoutesApi();
    let tree = await mount(screens[2][1]());
    const [back] = byLabel(tree, "Volver");
    const [prev] = byLabel(tree, "Día anterior");
    const box = (n: any) => flat(n.props.style);
    check(`Recorridos ${style}: volver y día anterior de 44 px, sin hitSlop que se pise`, box(back).width >= 44 && box(back).height >= 44 && box(prev).width >= 44 && box(prev).height >= 44 && !back.props.hitSlop && !prev.props.hitSlop);
    const rowOf = (n: any) => all(tree, (x) => x.type === "View" && Array.isArray(x.children) && x.children.includes(n))[0];
    check(`Recorridos ${style}: en bloques distintos, el de días con superficie propia`, rowOf(back) !== rowOf(prev) && box(rowOf(prev)).backgroundColor === t.surfaces.card);
    const title = all(rowOf(prev), (x) => x.type === "Text")[0];
    const shown = textOf(title);
    check(`Recorridos ${style}: fecha con mayúscula inicial («${shown}»)`, !box(title).textTransform && shown[0] === shown[0].toUpperCase() && / de /.test(shown));
    api.calls = [];
    prev.props.onPress();
    tree = await settle();
    const d = new Date(`${TODAY}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 1);
    check(`Recorridos ${style}: día anterior consulta la misma ruta`, api.calls.includes(`GET /v2/routes/mine?date=${d.toISOString().slice(0, 10)}`), api.calls.join(", "));
    byLabel(tree, "Volver")[0].props.onPress();
    check(`Recorridos ${style}: volver sale de la pantalla`, same(lastNav(), ["goBack"]));
  }

  // 19) Al login se llega solo porque se cierra la sesión: MainStackNavigator
  // monta HomeScreen cuando no hay usuario. Un navigate/reset a "HomeScreen"
  // desde un área con sesión apunta a una ruta que no está registrada (RESET
  // «not handled by any navigator»). Vale también para Seller (views/client).
  {
    const base = path.join(APP, "src", "Presentation");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        const rel = path.relative(base, p).replace(/\\/g, "/");
        if (e.isDirectory()) { if (!/^views\/(WIP|deprecated)$/.test(rel)) walk(p); continue; }
        if (!/\.tsx?$/.test(e.name) || /\.test\.ts$/.test(e.name)) continue;
        const src = fs.readFileSync(p, "utf8");
        if (/(navigate|replace|push)\(\s*["']HomeScreen["']|name:\s*["']HomeScreen["'](?!\s*component)/.test(src)) offenders.push(rel);
      }
    };
    walk(base);
    check("Nadie navega ni resetea a HomeScreen desde un área con sesión", offenders.length === 0, offenders.join(", "));
  }

  // 20) Seller: «Cerrar sesión» cierra la sesión y no navega a mano.
  {
    const { ClientScreen } = L("src/Presentation/views/client/Landing/Client.tsx");
    nav.calls = []; session.removed = 0;
    let tree = await mount(RealReact.createElement(ClientScreen, { navigation: nav, route: { params: undefined } }));
    const menu = all(tree, (x) => typeof x.props?.onPress === "function" && textOf(x) === "")[0];
    menu.props.onPress();
    tree = await settle();
    await pressable(tree, "Cerrar sesión").props.onPress();
    tree = await settle();
    check("Seller: cerrar sesión la cierra sin navegar a mano (sin RESET a HomeScreen)", session.removed === 1 && !nav.calls.some((c) => c[0] === "reset"), JSON.stringify(nav.calls));
  }

  // 20b) Seller: el menú de envío y Envío tradicional son blancos (texto legible
  // sobre blanco) y Alertas no trae la barra del chofer: vuelve con la flecha.
  {
    const { ClientScreen } = L("src/Presentation/views/client/Landing/Client.tsx");
    const { EnvioTradicionalScreen } = L("src/Presentation/views/client/Landing/EnvioTradicionalScreen.tsx");
    const Alerts = L("src/Presentation/views/common/NotificationScreen.tsx").default;
    useTheme(createTheme({ scheme: "dark" }));
    nav.calls = [];
    let tree = await mount(RealReact.createElement(ClientScreen, { navigation: nav, route: { params: undefined } }));
    tree = await press(tree, "Solicitar envío");
    const menu = all(tree, (x) => x.type === "Modal" && textOf(x).includes("¿Qué tipo de envío"))[0];
    const leg = menu ? legibility(menu, "#FFFFFF") : { bad: ["sin menú"], texts: 0 };
    check(`Seller: menú de envío legible sobre blanco (${leg.texts} textos)`, leg.texts >= 3 && !leg.bad.length, leg.bad.join(" · "));
    tree = await mount(RealReact.createElement(EnvioTradicionalScreen, { navigation: nav, route: { params: undefined } }));
    const inputs = all(tree, (x) => x.type === "TextInput");
    const onWhite = (c?: string) => (c ? contrast(over(c, "#FFFFFF"), "#FFFFFF") : 0);
    check("Envío tradicional: lo escrito se lee sobre el campo blanco", inputs.length === 2 && inputs.every((x) => flat(x.props.style).backgroundColor === "#FFFFFF" && onWhite(flat(x.props.style).color) >= 4.5));
    check("Envío tradicional: la ayuda del campo se ve", inputs.every((x) => onWhite(x.props.placeholderTextColor) >= 2.5), inputs.map((x) => x.props.placeholderTextColor).join(", "));
    setDriverApi();
    tree = await mount(RealReact.createElement(Alerts, { area: "seller" }));
    const txt = textOf(tree);
    check("Alertas del vendedor: sin la barra ni la marca del chofer", !["Inicio", "Colectas", "QR", "LYNX DRIVER"].some((s) => txt.includes(s)) && txt.includes("LYNX"));
    nav.calls = [];
    byLabel(tree, "Volver")[0].props.onPress();
    await settle();
    check("Alertas del vendedor: la flecha vuelve", JSON.stringify(nav.calls) === JSON.stringify([["goBack"]]), JSON.stringify(nav.calls));
    tree = await mount(RealReact.createElement(Alerts));
    check("Alertas del chofer: con su barra y sin flecha", textOf(tree).includes("LYNX DRIVER") && textOf(tree).includes("Colectas") && !byLabel(tree, "Volver").length);
  }

  // 20c) Envíos sin envíos sueltos (10-nov): las filas de deliveries (Turbo o
  // Flex) no se listan en ninguna pestaña; se ven dentro de su recorrido.
  {
    useTheme(createTheme({ scheme: "dark" }));
    envios.currentDeliveries = [
      { id: 21, tracking: "46001", direccion: "Gurruchaga 1500", nombre_fantasia: "Kiosco Norte", status: "En camino", tipo_envio: "flex", is_turbo: true },
      { id: 22, tracking: "46002", direccion: "Thames 800", nombre_fantasia: "Kiosco Sur", status: "En camino", tipo_envio: "flex", is_turbo: false },
    ];
    setEnviosApi();
    let tree = await press(await mount(screens[1][1]()), "Flex");
    check("Envíos › Flex: sin envíos sueltos", !textOf(tree).includes("Thames 800") && !textOf(tree).includes("Gurruchaga 1500"));
    envios.currentDeliveries = envios.currentDeliveries.map((r: any) => ({ ...r, status: "Entregado", updated_at: UPDATED }));
    tree = await press(await mount(screens[1][1]()), "Turbo");
    tree = await press(tree, "Finalizados");
    check("Envíos › Turbo › Finalizados: sin envíos sueltos ni «No hay envíos finalizados»",
      !textOf(tree).includes("Gurruchaga 1500") && !textOf(tree).includes("No hay envíos finalizados") && textOf(tree).includes("Recorridos finalizados"));
    envios.currentDeliveries = DELIVERIES;
  }

  // 21) MainStackNavigator: con sesión registra solo el stack del rol; sin
  // sesión, el login. Es lo que lleva al login después de cerrar sesión.
  {
    // Los stacks de cada área no importan acá (y traen GPS, mapas, etc.).
    for (const [end, name] of [["navigator/DriverStackNavigator", "DriverStackNavigator"], ["navigator/SellerStackNavigator", "SellerStackNavigator"], ["navigator/PickerStackNavigator", "PickerStackNavigator"], ["admin/AdminWebScreen", "AdminWebScreen"]]) {
      RELATIVE_MOCKS.unshift([end, { [name]: () => null }]);
    }
    const { MainStackNavigator } = L("src/Presentation/navigator/MainStackNavigator.tsx");
    stackScreens.clear();
    const screensFor = async (u: any) => {
      contextOverride.set(UserContext, { user: u, isAuthLoading: false });
      registeredScreens.clear();
      await mount(RealReact.createElement(MainStackNavigator));
      return [...registeredScreens].sort().join(",");
    };
    for (const [area, u, expected] of [
      ["Seller", { rol: "SELLER", username: "s", token: "x" }, "SellerStackNavigator"],
      ["Driver", { rol: "DRIVER", username: "d", token: "x" }, "DriverStackNavigator"],
      ["Picker", { rol: "ADMIN", profile: "PICKER", username: "p", token: "x" }, "PickerStackNavigator"],
    ] as const) {
      check(`Navegación: con sesión de ${area}, solo su stack (sin HomeScreen)`, (await screensFor(u)) === expected);
      check(`Navegación: al cerrar sesión de ${area}, el login`, (await screensFor(null)) === "HomeScreen,RecuperarScreen,RegisterScreen");
    }
    contextOverride.delete(UserContext);
  }


  // 19) Fase 2 (nov-2026): permisos Turbo en Ofertas, Turbos de mañana con
  // filtros, paradas con la dirección primero y sin acciones sobre envíos ya
  // resueltos (caso #158), mapa del recorrido, Turbo compacto en Inicio y el
  // domicilio en el alta.
  {
    const js = (x: any) => JSON.stringify(x);
    const dark = createTheme({ scheme: "dark" });

    // Ofertas sin habilitación Turbo: solo los recorridos ofrecidos; sin «Turbos de mañana».
    useTheme(dark);
    setDriverApi();
    api.replies["GET /v2/offers/mine"] = { ok: true, offers: [ROUTE_OFFER] };
    api.replies["POST /driver/availability/get"] = { ok: true, turbo_enabled: false, turbo_active: false };
    let tree = await mount(screens[5][1]());
    const items = all(tree, (x) => x.type === "Item").map((x) => textOf(x).match(/Tienda Turbo|Tienda Apurada|Calle 1|Lote/)?.[0]);
    check("Ofertas sin habilitación Turbo: no muestra Turbos; sí los recorridos ofrecidos", js(items) === js(["Calle 1"]), items.join(", "));
    check("Ofertas sin habilitación Turbo: sin «Turbos de mañana» y sin hablar de Turbos", !textOf(tree).includes("Turbos de mañana") && textOf(tree).includes("Recorridos ofrecidos."));
    check("Ofertas sin habilitación Turbo: el contador cuenta solo lo que puede contestar", byLabel(tree, "Ofertas: 1").length === 1 && byLabel(tree, "Alertas: 1").length === 1, byLabel(tree, "Ofertas").map((x) => x.props.accessibilityLabel).join(", "));
    setDriverApi();
    api.replies["POST /driver/availability/get"] = { ok: true, turbo_enabled: true, turbo_active: true };
    tree = await mount(screens[5][1]());
    check("Ofertas habilitado: Turbos y «Turbos de mañana»", textOf(tree).includes("Tienda Turbo") && textOf(tree).includes("Turbos de mañana"));
    setDriverApi();
    tree = await mount(screens[5][1]());
    check("Ofertas sin saber la habilitación: no esconde nada", textOf(tree).includes("Tienda Turbo") && textOf(tree).includes("Turbos de mañana"));

    // Turbos de mañana: filtros por tienda, «Mis tiendas», orden y la promesa.
    const Tomorrow = L("src/Presentation/views/driver/turbo/TurboTomorrowScreen.tsx").default;
    const TOMORROW = shiftIso(TODAY, 1);
    const sched = (route_id: number, store_name: string | null, start: string | null, end: string | null, offered_to_me = false) => ({
      route_id, delivery_id: route_id * 10, scheduled_date: TOMORROW, window_start_at: start, deadline_at: end, store_name,
      store_address: `Retiro ${route_id}`, delivery_address: `Entrega ${route_id}`, delivery_postal_code: "1425", receiver_name: "Ana", offered_to_me,
    });
    const at = (h: number) => new Date(`${TOMORROW}T${String(h).padStart(2, "0")}:00:00-03:00`).toISOString();
    const scheduledReply = { ok: true, turbos: [sched(301, "Zeta", at(15), at(18)), sched(302, "Alfa", at(9), at(12), true), sched(303, "Zeta", at(10), at(13))] };
    for (const scheme of ["dark", "light"]) {
      const th = createTheme({ scheme });
      useTheme(th);
      api.calls = []; api.replies = { "GET /v2/turbo/scheduled/available": scheduledReply };
      tree = await mount(RealReact.createElement(Tomorrow, { navigation: nav, route: { params: undefined } }));
      check(`Turbos de mañana ${scheme}: legible`, legibility(tree, th.surfaces.screen).bad.length === 0, legibility(tree, th.surfaces.screen).bad.join(" · "));
    }
    useTheme(dark);
    const cardIds = () => all(tree, (x) => x.type === "Item").map((x) => Number(textOf(x).match(/Retiro (\d+)/)?.[1]));
    check("Turbos de mañana: por promesa de entrega de entrada", js(cardIds()) === js([302, 303, 301]), js(cardIds()));
    const txt = textOf(tree);
    check("Turbos de mañana: «Promesa de entrega» y «Aceptar» (no «Para mañana» ni «Lo tomo»)", txt.includes("Promesa de entrega") && /Mañana, \S+ \d\d\/\d\d · 09:00\D* a 12:00/.test(txt) && txt.includes("Aceptar") && !txt.includes("Lo tomo") && !txt.includes("Para mañana"));
    check("Turbos de mañana: sin «Rechazar» (el servidor no lo guarda)", !txt.includes("Rechazar"));
    check("Turbos de mañana: la tienda primero y «Tu tienda» en las ofrecidas como chofer de la tienda", txt.indexOf("Alfa") < txt.indexOf("Promesa de entrega") && txt.includes("Tu tienda"));
    tree = await press(tree, "Por tienda");
    check("Turbos de mañana: por tienda (y dentro, por promesa)", js(cardIds()) === js([302, 303, 301]) && textOf(tree).indexOf("Alfa") < textOf(tree).indexOf("Zeta"));
    tree = await press(tree, "Mis tiendas");
    check("Turbos de mañana: «Mis tiendas»", js(cardIds()) === js([302]));
    tree = await press(tree, "Zeta");
    check("Turbos de mañana: una tienda", js(cardIds()) === js([303, 301]) && textOf(tree).includes("2 Turbos"));
    tree = await press(tree, "Todas las tiendas");
    check("Turbos de mañana: «Todas las tiendas» vuelve a todo", cardIds().length === 3 && api.calls.filter((c) => c.startsWith("GET /v2/turbo/scheduled")).length === 1);
    alerts.length = 0;
    tree = await press(all(tree, (x) => x.type === "Item")[0], "Aceptar");
    check("Turbos de mañana: «Aceptar» confirma antes de tomarlo (sin pedido todavía)", alerts[0]?.[0] === "Aceptar el Turbo" && !api.calls.some((c) => c.startsWith("POST")));
    api.replies = { "GET /v2/turbo/scheduled/available": { ok: true, turbos: [] } };
    tree = await mount(RealReact.createElement(Tomorrow, { navigation: nav, route: { params: undefined } }));
    check("Turbos de mañana: vacío, lo dice y sin filtros", textOf(tree).includes("No hay Turbos para otro día") && !textOf(tree).includes("Todas las tiendas"));
    api.replies = { "GET /v2/turbo/scheduled/available": { ok: false, status: 500, error: "Falla del servidor" } };
    tree = await mount(RealReact.createElement(Tomorrow, { navigation: nav, route: { params: undefined } }));
    check("Turbos de mañana: error a la vista", textOf(tree).includes("Falla del servidor"));

    // Recorrido #158 (caso real): envíos entregados por Mercado Libre y las paradas abiertas.
    const Detail = L("src/Presentation/views/driver/routes/RouteDetailScreen.tsx").default;
    const dlv = (id: number, ops: string, outcome: string | null, extra: any = {}) => ({ delivery_id: id, tracking: 4600 + id, nombre_destinatario: "Daniela Cliente", direccion: null, codigo_postal: "1425", tipo_envio: "flex", ops_status: ops, outcome, outcome_at: null, notes: null, ...extra });
    const r158 = { id: 158, type: "DELIVERY", status: "IN_PROGRESS", scheduled_date: YESTERDAY, stops_count: 3, deliveries_count: 3, load_expected_count: 3, load_confirmed_count: 3, qr_token: "q", notes: null, started_at: null, completed_at: null,
      stops: [
        stopOf(1, 1, "DELIVERY", "PENDING", { route_id: 158, address: "Lavalle 300", postal_code: "1043", receiver_name: "Ana Pérez", latitude: -34.6, longitude: -58.38, deliveries: [dlv(1, "DELIVERED", "DELIVERED", { provider: "mercadolibre" })] }),
        stopOf(2, 2, "DELIVERY", "PENDING", { route_id: 158, address: "Mitre 10", postal_code: null, receiver_name: "Luis", latitude: null, longitude: null, deliveries: [dlv(2, "OUT_FOR_DELIVERY", null, { tipo_envio: "propio", reverse_kind: "CAMBIO", reverse_note: "remera talle M" })] }),
        stopOf(3, 3, "DELIVERY", "DONE", { route_id: 158, address: "Paso 5", receiver_name: "Eva", latitude: -34.61, longitude: -58.4, deliveries: [dlv(3, "DELIVERED", "DELIVERED")] }),
      ] };
    for (const scheme of ["dark", "light"]) {
      const th = createTheme({ scheme });
      useTheme(th);
      api.calls = []; api.replies = { "GET /v2/routes/158": { ok: true, route: r158 } };
      tree = await mount(RealReact.createElement(Detail, { navigation: nav, route: { params: { routeId: 158 } } }));
      tree = await press(tree, "Mitre 10");
      tree = await press(tree, "Finalizados (2)");
      check(`Parada ${scheme}: legible`, legibility(tree, th.surfaces.screen).bad.length === 0, legibility(tree, th.surfaces.screen).bad.join(" · "));
    }
    useTheme(dark);
    api.calls = []; api.replies = { "GET /v2/routes/158": { ok: true, route: r158 } };
    tree = await mount(RealReact.createElement(Detail, { navigation: nav, route: { params: { routeId: 158 } } }));
    // El encabezado de cada parada (el que se toca para abrirla).
    const head = (t: any, address: string) => all(t, (x) => x.type === "Pressable" && x.props.accessibilityState?.expanded !== undefined && textOf(x).includes(address)).pop();
    let body = textOf(tree);
    check("Reparto: la cabecera cuenta envíos, pendientes y finalizados", body.includes("3 envíos · 1 pendiente · 2 finalizados"), body.slice(0, 200));
    check("Reparto: arriba solo lo pendiente; «Finalizados (2)» plegado", !!head(tree, "Mitre 10") && !head(tree, "Lavalle 300") && !head(tree, "Paso 5") && body.includes("Finalizados (2)"));
    check("Reparto: «Finalizados» debajo de los pendientes y antes de completar", body.indexOf("Mitre 10") < body.indexOf("Finalizados (2)") && body.indexOf("Finalizados (2)") < body.indexOf("Queda 1 parada pendiente"));
    check("Reparto con una entrega pendiente: completar frenado, dice cuántas faltan", !!pressable(tree, "Queda 1 parada pendiente").props.disabled);
    check("Parada: dirección como título, destinatario abajo y el estado real del envío", textOf(head(tree, "Mitre 10")).indexOf("Luis") > 0 && textOf(head(tree, "Mitre 10")).includes("En camino"));
    check("Reparto: nunca «Resuelta» ni «En calle»", !/Resuelta|En calle/.test(body));
    // Deslizar hacia abajo en el detalle: relee el recorrido; sin red, queda lo que se veía.
    {
      const sv = () => all(tree, (x) => x.type === "ScrollView" && !!x.props.refreshControl)[0];
      const gets = () => api.calls.filter((c) => c === "GET /v2/routes/158").length;
      check("Detalle: se puede deslizar para actualizar", !!sv() && sv().props.refreshControl.props.enabled === true);
      const before = gets();
      await sv().props.refreshControl.props.onRefresh(); tree = await settle();
      check("Detalle: actualizar vuelve a pedir el recorrido, una vez", gets() === before + 1, api.calls.join(", "));
      check("Detalle: al terminar, el indicador se apaga", sv().props.refreshControl.props.refreshing === false);
      api.replies["GET /v2/routes/158"] = new Error("Network request failed");
      await sv().props.refreshControl.props.onRefresh(); tree = await settle();
      check("Detalle: actualizar sin red deja las paradas a la vista y avisa", !!head(tree, "Mitre 10") && textOf(tree).includes("Finalizados (2)") && sv().props.refreshControl.props.refreshing === false && /conexi|cargar el recorrido/i.test(textOf(tree)), textOf(tree).slice(0, 300));
      api.replies["GET /v2/routes/158"] = { ok: true, route: r158 };
      await sv().props.refreshControl.props.onRefresh(); tree = await settle();
    }
    // Buscador del reparto: local, por tracking, destinatario o dirección; no cambia
    // el orden, los estados ni lo que falta para completar.
    {
      const field = () => byLabel(tree, "Buscar envío en el recorrido")[0];
      const type = async (q: string) => { field().props.onChangeText(q); tree = await settle(); };
      check("Buscador: está en el detalle del reparto", !!field() && field().props.value === "");
      const callsBefore = api.calls.length;
      await type("4603");
      let txt = textOf(tree);
      check("Buscador por tracking: solo la parada que coincide, aunque esté finalizada (abierta)", !!head(tree, "Paso 5") && !head(tree, "Mitre 10") && !head(tree, "Lavalle 300"), txt.slice(0, 300));
      check("Buscador: destaca el envío que coincide en la parada", txt.includes("Coincide: 4603 · Daniela Cliente"));
      for (const scheme of ["dark", "light"]) {
        const th = createTheme({ scheme });
        useTheme(th); tree = await settle();
        check(`Buscador ${scheme}: el campo y lo destacado se leen`, legibility(tree, th.surfaces.screen).bad.length === 0, legibility(tree, th.surfaces.screen).bad.join(" · "));
      }
      useTheme(dark); tree = await settle();
      check("Buscador: lo que falta para completar sigue mirando todo el recorrido", txt.includes("Queda 1 parada pendiente") && !!pressable(tree, "Queda 1 parada pendiente").props.disabled);
      check("Buscador: la cabecera sigue contando todo", txt.includes("3 envíos · 1 pendiente · 2 finalizados"));
      await type("  LAVALLE ");
      check("Buscador por dirección: sin mayúsculas ni espacios de más", !!head(tree, "Lavalle 300") && !head(tree, "Paso 5") && !head(tree, "Mitre 10"));
      await type("mitre");
      check("Buscador: una parada pendiente queda con sus acciones", !!head(tree, "Mitre 10") && !textOf(tree).includes("Finalizados ("));
      await type("zzz");
      txt = textOf(tree);
      check("Buscador sin coincidencias: lo dice y ofrece volver a todas", txt.includes("Ningún envío de este recorrido coincide con «zzz».") && !head(tree, "Mitre 10") && txt.includes("Ver todas las paradas"));
      check("Buscador: escribir no pide nada a la API", api.calls.length === callsBefore, api.calls.slice(callsBefore).join(", "));
      tree = await press(tree, "Ver todas las paradas");
      check("Buscador: «Ver todas las paradas» vuelve al listado completo, en su orden y con «Finalizados» plegado",
        field().props.value === "" && !!head(tree, "Mitre 10") && !head(tree, "Lavalle 300") && textOf(tree).includes("Finalizados (2)"));
      await type("4602");
      byLabel(tree, "Limpiar búsqueda")[0].props.onPress(); tree = await settle();
      check("Buscador: el botón de limpiar también vuelve al listado completo", field().props.value === "" && !!head(tree, "Mitre 10") && textOf(tree).includes("Finalizados (2)"));
    }
    tree = await press(tree, "Finalizados (2)");
    body = textOf(tree);
    check("Finalizados: al abrirlo, las paradas terminadas en orden de visita, con dirección, destinatario y resultado",
      body.indexOf("Lavalle 300") > 0 && body.indexOf("Lavalle 300") < body.indexOf("Paso 5") && ["Entregado", "Ana Pérez", "CP 1043"].every((x) => textOf(head(tree, "Lavalle 300")).includes(x)));
    tree = await press(tree, "Lavalle 300");
    body = textOf(tree);
    check("Parada entregada por ML: sin «Cerrar parada», «Llegué», «Entregar» ni «No pude entregar»",
      !all(tree, (x) => x.type === "Pressable" && ["Cerrar parada", "Llegué", "Entregar", "No pude entregar"].includes(textOf(x))).length);
    check("Parada entregada: sin textos redundantes", !/ya figuran resueltos|No hace falta cerrarla|Envíos cerrados|1 paquete · 1 entregado/.test(body));
    const deliveredRow = all(tree, (x) => x.type === "View" && textOf(x).includes("4601") && textOf(x).includes("Entregado")).pop();
    const deliveredText = deliveredRow && all(deliveredRow, (x) => x.type === "Text" && textOf(x) === "Entregado")[0];
    check("Parada entregada: «Entregado» en verde y el logo de Mercado Libre", !!deliveredText && flat(deliveredText.props.style).color === dark.status.confirmed.text
      && all(deliveredRow, (x) => x.type === "Image" && x.props.accessibilityLabel === "Mercado Libre").length === 1);
    const dimmed = (address: string) => all(tree, (x) => x.type === "View" && flat(x.props.style).opacity === 0.6 && textOf(x).includes(address)).length > 0;
    check("Parada abierta destacada; las demás atenuadas pero tocables", !dimmed("Lavalle 300") && dimmed("Mitre 10") && dimmed("Paso 5") && !!head(tree, "Mitre 10"));
    tree = await press(tree, "Más");
    check("Parada entregada: «Más» trae la observación con su botón, sin «Saltear»",
      byLabel(tree, "Observación de la parada").length === 1 && textOf(tree).includes("Guardar observación") && !textOf(tree).includes("Saltear parada"));
    nav.calls = []; const before = api.calls.length;
    const opened: string[] = [];
    const linking = RN.Linking as any;
    const prevOpen = linking.openURL; linking.openURL = (u: string) => { opened.push(u); return Promise.resolve(); };
    tree = await press(tree, "Cómo llegar");
    check("Parada: «Cómo llegar» abre Maps con las coordenadas, sin tocar la parada", js(opened) === js(["https://www.google.com/maps/dir/?api=1&destination=-34.6,-58.38"]) && api.calls.length === before);
    tree = await press(tree, "Mitre 10");
    tree = await press(tree, "Cómo llegar");
    check("Parada sin coordenadas: «Cómo llegar» usa la dirección", opened[1] === "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent("Mitre 10"), opened[1]);
    linking.openURL = prevOpen;
    body = textOf(tree);
    check("Parada con un envío propio por entregar: «Llegué», «Entregar», «No pude entregar» y «Cerrar parada»",
      ["Llegué", "Entregar", "No pude entregar", "Cerrar parada"].every((x) => body.includes(x)) && !body.includes("ya figuran resueltos"));
    {
      // «Cómo llegar» y «Llegué» en la misma fila; «Entregar» verde (principal) y «No pude entregar» secundario.
      const goRow = all(tree, (x) => x.type === "View" && textOf(x) === "Cómo llegarLlegué");
      check("Parada: «Cómo llegar» y «Llegué» juntos, en la misma fila", goRow.length === 1 && flat(goRow[0].props.style).flexDirection === "row");
      const deliver = pressable(tree, "Entregar");
      const notDelivered = pressable(tree, "No pude entregar");
      check("Parada: «Entregar» destacado en verde; «No pude entregar» disponible pero secundario",
        flat(deliver.props.style).backgroundColor === dark.colors.success && flat(notDelivered.props.style).backgroundColor === "transparent");
      check("Parada: «Llegué» no se repite abajo", all(tree, (x) => x.type === "Pressable" && textOf(x) === "Llegué").length === 1);
    }
    tree = await press(tree, "Más");
    check("Parada sin entregas: «Saltear parada» dentro de «Más»", textOf(tree).includes("Saltear parada"));
    // Observación: se guarda sola, con su botón; si falla, el texto queda.
    {
      const notesInput = () => byLabel(tree, "Observación de la parada")[0];
      const puts = () => api.calls.filter((c) => c.startsWith("PUT"));
      check("Observación: multilínea, sin enviar con Enter, y «Guardar» apagado sin cambios",
        notesInput().props.multiline === true && !notesInput().props.onSubmitEditing && !!pressable(tree, "Guardar observación").props.disabled);
      notesInput().props.onChangeText("Portón verde"); tree = await settle();
      check("Salir con una observación sin guardar: la pantalla lo frena (Atrás, gesto o barra)", preventRemove.current?.prevent === true);
      api.calls = []; api.bodies = [];
      api.replies["PUT /v2/routes/158/stops/2/notes"] = { ok: false, status: 404, invalidResponse: true, error: "Respuesta inesperada del servidor (404)" };
      pressable(tree, "Guardar observación").props.onPress(); pressable(tree, "Guardar observación").props.onPress(); tree = await settle();
      check("Observación: doble toque, un solo pedido", puts().length === 1, js(api.calls));
      check("Observación sin el endpoint en el servidor: lo dice, no simula el guardado y el texto queda",
        textOf(tree).includes("falta actualizar el servidor") && !textOf(tree).includes("Observación guardada") && notesInput().props.value === "Portón verde");
      api.replies["PUT /v2/routes/158/stops/2/notes"] = new Error("Network request failed");
      tree = await press(tree, "Guardar observación");
      check("Observación sin red: avisa y el texto queda", textOf(tree).includes("Tu texto sigue acá") && notesInput().props.value === "Portón verde");
      // El servidor responde la parada con la observación en driver_notes (la nota del sistema queda en notes).
      api.replies["PUT /v2/routes/158/stops/2/notes"] = { ok: true, stop: { ...r158.stops[1], notes: "escaneado por el chofer", driver_notes: "Portón verde", driver_notes_by: "chofer" } };
      api.bodies = [];
      tree = await press(tree, "Guardar observación");
      check("Observación: PUT /v2/routes/158/stops/2/notes con el texto y confirma", js(api.bodies) === js([["PUT /v2/routes/158/stops/2/notes", { notes: "Portón verde" }]]) && textOf(tree).includes("Observación guardada"), js(api.bodies));
      check("Observación guardada: el campo queda con driver_notes, sin la nota del sistema", notesInput().props.value === "Portón verde" && !textOf(tree).includes("escaneado por el chofer"));
      check("Observación guardada: salir ya no pregunta", preventRemove.current?.prevent === false);
      api.bodies = [];
      tree = await press(tree, "No pude entregar");
      const comment = all(tree, (x) => x.type === "TextInput" && /Comentario \(opcional\)/.test(x.props.placeholder ?? ""))[0];
      check("No pude entregar (propio): comentario opcional, multilínea", !!comment && comment.props.multiline === true);
      comment.props.onChangeText("  Nadie en casa  "); tree = await settle();
      // Un envío a medio cerrar: salir pregunta y solo sale si el chofer lo elige.
      check("Cierre abierto: salir de la pantalla lo frena", preventRemove.current?.prevent === true);
      {
        alerts.length = 0; nav.calls = [];
        const leave = { type: "RESET", payload: { index: 1, routes: [HOME_ROUTE, { name: "EnviosScreen" }] } };
        // Dos formularios frenan la misma salida a la vez: un solo aviso.
        preventRemove.current!.cb({ data: { action: leave } });
        preventRemove.current!.cb({ data: { action: leave } });
        check("Salida frenada dos veces a la vez: un solo aviso", alerts.length === 1, js(alerts));
        const [title, , buttons] = alerts[0] ?? [];
        check("Cierre abierto: el aviso dice que se pierde lo no confirmado y ofrece quedarse o salir",
          title === "Tenés algo sin confirmar" && buttons?.map((b: any) => b.text).join("|") === "Seguir acá|Salir igual", js(alerts));
        check("Cierre abierto: «Seguir acá» no navega", !nav.calls.length && !buttons?.[0]?.onPress);
        buttons?.[1]?.onPress();
        check("Cierre abierto: «Salir igual» hace la navegación que se había frenado", js(nav.calls) === js([["dispatch", leave]]), js(nav.calls));
        alerts.length = 0; nav.calls = [];
        check("Cierre abierto: el texto escrito sigue ahí mientras no se sale", textOf(tree).includes("Confirmar no entregado"));
      }
      // Sin el OK del servidor no hay confirmación: el error queda en el cierre.
      announced.length = 0;
      api.replies["POST /v2/routes/158/stops/2/outcomes"] = { ok: false, status: 409, error: "La parada ya está cerrada" };
      tree = await press(tree, "Confirmar no entregado");
      check("Resultado rechazado: sin check de confirmación ni anuncio, y el error en el cierre",
        !announced.length && !textOf(tree).includes("No entregado registrado") && textOf(tree).includes("La parada ya está cerrada"));
      delete api.replies["POST /v2/routes/158/stops/2/outcomes"];
      api.bodies = [];
      tree = await press(tree, "Confirmar no entregado");
      check("No entregado: confirmación breve recién con el OK", js(announced) === js(["No entregado registrado"]));
      // El cierre ya no frena; la recarga trajo la parada sin la observación (el
      // servidor simulado no la guarda), así que el texto del campo sigue sin guardar.
      check("No entregado confirmado: el cierre ya no frena; sí la observación que la recarga no trajo",
        !textOf(tree).includes("Confirmar no entregado") && notesInput().props.value === "Portón verde" && preventRemove.current?.prevent === true);
      const nd = api.bodies.find(([k]) => k === "POST /v2/routes/158/stops/2/outcomes");
      check("No pude entregar: el comentario viaja en notes (recortado), sin declarar nada más",
        !!nd && js(nd[1]) === js({ delivery_id: nd[1].delivery_id, outcome: "NOT_DELIVERED", notes: "Nadie en casa" }), js(api.bodies));
      api.bodies = [];
      check("Logística inversa: la parada avisa lo que pidió coordinación", textOf(tree).includes("Coordinación pidió traer: Cambio · remera talle M"));
      tree = await press(tree, "Entregar");
      check("Logística inversa al entregar: lo sugiere sin marcarlo (el chofer declara si lo retiró)",
        textOf(tree).includes("Si lo retiraste, marcalo acá abajo")
        && all(tree, (x) => x.type === "Pressable" && textOf(x) === "¿Traés algo de vuelta? (opcional)")[0]?.props.accessibilityState?.expanded === false
        && !all(tree, (x) => x.type === "Pressable" && textOf(x) === "Va y vuelve").length);
      announced.length = 0;
      tree = await press(tree, "Confirmar entrega");
      const post = api.bodies.find(([k]) => k === "POST /v2/routes/158/stops/2/outcomes");
      check("Entrega: confirmación breve (check verde) recién con el OK del servidor, y anunciada",
        all(tree, (x) => x.props?.accessibilityLabel === "Entrega registrada").length === 1 && js(announced) === js(["Entrega registrada"]));
      check("Logística inversa sin marcar: no viaja un retiro que el chofer no declaró", !!post && post[1].closure === undefined && post[1].return_item === undefined, js(post));
      check("Entrega propia: el resultado ya no lleva la observación escondida", !!post && post[1].notes === null, js(api.bodies));
      delete api.replies["PUT /v2/routes/158/stops/2/notes"];
    }
    // Al abrir: el campo trae la observación guardada del chofer (driver_notes), nunca
    // la nota del sistema (notes); «Saltear» manda «salteada» a notes sin tocarla.
    {
      const withNotes = { ...r158, stops: r158.stops.map((s: any) => (s.id === 2 ? { ...s, notes: "escaneado por el chofer", driver_notes: "Timbre roto" } : s)) };
      api.replies = { "GET /v2/routes/158": { ok: true, route: withNotes } };
      let t = await mount(RealReact.createElement(Detail, { navigation: nav, route: { params: { routeId: 158 } } }));
      t = await press(t, "Mitre 10");
      t = await press(t, "Más");
      check("Observación al abrir: la del chofer, no la del sistema", byLabel(t, "Observación de la parada")[0]?.props.value === "Timbre roto" && !textOf(t).includes("escaneado por el chofer"));
      alerts.length = 0; api.bodies = [];
      t = await press(t, "Saltear parada");
      alerts[0][2][1].onPress(); await settle();
      check("Saltear: «salteada» va a notes; la observación del chofer no viaja", js(api.bodies.filter(([k]) => k.endsWith("/skip"))) === js([["PUT /v2/routes/158/stops/2/skip", { notes: "salteada" }]]), js(api.bodies));
      api.replies = { "GET /v2/routes/158": { ok: true, route: r158 } };
      tree = await mount(RealReact.createElement(Detail, { navigation: nav, route: { params: { routeId: 158 } } }));
      tree = await press(tree, "Mitre 10");
    }
    // Mapa del recorrido.
    api.calls = [];
    tree = await press(tree, "Ver recorrido en el mapa");
    const mapModal = all(tree, (x) => x.type === "Modal").find((m) => textOf(m).includes("Recorrido completo"));
    const pins = mapModal ? all(mapModal, (x) => x.type === "Marker").map((m) => textOf(m)) : [];
    check("Mapa del recorrido: las paradas con ubicación, numeradas en orden", js(pins) === js(["1", "3"]), js(pins));
    check("Mapa del recorrido: dice cuántas no tienen ubicación", !!mapModal && textOf(mapModal).includes("1 sin ubicación"));
    {
      const pinBg = (n: string) => flat(all(mapModal, (x) => x.type === "Marker" && textOf(x) === n)[0]?.children?.[0]?.props?.style ?? all(all(mapModal, (x) => x.type === "Marker" && textOf(x) === n)[0], (x) => x.type === "View")[0]?.props.style).backgroundColor;
      check("Mapa del recorrido: la próxima parada resaltada en verde; la cerrada en gris legible", pinBg("1") === dark.colors.success && pinBg("3") === "#5F6670" && textOf(mapModal).includes("la próxima, en verde"), `${pinBg("1")} ${pinBg("3")}`);
    }
    check("Mapa del recorrido: no pide nada al servidor", !api.calls.some((c) => c.startsWith("PUT") || c.startsWith("POST")));
    // Trazado por calles (10-nov): un reparto abierto lo pide UNA vez al abrir el mapa y dibuja una línea por tramo.
    {
      const closeMap = async () => { byLabel(tree, "Cerrar mapa")[0].props.onPress(); tree = await settle(); };
      const lines = (t: any) => { const m = all(t, (x) => x.type === "Modal").find((x) => textOf(x).includes("Recorrido completo")); return m ? all(m, (x) => x.type === "Polyline") : []; };
      await closeMap();
      api.calls = [];
      api.replies = { "GET /v2/routes/158/plan/shape": { ok: true, route_id: 158, stop_ids: [1, 3], missing_stop_ids: [2], shapes: ["_p~iF~ps|U_ulLnnqC"], precision: 6, km: 2.1, seconds: 300 }, ...api.replies };
      tree = await press(tree, "Ver recorrido en el mapa");
      check("Mapa: pide el trazado una sola vez al abrir y dibuja la línea por calles", lines(tree).length === 1 && api.calls.filter((c) => c === "GET /v2/routes/158/plan/shape").length === 1, js(api.calls));
      check("Mapa: con el trazado sigue mostrando las paradas", js(all(all(tree, (x) => x.type === "Modal")[0], (x) => x.type === "Marker").map(textOf)) === js(["1", "3"]));
      await settle();
      check("Mapa: sin sondeo (no lo vuelve a pedir solo)", api.calls.filter((c) => c === "GET /v2/routes/158/plan/shape").length === 1);
      await closeMap();
      api.replies["GET /v2/routes/158/plan/shape"] = { ok: false, status: 503, code: "ROUTING_UNAVAILABLE", error: "No pudimos dibujar el recorrido por calles" };
      tree = await press(tree, "Ver recorrido en el mapa");
      const failedMap = all(tree, (x) => x.type === "Modal").find((x) => textOf(x).includes("Recorrido completo"));
      check("Mapa: si Valhalla falla quedan los marcadores, sin línea y con aviso", lines(tree).length === 0 && js(all(failedMap, (x) => x.type === "Marker").map(textOf)) === js(["1", "3"]) && textOf(failedMap).includes("No pudimos dibujar el recorrido por calles"));
      // Un trazado de otro orden (el coordinador lo cambió) no se dibuja.
      await closeMap();
      api.replies["GET /v2/routes/158/plan/shape"] = { ok: true, route_id: 158, stop_ids: [3, 1], missing_stop_ids: [2], shapes: ["_p~iF~ps|U_ulLnnqC"], precision: 6, km: 2.1, seconds: 300 };
      tree = await press(tree, "Ver recorrido en el mapa");
      check("Mapa: un trazado que no coincide con el orden que se ve no se dibuja", lines(tree).length === 0 && textOf(tree).includes("no coincide con este orden"));
      await closeMap();
      delete api.replies["GET /v2/routes/158/plan/shape"];
      tree = await press(tree, "Ver recorrido en el mapa");
    }

    // Mercado Libre (aunque no sea Flex: se reconoce por el proveedor) se cierra
    // en Envíos Flex: Lynx avisa y no registra nada.
    {
      const r159 = { ...r158, id: 159, stops: [stopOf(5, 1, "DELIVERY", "ARRIVED", { route_id: 159, address: "Corrientes 900", receiver_name: "Mara",
        deliveries: [dlv(5, "OUT_FOR_DELIVERY", null, { tipo_envio: "otro", provider: "mercadolibre" })] })] };
      api.calls = []; alerts.length = 0; api.replies = { "GET /v2/routes/159": { ok: true, route: r159 } };
      tree = await mount(RealReact.createElement(Detail, { navigation: nav, route: { params: { routeId: 159 } } }));
      check("ML en camino: pendiente, «Llegaste · En camino»", textOf(head(tree, "Corrientes 900")).includes("Llegaste · En camino") && textOf(tree).includes("1 envío · 1 pendiente · 0 finalizados"));
      tree = await press(tree, "Corrientes 900");
      const writes = () => api.calls.filter((c) => c.startsWith("POST") || c.startsWith("PUT"));
      tree = await press(tree, "Entregar");
      check("ML: «Entregar» avisa que se finaliza en Envíos Flex, sin pedir nada al servidor",
        js(alerts[0]?.slice(0, 2)) === js(["Entrega de Mercado Libre", "Para confirmar esta entrega, tenés que finalizarla desde la aplicación Envíos Flex de Mercado Libre. Lynx actualizará automáticamente el estado cuando reciba la información."])
        && js(alerts[0]?.[2]?.map((b: any) => b.text)) === js(["Entendido"]) && !writes().length && !textOf(tree).includes("Confirmar entrega"));
      tree = await press(tree, "No pude entregar");
      check("ML: «No pude entregar» avisa lo mismo, sin registrar un no entregado ni abrir el Baúl",
        js(alerts[1]?.slice(0, 2)) === js(["Entrega de Mercado Libre", "Registrá el resultado de esta entrega desde la aplicación Envíos Flex de Mercado Libre. Lynx actualizará el estado automáticamente cuando reciba la información."])
        && !writes().length && !textOf(tree).includes("Confirmar no entregado"));
      tree = await press(tree, "Cerrar parada");
      check("Cerrar una parada con ML sin resultado: avisa del Baúl antes y no cierra sin confirmar",
        alerts[2]?.[0] === "Mercado Libre todavía no lo cerró" && /Baúl/.test(alerts[2]?.[1]) && !writes().length);
      alerts[2][2][1].onPress(); await settle();
      check("«Cerrar igual»: cierra la parada (PUT done), sin observación escondida", js(api.bodies.slice(-1)) === js([["PUT /v2/routes/159/stops/5/done", {}]]), js(api.bodies.slice(-1)));
    }

    // Mercado Libre entrega lo que faltaba: la app se entera al volver de Envíos
    // Flex (primer plano) o a la pantalla, sin sondeo, y deja finalizar sin
    // cerrar cada parada a mano.
    {
      const appStateCbs: any[] = []; const focusCbs: any[] = [];
      const prevAdd = RN.AppState.addEventListener; const prevListen = nav.addListener;
      (RN.AppState as any).addEventListener = (_: string, cb: any) => { appStateCbs.push(cb); return { remove: () => {} }; };
      (nav as any).addListener = (ev: string, cb: any) => { if (ev === "focus") focusCbs.push(cb); return () => {}; };
      api.calls = []; api.replies = { "GET /v2/routes/158": { ok: true, route: r158 } };
      tree = await mount(RealReact.createElement(Detail, { navigation: nav, route: { params: { routeId: 158 } } }));
      const gets = () => api.calls.filter((c) => c === "GET /v2/routes/158").length;
      check("Recorrido: una sola carga al entrar (el primer foco no repite)", gets() === 1 && appStateCbs.length >= 1 && focusCbs.length >= 1, js(api.calls));
      focusCbs.at(-1)(); await settle();
      check("Recorrido: el primer foco no vuelve a pedirlo", gets() === 1);
      const done158 = { ...r158, stops: r158.stops.map((s: any) => s.id === 2 ? { ...s, deliveries: [dlv(2, "DELIVERED", "DELIVERED", { tipo_envio: "propio", provider: null })] } : s) };
      api.replies = { "GET /v2/routes/158": { ok: true, route: done158 } };
      appStateCbs.at(-1)("background"); await settle();
      check("Recorrido: pasar a segundo plano no lo pide", gets() === 1);
      appStateCbs.at(-1)("active"); tree = await settle();
      check("Recorrido: al volver a la app lo relee y refleja lo que cerró ML", gets() === 2 && textOf(tree).includes("3 envíos · 0 pendientes · 3 finalizados") && textOf(tree).includes("Finalizados (3)"));
      focusCbs.at(-1)(); await settle();
      check("Recorrido: al volver a la pantalla lo relee", gets() === 3);
      const finish = pressable(tree, "Completar recorrido");
      check("Recorrido con todas las paradas resueltas: «Completar recorrido» habilitado sin cerrarlas a mano", !finish.props.disabled);
      alerts.length = 0;
      tree = await press(tree, "Completar recorrido");
      check("Completar: pide confirmación antes de enviarlo", alerts[0]?.[0] === "Completar recorrido" && !api.calls.some((c) => c.startsWith("PUT")));
      api.replies["PUT /v2/routes/158/complete"] = { ok: true, route: { ...done158, status: "COMPLETED" } };
      alerts[0][2][1].onPress(); await settle();
      check("Completar: un solo PUT /complete, sin cerrar paradas una por una", js(api.calls.filter((c) => c.startsWith("PUT"))) === js(["PUT /v2/routes/158/complete"]), js(api.calls));
      // Un cancelado sin resultado está terminado (va a «Finalizados»), pero el
      // servidor no cierra esa parada solo: la app la cierra antes de completar.
      const cancelled158 = { ...r158, stops: r158.stops.map((s: any) => s.id === 2 ? { ...s, deliveries: [dlv(2, "CANCELLED", null, { tipo_envio: "propio" })] } : s) };
      api.calls = []; alerts.length = 0;
      api.replies = { "GET /v2/routes/158": { ok: true, route: cancelled158 } };
      tree = await mount(RealReact.createElement(Detail, { navigation: nav, route: { params: { routeId: 158 } } }));
      check("Cancelado: «Finalizados» y «Completar» habilitado sin cerrarla a mano", textOf(tree).includes("Finalizados (3)") && !pressable(tree, "Completar recorrido").props.disabled);
      tree = await press(tree, "Finalizados (3)");
      check("Cancelado: se ve «Cancelado»", textOf(head(tree, "Mitre 10")).includes("Cancelado"));
      tree = await press(tree, "Completar recorrido");
      alerts[0][2][1].onPress(); await settle();
      check("Completar con un cancelado: cierra esa parada y después completa", js(api.calls.filter((c) => c.startsWith("PUT"))) === js(["PUT /v2/routes/158/stops/2/done", "PUT /v2/routes/158/complete"]), js(api.calls));

      // Envíos Flex: «Nadie en domicilio» y «Reprogramado» resuelven la visita
      // (estados de producción del 22-nov, anonimizados). Van a «Finalizados»
      // y al completar la app cierra esas paradas sin escribir un resultado.
      // Si un cierre falla, el recorrido no se completa y se puede reintentar.
      const flex = (id: number, sub: string, text: string) =>
        dlv(id, "OUT_FOR_DELIVERY", null, { provider: "mercadolibre", status_ml: "shipped", substatus_ml: sub, substatus: text });
      const mixed = (doneIds: number[]) => ({ ...r158, id: 161, stops: [
        stopOf(11, 1, "DELIVERY", "PENDING", { route_id: 161, address: "Mitre 11", deliveries: [dlv(11, "DELIVERED", "DELIVERED", { provider: "mercadolibre", status_ml: "delivered" })] }),
        stopOf(12, 2, "DELIVERY", doneIds.includes(12) ? "DONE" : "PENDING", { route_id: 161, address: "Mitre 12", deliveries: [flex(12, "receiver_absent", "Destinatario ausente")] }),
        stopOf(13, 3, "DELIVERY", doneIds.includes(13) ? "DONE" : "PENDING", { route_id: 161, address: "Mitre 13", deliveries: [flex(13, "buyer_rescheduled", "Reprogramado por el comprador")] }),
      ] });
      api.calls = []; alerts.length = 0;
      api.replies = { "GET /v2/routes/161": { ok: true, route: mixed([]) } };
      tree = await mount(RealReact.createElement(Detail, { navigation: nav, route: { params: { routeId: 161 } } }));
      check("Envíos Flex: Entregado + Nadie + Reprogramado, todo finalizado y «Completar» habilitado",
        textOf(tree).includes("3 envíos · 0 pendientes · 3 finalizados") && textOf(tree).includes("Finalizados (3)") && !pressable(tree, "Completar recorrido").props.disabled);
      tree = await press(tree, "Finalizados (3)");
      check("Envíos Flex: cada parada con su resultado de Mercado Libre",
        textOf(head(tree, "Mitre 11")).includes("Entregado") && textOf(head(tree, "Mitre 12")).includes("Nadie en domicilio") && textOf(head(tree, "Mitre 13")).includes("Reprogramado por el comprador"));
      tree = await press(tree, "Mitre 12");
      check("Envíos Flex: aclara que lo informó Mercado Libre y no ofrece registrar nada",
        textOf(tree).includes("Informado por Mercado Libre en Envíos Flex") && !textOf(tree).includes("No pude entregar") && !textOf(tree).includes("Cerrar parada"));
      // La parada 13 falla sin red; al releer, la 12 ya figura cerrada.
      api.replies["PUT /v2/routes/161/stops/13/done"] = [new Error("sin red"), { ok: true, stop: {} }];
      api.replies["GET /v2/routes/161"] = { ok: true, route: mixed([12]) };
      api.calls = []; alerts.length = 0;
      tree = await press(tree, "Completar recorrido");
      alerts[0][2][1].onPress(); tree = await settle();
      check("Cierre automático que falla: no completa y avisa qué parada y que se puede reintentar",
        js(api.calls.filter((c) => c.startsWith("PUT"))) === js(["PUT /v2/routes/161/stops/12/done", "PUT /v2/routes/161/stops/13/done"])
        && textOf(tree).includes("No se pudo cerrar la parada 3: Sin conexión. Revisá la señal y probá de nuevo. El recorrido no se completó: probá de nuevo.")
        && !textOf(tree).includes("Recorrido completado"), js(api.calls));
      check("Cierre automático que falla: relee el recorrido y «Completar» sigue habilitado",
        api.calls.includes("GET /v2/routes/161") && !pressable(tree, "Completar recorrido").props.disabled);
      api.calls = []; alerts.length = 0;
      api.replies["PUT /v2/routes/161/complete"] = { ok: true, route: { ...mixed([12, 13]), status: "COMPLETED" } };
      tree = await press(tree, "Completar recorrido");
      alerts[0][2][1].onPress(); tree = await settle();
      check("Reintento: cierra solo la que faltaba (no repite la 12) y completa, sin registrar resultados",
        js(api.calls.filter((c) => /^(PUT|POST|PATCH|DELETE)/.test(c))) === js(["PUT /v2/routes/161/stops/13/done", "PUT /v2/routes/161/complete"]), js(api.calls));
      // Recorrido grande: 100 paradas, 30 terminadas. Lo terminado no se dibuja
      // hasta abrir «Finalizados»; los pendientes, por sequence.
      const big = { ...r158, id: 160, stops: Array.from({ length: 100 }, (_, i) => stopOf(1000 + i, 100 - i, "DELIVERY", "PENDING", { route_id: 160, address: `Calle ${100 - i}`,
        deliveries: [dlv(1000 + i, i < 30 ? "DELIVERED" : "OUT_FOR_DELIVERY", i < 30 ? "DELIVERED" : null, { tipo_envio: "propio" })] })) };
      api.replies = { "GET /v2/routes/160": { ok: true, route: big } };
      const t0 = Date.now();
      tree = await mount(RealReact.createElement(Detail, { navigation: nav, route: { params: { routeId: 160 } } }));
      const heads = all(tree, (x) => x.type === "Pressable" && x.props.accessibilityState?.expanded !== undefined && /^\d+Calle/.test(textOf(x)));
      const seqs = heads.map((h) => Number(textOf(h).match(/^(\d+)/)?.[1]));
      check("100 paradas: solo las 70 pendientes dibujadas, en orden de sequence; «Finalizados (30)» plegado",
        heads.length === 70 && seqs.every((n, i) => i === 0 || n > seqs[i - 1]) && textOf(tree).includes("Finalizados (30)"), `${heads.length} · ${Date.now() - t0} ms`);
      (RN.AppState as any).addEventListener = prevAdd; (nav as any).addListener = prevListen;
    }

    // Ruteador: el chofer organiza su reparto (sale del depósito, termina en su
    // domicilio, optimiza, ajusta a mano y confirma). Lo visitado no se mueve.
    {
      const Organize = L("src/Presentation/views/driver/routes/RouteOrganizeScreen.tsx").default;
      const loaded158 = { ...r158, status: "LOADED" };
      const PLACES = { ok: true, warehouse: { id: 3, name: "Barracas", address: "Iriarte 2000", latitude: -34.64, longitude: -58.38, valid: true }, home: { address: "Rivadavia 6000", latitude: -34.62, longitude: -58.44, valid: true } };
      const PREVIEW = { ok: true, stop_ids: [2, 1, 3], current_stop_ids: [1, 2, 3], proposed: { km: 5.2, minutes: 18, unreachable_legs: 0 }, current: { km: 7.9, minutes: 26, unreachable_legs: 0 },
        vehicle: "default", missing_stop_ids: [2], start: { kind: "WAREHOUSE", label: "Barracas" }, end: { kind: "HOME", label: "Mi domicilio" } };
      const organizeEl = () => RealReact.createElement(Organize, { navigation: nav, route: { params: { routeId: 158 } } });
      const addresses = (t: any) => all(t, (x) => x.type === "Text" && ["Lavalle 300", "Mitre 10", "Paso 5"].includes(textOf(x))).map(textOf);

      api.calls = []; api.replies = { "GET /v2/routes/158": { ok: true, route: loaded158 } };
      tree = await mount(RealReact.createElement(Detail, { navigation: nav, route: { params: { routeId: 158 } } }));
      tree = await press(tree, "Organizar recorrido");
      check("Ruteador: el reparto ofrece «Organizar recorrido» y lo abre", same(lastNav(), ["navigate", "RouteOrganizeScreen", { routeId: 158 }]));
      api.replies = { "GET /v2/routes/158": { ok: true, route: { ...r158, status: "COMPLETED" } } };
      tree = await mount(RealReact.createElement(Detail, { navigation: nav, route: { params: { routeId: 158 } } }));
      check("Ruteador: un recorrido completado no se organiza", !textOf(tree).includes("Organizar recorrido"));

      for (const scheme of ["dark", "light"]) {
        const th = createTheme({ scheme });
        useTheme(th);
        api.replies = { "GET /v2/routes/158": { ok: true, route: loaded158 }, "GET /v2/routes/158/plan/places": PLACES, "POST /v2/routes/158/plan/preview": PREVIEW };
        tree = await mount(organizeEl());
        tree = await press(tree, "Optimizar");
        check(`Ruteador ${scheme}: legible`, legibility(tree, th.surfaces.screen).bad.length === 0, legibility(tree, th.surfaces.screen).bad.join(" · "));
      }
      useTheme(dark);

      api.calls = []; api.bodies = [];
      api.replies = { "GET /v2/routes/158/plan/places": PLACES, "GET /v2/routes/158": { ok: true, route: loaded158 }, "POST /v2/routes/158/plan/preview": PREVIEW };
      tree = await mount(organizeEl());
      let text = textOf(tree);
      check("Ruteador: al entrar pide el recorrido y los lugares, nada más", js([...api.calls].sort()) === js(["GET /v2/routes/158", "GET /v2/routes/158/plan/places"]), js(api.calls));
      check("Ruteador: por defecto sale del depósito y termina en Mi domicilio", text.includes("Depósito · Barracas") && text.includes("Terminar enMi domicilio") && text.includes("Primera paradaAutomática") && text.includes("Última paradaAutomática"));
      check("Ruteador: sin cambios no hay nada que confirmar", !!pressable(tree, "Confirmar orden").props.disabled);
      check("Ruteador: sin cambios, salir no pregunta", preventRemove.current.prevent === false);
      check("Ruteador: la parada visitada no se mueve (sin flechas)", text.includes("Cerrada · no se mueve") && !byLabel(tree, "Subir parada 3").length && byLabel(tree, "Bajar parada 1").length === 1);
      tree = await press(tree, "Optimizar");
      check("Ruteador: optimizar manda depósito y domicilio por tipo (las coordenadas las pone el servidor)",
        js(api.bodies) === js([["POST /v2/routes/158/plan/preview", { start: { kind: "WAREHOUSE" }, end: { kind: "HOME" }, first_stop_id: null, last_stop_id: null }]]), js(api.bodies));
      text = textOf(tree);
      check("Ruteador: muestra la propuesta (km y minutos, antes y después) y la parada sin ubicación", text.includes("Ahora: 7,9 km · 26 min") && text.includes("Propuesto: 5,2 km · 18 min") && text.includes("Sin ubicación, quedan al final y no entran en el cálculo: Mitre 10") && text.includes("sin tráfico"));
      check("Ruteador: la lista queda en el orden propuesto, lo visitado en su lugar", js(addresses(tree)) === js(["Mitre 10", "Lavalle 300", "Paso 5"]), js(addresses(tree)));
      check("Ruteador: nada se guarda al optimizar", !api.calls.some((c) => c.startsWith("PUT")));
      byLabel(tree, "Bajar parada 1")[0].props.onPress(); tree = await settle();
      check("Ruteador: a mano vuelve al orden original → nada que confirmar", js(addresses(tree)) === js(["Lavalle 300", "Mitre 10", "Paso 5"]) && textOf(tree).includes("Cambiaste el orden a mano") && !!pressable(tree, "Confirmar orden").props.disabled);
      byLabel(tree, "Bajar parada 1")[0].props.onPress(); tree = await settle();
      check("Ruteador: con un orden sin confirmar, salir (Atrás, gesto o barra) pregunta antes", preventRemove.current.prevent === true);
      const SHAPE13 = { ok: true, route_id: 158, stop_ids: [1, 3], missing_stop_ids: [2], shapes: ["_p~iF~ps|U_ulLnnqC"], precision: 6, km: 2.1, seconds: 300 };
      api.replies["POST /v2/routes/158/plan/shape-preview"] = SHAPE13;
      tree = await press(tree, "Ver en el mapa");
      const orgMap = all(tree, (x) => x.type === "Modal").find((m) => textOf(m).includes("Recorrido completo"));
      check("Ruteador: el mapa muestra el orden sin confirmar", !!orgMap && textOf(orgMap).includes("sin confirmar") && js(all(orgMap, (x) => x.type === "Marker").map(textOf)) === js(["2", "3"]));
      check("Ruteador: con un orden sin confirmar pide el trazado de ESE orden (solo ids) y lo dibuja",
        js(api.bodies.filter((b) => b[0].includes("shape-preview"))) === js([["POST /v2/routes/158/plan/shape-preview", { stop_ids: [2, 1, 3] }]])
          && all(orgMap, (x) => x.type === "Polyline").length === 1 && textOf(orgMap).includes("en el orden sin confirmar") && !api.calls.some((c) => c.startsWith("PUT")), js(api.bodies));
      byLabel(tree, "Cerrar mapa")[0].props.onPress(); tree = await settle();
      nav.calls = []; api.bodies = [];
      api.replies["PUT /v2/routes/158/stops/driver-order"] = { ok: true, route: loaded158 };
      tree = await press(tree, "Confirmar orden");
      check("Ruteador: confirmar guarda el orden con el que estaba viendo y vuelve",
        js(api.bodies) === js([["PUT /v2/routes/158/stops/driver-order", { stop_ids: [2, 1, 3], expected_stop_ids: [1, 2, 3] }]]) && same(lastNav(), ["goBack"]), js(api.bodies));
      check("Ruteador: el recorrido, al volver, confirma «Orden guardado» (recién con el OK del servidor)", L("src/Presentation/components/driver/SuccessFlash.tsx").takeFlash() === "Orden guardado");

      // Vista previa del trazado: solo cuando cambia el orden; una respuesta
      // que llega tarde (de un orden que ya no se ve) no se dibuja; 409 y 503 avisan.
      {
        const SAVED = { ok: true, route_id: 158, stop_ids: [1, 3], missing_stop_ids: [2], shapes: ["_p~iF~ps|U_ulLnnqC"], precision: 6, km: 2.1, seconds: 300 };
        const mapOf = (t: any) => all(t, (x) => x.type === "Modal").find((x) => textOf(x).includes("Recorrido completo"));
        const linesOf = (t: any) => (mapOf(t) ? all(mapOf(t), (x) => x.type === "Polyline").length : 0);
        const toggle = async () => { byLabel(tree, "Bajar parada 1")[0].props.onPress(); tree = await settle(); };
        const openMap = async () => { tree = await press(tree, "Ver en el mapa"); };
        const closeMap = async () => { byLabel(tree, "Cerrar mapa")[0].props.onPress(); tree = await settle(); };
        const previews = () => api.calls.filter((c) => c.includes("/plan/shape-preview")).length;
        let late: (v: any) => void = () => {};
        api.calls = []; api.bodies = [];
        api.replies = { "GET /v2/routes/158/plan/places": PLACES, "GET /v2/routes/158/plan/shape": SAVED, "GET /v2/routes/158": { ok: true, route: loaded158 },
          "POST /v2/routes/158/plan/shape-preview": new Promise((ok) => (late = ok)) };
        tree = await mount(organizeEl());
        await toggle();
        await openMap();
        check("Vista previa: mientras no llega, sin línea", previews() === 1 && linesOf(tree) === 0);
        await closeMap();
        await toggle();
        await openMap();
        check("Vista previa: el orden guardado vuelve a pedir su trazado y lo dibuja", linesOf(tree) === 1 && api.calls.filter((c) => c === "GET /v2/routes/158/plan/shape").length === 1, js(api.calls));
        late({ ...SAVED, shapes: ["_p~iF~ps|U_ulLnnqC", "_p~iF~ps|U_ulLnnqC"] });
        tree = await settle();
        check("Vista previa: la respuesta que llegó tarde (otro orden) no se dibuja", linesOf(tree) === 1 && textOf(mapOf(tree)).includes("en el orden guardado"));
        await closeMap();
        api.replies["POST /v2/routes/158/plan/shape-preview"] = { ok: false, status: 409, code: "ROUTE_CHANGED", error: "El recorrido cambió mientras lo organizabas: revisá el orden nuevo" };
        await toggle();
        await openMap();
        check("Vista previa 409: avisa que el recorrido cambió, sin línea", linesOf(tree) === 0 && textOf(mapOf(tree)).includes("El recorrido cambió mientras lo organizabas") && previews() === 2);
        await closeMap();
        api.replies["POST /v2/routes/158/plan/shape-preview"] = { ok: false, status: 503, code: "ROUTING_UNAVAILABLE", error: "No pudimos dibujar el recorrido por calles" };
        await openMap();
        check("Vista previa sin Valhalla: marcadores y aviso, sin línea", linesOf(tree) === 0 && textOf(mapOf(tree)).includes("No pudimos dibujar el recorrido por calles")
          && js(all(mapOf(tree), (x) => x.type === "Marker").map(textOf)) === js(["2", "3"]) && previews() === 3);
        await closeMap();
        api.replies["POST /v2/routes/158/plan/shape-preview"] = SAVED;
        await openMap();
        check("Vista previa: después de una falla se vuelve a pedir y se dibuja", linesOf(tree) === 1 && previews() === 4);
        await closeMap();
        await openMap();
        check("Vista previa: reabrir con el mismo orden no la vuelve a pedir", linesOf(tree) === 1 && previews() === 4, js(api.calls));
        await closeMap();
      }

      // Sin Valhalla no hay propuesta (nunca línea recta): se dice, el orden queda y se puede seguir a mano.
      api.calls = []; api.bodies = [];
      api.replies = { "GET /v2/routes/158/plan/places": PLACES, "GET /v2/routes/158": { ok: true, route: loaded158 },
        "POST /v2/routes/158/plan/preview": { ok: false, status: 503, code: "ROUTING_UNAVAILABLE", error: "No pudimos calcular el recorrido por calles (Valhalla no responde). Tu orden no cambió: podés seguir así o reordenar a mano." },
        "PUT /v2/routes/158/stops/driver-order": { ok: true, route: loaded158 } };
      tree = await mount(organizeEl());
      tree = await press(tree, "Optimizar");
      text = textOf(tree);
      check("Ruteador sin Valhalla: lo dice y no inventa una propuesta", text.includes("No pudimos calcular el recorrido por calles") && !text.includes("Orden propuesto") && !/línea recta|aproximad/i.test(text));
      check("Ruteador sin Valhalla: el orden queda como estaba y no se guarda nada", js(addresses(tree)) === js(["Lavalle 300", "Mitre 10", "Paso 5"]) && !api.calls.some((c) => c.startsWith("PUT")) && !!pressable(tree, "Confirmar orden").props.disabled);
      byLabel(tree, "Bajar parada 1")[0].props.onPress(); tree = await settle();
      nav.calls = [];
      tree = await press(tree, "Confirmar orden");
      check("Ruteador sin Valhalla: igual se puede ordenar a mano y confirmar", js(api.bodies.filter(([k]) => k.startsWith("PUT"))) === js([["PUT /v2/routes/158/stops/driver-order", { stop_ids: [2, 1, 3], expected_stop_ids: [1, 2, 3] }]]) && same(lastNav(), ["goBack"]));
      // Una parada sin camino por calle: se marca cuál, para revisar su dirección.
      api.replies = { "GET /v2/routes/158/plan/places": PLACES, "GET /v2/routes/158": { ok: true, route: loaded158 },
        "POST /v2/routes/158/plan/preview": { ok: false, status: 422, code: "UNREACHABLE_STOPS", stop_ids: [1], error: "Una parada no tiene camino por calle desde el resto: revisá su ubicación. Tu orden no cambió." } };
      tree = await mount(organizeEl());
      tree = await press(tree, "Optimizar");
      const flagged = all(tree, (x) => x.type === "Text" && textOf(x).includes("sin camino por calle: revisá la dirección"));
      check("Ruteador: la parada sin camino por calle se identifica en la lista", flagged.length === 1 && textOf(tree).includes("revisá su ubicación") && js(addresses(tree)) === js(["Lavalle 300", "Mitre 10", "Paso 5"]));

      // Alguien cambió el recorrido mientras tanto: se avisa, se recarga y no se sale.
      api.replies = { "GET /v2/routes/158/plan/places": PLACES, "GET /v2/routes/158": { ok: true, route: loaded158 },
        "POST /v2/routes/158/plan/preview": PREVIEW, "PUT /v2/routes/158/stops/driver-order": { ok: false, status: 409, code: "ROUTE_CHANGED", error: "El recorrido cambió mientras lo organizabas: revisá el orden nuevo y volvé a confirmar" } };
      tree = await mount(organizeEl());
      tree = await press(tree, "Optimizar");
      nav.calls = []; api.calls = [];
      L("src/Presentation/components/driver/SuccessFlash.tsx").takeFlash(); // lo que dejó una confirmación anterior
      tree = await press(tree, "Confirmar orden");
      check("Ruteador: si el recorrido cambió (409), lo dice, lo recarga y no vuelve", textOf(tree).includes("El recorrido cambió mientras lo organizabas") && api.calls.includes("GET /v2/routes/158") && !nav.calls.length);
      check("Ruteador 409: explica qué pasó y qué hacer (revisar y confirmar de nuevo), sin «Orden guardado»",
        textOf(tree).includes("Cargamos el orden actual: revisalo y confirmá de nuevo.") && L("src/Presentation/components/driver/SuccessFlash.tsx").takeFlash() === null);

      // Orden cambiado a mano, sin optimizar: se dice que falta confirmarlo.
      api.replies = { "GET /v2/routes/158/plan/places": PLACES, "GET /v2/routes/158": { ok: true, route: loaded158 } };
      tree = await mount(organizeEl());
      check("Ruteador: sin cambios no hay aviso de orden manual", !textOf(tree).includes("Cambiaste el orden a mano"));
      byLabel(tree, "Bajar parada 1")[0].props.onPress(); tree = await settle();
      check("Ruteador: orden cambiado a mano sin optimizar → aviso y «Confirmar orden» habilitado",
        textOf(tree).includes("Cambiaste el orden a mano: confirmalo para guardarlo.") && !pressable(tree, "Confirmar orden").props.disabled);

      // Sin domicilio: termina sin destino fijo, lo explica y no ofrece «Mi domicilio».
      api.replies = { "GET /v2/routes/158/plan/places": { ...PLACES, home: null }, "GET /v2/routes/158": { ok: true, route: loaded158 } };
      tree = await mount(organizeEl());
      check("Ruteador sin domicilio: «Sin destino fijo» y el aviso para cargarlo", textOf(tree).includes("Terminar enSin destino fijo") && textOf(tree).includes("No tenés domicilio cargado"));
      tree = await press(tree, "Terminar en");
      const homeChoice = all(tree, (x) => typeof x.props?.onPress === "function" && textOf(x).startsWith("Mi domicilio")).pop();
      check("Ruteador sin domicilio: «Mi domicilio» deshabilitado con el motivo", !!homeChoice?.props.disabled && textOf(homeChoice).includes("No tenés domicilio cargado"));

      // Otra dirección: se busca con el buscador de Mi domicilio y no se guarda como domicilio.
      api.calls = []; api.bodies = [];
      api.replies = { "GET /v2/routes/158/plan/places": PLACES, "GET /v2/routes/158": { ok: true, route: loaded158 }, "POST /v2/routes/158/plan/preview": PREVIEW,
        "GET /v2/driver-home/geo/search": { ok: true, candidates: [{ latitude: -34.6, longitude: -58.37, displayName: "Lavalle 300, CABA, Argentina", address: "Lavalle 300", locality: "CABA" }] } };
      tree = await mount(organizeEl());
      tree = await press(tree, "Terminar en");
      tree = await press(tree, "Otra dirección");
      check("Ruteador: otra dirección vale solo para este recorrido", textOf(tree).includes("no cambia tu domicilio"));
      all(tree, (x) => x.type === "TextInput" && x.props.placeholder === "Calle 123, Localidad")[0].props.onChangeText("Lavalle 300, CABA");
      tree = await settle();
      tree = await press(tree, "Buscar");
      tree = await press(tree, "Lavalle 300, CABA");
      check("Ruteador: la dirección elegida queda como fin", textOf(tree).includes("Terminar enOtra dirección · Lavalle 300, CABA"));
      tree = await press(tree, "Optimizar");
      const sent = api.bodies.find(([k]) => k === "POST /v2/routes/158/plan/preview")?.[1];
      check("Ruteador: manda la dirección elegida con sus coordenadas, sin tocar Mi domicilio",
        js(sent?.end) === js({ kind: "CUSTOM", latitude: -34.6, longitude: -58.37, label: "Lavalle 300, CABA" }) && !api.calls.some((c) => c.startsWith("PUT /v2/driver-home")), js(sent));

      // Sin depósito con ubicación: sale de la ubicación actual; sin GPS, lo dice y no pide nada.
      api.calls = []; api.bodies = [];
      api.replies = { "GET /v2/routes/158/plan/places": { ...PLACES, warehouse: null }, "GET /v2/routes/158": { ok: true, route: loaded158 } };
      tree = await mount(organizeEl());
      check("Ruteador sin depósito: sale de «Mi ubicación actual»", textOf(tree).includes("Salir desdeMi ubicación actual"));
      tree = await press(tree, "Optimizar");
      check("Ruteador sin GPS: lo explica y no pide la propuesta", textOf(tree).includes("No pudimos leer tu ubicación") && !api.calls.some((c) => c.startsWith("POST")));
    }

    // Perfil del alta: la selfie como avatar (Inicio y Mi cuenta) y los datos y documentos cargados.
    {
      const FB = "https://firebasestorage.googleapis.com/v0/b/lynx-mobile-7d96b.firebasestorage.app/o/drivers%2F7%2F";
      const ROLE = { ok: true, rol: "DRIVER", data: { id: 49, vehiculo: "moto · Honda · Wave", patente: "AB123CD", dni: "30111222", cuil: "20301112223", cbu: "0000003100000000000001", alias: "ana.mp" } };
      const EXTRA = { ok: true, extra: { driver_id: 49, selfie: `${FB}selfie.jpg?alt=media&token=t`, dni_frente: `${FB}dni.jpg?alt=media&token=t`, dni_dorso: `${FB}dni2.jpg`, registro_frente: null, registro_dorso: null, cedula_frente: null, cedula_dorso: null } };
      const avatars = (t: any) => all(t, (x) => x.type === "Image" && x.props.accessibilityLabel === "Tu foto");
      api.calls = [];
      api.replies = { "GET /v2/users/7/role": ROLE, "GET /v2/drivers/49/extra": EXTRA, "GET /v2/driver-home/me": { ok: true, home: { address: "Lavalle 300" } } };
      tree = await mount(RealReact.createElement(Account));
      const av = avatars(tree);
      check("Mi cuenta: la selfie del alta como avatar circular", av.length === 1 && av[0].props.source.uri === EXTRA.extra.selfie && flat(av[0].props.style).borderRadius === 25);
      check("Mi cuenta: lee la ficha y los documentos del chofer con los pedidos de siempre", api.calls.includes("GET /v2/users/7/role") && api.calls.includes("GET /v2/drivers/49/extra"), js(api.calls));
      let acc = textOf(tree);
      check("Mi cuenta: vehículo y documentos enviados", acc.includes("moto · Honda · Wave · Patente AB123CD") && acc.includes("2 de 6 enviados"));
      check("Mi cuenta: los datos de pago no se muestran", !acc.includes("ana.mp") && !acc.includes("0000003100000000000001"));
      check("Mi cuenta: versión, canal y actualización en curso, para soporte", acc.includes("Lynx 1.0.0 · preview · actualización 1a2b3c4d · runtime 0ffd0b43"), acc.slice(-120));
      tree = await press(tree, "Datos personales");
      acc = textOf(tree);
      check("Mi cuenta: datos personales (nombre, correo, DNI, CUIL)", acc.includes("ana@lynx.test") && acc.includes("30111222") && acc.includes("20301112223") && acc.includes("Ana María"));
      check("Mi cuenta: Documentación abre un visor (no una sección desplegable)", !all(tree, (x) => x.type === "Modal").length);
      tree = await press(tree, "Documentación");
      const viewer = all(tree, (x) => x.type === "Modal").pop();
      const vtext = viewer ? textOf(viewer) : "";
      check("Mi cuenta: el visor muestra los documentos enviados dentro de la app", !!viewer && all(viewer, (x) => x.type === "Image" && x.props.source?.uri === EXTRA.extra.dni_frente).length === 1);
      check("Mi cuenta: cada documento dice si se envió o falta (sin inventar una validación)",
        byLabel(viewer, "DNI · frente: enviado").length === 1 && byLabel(viewer, "Registro · frente: falta").length === 1 && !/aprobad|validad|rechazad/i.test(vtext), vtext);
      check("Mi cuenta: un documento que falta se dice en su página, sin romper el visor", vtext.includes("Registro · frente: no enviado") && vtext.includes("Para cargarlo, hablá con tu coordinador."));
      check("Mi cuenta: arranca en el primer documento enviado, con Anterior deshabilitado", vtext.includes("1 de 6") && !!byLabel(viewer, "Documento anterior")[0]?.props.disabled);
      byLabel(viewer, "Registro · frente: falta")[0].props.onPress(); tree = await settle();
      check("Mi cuenta: tocar un documento de arriba lo muestra", textOf(all(tree, (x) => x.type === "Modal").pop()).includes("3 de 6"));
      byLabel(tree, "Cerrar documentación")[0].props.onPress(); tree = await settle();
      check("Mi cuenta: cerrar el visor", !all(tree, (x) => x.type === "Modal").length);
      for (const scheme of ["dark", "light"]) {
        const th = createTheme({ scheme });
        useTheme(th);
        api.replies = { "GET /v2/users/7/role": ROLE, "GET /v2/drivers/49/extra": EXTRA, "GET /v2/driver-home/me": { ok: true, home: { address: "Lavalle 300" } } };
        tree = await mount(RealReact.createElement(Account));
        tree = await press(tree, "Documentación");
        check(`Mi cuenta ${scheme}: documentos legibles`, legibility(tree, th.surfaces.screen).bad.length === 0, legibility(tree, th.surfaces.screen).bad.join(" · "));
      }
      useTheme(dark);
      // Una selfie de otro servidor no se pide: queda el avatar genérico.
      api.replies = { "GET /v2/users/7/role": ROLE, "GET /v2/drivers/49/extra": { ok: true, extra: { selfie: "https://otro.example/yo.jpg" } }, "GET /v2/driver-home/me": { ok: true, home: null } };
      tree = await mount(RealReact.createElement(Account));
      check("Mi cuenta: sin selfie segura, el avatar genérico de siempre", !avatars(tree).length && all(tree, (x) => x.type === "Image" && x.props.source?.asset).length === 1 && textOf(tree).includes("Sin documentos enviados"));
      // Sin red: el avatar genérico y la cuenta igual se ve.
      api.replies = { "GET /v2/users/7/role": new Error("Network request failed"), "GET /v2/driver-home/me": { ok: true, home: null } };
      tree = await mount(RealReact.createElement(Account));
      check("Mi cuenta sin red: avatar genérico, sin error ni bloqueo", !avatars(tree).length && textOf(tree).includes("Datos personales"));
      // Cambiar la foto: la cámara del alta, vista previa con Guardar y Cancelar;
      // la nueva se ve recién cuando la ficha releída la trae. La cámara real no
      // dispara en esta prueba: mientras dura el bloque, la vista de cámara es un
      // botón que entrega la foto (la pantalla ya está cargada por el stack).
      {
        const camModule = L("src/Presentation/ui/CameraCaptureView.tsx");
        const realCamera = camModule.CameraCaptureView;
        camModule.CameraCaptureView = (p: any) => RealReact.createElement("Pressable", {
          accessibilityLabel: "Sacar foto", onPress: () => p.onCaptured("file:///cache/Camera/nueva.jpg", 900, 1200),
          cam: { kicker: p.kicker, facing: p.facing, overlayMode: p.overlayMode, permissionText: p.permissionText },
        });
        const Selfie = L("src/Presentation/views/driver/account/DriverSelfieScreen.tsx").default;
        const NEW = `${FB}selfie_nueva.jpg?alt=media&token=n`;
        const SAVED = { ok: true, extra: { ...EXTRA.extra, selfie: NEW } };
        const file = { size: 900_000, type: "image/jpeg" };
        const realFetch = (globalThis as any).fetch;
        (globalThis as any).fetch = async () => ({ blob: async () => ({ ...file }) });
        const both = () => RealReact.createElement(RealReact.Fragment, null, RealReact.createElement(Account), RealReact.createElement(Selfie));
        const open = async (extra: any) => {
          uploads.calls = []; uploads.fail = false; uploads.url = NEW; nav.calls = []; api.bodies = [];
          api.calls = []; api.replies = { "GET /v2/users/7/role": ROLE, "GET /v2/drivers/49/extra": extra, "GET /v2/driver-home/me": { ok: true, home: null } };
          tree = await mount(both());
          byLabel(tree, "Sacar foto")[0].props.onPress(); tree = await settle();
        };
        const shownAvatar = () => avatars(tree)[0]?.props.source.uri;
        const puts = () => api.bodies.filter(([k]) => k === "PUT /v2/drivers/49/extra").map(([, b]) => b);

        api.replies = { "GET /v2/users/7/role": ROLE, "GET /v2/drivers/49/extra": EXTRA, "GET /v2/driver-home/me": { ok: true, home: null } };
        tree = await mount(RealReact.createElement(Account));
        check("Mi cuenta: «Cambiar foto» junto a la selfie actual", byLabel(tree, "Cambiar foto").length === 1 && shownAvatar() === EXTRA.extra.selfie);
        nav.calls = [];
        byLabel(tree, "Cambiar foto")[0].props.onPress();
        check("Mi cuenta: «Cambiar foto» abre la cámara", js(lastNav()) === js(["navigate", "DriverSelfieScreen"]));

        uploads.calls = []; api.replies = { "GET /v2/users/7/role": ROLE, "GET /v2/drivers/49/extra": EXTRA, "GET /v2/driver-home/me": { ok: true, home: null } };
        tree = await mount(both());
        const cam = byLabel(tree, "Sacar foto")[0]?.props.cam;
        check("Cambiar foto: la cámara del alta, frontal y con el marco de selfie", js(cam) === js({ kicker: "MI CUENTA", facing: "front", overlayMode: "selfie", permissionText: "Necesitamos acceso a la cámara para sacar tu nueva foto de perfil." }), js(cam));

        // Guardar: sube, guarda solo la selfie, relee y recién ahí la muestra.
        await open([EXTRA, SAVED]);
        let body = textOf(tree);
        check("Cambiar foto: vista previa con Guardar y Cancelar, sin subir nada todavía",
          body.includes("¿Usamos esta foto?") && byLabel(tree, "Vista previa de la nueva foto")[0]?.props.source.uri === "file:///cache/Camera/nueva.jpg"
          && body.includes("Guardar") && body.includes("Cancelar") && !uploads.calls.length && shownAvatar() === EXTRA.extra.selfie, body.slice(0, 200));
        let release: (v: any) => void = () => {};
        api.replies["PUT /v2/drivers/49/extra"] = new Promise((r) => (release = r));
        tree = await press(tree, "Guardar");
        check("Cambiar foto: mientras guarda, indicador y botones apagados", textOf(tree).includes("Guardando…") && !!pressable(tree, "Guardando…").props.disabled && !!pressable(tree, "Cancelar").props.disabled);
        check("Cambiar foto: mientras guarda, la foto visible sigue siendo la anterior", shownAvatar() === EXTRA.extra.selfie);
        release({ ok: true }); tree = await settle();
        check("Cambiar foto: sube al Storage del alta (su carpeta, tipo selfie, JPG)", js(uploads.calls) === js([{ driverId: "7", documentType: "selfie", uri: "file:///cache/Camera/nueva.jpg", mimeType: "image/jpeg" }]), js(uploads.calls));
        check("Cambiar foto: PUT /v2/drivers/49/extra solo con la selfie (no toca los otros documentos)", js(puts()) === js([{ driver: { selfie: NEW } }]), js(api.bodies));
        check("Cambiar foto: relee la ficha después de guardar", api.calls.lastIndexOf("GET /v2/drivers/49/extra") > api.calls.indexOf("PUT /v2/drivers/49/extra"), api.calls.join(", "));
        check("Cambiar foto: confirmada, se ve la nueva en Mi cuenta y se vuelve", shownAvatar() === NEW && js(lastNav()) === js(["goBack"]));

        // El servidor contesta ok pero la ficha no la trae (chofer sin fila de documentos): no es un éxito.
        await open([EXTRA, EXTRA]);
        tree = await press(tree, "Guardar");
        body = textOf(tree);
        check("Cambiar foto: ok sin guardar se detecta al releer, con un error claro", body.includes("El servidor no guardó la foto en tu ficha. Avisale a coordinación.") && body.includes("Tu foto anterior sigue igual."), body.slice(0, 300));
        check("Cambiar foto: sin guardar, la anterior queda y no se vuelve", shownAvatar() === EXTRA.extra.selfie && !nav.calls.some((c) => c[0] === "goBack"));
        check("Cambiar foto: después del error se puede volver a intentar", !pressable(tree, "Guardar").props.disabled);

        // La subida falla: no se toca la ficha.
        await open([EXTRA, SAVED]);
        uploads.fail = true;
        tree = await press(tree, "Guardar");
        check("Cambiar foto: si la subida falla, lo dice y no toca la ficha", textOf(tree).includes("No se pudo subir la foto. Revisá la conexión y probá de nuevo.") && !puts().length && shownAvatar() === EXTRA.extra.selfie);

        // El servidor la rechaza (otra ficha, sesión): su error y la anterior.
        await open([EXTRA, SAVED]);
        api.replies["PUT /v2/drivers/49/extra"] = { ok: false, status: 403, error: "Acceso denegado" };
        tree = await press(tree, "Guardar");
        check("Cambiar foto: un rechazo del servidor se muestra y queda la anterior", textOf(tree).includes("Acceso denegado") && shownAvatar() === EXTRA.extra.selfie && !nav.calls.some((c) => c[0] === "goBack"));

        // Formato o tamaño inválido: no se sube.
        await open([EXTRA, SAVED]);
        file.type = "image/heic";
        tree = await press(tree, "Guardar");
        check("Cambiar foto: un formato que no es JPG ni PNG no se sube", textOf(tree).includes("La foto tiene que ser JPG o PNG.") && !uploads.calls.length && !puts().length);
        file.type = "image/jpeg"; file.size = 6 * 1024 * 1024;
        tree = await press(tree, "Guardar");
        check("Cambiar foto: una foto de más de 5 MB no se sube", textOf(tree).includes("La foto es muy pesada") && !uploads.calls.length);
        file.size = 900_000;

        // Cancelar: vuelve sin subir ni guardar nada.
        await open([EXTRA, SAVED]);
        tree = await press(tree, "Cancelar");
        check("Cambiar foto: Cancelar vuelve sin subir ni guardar", js(lastNav()) === js(["goBack"]) && !uploads.calls.length && !puts().length && shownAvatar() === EXTRA.extra.selfie);

        for (const scheme of ["dark", "light"]) {
          const th = createTheme({ scheme });
          useTheme(th);
          await open([EXTRA, EXTRA]);
          tree = await press(tree, "Guardar");
          check(`Cambiar foto ${scheme}: vista previa y error legibles`, legibility(tree, th.surfaces.screen).bad.length === 0, legibility(tree, th.surfaces.screen).bad.join(" · "));
        }
        useTheme(dark);
        (globalThis as any).fetch = realFetch;
        camModule.CameraCaptureView = realCamera;
      }
      // Inicio: la selfie en el botón de perfil, junto al rayito Turbo.
      api.calls = [];
      api.replies = { "GET /v2/users/7/role": ROLE, "GET /v2/drivers/49/extra": EXTRA };
      tree = await mount(RealReact.createElement(HomeScreen, { navigation: nav, route: { params: {} } }));
      const profileBtn = byLabel(tree, "Perfil")[0];
      check("Inicio: la selfie en el botón de perfil (círculo)", !!profileBtn && avatars(profileBtn).length === 1 && flat(avatars(profileBtn)[0].props.style).borderRadius === 21);
      check("Inicio: el rayito Turbo sigue igual", byLabel(tree, "Opciones Turbo").length === 1);
      // El asistente: en la cabecera, a la izquierda del rayito (y ya no flotando sobre la barra).
      const headerOrder = all(tree, (x) => ["Asistente de ayuda", "Opciones Turbo", "Perfil"].includes(x.props?.accessibilityLabel)).map((x) => x.props.accessibilityLabel);
      check("Inicio: cabecera asistente · Turbo · perfil, un solo asistente", JSON.stringify(headerOrder) === JSON.stringify(["Asistente de ayuda", "Opciones Turbo", "Perfil"]), JSON.stringify(headerOrder));
      nav.calls = [];
      byLabel(tree, "Asistente de ayuda")[0].props.onPress();
      check("Inicio: el asistente abre la ayuda", JSON.stringify(nav.calls) === JSON.stringify([["navigate", "DriverHelpScreen"]]), JSON.stringify(nav.calls));
      check("Inicio: la selfie se pide una vez", api.calls.filter((c) => c === "GET /v2/drivers/49/extra").length === 1);
      api.replies = { "GET /v2/users/7/role": { ok: true, rol: "DRIVER", data: { id: 49 } }, "GET /v2/drivers/49/extra": { ok: true, extra: null } };
      tree = await mount(RealReact.createElement(HomeScreen, { navigation: nav, route: { params: {} } }));
      check("Inicio sin selfie: el ícono de siempre", !avatars(byLabel(tree, "Perfil")[0]).length);
    }

    // Inicio: Turbo compacto; sin habilitación no ofrece prenderlo; tope alcanzado.
    const homeEl = () => RealReact.createElement(HomeScreen, { navigation: nav, route: { params: {} } });
    setEnviosApi({ "POST /driver/availability/get": { ok: true, turbo_enabled: false, turbo_active: false }, [`GET /v2/routes/mine?date=${TODAY}`]: { ok: true, routes: [ROUTES[0]] }, [`GET /v2/routes/mine?date=${YESTERDAY}`]: { ok: true, routes: [] } });
    api.replies["/driver/availability/get"] = { ok: true, turbo_enabled: false, turbo_active: false };
    tree = await mount(homeEl());
    byLabel(tree, "Opciones Turbo")[0].props.onPress(); tree = await settle();
    check("Inicio sin habilitación Turbo: el panel no ofrece prenderlo y lo explica", !all(tree, (x) => typeof x.props?.onValueChange === "function").length && textOf(tree).includes("No habilitado") && textOf(tree).includes("Pedile la habilitación"));
    setEnviosApi({ "GET /v2/turbo/groups/mine": { ok: true, groups: [], load: { morning: 10, cap_morning: 10, other: 1, cap_other: 5, morning_until: "13:00" } } });
    tree = await mount(homeEl());
    byLabel(tree, "Opciones Turbo")[0].props.onPress(); tree = await settle();
    check("Inicio habilitado: el panel tiene el interruptor, los activos y el aviso de tope solo si se alcanzó", all(tree, (x) => typeof x.props?.onValueChange === "function").length === 1 && textOf(tree).includes("Disponible para Turbo") && textOf(tree).includes("Turbos activos: 11") && textOf(tree).includes("Llegaste al tope de Turbos que se entregan antes de las 13:00.") && !textOf(tree).includes("de 10 a la mañana"), (all(tree, (x) => x.type === "Modal" && textOf(x).includes("Ver ofertas"))[0] ? textOf(all(tree, (x) => x.type === "Modal" && textOf(x).includes("Ver ofertas"))[0]) : "sin panel") + " · switches=" + all(tree, (x) => typeof x.props?.onValueChange === "function").length);
  }

  // 20) Alta: «Tu domicilio» entre Vehículo y fotos; opcional y en el servidor.
  {
    const js = (x: any) => JSON.stringify(x);
    const { OnboardingStackNavigator } = L("src/Presentation/navigator/OnboardingStackNavigator.tsx");
    useTheme(createTheme({ scheme: "dark", style: "marble" }));
    stackScreens.clear(); stackScreens.add("Home");
    nav.calls = []; setDriverApi();
    api.replies["GET /v2/driver-home/me"] = { ok: true, home: { address: null, latitude: null, longitude: null } };
    let tree = await mount(RealReact.createElement(OnboardingStackNavigator));
    const txt = textOf(tree);
    check("Alta: el paso «Tu domicilio» está registrado", registeredScreens.has("Home"));
    check("Alta › Tu domicilio: título y el texto del paso, opcional", txt.includes("Tu domicilio") && txt.includes("Indicá dónde preferís terminar tus recorridos") && txt.includes("Es opcional"));
    check("Alta › Tu domicilio: lee del servidor (no del teléfono)", api.calls.includes("GET /v2/driver-home/me"));
    const lg = legibility(tree, PUBLIC_THEME.surfaces.screen);
    check("Alta › Tu domicilio: claro y legible", lg.bad.length === 0, lg.bad.join(" · "));
    tree = await press(tree, "Ahora no");
    check("Alta › Tu domicilio: «Ahora no» sigue a las fotos sin guardar nada", js(lastNav()) === js(["navigate", "Selfie"]) && !api.calls.some((c) => c.startsWith("PUT")));
    api.replies["GET /v2/driver-home/me"] = { ok: true, home: { address: "Lavalle 300", latitude: -34.6, longitude: -58.4 } };
    tree = await mount(RealReact.createElement(OnboardingStackNavigator));
    check("Alta › Tu domicilio: con domicilio cargado, «Continuar»", !!pressable(tree, "Continuar") && !textOf(tree).includes("Ahora no"));
    stackScreens.clear();
  }

  // Colectas habituales (10-nov): una tarjeta por horario, la asistencia de
  // mañana y la ejecución de hoy a mano desde la misma tarjeta.
  {
    const js = (x: any) => JSON.stringify(x);
    const Collections = L("src/Presentation/views/driver/routes/CollectionsScreen.tsx").default;
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const day = (n: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return iso(d); };
    const col = (id: number, n: number, extra: any = {}) => ({
      id, type: "PICKUP", status: "ASSIGNED", scheduled_date: day(n), stops_count: 3, deliveries_count: 0, load_expected_count: null, load_confirmed_count: null,
      template_id: 9, template_name: "MAÑANERO 02", departure_time: "09:00:00", template_departure_id: 41, template_weekdays: [0, 1, 2, 3, 4, 5, 6],
      driver_confirmation: null, confirmation_state: "PENDING", ...extra,
    });
    const week = (tomorrowAnswer: string | null) => [
      col(501, 0), col(502, 1, { driver_confirmation: tomorrowAnswer }), col(503, 2), col(504, 3),
      col(511, 1, { template_departure_id: 42, departure_time: "15:00:00", template_weekdays: [1, 3] }),
      col(521, 1, { template_id: null, template_name: null, template_departure_id: null, template_weekdays: null, departure_time: null }),
    ];
    const focusCbs: any[] = [];
    const prevListen = nav.addListener;
    (nav as any).addListener = (ev: string, cb: any) => { if (ev === "focus") focusCbs.push(cb); return () => {}; };
    api.calls = []; api.bodies = []; nav.calls = [];
    api.replies = { "GET /v2/routes/mine": { ok: true, routes: week(null) } };
    let ct = await mount(RealReact.createElement(Collections, { navigation: nav }));
    focusCbs.at(-1)(); ct = await settle();
    const ctext = textOf(ct);
    const names = all(ct, (x) => x.type === "Text" && textOf(x) === "MAÑANERO 02").length;
    check("Colectas: un horario de lunes a domingo es UNA tarjeta (no una por fecha)", names === 2, `${names} tarjetas MAÑANERO 02`);
    check("Colectas: la tarjeta dice días, hora y tiendas", ctext.includes("Todos los días") && ctext.includes("Comienza a las 09:00") && ctext.includes("3 tiendas") && ctext.includes("Lun y Mié"));
    check("Colectas: pregunta por mañana con el texto de siempre",ctext.includes("¿Confirmás tu asistencia para mañana?") && !ctext.includes("¿Podés realizarla?Lunes"));
    check("Colectas: la extraordinaria va aparte, con su propia tarjeta", ctext.includes("Extraordinarias") && ctext.includes("Colecta #521"));
    // 26-nov: la de hoy sin aceptar tiene su propio renglón, antes que el de mañana.
    check("Colectas: la de hoy pregunta en su renglón, antes que mañana", /HOY, .*¿Podés hacer la colecta de hoy\?.*MAÑANA, .*¿Confirmás tu asistencia para mañana\?/.test(ctext), ctext.slice(0, 400));
    check("Colectas: el ✓ de hoy es para la de hoy", byLabel(ct, "Aceptar la colecta de hoy").length === 1 && byLabel(ct, "No puedo hoy").length === 1);
    api.replies["PUT /v2/routes/502/confirmation"] = { ok: true, route: col(502, 1, { driver_confirmation: "ACCEPTED" }) };
    api.replies["GET /v2/routes/mine"] = { ok: true, routes: week("ACCEPTED") };
    byLabel(ct, "Confirmar asistencia para mañana")[0].props.onPress(); ct = await settle();
    check("Colectas: confirmar manda la respuesta de la ejecución de MAÑANA, y solo esa",
      js(api.bodies.filter(([k]) => k.startsWith("PUT"))) === js([["PUT /v2/routes/502/confirmation", { response: "ACCEPTED" }]]), js(api.bodies));
    check("Colectas: después de confirmar dice «Asistencia confirmada para mañana.»", textOf(ct).includes("Asistencia confirmada para mañana."));
    byLabel(ct, "Ver colecta MAÑANERO 02")[0].props.onPress(); await settle();
    check("Colectas: tocar la tarjeta abre la ejecución de hoy", js(lastNav()) === js(["navigate", "RouteDetailScreen", { routeId: 501, name: "MAÑANERO 02" }]), js(lastNav()));
    (nav as any).addListener = prevListen;
  }
  // 22) Chat interno (nov-2026): la pestaña «Mensajes» de Alertas, la charla,
  // la derivación desde el asistente y el push de un mensaje.
  {
    const js = (x: any) => JSON.stringify(x);
    const Chat = L("src/Presentation/views/driver/chat/ChatScreen.tsx").default;
    const Help = L("src/Presentation/views/driver/help/DriverHelpScreen.tsx").default;
    const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    // El chofer tiene una sola charla: la fija con el equipo de Lynx.
    const INBOX = { ok: true, unread_total: 3, conversations: [{
      id: 2, kind: "driver", role: "member", title: "Lynx", can_write: true,
      last_message: { id: 102, body: "¿Llegaste a la tienda?", author_name: "Ana", created_at: ago(5) }, unread: 3,
    }] };
    const CONV = { id: 2, kind: "driver", role: "member", can_write: true, title: "Lynx" };
    const msg = (id: number, body: string, extra: any = {}) => ({ id, kind: "text", body, created_at: ago(5), author: { id: 401, name: "Ana Coordinadora" }, mine: false, from_team: true, ...extra });
    // Sin ofertas: el número de Alertas en la barra es solo el del chat.
    const setChatApi = (over: Record<string, any> = {}) => {
      setDriverApi();
      api.replies = { ...over, ...api.replies, "GET /v2/turbo/offers/mine": { ok: true, offers: [] }, "GET /v2/chat/inbox": INBOX, "GET /v2/chat/unread": { ok: true, unread_total: 3 }, ...over };
      api.bodies = [];
    };
    const body = (key: string) => api.bodies.filter(([k]) => k === key).map(([, b]) => b);
    const tab = (tree: any, label: string) => all(tree, (x) => x.props?.accessibilityRole === "tab" && textOf(x).startsWith(label))[0];

    // Lista de chats: el asistente y la charla con Lynx.
    const dark = createTheme({ scheme: "dark" });
    useTheme(dark);
    setChatApi(); nav.calls = [];
    alertsParams.current = { tab: "messages" };
    let tree = await mount(RealReact.createElement(Alerts));
    let txt = textOf(tree);
    check("Chat: Alertas tiene Notificaciones · Ofertas · Mensajes, y abre en Mensajes", ["Notificaciones", "Ofertas", "Mensajes"].every((l) => !!tab(tree, l)) && tab(tree, "Mensajes").props.accessibilityState.selected);
    check("Chat: la pestaña y la barra cuentan los mensajes sin leer", tab(tree, "Mensajes").props.accessibilityLabel === "Mensajes: 3" && byLabel(tree, "Alertas: 3").length === 1, byLabel(tree, "Alertas").map((x) => x.props.accessibilityLabel).join(", "));
    check("Chat: lista desde /v2/chat/inbox", api.calls.includes("GET /v2/chat/inbox"));
    check("Chat: arriba el asistente y después la charla con Lynx (sin canales ni «Escribile a…»)",
      txt.indexOf("Asistente") >= 0 && txt.indexOf("Asistente") < txt.indexOf("Lynx") && !txt.includes("Escribile a"), txt.slice(0, 300));
    check("Chat: la charla con su último mensaje y sus no leídos", txt.includes("¿Llegaste a la tienda?") && byLabel(tree, "Lynx: 3 sin leer").length === 1);
    for (const scheme of ["dark", "light"]) {
      const th = createTheme({ scheme });
      useTheme(th);
      tree = await settle();
      const lg = legibility(tree, th.surfaces.screen);
      check(`Chat ${scheme}: la lista es legible y usa los colores del tema`, lg.bad.length === 0 && foreignColors(tree, th).length === 0, [...lg.bad, ...foreignColors(tree, th)].slice(0, 4).join(" · "));
    }
    useTheme(dark);
    byLabel(tree, "Lynx: 3 sin leer")[0].props.onPress();
    check("Chat: tocar la charla la abre", js(lastNav()) === js(["navigate", "ChatScreen", { conversationId: 2, title: "Lynx" }]));
    // La fila (el botón flotante se llama igual).
    pressable(tree, "Dudas de uso de la app").props.onPress();
    check("Chat: el asistente es el primer chat", js(lastNav()) === js(["navigate", "DriverHelpScreen"]));
    setChatApi({ "GET /v2/chat/inbox": { ok: false, error: "No autorizado" } });
    tree = await mount(RealReact.createElement(Alerts));
    check("Chat: si la lista no carga, se dice por qué (y el asistente sigue a mano)", textOf(tree).includes("No autorizado") && textOf(tree).includes("Dudas de uso de la app"), textOf(tree).slice(0, 300));

    // La charla: autor del equipo, derivada del asistente, leída, enviar, anteriores.
    const THREAD = { ok: true, conversation: CONV, has_more: true, messages: [
      msg(5, "Pregunta al asistente: ¿Cuánto me pagan?", { kind: "handoff", author: { id: 403, name: "Chofer" }, mine: true, from_team: false }),
      msg(6, "¿Llegaste a la tienda?"),
    ] };
    setChatApi({
      "GET /v2/chat/conversations/2/messages?before=5": { ok: true, conversation: CONV, has_more: false, messages: [msg(3, "Mensaje viejo")] },
      "GET /v2/chat/conversations/2/messages": THREAD,
      "POST /v2/chat/conversations/2/read": { ok: true, last_read_message_id: 6 },
      "POST /v2/chat/conversations/2/messages": { ok: true, message: msg(7, "Sí, ya estoy", { author: { id: 403, name: "Chofer" }, mine: true, from_team: false, created_at: new Date().toISOString() }) },
    });
    nav.calls = []; openChats.length = 0;
    alertsParams.current = { conversationId: 2, title: "Lynx" };
    tree = await mount(RealReact.createElement(Chat));
    txt = textOf(tree);
    check("Charla: título, mensajes y quién del equipo escribió", txt.includes("Lynx") && txt.includes("¿Llegaste a la tienda?") && txt.includes("Ana Coordinadora"));
    check("Charla: la consulta derivada del asistente se distingue", txt.includes("Consulta derivada desde el asistente"));
    check("Charla: marca leído hasta el último mensaje y lo informa al aviso de push", js(body("POST /v2/chat/conversations/2/read")) === js([{ message_id: 6 }]) && js(openChats) === js([2]), js(body("POST /v2/chat/conversations/2/read")) + " " + js(openChats));
    for (const scheme of ["dark", "light"]) {
      const th = createTheme({ scheme });
      useTheme(th);
      tree = await settle();
      const lg = legibility(tree, th.surfaces.screen);
      check(`Charla ${scheme}: legible y con los colores del tema`, lg.bad.length === 0 && foreignColors(tree, th).length === 0, [...lg.bad, ...foreignColors(tree, th)].slice(0, 4).join(" · "));
    }
    useTheme(dark);
    const input = () => all(tree, (x) => x.type === "TextInput")[0];
    input().props.onChangeText("Sí, ya estoy");
    tree = await settle();
    byLabel(tree, "Enviar mensaje")[0].props.onPress();
    tree = await settle();
    check("Charla: enviar manda el texto y lo muestra; el campo queda vacío",
      js(body("POST /v2/chat/conversations/2/messages")) === js([{ body: "Sí, ya estoy" }]) && textOf(tree).includes("Sí, ya estoy") && input().props.value === "");
    api.replies["POST /v2/chat/conversations/2/messages"] = { ok: false, error: "Sin conexión con el servidor" };
    input().props.onChangeText("Otro");
    tree = await settle();
    byLabel(tree, "Enviar mensaje")[0].props.onPress();
    tree = await settle();
    check("Charla: si no se pudo enviar, el texto vuelve al campo con el error", input().props.value === "Otro" && textOf(tree).includes("Sin conexión con el servidor"));
    tree = await press(tree, "Ver anteriores");
    check("Charla: «Ver anteriores» trae los de antes, en orden", textOf(tree).includes("Mensaje viejo") && textOf(tree).indexOf("Mensaje viejo") < textOf(tree).indexOf("¿Llegaste a la tienda?") && !textOf(tree).includes("Ver anteriores"));
    nav.routes = [{ name: "DriverScreen" }, { name: "NotificationsScreen" }, { name: "ChatScreen" }];
    tree = await press(tree, "Chats");
    check("Charla: «<<» vuelve a la lista que ya está abierta (no apila otra)", js(lastNav()) === js(["popTo", "NotificationsScreen", { tab: "messages" }]));
    nav.routes = [{ name: "DriverScreen" }, { name: "ChatScreen" }];
    tree = await press(tree, "Chats");
    check("Charla: «<<» sin la lista atrás (vino de un push): la lista toma su lugar", js(lastNav()) === js(["replace", "NotificationsScreen", { tab: "messages" }]));
    nav.routes = [];
    setChatApi({ "GET /v2/chat/conversations/1/messages": { ok: true, has_more: false, conversation: { ...CONV, id: 1, can_write: false }, messages: [msg(8, "Mañana no hay colectas")] } });
    alertsParams.current = { conversationId: 1 };
    tree = await mount(RealReact.createElement(Chat));
    check("Charla: al salir de una charla se deja de silenciar su push", openChats[openChats.length - 2] === null, js(openChats));
    check("Charla: si el servidor no deja escribir, no hay campo para escribir", textOf(tree).includes("En esta charla no podés escribir.") && !all(tree, (x) => x.type === "TextInput").length && textOf(tree).includes("Ana Coordinadora"));

    // Asistente: «Consultalo con coordinación» deriva la respuesta.
    const LATEST = { ok: true, conversation: { id: 4, updated_at: new Date().toISOString(), messages: [
      { id: 54, role: "user", content: "¿Cuánto me pagan por un Turbo?" },
      { id: 55, role: "assistant", content: "No veo tus pagos: eso lo resuelve coordinación.", escalated: true },
    ] } };
    setChatApi({
      "GET /v2/assistant/status": { ok: true, enabled: true, daily_limit: 30, remaining_today: 30 },
      "GET /v2/assistant/conversations/latest": LATEST,
      "POST /v2/chat/handoff": { ok: true, conversation_id: 12, title: "Lynx" },
    });
    nav.calls = [];
    tree = await mount(RealReact.createElement(Help));
    check("Asistente: la respuesta que deriva trae el botón", !!pressable(tree, "Consultalo con coordinación"));
    for (const scheme of ["dark", "light"]) {
      const th = createTheme({ scheme });
      useTheme(th);
      tree = await settle();
      const lg = legibility(tree, th.surfaces.screen);
      check(`Asistente ${scheme}: el botón de derivar es legible`, lg.bad.length === 0 && foreignColors(tree, th).length === 0, [...lg.bad, ...foreignColors(tree, th)].slice(0, 4).join(" · "));
    }
    useTheme(dark);
    tree = await press(tree, "Consultalo con coordinación");
    check("Asistente: derivar manda esa respuesta y abre la charla con Lynx",
      js(body("POST /v2/chat/handoff")) === js([{ assistant_message_id: 55 }]) && js(lastNav()) === js(["navigate", "ChatScreen", { conversationId: 12, title: "Lynx" }]), js(nav.calls));
    api.replies["POST /v2/chat/handoff"] = { ok: false, error: "Sin conexión con el servidor" };
    nav.calls = [];
    tree = await press(tree, "Consultalo con coordinación");
    check("Asistente: si no se pudo derivar, lo dice y no navega", !nav.calls.length && textOf(tree).includes("Sin conexión con el servidor"));
    tree = await press(tree, "Chats");
    check("Asistente: «<<» lleva a la lista de chats", js(lastNav()) === js(["replace", "NotificationsScreen", { tab: "messages" }]));

    // Push de un mensaje: con la app abierta, se pone al día el número; tocado, abre la charla.
    setEnviosApi(); push.handlers = null;
    tree = await mount(RealReact.createElement(HomeScreen, { navigation: nav, route: { params: {} } }));
    check("Inicio: se registra el aviso de mensajes del chat", typeof push.handlers?.onChatMessage === "function");
    nav.calls = []; api.calls = [];
    push.handlers.onChatMessage({ conversationId: 2, source: "received" });
    tree = await settle();
    check("Push de chat con la app abierta: no cambia de pantalla y relee los no leídos", !nav.calls.length && api.calls.includes("GET /v2/chat/unread"), js(nav.calls));
    push.handlers.onChatMessage({ conversationId: 2, source: "response" });
    check("Push de chat tocado: abre esa charla", js(lastNav()) === js(["navigate", "ChatScreen", { conversationId: 2 }]));
    push.handlers.onChatMessage({ conversationId: null, source: "response" });
    check("Push de chat sin charla: abre la lista", js(lastNav()) === js(["popTo", "NotificationsScreen", { tab: "messages" }]));
    alertsParams.current = {};
  }

  // 22b) Sugerencias y errores (POST /v2/feedback, el de la WebApp): accesos
  // en Mi cuenta (chofer) e Inicio (Picker), el formulario, la foto opcional y
  // lo técnico en `page`; un envío a la vez y, si falla, no se pierde el texto.
  {
    const js = (x: any) => JSON.stringify(x);
    const files = fsFiles;
    const Feedback = L("src/Presentation/views/common/feedback/FeedbackScreen.tsx").default;
    const FeedbackPhoto = L("src/Presentation/views/common/feedback/FeedbackPhotoScreen.tsx").default;
    const Account = L("src/Presentation/views/driver/account/DriverAccountScreen.tsx").default;
    const PickerHome = L("src/Presentation/views/picker/PickerHomeScreen.tsx").default;
    const { rememberScreen } = L("src/Presentation/views/common/feedback/feedbackContext.ts");
    const sendBtn = (tree: any) => all(tree, (x) => x.type === "TouchableOpacity" && /^(Enviar|Enviando…)/.test(textOf(x)))[0];
    const input = (tree: any) => all(tree, (x) => x.type === "TextInput")[0];
    const posts = () => api.bodies.filter(([k]) => k === "POST /v2/feedback").map(([, b]) => b);
    const open = async (params: any) => { alertsParams.current = params; nav.calls = []; return mount(RealReact.createElement(Feedback, { navigation: nav, route: { params } })); };
    const fill = async (tree: any, kind: string, text: string) => {
      byLabel(tree, kind)[0].props.onPress(); tree = await settle();
      input(tree).props.onChangeText(text); return settle();
    };

    // Accesos: Mi cuenta del chofer (después de Ayuda) e Inicio del Picker (antes de Cerrar sesión).
    let tree = await mount(RealReact.createElement(Account, { navigation: nav, route: { params: {} } }));
    const accountText = textOf(tree);
    check("Sugerencias: en Mi cuenta, después de Ayuda", accountText.includes("Sugerencias y errores") && accountText.indexOf("Ayuda") < accountText.indexOf("Sugerencias y errores"));
    nav.calls = [];
    tree = await press(tree, "Sugerencias y errores");
    check("Sugerencias: Mi cuenta abre el formulario del chofer", js(lastNav()) === js(["navigate", "FeedbackScreen", { area: "driver" }]), js(lastNav()));
    contextOverride.set(UserContext, { user: { id: 7, rol: "ADMIN", profile: "PICKER", username: "p", permissions: [] }, isAuthLoading: false });
    api.replies = { "GET /v2/warehouse/shelves": { ok: true, warehouse_id: 1, shelves: [] } };
    tree = await mount(RealReact.createElement(PickerHome, { navigation: nav, route: { params: {} } }));
    const homeText = textOf(tree);
    check("Sugerencias: en el Inicio del Picker, antes de Cerrar sesión", homeText.includes("Sugerencias y errores") && homeText.indexOf("Sugerencias y errores") < homeText.indexOf("Cerrar sesión"));
    nav.calls = [];
    tree = await press(tree, "Sugerencias y errores");
    check("Sugerencias: el Inicio abre el formulario del Picker", js(lastNav()) === js(["navigate", "FeedbackScreen", { area: "picker" }]), js(lastNav()));
    contextOverride.delete(UserContext);
    api.replies = {};

    // Formulario: sin tipo ni texto no se puede mandar.
    rememberScreen({ index: 0, routes: [{ name: "DriverStack", state: { index: 1, routes: [{ name: "DriverScreen" }, { name: "DriverScanScreen" }] } }] });
    tree = await open({ area: "driver" });
    check("Sugerencias: «Enviar» deshabilitado sin tipo ni descripción", sendBtn(tree)?.props.disabled === true);
    check("Sugerencias: dice qué datos técnicos se adjuntan", /versión de Lynx/.test(textOf(tree)) && /modelo del teléfono/.test(textOf(tree)) && /No se envían tus datos de contacto/.test(textOf(tree)));
    tree = await fill(tree, "Error", "ab");
    check("Sugerencias: con menos de 3 caracteres sigue deshabilitado", sendBtn(tree).props.disabled === true && /Mínimo 3 caracteres/.test(textOf(tree)));
    check("Sugerencias: el texto de ayuda es el de la WebApp", input(tree).props.placeholder === "Qué estabas haciendo, qué esperabas que pasara y qué pasó." && input(tree).props.maxLength === 2000);
    input(tree).props.onChangeText("  La cámara no lee el QR con poca luz  "); tree = await settle();
    check("Sugerencias: contador de caracteres", /\d+ \/ 2000/.test(textOf(tree)));
    check("Sugerencias: con tipo y descripción se habilita", sendBtn(tree).props.disabled === false);

    // Envío: un solo POST con el contrato del servidor y lo técnico en page.
    api.bodies = []; api.calls = [];
    api.replies = { "POST /v2/feedback": { ok: true, report: { id: 41, created_at: "2026-11-24T12:00:00Z" } } };
    sendBtn(tree).props.onPress(); sendBtn(tree).props.onPress();
    tree = await settle();
    const sent = posts();
    check("Sugerencias: dos toques seguidos mandan un solo reporte", sent.length === 1, String(sent.length));
    const b = sent[0] ?? {};
    check("Sugerencias: manda tipo y descripción sin espacios de más", b.kind === "ERROR" && b.message === "La cámara no lee el QR con poca luz", js(b));
    check("Sugerencias: page con origen, área, pantalla, versión, Android y modelo", /^Mobile · Driver · pantalla DriverScanScreen · Lynx 1\.0\.0 · preview · actualización 1a2b3c4d · runtime 0ffd0b43 · Android 14 · samsung SM-A155M$/.test(b.page), b.page);
    check("Sugerencias: sin token, email, teléfono ni nombre del dispositivo", !/eyJ|@|Bearer|Teléfono de Ana/.test(js(b)), js(b));
    check("Sugerencias: viewport de la pantalla y sin foto", b.viewport === "360x800" && !("screenshot" in b), js(b));
    check("Sugerencias: confirma el envío", /¡Gracias! Lo recibimos y lo vamos a revisar\./.test(textOf(tree)));
    nav.calls = [];
    tree = await press(tree, "Volver");
    check("Sugerencias: «Volver» después de mandar", js(lastNav()) === js(["goBack"]), js(lastNav()));

    // Errores: el mensaje del servidor (429) o la falta de red, sin perder lo escrito.
    for (const [name, replyWith, expected] of [
      ["límite por hora (429)", { ok: false, status: 429, error: "Ya mandaste muchos reportes en la última hora. Probá de nuevo más tarde." }, "Ya mandaste muchos reportes en la última hora."],
      ["sin red", new Error("sin red"), "Sin conexión. Revisá la señal y probá de nuevo."],
      ["sin respuesta a tiempo", new Error("sin respuesta en 60000 ms"), "Puede que el reporte haya llegado"],
    ] as [string, any, string][]) {
      tree = await open({ area: "driver" });
      tree = await fill(tree, "Sugerencia", "Que muestre el total de paquetes");
      api.replies = { "POST /v2/feedback": replyWith };
      sendBtn(tree).props.onPress(); tree = await settle();
      check(`Sugerencias: ${name}, avisa y no pierde el texto`, textOf(tree).includes(expected) && input(tree).props.value === "Que muestre el total de paquetes" && sendBtn(tree).props.disabled === false, textOf(tree).slice(0, 300));
    }

    // Foto: «Sacar foto» abre la cámara; la que vuelve se muestra, se manda y se puede quitar.
    tree = await open({ area: "picker" });
    nav.calls = [];
    byLabel(tree, "Sacar foto")[0].props.onPress();
    check("Sugerencias: «Sacar foto» abre la cámara", js(lastNav()) === js(["navigate", "FeedbackPhotoScreen"]), js(lastNav()));
    files["file:///foto1.jpg"] = "/9j/4AAQSkZJRg==";
    tree = await open({ area: "picker", photoUri: "file:///foto1.jpg" });
    const thumb = all(tree, (x) => x.type === "Image" && x.props.accessibilityLabel === "Foto adjunta")[0];
    check("Sugerencias: muestra la miniatura de la foto", thumb?.props.source?.uri === "file:///foto1.jpg");
    tree = await fill(tree, "Error", "La etiqueta salió cortada");
    api.bodies = []; api.replies = { "POST /v2/feedback": { ok: true, report: { id: 42 } } };
    sendBtn(tree).props.onPress(); tree = await settle();
    const withPhoto = posts()[0] ?? {};
    check("Sugerencias: la foto viaja como JPEG en base64", withPhoto.screenshot === "data:image/jpeg;base64,/9j/4AAQSkZJRg==", String(withPhoto.screenshot).slice(0, 60));
    check("Sugerencias: page del Picker", /^Mobile · Picker · /.test(withPhoto.page), withPhoto.page);

    tree = await open({ area: "picker", photoUri: "file:///foto1.jpg" });
    tree = await press(tree, "Quitar foto");
    check("Sugerencias: «Quitar foto» la saca", !all(tree, (x) => x.type === "Image" && x.props.accessibilityLabel === "Foto adjunta").length && byLabel(tree, "Sacar foto").length === 1);
    tree = await fill(tree, "Error", "Sin foto esta vez");
    api.bodies = [];
    sendBtn(tree).props.onPress(); tree = await settle();
    check("Sugerencias: sin foto se manda sin screenshot", posts().length === 1 && !("screenshot" in posts()[0]));

    files["file:///grande.jpg"] = "A".repeat(2_900_000);
    tree = await open({ area: "driver", photoUri: "file:///grande.jpg" });
    check("Sugerencias: una foto de más de 2 MB no se adjunta y se avisa", /pesa más de 2 MB/.test(textOf(tree)) && !all(tree, (x) => x.type === "Image" && x.props.accessibilityLabel === "Foto adjunta").length);
    tree = await fill(tree, "Error", "Igual lo mando");
    check("Sugerencias: sin la foto se puede mandar igual", sendBtn(tree).props.disabled === false);
    files["file:///rota.jpg"] = new Error("ENOENT");
    tree = await open({ area: "driver", photoUri: "file:///rota.jpg" });
    check("Sugerencias: una foto que no se puede leer se avisa", /No se pudo leer la foto/.test(textOf(tree)));

    // La cámara de la foto pide una resolución liviana; la del alta, la de siempre.
    tree = await mount(RealReact.createElement(FeedbackPhoto, { navigation: nav, route: { params: {} } }));
    const cam = all(tree, (x) => x.type === "CameraView")[0];
    check("Sugerencias: la cámara del reporte elige una resolución liviana", typeof cam?.props.onCameraReady === "function" && "pictureSize" in (cam?.props ?? {}));
    const { CameraCaptureView } = L("src/Presentation/ui/CameraCaptureView.tsx");
    tree = await mount(RealReact.createElement(CameraCaptureView, { title: "Frente del DNI", overlayMode: "document", onCaptured: () => {} }));
    const docCam = all(tree, (x) => x.type === "CameraView")[0];
    check("Sugerencias: la cámara del alta y los documentos no cambia", !!docCam && (!("onCameraReady" in docCam.props) && !("pictureSize" in docCam.props)), js(Object.keys(docCam?.props ?? {})));

    alertsParams.current = {};
    api.replies = {}; api.bodies = [];
  }

  // 23) Chat del Picker (Chat V2, solo TEST): Alertas › Mensajes, la charla
  // con «<<» a su lista, el push CHAT_MESSAGE y lo que el servidor no deja.
  {
    const js = (x: any) => JSON.stringify(x);
    const PickerAlerts = L("src/Presentation/views/picker/PickerNotificationsScreen.tsx").default;
    const PickerHome = L("src/Presentation/views/picker/PickerHomeScreen.tsx").default;
    const Chat = L("src/Presentation/views/driver/chat/ChatScreen.tsx").default;
    const People = L("src/Presentation/views/driver/chat/ChatPeopleScreen.tsx").default;
    const { backToPickerChatList } = L("src/Presentation/views/driver/chat/chatStore.ts");
    const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const picker = { id: 7, rol: "ADMIN", profile: "PICKER", username: "p" };
    contextOverride.set(UserContext, { user: picker, isAuthLoading: false });
    const tab = (tree: any, label: string) => all(tree, (x) => x.props?.accessibilityRole === "tab" && textOf(x).startsWith(label))[0];
    const body = (key: string) => api.bodies.filter(([k]) => k === key).map(([, b]) => b);
    const INBOX = { ok: true, unread_total: 2, conversations: [{
      id: 31, kind: "direct", role: "member", title: "Ana", can_write: true, other: { id: 401, name: "Ana", online: true },
      last_message: { id: 310, body: "¿Llegó la colecta de Mitre?", author_name: "Ana", created_at: ago(3) }, unread: 2,
    }] };
    // El servidor de TEST anota los mensajes del chat también en la bandeja.
    const MY = { ok: true, notifications: [
      { id: 91, delivery_id: null, type: "CHAT_MESSAGE", title: "Ana", body: "Ana: ¿Llegó la colecta de Mitre?", data: { conversationId: 31, kind: "direct" }, created_at: ago(3) },
      { id: 92, delivery_id: 5, type: "ASIGNACION_RESPUESTA", title: "Envío aceptado por el driver", body: "Juan aceptó el envío 4600", data: {}, created_at: ago(9) },
    ] };
    const setPickerChatApi = (over: Record<string, any> = {}) => {
      api.replies = { "GET /v2/chat/inbox": INBOX, "GET /v2/chat/unread": { ok: true, unread_total: 2 }, "GET /v2/notifications/my": MY, ...over };
      api.calls = []; api.bodies = [];
    };

    // Mensajes desde Alertas: sus charlas de a uno, sin el asistente del chofer.
    setPickerChatApi(); nav.calls = [];
    let tree = await mount(RealReact.createElement(PickerAlerts, { navigation: nav, route: { params: { warehouseId: 1, tab: "messages" } } }));
    let txt = textOf(tree);
    check("Picker chat: Alertas tiene Notificaciones · Mensajes y abre en Mensajes", !!tab(tree, "Notificaciones") && tab(tree, "Mensajes")?.props.accessibilityState?.selected === true);
    check("Picker chat: lista sus charlas desde /v2/chat/inbox, con el último mensaje y sin el asistente",
      api.calls.includes("GET /v2/chat/inbox") && txt.includes("¿Llegó la colecta de Mitre?") && byLabel(tree, "Ana, en línea: 2 sin leer").length === 1 && !txt.includes("Dudas de uso de la app"), txt.slice(0, 300));
    byLabel(tree, "Ana, en línea: 2 sin leer")[0].props.onPress();
    check("Picker chat: tocar la charla abre PickerChatScreen", js(lastNav()) === js(["navigate", "PickerChatScreen", { conversationId: 31, title: "Ana" }]), js(lastNav()));
    byLabel(tree, "Nueva charla")[0].props.onPress();
    check("Picker chat: «Nueva charla» abre el directorio", js(lastNav()) === js(["navigate", "PickerChatPeopleScreen"]), js(lastNav()));

    // Notificaciones: el mensaje de chat no aparece ni cuenta; se marca visto para no ocupar los 20.
    tab(tree, "Notificaciones").props.onPress(); tree = await settle();
    txt = textOf(tree);
    check("Picker chat: en Notificaciones no se repite el mensaje del chat",
      txt.includes("Envío aceptado por el driver") && !txt.includes("Ana: ¿Llegó la colecta de Mitre?") && textOf(tab(tree, "Notificaciones")).includes("1"), txt.slice(0, 400));
    check("Picker chat: el aviso de chat de la bandeja se marca visto (solo ese)", js(body("PUT /v2/notifications/seen")) === js([{ ids: [91] }]), js(api.bodies));

    // La lista no carga (sin permiso): se dice por qué.
    setPickerChatApi({ "GET /v2/chat/inbox": { ok: false, error: "No autorizado", status: 403 } });
    tree = await mount(RealReact.createElement(PickerAlerts, { navigation: nav, route: { params: { warehouseId: 1, tab: "messages" } } }));
    check("Picker chat: si el servidor no deja ver la lista, lo dice", textOf(tree).includes("No autorizado"));

    // La charla: leer, responder y «<<» a la lista del Picker.
    const CONV = { id: 31, kind: "direct", role: "member", can_write: true, title: "Ana" };
    const msg = (id: number, text: string, extra: any = {}) => ({ id, kind: "text", body: text, created_at: ago(3), author: { id: 401, name: "Ana" }, mine: false, from_team: false, ...extra });
    setPickerChatApi({
      "GET /v2/chat/conversations/31/messages": { ok: true, conversation: CONV, has_more: false, messages: [msg(309, "Hola"), msg(310, "¿Llegó la colecta de Mitre?")] },
      "POST /v2/chat/conversations/31/read": { ok: true, last_read_message_id: 310 },
      "POST /v2/chat/conversations/31/messages": { ok: true, message: msg(311, "Sí, ya la recibimos", { author: { id: 7, name: "Picker" }, mine: true, created_at: new Date().toISOString() }) },
    });
    nav.calls = [];
    alertsParams.current = { conversationId: 31, title: "Ana" };
    tree = await mount(RealReact.createElement(Chat, { onBack: backToPickerChatList }));
    check("Picker chat: la charla muestra los mensajes anteriores y marca leído", textOf(tree).includes("Hola") && textOf(tree).includes("¿Llegó la colecta de Mitre?") && js(body("POST /v2/chat/conversations/31/read")) === js([{ message_id: 310 }]));
    all(tree, (x) => x.type === "TextInput")[0].props.onChangeText("Sí, ya la recibimos");
    tree = await settle();
    byLabel(tree, "Enviar mensaje")[0].props.onPress(); tree = await settle();
    check("Picker chat: responder manda el texto y lo muestra", js(body("POST /v2/chat/conversations/31/messages")) === js([{ body: "Sí, ya la recibimos" }]) && textOf(tree).includes("Sí, ya la recibimos"));
    nav.routes = [{ name: "PickerHomeScreen" }, { name: "PickerNotificationsScreen", params: { warehouseId: 1, tab: "notifications" } } as any, { name: "PickerChatScreen" }];
    byLabel(tree, "Volver a los chats")[0].props.onPress();
    check("Picker chat: «<<» vuelve a sus Alertas › Mensajes, conservando el depósito", js(lastNav()) === js(["popTo", "PickerNotificationsScreen", { warehouseId: 1, tab: "messages" }]), js(lastNav()));
    nav.routes = [{ name: "PickerHomeScreen" }, { name: "PickerChatScreen" }];
    byLabel(tree, "Volver a los chats")[0].props.onPress();
    check("Picker chat: «<<» desde un push (sin la lista atrás) la pone en su lugar, en el área Picker", js(lastNav()) === js(["replace", "PickerNotificationsScreen", { warehouseId: null, tab: "messages" }]), js(lastNav()));
    nav.routes = [];

    // Una charla ajena (p. ej. un push que era de otro usuario): el servidor responde 404.
    setPickerChatApi({ "GET /v2/chat/conversations/77/messages": { ok: false, error: "charla inexistente", status: 404 } });
    alertsParams.current = { conversationId: 77 };
    tree = await mount(RealReact.createElement(Chat, { onBack: backToPickerChatList }));
    check("Picker chat: una charla que el servidor no le deja ver no muestra nada ni deja escribir",
      textOf(tree).includes("Esta charla ya no está disponible.") && !all(tree, (x) => x.type === "TextInput").length && !api.calls.some((c) => c.startsWith("POST")), textOf(tree).slice(0, 200));

    // Nueva charla: el directorio de usuarios internos abre la charla de a uno.
    setPickerChatApi({
      "GET /v2/chat/people": { ok: true, people: [{ id: 402, name: "Bruno", profile: "COORDINADOR", online: false, conversation_id: null }] },
      "POST /v2/chat/direct": { ok: true, conversation_id: 32 },
    });
    nav.calls = [];
    tree = await mount(RealReact.createElement(People, { chatRoute: "PickerChatScreen", onBack: backToPickerChatList })); await new Promise((r) => setTimeout(r, 5)); tree = await settle();
    pressable(tree, "Bruno").props.onPress(); tree = await settle();
    const opened = lastNav();
    check("Picker chat: elegir a alguien del directorio abre esa charla de a uno",
      js(body("POST /v2/chat/direct")) === js([{ user_id: 402 }]) && opened?.[1] === "PickerChatScreen" && opened?.[2]?.conversationId === 32, js(nav.calls));

    // Push CHAT_MESSAGE en el Inicio del Picker (usuario con push habilitado).
    const prevUsers = process.env.EXPO_PUBLIC_PICKER_PUSH_USERS;
    process.env.EXPO_PUBLIC_PICKER_PUSH_USERS = "p";
    notif.received.length = 0; notif.tapped.length = 0;
    setPickerChatApi({ "GET /v2/warehouse/shelves": { ok: true, warehouse_id: 1, shelves: [] } });
    nav.calls = [];
    tree = await mount(RealReact.createElement(PickerHome, { navigation: nav, route: { params: {} } }));
    check("Picker push: el Inicio escucha avisos y toques", notif.received.length > 0 && notif.tapped.length > 0);
    const tap = (id: string, data: any) => notif.tapped.at(-1)({ notification: { request: { identifier: id, content: { data } } } });
    api.calls = [];
    notif.received.at(-1)({ request: { content: { data: { type: "CHAT_MESSAGE", conversationId: 31 } } } }); await settle();
    check("Picker push: un mensaje con la app abierta no cambia de pantalla y relee los no leídos", !nav.calls.length && api.calls.includes("GET /v2/chat/unread"), js(nav.calls) + js(api.calls));
    tap("n1", { type: "CHAT_MESSAGE", conversationId: 31, kind: "direct" });
    check("Picker push: tocar un mensaje abre esa charla", js(lastNav()) === js(["navigate", "PickerChatScreen", { conversationId: 31 }]), js(lastNav()));
    nav.calls = [];
    tap("n1", { type: "CHAT_MESSAGE", conversationId: 31 });
    check("Picker push: el mismo toque no se atiende dos veces", !nav.calls.length);
    tap("n2", { type: "CHAT_MESSAGE" });
    check("Picker push: un mensaje sin charla abre Alertas › Mensajes", lastNav()?.[1] === "PickerNotificationsScreen" && lastNav()?.[2]?.tab === "messages", js(lastNav()));
    tap("n3", { type: "ASIGNACION_RESPUESTA" });
    check("Picker push: otro aviso abre la bandeja de notificaciones", lastNav()?.[1] === "PickerNotificationsScreen" && lastNav()?.[2]?.tab === undefined, js(lastNav()));
    if (prevUsers === undefined) delete process.env.EXPO_PUBLIC_PICKER_PUSH_USERS; else process.env.EXPO_PUBLIC_PICKER_PUSH_USERS = prevUsers;

    // Sin push habilitado no se registra el teléfono ni se escuchan toques.
    notif.received.length = 0; notif.tapped.length = 0;
    tree = await mount(RealReact.createElement(PickerHome, { navigation: nav, route: { params: {} } }));
    check("Picker push: un Picker sin push habilitado no escucha avisos", notif.received.length === 0 && notif.tapped.length === 0);
    alertsParams.current = {};
    contextOverride.delete(UserContext);
  }

  // 24) Linterna de los escáneres (QrScanner): manual, apagada al entrar, en
  // los seis escáneres; se apaga al desactivar la cámara o pasar a segundo
  // plano; en el chofer va debajo de «Volver» (arriba a la derecha está el
  // resumen de la sesión).
  {
    const AppTheme = L("src/Presentation/theme/AppTheme.tsx").default;
    const { QrScanner } = L("src/Presentation/components/QrScanner.tsx");
    const PickerScan = L("src/Presentation/views/picker/PickerScanScreen.tsx").default;
    const PickerBaulScan = L("src/Presentation/views/picker/PickerBaulScanScreen.tsx").default;
    const PickerShelfScan = L("src/Presentation/views/picker/PickerShelfScanScreen.tsx").default;
    const torchOf = (tree: any) => byLabel(tree, "Linterna").find((x) => x.props.accessibilityRole === "switch");
    const camOf = (tree: any) => all(tree, (x) => x.type === "CameraView")[0];
    const iconOf = (btn: any) => all(btn, (x) => x.type === "Ionicons")[0]?.props.name;
    const appStateCbs: any[] = [];
    const prevAdd = RN.AppState.addEventListener;
    let removed = 0;
    (RN.AppState as any).addEventListener = (_: string, cb: any) => { appStateCbs.push(cb); return { remove: () => { removed++; } }; };
    camera.permission = { granted: true };
    api.calls = [];

    // Los seis escáneres la muestran, apagada.
    const screens: [string, any, any][] = [
      ["Chofer · Asignar envío", Scan, { mode: "asignarme" }],
      ["Chofer · Ingresar envío", Scan, { mode: "colecta" }],
      ["Chofer · Recepción en planta", Scan, { mode: "planta" }],
      ["Picker · Recepción", PickerScan, { warehouseId: 1 }],
      ["Picker · Baúl", PickerBaulScan, {}],
      ["Picker · Estantería", PickerShelfScan, { warehouseId: 1 }],
    ];
    api.replies = { "GET /v2/warehouse/shelves": { ok: true, warehouse_id: 1, shelves: [] } };
    for (const [name, Screen, params] of screens) {
      const tree = await mount(RealReact.createElement(Screen, { navigation: nav, route: { params } }));
      const btn = torchOf(tree);
      const st = flat(btn?.props.style);
      check(`Linterna: ${name}, botón de 48 dp y apagada al entrar`, !!btn && st.width === 48 && st.height === 48 && btn.props.accessibilityState?.checked === false && camOf(tree)?.props.enableTorch === false, JSON.stringify(st));
    }

    // Encender y apagar a mano, con indicador visual y estado accesible.
    let tree = await mount(RealReact.createElement(Scan, { navigation: nav, route: { params: { mode: "asignarme" } } }));
    const off = torchOf(tree);
    check("Linterna: apagada, ícono de contorno sobre fondo oscuro", iconOf(off) === "flashlight-outline" && flat(off.props.style).backgroundColor !== AppTheme.status.pending.solid);
    off.props.onPress(); tree = await settle();
    let on = torchOf(tree);
    check("Linterna: al tocar se enciende (cámara y botón)", camOf(tree).props.enableTorch === true && on.props.accessibilityState?.checked === true);
    check("Linterna: encendida se distingue (fondo de acento e ícono lleno)", iconOf(on) === "flashlight" && flat(on.props.style).backgroundColor === AppTheme.status.pending.solid);
    on.props.onPress(); tree = await settle();
    check("Linterna: al tocar de nuevo se apaga", camOf(tree).props.enableTorch === false && torchOf(tree).props.accessibilityState?.checked === false);
    check("Linterna: leer un QR sigue igual (solo QR, mismo manejador)", same(camOf(tree).props.barcodeScannerSettings, { barcodeTypes: ["qr"] }) && typeof camOf(tree).props.onBarcodeScanned === "function");

    // Chofer: debajo de «Volver», no arriba a la derecha (resumen de la sesión).
    const pos = flat(torchOf(tree).props.style);
    check("Linterna: en el chofer va debajo de «Volver», a la izquierda", pos.right === undefined && typeof pos.left === "number" && pos.top >= AppTheme.layout.headerTopPadding + 44, JSON.stringify(pos));
    tree = await mount(RealReact.createElement(PickerScan, { navigation: nav, route: { params: { warehouseId: 1 } } }));
    const pickerPos = flat(torchOf(tree).props.style);
    check("Linterna: en el Picker, arriba a la derecha de la cámara", pickerPos.top === AppTheme.spacing.md && pickerPos.right === AppTheme.spacing.md, JSON.stringify(pickerPos));

    // Segundo plano: se apaga y al volver queda apagada.
    tree = await mount(RealReact.createElement(Scan, { navigation: nav, route: { params: { mode: "planta" } } }));
    torchOf(tree).props.onPress(); tree = await settle();
    appStateCbs.forEach((cb) => cb("background")); tree = await settle();
    check("Linterna: al pasar a segundo plano se apaga", camOf(tree).props.enableTorch === false && torchOf(tree).props.accessibilityState?.checked === false);
    appStateCbs.forEach((cb) => cb("active")); tree = await settle();
    check("Linterna: al volver a la app sigue apagada", camOf(tree).props.enableTorch === false);

    // Cámara desactivada (sin foco, resultado abierto): se apaga y no queda el botón.
    const onScan = async () => {};
    tree = await mount(RealReact.createElement(QrScanner, { active: true, onScan }));
    torchOf(tree).props.onPress(); tree = await settle();
    check("Linterna: encendida en el escáner activo", camOf(tree).props.enableTorch === true);
    rootEl = RealReact.createElement(QrScanner, { active: false, onScan }); tree = await settle();
    check("Linterna: con la cámara desactivada no hay cámara ni botón", !camOf(tree) && !torchOf(tree));
    rootEl = RealReact.createElement(QrScanner, { active: true, onScan }); tree = await settle();
    check("Linterna: al reactivar la cámara vuelve apagada", camOf(tree).props.enableTorch === false && torchOf(tree).props.accessibilityState?.checked === false);

    // Desmontar suelta la suscripción a AppState.
    removed = 0;
    await mount(RealReact.createElement("View", null));
    check("Linterna: al salir de la pantalla se suelta la escucha de segundo plano", removed >= 1, String(removed));

    // Sin permiso de cámara no hay linterna.
    camera.permission = { granted: false, canAskAgain: false };
    tree = await mount(RealReact.createElement(QrScanner, { active: true, onScan }));
    check("Linterna: sin permiso de cámara no aparece", !torchOf(tree));

    camera.permission = { granted: true };
    (RN.AppState as any).addEventListener = prevAdd;
    api.replies = {};
  }

  if (failed) { console.log(`\n${failed} pruebas fallaron`); process.exit(1); }
  console.log("\nTodas las pruebas pasaron");
  process.exit(0);
})().catch((e) => { console.log("FALLA", e?.stack ?? e); process.exit(1); });
