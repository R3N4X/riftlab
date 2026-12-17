/**
 * Control desde el celular: conecta RiftLab con la sala del intermediario (intermediario/src/control.ts),
 * le manda al iPhone lo que pasa en el cliente de League y ejecuta las órdenes que llegan de allá.
 *
 * Solo se aceptan las órdenes de RemoteCommand (aceptar, buscar, elegir, bloquear, hechizos, runas,
 * aspecto e intercambios), y cada una la decide el jugador en el celular: nada se elige solo.
 * La llave secreta vive en ajustes.json y se pasa al iPhone con el QR de Ajustes.
 */
import { createHash, randomBytes } from "node:crypto";
import type { LeagueClient } from "./lcu";
import type { ActionResult } from "../src/lib/live";
import {
  REMOTE_POSITIONS,
  REMOTE_PROTOCOL,
  REMOTE_QUEUES,
  type RemoteChampSelect,
  type RemoteCommand,
  type RemotePlayer,
  type RemoteSwap,
  type RemoteView,
} from "../src/lib/remote";

/* ---------- Llave ---------- */

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** 32 letras y números al azar (160 bits). */
export function newRemoteKey(): string {
  return [...randomBytes(32)].map((b) => BASE32[b % 32]).join("");
}

export const roomOf = (key: string) => createHash("sha256").update(key).digest("hex");

/** Tema de ntfy: sale de la llave, así que nadie más lo puede adivinar. */
export const ntfyTopic = (key: string) => `riftlab-${createHash("sha256").update(`ntfy:${key}`).digest("hex").slice(0, 32)}`;

export const formatKey = (key: string) => key.match(/.{1,4}/g)!.join(" ");

/* ---------- Respuestas del cliente ---------- */

interface RawAction {
  id: number;
  actorCellId: number;
  type: string;
  completed: boolean;
  isInProgress?: boolean;
  championId: number;
}

interface RawMember {
  cellId: number;
  championId: number;
  championPickIntent: number;
  assignedPosition: string;
  gameName?: string;
  tagLine?: string;
  spell1Id: number;
  spell2Id: number;
  selectedSkinId?: number;
}

interface RawSession {
  gameId?: number;
  localPlayerCellId: number;
  myTeam: RawMember[];
  theirTeam: RawMember[];
  actions: RawAction[][];
  bans?: { myTeamBans: number[]; theirTeamBans: number[] };
  timer?: { phase?: string; adjustedTimeLeftInPhase?: number; internalNowInEpochMs?: number; isInfinite?: boolean };
  queueId?: number;
  trades?: RemoteSwap[];
  pickOrderSwaps?: RemoteSwap[];
  positionSwaps?: RemoteSwap[];
  benchEnabled?: boolean;
  benchChampions?: { championId: number }[];
  rerollsRemaining?: number;
}

const ROLES = new Set(["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]);
const FAST = new Set(["Matchmaking", "ReadyCheck", "ChampSelect"]);
/** Lo que dura la partida encontrada en el cliente (segundos). */
const READY_CHECK_SECONDS = 12;

const ok = (message: string): ActionResult => ({ ok: true, message });
const fail = (message: string): ActionResult => ({ ok: false, message });
const isId = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;

function myAction(s: RawSession): RawAction | null {
  const mine = s.actions.flat().filter((a) => a.actorCellId === s.localPlayerCellId && !a.completed && (a.type === "pick" || a.type === "ban"));
  return mine.find((a) => a.isInProgress) ?? mine[0] ?? null;
}

/* ---------- Conexión ---------- */

export interface RemoteConfig {
  url: string;
  code: string;
  key: string;
  notify: boolean;
}

export type RemoteConnection = { server: "off" | "connecting" | "online" | "error"; phones: number; message: string | null };

export class RemoteControl {
  private config: RemoteConfig | null = null;
  private ws: WebSocket | null = null;
  private retry: NodeJS.Timeout | null = null;
  private ping: NodeJS.Timeout | null = null;
  private loop: NodeJS.Timeout | null = null;
  private backoff = 2000;
  private lastSent = "";
  private lastSentAt = 0;
  private gameMode: { gameId: number; mode: string | null } | null = null;
  private notified = { phase: "", turn: 0 };
  connection: RemoteConnection = { server: "off", phones: 0, message: null };
  /** Aceptar sola la partida (ajuste del PC), para mostrarlo en el celular. */
  autoAccept = false;

  constructor(
    private league: LeagueClient,
    private onConnection: (c: RemoteConnection) => void,
  ) {}

  /** Conecta, reconecta con otra llave o apaga (null). */
  configure(next: RemoteConfig | null) {
    const same = next && this.config && next.url === this.config.url && next.code === this.config.code && next.key === this.config.key;
    this.config = next;
    if (same) return;
    this.close();
    if (next) this.connect();
    else this.setConnection({ server: "off", phones: 0, message: null });
  }

  private setConnection(patch: Partial<RemoteConnection>) {
    this.connection = { ...this.connection, ...patch };
    this.onConnection(this.connection);
  }

  private close() {
    for (const t of [this.retry, this.loop]) if (t) clearTimeout(t);
    if (this.ping) clearInterval(this.ping);
    this.retry = this.loop = this.ping = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = ws.onmessage = ws.onerror = ws.onopen = null;
      try {
        ws.close(1000);
      } catch {
        // ya estaba cerrado
      }
    }
  }

  private connect() {
    const cfg = this.config;
    if (!cfg) return;
    this.setConnection({ server: "connecting", message: null });
    const url = `${cfg.url.replace(/\/+$/, "").replace(/^http/, "ws")}/control/${roomOf(cfg.key)}`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      return this.scheduleRetry("No se pudo abrir la conexión con el servidor del grupo.");
    }
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: "hello", role: "pc", code: cfg.code, key: cfg.key, protocol: REMOTE_PROTOCOL }));
    ws.onmessage = (e) => void this.onMessage(String(e.data));
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.ping) clearInterval(this.ping);
      if (e.code === 4003) {
        // Código del grupo o llave rechazados: reintentar no sirve hasta que cambien.
        this.setConnection({ server: "error", phones: 0, message: e.reason || "El servidor rechazó la conexión." });
        return;
      }
      this.scheduleRetry(e.code === 4000 ? e.reason : "Sin conexión con el servidor del grupo. Reintentando…", e.code === 4000 ? 30_000 : undefined);
    };
    ws.onerror = () => {
      // onclose llega después y reintenta.
    };
  }

  private scheduleRetry(message: string, wait?: number) {
    this.setConnection({ server: "connecting", phones: 0, message });
    const delay = wait ?? this.backoff;
    this.backoff = Math.min(this.backoff * 2, 30_000);
    this.retry = setTimeout(() => this.connect(), delay);
  }

  private send(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private async onMessage(raw: string) {
    if (raw === "pong") return;
    let msg: { type?: string; phones?: number; id?: unknown; cmd?: RemoteCommand };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === "welcome") {
      this.backoff = 2000;
      this.setConnection({ server: "online", message: null });
      // Mantiene viva la conexión (la sala contesta "pong" sin despertarse).
      this.ping = setInterval(() => this.ws?.readyState === WebSocket.OPEN && this.ws.send("ping"), 30_000);
    } else if (msg.type === "presence" && typeof msg.phones === "number") {
      this.setConnection({ phones: msg.phones });
      this.schedule(0);
    } else if (msg.type === "want-state") {
      this.lastSent = "";
      this.schedule(0);
    } else if (msg.type === "cmd" && msg.cmd) {
      const result = await this.run(msg.cmd).catch(() => fail("No se pudo comunicar con el cliente de League."));
      this.send({ type: "result", id: msg.id, ...result });
      // El celular ve el cambio enseguida, sin esperar la próxima vuelta.
      this.schedule(150);
    }
  }

  /* ---------- Estado para el celular ---------- */

  /** Se llama cuando cambia el estado del cliente: avisa al celular y manda el estado si alguien mira. */
  onLeagueState() {
    void this.notifyIfNeeded();
    if (this.connection.phones > 0) this.schedule(0);
  }

  private schedule(delay: number) {
    if (this.loop) clearTimeout(this.loop);
    this.loop = null;
    if (!this.ws || this.connection.phones <= 0) return;
    this.loop = setTimeout(async () => {
      this.loop = null;
      await this.pushView().catch(() => {});
      // Mientras alguien mira: cada segundo en la cola y la selección, cada 4 s el resto del tiempo.
      this.schedule(FAST.has(this.league.state.phase) ? 1000 : 4000);
    }, delay);
  }

  private async pushView() {
    const view = await this.buildView();
    // Los relojes cambian cada segundo: si solo cambiaron ellos, se manda cada 5 s (el celular cuenta solo).
    const key = JSON.stringify({ ...view, search: view.search && { ...view.search, seconds: 0 }, readyCheck: view.readyCheck && { ...view.readyCheck, leftMs: 0 }, champSelect: view.champSelect && { ...view.champSelect, leftMs: 0 } });
    if (key === this.lastSent && Date.now() - this.lastSentAt < 5000) return;
    this.lastSent = key;
    this.lastSentAt = Date.now();
    this.send({ type: "state", view });
  }

  private async buildView(): Promise<RemoteView> {
    const st = this.league.state;
    const view: RemoteView = {
      protocol: REMOTE_PROTOCOL,
      client: st.connected,
      phase: st.connected ? st.phase : "None",
      me: st.summoner ? { gameName: st.summoner.gameName, tagLine: st.summoner.tagLine, platform: st.summoner.platform } : null,
      lobby: null,
      search: null,
      readyCheck: null,
      champSelect: null,
      autoAccept: this.autoAccept,
    };
    if (!st.connected) return view;
    const lcu = this.league;

    if (view.phase === "Lobby") {
      const lobby = await lcu.call<{
        canStartActivity?: boolean;
        gameConfig?: { queueId?: number; showPositionSelector?: boolean };
        localMember?: { isLeader?: boolean; firstPositionPreference?: string; secondPositionPreference?: string };
      }>("GET", "/lol-lobby/v2/lobby");
      if (lobby?.status === 200 && lobby.data) {
        const pos = (p?: string) => (p && (REMOTE_POSITIONS as readonly string[]).includes(p) ? p : null);
        view.lobby = {
          queueId: lobby.data.gameConfig?.queueId ?? null,
          canSearch: Boolean(lobby.data.canStartActivity),
          leader: Boolean(lobby.data.localMember?.isLeader),
          positions: Boolean(lobby.data.gameConfig?.showPositionSelector),
          first: pos(lobby.data.localMember?.firstPositionPreference),
          second: pos(lobby.data.localMember?.secondPositionPreference),
        };
      }
    } else if (view.phase === "Matchmaking") {
      const search = await lcu.call<{ timeInQueue?: number; estimatedQueueTime?: number }>("GET", "/lol-matchmaking/v1/search");
      if (search?.status === 200 && search.data)
        view.search = { seconds: Math.round(search.data.timeInQueue ?? 0), estimate: Math.round(search.data.estimatedQueueTime ?? 0) };
    } else if (view.phase === "ReadyCheck") {
      const check = await lcu.call<{ state?: string; playerResponse?: string; timer?: number }>("GET", "/lol-matchmaking/v1/ready-check");
      if (check?.status === 200 && check.data?.state === "InProgress")
        view.readyCheck = {
          leftMs: Math.max(0, Math.round((READY_CHECK_SECONDS - (check.data.timer ?? 0)) * 1000)),
          response: check.data.playerResponse ?? "None",
        };
    } else if (view.phase === "ChampSelect") {
      view.champSelect = await this.champSelect();
    }
    return view;
  }

  private async champSelect(): Promise<RemoteChampSelect | null> {
    const lcu = this.league;
    const res = await lcu.call<RawSession>("GET", "/lol-champ-select/v1/session");
    if (res?.status !== 200 || !res.data?.myTeam) return null;
    const s = res.data;
    const actions = s.actions.flat();
    const me = s.myTeam.find((p) => p.cellId === s.localPlayerCellId);
    const action = myAction(s);
    const myPick = actions.find((a) => a.actorCellId === s.localPlayerCellId && a.type === "pick");
    const pickedChampion = myPick?.completed ? myPick.championId : 0;

    const [pickable, bannable, pages, skins, mode] = await Promise.all([
      lcu.call<number[]>("GET", "/lol-champ-select/v1/pickable-champion-ids"),
      lcu.call<number[]>("GET", "/lol-champ-select/v1/bannable-champion-ids"),
      lcu.call<{ id: number; name: string; current: boolean; isValid?: boolean }[]>("GET", "/lol-perks/v1/pages"),
      // Los aspectos solo importan con el campeón ya fijado.
      pickedChampion
        ? lcu.call<{ id: number; name: string; unlocked?: boolean; disabled?: boolean }[]>("GET", "/lol-champ-select/v1/skin-carousel-skins")
        : Promise.resolve(null),
      this.gameModeOf(s.gameId ?? 0),
    ]);

    const lockedCells = new Set(actions.filter((a) => a.type === "pick" && a.completed).map((a) => a.actorCellId));
    const banned = actions.filter((a) => a.type === "ban" && a.completed && a.championId > 0);
    const myCells = new Set(s.myTeam.map((p) => p.cellId));
    const bansOf = (mine: boolean, extra?: number[]) =>
      [...new Set([...banned.filter((a) => myCells.has(a.actorCellId) === mine).map((a) => a.championId), ...(extra ?? [])])].filter((id) => id > 0);
    const player = (p: RawMember): RemotePlayer => ({
      cellId: p.cellId,
      championId: p.championId || p.championPickIntent || 0,
      locked: lockedCells.has(p.cellId) && p.championId > 0,
      position: ROLES.has(p.assignedPosition?.toUpperCase()) ? p.assignedPosition.toUpperCase() : null,
      isMe: p.cellId === s.localPlayerCellId,
      name: p.gameName ? `${p.gameName}#${p.tagLine ?? ""}` : null,
      spell1Id: p.spell1Id,
      spell2Id: p.spell2Id,
    });
    const timer = s.timer;
    const swaps = (list?: RemoteSwap[]) => (list ?? []).map(({ id, cellId, state }) => ({ id, cellId, state }));

    return {
      timerPhase: timer?.phase ?? null,
      leftMs:
        timer && !timer.isInfinite && typeof timer.adjustedTimeLeftInPhase === "number"
          ? Math.max(0, Math.round(timer.adjustedTimeLeftInPhase - (timer.internalNowInEpochMs ? Date.now() - timer.internalNowInEpochMs : 0)))
          : null,
      queueId: s.queueId ?? null,
      gameMode: mode,
      myTeam: s.myTeam.map(player),
      theirTeam: s.theirTeam.map(player),
      bans: { mine: bansOf(true, s.bans?.myTeamBans), theirs: bansOf(false, s.bans?.theirTeamBans) },
      action: action ? { type: action.type as "pick" | "ban", championId: action.championId, inProgress: Boolean(action.isInProgress) } : null,
      pickable: pickable?.status === 200 && Array.isArray(pickable.data) ? pickable.data : [],
      bannable: bannable?.status === 200 && Array.isArray(bannable.data) ? bannable.data : [],
      spells: [me?.spell1Id ?? 0, me?.spell2Id ?? 0],
      runePages:
        pages?.status === 200 && Array.isArray(pages.data)
          ? pages.data.filter((p) => p.isValid !== false).map((p) => ({ id: p.id, name: p.name, current: Boolean(p.current) }))
          : [],
      skins:
        skins?.status === 200 && Array.isArray(skins.data)
          ? skins.data.filter((k) => k.unlocked && !k.disabled).map((k) => ({ id: k.id, name: k.name }))
          : [],
      skinId: me?.selectedSkinId ?? 0,
      trades: swaps(s.trades),
      swaps: swaps(s.pickOrderSwaps),
      positionSwaps: swaps(s.positionSwaps),
      bench: s.benchEnabled ? (s.benchChampions ?? []).map((b) => b.championId) : null,
      rerolls: typeof s.rerollsRemaining === "number" ? s.rerollsRemaining : null,
    };
  }

  /** Modo de juego de la selección actual (se pide una vez por selección). */
  private async gameModeOf(gameId: number): Promise<string | null> {
    if (this.gameMode && this.gameMode.gameId === gameId) return this.gameMode.mode;
    const res = await this.league.call<{ map?: { gameMode?: string }; gameData?: { queue?: { gameMode?: string } } }>(
      "GET",
      "/lol-gameflow/v1/session",
    );
    const mode = res?.status === 200 ? (res.data?.gameData?.queue?.gameMode ?? res.data?.map?.gameMode ?? null) : null;
    this.gameMode = { gameId, mode };
    return mode;
  }

  /* ---------- Órdenes del celular ---------- */

  private async status(res: { status: number } | null, done: string, failed: string): Promise<ActionResult> {
    return res && res.status >= 200 && res.status < 300 ? ok(done) : fail(failed);
  }

  private async run(cmd: RemoteCommand): Promise<ActionResult> {
    const lcu = this.league;
    if (!lcu.state.connected) return fail("El cliente de League no está abierto en el PC.");

    switch (cmd.action) {
      case "accept":
        return lcu.acceptReadyCheck();
      case "decline":
        return this.status(await lcu.call("POST", "/lol-matchmaking/v1/ready-check/decline"), "Partida rechazada.", "La partida ya no estaba esperando respuesta.");
      case "lobby":
        if (!(REMOTE_QUEUES as readonly number[]).includes(cmd.queueId)) return fail("Esa cola no se puede abrir desde el celular.");
        return this.status(await lcu.call("POST", "/lol-lobby/v2/lobby", { queueId: cmd.queueId }), "Sala creada.", "El cliente no dejó crear la sala.");
      case "positions": {
        const valid = (p: string) => (REMOTE_POSITIONS as readonly string[]).includes(p);
        if (!valid(cmd.first) || !valid(cmd.second)) return fail("Líneas no válidas.");
        return this.status(
          await lcu.call("PUT", "/lol-lobby/v2/lobby/members/localMember/position-preferences", {
            firstPreference: cmd.first,
            secondPreference: cmd.second,
          }),
          "Líneas elegidas.",
          "El cliente no dejó cambiar las líneas.",
        );
      }
      case "search":
        return this.status(await lcu.call("POST", "/lol-lobby/v2/lobby/matchmaking/search"), "Buscando partida.", "El cliente no dejó buscar partida.");
      case "cancelSearch":
        return this.status(await lcu.call("DELETE", "/lol-lobby/v2/lobby/matchmaking/search"), "Búsqueda cancelada.", "No había búsqueda que cancelar.");
      case "playAgain":
        return this.status(await lcu.call("POST", "/lol-lobby/v2/play-again"), "De vuelta en la sala.", "El cliente no dejó volver a la sala.");
      case "hover":
      case "lock":
        return this.pickOrBan(cmd.championId, cmd.action === "lock");
      case "spells":
        if (!isId(cmd.spell1Id) || !isId(cmd.spell2Id) || cmd.spell1Id === cmd.spell2Id) return fail("Elige dos hechizos distintos.");
        return lcu.setSpells(cmd.spell1Id, cmd.spell2Id);
      case "runePage":
        if (!isId(cmd.id)) return fail("Página de runas no válida.");
        return this.status(await lcu.call("PUT", "/lol-perks/v1/currentpage", cmd.id), "Página de runas elegida.", "El cliente no dejó cambiar la página.");
      case "skin":
        if (!isId(cmd.id)) return fail("Aspecto no válido.");
        return this.status(
          await lcu.call("PATCH", "/lol-champ-select/v1/session/my-selection", { selectedSkinId: cmd.id }),
          "Aspecto elegido.",
          "El cliente no dejó cambiar el aspecto.",
        );
      case "bench":
        if (!isId(cmd.championId)) return fail("Campeón no válido.");
        return this.status(await lcu.call("POST", `/lol-champ-select/v1/session/bench/swap/${cmd.championId}`), "Campeón cambiado con la banca.", "Ese campeón ya no está en la banca.");
      case "reroll":
        return this.status(await lcu.call("POST", "/lol-champ-select/v1/session/my-selection/reroll"), "Campeón cambiado al azar.", "No te quedan cambios.");
      case "trade":
      case "swap":
      case "positionSwap": {
        const base = { trade: "trades", swap: "swaps", positionSwap: "position-swaps" }[cmd.action];
        if (!isId(cmd.id) || !["request", "accept", "decline", "cancel"].includes(cmd.op)) return fail("Intercambio no válido.");
        const label = { request: "Pedido enviado.", accept: "Intercambio aceptado.", decline: "Intercambio rechazado.", cancel: "Pedido cancelado." }[cmd.op];
        return this.status(await lcu.call("POST", `/lol-champ-select/v1/session/${base}/${cmd.id}/${cmd.op}`), label, "El intercambio ya no está disponible.");
      }
      default:
        return fail("Orden desconocida. Actualiza RiftLab en el PC.");
    }
  }

  /** Muestra (hover) o fija el campeón en tu acción actual: elegir o bloquear. */
  private async pickOrBan(championId: number, lock: boolean): Promise<ActionResult> {
    if (!isId(championId)) return fail("Campeón no válido.");
    const res = await this.league.call<RawSession>("GET", "/lol-champ-select/v1/session");
    if (res?.status !== 200) return fail("Ya no estás en la selección de campeones.");
    const action = myAction(res.data);
    if (!action) return fail("No te queda nada por elegir ni bloquear.");
    const ban = action.type === "ban";
    // El bloqueo y la confirmación solo en tu turno; la elección se puede mostrar antes (tus aliados la ven).
    if ((ban || lock) && !action.isInProgress) return fail(ban ? "Todavía no es tu turno de bloquear." : "Todavía no es tu turno de elegir.");
    const path = `/lol-champ-select/v1/session/actions/${action.id}`;
    const hovered = await this.league.call("PATCH", path, { championId });
    if (!hovered || hovered.status >= 300) return fail("El cliente no dejó elegir ese campeón (puede que ya no esté disponible).");
    if (!lock) return ok(ban ? "Marcado para bloquear." : "Campeón mostrado.");
    const done = await this.league.call("POST", `${path}/complete`);
    return done && done.status < 300 ? ok(ban ? "Campeón bloqueado." : "Campeón fijado.") : fail("El cliente no dejó confirmar.");
  }

  /* ---------- Avisos al celular (ntfy) ---------- */

  private async notifyIfNeeded() {
    const cfg = this.config;
    const st = this.league.state;
    if (!cfg?.notify || !st.connected) {
      this.notified.phase = st.phase;
      return;
    }
    const previous = this.notified.phase;
    this.notified.phase = st.phase;

    if (st.phase === "ReadyCheck" && previous !== "ReadyCheck") {
      await this.ntfy(
        cfg.key,
        "Partida encontrada",
        this.autoAccept ? "RiftLab la acepta sola en unos segundos." : "Tienes unos segundos para aceptarla desde RiftLab.",
      );
      return;
    }
    if (st.phase !== "ChampSelect") return;
    const res = await this.league.call<RawSession>("GET", "/lol-champ-select/v1/session");
    const action = res?.status === 200 ? myAction(res.data) : null;
    if (!action?.isInProgress || this.notified.turn === action.id) return;
    this.notified.turn = action.id;
    await this.ntfy(cfg.key, action.type === "ban" ? "Te toca bloquear" : "Te toca elegir", "Ábrelo en RiftLab para elegir desde el celular.");
  }

  private async ntfy(key: string, title: string, body: string) {
    try {
      await fetch(`https://ntfy.sh/${ntfyTopic(key)}`, {
        method: "POST",
        body,
        headers: { Title: title, Priority: "high", Tags: "crossed_swords", Click: "riftlab://control" },
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      // sin internet o ntfy caído: el aviso se pierde, el control sigue funcionando
    }
  }
}
