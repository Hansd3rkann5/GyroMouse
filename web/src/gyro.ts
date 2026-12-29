// Air mouse: turns the phone's rotation into pointer movement, independent of how it is rolled or tilted.
import type { Input } from "./input";
import { settings } from "./settings";

type Vec = [number, number, number];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = (a: Vec): Vec | null => {
	const length = Math.hypot(...a);
	return length < 0.2 ? null : [a[0] / length, a[1] / length, a[2] / length];
};

// "Forward" of a remote held in the hand: between the top edge and the back of the phone,
// so it works both flat and upright.
const FORWARD: Vec = [0, Math.SQRT1_2, -Math.SQRT1_2];

type MotionPermission = { requestPermission?: () => Promise<"granted" | "denied"> };

export class Gyro {
	active = false;
	seen = false;
	private listening = false;
	private down: Vec = [0, 0, -1];
	private last = 0;
	private frozenUntil = 0;
	private readonly ios = typeof (globalThis.DeviceMotionEvent as unknown as MotionPermission | undefined)?.requestPermission === "function";

	constructor(private readonly input: Input) {}

	/** Must be called from a tap: iOS only shows the permission prompt then. */
	async enable(): Promise<"ok" | "denied" | "unsupported"> {
		if (!window.DeviceMotionEvent) return "unsupported";
		if (this.listening) return "ok";
		const api = DeviceMotionEvent as unknown as MotionPermission;
		if (api.requestPermission) {
			try {
				if ((await api.requestPermission()) !== "granted") return "denied";
			} catch {
				return "denied";
			}
		}
		window.addEventListener("devicemotion", (e) => this.motion(e));
		this.listening = true;
		return "ok";
	}

	/** Holds the pointer still for a moment so tapping a button does not shake it off target. */
	freeze(ms = 140) {
		this.frozenUntil = performance.now() + ms;
	}

	private motion(e: DeviceMotionEvent) {
		const g = e.accelerationIncludingGravity;
		if (g && g.x !== null && g.y !== null && g.z !== null) {
			// iOS reports gravity pointing down, other platforms report it pointing up
			const sign = this.ios ? 1 : -1;
			const sample = normalize([(sign * g.x) / 9.81, (sign * g.y) / 9.81, (sign * g.z) / 9.81]);
			if (sample) {
				this.down = normalize([
					this.down[0] * 0.9 + sample[0] * 0.1,
					this.down[1] * 0.9 + sample[1] * 0.1,
					this.down[2] * 0.9 + sample[2] * 0.1,
				]) ?? sample;
			}
		}
		const r = e.rotationRate;
		if (!r || r.alpha === null || r.beta === null || r.gamma === null) return;
		this.seen = true;
		const now = performance.now();
		const dt = Math.min((now - this.last) / 1000, 0.05);
		this.last = now;
		if (!this.active || now < this.frozenUntil) return;

		// WebKit: alpha, beta, gamma are the rates around the device's x, y, z axes (deg/s)
		const rate: Vec = [r.alpha, r.beta, r.gamma];
		const right = normalize(cross(this.down, FORWARD)) ?? [1, 0, 0];
		const yaw = dot(rate, this.down);
		const pitch = dot(rate, right);
		const speed = Math.hypot(yaw, pitch);
		if (speed < 0.5) return;
		// damp hand tremor at low speed, accelerate big sweeps
		const gain = settings.gyro * Math.min(1, 0.25 + speed / 12) * (1 + Math.min(speed / 150, 1));
		this.input.moveBy(yaw * gain * dt, -pitch * gain * dt);
	}
}
