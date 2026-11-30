// One Lamp per IP address, shared by every dial pointed at it, so all four dials show the same
// state. Changes apply locally right away (the dial redraws instantly) and are sent to the lamp
// by a single sender that coalesces fast spins into the latest value, so the lamp isn't flooded.
import { hsvToRgb, kelvinToRgb, rgbToHs } from "./color.js";
import type { GoveeLan, GoveeStatus } from "./govee.js";

export type Mode = "color" | "white";

export interface LampState {
	on: boolean;
	brightness: number; // 1–100
	mode: Mode;
	hue: number; // 0–359
	sat: number; // 0–100
	kelvin: number;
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
	state: LampState = { on: true, brightness: 50, mode: "white", hue: 30, sat: 100, kelvin: 4000, reachable: null };
	readonly opts: Required<LampOptions>;
	#listeners = new Set<() => void>();
	#dirty: Record<Kind, boolean> = { power: false, brightness: false, color: false };
	#flushing = false;
	#lastLocal = 0;
	#lastReportedColor = "";
	#poll?: ReturnType<typeof setInterval>;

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
		if (colorKey === this.#lastReportedColor) return;
		this.#lastReportedColor = colorKey;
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
		this.state.mode = "color";
		this.#change("color");
	}

	setSat(s: number) {
		this.#ensureOn();
		this.state.sat = Math.round(Math.max(0, Math.min(100, s)));
		this.state.mode = "color";
		this.#change("color");
	}

	setKelvin(k: number) {
		this.#ensureOn();
		this.state.kelvin = Math.round(k);
		this.state.mode = "white";
		this.#change("color");
	}

	#ensureOn() {
		if (!this.state.on) {
			this.state.on = true;
			this.#dirty.power = true;
		}
	}

	#pending() {
		return this.#flushing || this.#dirty.power || this.#dirty.brightness || this.#dirty.color;
	}

	#change(kind: Kind) {
		this.#lastLocal = Date.now();
		this.#dirty[kind] = true;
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
					this.#dirty.brightness = this.#dirty.color = false;
					continue;
				}
				if (this.#dirty.brightness) {
					this.#dirty.brightness = false;
					await this.#send(() => this.lan.brightness(this.ip, st.brightness));
				}
				if (this.#dirty.color) {
					this.#dirty.color = false;
					await this.#send(() =>
						st.mode === "white" ? this.lan.whiteKelvin(this.ip, st.kelvin, kelvinToRgb(st.kelvin)) : this.lan.color(this.ip, hsvToRgb(st.hue, st.sat)),
					);
				}
			}
		} finally {
			this.#flushing = false;
			this.#lastLocal = Date.now();
		}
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
