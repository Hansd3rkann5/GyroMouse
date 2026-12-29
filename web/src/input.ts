// Outgoing input: coalesces pointer motion and scroll so a slow network never queues up lag.
import type { Command, Link } from "./link";

export class Input {
	private move = { x: 0, y: 0 };
	private wheel = { x: 0, y: 0 };
	private timer = 0;
	private last = 0;
	private held = new Set<number>();

	constructor(private readonly link: Link) {}

	moveBy(x: number, y: number) {
		this.move.x += x;
		this.move.y += y;
		this.schedule();
	}

	scrollBy(x: number, y: number) {
		this.wheel.x += x;
		this.wheel.y += y;
		this.schedule();
	}

	button(button: number, down: boolean, single = false) {
		if (down === this.held.has(button)) return;
		if (down) this.held.add(button);
		else this.held.delete(button);
		this.command({ t: "b", b: button, d: down ? 1 : 0, single });
	}

	click(button = 0) {
		this.command({ t: "c", b: button });
	}

	key(key: string, mods: string[] = []) {
		this.command({ t: "k", k: key, mods });
	}

	text(text: string) {
		for (let i = 0; i < text.length; ) {
			let end = Math.min(i + 2000, text.length);
			// never split a surrogate pair
			if (end < text.length && text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff) end--;
			this.command({ t: "x", s: text.slice(i, end) });
			i = end;
		}
	}

	media(key: string) {
		this.command({ t: "md", k: key });
	}

	action(name: string) {
		this.command({ t: "a", k: name });
	}

	releaseAll() {
		this.held.clear();
		this.move = { x: 0, y: 0 };
		this.wheel = { x: 0, y: 0 };
		this.link.send({ t: "release" });
	}

	private command(command: Command) {
		this.flush(true);
		this.link.send(command);
	}

	private schedule() {
		if (this.timer) return;
		const wait = Math.max(0, 11 - (performance.now() - this.last));
		this.timer = window.setTimeout(() => this.flush(false), wait);
	}

	private flush(force: boolean) {
		clearTimeout(this.timer);
		this.timer = 0;
		if (!force && this.link.backlog > 2048) return this.schedule();
		this.last = performance.now();
		const round = (v: number) => Math.round(v * 100) / 100;
		if (Math.abs(this.move.x) >= 0.05 || Math.abs(this.move.y) >= 0.05) {
			this.link.send({ t: "m", x: round(this.move.x), y: round(this.move.y) });
			this.move = { x: 0, y: 0 };
		}
		// scroll events are whole pixels; keep the fraction for the next frame
		const x = Math.trunc(this.wheel.x);
		const y = Math.trunc(this.wheel.y);
		if (x || y) {
			this.link.send({ t: "s", x, y });
			this.wheel.x -= x;
			this.wheel.y -= y;
		}
	}
}
