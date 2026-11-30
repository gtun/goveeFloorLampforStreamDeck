import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { feedback, GoveeLan, hsvToRgb, isIPv4, Lamp, rgbToHs, rotate, snapStep } from "../dist/lib.mjs";
import { fakeGovee } from "./fake-govee.mjs";

const ports = { commandPort: 24003, replyPort: 24002, scanPort: 24001 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let dev, lan;

before(async () => {
	dev = await fakeGovee(ports);
	lan = new GoveeLan({ listenPort: ports.replyPort, commandPort: ports.commandPort, scanPort: ports.scanPort, scanAddress: "127.0.0.1" });
	await lan.start();
});
after(() => {
	lan.close();
	dev.close();
});

test("color conversions round-trip", () => {
	for (const [h, s] of [[0, 100], [120, 100], [210, 60], [300, 25]]) {
		const back = rgbToHs(hsvToRgb(h, s));
		assert.ok(Math.abs(back.h - h) <= 2 && Math.abs(back.s - s) <= 1, `${h},${s} -> ${JSON.stringify(back)}`);
	}
	assert.deepEqual(hsvToRgb(0, 0), { r: 255, g: 255, b: 255 });
});

test("steps snap to multiples and go both ways", () => {
	assert.equal(snapStep(37, 5, 1), 40);
	assert.equal(snapStep(37, 5, -1), 35);
	assert.equal(snapStep(40, 5, 2), 50);
	assert.equal(snapStep(40, 5, -1), 35);
	assert.equal(snapStep(4000, 100, 3), 4300);
	assert.ok(isIPv4("192.168.1.50") && !isIPv4("192.168.1.256") && !isIPv4("lamp"));
});

test("status and scan over UDP", async () => {
	const s = await lan.status("127.0.0.1");
	assert.equal(s.on, true);
	assert.equal(s.brightness, 50);
	assert.equal(s.kelvin, 4000);
	const found = await lan.scan(300);
	assert.deepEqual(found, [{ ip: "127.0.0.1", device: "AA:BB:CC:DD:EE:FF:11:22", sku: "H6076" }]);
	assert.equal(await lan.status("127.0.0.2", 300), null);
});

test("dials drive the lamp, fast spins are coalesced, power toggles", async () => {
	const lamp = new Lamp("127.0.0.1", lan, { minGapMs: 20, settleMs: 0 });
	await lamp.refresh();
	assert.equal(lamp.state.mode, "white");
	dev.received.length = 0;

	// 10 quick clicks at step 5: 50 -> 100, but far fewer than 10 packets.
	for (let i = 0; i < 10; i++) rotate("brightness", lamp, 1, { step: 5 });
	assert.equal(lamp.state.brightness, 100);
	await sleep(200);
	assert.equal(dev.state.brightness, 100);
	const bright = dev.received.filter((m) => m.cmd === "brightness").length;
	assert.ok(bright <= 3, `expected coalescing, got ${bright} brightness packets`);

	// Hue dial while in white mode: first click switches to color at the remembered hue.
	const hue0 = lamp.state.hue;
	rotate("hue", lamp, 1, { step: 10 });
	assert.equal(lamp.state.mode, "color");
	assert.equal(lamp.state.hue, hue0);
	rotate("hue", lamp, -4, { step: 10 });
	assert.equal(lamp.state.hue, 350); // 30 -> 0 -> wraps to 350
	await sleep(100);
	assert.equal(dev.state.colorTemInKelvin, 0);
	assert.deepEqual(rgbToHs(dev.state.color).h, 350);

	rotate("saturation", lamp, -2, { step: 25 });
	await sleep(100);
	assert.equal(lamp.state.sat, 50);
	assert.equal(rgbToHs(dev.state.color).s, 50);

	// Temperature: switches back to white, then steps and clamps to the configured range.
	rotate("temperature", lamp, 1, { step: 500, minK: 2200, maxK: 6500 });
	assert.equal(lamp.state.mode, "white");
	assert.equal(lamp.state.kelvin, 4000);
	rotate("temperature", lamp, 20, { step: 500, minK: 2200, maxK: 6500 });
	assert.equal(lamp.state.kelvin, 6500);
	await sleep(100);
	assert.equal(dev.state.colorTemInKelvin, 6500);

	lamp.togglePower();
	await sleep(100);
	assert.equal(dev.state.onOff, 0);
	// Turning a dial while off turns the light back on.
	rotate("brightness", lamp, -1, { step: 10 });
	await sleep(150);
	assert.equal(dev.state.onOff, 1);
	assert.equal(dev.state.brightness, 90);

	// Status from the lamp (e.g. changed in the Govee app) is picked up by a refresh.
	dev.state.brightness = 33;
	await lamp.refresh();
	assert.equal(lamp.state.brightness, 33);
});

test("touch strip feedback", () => {
	const st = { on: true, brightness: 60, mode: "color", hue: 210, sat: 80, kelvin: 4000, reachable: true };
	assert.equal(feedback("hue", st, { step: 15 }).value.value, "210°");
	assert.equal(feedback("hue", st, { step: 15 }).sub, "Step ±15°");
	assert.equal(feedback("temperature", st, {}).sub, "Color mode · turn for white");
	assert.equal(feedback("brightness", { ...st, on: false }, {}).sub, "Off · tap to turn on");
	assert.equal(feedback("brightness", { ...st, reachable: false }, { ip: "1.2.3.4" }).sub, "No reply from 1.2.3.4");
	assert.equal(feedback("saturation", null, {}).value.value, "—");
	assert.match(feedback("brightness", st, {}).bar, /^data:image\/svg\+xml;base64,/);
});

test("H6076-style firmware: color via ptReal, stale color reports don't undo the dials", async () => {
	const p = { commandPort: 25003, replyPort: 25002, scanPort: 25001 };
	const dev2 = await fakeGovee({ ...p, firmware: "new" });
	const lan2 = new GoveeLan({ listenPort: p.replyPort, commandPort: p.commandPort, scanPort: p.scanPort, scanAddress: "127.0.0.1" });
	try {
		const lamp = new Lamp("127.0.0.1", lan2, { minGapMs: 10, settleMs: 0 });
		await lamp.refresh();
		rotate("hue", lamp, 1, { step: 10 }); // switch to color at hue 30
		rotate("hue", lamp, 9, { step: 10 }); // -> 120 (green)
		await sleep(150);
		assert.deepEqual(dev2.actual.color, { r: 0, g: 255, b: 0 });
		assert.equal(dev2.actual.kelvin, 0);
		await lamp.refresh(); // lamp still claims white 4000 K
		assert.equal(lamp.state.mode, "color");
		assert.equal(lamp.state.hue, 120);

		rotate("temperature", lamp, 1, { step: 100 }); // back to white at remembered 4000 K
		rotate("temperature", lamp, -12, { step: 100 });
		await sleep(150);
		assert.equal(dev2.actual.kelvin, 2800);
		await lamp.refresh();
		assert.equal(lamp.state.kelvin, 2800);

		// A real change made elsewhere (status differs from the last report) is still picked up.
		Object.assign(dev2.state, { color: { r: 255, g: 0, b: 0 }, colorTemInKelvin: 0 });
		await lamp.refresh();
		assert.equal(lamp.state.mode, "color");
		assert.equal(lamp.state.hue, 0);
	} finally {
		lan2.close();
		dev2.close();
	}
});
