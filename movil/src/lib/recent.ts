/** Últimos jugadores buscados, guardados en el teléfono. */
import Storage from "expo-sqlite/kv-store";
import type { Platform } from "./constants";

export interface RecentPlayer {
  platform: Platform;
  gameName: string;
  tagLine: string;
  profileIconId?: number;
}

const KEY = "recientes";
const MAX = 12;

export async function getRecent(): Promise<RecentPlayer[]> {
  try {
    const raw = await Storage.getItem(KEY);
    return raw ? (JSON.parse(raw) as RecentPlayer[]) : [];
  } catch {
    return [];
  }
}

const same = (a: RecentPlayer, b: RecentPlayer) =>
  a.platform === b.platform && `${a.gameName}#${a.tagLine}`.toLowerCase() === `${b.gameName}#${b.tagLine}`.toLowerCase();

export async function addRecent(player: RecentPlayer): Promise<void> {
  const list = (await getRecent()).filter((p) => !same(p, player));
  await Storage.setItem(KEY, JSON.stringify([player, ...list].slice(0, MAX)));
}

export async function removeRecent(player: RecentPlayer): Promise<RecentPlayer[]> {
  const list = (await getRecent()).filter((p) => !same(p, player));
  await Storage.setItem(KEY, JSON.stringify(list));
  return list;
}
