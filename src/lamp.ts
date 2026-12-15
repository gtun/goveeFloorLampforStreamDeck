// One Lamp per IP address, shared by every dial pointed at it, so all four dials show the same
// state. Changes apply locally right away (the dial redraws instantly) and are sent to the lamp
// by a single sender that coalesces fast spins into the latest value, so the lamp isn't flooded.
import { hsvToRgb, kelvinToRgb, rgbToHs } from "./color.js";
import type { GoveeLan, GoveeStatus } from "./govee.js";
import { clampLevel, FIRST_SCENE, sceneByCode, sceneParam, scenePackets } from "./scenes.js";

export type Mode = "color" | "white" | "scene";

export interface LampState {
	on: boolean;
	brightness: number; // 1–100
	mode: Mode;
	hue: number; // 0–359
	sat: number; // 0–100
	kelvin: number;
	/** Code of the scene that is playing, or the last one played. */
	scene: number;
	/** null until the first status query finishes (or when status can't be queried at all). */
	reachable: boolean | null;
}

export interface LampOptions {
	/** Pause between UDP packets; Govee firmware drops commands that arrive back to back. */
	minGapMs?: number;
	/** Ignore polled status for this long after a local change, since the lamp reports stale values briefly. */
	settleMs?: number;
	pollMs?: number;
	log?: (msg: string) => void;
}

type Kind = "power" | "brightness" | "color";

export class Lamp {
	state: LampState = { on: true, brightness: 50, mode: "white", hue: 30, sat: 100, kelvin: 4000, scene: FIRST_SCENE.code, reachable: null };
	readonly opts: Required<LampOptions>;
	#listeners = new Set<() => void>();
	#dirty: Record<Kind, boolean> = { power: false, brightness: false, color: false };
	#flushing = false;
	#lastLocal = 0;
	#lastReportedColor = "";
	#poll?: ReturnType<typeof setInterval>;
	#sceneTimer?: ReturnType<typeof setTimeout>;
	/** Speed level chosen for each scene, so coming back to a scene keeps its speed. */
	#speeds = new Map<number, number>();
	/** What to go back to when a scene is stopped. */
	#resume: { mode: "color" | "white"; brightness?: { from: number; to: number } } = { mode: "white" };
	/** After a scene, the next reported color may be left over from it, so it only sets the baseline. */
	#rebaseColor = false;
	/** The color or scene changed but the lamp went off before it was sent. */
	#colorUnsent = false;

	constructor(
		readonly ip: string,
		readonly lan: GoveeLan,
		opts: LampOptions = {},
	) {
		this.opts = { minGapMs: 60, settleMs: 2500, pollMs: 10000, log: () => {}, ...opts };
	}

	/** Listen for state changes. Polling runs while anyone is listening. */
	subscribe(fn: () => void): () => void {
		this.#listeners.add(fn);
		if (this.#listeners.size === 1) {
			void this.refresh();
			this.#poll = setInterval(() => void this.refresh(), this.opts.pollMs);
		}
		return () => {
			this.#listeners.delete(fn);
			if (!this.#listeners.size) clearInterval(this.#poll);
		};
	}

	#emit() {
		for (const fn of this.#listeners) fn();
	}

	async refresh(): Promise<void> {
		const status = await this.lan.status(this.ip);
		if (!status) {
			const reachable = this.lan.listening ? false : null;
			if (this.state.reachable !== reachable) {
				this.state.reachable = reachable;
				this.#emit();
			}
			return;
		}
		this.state.reachable = true;
		if (Date.now() - this.#lastLocal >= this.opts.settleMs && !this.#pending()) this.apply(status);
		this.#emit();
	}

	apply(s: GoveeStatus) {
		const st = this.state;
		st.on = s.on;
		if (s.brightness > 0) st.brightness = Math.min(100, s.brightness);
		// Some firmware (H6076) never updates the color it reports after a ptReal color change, so a
		// reported color is only believed when it differs from the last report (i.e. it changed elsewhere,
		// like in the Govee app) or on the first report.
		const colorKey = `${s.color.r},${s.color.g},${s.color.b},${s.kelvin}`;
		const rebase = this.#rebaseColor;
		if (st.mode !== "scene") this.#rebaseColor = false;
		if (colorKey === this.#lastReportedColor) return;
		this.#lastReportedColor = colorKey;
		// Colors reported during a scene are just frames of the animation.
		if (st.mode === "scene" || rebase) return;
		if (s.kelvin > 0) {
			st.mode = "white";
			st.kelvin = s.kelvin;
		} else if (s.color.r || s.color.g || s.color.b) {
			st.mode = "color";
			const { h, s: sat } = rgbToHs(s.color);
			st.sat = sat;
			if (sat > 0) st.hue = h; // hue is meaningless for white RGB; keep the last one
		}
	}

	togglePower() {
		this.setPower(!this.state.on);
	}

	setPower(on: boolean) {
		this.state.on = on;
		if (on && this.#colorUnsent) this.#dirty.color = true;
		this.#change("power");
	}

	setBrightness(v: number) {
		this.#ensureOn();
		this.state.brightness = Math.round(Math.max(1, Math.min(100, v)));
		this.#change("brightness");
	}

	setHue(h: number) {
		this.#ensureOn();
		this.state.hue = Math.round(((h % 360) + 360) % 360);
		this.#setMode("color");
		this.#change("color");
	}

	setSat(s: number) {
		this.#ensureOn();
		this.state.sat = Math.round(Math.max(0, Math.min(100, s)));
		this.#setMode("color");
		this.#change("color");
	}

	setKelvin(k: number) {
		this.#ensureOn();
		this.state.kelvin = Math.round(k);
		this.#setMode("white");
		this.#change("color");
	}

	/** Speed level (1-based) the given scene plays at. */
	speedOf(code: number): number {
		return this.#speeds.get(code) ?? sceneByCode(code)?.defaultLevel ?? 1;
	}

	/**
	 * Plays a scene. State updates at once; with `delayMs` the lamp is only told after that long without
	 * another scene change, so scrolling through scenes doesn't start every one on the way.
	 */
	setScene(code: number, opts: { level?: number; brightness?: number; delayMs?: number } = {}) {
		const scene = sceneByCode(code);
		if (!scene) return;
		const st = this.state;
		this.#ensureOn();
		if (st.mode !== "scene") this.#resume = { mode: st.mode };
		if (opts.level !== undefined) this.#speeds.set(code, clampLevel(scene, opts.level));
		if (opts.brightness !== undefined) {
			const to = Math.round(Math.max(1, Math.min(100, opts.brightness)));
			this.#resume.brightness = { from: this.#resume.brightness?.from ?? st.brightness, to };
			st.brightness = to;
			this.#dirty.brightness = true;
		}
		st.scene = code;
		st.mode = "scene";
		clearTimeout(this.#sceneTimer);
		this.#sceneTimer = undefined;
		if (!opts.delayMs) return this.#change("color");
		this.#lastLocal = Date.now();
		this.#sceneTimer = setTimeout(() => this.#change("color"), opts.delayMs);
		this.#emit();
	}

	/** Back to the color or white from before the scene, and its brightness if the scene set one and it wasn't changed since. */
	stopScene() {
		if (this.state.mode !== "scene") return;
		const { mode, brightness } = this.#resume;
		this.#setMode(mode);
		if (brightness && this.state.brightness === brightness.to) {
			this.state.brightness = brightness.from;
			this.#dirty.brightness = true;
		}
		this.#change("color");
	}

	#setMode(mode: "color" | "white") {
		if (this.state.mode === "scene") this.#rebaseColor = true;
		this.state.mode = mode;
	}

	#ensureOn() {
		if (!this.state.on) {
			this.state.on = true;
			this.#dirty.power = true;
		}
	}

	#pending() {
		return this.#sceneTimer !== undefined || this.#flushing || this.#dirty.power || this.#dirty.brightness || this.#dirty.color;
	}

	#change(kind: Kind) {
		this.#lastLocal = Date.now();
		this.#dirty[kind] = true;
		if (kind === "color") {
			clearTimeout(this.#sceneTimer);
			this.#sceneTimer = undefined;
		}
		this.#emit();
		if (!this.#flushing) void this.#flush();
	}

	/** Sends whatever changed, newest values only, until nothing is left. */
	async #flush() {
		this.#flushing = true;
		try {
			while (this.#dirty.power || this.#dirty.brightness || this.#dirty.color) {
				const st = this.state;
				if (this.#dirty.power) {
					this.#dirty.power = false;
					await this.#send(() => this.lan.turn(this.ip, st.on));
				}
				if (!st.on) {
					// Nothing else is visible while off; the values are kept and shown on the dials.
					this.#colorUnsent ||= this.#dirty.color;
					this.#dirty.brightness = this.#dirty.color = false;
					continue;
				}
				if (this.#dirty.brightness) {
					this.#dirty.brightness = false;
					await this.#send(() => this.lan.brightness(this.ip, st.brightness));
				}
				if (this.#dirty.color) {
					this.#dirty.color = this.#colorUnsent = false;
					await this.#send(() => this.#sendLook());
				}
			}
		} finally {
			this.#flushing = false;
			this.#lastLocal = Date.now();
		}
	}

	#sendLook() {
		const st = this.state;
		if (st.mode === "white") return this.lan.whiteKelvin(this.ip, st.kelvin, kelvinToRgb(st.kelvin));
		const scene = st.mode === "scene" ? sceneByCode(st.scene) : undefined;
		if (scene) return this.lan.ptReal(this.ip, scenePackets(scene.code, sceneParam(scene, this.speedOf(scene.code))));
		return this.lan.color(this.ip, hsvToRgb(st.hue, st.sat));
	}

	async #send(fn: () => Promise<void>) {
		try {
			await fn();
		} catch (err) {
			this.opts.log(`Send to ${this.ip} failed: ${(err as Error).message}`);
		}
		await new Promise((r) => setTimeout(r, this.opts.minGapMs));
	}
}

export class LampRegistry {
	#lamps = new Map<string, Lamp>();
	constructor(
		readonly lan: GoveeLan,
		readonly opts: LampOptions = {},
	) {}

	get(ip: string): Lamp {
		let lamp = this.#lamps.get(ip);
		if (!lamp) {
			lamp = new Lamp(ip, this.lan, this.opts);
			this.#lamps.set(ip, lamp);
		}
		return lamp;
	}
}

export const isIPv4 = (s: string) => /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(s.trim());
