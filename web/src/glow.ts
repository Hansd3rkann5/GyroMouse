// A light under the finger: a short burst on buttons, staying and following the finger on surfaces.
import { local } from "./orientation";

export function touchGlow() {
	const held = new Map<number, { target: HTMLElement; glow: HTMLElement; tail: { x: number; y: number } }>();

	const place = (target: HTMLElement, glow: HTMLElement, e: PointerEvent) => {
		const box = target.getBoundingClientRect();
		// relative to the centre, so it also lands correctly while the app is turned
		const [x, y] = local(e.clientX - box.x - box.width / 2, e.clientY - box.y - box.height / 2);
		glow.style.left = `${target.offsetWidth / 2 + x}px`;
		glow.style.top = `${target.offsetHeight / 2 + y}px`;
	};

	// a fading spot every few pixels along the way, so the path reads as one line
	const trail = (target: HTMLElement, from: { x: number; y: number }, to: { x: number; y: number }) => {
		const steps = Math.min(12, Math.floor(Math.hypot(to.x - from.x, to.y - from.y) / 7));
		for (let i = 0; i < steps; i++) {
			const spot = document.createElement("b");
			spot.className = "glow trail";
			spot.style.left = `${from.x + ((to.x - from.x) * i) / steps}px`;
			spot.style.top = `${from.y + ((to.y - from.y) * i) / steps}px`;
			spot.addEventListener("animationend", () => spot.remove());
			target.append(spot);
		}
		return steps > 0;
	};
	const position = (glow: HTMLElement) => ({ x: parseFloat(glow.style.left), y: parseFloat(glow.style.top) });

	const release = (id: number) => {
		held.get(id)?.glow.classList.replace("held", "fade");
		held.delete(id);
	};

	// capture: before any handler on the element can stop the event
	const on = (type: keyof DocumentEventMap, handler: (e: PointerEvent) => void) =>
		document.addEventListener(type, handler as EventListener, true);

	on("pointerdown", (e) => {
		const target = (e.target as Element).closest<HTMLElement>("button, .surface");
		if (!target) return;
		release(e.pointerId);
		const stays = target.classList.contains("surface");
		const glow = document.createElement("b");
		glow.className = `glow ${stays ? "held" : "burst"}`;
		glow.addEventListener("animationend", () => {
			if (!glow.classList.contains("held")) glow.remove();
		});
		place(target, glow, e);
		target.append(glow);
		if (stays) held.set(e.pointerId, { target, glow, tail: position(glow) });
	});
	on("pointermove", (e) => {
		const light = held.get(e.pointerId);
		if (!light) return;
		place(light.target, light.glow, e);
		const now = position(light.glow);
		if (trail(light.target, light.tail, now)) light.tail = now;
	});
	on("pointerup", (e) => release(e.pointerId));
	on("pointercancel", (e) => release(e.pointerId));
	document.addEventListener("visibilitychange", () => [...held.keys()].forEach(release));
}
