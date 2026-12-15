import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { CATEGORIES, feedback, GoveeLan, isPlaying, Lamp, pressSceneKey, rotate, SceneControl, scenePackets, sceneParam, zoneAt } from "../dist/lib.mjs";
import { fakeGovee } from "./fake-govee.mjs";

const p = { commandPort: 26003, replyPort: 26002, scanPort: 26001 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const all = CATEGORIES.flatMap((c) => c.scenes);
const named = (name) => all.find((s) => s.name === name);
let dev, lan, lamp, control;
const started = () => dev.received.filter((m) => m.cmd === "ptReal").length;

before(async () => {
	dev = await fakeGovee({ ...p, firmware: "new" });
	lan = new GoveeLan({ listenPort: p.replyPort, commandPort: p.commandPort, scanPort: p.scanPort, scanAddress: "127.0.0.1" });
	await lan.start();
});
after(() => {
	lan.close();
	dev.close();
});
beforeEach(async () => {
	Object.assign(dev.state, { onOff: 1, brightness: 50, color: { r: 255, g: 255, b: 255 }, colorTemInKelvin: 4000 });
	dev.actual.scene = null;
	lamp = new Lamp("127.0.0.1", lan, { minGapMs: 5, settleMs: 0 });
	await lamp.refresh();
	control = new SceneControl(() => {}, { settleMs: 40, focusMs: 120 });
	control.lamp = lamp;
	dev.received.length = 0;
});

test("scene packets match the test vector from govee2mqtt", () => {
	const param = Buffer.from("AyYAAQAKAgH/GQG0CgoCyBQF//8AAP//////AP//lP8AFAGWAAAAACMAAg8FAgH/FAH7AAAB+goEBP8AtP8AR///4/8AAAAAAAAAABoAAAABAgH/BQHIFBQC7hQBAP8AAAAAAAAAAA==", "base64");
	assert.deepEqual(scenePackets(212, param).map((b) => b.toString("hex")), [
		"a30001070203260001000a0201ff1901b40a0ad9",
		"a30102c81405ffff0000ffffffffff00ffff9412",
		"a302ff00140196000000002300020f050201ff0a",
		"a3031401fb000001fa0a0404ff00b4ff0047ffb3",
		"a304ffe3ff00000000000000001a00000001025d",
		"a30501ff0501c8141402ee140100ff0000000092",
		"a3ff00000000000000000000000000000000005c",
		"330504d4000000000000000000000000000000e6",
	]);
	assert.equal(scenePackets(22, Buffer.alloc(0)).length, 1);
});

test("library: unique codes, default speed leaves the payload alone, other speeds change only speed bytes", () => {
	assert.equal(new Set(all.map((s) => s.code)).size, all.length);
	assert.ok(all.length > 100);
	for (const s of all) {
		assert.deepEqual(sceneParam(s), s.param, s.name);
		for (let level = 1; level <= s.levels; level++) {
			const out = sceneParam(s, level);
			out.forEach((b, i) => b !== s.param[i] && assert.ok(s.slots.some((x) => x.at === i && x.values.includes(b)), s.name));
			if (level !== s.defaultLevel) assert.notDeepEqual(out, s.param, `${s.name} level ${level}`);
		}
	}
});

test("tap zones", () => {
	assert.equal(zoneAt([20, 10]), "category");
	assert.equal(zoneAt([185, 10]), "power");
	assert.equal(zoneAt([185, 45]), "scene");
	assert.deepEqual([30, 100, 170].map((x) => zoneAt([x, 80])), ["scene", "speed", "bright"]);
});

test("scrolling starts only the scene it stops on", async () => {
	const { scenes } = CATEGORIES[0];
	control.rotate(1); // from white: the first turn plays the remembered scene
	assert.equal(lamp.state.scene, scenes[0].code);
	for (let i = 0; i < 4; i++) control.rotate(1);
	assert.equal(started(), 0);
	assert.equal(control.feedback().value.value, scenes[4].name);
	await sleep(120);
	assert.equal(started(), 1);
	assert.equal(dev.actual.scene, scenes[4].code);
	control.rotate(-5); // wraps around
	assert.equal(lamp.state.scene, scenes.at(-1).code);
});

test("taps choose what the dial changes, and it falls back to scenes", async () => {
	lamp.setScene(named("Fire").code);
	control.tap([170, 80]);
	control.rotate(2);
	assert.equal(lamp.state.brightness, 60);
	control.tap([100, 80]);
	assert.equal(control.feedback().value.value, "Speed 4 / 4");
	control.rotate(-1);
	assert.equal(lamp.speedOf(named("Fire").code), 3);
	assert.equal(lamp.state.mode, "scene");
	await sleep(200);
	assert.equal(control.focus, "scene");
	assert.equal(dev.state.brightness, 60);

	// A scene with a fixed speed can't take the speed focus.
	lamp.setScene(named("Sleep").code);
	control.tap([100, 80]);
	assert.equal(control.focus, "scene");
	control.tap([185, 10]);
	assert.equal(lamp.state.on, false);
	await sleep(50);
});

test("categories cycle, favorites come first", async () => {
	assert.match(control.feedback().title, /^Life 1\/19/);
	control.tap([20, 10]);
	assert.match(control.feedback().title, /^Funny 10/);
	control.settings = { favorites: [named("Aurora").code, named("Fire").code] };
	for (let i = 0; i < CATEGORIES.length - 1; i++) control.tap([20, 10]);
	assert.match(control.feedback().title, /^Favorites 2/);
	control.rotate(1);
	assert.equal(lamp.state.scene, named("Fire").code);
	await sleep(80); // let the pending scene go out before the next test
});

test("scene key starts, stops, and restores color and brightness", async () => {
	rotate("hue", lamp, 1, { step: 10 });
	rotate("hue", lamp, 9, { step: 10 }); // green
	const key = { scene: named("Aurora").code, brightness: 20 };
	assert.equal(pressSceneKey(lamp, {}), false);
	assert.equal(pressSceneKey(lamp, key), true);
	assert.ok(isPlaying(lamp, key));
	await sleep(80);
	assert.equal(dev.actual.scene, key.scene);
	assert.equal(dev.state.brightness, 20);
	assert.match(feedback("hue", lamp.state, {}).sub, /^Scene playing/);

	// Colors the lamp reports during a scene are ignored, as is the one left over just after.
	dev.state.color = { r: 9, g: 200, b: 90 };
	dev.state.colorTemInKelvin = 0;
	await lamp.refresh();
	assert.equal(lamp.state.mode, "scene");
	dev.state.color = { r: 200, g: 0, b: 90 };
	pressSceneKey(lamp, key);
	await sleep(80);
	await lamp.refresh();
	assert.equal(lamp.state.hue, 120);
	assert.deepEqual(dev.actual.color, { r: 0, g: 255, b: 0 });
	assert.equal(dev.actual.scene, null);
	assert.equal(dev.state.brightness, 50);

	// A later change made elsewhere still counts.
	dev.state.color = { r: 255, g: 0, b: 0 };
	await lamp.refresh();
	assert.equal(lamp.state.hue, 0);
});

test("turning a color dial cancels a scene that hasn't been sent yet; a scene cut off by power is sent on power-up", async () => {
	control.rotate(1);
	rotate("hue", lamp, 1, { step: 10 });
	await sleep(100);
	assert.equal(lamp.state.mode, "color");
	assert.equal(dev.actual.scene, null);

	control.rotate(1);
	lamp.setPower(false);
	await sleep(100);
	assert.equal(dev.actual.scene, null);
	lamp.setPower(true);
	await sleep(60);
	assert.equal(dev.actual.scene, lamp.state.scene);
});
