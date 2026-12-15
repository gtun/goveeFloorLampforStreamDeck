// What each dial does when turned, and what it draws on the touch strip. Pure (no SDK), so it's testable.
import { hex, hsvToRgb, kelvinToRgb, type Rgb } from "./color.js";
import type { Lamp, LampState } from "./lamp.js";

export type DialKind = "brightness" | "hue" | "saturation" | "temperature";

export type DialSettings = {
	ip?: string;
	step?: number;
	minK?: number;
	maxK?: number;
};

export const DEFAULT_STEP: Record<DialKind, number> = { brightness: 5, hue: 10, saturation: 5, temperature: 100 };
export const DEFAULT_MIN_K = 2000;
export const DEFAULT_MAX_K = 9000;

export const stepOf = (kind: DialKind, s: DialSettings) => {
	const n = Number(s.step);
	return Number.isFinite(n) && n >= 1 ? Math.round(n) : DEFAULT_STEP[kind];
};

export function kelvinRange(s: DialSettings): [number, number] {
	let min = Number(s.minK) || DEFAULT_MIN_K;
	let max = Number(s.maxK) || DEFAULT_MAX_K;
	if (min > max) [min, max] = [max, min];
	return [Math.max(1000, min), Math.min(10000, max)];
}

/** Moves `value` by `ticks` steps, landing on multiples of `step` (so 37 → 40 → 45, not 42 → 47). */
export function snapStep(value: number, step: number, ticks: number): number {
	if (ticks === 0) return value;
	const base = ticks > 0 ? Math.floor(value / step + 1e-9) : Math.ceil(value / step - 1e-9);
	return base * step + ticks * step;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** True when this dial's setting isn't what the lamp is showing (e.g. temperature while in color mode). */
export function inactive(kind: DialKind, st: LampState) {
	return (kind === "temperature" && st.mode !== "white") || ((kind === "hue" || kind === "saturation") && st.mode !== "color");
}

export function rotate(kind: DialKind, lamp: Lamp, ticks: number, s: DialSettings) {
	const st = lamp.state;
	const step = stepOf(kind, s);
	// The first turn of a color dial in white mode (or vice versa) switches mode at the remembered value
	// instead of also stepping it, so you land on what you had before.
	const switching = inactive(kind, st);
	switch (kind) {
		case "brightness":
			return lamp.setBrightness(clamp(snapStep(st.brightness, step, ticks), 1, 100));
		case "hue":
			return lamp.setHue(switching ? st.hue : snapStep(st.hue, step, ticks));
		case "saturation":
			return lamp.setSat(switching ? st.sat : clamp(snapStep(st.sat, step, ticks), 0, 100));
		case "temperature": {
			const [min, max] = kelvinRange(s);
			return lamp.setKelvin(clamp(switching ? st.kelvin : snapStep(st.kelvin, step, ticks), min, max));
		}
	}
}

export const TITLES: Record<DialKind, string> = { brightness: "Brightness", hue: "Hue", saturation: "Saturation", temperature: "Temperature" };

const unit = (kind: DialKind) => (kind === "hue" ? "°" : kind === "temperature" ? "K" : "%");

export function valueOf(kind: DialKind, st: LampState) {
	return kind === "brightness" ? st.brightness : kind === "hue" ? st.hue : kind === "saturation" ? st.sat : st.kelvin;
}

/** The light the lamp is currently putting out (ignoring brightness). */
export const lampRgb = (st: LampState): Rgb =>
	st.mode === "scene" ? { r: 255, g: 255, b: 255 } : st.mode === "white" ? kelvinToRgb(st.kelvin) : hsvToRgb(st.hue, st.sat);

export interface Feedback {
	title: string;
	value: { value: string; color: string };
	bar: string;
	sub: string;
}

export function feedback(kind: DialKind, st: LampState | null, s: DialSettings): Feedback {
	const title = TITLES[kind];
	if (!st) return { title, value: { value: "—", color: "#777777" }, bar: barSvg(kind, null, s, true), sub: "Set the lamp IP in settings" };
	const dim = !st.on || inactive(kind, st) || st.reachable === false;
	const step = stepOf(kind, s);
	let sub = `Step ±${step}${unit(kind)}`;
	if (st.reachable === false) sub = `No reply from ${s.ip}`;
	else if (!st.on) sub = "Off · tap to turn on";
	else if (inactive(kind, st) && st.mode === "scene") sub = `Scene playing · turn for ${kind === "temperature" ? "white" : "color"}`;
	else if (kind === "temperature" && st.mode !== "white") sub = "Color mode · turn for white";
	else if (inactive(kind, st)) sub = "White mode · turn for color";
	return {
		title,
		value: { value: `${valueOf(kind, st)}${unit(kind)}`, color: dim ? "#8a8a8a" : "#ffffff" },
		bar: barSvg(kind, st, s, dim),
		sub,
	};
}

const W = 176;
const H = 34;
const X0 = 10;
const X1 = W - 10;

/** The gradient track and position marker shown on the touch strip, as a data URL. */
export function barSvg(kind: DialKind, st: LampState | null, s: DialSettings, dim: boolean): string {
	let stops: string[];
	let frac = 0;
	let knob = "#ffffff";
	const [minK, maxK] = kelvinRange(s);
	switch (kind) {
		case "brightness": {
			const c = st ? hex(lampRgb(st)) : "#ffffff";
			stops = ["#1a1a1a", c];
			if (st) frac = (st.brightness - 1) / 99;
			knob = c;
			break;
		}
		case "hue":
			stops = [0, 60, 120, 180, 240, 300, 360].map((h) => hex(hsvToRgb(h, 100)));
			if (st) {
				frac = st.hue / 360;
				knob = hex(hsvToRgb(st.hue, 100));
			}
			break;
		case "saturation": {
			const h = st?.hue ?? 0;
			stops = ["#ffffff", hex(hsvToRgb(h, 100))];
			if (st) {
				frac = st.sat / 100;
				knob = hex(hsvToRgb(h, st.sat));
			}
			break;
		}
		case "temperature":
			stops = [0, 0.25, 0.5, 0.75, 1].map((f) => hex(kelvinToRgb(minK + f * (maxK - minK))));
			if (st) {
				frac = (st.kelvin - minK) / (maxK - minK || 1);
				knob = hex(kelvinToRgb(st.kelvin));
			}
			break;
	}
	frac = clamp(frac, 0, 1);
	const x = (X0 + frac * (X1 - X0)).toFixed(1);
	const grad = stops.map((c, i) => `<stop offset="${(i / (stops.length - 1)).toFixed(3)}" stop-color="${c}"/>`).join("");
	const svg =
		`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
		`<defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="0">${grad}</linearGradient></defs>` +
		`<g opacity="${dim ? 0.35 : 1}">` +
		`<rect x="${X0}" y="${H / 2 - 6}" width="${X1 - X0}" height="12" rx="6" fill="url(#g)" stroke="#000000" stroke-opacity="0.5" stroke-width="1"/>` +
		(st ? `<circle cx="${x}" cy="${H / 2}" r="10" fill="${knob}" stroke="#000000" stroke-opacity="0.6" stroke-width="5"/>` + `<circle cx="${x}" cy="${H / 2}" r="10" fill="${knob}" stroke="#ffffff" stroke-width="2.5"/>` : "") +
		`</g></svg>`;
	return "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
}
