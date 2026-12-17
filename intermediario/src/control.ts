/**
 * Sala de control: une RiftLab de escritorio con la app del iPhone del mismo jugador para manejar la
 * cola y la selección de campeones desde el celular.
 *
 * Cada PC tiene una llave secreta (se pasa al iPhone con el código QR de Ajustes). La sala se elige
 * por el SHA-256 de esa llave, así que la llave nunca viaja en la dirección: va en el primer mensaje
 * ("hello"), junto con el código del grupo, y la sala la compara con su nombre.
 *
 * La sala no guarda nada: solo reenvía. El PC manda el estado y los resultados; el celular manda
 * órdenes. El PC decide qué órdenes acepta (ver desktop/control.ts).
 */
import { DurableObject } from "cloudflare:workers";

interface Env {
  GROUP_CODE: string;
}

type Role = "pc" | "phone";

interface Attachment {
  room: string;
  ok: boolean;
  role?: Role;
}

const MAX_MESSAGE = 256 * 1024;

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class ControlRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Los "ping" de los clientes se contestan sin despertar la sala.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request: Request): Promise<Response> {
    const room = request.headers.get("X-RiftLab-Room") ?? "";
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ room, ok: false } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  private sockets(role: Role, except?: WebSocket): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => {
      if (ws === except) return false;
      const a = ws.deserializeAttachment() as Attachment | null;
      return a?.ok && a.role === role;
    });
  }

  private static send(ws: WebSocket, msg: unknown) {
    try {
      ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
    } catch {
      // el socket ya se cerró
    }
  }

  /** Avisa al celular si el PC está conectado, y al PC cuántos celulares miran. */
  private presence(except?: WebSocket) {
    const pcs = this.sockets("pc", except);
    const phones = this.sockets("phone", except);
    for (const ws of phones) ControlRoom.send(ws, { type: "presence", pc: pcs.length > 0 });
    for (const ws of pcs) ControlRoom.send(ws, { type: "presence", phones: phones.length });
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data !== "string" || data.length > MAX_MESSAGE) return ws.close(1009, "Mensaje no válido.");
    let msg: { type?: string; [k: string]: unknown };
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    const att = ws.deserializeAttachment() as Attachment;

    if (!att.ok) {
      if (msg.type !== "hello") return ws.close(4001, "Falta presentarse.");
      if (!this.env.GROUP_CODE || msg.code !== this.env.GROUP_CODE) return ws.close(4003, "Código del grupo inválido.");
      if (typeof msg.key !== "string" || (await sha256(msg.key)) !== att.room) return ws.close(4003, "Llave inválida.");
      const role: Role = msg.role === "pc" ? "pc" : "phone";
      // Un solo PC por sala: el nuevo reemplaza al anterior (por ejemplo, tras reiniciar RiftLab).
      if (role === "pc") for (const old of this.sockets("pc")) old.close(4000, "Otra sesión de RiftLab tomó el control.");
      ws.serializeAttachment({ ...att, ok: true, role } satisfies Attachment);
      ControlRoom.send(ws, { type: "welcome" });
      this.presence();
      // Un celular recién llegado necesita el estado actual.
      if (role === "phone") for (const pc of this.sockets("pc")) ControlRoom.send(pc, { type: "want-state" });
      return;
    }

    if (att.role === "pc") {
      if (msg.type === "state" || msg.type === "result") for (const phone of this.sockets("phone")) ControlRoom.send(phone, data);
      return;
    }

    if (msg.type === "cmd") {
      const pcs = this.sockets("pc");
      if (!pcs.length) return ControlRoom.send(ws, { type: "result", id: msg.id, ok: false, message: "RiftLab no está abierto en el PC." });
      for (const pc of pcs) ControlRoom.send(pc, data);
    }
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, "Cerrado.");
    } catch {
      // ya estaba cerrado
    }
    this.presence(ws);
  }

  async webSocketError(ws: WebSocket) {
    this.presence(ws);
  }
}
