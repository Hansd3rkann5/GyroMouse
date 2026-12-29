// Uses the native iOS keyboard. The text field is diffed on every change, which also covers
// autocorrect, swipe typing, dictation and emoji.
import type { Input } from "./input";

const PAD = "    ";
const segmenter = new Intl.Segmenter();
const graphemes = (s: string) => Array.from(segmenter.segment(s), (x) => x.segment);

export function keyboard(field: HTMLTextAreaElement, input: Input, mods: () => string[], used: () => void) {
	let previous = graphemes(PAD);
	let composing = false;

	const reset = () => {
		field.value = PAD;
		field.setSelectionRange(PAD.length, PAD.length);
		previous = graphemes(PAD);
	};

	const sync = () => {
		const next = graphemes(field.value);
		let same = 0;
		while (same < previous.length && same < next.length && previous[same] === next[same]) same++;
		const removed = previous.length - same;
		const added = next.slice(same).join("");
		previous = next;

		const active = mods();
		if (active.length && added && !removed && graphemes(added).length === 1) {
			// ⌘C and friends
			input.key(added === " " ? "space" : added === "\n" ? "enter" : added.toLowerCase(), active);
			used();
			reset();
			return;
		}
		for (let i = 0; i < removed; i++) input.key("backspace", active);
		if (added) input.text(added);

		if (!composing && (field.value.length < 2 || field.value.length > 200)) reset();
	};

	field.addEventListener("compositionstart", () => (composing = true));
	field.addEventListener("compositionend", () => {
		composing = false;
		sync();
	});
	field.addEventListener("input", sync);
	field.addEventListener("focus", reset);
	// keep the caret at the end, otherwise the diff would delete the wrong characters on the Mac
	field.addEventListener("pointerup", () => field.setSelectionRange(field.value.length, field.value.length));
	reset();
}
