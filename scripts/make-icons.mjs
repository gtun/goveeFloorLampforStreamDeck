// Renders the PNG icons referenced by manifest.json. SVG is rendered with headless Chrome/Edge
// (ImageMagick's own SVG renderer drops strokes), then downscaled with ImageMagick.
// Run: npm run icons   (set CHROME=/path/to/chrome if it isn't found; works from WSL with Windows Chrome)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";

const out = "com.gtun.goveelan.sdPlugin/imgs";

const chrome =
	process.env.CHROME ||
	[
		"/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
		"/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
		"/usr/bin/google-chrome",
		"/usr/bin/chromium",
	].find((p) => fs.existsSync(p));
if (!chrome) throw new Error("Chrome/Edge not found; set CHROME=/path/to/chrome");
const viaWsl = chrome.startsWith("/mnt/");
const winPath = (p) => (viaWsl ? execFileSync("wslpath", ["-w", p]).toString().trim() : p);

// Chrome on Windows can't read the WSL filesystem reliably, so work in a Windows temp dir there.
const tmpRoot = viaWsl ? execFileSync("wslpath", [execFileSync("cmd.exe", ["/c", "echo %TEMP%"], { cwd: "/mnt/c" }).toString().trim()]).toString().trim() : os.tmpdir();
const tmp = fs.mkdtempSync(path.join(tmpRoot, "sdicons-"));

let n = 0;
function png(svg, file, size) {
	const render = size > 144 ? 512 : 144;
	const sized = svg.replace("<svg ", `<svg width="${render}" height="${render}" `);
	const html = path.join(tmp, `i${n}.html`);
	const shot = path.join(tmp, `i${n++}.png`);
	fs.writeFileSync(html, `<html><body style="margin:0;background:transparent">${sized}</body></html>`);
	execFileSync(chrome, [
		"--headless=new", "--disable-gpu", "--hide-scrollbars", "--default-background-color=00000000",
		`--window-size=${render},${render}`, `--screenshot=${winPath(shot)}`, viaWsl ? `file:///${winPath(html).replace(/\\/g, "/")}` : url.pathToFileURL(html).href,
	], { stdio: "ignore", cwd: viaWsl ? "/mnt/c" : undefined });
	fs.mkdirSync(path.dirname(file), { recursive: true });
	execFileSync("magick", [shot, "-filter", "Lanczos", "-resize", `${size}x${size}`, file]);
}

const svg = (body, defs = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><defs>${defs}</defs>${body}</svg>`;
const rays = (c) =>
	Array.from({ length: 8 }, (_, i) => {
		const a = (i * Math.PI) / 4;
		const p = (r) => `${(24 + r * Math.cos(a)).toFixed(2)} ${(24 + r * Math.sin(a)).toFixed(2)}`;
		return `<path d="M${p(13.5)} L${p(19)}" stroke="${c}" stroke-width="3.2" stroke-linecap="round"/>`;
	}).join("");
const wedges = (fill) =>
	Array.from({ length: 12 }, (_, i) => {
		const a0 = ((i * 30 - 90) * Math.PI) / 180;
		const a1 = (((i + 1) * 30 - 90) * Math.PI) / 180;
		const p = (a) => `${(24 + 17 * Math.cos(a)).toFixed(2)} ${(24 + 17 * Math.sin(a)).toFixed(2)}`;
		return `<path d="M24 24 L${p(a0)} A17 17 0 0 1 ${p(a1)} Z" fill="${fill(i)}" stroke="${fill(i)}" stroke-width="0.4"/>`;
	}).join("");
const drop = "M24 6 C24 6 11 21 11 30 a13 13 0 0 0 26 0 C37 21 24 6 24 6 Z";
const thermo = "M20 8 a4 4 0 0 1 8 0 v19.5 a8.5 8.5 0 1 1 -8 0 Z";

// Each glyph: (mono) → white silhouette for the action list; (color) → colored, for dial & key.
const glyphs = {
	brightness: (mono) => svg(`<circle cx="24" cy="24" r="8.5" fill="${mono ? "#fff" : "#ffd15c"}"/>${rays(mono ? "#fff" : "#ffd15c")}`),
	hue: (mono) =>
		mono
			? svg(`<circle cx="24" cy="24" r="17" fill="none" stroke="#fff" stroke-width="3.2"/>${wedges((i) => (i % 2 ? "#fff" : "none"))}`)
			: svg(`${wedges((i) => `hsl(${i * 30},95%,55%)`)}<circle cx="24" cy="24" r="6" fill="#222"/>`),
	saturation: (mono) =>
		svg(
			`<path d="${drop}" fill="none" stroke="${mono ? "#fff" : "#e8e8e8"}" stroke-width="3"/>` +
				`<clipPath id="c"><path d="${drop}"/></clipPath><rect x="0" y="26" width="48" height="22" clip-path="url(#c)" fill="${mono ? "#fff" : "url(#s)"}"/>`,
			`<linearGradient id="s" x1="0" x2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#ff2d55"/></linearGradient>`,
		),
	temperature: (mono) =>
		svg(
			`<path d="${thermo}" fill="none" stroke="${mono ? "#fff" : "#e8e8e8"}" stroke-width="3"/>` +
				`<circle cx="24" cy="35" r="4.5" fill="${mono ? "#fff" : "#ff9a3c"}"/><rect x="22.3" y="16" width="3.4" height="18" rx="1.7" fill="${mono ? "#fff" : "url(#t)"}"/>` +
				`<path d="M33 12 h6 M33 18 h4 M33 24 h6" stroke="${mono ? "#fff" : "#9ec9ff"}" stroke-width="2.4" stroke-linecap="round"/>`,
			`<linearGradient id="t" x1="0" x2="0" y1="1" y2="0"><stop offset="0" stop-color="#ff9a3c"/><stop offset="1" stop-color="#cfe4ff"/></linearGradient>`,
		),
	scene: (mono) =>
		svg(
			`<path d="M20 5 L24 17 L36 21 L24 25 L20 37 L16 25 L4 21 L16 17 Z" fill="${mono ? "#fff" : "url(#p)"}"/>` +
				`<path d="M36 27 L38.4 33.6 L45 36 L38.4 38.4 L36 45 L33.6 38.4 L27 36 L33.6 33.6 Z" fill="${mono ? "#fff" : "#ffd15c"}"/>`,
			`<linearGradient id="p" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#5cc8ff"/><stop offset="1" stop-color="#c65cff"/></linearGradient>`,
		),
};
const bulb = (c) =>
	svg(
		`<path d="M24 5 a14 14 0 0 1 8 25.5 V35 H16 v-4.5 A14 14 0 0 1 24 5 Z" fill="${c}"/>` +
			`<rect x="17" y="37" width="14" height="3.2" rx="1.6" fill="${c}"/><rect x="19" y="42" width="10" height="3" rx="1.5" fill="${c}"/>`,
	);
const onDark = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144"><rect width="144" height="144" rx="20" fill="#1d1d1f"/>${inner.replace("<svg ", '<svg x="30" y="30" width="84" height="84" ')}</svg>`;

for (const [kind, g] of Object.entries(glyphs)) {
	const dir = `${out}/actions/${kind}`;
	png(g(true), `${dir}/icon.png`, 20);
	png(g(true), `${dir}/icon@2x.png`, 40);
	png(g(false), `${dir}/dial.png`, 72);
	png(g(false), `${dir}/dial@2x.png`, 144);
	png(onDark(g(false)), `${dir}/key.png`, 72);
	png(onDark(g(false)), `${dir}/key@2x.png`, 144);
}
// The scene key leaves room for the scene's name below the glyph, and is lit while the scene plays.
for (const [state, bg] of [["off", "#1d1d1f"], ["on", "#4a3390"]]) {
	const key = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144"><rect width="144" height="144" rx="20" fill="${bg}"/>${glyphs.scene(false).replace("<svg ", '<svg x="42" y="10" width="60" height="60" ')}</svg>`;
	png(key, `${out}/actions/scenekey/${state}.png`, 72);
	png(key, `${out}/actions/scenekey/${state}@2x.png`, 144);
}
png(bulb("#fff"), `${out}/plugin/category-icon.png`, 28);
png(bulb("#fff"), `${out}/plugin/category-icon@2x.png`, 56);
const market = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144"><rect width="144" height="144" rx="28" fill="#1d1d1f"/>${bulb("#ffd15c").replace("<svg ", '<svg x="22" y="22" width="100" height="100" ')}</svg>`;
png(market, `${out}/plugin/marketplace.png`, 256);
png(market, `${out}/plugin/marketplace@2x.png`, 512);
fs.rmSync(tmp, { recursive: true });
console.log("icons written to", out);
