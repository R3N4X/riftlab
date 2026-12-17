/** "32:05" a partir de segundos. */
export function duration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** "hace 3 h", "hace 2 días"... */
export function timeAgo(ms: number): string {
  const min = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  if (d < 30) return d === 1 ? "hace 1 día" : `hace ${d} días`;
  const mo = Math.round(d / 30);
  return mo === 1 ? "hace 1 mes" : `hace ${mo} meses`;
}

export function kda(k: number, d: number, a: number): string {
  return d === 0 ? "Perfecto" : ((k + a) / d).toFixed(2);
}

/** 1234567 → "1,2 M"; 45300 → "45,3 mil". */
export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(".", ",")} M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1).replace(".", ",")} mil`;
  return n.toLocaleString("es-CL");
}

export const percent = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0);
