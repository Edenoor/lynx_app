# Release de producción y OTA (Lynx Mobile)

## APK vigente

| | |
|---|---|
| Versión | **1.1.2** (versionCode 15), tag `mobile-v1.1.2-b15`, rama `main` (`3f4ff75`) |
| Build EAS | `eb31d1e0-1751-404c-91b8-525c3b25c1ea` |
| APK | https://expo.dev/artifacts/eas/oKBCYV0HhxAxWkFNyBkxumou49NeMT04UZ6EykZc0-Q.apk (SHA-256 `af4a1890…02a6d83`) |
| Runtime | `c906f736b0108e8bc2ddd5d18cee60409458cf0c` |
| Canal | `production` |
| Incluye | Picker: tamaño del paquete al recibir; Consultar paquete y freno de colecta; colectas con confirmación independiente de hoy y mañana; todo lo de 1.1.1 |

Las OTA del canal `production` solo llegan a teléfonos con el mismo runtime.

APK anteriores que siguen en la calle:

- 1.1.2 (versionCode 14, tag `mobile-v1.1.2`, build `9a03f748`): mismo runtime
  `c906f736`, recibe las mismas OTA que el 15.
- 1.1.1 (versionCode 13, tag `mobile-v1.1.1`, build `c209f838`, runtime
  `7416ebaf`): recibe OTA solo si se publican con runtime `7416ebaf` (ver «OTA
  a un runtime anterior»).

Respaldo previo: 1.1.0 (tag `mobile-v1.1.0`, build `308536a0`, runtime
`aae3475b`), que no se distribuyó.

### Runtimes en la calle y su OTA

| Runtime | APK | OTA vigente en `production` | Se publica desde |
|---|---|---|---|
| `c906f736` | 1.1.2 (14 y 15) | `78633971-c9c5-430b-8b3c-772b4c91f6b6` (8-dic, commit `3f4ff75`, update Android `01a25675`) | `main` |
| `7416ebaf` | 1.1.1 (13) | `e112294a-3c48-444c-bfa9-9a1d2d6eb289` (8-dic, commit `72475b9`, update Android `01a25677`) | worktree desde `main` (ver «OTA a un runtime anterior») |

## Release 8-dic: tamaño del paquete

- `feat/picker-tamano` (`571dad3`) integrado en `main` por fast-forward, con
  sus pruebas de pantalla. Solo JS: mismo runtime `c906f736`.
- Backend requerido (`Beltrameme/LynxLogistic` `8e475e3` o posterior, con la
  migración de `delivery_status.package_size`, `package_size_at` y
  `package_size_by`): confirmado en producción por Lean antes de publicar.
  Desplegar ese backend sin la migración rompe `POST /v2/warehouse/receive`.
- Publicado: OTA `c906f736` → OTA `7416ebaf` → APK 1.1.2 (15) → tag
  `mobile-v1.1.2-b15`. Verificado: el servidor de updates entrega cada OTA a
  su runtime; el APK tiene la firma `47cd1373…783c879`, paquete
  `com.beltrameme.wynflexfe`, versionCode 15, canal `production`,
  `usesCleartextTraffic=false`, runtime `c906f736` y solo la API de
  producción en el bundle.

## Ramas

- `main`: rama oficial de producción. Todo APK de producción y toda OTA del
  canal `production` salen de acá.
- `integracion-mvp-test`: integración y validación contra TEST (perfil
  `mvp-test`). Lo que se valida acá pasa a `main` por fast-forward.
- Nunca force push en `main`.

### Del día a día a producción

```sh
git checkout main
git merge --ff-only integracion-mvp-test
git push origin main
```

Si `--ff-only` falla, `main` tiene un hotfix que integración no tiene: primero
llevarlo a integración (abajo).

### Hotfix urgente

```sh
git checkout main
# corregir, commit
git push origin main
git checkout integracion-mvp-test
git merge --ff-only main || git merge main   # dejar integración al día
git push origin integracion-mvp-test
```

## Perfil y canal

| Perfil EAS | Canal | API | Uso |
|---|---|---|---|
| `production-apk` | `production` | `https://api.wynflex.com.ar` | APK oficial |
| `production` | `production` | idem | AAB (Play Store, sin uso por ahora) |
| `mvp-test` | `mvp-test` | TEST (HTTP) | pruebas; nunca en manos del equipo operativo |

Producción **no** define `LYNX_ALLOW_CLEARTEXT` (HTTP sin cifrar apagado) ni
`EXPO_PUBLIC_PICKER_PUSH_USERS` (sin push de Picker; ver `chat-v2.md`).
`EXPO_PUBLIC_GOOGLE_MAPS_KEY` viene del `.env`, que se sube a EAS (`.easignore`).

Mismo identificador (`com.beltrameme.wynflexfe`) y misma firma (credenciales
remotas de EAS) en todos los perfiles. El versionCode lo asigna EAS
(`appVersionSource: remote` + `autoIncrement`).

## APK nuevo

Hace falta cuando cambia algo nativo: dependencias, `android/`, `app.json`,
plugins, íconos. La versión va en `app.json` (`expo.version`) y en
`versionName` de `android/app/build.gradle`, siempre iguales.

```sh
git checkout main && git pull --ff-only
npx eas-cli@20.1.0 build -p android --profile production-apk
```

Verificar el APK antes de distribuirlo: commit, canal `production`, versión,
versionCode mayor al anterior, firma SHA-256 `47cd1373…783c879`, solo
`https://api.wynflex.com.ar` en el bundle y `usesCleartextTraffic=false`.

## OTA (EAS Update)

El runtime es un fingerprint que incluye la configuración de Expo, y
`app.config.ts` copia `EXPO_PUBLIC_API_URL` en `extra`: **una OTA calculada con
otra URL tiene otro runtime y no le llega a nadie.** Por eso, siempre desde
`main` y con la URL de producción:

```sh
git checkout main && git pull --ff-only
git status            # sin cambios salvo strings.xml (saltos de línea)

# 1. El runtime local tiene que coincidir con el del APK vigente.
EXPO_PUBLIC_API_URL=https://api.wynflex.com.ar \
  npx eas-cli@20.1.0 fingerprint:compare --build-id eb31d1e0-1751-404c-91b8-525c3b25c1ea

# 2. Revisar el bundle: tiene que traer solo la API de producción.
rm -rf /tmp/lynx-ota && EXPO_PUBLIC_API_URL=https://api.wynflex.com.ar \
  npx expo export --platform android --no-bytecode --clear --output-dir /tmp/lynx-ota
grep -ohE "https?://(32\.197\.[0-9.:]+|api\.wynflex\.com\.ar)" /tmp/lynx-ota/_expo/static/js/android/*.js | sort | uniq -c
#    esperado: solo https://api.wynflex.com.ar

# 3. Publicar (siempre con --clear-cache).
EXPO_PUBLIC_API_URL=https://api.wynflex.com.ar \
  npx eas-cli@20.1.0 update --channel production -p android --clear-cache --message "<qué cambia>"
```

Si el paso 1 no coincide, **no publicar**: el cambio necesita un APK nuevo (o
el entorno local no es el de producción). Si el paso 2 muestra la IP de TEST,
**no publicar**.

**Por qué `--clear-cache`:** la OTA se arma en esta máquina, y Metro guarda en
caché el código ya transformado con las variables `EXPO_PUBLIC_*` adentro.
Después de un export o una OTA de TEST, un export de producción sin limpiar el
caché salió con `http://32.197.148.77:5000` (comprobado el 24-nov). El APK no
tiene este problema, porque EAS Build compila desde cero.

La app busca la OTA al abrir y la aplica en el siguiente arranque.

Para volver atrás: `npx eas-cli@20.1.0 update:republish` con el grupo de la
OTA anterior (mismo entorno).

### OTA a un runtime anterior (APK 1.1.1, runtime `7416ebaf`)

Entre 1.1.1 y 1.1.2 lo único nativo que cambió es el número de versión
(`app.json` y `versionName`). El mismo código, con la versión en `1.1.1`, da el
runtime `7416ebaf`. Se publica desde un worktree aparte, nunca desde `main`:

```sh
# Worktree con los mismos bytes que main y su propio node_modules (un enlace
# a node_modules cambia el fingerprint). Ocupa ~6,5 GB: se crea para cada
# publicación y se borra al terminar.
git -c core.autocrlf=false worktree add --detach ../lynx_app-ota-1.1.1 <commit>
#   copiar los archivos versionados de main byte a byte, .env y node_modules
#   (robocopy /E /MT:32; exit 1 de robocopy es éxito)

# En el worktree, sin commitear: 1.1.2 → 1.1.1 en app.json ("version") y en
# android/app/build.gradle (versionName), respetando los CRLF del archivo.

EXPO_PUBLIC_API_URL=https://api.wynflex.com.ar \
  npx eas-cli@20.1.0 fingerprint:compare --build-id c209f838-8a12-4049-a276-7d11062a5e4d
#   tiene que decir «matches» con 7416ebaf; si no, no publicar
# Revisar el bundle (paso 2 de arriba) y publicar con --clear-cache.

# Al terminar, desde main:
git worktree remove --force ../lynx_app-ota-1.1.1 && git worktree prune
```

El usuario de 1.1.1 sigue viendo «Lynx 1.1.1» en Perfil (la versión es
nativa) y recibe el mismo JS que 1.1.2.

### Rollback por runtime

- Frenar descargas nuevas: `npx eas-cli@20.1.0 channel:pause production`.
- `7416ebaf` (vigente `e112294a`): `update:republish --group
  247813b4-ac24-43a3-afd7-d249671814ce --destination-channel production`
  (vuelve a la OTA de colectas, sin tamaño).
- `c906f736` (vigente `78633971`): `update:roll-back-to-embedded --channel
  production -p android --runtime-version
  c906f736b0108e8bc2ddd5d18cee60409458cf0c`. Con el APK 15 instalado, «lo
  embebido» ya trae el tamaño; con el 14, vuelve a `dee3c1f`.
- Cada teléfono necesita dos arranques en frío.

### Saltos de línea y runtime

Git en esta máquina tiene `core.autocrlf=true` y el fingerprint toma los
bytes del working tree: `android/`, `.gitignore`, `.easignore`, `eas.json`,
`app.json`, los íconos y `google-services.json`. Un checkout limpio sale con
otros saltos de línea y da **otro runtime** (comprobado el 8-dic).

- Publicar solo si `fingerprint:compare` dice «matches».
- No «arreglar» `android/app/src/main/res/values/strings.xml` (figura
  modificado solo por saltos de línea): `git checkout` lo reescribe y cambia
  el runtime.
- `.easignore`, `.gitignore` y `eas.json` son parte del fingerprint: tocarlos
  es un APK nuevo.

### Qué se sube a EAS Build

`npx eas-cli@20.1.0 build:inspect -p android -e production-apk -s archive -o <dir>`
arma localmente lo que se subiría, sin compilar. Revisado el 8-dic:

- No van la clave SSH (`Start-Service ssh-agent` y `.pub`), `gradle-log.txt`
  ni `package.json.bak`. El `.git` que se sube es un clon de un solo commit:
  la clave no está ni en el historial.
- Sí van `.env` (solo `EXPO_PUBLIC_*`, que igual quedan dentro del APK),
  `google-services.json`, `android/app/debug.keystore` (solo para builds
  locales) y `.claude/settings.local.json` (configuración local, sin
  secretos). Sacar este último requiere tocar `.easignore`: hacerlo junto
  con el próximo cambio nativo.
- El bundle de la OTA trae solo `https://api.wynflex.com.ar`, PNG y TTF.
- `.env` está versionado en Git (desde `da8af84`) aunque `.gitignore` lo
  excluye. Sus valores son `EXPO_PUBLIC_*` y quedan en el APK de todos
  modos; la protección real de la clave de Maps es restringirla en Google
  Cloud al paquete y al SHA-1 de la firma.

## Quién tiene un APK anterior

Todos los APK anteriores usan el mismo identificador y la misma firma, con
versionCode menor: el oficial se instala encima como actualización.

- APK de producción anterior (`picker-preview`, `preview`): instalar encima.
  Se conserva la sesión.
- APK de TEST (`test` v8, `mvp-test` v10/v11): **cerrar sesión antes** de
  instalar (o borrar los datos de la app). La sesión guardada es de TEST.
- APK 1.1.0 (versionCode 12, piloto), 1.1.1 (versionCode 13) y 1.1.2
  (versionCode 14): instalar encima. Los de 1.1.1 y 1.1.2 (14) ya reciben el
  tamaño por OTA; el APK 15 no es obligatorio para ellos.

Los APK anteriores están en otros canales (`test`, `preview`,
`picker-preview`, `mvp-test`) y no reciben las OTA de `production`: cada
teléfono necesita instalar el APK oficial una vez.

Versión mínima obligatoria (`APP_MIN_VERSION` en el backend): todavía sin
configurar. Con `1.1.2` bloquearía los APK anteriores (`1.0.0`, el piloto
`1.1.0` y `1.1.1`).
