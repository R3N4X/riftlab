/**
 * Control desde el celular: lo que RiftLab de escritorio le muestra a la app del iPhone y las órdenes
 * que acepta. La app del iPhone tiene una copia de estos tipos en movil/src/lib/control-types.ts:
 * si cambian aquí, hay que cambiarlos allá (y subir PROTOCOL).
 */

export const REMOTE_PROTOCOL = 1;

/** Colas que se pueden abrir desde el celular. */
export const REMOTE_QUEUES = [420, 440, 400, 480, 450] as const;
/** Líneas para las preferencias de la sala (FILL es "cualquiera"). */
export const REMOTE_POSITIONS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY", "FILL"] as const;

export interface RemotePlayer {
  cellId: number;
  /** Campeón elegido o mostrado (0 si ninguno). */
  championId: number;
  locked: boolean;
  /** TOP, JUNGLE, MIDDLE, BOTTOM, UTILITY o null (sin línea asignada). */
  position: string | null;
  isMe: boolean;
  /** "Nombre#TAG"; null cuando el cliente lo oculta (clasificatoria). */
  name: string | null;
  spell1Id: number;
  spell2Id: number;
}

/** Un intercambio posible o pendiente con un aliado (campeón, orden de elección o línea). */
export interface RemoteSwap {
  id: number;
  cellId: number;
  /** AVAILABLE, RECEIVED (te lo pidieron), SENT (lo pediste), BUSY, INVALID… */
  state: string;
}

export interface RemoteChampSelect {
  /** PLANNING, BAN_PICK, FINALIZATION o GAME_STARTING. */
  timerPhase: string | null;
  /** Milisegundos que le quedan a la fase cuando se mandó el estado; null sin límite. */
  leftMs: number | null;
  queueId: number | null;
  /** CLASSIC, ARAM, CHERRY… (para saber qué hechizos se pueden usar). */
  gameMode: string | null;
  myTeam: RemotePlayer[];
  theirTeam: RemotePlayer[];
  bans: { mine: number[]; theirs: number[] };
  /** Tu próxima acción sin completar: inProgress es que es tu turno ahora. */
  action: { type: "pick" | "ban"; championId: number; inProgress: boolean } | null;
  pickable: number[];
  bannable: number[];
  spells: [number, number];
  runePages: { id: number; name: string; current: boolean }[];
  /** Aspectos desbloqueados del campeón elegido (vacío hasta elegir). */
  skins: { id: number; name: string }[];
  skinId: number;
  trades: RemoteSwap[];
  swaps: RemoteSwap[];
  positionSwaps: RemoteSwap[];
  /** Banca de ARAM; null en los modos sin banca. */
  bench: number[] | null;
  rerolls: number | null;
}

export interface RemoteView {
  protocol: number;
  /** El cliente de League está abierto en el PC. */
  client: boolean;
  /** Fase del cliente: None, Lobby, Matchmaking, ReadyCheck, ChampSelect, InProgress, EndOfGame… */
  phase: string;
  me: { gameName: string; tagLine: string; platform: string | null } | null;
  lobby: {
    queueId: number | null;
    canSearch: boolean;
    leader: boolean;
    /** La cola pide elegir líneas antes de buscar. */
    positions: boolean;
    first: string | null;
    second: string | null;
  } | null;
  search: { seconds: number; estimate: number } | null;
  readyCheck: { leftMs: number; response: string } | null;
  champSelect: RemoteChampSelect | null;
  /** RiftLab acepta sola la partida (Ajustes del PC). */
  autoAccept: boolean;
}

/** Órdenes del celular. RiftLab de escritorio no acepta ninguna otra. */
export type RemoteCommand =
  | { action: "accept" | "decline" | "search" | "cancelSearch" | "playAgain" | "reroll" }
  | { action: "hover" | "lock" | "bench"; championId: number }
  | { action: "lobby"; queueId: number }
  | { action: "positions"; first: string; second: string }
  | { action: "spells"; spell1Id: number; spell2Id: number }
  | { action: "runePage" | "skin"; id: number }
  | { action: "trade" | "swap" | "positionSwap"; id: number; op: "request" | "accept" | "decline" | "cancel" };

/** Estado del control desde el celular que ve la página de Ajustes. */
export interface RemoteStatus {
  /** Hay intermediario del grupo configurado (sin él no hay control desde el celular). */
  available: boolean;
  enabled: boolean;
  /** Avisar al celular con ntfy cuando sale partida o te toca elegir. */
  notify: boolean;
  server: "off" | "connecting" | "online" | "error";
  phones: number;
  message: string | null;
  /** Llave para vincular, en grupos de 4 (null si el control está apagado). */
  code: string | null;
  /** Enlace que abre la app del iPhone y la vincula. */
  link: string | null;
  /** Código QR del enlace como imagen (data URL). */
  qr: string | null;
  /** Tema de ntfy al que se suscribe el celular. */
  topic: string | null;
}

export type RemotePatch = Partial<{ enabled: boolean; notify: boolean; regenerate: true }>;
