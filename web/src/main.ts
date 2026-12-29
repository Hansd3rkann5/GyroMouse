import { appStrip } from "./apps";
import { touchGlow } from "./glow";
import { Gyro } from "./gyro";
import { Input } from "./input";
import { keyboard } from "./keyboard";
import { Link, parseKey, type HostMessage } from "./link";
import { local, orient } from "./orientation";
import { saveSettings, settings, store, type Settings } from "./settings";
import { trackpad } from "./trackpad";

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const $$ = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));

let mac: HostMessage = { t: "" };
let tab = "touch";
const link = new Link(render, (message) => {
	if (message.t === "welcome" || message.t === "status") mac = { ...mac, ...message };
	apps.receive(message);
});
const apps = appStrip($("#apps"), (id) => {
	gyro.freeze();
	link.send({ t: "focus", id });
});
const input = new Input(link);
const gyro = new Gyro(input);
const resetTrackpad = trackpad($("#surface"), input);

function render() {
	$("#dot").classList.toggle("online", link.online);
	$("#status").textContent = link.online
		? (mac.name ?? "Mac")
		: link.state === "waiting"
			? "Warte auf den Mac…"
			: "Verbinde…";
	$("#latency").textContent = link.online && link.latency !== null ? `${link.latency} ms` : "";
	const banner = $("#banner");
	const warning = !link.online
		? ""
		: mac.paused
			? "Die Steuerung ist am Mac pausiert."
			: mac.trusted === false
				? "Am Mac fehlt die Freigabe unter Systemeinstellungen → Datenschutz & Sicherheit → Bedienungshilfen."
				: "";
	banner.textContent = warning;
	banner.hidden = !warning;
	showApps();}

function showApps() {
	$("#apps").hidden = !link.online || apps.empty || tab === "remote";
}

// ---- pairing

function start() {
	const fromUrl = parseKey(location.hash);
	// the link stays in the address bar so "add to home screen" keeps the pairing
	if (fromUrl) store.set("key", location.hash.slice(3));
	const key = fromUrl ?? parseKey(store.get("key") ?? "");
	$("#pair").hidden = !!key;
	$("#main").hidden = !key;
	if (key) void link.start(key);
}

$("#pairForm").addEventListener("submit", (e) => {
	e.preventDefault();
	const text = $<HTMLInputElement>("#pairInput").value;
	const valid = !!parseKey(text);
	$("#pairError").hidden = valid;
	if (!valid) return;
	const value = text.trim().replace(/^.*[#?&]k=/, "");
	store.set("key", value);
	history.replaceState(null, "", `#k=${value}`);
	start();
});

$("#unpair").addEventListener("click", () => {
	store.set("key", null);
	history.replaceState(null, "", location.pathname);
	link.stop();
	$<HTMLDialogElement>("#sheet").close();
	$<HTMLInputElement>("#pairInput").value = "";
	start();
});

window.addEventListener("hashchange", () => {
	if (!parseKey(location.hash)) return;
	link.stop();
	start();
});

// ---- tabs

function releaseEverything() {
	resetTrackpad();
	gyro.active = false;
	setAirLock(false);
	$("#airPad").classList.remove("active");
	$$("footer .click").forEach((b) => b.classList.remove("pressed"));
	input.releaseAll();
}

$$("#tabs button").forEach((button) =>
	button.addEventListener("click", async () => {
		releaseEverything();
		tab = button.dataset.tab!;
		$$("#tabs button").forEach((other) => other.classList.toggle("on", other === button));
		$$("[data-panel]").forEach((panel) => (panel.hidden = panel.dataset.panel !== tab));
		$("#airLock").hidden = tab !== "air";
		showApps();
		if (tab === "air") await enableGyro();
	}),
);

// ---- air mouse

let airLocked = false;

function setAirLock(on: boolean) {
	airLocked = on;
	gyro.active = on;
	$("#airLock").setAttribute("aria-checked", String(on));
}

async function enableGyro() {
	const result = await gyro.enable();
	$("#airHint").textContent =
		result === "ok"
			? "Halten zum Zeigen · Tippen zum Klicken"
			: result === "denied"
				? "Zugriff auf Bewegungssensoren abgelehnt. Tippe hier, um erneut zu fragen. Sonst Safari ganz schließen und neu öffnen."
				: "Dieses Gerät hat keine Bewegungssensoren.";
	return result === "ok";
}

let airDown = 0;
$("#airPad").addEventListener("pointerdown", (e) => {
	e.preventDefault();
	airDown = performance.now();
	$("#airPad").classList.add("active");
	gyro.freeze(120);
	gyro.active = true;
});
const airUp = (cancelled: boolean) => async () => {
	if (!airDown) return;
	const tap = !cancelled && performance.now() - airDown < 200;
	airDown = 0;
	$("#airPad").classList.remove("active");
	gyro.active = airLocked;
	// the permission prompt is only allowed from a finished tap
	if (!(await enableGyro())) return;
	if (tap && settings.tapToClick) input.click(0);
};
$("#airPad").addEventListener("pointerup", airUp(false));
$("#airPad").addEventListener("pointercancel", airUp(true));
$("#airLock").addEventListener("click", async () => {
	if (await enableGyro()) setAirLock(!airLocked);
});

$$(".scroller").forEach((strip) => {
	let at: { x: number; y: number } | null = null;
	strip.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		try {
			strip.setPointerCapture(e.pointerId);
		} catch {
			// synthetic pointer
		}
		at = { x: e.clientX, y: e.clientY };
	});
	strip.addEventListener("pointermove", (e) => {
		if (!at) return;
		const [, dy] = local(e.clientX - at.x, e.clientY - at.y);
		input.scrollBy(0, dy * settings.scroll * 2 * (settings.natural ? 1 : -1));
		gyro.freeze();
		at = { x: e.clientX, y: e.clientY };
	});
	for (const type of ["pointerup", "pointercancel"]) strip.addEventListener(type, () => (at = null));
});

// ---- swipe strips: the three-finger gestures with a single finger

$$(".swipe").forEach((strip) => {
	let start: { x: number; y: number } | null = null;
	const end = () => {
		start = null;
		strip.classList.remove("active");
	};
	strip.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		try {
			strip.setPointerCapture(e.pointerId);
		} catch {
			// synthetic pointer
		}
		start = { x: e.clientX, y: e.clientY };
		strip.classList.add("active");
		gyro.freeze();
	});
	strip.addEventListener("pointermove", (e) => {
		if (!start) return;
		gyro.freeze();
		const [x, y] = local(e.clientX - start.x, e.clientY - start.y);
		// the strip is flat, so vertical swipes need less travel; one action per touch
		if (Math.abs(x) > 60 && Math.abs(x) > Math.abs(y)) input.action(x < 0 ? "spaceRight" : "spaceLeft");
		else if (Math.abs(y) > 35 && Math.abs(y) > Math.abs(x)) input.action(y < 0 ? "missionControl" : "appWindows");
		else return;
		end();
	});
	strip.addEventListener("pointerup", end);
	strip.addEventListener("pointercancel", end);
});

// ---- click buttons (hold to drag)

$$("footer .click").forEach((button) => {
	const which = Number(button.dataset.button);
	button.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		button.setPointerCapture(e.pointerId);
		button.classList.add("pressed");
		gyro.freeze();
		input.button(which, true);
	});
	const up = () => {
		button.classList.remove("pressed");
		gyro.freeze();
		input.button(which, false);
	};
	button.addEventListener("pointerup", up);
	button.addEventListener("pointercancel", up);
});

// ---- buttons that send keys, actions, media

const mods = new Set<string>();
const clearMods = () => {
	mods.clear();
	$$("[data-mod]").forEach((b) => b.classList.remove("on"));
};

/** Fires on a tap (not on a scroll), repeats while held if asked, and never steals the keyboard's focus. */
function press(button: HTMLElement, fire: () => void, repeat: boolean) {
	let delay = 0;
	let interval = 0;
	let repeated = false;
	const stop = () => {
		clearTimeout(delay);
		clearInterval(interval);
	};
	button.addEventListener("pointerdown", () => {
		repeated = false;
		if (!repeat) return;
		delay = window.setTimeout(() => {
			repeated = true;
			interval = window.setInterval(fire, 60);
		}, 400);
	});
	button.addEventListener("pointerup", stop);
	button.addEventListener("pointercancel", stop);
	button.addEventListener("pointerleave", stop);
	button.addEventListener("click", () => {
		if (!repeated) fire();
		repeated = false;
	});
}

// keeps the iOS keyboard open while tapping helper keys
$("#keys").addEventListener("mousedown", (e) => {
	if (e.target !== $("#field")) e.preventDefault();
});

$$("[data-key]").forEach((button) => {
	const key = button.dataset.key!;
	const repeat = /^(left|right|up|down|backspace|forwarddelete)$/.test(key) && !!button.closest("#keys");
	press(button, () => {
		input.key(key, [...mods]);
		clearMods();
	}, repeat);
});
$$("[data-mod]").forEach((button) =>
	button.addEventListener("click", () => {
		const mod = button.dataset.mod!;
		if (!mods.delete(mod)) mods.add(mod);
		button.classList.toggle("on", mods.has(mod));
	}),
);
$$("[data-action]").forEach((button) => press(button, () => input.action(button.dataset.action!), false));
$$("[data-media]").forEach((button) => {
	const key = button.dataset.media!;
	press(button, () => input.media(key), /vol|bri/.test(key));
});

// ---- keyboard

const field = $<HTMLTextAreaElement>("#field");
keyboard(field, input, () => [...mods], clearMods);

$("#toggleKeys").addEventListener("click", () => {
	const open = !!$("#keys").hidden;
	$("#keys").hidden = !open;
	$("#toggleKeys").classList.toggle("on", open);
	$("#app").classList.toggle("typing", open);
	orient($("#app"), open);
	// focus must happen inside the tap for iOS to show the keyboard
	if (open) field.focus();
	else {
		field.blur();
		clearMods();
	}
});
// tapping the trackpad must not close the keyboard
$("footer").addEventListener("mousedown", (e) => e.preventDefault());

// the iOS keyboard overlays the page; shrink the app to what is visible
const viewport = window.visualViewport;
if (viewport) {
	// follow exactly what is visible, so nothing is cut off even if the page got zoomed
	const fit = () => {
		const style = document.documentElement.style;
		style.setProperty("--width", `${viewport.width}px`);
		style.setProperty("--height", `${viewport.height}px`);
		style.setProperty("--left", `${viewport.offsetLeft}px`);
		style.setProperty("--top", `${viewport.offsetTop}px`);
	};
	viewport.addEventListener("resize", fit);
	viewport.addEventListener("scroll", fit);
	fit();
}

const reorient = () => orient($("#app"), $("#app").classList.contains("typing"));
window.addEventListener("orientationchange", () => {
	releaseEverything();
	reorient();
});
reorient();

// ---- settings

$("#openSettings").addEventListener("click", () => {
	releaseEverything();
	$<HTMLDialogElement>("#sheet").showModal();
});
document.querySelectorAll<HTMLInputElement>("[data-setting]").forEach((control) => {
	const name = control.dataset.setting as keyof Settings;
	const checkbox = control.type === "checkbox";
	if (checkbox) control.checked = settings[name] as boolean;
	else control.value = String(settings[name]);
	control.addEventListener("input", () => {
		Object.assign(settings, { [name]: checkbox ? control.checked : Number(control.value) });
		saveSettings();
	});
});

// ---- lifecycle

let wakeLock: WakeLockSentinel | null = null;
async function keepAwake() {
	if (document.hidden || (wakeLock && !wakeLock.released)) return;
	try {
		wakeLock = (await navigator.wakeLock?.request("screen")) ?? null;
	} catch {
		// low power mode
	}
}
document.addEventListener("pointerup", keepAwake);
document.addEventListener("visibilitychange", () => {
	if (document.hidden) releaseEverything();
	else {
		link.wake();
		void keepAwake();
	}
});
window.addEventListener("online", () => link.wake());
document.addEventListener("contextmenu", (e) => e.preventDefault());
// no pinch-zooming the page itself
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("dblclick", (e) => e.preventDefault());

touchGlow();
start();
render();
