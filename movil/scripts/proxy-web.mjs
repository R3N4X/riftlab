/**
 * Solo para probar la app en el navegador (npx expo start --web): el intermediario no responde a
 * navegadores (CORS), así que este puente local reenvía las consultas y agrega los encabezados.
 * En el iPhone no se usa. Lee la dirección del intermediario de movil/.env.local.
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const env = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
const target = env.match(/^EXPO_PUBLIC_RIFTLAB_PROXY_URL=(.+)$/m)?.[1]?.trim().replace(/\/+$/, "");
if (!target) throw new Error("Falta EXPO_PUBLIC_RIFTLAB_PROXY_URL en movil/.env.local");
const PORT = Number(process.env.PORT ?? 8788);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "X-RiftLab-Code",
  "Access-Control-Expose-Headers": "Retry-After, X-RiftLab-Proxy",
};

createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, cors).end();
    return;
  }
  try {
    const r = await fetch(target + req.url, { headers: { "X-RiftLab-Code": String(req.headers["x-riftlab-code"] ?? "") } });
    const headers = { ...cors, "Content-Type": r.headers.get("content-type") ?? "application/json" };
    for (const h of ["retry-after", "x-riftlab-proxy"]) if (r.headers.get(h)) headers[h] = r.headers.get(h);
    res.writeHead(r.status, headers).end(Buffer.from(await r.arrayBuffer()));
  } catch {
    res.writeHead(502, cors).end();
  }
}).listen(PORT, () => console.log(`Puente para la versión web en http://localhost:${PORT}`));
