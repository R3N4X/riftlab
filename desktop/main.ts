/**
 * Proceso principal de la app de escritorio de RiftLab.
 *
 * - Desarrollo (`npm run desktop:dev`): usa el servidor de `next dev` en
 *   http://localhost:3000 (si no está corriendo, lo levanta).
 * - Producción (`npm run desktop`): arranca el servidor standalone de Next que
 *   genera `npm run desktop:build`, en un puerto libre de 127.0.0.1.
 *
 * Además observa el cliente de League (desktop/lcu.ts) y le pasa el estado a
 * la ventana por IPC.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, watch, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { BrowserWindow, Menu, app, globalShortcut, ipcMain, screen, shell } from "electron";
import { isPlatform } from "../src/lib/constants";
import {
  profilePath,
  type ActionResult,
  type AutoAcceptStatus,
  type BuildPayload,
  type DesktopAccount,
  type AutoImportParts,
  type DesktopSettings,
  type LpChange,
  type RankHistory,
  type RankMark,
  type RunePagePayload,
  type SeasonQueueRanks,
  type SeasonRanks,
  type SettingsPatch,
  type TftPlanPayload,
  type UpdateStatus,
} from "../src/lib/live";
import { autoUpdater } from "electron-updater";
import QRCode from "qrcode";
import type { RemotePatch, RemoteStatus } from "../src/lib/remote";
import { RemoteControl, formatKey, newRemoteKey, ntfyTopic } from "./control";
import { LeagueClient } from "./lcu";

const ROOT = join(__dirname, "..", "..");
const PROD = process.argv.includes("--prod") || app.isPackaged;
/**
 * Instalada (con el instalador), el servidor, los datos y el ícono van en la carpeta
 * resources; desde el proyecto se usan los de siempre.
 */
const SERVER_DIR = app.isPackaged ? join(process.resourcesPath, "server") : join(ROOT, ".next", "standalone");
const DATA_DIR = app.isPackaged ? join(process.resourcesPath, "data") : join(ROOT, "data");
const ICON = app.isPackaged ? join(process.resourcesPath, "icon.ico") : join(ROOT, "desktop", "icon.ico");
const DEV_URL = process.env.RIFTLAB_DEV_URL ?? "http://localhost:3000";
// Prueba rápida sin mostrar la ventana: carga la app, revisa el puente y sale.
const SMOKE = process.argv.includes("--smoke");
const DEBUG = SMOKE || Boolean(process.env.RIFTLAB_DEBUG);

// Mismo id que el acceso directo del escritorio: la barra de tareas usa su ícono y nombre.
app.setAppUserModelId("RiftLab");

// Sin el menú por defecto de Electron (con Alt aparecía, y su Ayuda abre páginas en el navegador).
Menu.setApplicationMenu(null);

// Una sola instancia: abrir el acceso directo otra vez trae la ventana existente al frente.
if (!SMOKE && !app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => {
  if (win?.isMinimized()) win.restore();
  win?.focus();
});

let win: BrowserWindow | null = null;
/** Dirección del servidor de la app (http://127.0.0.1:puerto o el de desarrollo). */
let appBase: string | null = null;

/* ---------- Cuenta recordada ---------- */

// La cuenta sale del cliente de League (la sesión que ya iniciaste con Riot) y se guarda
// para abrir la app directo en tu perfil aunque el cliente esté cerrado.
const accountFile = () => join(app.getPath("userData"), "cuenta.json");

function readAccount(): DesktopAccount | null {
  try {
    return JSON.parse(readFileSync(accountFile(), "utf8")) as DesktopAccount;
  } catch {
    return null;
  }
}

let account = readAccount();
let server: ChildProcess | null = null;

function saveAccount(next: DesktopAccount | null) {
  account = next;
  try {
    if (next) writeFileSync(accountFile(), JSON.stringify(next));
    else rmSync(accountFile(), { force: true });
  } catch {
    // si no se puede guardar, se vuelve a detectar en el próximo inicio
  }
  win?.webContents.send("account:changed", next);
}

/* ---------- Ajustes ---------- */

interface StoredSettings {
  /** Clave de Riot guardada desde Ajustes; manda sobre la del .env.local. */
  apiKey?: string;
  openOnProfile?: boolean;
  tftOverlay?: boolean;
  autoImport?: boolean;
  autoImportParts?: Partial<AutoImportParts>;
  games?: DesktopSettings["games"];
  flashKey?: "D" | "F";
  setupDone?: boolean;
  focusOnChampSelect?: boolean;
  autoAccept?: boolean;
  /** Dirección de las actualizaciones automáticas (carpeta con latest.yml). */
  updateUrl?: string;
  /** Control desde el celular: la llave se crea al prenderlo y cambia con "Desvincular celulares". */
  remote?: { enabled?: boolean; notify?: boolean; key?: string };
}

const settingsFile = () => join(app.getPath("userData"), "ajustes.json");

function readSettings(): StoredSettings {
  try {
    return JSON.parse(readFileSync(settingsFile(), "utf8")) as StoredSettings;
  } catch {
    return {};
  }
}

function writeSettings(next: StoredSettings) {
  writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
}

// Inicio con Windows: sin empaquetar, Electron necesita la carpeta del proyecto para saber qué app abrir.
const loginItem = () => ({ path: process.execPath, args: app.isPackaged ? [] : [ROOT, "--prod"] });

function currentSettings(): DesktopSettings {
  const stored = readSettings();
  return {
    version: app.getVersion(),
    apiKey: stored.apiKey ? "ajustes" : readEnvFile().RIOT_API_KEY ? "env" : groupProxy() ? "grupo" : null,
    openAtLogin: app.getLoginItemSettings(loginItem()).openAtLogin,
    openOnProfile: stored.openOnProfile ?? true,
    tftOverlay: stored.tftOverlay ?? true,
    autoImport: stored.autoImport ?? false,
    autoImportParts: {
      runes: stored.autoImportParts?.runes ?? true,
      spells: stored.autoImportParts?.spells ?? true,
      items: stored.autoImportParts?.items ?? true,
    },
    games: stored.games === "lol" ? "lol" : "lol-tft",
    flashKey: stored.flashKey === "D" || stored.flashKey === "F" ? stored.flashKey : null,
    setupDone: stored.setupDone ?? false,
    focusOnChampSelect: stored.focusOnChampSelect ?? true,
    autoAccept: stored.autoAccept ?? false,
  };
}

/* ---------- Servidor de Next ---------- */

function readEnvFile(): Record<string, string> {
  const file = join(ROOT, ".env.local");
  if (!existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/**
 * Intermediario del grupo (Cloudflare), que guarda la clave de Riot: lo usan quienes no tienen
 * clave propia. El instalador lo trae en proxy.json (scripts/stage-installer.ts lo arma desde el
 * .env.local); desde el proyecto se lee directo del .env.local.
 */
function groupProxy(): { RIFTLAB_PROXY_URL: string; RIFTLAB_PROXY_CODE: string } | null {
  let source: Record<string, string | undefined> = readEnvFile();
  if (app.isPackaged) {
    try {
      source = JSON.parse(readFileSync(join(process.resourcesPath, "proxy.json"), "utf8")) as Record<string, string>;
    } catch {
      source = {};
    }
  }
  const { RIFTLAB_PROXY_URL, RIFTLAB_PROXY_CODE } = source;
  return RIFTLAB_PROXY_URL && RIFTLAB_PROXY_CODE ? { RIFTLAB_PROXY_URL, RIFTLAB_PROXY_CODE } : null;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

async function waitFor(url: string, timeoutMs: number) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return true;
    } catch {
      // todavía arrancando
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/**
 * El instalador trae las carpetas node_modules del servidor como _node_modules (electron-builder
 * descarta las que se llaman node_modules): la primera vez que arranca se les devuelve el nombre.
 */
function restoreServerModules(dir: string) {
  const top = join(dir, "_node_modules");
  const modules = join(dir, "node_modules");
  if (existsSync(top) && !existsSync(modules)) renameSync(top, modules);
  if (!existsSync(modules)) return;
  // Paquetes con sus propios módulos (sharp, por ejemplo), también dentro de los @scope.
  const packages = readdirSync(modules).flatMap((name) =>
    name.startsWith("@") ? readdirSync(join(modules, name)).map((sub) => join(modules, name, sub)) : [join(modules, name)],
  );
  for (const pkg of packages) {
    const nested = join(pkg, "_node_modules");
    if (existsSync(nested) && !existsSync(join(pkg, "node_modules"))) renameSync(nested, join(pkg, "node_modules"));
  }
}

/**
 * Clave que usa el servidor: la de Ajustes manda, pero si Riot la rechaza (una de desarrollo
 * vencida) y la del .env.local funciona, se usa esa y se borra la vencida de Ajustes.
 */
async function pickApiKey(): Promise<string | undefined> {
  const saved = readSettings().apiKey;
  const fromEnv = readEnvFile().RIOT_API_KEY;
  if (!saved || !fromEnv || saved === fromEnv) return saved ?? fromEnv;
  const status = async (key: string) => {
    try {
      const res = await fetch(`https://${account?.platform ?? "la2"}.api.riotgames.com/lol/status/v4/platform-data`, {
        headers: { "X-Riot-Token": key },
        signal: AbortSignal.timeout(4000),
      });
      return res.status;
    } catch {
      return 0;
    }
  };
  const savedStatus = await status(saved);
  if (savedStatus !== 401 && savedStatus !== 403) return saved;
  if ((await status(fromEnv)) !== 200) return saved;
  const rest = readSettings();
  delete rest.apiKey;
  writeSettings(rest);
  return fromEnv;
}

async function startServer(): Promise<string> {
  if (!PROD) {
    if (await waitFor(DEV_URL, 1500)) return DEV_URL;
    // Sin servidor de desarrollo: se levanta uno junto con la app.
    server = spawn("npm", ["run", "dev"], { cwd: ROOT, shell: true, stdio: "inherit", windowsHide: true });
    if (!(await waitFor(DEV_URL, 120_000))) throw new Error("No se pudo iniciar next dev");
    return DEV_URL;
  }

  if (app.isPackaged) restoreServerModules(SERVER_DIR);
  const standalone = join(SERVER_DIR, "server.js");
  if (!existsSync(standalone)) throw new Error("Falta la compilación. Ejecuta: npm run desktop:build");
  const apiKey = await pickApiKey();
  const port = await freePort();
  server = spawn(process.execPath, [standalone], {
    cwd: SERVER_DIR,
    windowsHide: true,
    stdio: "inherit",
    env: {
      ...process.env,
      ...readEnvFile(),
      // Sin clave propia, el servidor consulta a Riot a través del intermediario del grupo.
      ...groupProxy(),
      // La clave guardada desde Ajustes manda sobre la del .env.local.
      ...(apiKey ? { RIOT_API_KEY: apiKey } : {}),
      ELECTRON_RUN_AS_NODE: "1",
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      // Las estadísticas se leen de la carpeta data del proyecto (o la que trae el instalador).
      RIFTLAB_DATA_DIR: DATA_DIR,
    },
  });
  const url = `http://127.0.0.1:${port}`;
  if (!(await waitFor(url, 60_000))) throw new Error("El servidor de RiftLab no respondió");
  return url;
}

/* ---------- Ventana ---------- */

/** Fondo de la app (--color-night en globals.css): la barra de título usa el mismo. */
const NIGHT = "#080c13";
const TITLEBAR_HEIGHT = 32;

/**
 * Barra de título integrada: Windows dibuja solo los botones de minimizar,
 * maximizar y cerrar, sobre el color de la app. La página deja ese alto libre
 * (--titlebar-h) y lo usa como zona para arrastrar la ventana.
 */
const integratedTitleBar = {
  titleBarStyle: "hidden" as const,
  titleBarOverlay: { color: NIGHT, symbolColor: "#8a9ab0", height: TITLEBAR_HEIGHT },
};

function reserveTitleBar(w: BrowserWindow) {
  w.webContents.on("dom-ready", () => void w.webContents.insertCSS(`html:root { --titlebar-h: ${TITLEBAR_HEIGHT}px; }`));
}

/** Abre un sitio externo en el navegador y lo deja anotado (sirve para saber qué lo abrió). */
function openOutside(target: string) {
  if (!/^https?:/i.test(target)) return;
  try {
    appendFileSync(
      join(app.getPath("userData"), "externos.log"),
      `${new Date().toISOString()} ${target}
`,
    );
  } catch {
    // sin registro no pasa nada
  }
  void shell.openExternal(target);
}

/**
 * Carga una página de la app en una ventana. Si otra navegación la reemplaza antes de terminar
 * (por ejemplo, el salto a En vivo al entrar a la selección mientras la app abre), Electron rechaza
 * con ERR_ABORTED: no es un error, porque la otra página sigue cargando.
 */
async function loadPage(target: BrowserWindow | null, url: string) {
  try {
    await target?.loadURL(url);
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "ERR_ABORTED" || String(err).includes("ERR_ABORTED")) return;
    throw err;
  }
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: NIGHT,
    ...integratedTitleBar,
    title: "RiftLab",
    icon: ICON,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Ícono y nombre del botón de la barra de tareas (y de la app anclada), sin depender de cómo se abrió.
  if (process.platform === "win32")
    win.setAppDetails({
      appId: "RiftLab",
      appIconPath: ICON,
      appIconIndex: 0,
      relaunchCommand: app.isPackaged ? `"${process.execPath}"` : `"${process.execPath}" "${ROOT}" --prod`,
      relaunchDisplayName: "RiftLab",
    });

  reserveTitleBar(win);
  if (!SMOKE) win.once("ready-to-show", () => win?.show());

  const url = await startServer();
  appBase = url;

  // Lo que sea de la propia app (localhost o 127.0.0.1, mismo puerto) se queda en la ventana,
  // incluso con Ctrl+clic o clic del medio. Solo los sitios externos van al navegador.
  const appUrl = new URL(url);
  const isInternal = (target: string) => {
    try {
      const t = new URL(target);
      return ["127.0.0.1", "localhost", "[::1]"].includes(t.hostname) && t.port === appUrl.port;
    } catch {
      return false;
    }
  };
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (DEBUG) console.log("[debug] ventana nueva:", target);
    if (isInternal(target)) loadPage(win, target).catch(() => {});
    else openOutside(target);
    return { action: "deny" };
  });
  if (DEBUG) win.webContents.on("console-message", (event) => console.log(`[consola ${event.level}]`, event.message));
  win.webContents.on("will-navigate", (event, target) => {
    if (DEBUG) console.log("[debug] navegación:", target);
    if (!isInternal(target)) {
      event.preventDefault();
      openOutside(target);
    }
  });

  // Atrás y Adelante como en un navegador: botones laterales del mouse y Alt + flechas.
  // La página anterior vuelve tal como estaba (scroll y partidas desplegadas).
  const history = win.webContents.navigationHistory;
  const go = (direction: "back" | "forward") => {
    if (direction === "back" && history.canGoBack()) history.goBack();
    if (direction === "forward" && history.canGoForward()) history.goForward();
  };
  win.on("app-command", (_event, command) => {
    if (command === "browser-backward") go("back");
    if (command === "browser-forward") go("forward");
  });
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !input.alt || input.control || input.meta) return;
    if (input.key === "ArrowLeft") {
      event.preventDefault();
      go("back");
    } else if (input.key === "ArrowRight") {
      event.preventDefault();
      go("forward");
    }
  });

  // Si se cierra la ventana principal, la flotante de TFT no debe quedar sola.
  win.on("closed", () => overlay?.close());

  await loadPage(win, account && currentSettings().openOnProfile ? `${url}${profilePath(account)}` : url);
}

/* ---------- Ventana flotante de TFT ---------- */

// Atajo para mostrarla u ocultarla sin salir del juego.
const OVERLAY_SHORTCUT = "Control+Shift+T";
let overlay: BrowserWindow | null = null;

/**
 * Ventana chica siempre visible encima del juego con las comps fijadas y las
 * recetas de objetos. Es contenido fijo: no lee el tablero ni recomienda
 * jugadas según lo que pasa en la partida (eso lo prohíben las reglas de Riot para TFT).
 */
function showOverlay() {
  if (!appBase) return;
  if (overlay) {
    overlay.showInactive();
    return;
  }
  const area = screen.getPrimaryDisplay().workArea;
  const width = 380;
  const height = Math.min(720, area.height - 80);
  overlay = new BrowserWindow({
    width,
    height,
    x: area.x + area.width - width - 16,
    y: area.y + 60,
    minWidth: 320,
    minHeight: 360,
    alwaysOnTop: true,
    backgroundColor: NIGHT,
    ...integratedTitleBar,
    title: "RiftLab · TFT",
    icon: ICON,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  reserveTitleBar(overlay);
  // Encima también de los juegos en ventana sin bordes.
  overlay.setAlwaysOnTop(true, "screen-saver");
  // Sin robarle el foco al juego al aparecer.
  overlay.once("ready-to-show", () => overlay?.showInactive());
  overlay.on("closed", () => {
    overlay = null;
  });
  overlay.webContents.setWindowOpenHandler(({ url: target }) => {
    openOutside(target);
    return { action: "deny" };
  });
  loadPage(overlay, `${appBase}/tft/partida?flotante=1`).catch(() => {});
}

function toggleOverlay(): boolean {
  if (overlay?.isVisible()) {
    overlay.hide();
    return false;
  }
  showOverlay();
  return true;
}

/* ---------- Cliente de League ---------- */

let lastTft = false;

let lastPhase = "";

/**
 * Trae la ventana principal al frente. Windows no deja que una app le quite el foco a otra, así que
 * se pone encima de todo un instante y se suelta.
 */
function bringToFront() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.setAlwaysOnTop(true);
  win.moveTop();
  win.focus();
  setTimeout(() => win?.setAlwaysOnTop(false), 400);
}

const league = new LeagueClient((state) => {
  win?.webContents.send("live:state", state);
  overlay?.webContents.send("live:state", state);

  // Al entrar a la selección de campeones la ventana pasa al frente; la página salta sola a En vivo.
  if (state.phase === "ChampSelect" && lastPhase !== "ChampSelect" && currentSettings().focusOnChampSelect) {
    bringToFront();
    // Respaldo: con la ventana en segundo plano la página a veces no alcanza a cambiar sola.
    setTimeout(() => {
      if (!win || !appBase || league.state.phase !== "ChampSelect") return;
      const current = win.webContents.getURL();
      if (!current.startsWith(appBase) || new URL(current).pathname !== "/en-vivo") loadPage(win, `${appBase}/en-vivo`).catch(() => {});
    }, 2000);
  }
  handleReadyCheck(state.phase, lastPhase);
  lastPhase = state.phase;
  remote.onLeagueState();

  // La flotante se abre al empezar una partida de TFT y se cierra al terminar.
  const settings = currentSettings();
  if (state.tft && !lastTft && settings.tftOverlay && settings.games !== "lol") showOverlay();
  if (!state.tft && lastTft) overlay?.close();
  lastTft = state.tft;

  const s = state.summoner;
  if (!s?.platform) return;
  const next: DesktopAccount = { gameName: s.gameName, tagLine: s.tagLine, platform: s.platform };
  if (account && account.gameName === next.gameName && account.tagLine === next.tagLine && account.platform === next.platform) return;
  const firstTime = !account;
  saveAccount(next);
  // Primera vez que se detecta la cuenta: si seguías en el inicio, se abre tu perfil.
  if (firstTime && currentSettings().openOnProfile && win && appBase && new URL(win.webContents.getURL() || appBase).pathname === "/")
    loadPage(win, `${appBase}${profilePath(next)}`).catch(() => {});
});

/* ---------- Aceptar la partida sola ---------- */

/** Margen antes de aceptar: alcanza para rechazarla en el cliente o cancelar desde RiftLab. */
const ACCEPT_DELAY = 3000;
let acceptTimer: NodeJS.Timeout | null = null;

function sendAccept(status: AutoAcceptStatus) {
  win?.webContents.send("accept:status", status);
}

function handleReadyCheck(phase: string, previous: string) {
  if (phase !== "ReadyCheck") {
    // La partida se aceptó en el cliente, alguien la rechazó o se canceló la búsqueda.
    if (acceptTimer) {
      clearTimeout(acceptTimer);
      acceptTimer = null;
      sendAccept({ state: "none" });
    }
    return;
  }
  if (previous === "ReadyCheck" || acceptTimer || !currentSettings().autoAccept) return;
  sendAccept({ state: "pending", acceptAt: Date.now() + ACCEPT_DELAY });
  acceptTimer = setTimeout(async () => {
    acceptTimer = null;
    const r = await league.acceptReadyCheck().catch(() => ({ ok: false, message: "No se pudo comunicar con el cliente de League." }));
    sendAccept({ state: r.ok ? "accepted" : "failed", message: r.message, at: Date.now() });
  }, ACCEPT_DELAY);
}

ipcMain.handle("accept:cancel", () => {
  if (!acceptTimer) return;
  clearTimeout(acceptTimer);
  acceptTimer = null;
  sendAccept({ state: "cancelled", message: "Esta partida no se aceptará sola. Acéptala o recházala en el cliente.", at: Date.now() });
});

/* ---------- LP por partida ---------- */

// Se guardan en la carpeta de datos de la app: Riot no los entrega, así que no se pueden recuperar después.
const lpFile = () => join(app.getPath("userData"), "lp.json");

function readLpChanges(): Record<string, LpChange> {
  try {
    return JSON.parse(readFileSync(lpFile(), "utf8")) as Record<string, LpChange>;
  } catch {
    return {};
  }
}

league.onLpChange = (change) => {
  // Las 500 más nuevas alcanzan de sobra para el historial.
  const all = Object.values({ ...readLpChanges(), [change.matchId]: change })
    .sort((a, b) => b.at - a.at)
    .slice(0, 500);
  try {
    writeFileSync(lpFile(), JSON.stringify(Object.fromEntries(all.map((c) => [c.matchId, c]))));
  } catch {
    // si no se puede guardar, igual se muestra mientras la app siga abierta
  }
  win?.webContents.send("lp:changed", change);
};

ipcMain.handle("lp:get", () => readLpChanges());

/* ---------- Rangos por temporada ---------- */

// El cliente solo entrega esta temporada y la anterior: lo que se ve se guarda para que el
// historial de cada jugador crezca con el tiempo.
const ranksFile = () => join(app.getPath("userData"), "rangos.json");
type StoredRanks = Record<string, { at: number; seasons: Record<string, SeasonRanks> }>;
const MAX_STORED_PLAYERS = 3000;
const RANK_TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"];
const RANK_DIVISIONS = ["IV", "III", "II", "I"];

function readRanks(): StoredRanks {
  try {
    return JSON.parse(readFileSync(ranksFile(), "utf8")) as StoredRanks;
  } catch {
    return {};
  }
}

const rankValue = (m: RankMark) => RANK_TIERS.indexOf(m.tier) * 4 + Math.max(0, RANK_DIVISIONS.indexOf(m.division));

function mergeQueue(old?: SeasonQueueRanks, next?: SeasonQueueRanks): SeasonQueueRanks | undefined {
  if (!old) return next;
  if (!next) return old;
  const peak = !old.peak ? next.peak : !next.peak ? old.peak : rankValue(next.peak) >= rankValue(old.peak) ? next.peak : old.peak;
  return { peak, end: next.end ?? old.end };
}

ipcMain.handle("ranks:get", async (_e, gameName: string, tagLine: string, platform: string): Promise<RankHistory | null> => {
  const key = `${platform}:${gameName}#${tagLine}`.toLowerCase();
  const all = readRanks();
  const stored = all[key]?.seasons ?? {};
  // El cliente solo conoce a los jugadores de su propio servidor.
  const fresh = league.state.summoner?.platform === platform ? await league.rankedSeasons(gameName, tagLine).catch(() => null) : null;
  const seasons = { ...stored };
  for (const s of fresh ?? []) {
    const old = seasons[s.seasonId];
    seasons[s.seasonId] = {
      seasonId: s.seasonId,
      endsAt: s.endsAt ?? old?.endsAt ?? null,
      current: s.current,
      solo: mergeQueue(old?.solo, s.solo),
      flex: mergeQueue(old?.flex, s.flex),
    };
  }
  const list = Object.values(seasons)
    .map((s) => ({ ...s, current: s.endsAt !== null && s.endsAt > Date.now() }))
    .sort((a, b) => b.seasonId - a.seasonId);
  if (fresh) {
    all[key] = { at: Date.now(), seasons };
    const kept = Object.entries(all)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_STORED_PLAYERS);
    try {
      writeFileSync(ranksFile(), JSON.stringify(Object.fromEntries(kept)));
    } catch {
      // si no se puede guardar, igual se muestra lo que entregó el cliente
    }
  }
  return list.length ? { seasons: list, live: Boolean(fresh) } : null;
});

ipcMain.handle("account:get", () => account);

ipcMain.handle("window:focus", () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

ipcMain.handle("account:set", (_e, next: DesktopAccount | null): ActionResult => {
  if (next === null) {
    saveAccount(null);
    return { ok: true, message: "Cuenta desvinculada." };
  }
  const gameName = typeof next?.gameName === "string" ? next.gameName.trim() : "";
  const tagLine = typeof next?.tagLine === "string" ? next.tagLine.trim() : "";
  if (!gameName || !tagLine || !isPlatform(next.platform)) return { ok: false, message: "Faltan el Riot ID o el servidor." };
  saveAccount({ gameName, tagLine, platform: next.platform });
  return { ok: true, message: `Cuenta vinculada: ${gameName}#${tagLine}.` };
});

/* ---------- Ajustes ---------- */

ipcMain.handle("settings:get", () => currentSettings());

ipcMain.handle("settings:set", (_e, patch: SettingsPatch) => {
  if (typeof patch?.openAtLogin === "boolean") app.setLoginItemSettings({ ...loginItem(), openAtLogin: patch.openAtLogin });
  const next = readSettings();
  if (typeof patch?.openOnProfile === "boolean") next.openOnProfile = patch.openOnProfile;
  if (typeof patch?.tftOverlay === "boolean") next.tftOverlay = patch.tftOverlay;
  if (typeof patch?.autoImport === "boolean") next.autoImport = patch.autoImport;
  if (patch?.autoImportParts && typeof patch.autoImportParts === "object") {
    const parts = { ...next.autoImportParts };
    for (const k of ["runes", "spells", "items"] as const) {
      if (typeof patch.autoImportParts[k] === "boolean") parts[k] = patch.autoImportParts[k];
    }
    next.autoImportParts = parts;
  }
  if (patch?.games === "lol" || patch?.games === "lol-tft") next.games = patch.games;
  if (patch?.flashKey === "D" || patch?.flashKey === "F") next.flashKey = patch.flashKey;
  else if (patch?.flashKey === null) delete next.flashKey;
  if (typeof patch?.setupDone === "boolean") next.setupDone = patch.setupDone;
  if (typeof patch?.focusOnChampSelect === "boolean") next.focusOnChampSelect = patch.focusOnChampSelect;
  if (typeof patch?.autoAccept === "boolean") next.autoAccept = patch.autoAccept;
  writeSettings(next);
  return applySettings();
});

/** Pasa los ajustes al cliente de League y avisa a las ventanas abiertas. */
function applySettings(): DesktopSettings {
  const settings = currentSettings();
  league.flashKey = settings.flashKey;
  remote.autoAccept = settings.autoAccept;
  if (settings.games === "lol") overlay?.close();
  win?.webContents.send("settings:changed", settings);
  overlay?.webContents.send("settings:changed", settings);
  return settings;
}

ipcMain.handle("settings:api-key", async (_e, raw: string): Promise<ActionResult> => {
  const key = typeof raw === "string" ? raw.trim() : "";
  const rest = readSettings();
  delete rest.apiKey;
  if (key) {
    if (!/^RGAPI-[0-9a-f-]{36}$/i.test(key))
      return { ok: false, message: "La clave tiene la forma RGAPI-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx." };
    // Se prueba antes de guardar: una clave vencida dejaría la app sin perfiles hasta corregirla.
    try {
      const res = await fetch(`https://${account?.platform ?? "la2"}.api.riotgames.com/lol/status/v4/platform-data`, {
        headers: { "X-Riot-Token": key },
      });
      if (res.status === 401 || res.status === 403)
        return { ok: false, message: "Riot rechazó la clave: revisa que esté copiada completa y que no haya vencido." };
    } catch {
      return { ok: false, message: "No se pudo contactar a Riot para probar la clave. Revisa tu conexión." };
    }
  }
  writeSettings(key ? { ...rest, apiKey: key } : rest);
  // El servidor lee la clave al arrancar: se reinicia la app para que la use.
  if (PROD)
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 1200);
  return {
    ok: true,
    message: PROD
      ? key
        ? "Clave guardada. RiftLab se reinicia para usarla."
        : readEnvFile().RIOT_API_KEY
          ? "Se volvió a la clave del .env.local. RiftLab se reinicia."
          : "Clave quitada: RiftLab usa el servidor del grupo y se reinicia."
      : "Clave guardada. En modo desarrollo, next dev sigue usando la del .env.local.",
  };
});

/* ---------- Control desde el celular ---------- */

const remote = new RemoteControl(league, () => void sendRemoteStatus());

/** Conecta con la sala del intermediario si el control está prendido (o lo apaga). */
function applyRemote() {
  const r = readSettings().remote;
  const proxy = groupProxy();
  remote.autoAccept = currentSettings().autoAccept;
  // RIFTLAB_CONTROL_URL permite probar contra un intermediario local (wrangler dev).
  const url = process.env.RIFTLAB_CONTROL_URL ?? proxy?.RIFTLAB_PROXY_URL;
  remote.configure(r?.enabled && r.key && url && proxy ? { url, code: proxy.RIFTLAB_PROXY_CODE, key: r.key, notify: Boolean(r.notify) } : null);
}

let qrCache: { link: string; qr: string } | null = null;

async function remoteStatus(): Promise<RemoteStatus> {
  const r = readSettings().remote ?? {};
  const key = r.enabled && r.key ? r.key : null;
  const link = key ? `riftlab://vincular?k=${key}` : null;
  if (link && qrCache?.link !== link)
    qrCache = { link, qr: await QRCode.toDataURL(link, { margin: 1, width: 240, color: { dark: "#080c13", light: "#e6eaf0" } }) };
  return {
    available: Boolean(groupProxy()),
    enabled: Boolean(r.enabled),
    notify: Boolean(r.notify),
    ...remote.connection,
    code: key ? formatKey(key) : null,
    link,
    qr: link ? qrCache!.qr : null,
    topic: key ? ntfyTopic(key) : null,
  };
}

async function sendRemoteStatus() {
  if (win) win.webContents.send("remote:status", await remoteStatus());
}

ipcMain.handle("remote:get", () => remoteStatus());
ipcMain.handle("remote:set", async (_e, patch: RemotePatch) => {
  const settings = readSettings();
  const r = { ...settings.remote };
  if (typeof patch?.enabled === "boolean") r.enabled = patch.enabled;
  if (typeof patch?.notify === "boolean") r.notify = patch.notify;
  // Llave nueva: los celulares vinculados quedan fuera hasta escanear el QR nuevo.
  if (patch?.regenerate === true || (r.enabled && !r.key)) r.key = newRemoteKey();
  writeSettings({ ...settings, remote: r });
  applyRemote();
  return remoteStatus();
});

ipcMain.handle("live:get", () => league.state);
ipcMain.handle("tft:overlay", () => toggleOverlay());
ipcMain.handle("tft:export-plan", (_e, plan: TftPlanPayload) => league.exportTftPlan(plan));
ipcMain.handle("live:import-runes", (_e, page: RunePagePayload) => league.importRunes(page));
ipcMain.handle("live:import-build", (_e, build: BuildPayload) => league.importBuild(build));
ipcMain.handle("live:set-spells", (_e, spell1Id: number, spell2Id: number) => league.setSpells(Number(spell1Id), Number(spell2Id)));
ipcMain.handle("live:hover-champion", (_e, championId: number, kind: unknown) =>
  league.hoverChampion(Number(championId), kind === "ban" ? "ban" : "pick"),
);

/* ---------- Actualizaciones automáticas ---------- */

// Solo la app instalada se actualiza sola: baja latest.yml de los Releases de GitHub
// (R3N4X/riftlab, viene en app-update.yml dentro del instalador) o de una dirección propia
// configurada en Ajustes, descarga el instalador nuevo en segundo plano y lo aplica al cerrar.
let update: UpdateStatus = {
  state: app.isPackaged ? "idle" : "disabled",
  url: readSettings().updateUrl ?? process.env.RIFTLAB_UPDATE_URL ?? null,
  message: app.isPackaged ? undefined : "Las actualizaciones automáticas funcionan en la app instalada con el instalador.",
};

function setUpdate(next: Partial<UpdateStatus>) {
  update = { ...update, ...next };
  win?.webContents.send("update:status", update);
}

autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.on("checking-for-update", () => setUpdate({ state: "checking", message: undefined }));
autoUpdater.on("update-available", (info) => setUpdate({ state: "downloading", version: info.version, percent: 0 }));
autoUpdater.on("download-progress", (p) => setUpdate({ state: "downloading", percent: Math.round(p.percent) }));
autoUpdater.on("update-not-available", () => setUpdate({ state: "none", version: undefined }));
autoUpdater.on("update-downloaded", (info) => setUpdate({ state: "ready", version: info.version }));
const firstLine = (text: string) => text.split(/\r?\n/)[0];
autoUpdater.on("error", (err) => setUpdate({ state: "error", message: firstLine(err.message) }));

function checkUpdates(): UpdateStatus {
  if (!app.isPackaged) return update;
  // Sin dirección propia se usa la del instalador (GitHub).
  if (update.url) autoUpdater.setFeedURL({ provider: "generic", url: update.url });
  else autoUpdater.setFeedURL({ provider: "github", owner: "R3N4X", repo: "riftlab" });
  void autoUpdater.checkForUpdates().catch((err: Error) => setUpdate({ state: "error", message: firstLine(err.message) }));
  return update;
}

ipcMain.handle("update:get", () => update);
ipcMain.handle("update:check", () => checkUpdates());
ipcMain.handle("update:set-url", (_e, raw: string) => {
  const url = typeof raw === "string" ? raw.trim() : "";
  if (url && !/^https?:\/\/\S+$/i.test(url)) {
    setUpdate({ state: "error", message: "La dirección tiene que empezar con https://" });
    return update;
  }
  const rest = readSettings();
  delete rest.updateUrl;
  writeSettings(url ? { ...rest, updateUrl: url } : rest);
  setUpdate({ url: url || null, state: app.isPackaged ? "idle" : "disabled" });
  return checkUpdates();
});
ipcMain.handle("update:install", () => {
  if (update.state === "ready") autoUpdater.quitAndInstall();
});

/* ---------- Ciclo de vida ---------- */

/**
 * Desde el proyecto la app corre como electron.exe, con el ícono de Electron. Abierta desde el acceso
 * directo del escritorio la barra de tareas toma el de RiftLab, pero al iniciar con Windows no hay
 * acceso directo de por medio. Un acceso en el menú Inicio con el mismo AppUserModelId hace que
 * Windows use siempre el ícono de RiftLab. La app instalada no lo necesita: RiftLab.exe ya lo trae.
 */
function ensureStartMenuShortcut() {
  if (app.isPackaged || process.platform !== "win32" || SMOKE) return;
  const link = join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "RiftLab.lnk");
  const options = {
    target: process.execPath,
    args: `"${ROOT}" --prod`,
    cwd: ROOT,
    icon: ICON,
    iconIndex: 0,
    appUserModelId: "RiftLab",
    description: "RiftLab",
  };
  try {
    const current = existsSync(link) ? shell.readShortcutLink(link) : null;
    if (current?.appUserModelId !== options.appUserModelId || current.icon !== ICON || current.target !== options.target)
      shell.writeShortcutLink(link, current ? "replace" : "create", options);
  } catch {
    // sin acceso directo solo cambia el ícono de la barra de tareas
  }
  // Electron crea "Electron.lnk" con el mismo id cada vez que muestra un aviso de Windows, con el
  // ícono del átomo, y la barra de tareas toma ese. Se le cambia solo el ícono: si también se le
  // cambian el destino o los argumentos, Electron lo vuelve a escribir en el aviso siguiente. Como
  // los avisos llegan con la app abierta, se vigila la carpeta y se corrige cada vez que aparece.
  const electronLink = join(dirname(link), "Electron.lnk");
  const fixElectronLink = () => {
    try {
      const auto = existsSync(electronLink) ? shell.readShortcutLink(electronLink) : null;
      if (auto?.appUserModelId === options.appUserModelId && auto.icon !== ICON)
        shell.writeShortcutLink(electronLink, "update", { ...auto, icon: ICON, iconIndex: 0 });
    } catch {
      // se reintenta en el próximo cambio de la carpeta
    }
  };
  fixElectronLink();
  try {
    let pending: NodeJS.Timeout | undefined;
    watch(dirname(link), (_event, name) => {
      if (name !== "Electron.lnk") return;
      // Se espera a que Electron termine de escribirlo (y se ignora el cambio propio, que ya tiene el ícono).
      clearTimeout(pending);
      pending = setTimeout(fixElectronLink, 1000);
    });
  } catch {
    // sin vigilancia queda la corrección al abrir la app
  }
}

app.whenReady().then(async () => {
  ensureStartMenuShortcut();
  league.flashKey = currentSettings().flashKey;
  league.start();
  applyRemote();
  if (!SMOKE) globalShortcut.register(OVERLAY_SHORTCUT, () => void toggleOverlay());
  try {
    await createWindow();
    // Busca actualizaciones al abrir y después cada 6 horas.
    if (!SMOKE && app.isPackaged) {
      checkUpdates();
      setInterval(checkUpdates, 6 * 60 * 60 * 1000);
    }
    if (SMOKE) {
      // Página opcional (RIFTLAB_SMOKE_PATH=/ajustes) antes del informe y la captura.
      const smokePath = process.env.RIFTLAB_SMOKE_PATH;
      if (smokePath && win && appBase) await loadPage(win, `${appBase}${smokePath}`);
      await new Promise((r) => setTimeout(r, Number(process.env.RIFTLAB_SMOKE_WAIT ?? 6000)));
      const report = await win?.webContents.executeJavaScript(
        `window.riftlab.getState().then((s) => ({ title: document.title, url: location.href, connected: s.connected, phase: s.phase, main: document.querySelector("main")?.innerText.slice(0, 160) }))`,
      );
      console.log("[smoke]", JSON.stringify(report));
      // Captura de pantalla opcional (RIFTLAB_SMOKE_SHOT=ruta.png; RIFTLAB_SMOKE_FOCUS=selector a centrar).
      const shot = process.env.RIFTLAB_SMOKE_SHOT;
      if (shot && win) {
        const focus = process.env.RIFTLAB_SMOKE_FOCUS;
        if (focus)
          await win.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(focus)})?.scrollIntoView({ block: "center" })`);
        await new Promise((r) => setTimeout(r, 1500));
        writeFileSync(shot, (await win.webContents.capturePage()).toPNG());
      }
      // Ventana flotante de TFT (RIFTLAB_SMOKE_OVERLAY=ruta.png): se abre por el puente, como el botón de la página.
      const overlayShot = process.env.RIFTLAB_SMOKE_OVERLAY;
      if (overlayShot) {
        const visible = await win?.webContents.executeJavaScript("window.riftlab.toggleTftOverlay()");
        await new Promise((r) => setTimeout(r, 6000));
        console.log("[smoke] flotante:", visible, overlay?.webContents.getURL(), "encima:", overlay?.isAlwaysOnTop());
        if (overlay) writeFileSync(overlayShot, (await overlay.webContents.capturePage()).toPNG());
      }
      for (const href of (process.env.RIFTLAB_SMOKE_CLICK ?? "").split(",").filter(Boolean)) {
        await win?.webContents.executeJavaScript(`document.querySelector('a[href^="${href}"]')?.click()`);
        await new Promise((r) => setTimeout(r, 3000));
        console.log("[smoke] tras clic en", href, "→", await win?.webContents.executeJavaScript("location.href"));
      }
      app.quit();
    }
  } catch (err) {
    if (SMOKE) {
      console.error("[smoke] error:", err);
      app.exit(1);
    }
    const message = err instanceof Error ? err.message : String(err);
    win?.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(`<body style="background:#080c13;color:#e6eaf0;font-family:sans-serif;padding:40px"><h1>RiftLab no pudo iniciar</h1><p>${message}</p></body>`)}`,
    );
    win?.show();
  }
});

app.on("window-all-closed", () => app.quit());

// app.quit() no emite window-all-closed: la limpieza va aquí para no dejar el servidor huérfano.
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  league.stop();
  server?.kill();
});
