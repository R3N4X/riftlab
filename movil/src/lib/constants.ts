/** Copia de lo necesario de src/lib/constants.ts de la app de escritorio. */

export const PLATFORMS = {
  la1: { label: "LAN", region: "americas" },
  la2: { label: "LAS", region: "americas" },
  na1: { label: "NA", region: "americas" },
  br1: { label: "BR", region: "americas" },
  euw1: { label: "EUW", region: "europe" },
  eun1: { label: "EUNE", region: "europe" },
  tr1: { label: "TR", region: "europe" },
  ru: { label: "RU", region: "europe" },
  me1: { label: "ME", region: "europe" },
  kr: { label: "KR", region: "asia" },
  jp1: { label: "JP", region: "asia" },
  oc1: { label: "OCE", region: "sea" },
  sg2: { label: "SEA", region: "sea" },
  tw2: { label: "TW", region: "sea" },
  vn2: { label: "VN", region: "sea" },
} as const;
export type Platform = keyof typeof PLATFORMS;
export const DEFAULT_PLATFORM: Platform = "la2";

export function isPlatform(value: unknown): value is Platform {
  return typeof value === "string" && value in PLATFORMS;
}

export const TIER_LABEL: Record<string, string> = {
  IRON: "Hierro",
  BRONZE: "Bronce",
  SILVER: "Plata",
  GOLD: "Oro",
  PLATINUM: "Platino",
  EMERALD: "Esmeralda",
  DIAMOND: "Diamante",
  MASTER: "Maestro",
  GRANDMASTER: "Gran Maestro",
  CHALLENGER: "Retador",
};

/** Maestro o más no tiene divisiones. */
export const isApex = (tier: string) => ["MASTER", "GRANDMASTER", "CHALLENGER"].includes(tier);

export const rankLabel = (tier: string, division?: string) =>
  `${TIER_LABEL[tier] ?? tier}${division && !isApex(tier) ? ` ${division}` : ""}`;

export const QUEUES: Record<number, string> = {
  0: "Personalizada",
  400: "Normal (Reclutamiento)",
  420: "Clasificatoria Solo/Dúo",
  430: "Normal (Ciega)",
  440: "Clasificatoria Flexible",
  450: "ARAM",
  480: "Partida rápida",
  490: "Partida rápida",
  700: "Clash",
  720: "ARAM Clash",
  830: "Coop vs IA",
  840: "Coop vs IA",
  850: "Coop vs IA",
  870: "Coop vs IA",
  880: "Coop vs IA",
  890: "Coop vs IA",
  900: "ARURF",
  1020: "Uno para todos",
  1300: "Nexus Blitz",
  1700: "Arena",
  1710: "Arena",
  1900: "URF",
  2300: "Brawl",
  2400: "ARAM: Caos",
};

export const GAME_MODE_LABEL: Record<string, string> = {
  CLASSIC: "Grieta del Invocador",
  ARAM: "ARAM",
  CHERRY: "Arena",
  KIWI: "ARAM: Caos",
  URF: "URF",
  ONEFORALL: "Uno para todos",
};

export const modeName = (queueId: number, gameMode: string) => QUEUES[queueId] ?? GAME_MODE_LABEL[gameMode] ?? gameMode;

export const ROLE_LABEL: Record<string, string> = {
  TOP: "Superior",
  JUNGLE: "Jungla",
  MIDDLE: "Central",
  BOTTOM: "Tirador",
  UTILITY: "Soporte",
};

/** Aviso legal que exigen las políticas de Riot. */
export const LEGAL_NOTICE_ES =
  "RiftLab no está respaldado por Riot Games y no refleja las opiniones de Riot Games ni de nadie involucrado oficialmente en la producción o gestión de sus propiedades. Riot Games y todas las propiedades asociadas son marcas comerciales o marcas registradas de Riot Games, Inc.";
