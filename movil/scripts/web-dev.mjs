/**
 * Abre la versión web para probar en el navegador, pasando por el puente local (scripts/proxy-web.mjs).
 * Con --control-local, el control del PC usa el intermediario local (wrangler dev en el puerto 8787);
 * si no, el de verdad (el navegador puede abrir WebSockets a otro dominio sin CORS).
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const envFile = (() => {
  try {
    return readFileSync(join(here, "..", ".env.local"), "utf8");
  } catch {
    return "";
  }
})();
const realUrl = envFile.match(/^EXPO_PUBLIC_RIFTLAB_PROXY_URL=(.*)$/m)?.[1]?.trim() ?? "";
const controlUrl = process.argv.includes("--control-local") ? "http://localhost:8787" : realUrl;

const child = spawn("npx", ["expo", "start", "--web", "--port", "8081"], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, EXPO_PUBLIC_RIFTLAB_PROXY_URL: "http://localhost:8788", EXPO_PUBLIC_RIFTLAB_CONTROL_URL: controlUrl },
});
child.on("exit", (code) => process.exit(code ?? 0));
