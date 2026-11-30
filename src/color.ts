// Color math. Govee's LAN API only speaks RGB (for color) and Kelvin (for white), so hue and
// saturation live in the plugin and are converted to RGB at full value; brightness is separate.

export interface Rgb {
	r: number;
	g: number;
	b: number;
}

/** h: 0–360, s: 0–100 → RGB at full value. */
export function hsvToRgb(h: number, s: number, v = 100): Rgb {
	const hh = ((h % 360) + 360) % 360;
	const ss = Math.max(0, Math.min(100, s)) / 100;
	const vv = Math.max(0, Math.min(100, v)) / 100;
	const c = vv * ss;
	const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
	const m = vv - c;
	const [r, g, b] =
		hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x];
	return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}

/** RGB → hue 0–360, saturation 0–100 (value is ignored: Govee reports brightness separately). */
export function rgbToHs({ r, g, b }: Rgb): { h: number; s: number } {
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const d = max - min;
	let h = 0;
	if (d > 0) {
		if (max === r) h = 60 * (((g - b) / d) % 6);
		else if (max === g) h = 60 * ((b - r) / d + 2);
		else h = 60 * ((r - g) / d + 4);
	}
	if (h < 0) h += 360;
	return { h: Math.round(h) % 360, s: max === 0 ? 0 : Math.round((d / max) * 100) };
}

/** Approximate RGB of a black-body light source (Tanner Helland's fit), for display and as a hint to the lamp. */
export function kelvinToRgb(kelvin: number): Rgb {
	const t = Math.max(1000, Math.min(40000, kelvin)) / 100;
	const clamp = (n: number) => Math.round(Math.max(0, Math.min(255, n)));
	const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
	const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
	const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
	return { r: clamp(r), g: clamp(g), b: clamp(b) };
}

export const hex = ({ r, g, b }: Rgb) => "#" + [r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("");
