/**
 * Consultas a la API de Riot a través del intermediario del grupo (intermediario/ en la raíz).
 * La clave de Riot nunca está en el teléfono: el intermediario la agrega en Cloudflare.
 * La dirección y el código del grupo se incluyen al compilar (EXPO_PUBLIC_RIFTLAB_PROXY_*).
 */
import { PLATFORMS, type Platform } from "./constants";

const PROXY_URL = (process.env.EXPO_PUBLIC_RIFTLAB_PROXY_URL ?? "").replace(/\/+$/, "");
const PROXY_CODE = process.env.EXPO_PUBLIC_RIFTLAB_PROXY_CODE ?? "";

export class RiotApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetch con tiempo límite (AbortSignal.timeout no está en todos los motores de React Native). */
async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Partidas terminadas no cambian: se guardan en memoria mientras la app esté abierta. */
const memo = new Map<string, unknown>();
const IMMUTABLE = /^\/lol\/match\/v5\/matches\/[A-Z0-9]+_\d+$/;

export async function riotFetch<T>(host: string, path: string, retries = 2): Promise<T> {
  if (!PROXY_URL || !PROXY_CODE) {
    throw new RiotApiError(0, "Esta copia de la app no trae el servidor del grupo. Hay que compilarla de nuevo.");
  }
  const memoKey = `${host}${path}`;
  if (memo.has(memoKey)) return memo.get(memoKey) as T;

  let res: Response;
  try {
    res = await fetchWithTimeout(`${PROXY_URL}/${host}${path}`, { headers: { "X-RiftLab-Code": PROXY_CODE } }, 15_000);
  } catch {
    if (retries > 0) {
      await sleep(1000);
      return riotFetch<T>(host, path, retries - 1);
    }
    throw new RiotApiError(503, "No se pudo conectar. Revisa tu conexión a internet e inténtalo de nuevo.");
  }

  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after") ?? "30");
    if (wait <= 5 && retries > 0) {
      await sleep(wait * 1000);
      return riotFetch<T>(host, path, retries - 1);
    }
    throw new RiotApiError(429, `Se alcanzó el límite de consultas que comparte el grupo. Espera ${wait} s y vuelve a intentarlo.`);
  }
  if (res.status >= 500 && retries > 0) {
    await sleep(1000);
    return riotFetch<T>(host, path, retries - 1);
  }
  if (!res.ok) {
    const msg =
      res.status === 404
        ? "No encontrado"
        : res.headers.get("x-riftlab-proxy") === "denied"
          ? "El servidor del grupo no aceptó esta copia de la app. Hay que compilarla de nuevo con el código actual."
          : res.status === 401 || res.status === 403
            ? "Riot rechazó la clave del servidor del grupo. Avísale a quien lo administra."
            : `Error ${res.status} de la API de Riot`;
    throw new RiotApiError(res.status, msg);
  }
  const data = (await res.json()) as T;
  if (IMMUTABLE.test(path)) memo.set(memoKey, data);
  return data;
}

export function errorMessage(err: unknown): string {
  return err instanceof RiotApiError ? err.message : "Algo salió mal al cargar los datos. Inténtalo de nuevo.";
}

const regionOf = (platform: Platform) => PLATFORMS[platform].region;
/** account-v1 solo existe en americas / europe / asia. */
const accountRegionOf = (platform: Platform) => (regionOf(platform) === "sea" ? "asia" : regionOf(platform));

/* ---------- Tipos (subconjunto de lo que devuelve Riot) ---------- */

export interface Account {
  puuid: string;
  gameName: string;
  tagLine: string;
}

export interface Summoner {
  puuid: string;
  profileIconId: number;
  summonerLevel: number;
}

export interface LeagueEntry {
  queueType: string;
  tier: string;
  rank: string;
  leaguePoints: number;
  wins: number;
  losses: number;
  hotStreak: boolean;
  puuid: string;
}

export interface ChampionMastery {
  championId: number;
  championLevel: number;
  championPoints: number;
  lastPlayTime: number;
}

export interface MatchParticipant {
  puuid: string;
  riotIdGameName: string;
  riotIdTagline: string;
  championId: number;
  championName: string;
  champLevel: number;
  teamId: number;
  teamPosition: string;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  totalMinionsKilled: number;
  neutralMinionsKilled: number;
  goldEarned: number;
  totalDamageDealtToChampions: number;
  visionScore: number;
  item0: number;
  item1: number;
  item2: number;
  item3: number;
  item4: number;
  item5: number;
  item6: number;
  summoner1Id: number;
  summoner2Id: number;
  gameEndedInEarlySurrender: boolean;
  playerSubteamId?: number;
  placement?: number;
  challenges?: { killParticipation?: number };
}

export interface Match {
  metadata: { matchId: string; participants: string[] };
  info: {
    gameCreation: number;
    gameDuration: number;
    gameEndTimestamp?: number;
    gameMode: string;
    queueId: number;
    participants: MatchParticipant[];
    teams: { teamId: number; win: boolean }[];
  };
}

export interface ActiveGame {
  gameId: number;
  gameMode: string;
  gameQueueConfigId: number;
  gameStartTime: number;
  gameLength: number;
  participants: {
    puuid: string;
    riotId?: string;
    championId: number;
    teamId: number;
    spell1Id: number;
    spell2Id: number;
  }[];
  bannedChampions: { championId: number; teamId: number; pickTurn: number }[];
}

/* ---------- Endpoints ---------- */

export const getAccountByRiotId = (platform: Platform, gameName: string, tagLine: string) =>
  riotFetch<Account>(
    accountRegionOf(platform),
    `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`,
  );

export const getSummonerByPuuid = (platform: Platform, puuid: string) =>
  riotFetch<Summoner>(platform, `/lol/summoner/v4/summoners/by-puuid/${puuid}`);

export const getLeagueEntries = (platform: Platform, puuid: string) =>
  riotFetch<LeagueEntry[]>(platform, `/lol/league/v4/entries/by-puuid/${puuid}`);

export const getTopMasteries = (platform: Platform, puuid: string, count = 5) =>
  riotFetch<ChampionMastery[]>(platform, `/lol/champion-mastery/v4/champion-masteries/by-puuid/${puuid}/top?count=${count}`);

export const getMatchIds = (platform: Platform, puuid: string, start = 0, count = 10) =>
  riotFetch<string[]>(regionOf(platform), `/lol/match/v5/matches/by-puuid/${puuid}/ids?start=${start}&count=${count}`);

export const getMatch = (platform: Platform, matchId: string) =>
  riotFetch<Match>(regionOf(platform), `/lol/match/v5/matches/${matchId}`);

export async function getActiveGame(platform: Platform, puuid: string): Promise<ActiveGame | null> {
  try {
    return await riotFetch<ActiveGame>(platform, `/lol/spectator/v5/active-games/by-summoner/${puuid}`, 0);
  } catch (err) {
    if (err instanceof RiotApiError && err.status === 404) return null;
    throw err;
  }
}

/**
 * Varias consultas de a pocas a la vez, para no gastar de golpe el límite que comparte el grupo.
 * Las que fallan quedan como null.
 */
export async function inBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<(R | null)[]> {
  const out: (R | null)[] = [];
  for (let i = 0; i < items.length; i += size) {
    const part = await Promise.all(items.slice(i, i + size).map((x) => fn(x).catch(() => null)));
    out.push(...part);
  }
  return out;
}

/** "Faker#KR1" o "Faker KR1" → { gameName, tagLine }. El tag va después del último # (o guion). */
export function parseRiotId(text: string): { gameName: string; tagLine: string } | null {
  const t = text.trim();
  const sep = t.lastIndexOf("#") > 0 ? t.lastIndexOf("#") : t.lastIndexOf("-");
  if (sep <= 0 || sep === t.length - 1) return null;
  const gameName = t.slice(0, sep).trim();
  const tagLine = t.slice(sep + 1).trim();
  return gameName && tagLine ? { gameName, tagLine } : null;
}
