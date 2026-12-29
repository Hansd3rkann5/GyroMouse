// iOS gives web pages no orientation lock. When the phone is turned we counter-rotate the app,
// so it stays in portrait relative to the device, and map finger movement to match.
let turn: -1 | 0 | 1 = 0;

/** Recomputes the rotation; while typing we follow iOS, because its keyboard rotates regardless. */
export function orient(app: HTMLElement, typing: boolean) {
	const angle = (window as { orientation?: number }).orientation ?? 0;
	turn = typing ? 0 : angle === 90 ? -1 : angle === -90 ? 1 : 0;
	app.classList.toggle("turned-left", turn === -1);
	app.classList.toggle("turned-right", turn === 1);
}

/** A movement on screen, expressed in the app's own coordinates. */
export function local(x: number, y: number): [number, number] {
	return turn === -1 ? [-y, x] : turn === 1 ? [y, -x] : [x, y];
}
