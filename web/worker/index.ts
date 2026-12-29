// Relay: pairs one Mac ("host") with its phones ("client") per room.
// It only ever sees end-to-end encrypted frames; the key never reaches it.
import { DurableObject } from "cloudflare:workers";

const MAX_CLIENTS = 8;
const MAX_FRAME = 128 * 1024;

type Attachment = { role: "host" | "client"; id: number; replaced?: boolean };

type Env = Record<string, never>;

export class Room extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
	}

	async fetch(request: Request): Promise<Response> {
		const role = new URL(request.url).searchParams.get("role") === "host" ? "host" : "client";
		if (role === "client" && this.ctx.getWebSockets("client").length >= MAX_CLIENTS) {
			return new Response("Too many clients", { status: 429 });
		}
		const { 0: client, 1: server } = new WebSocketPair();

		if (role === "host") {
			for (const old of this.ctx.getWebSockets("host")) {
				old.serializeAttachment({ ...(old.deserializeAttachment() as Attachment), replaced: true });
				close(old, 4001, "replaced");
			}
			this.ctx.acceptWebSocket(server, ["host"]);
			server.serializeAttachment({ role, id: 0 } satisfies Attachment);
			for (const peer of this.ctx.getWebSockets("client")) {
				send(server, JSON.stringify({ t: "join", id: (peer.deserializeAttachment() as Attachment).id }));
				send(peer, JSON.stringify({ t: "host", online: true }));
			}
		} else {
			const id = crypto.getRandomValues(new Uint32Array(1))[0];
			this.ctx.acceptWebSocket(server, ["client", `c:${id}`]);
			server.serializeAttachment({ role, id } satisfies Attachment);
			const host = this.host();
			if (host) send(host, JSON.stringify({ t: "join", id }));
			send(server, JSON.stringify({ t: "host", online: !!host }));
		}
		return new Response(null, { status: 101, webSocket: client });
	}

	async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string) {
		if (typeof message === "string") return;
		if (message.byteLength > MAX_FRAME) return close(ws, 1009, "too big");
		const from = ws.deserializeAttachment() as Attachment;

		if (from.role === "client") {
			const host = this.host();
			if (!host) return;
			const out = new Uint8Array(4 + message.byteLength);
			new DataView(out.buffer).setUint32(0, from.id);
			out.set(new Uint8Array(message), 4);
			send(host, out);
		} else if (message.byteLength > 4 && !from.replaced) {
			const id = new DataView(message).getUint32(0);
			for (const peer of this.ctx.getWebSockets(`c:${id}`)) send(peer, message.slice(4));
		}
	}

	async webSocketClose(ws: WebSocket, code: number) {
		close(ws, code === 1005 || code === 1006 ? 1000 : code, "bye");
		this.gone(ws);
	}

	async webSocketError(ws: WebSocket) {
		this.gone(ws);
	}

	private gone(ws: WebSocket) {
		const who = ws.deserializeAttachment() as Attachment;
		if (who.role === "client") {
			const host = this.host();
			if (host) send(host, JSON.stringify({ t: "leave", id: who.id }));
		} else if (!who.replaced && !this.host(ws)) {
			for (const peer of this.ctx.getWebSockets("client")) send(peer, JSON.stringify({ t: "host", online: false }));
		}
	}

	private host(except?: WebSocket): WebSocket | undefined {
		return this.ctx
			.getWebSockets("host")
			.find((ws) => ws !== except && ws.readyState === WebSocket.OPEN && !(ws.deserializeAttachment() as Attachment).replaced);
	}
}

function send(ws: WebSocket, data: string | ArrayBuffer | Uint8Array) {
	try {
		ws.send(data);
	} catch {
		// socket already gone
	}
}

function close(ws: WebSocket, code: number, reason: string) {
	try {
		ws.close(code, reason);
	} catch {
		// already closed
	}
}

export default {
	async fetch(request: Request, _env: Env, ctx: ExecutionContext): Promise<Response> {
		const match = new URL(request.url).pathname.match(/^\/ws\/([0-9a-f]{32})$/);
		if (!match) return new Response("Not found", { status: 404 });
		if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
			return new Response("Expected WebSocket", { status: 426 });
		}
		// ctx.exports instead of a binding, so the Worker can be deployed under any name
		const rooms = (ctx as unknown as { exports: { Room: DurableObjectNamespace<Room> } }).exports.Room;
		return rooms.get(rooms.idFromName(match[1])).fetch(request);
	},
} satisfies ExportedHandler<Env>;
