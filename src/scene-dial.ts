// The Scene dial: one dial for scene, speed and brightness. Tapping a zone of the touch strip picks what
// the dial changes, so it needs no dial press (a Dial Stack uses that itself). Pure (no SDK), so it's testable.
import { snapStep } from "./dials.js";
import { type Lamp } from "./lamp.js";
import { CATEGORIES, clampLevel, sceneByCode, type Scene } from "./scenes.js";

export type Focus = "scene" | "speed" | "bright";
export type SceneDialSettings = { ip?: string; favorites?: number[] };
export type SceneKeySettings = { ip?: string; scene?: number; level?: number; brightness?: number };

/** How long the dial rests on a scene or speed before the lamp is told. */
export const SETTLE_MS = 300;
/** Without input for this long, the dial goes back to choosing scenes. */
export const FOCUS_MS = 5000;
const BRIGHT_STEP = 5;

export type Zone = "category" | "power" | Focus;

/** Which zone of the 200×100 touch strip panel was tapped; matches layouts/scene.json. */
export function zoneAt([x, y]: [number, number]): Zone {
	if (y < 33) return x >= 150 ? "power" : "category";
	if (y < 62) return "scene";
	return x < 67 ? "scene" : x < 134 ? "speed" : "bright";
}

export class SceneControl {
	focus: Focus = "scene";
	settings: SceneDialSettings = {};
	lamp?: Lamp;
	#category?: string;
	#timer?: ReturnType<typeof setTimeout>;

	constructor(
		readonly redraw: () => void,
		readonly timing = { settleMs: SETTLE_MS, focusMs: FOCUS_MS },
	) {}

	/** Favorites first (when there are any), then Govee's own categories. */
	get lists(): { name: string; scenes: Scene[] }[] {
		const picked = this.settings.favorites ?? [];
		const favorites = CATEGORIES.flatMap((c) => c.scenes).filter((s) => picked.includes(s.code));
		return favorites.length ? [{ name: "Favorites", scenes: favorites }, ...CATEGORIES] : CATEGORIES;
	}

	get list() {
		const lists = this.lists;
		return lists.find((l) => l.name === this.#category) ?? lists[0];
	}

	rotate(ticks: number) {
		const lamp = this.lamp;
		if (!lamp || !ticks) return;
		const st = lamp.state;
		const delayMs = this.timing.settleMs;
		if (this.focus === "bright") {
			lamp.setBrightness(Math.max(1, Math.min(100, snapStep(st.brightness, BRIGHT_STEP, ticks))));
		} else if (this.focus === "speed") {
			const scene = sceneByCode(st.scene);
			// As on the other dials, the first turn from another mode only switches mode.
			if (scene?.levels) lamp.setScene(scene.code, { level: clampLevel(scene, lamp.speedOf(scene.code) + (st.mode === "scene" ? ticks : 0)), delayMs });
		} else {
			const { scenes } = this.list;
			const i = scenes.findIndex((s) => s.code === st.scene);
			let next: number;
			if (i < 0) next = ticks > 0 ? 0 : scenes.length - 1;
			else if (st.mode !== "scene") next = i;
			else next = (((i + ticks) % scenes.length) + scenes.length) % scenes.length;
			lamp.setScene(scenes[next].code, { delayMs });
		}
		this.#touch();
	}

	tap(pos: [number, number]) {
		const lamp = this.lamp;
		if (!lamp) return;
		const zone = zoneAt(pos);
		if (zone === "power") lamp.togglePower();
		else if (zone === "category") {
			const lists = this.lists;
			this.#category = lists[(lists.indexOf(lists.find((l) => l.name === this.list.name)!) + 1) % lists.length].name;
			this.focus = "scene";
		} else if (zone !== "speed" || sceneByCode(lamp.state.scene)?.levels) this.focus = zone;
		this.#touch();
	}

	#touch() {
		clearTimeout(this.#timer);
		if (this.focus !== "scene") {
			this.#timer = setTimeout(() => {
				this.focus = "scene";
				this.redraw();
			}, this.timing.focusMs);
			this.#timer.unref?.();
		}
		this.redraw();
	}

	feedback() {
		const st = this.lamp?.state;
		const scene = st && sceneByCode(st.scene);
		const { name, scenes } = this.list;
		const i = scenes.findIndex((s) => s.code === st?.scene);
		const playing = !!st?.on && st.mode === "scene" && st.reachable !== false;
		let title = `${name} ${i < 0 ? scenes.length : `${i + 1}/${scenes.length}`} ›`;
		let value = scene?.name ?? "—";
		let bright = playing;
		if (!st) value = "Set the lamp IP";
		else if (st.reachable === false) value = "No reply";
		else if (!st.on) value = "Off";
		else if (this.focus === "speed" && scene) {
			title = scene.name;
			value = `Speed ${this.lamp!.speedOf(scene.code)} / ${scene.levels}`;
		} else if (this.focus === "bright") {
			title = st.mode === "scene" && scene ? scene.name : "Lamp";
			value = `Brightness ${st.brightness}%`;
			bright = true;
		}
		const tab = (f: Focus) => (f === this.focus ? "#ffffff" : f === "speed" && !scene?.levels ? "#505050" : "#a0a0a0");
		return {
			title,
			power: powerSvg(!!st?.on),
			value: { value, color: bright ? "#ffffff" : "#8a8a8a" },
			tabs: tabsSvg(this.focus),
			tabScene: { value: "Scene", color: tab("scene") },
			tabSpeed: { value: "Speed", color: tab("speed") },
			tabBright: { value: "Bright", color: tab("bright") },
		};
	}
}

/** Scene key: starts its scene, or stops it when it's already playing. Returns false when not set up. */
export function pressSceneKey(lamp: Lamp | undefined, s: SceneKeySettings): boolean {
	const scene = sceneByCode(s.scene);
	if (!lamp || !scene) return false;
	if (isPlaying(lamp, s)) lamp.stopScene();
	else lamp.setScene(scene.code, { level: s.level || scene.defaultLevel, brightness: s.brightness || undefined });
	return true;
}

export const isPlaying = (lamp: Lamp | undefined, s: SceneKeySettings) =>
	!!lamp && lamp.state.on && lamp.state.mode === "scene" && lamp.state.scene === Number(s.scene);

const dataUrl = (w: number, h: number, body: string) =>
	"data:image/svg+xml;base64," + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`).toString("base64");

const powerSvg = (on: boolean) => {
	const c = on ? "#ffd15c" : "#777777";
	return dataUrl(24, 24, `<path d="M7.5 6.5 a8 8 0 1 0 9 0" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/><path d="M12 3 V11" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/>`);
};

const tabsSvg = (focus: Focus) =>
	dataUrl(
		188,
		28,
		(["scene", "speed", "bright"] as const)
			.map((f, i) => `<rect x="${i * 64}" y="0" width="60" height="28" rx="7" fill="${f === focus ? "#5a3fa0" : "#262628"}"/>`)
			.join(""),
	);
