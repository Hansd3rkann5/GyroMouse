// End-to-end encrypted connection to the Mac through the relay.
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const SALT = encoder.encode("gyromouse-v1");

export type LinkState = "connecting" | "waiting" | "online";
export type App = { id: number; name: string };
export type HostMessage = {
	t: string;
	name?: string;
	trusted?: boolean;
	paused?: boolean;
	ts?: number;
	apps?: App[];
	front?: number;
	id?: number;
	png?: string;
};
export type Command = Record<string, unknown> & { t: string };

export function parseKey(text: string): Uint8Array<ArrayBuffer> | null {
	const match = text.trim().match(/(?:[#?&]k=|^)([A-Za-z0-9_-]{43})(?:$|&)/);
	if (!match) return null;
	const bin = atob(match[1].replace(/-/g, "+").replace(/_/g, "/") + "=");
	return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function derive(secret: CryptoKey, salt: BufferSource, info: string, bytes: number) {
	return crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: encoder.encode(info) }, secret, bytes * 8);
}

export class Link {
	private ws: WebSocket | null = null;
	private secret!: CryptoKey;
	private room = "";
	private sendKey: CryptoKey | null = null;
	private recvKey: CryptoKey | null = null;
	private clientNonce = new Uint8Array(16);
	private sendCounter = 0n;
	private recvCounter = -1n;
	private sendChain: Promise<void> = Promise.resolve();
	private recvChain: Promise<void> = Promise.resolve();
	private retry = 0;
	private retryTimer = 0;
	private lastSeen = 0;
	private heartbeat = 0;
	private stopped = false;

	state: LinkState = "connecting";
	latency: number | null = null;

	constructor(
		private readonly onChange: () => void,
		private readonly onMessage: (m: HostMessage) => void,
	) {}

	async start(key: Uint8Array<ArrayBuffer>) {
		this.stopped = false;
		this.secret = await crypto.subtle.importKey("raw", key, "HKDF", false, ["deriveBits"]);
		const room = new Uint8Array(await derive(this.secret, SALT, "room", 16));
		this.room = Array.from(room, (b) => b.toString(16).padStart(2, "0")).join("");
		this.connect();
		clearInterval(this.heartbeat);
		this.heartbeat = window.setInterval(() => this.beat(), 2000);
	}

	stop() {
		this.stopped = true;
		clearInterval(this.heartbeat);
		clearTimeout(this.retryTimer);
		this.drop();
	}

	/** Call when the page becomes visible again: iOS silently kills sockets in the background. */
	wake() {
		if (this.stopped || !this.room) return;
		this.retry = 0;
		this.connect();
	}

	get online() {
		return this.state === "online";
	}

	get backlog() {
		return this.ws?.bufferedAmount ?? 0;
	}

	send(command: Command) {
		const ws = this.ws;
		const key = this.sendKey;
		if (!ws || !key || this.state !== "online") return;
		const counter = this.sendCounter++;
		this.sendChain = this.sendChain.then(async () => {
			const frame = new Uint8Array(await seal(key, counter, encoder.encode(JSON.stringify(command))));
			if (ws.readyState === WebSocket.OPEN) ws.send(frame);
		}).catch(() => {});
	}

	private drop() {
		const ws = this.ws;
		this.ws = null;
		this.sendKey = this.recvKey = null;
		this.latency = null;
		if (ws) {
			ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
			ws.close();
		}
	}

	private connect() {
		clearTimeout(this.retryTimer);
		this.drop();
		this.setState("connecting");
		const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/${this.room}?role=client`;
		const ws = new WebSocket(url);
		ws.binaryType = "arraybuffer";
		this.ws = ws;
		this.lastSeen = Date.now();
		ws.onopen = () => {
			this.retry = 0;
			this.lastSeen = Date.now();
		};
		ws.onmessage = (event) => {
			this.lastSeen = Date.now();
			this.recvChain = this.recvChain.then(() => this.receive(ws, event.data)).catch(() => {});
		};
		ws.onclose = () => this.reconnect();
	}

	private reconnect() {
		this.drop();
		this.setState("connecting");
		if (this.stopped) return;
		this.retryTimer = window.setTimeout(() => this.connect(), Math.min(500 * 2 ** this.retry++, 8000));
	}

	private async receive(ws: WebSocket, data: string | ArrayBuffer) {
		if (ws !== this.ws) return;
		if (typeof data === "string") {
			if (data === "pong") return;
			const control = JSON.parse(data);
			if (control.t !== "host") return;
			this.sendKey = this.recvKey = null;
			this.setState("waiting");
			if (control.online) this.hello();
			return;
		}
		const bytes = new Uint8Array(data);
		if (bytes[0] === 2 && bytes.length === 17) {
			const salt = new Uint8Array(32);
			salt.set(this.clientNonce);
			salt.set(bytes.subarray(1), 16);
			const [c2h, h2c] = await Promise.all(
				["c2h", "h2c"].map(async (info) =>
					crypto.subtle.importKey("raw", await derive(this.secret, salt, info, 32), "AES-GCM", false, ["encrypt", "decrypt"]),
				),
			);
			this.sendKey = c2h;
			this.recvKey = h2c;
			this.sendCounter = 0n;
			this.recvCounter = -1n;
			// "online" only after the Mac proved it holds the key (its welcome decrypts).
			this.state = "online";
			this.send({ t: "hello", name: deviceName() });
			this.state = "waiting";
		} else if (bytes[0] === 3 && bytes.length > 25 && this.recvKey) {
			const counter = new DataView(data).getBigUint64(1);
			if (counter <= this.recvCounter) return;
			const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv(counter) }, this.recvKey, bytes.subarray(9));
			this.recvCounter = counter;
			const message = JSON.parse(decoder.decode(plain)) as HostMessage;
			if (message.t === "q" && message.ts) this.latency = Math.round(performance.now() - message.ts);
			if (message.t === "welcome") this.state = "online";
			this.onMessage(message);
			this.onChange();
		}
	}

	private hello() {
		this.clientNonce = crypto.getRandomValues(new Uint8Array(16));
		const frame = new Uint8Array(17);
		frame[0] = 1;
		frame.set(this.clientNonce, 1);
		this.ws?.send(frame);
	}

	private beat() {
		if (document.hidden || !this.ws) return;
		if (Date.now() - this.lastSeen > 12000) return this.reconnect();
		if (this.ws.readyState !== WebSocket.OPEN) return;
		this.ws.send("ping");
		if (this.online) this.send({ t: "p", ts: performance.now() });
	}

	private setState(state: LinkState) {
		if (this.state === state) return;
		this.state = state;
		this.onChange();
	}
}

function iv(counter: bigint) {
	const out = new Uint8Array(12);
	new DataView(out.buffer).setBigUint64(4, counter);
	return out;
}

async function seal(key: CryptoKey, counter: bigint, plain: Uint8Array<ArrayBuffer>) {
	const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv(counter) }, key, plain);
	const frame = new Uint8Array(9 + cipher.byteLength);
	frame[0] = 3;
	new DataView(frame.buffer).setBigUint64(1, counter);
	frame.set(new Uint8Array(cipher), 9);
	return frame.buffer;
}

function deviceName() {
	const ua = navigator.userAgent;
	return /iPhone/.test(ua) ? "iPhone" : /iPad|Macintosh/.test(ua) && navigator.maxTouchPoints > 1 ? "iPad" : /Android/.test(ua) ? "Android" : "Browser";
}
