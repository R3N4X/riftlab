/**
 * Datos estáticos de Data Dragon (versión, campeones, hechizos) e imágenes.
 * Se piden una vez por sesión de la app.
 */
const DDRAGON = "https://ddragon.leagueoflegends.com";
const CDRAGON = "https://raw.communitydragon.org/latest";
const LOCALE = "es_MX";

export interface ChampionInfo {
  id: string;
  name: string;
}

export interface StaticData {
  version: string;
  /** Por número de campeón (championId). */
  champions: Record<number, ChampionInfo>;
  /** Archivo de imagen de cada hechizo de invocador, por su número. */
  spells: Record<number, string>;
  /** Nombre y modos de juego de cada hechizo (para elegirlos en la selección). */
  spellInfo: Record<number, SpellInfo>;
}

export interface SpellInfo {
  name: string;
  /** CLASSIC, ARAM, URF… */
  modes: string[];
}

let loading: Promise<StaticData> | null = null;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Data Dragon respondió ${res.status}`);
  return res.json() as Promise<T>;
}

async function load(): Promise<StaticData> {
  const [version] = await getJson<string[]>(`${DDRAGON}/api/versions.json`);
  const [champs, spells] = await Promise.all([
    getJson<{ data: Record<string, { id: string; key: string; name: string }> }>(
      `${DDRAGON}/cdn/${version}/data/${LOCALE}/champion.json`,
    ),
    getJson<{ data: Record<string, { key: string; name: string; modes: string[]; image: { full: string } }> }>(
      `${DDRAGON}/cdn/${version}/data/${LOCALE}/summoner.json`,
    ),
  ]);
  return {
    version,
    champions: Object.fromEntries(Object.values(champs.data).map((c) => [Number(c.key), { id: c.id, name: c.name }])),
    spells: Object.fromEntries(Object.values(spells.data).map((s) => [Number(s.key), s.image.full])),
    spellInfo: Object.fromEntries(Object.values(spells.data).map((s) => [Number(s.key), { name: s.name, modes: s.modes ?? [] }])),
  };
}

export function getStaticData(): Promise<StaticData> {
  if (!loading) {
    loading = load();
    // Si falla (sin internet), el próximo intento vuelve a pedirlo.
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
}

export const img = {
  champion: (v: string, id: string) => `${DDRAGON}/cdn/${v}/img/champion/${id}.png`,
  item: (v: string, id: number) => `${DDRAGON}/cdn/${v}/img/item/${id}.png`,
  spell: (v: string, file: string) => `${DDRAGON}/cdn/${v}/img/spell/${file}`,
  profileIcon: (v: string, id: number) => `${DDRAGON}/cdn/${v}/img/profileicon/${id}.png`,
  splash: (id: string) => `${DDRAGON}/cdn/img/champion/splash/${id}_0.jpg`,
  /** Retrato vertical de un aspecto (num = id del aspecto % 1000). */
  loading: (id: string, num: number) => `${DDRAGON}/cdn/img/champion/loading/${id}_${num}.jpg`,
  rankEmblem: (tier: string) =>
    `${CDRAGON}/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-emblem/emblem-${tier.toLowerCase()}.png`,
  masteryCrest: (level: number) =>
    `${CDRAGON}/plugins/rcp-fe-lol-shared-components/global/default/mastery-${Math.min(Math.max(level, 1), 10)}.png`,
};
