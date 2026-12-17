# RiftLab para iPhone

App nativa (React Native con Expo) para ver perfiles, partidas y partidas en vivo desde el iPhone.
Usa el intermediario del grupo (`intermediario/`), así que la clave de Riot nunca está en el teléfono.

Lo que depende del cliente de League en el PC (selección de campeones, pantalla de carga, historial
de rangos) sigue siendo solo de la app de Windows.

## Cómo se instala en el iPhone

La app no está en la App Store. Se compila en una Mac de GitHub (sin firmar) y SideStore la firma
con tu Apple ID gratis al instalarla. La firma dura 7 días y SideStore la renueva sola.

### Una sola vez

1. **En el iPhone:** activa el modo de desarrollador en Ajustes → Privacidad y seguridad → Modo de
   desarrollador (el iPhone se reinicia).
2. **En el PC:** instala iTunes (Microsoft Store) o la app Dispositivos Apple, y después
   [iloader](https://iloader.app).
3. Conecta el iPhone por cable, abre iloader, inicia sesión con tu Apple ID e instala **SideStore**.
4. **En el iPhone:** instala **LocalDevVPN** desde la App Store. SideStore la necesita encendida
   para instalar y renovar apps.
5. Confía en tu certificado: Ajustes → General → VPN y gestión de dispositivos → tu Apple ID → Confiar.

### Cada versión nueva de RiftLab

1. En GitHub, pestaña **Actions** → **App del iPhone** → **Run workflow** (tarda unos 15 minutos).
2. En el iPhone, abre en Safari la versión `movil-v…` de la sección Releases y descarga
   `RiftLab-….ipa` (queda en Archivos).
3. Enciende LocalDevVPN, abre SideStore → My Apps → **+** y elige el `.ipa`.

Con un Apple ID gratis solo se pueden tener pocas apps instaladas así a la vez, y no hay
notificaciones push.

## Control del PC desde el iPhone

Con RiftLab abierto en el PC, desde el iPhone puedes armar la sala, elegir líneas, buscar partida,
aceptarla o rechazarla, bloquear, mostrar y fijar campeón, pedir o aceptar intercambios, y cambiar
hechizos, página de runas, aspecto y banca de ARAM. La partida se juega en el PC: al terminar la
selección hay que estar frente al computador.

1. En el PC: **Ajustes → Control desde el celular → Permitir el control desde el celular**.
2. Escanea el QR con la cámara del iPhone y toca el aviso (abre `riftlab://vincular`). También se
   puede pegar el código en la app, en **Control del PC**.
3. Avisos: prende **Avisarme en el celular** en el PC, instala **ntfy** (App Store) y suscríbete al
   tema que aparece. Avisa cuando sale partida y cuando te toca bloquear o elegir. Con la firma
   gratis de SideStore la app no puede recibir notificaciones push propias; ntfy sí.

**Desvincular celulares** en el PC crea un código nuevo y deja fuera a los celulares vinculados.
Cada acción la decides tú en el celular: RiftLab no elige ni bloquea solo.

Cómo funciona: el PC y el iPhone se conectan por WebSocket a una sala del intermediario
(`intermediario/src/control.ts`, un Durable Object). La sala se elige por el SHA-256 de la llave; la
llave y el código del grupo van en el primer mensaje. El PC solo acepta las órdenes de
`RemoteCommand` (`src/lib/remote.ts` en el proyecto de escritorio, copiado en
`src/lib/control-types.ts`).

## Desarrollo en el PC

```powershell
cd movil
npm install
npm run typecheck
```

- `movil/.env.local` (no se sube a GitHub) trae la dirección y el código del intermediario:
  `EXPO_PUBLIC_RIFTLAB_PROXY_URL` y `EXPO_PUBLIC_RIFTLAB_PROXY_CODE`.
- Para probar en el navegador: `node scripts/proxy-web.mjs` (puente local, porque el intermediario
  no responde a navegadores) y en otra terminal `npm run web:dev`. Se abre en http://localhost:8081.
- Para probar el control contra un intermediario local: `npm --prefix intermediario run dev -- --port 8787`
  (con `intermediario/.dev.vars` que tenga `GROUP_CODE`) y `npm run web:dev -- --control-local`.
  RiftLab de escritorio usa ese intermediario si arranca con `RIFTLAB_CONTROL_URL=http://localhost:8787`.
- La compilación del iPhone necesita en el repositorio los secretos `RIFTLAB_PROXY_URL` y
  `RIFTLAB_PROXY_CODE` (Settings → Secrets and variables → Actions).
- Para subir de versión, cambia `version` en `app.json`.

## Estructura

- `src/app/`: pantallas (Expo Router). `index` (buscar), `jugador/[platform]/[riotId]` (perfil),
  `partida/[platform]/[matchId]` (detalle), `en-vivo/[platform]/[puuid]` (partida en curso),
  `control` (control del PC) y `vincular` (destino del QR).
- `src/lib/control.ts`: conexión con el PC (llave, sala, órdenes). `src/components/champ-select.tsx`:
  la selección de campeones.
- `src/lib/riot.ts`: consultas a Riot por el intermediario.
- `src/lib/ddragon.ts`: versión, campeones, hechizos e imágenes de Data Dragon.
- `src/lib/recent.ts`: jugadores buscados hace poco, guardados en el teléfono.
