export const defaults = {
	pointer: 1.6,
	scroll: 1.4,
	gyro: 22,
	natural: true,
	tapToClick: true,
};

export type Settings = typeof defaults;

export const store = {
	get(name: string) {
		try {
			return localStorage.getItem(name);
		} catch {
			return null;
		}
	},
	set(name: string, value: string | null) {
		try {
			if (value === null) localStorage.removeItem(name);
			else localStorage.setItem(name, value);
		} catch {
			// private mode: nothing to persist
		}
	},
};

export const settings: Settings = { ...defaults, ...JSON.parse(store.get("settings") ?? "{}") };

export function saveSettings() {
	store.set("settings", JSON.stringify(settings));
}
