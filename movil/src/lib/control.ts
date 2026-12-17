/**
 * Conexión con RiftLab del PC a través de la sala del intermediario (intermediario/src/control.ts).
 *
 * La llave se guarda en el teléfono al escanear el QR de Ajustes en el PC. La sala se elige por el
 * SHA-256 de la llave; la llave y el código del grupo van en el primer mensaje, no en la dirección.
 */
import * as Crypto from "expo-crypto";
import KvStore from "expo-sqlite/kv-store";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import type { RemoteCommand, RemoteView } from "./control-types";

const KEY_STORAGE = "control-llave";

// En el navegador (solo para probar) SQLite necesita encabezados especiales: se usa localStorage.
const Storage =
  Platform.OS === "web"
    ? {
        getItem: async (k: string) => globalThis.localStorage?.getItem(k) ?? null,
        setItem: async (k: string, v: string) => globalThis.localStorage?.setItem(k, v),
        removeItem: async (k: string) => globalThis.localStorage?.removeItem(k),
      }
    : KvStore;
const BASE = (process.env.EXPO_PUBLIC_RIFTLAB_CONTROL_URL ?? process.env.EXPO_PUBLIC_RIFTLAB_PROXY_URL ?? "").replace(/\/+$/, "");
const CODE = process.env.EXPO_PUBLIC_RIFTLAB_PROXY_CODE ?? "";
const COMMAND_TIMEOUT = 10_000;

export interface ActionResult {
  ok: boolean;
  message: string;
}

/** Deja solo letras y números de la llave; null si no tiene la forma de una llave de RiftLab. */
export function normalizeKey(raw: string): string | null {
  const key = raw.toUpperCase().replace(/[^A-Z2-7]/g, "");
  return key.length === 32 ? key : null;
}

const sha256 = (text: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);

/** Tema de ntfy del PC vinculado (el mismo que muestra Ajustes en el PC). */
export async function ntfyTopic(key: string) {
  return `riftlab-${(await sha256(`ntfy:${key}`)).slice(0, 32)}`;
}

export type ControlStatus = "loading" | "unpaired" | "connecting" | "online" | "rejected";

export interface ControlSnapshot {
  status: ControlStatus;
  key: string | null;
  /** RiftLab está abierto y conectado en el PC. */
  pc: boolean;
  view: RemoteView | null;
  /** Cuándo llegó el estado (para descontar los relojes). */
  receivedAt: number;
  message: string | null;
}

type Pending = { resolve: (r: ActionResult) => void; timer: ReturnType<typeof setTimeout> };

class ControlClient {
  private snap: ControlSnapshot = { status: "loading", key: null, pc: false, view: null, receivedAt: 0, message: null };
  private listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private users = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private ping: ReturnType<typeof setInterval> | null = null;
  private backoff = 1000;
  private pending = new Map<string, Pending>();
  private seq = 0;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = () => this.snap;

  private set(patch: Partial<ControlSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const fn of this.listeners) fn();
  }

  /** Lo llama la pantalla de control al abrirse; con nadie mirando, la conexión se cierra. */
  acquire() {
    this.users++;
    if (this.users === 1) void this.start();
    return () => {
      this.users--;
      if (this.users === 0) this.stop();
    };
  }

  private async start() {
    if (this.snap.key === null) {
      const key = await Storage.getItem(KEY_STORAGE).catch(() => null);
      this.set({ key: key ? normalizeKey(key) : null });
    }
    if (!this.snap.key) return this.set({ status: "unpaired" });
    void this.connect();
  }

  private stop() {
    if (this.retry) clearTimeout(this.retry);
    if (this.ping) clearInterval(this.ping);
    this.retry = this.ping = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      ws.close();
    }
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, message: "Se cerró la conexión." });
    }
    this.pending.clear();
  }

  private async connect() {
    const key = this.snap.key;
    if (!key || this.users === 0) return;
    if (!BASE || !CODE) return this.set({ status: "rejected", message: "Esta versión de la app no trae el servidor del grupo." });
    this.set({ status: "connecting" });
    const url = `${BASE.replace(/^http/, "ws")}/control/${await sha256(key)}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: "hello", role: "phone", code: CODE, key }));
    ws.onmessage = (e) => this.onMessage(String(e.data));
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.ping) clearInterval(this.ping);
      if (e.code === 4003) return this.set({ status: "rejected", pc: false, message: e.reason || "El PC no reconoce este código." });
      this.set({ status: "connecting", pc: false });
      this.retry = setTimeout(() => void this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 15_000);
    };
    ws.onerror = () => {
      // onclose reintenta
    };
  }

  private onMessage(raw: string) {
    if (raw === "pong") return;
    let msg: { type?: string; pc?: boolean; view?: RemoteView; id?: string; ok?: boolean; message?: string };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === "welcome") {
      this.backoff = 1000;
      this.set({ status: "online", message: null });
      this.ping = setInterval(() => this.ws?.readyState === WebSocket.OPEN && this.ws.send("ping"), 25_000);
    } else if (msg.type === "presence") {
      this.set({ pc: Boolean(msg.pc), ...(msg.pc ? {} : { view: null }) });
    } else if (msg.type === "state" && msg.view) {
      this.set({ view: msg.view, receivedAt: Date.now(), pc: true });
    } else if (msg.type === "result" && msg.id) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(msg.id);
      p.resolve({ ok: Boolean(msg.ok), message: msg.message ?? "" });
    }
  }

  /** Manda una orden al PC y espera la respuesta. */
  send(cmd: RemoteCommand): Promise<ActionResult> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || this.snap.status !== "online")
      return Promise.resolve({ ok: false, message: "Sin conexión con el PC." });
    const id = `${Date.now()}-${++this.seq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, message: "El PC no respondió a tiempo." });
      }, COMMAND_TIMEOUT);
      this.pending.set(id, { resolve, timer });
      ws.send(JSON.stringify({ type: "cmd", id, cmd }));
    });
  }

  /** Guarda la llave (del QR o pegada) y conecta. */
  async pair(raw: string): Promise<boolean> {
    const key = normalizeKey(raw);
    if (!key) return false;
    await Storage.setItem(KEY_STORAGE, key);
    this.stop();
    this.set({ key, status: "connecting", view: null, pc: false, message: null });
    this.backoff = 1000;
    if (this.users > 0) void this.connect();
    return true;
  }

  async unpair() {
    await Storage.removeItem(KEY_STORAGE);
    this.stop();
    this.set({ key: null, status: "unpaired", view: null, pc: false, message: null });
  }
}

export const control = new ControlClient();

export function useControl(): ControlSnapshot {
  return useSyncExternalStore(control.subscribe, control.getSnapshot, control.getSnapshot);
}
