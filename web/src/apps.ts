// The row of open Mac apps: tap an icon to switch to it.
import type { HostMessage } from "./link";

export function appStrip(strip: HTMLElement, focus: (id: number) => void) {
	const icons = new Map<number, string>();
	const buttons = new Map<number, HTMLButtonElement>();

	const create = (id: number) => {
		const button = document.createElement("button");
		button.append(document.createElement("img"), document.createElement("span"));
		button.addEventListener("click", () => focus(id));
		buttons.set(id, button);
		return button;
	};

	return {
		get empty() {
			return buttons.size === 0;
		},
		receive(message: HostMessage) {
			if (message.t === "icon" && message.id !== undefined && message.png) {
				icons.set(message.id, `data:image/png;base64,${message.png}`);
			}
			if (message.t !== "apps" || !message.apps) return;
			const open = new Set(message.apps.map((app) => app.id));
			for (const [id, button] of buttons) {
				if (open.has(id)) continue;
				button.remove();
				buttons.delete(id);
			}
			message.apps.forEach((app, index) => {
				const button = buttons.get(app.id) ?? create(app.id);
				const [image, label] = [button.querySelector("img")!, button.querySelector("span")!];
				const icon = icons.get(app.id);
				if (icon && image.src !== icon) image.src = icon;
				image.alt = "";
				label.textContent = app.name;
				button.classList.toggle("on", app.id === message.front);
				// only move what changed, so the scroll position stays put
				if (strip.children[index] !== button) strip.insertBefore(button, strip.children[index] ?? null);
			});
		},
	};
}
