// Touch surface with the gestures of a Mac trackpad.
import type { Input } from "./input";
import { local } from "./orientation";
import { settings } from "./settings";

type Finger = { x: number; y: number; startX: number; startY: number; time: number };

const TAP_MS = 250;
const TAP_SLOP = 10;
const DRAG_GAP_MS = 250;
const HOLD_MS = 450;

export function trackpad(surface: HTMLElement, input: Input) {
	const fingers = new Map<number, Finger>();
	let started = 0;
	let most = 0;
	let travelled = 0;
	let lastTap = 0;
	let dragCandidate = false;
	let dragging = false;
	let holdTimer = 0;
	let mode: "" | "scroll" | "pinch" | "swipe-done" = "";
	let pinchStart = 0;
	let pinchStep = 0;
	let swipe = { x: 0, y: 0 };
	let velocity = { x: 0, y: 0 };
	let lastScroll = 0;
	let momentum = 0;

	const stopMomentum = () => {
		cancelAnimationFrame(momentum);
		momentum = 0;
	};

	const spread = () => {
		const [a, b] = [...fingers.values()];
		return Math.hypot(a.x - b.x, a.y - b.y);
	};

	const endDrag = () => {
		if (!dragging) return;
		dragging = false;
		input.button(0, false);
		surface.classList.remove("dragging");
	};

	const startDrag = () => {
		dragging = true;
		input.button(0, true, true);
		surface.classList.add("dragging");
	};

	surface.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		try {
			surface.setPointerCapture(e.pointerId);
		} catch {
			// synthetic pointer
		}
		stopMomentum();
		const now = performance.now();
		fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, time: now });
		clearTimeout(holdTimer);
		if (fingers.size === 1) {
			started = now;
			most = 1;
			travelled = 0;
			mode = "";
			swipe = { x: 0, y: 0 };
			velocity = { x: 0, y: 0 };
			dragCandidate = settings.tapToClick && now - lastTap < DRAG_GAP_MS;
			// press and hold starts a drag
			holdTimer = window.setTimeout(() => {
				if (fingers.size === 1 && most === 1 && travelled < TAP_SLOP) startDrag();
			}, HOLD_MS);
		} else {
			most = Math.max(most, fingers.size);
			if (fingers.size === 2) {
				pinchStart = spread();
				pinchStep = 0;
			}
		}
	});

	surface.addEventListener("pointermove", (e) => {
		const finger = fingers.get(e.pointerId);
		if (!finger) return;
		const now = performance.now();
		const [dx, dy] = local(e.clientX - finger.x, e.clientY - finger.y);
		const dt = Math.max(8, now - finger.time);
		finger.x = e.clientX;
		finger.y = e.clientY;
		finger.time = now;
		travelled = Math.max(travelled, Math.hypot(finger.x - finger.startX, finger.y - finger.startY));

		if (most === 1) {
			if (dragCandidate && !dragging && travelled >= TAP_SLOP / 2) startDrag();
			// pointer acceleration: precise when slow, far when fast
			const speed = Math.hypot(dx, dy) / dt;
			const gain = settings.pointer * (0.6 + Math.min(speed, 2.5) * 1.1);
			input.moveBy(dx * gain, dy * gain);
		} else if (most === 2 && fingers.size === 2) {
			const distance = spread();
			if (!mode) {
				if (Math.abs(distance - pinchStart) > 40 && travelled > 15) mode = "pinch";
				else if (travelled > 6 && Math.abs(distance - pinchStart) < 25) mode = "scroll";
			}
			if (mode === "pinch") {
				const step = Math.trunc((distance - pinchStart) / 45);
				while (step > pinchStep) (pinchStep++, input.action("zoomIn"));
				while (step < pinchStep) (pinchStep--, input.action("zoomOut"));
			} else if (mode === "scroll") {
				const direction = settings.natural ? 1 : -1;
				// each finger reports separately, so take half of each
				const sx = (dx / 2) * settings.scroll * direction;
				const sy = (dy / 2) * settings.scroll * direction;
				input.scrollBy(sx, sy);
				const weight = 0.35;
				velocity.x = velocity.x * (1 - weight) + (sx * 2 * 16) / dt * weight;
				velocity.y = velocity.y * (1 - weight) + (sy * 2 * 16) / dt * weight;
				lastScroll = now;
			}
		} else if (most >= 3 && fingers.size >= 3 && mode !== "swipe-done") {
			swipe.x += dx / 3;
			swipe.y += dy / 3;
			if (Math.abs(swipe.x) > 60 || Math.abs(swipe.y) > 60) {
				mode = "swipe-done";
				if (Math.abs(swipe.x) > Math.abs(swipe.y)) input.action(swipe.x < 0 ? "spaceRight" : "spaceLeft");
				else input.action(swipe.y < 0 ? "missionControl" : "appWindows");
			}
		}
	});

	const release = (e: PointerEvent, cancelled: boolean) => {
		if (!fingers.delete(e.pointerId)) return;
		if (fingers.size) return;
		clearTimeout(holdTimer);
		const now = performance.now();
		const tap = !cancelled && now - started < TAP_MS && travelled < TAP_SLOP;
		if (dragging) {
			endDrag();
			lastTap = 0;
		} else if (tap && settings.tapToClick) {
			input.click(most === 1 ? 0 : most === 2 ? 1 : 2);
			lastTap = most === 1 ? now : 0;
		} else if (mode === "scroll" && !cancelled && now - lastScroll < 60) {
			let { x, y } = velocity;
			const coast = () => {
				if (Math.hypot(x, y) < 0.8) return;
				input.scrollBy(x, y);
				x *= 0.94;
				y *= 0.94;
				momentum = requestAnimationFrame(coast);
			};
			if (Math.hypot(x, y) > 4) coast();
		}
	};
	surface.addEventListener("pointerup", (e) => release(e, false));
	surface.addEventListener("pointercancel", (e) => release(e, true));

	return () => {
		stopMomentum();
		clearTimeout(holdTimer);
		fingers.clear();
		endDrag();
	};
}
