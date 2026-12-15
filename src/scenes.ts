// The lamp's built-in animated scenes: lookup, speed levels, and the packets that start one.
import { blePacket } from "./govee.js";
import { SCENE_DATA } from "./scene-data.js";

export interface Scene {
	code: number;
	name: string;
	category: string;
	param: Buffer;
	/** Bytes of `param` that hold a speed, with the values Govee's app offers for each. */
	slots: { at: number; values: number[]; def: number }[];
	/** Number of speed levels; 0 when the speed is fixed. */
	levels: number;
	/** The scene's own speed, 1-based. */
	defaultLevel: number;
}

export const CATEGORIES: { name: string; scenes: Scene[] }[] = SCENE_DATA.map(([category, rows]) => ({
	name: category,
	scenes: rows.map(([code, name, param, rawSlots]) => {
		const slots = rawSlots.map(([at, values, def]) => ({ at, values, def }));
		const main = slots.reduce<Scene["slots"][number] | undefined>((a, b) => (a && a.values.length >= b.values.length ? a : b), undefined);
		return { code, name, category, param: Buffer.from(param, "base64"), slots, levels: main?.values.length ?? 0, defaultLevel: (main?.def ?? 0) + 1 };
	}),
}));

const byCode = new Map(CATEGORIES.flatMap((c) => c.scenes).map((s) => [s.code, s]));
export const sceneByCode = (code: unknown): Scene | undefined => byCode.get(Number(code));
export const FIRST_SCENE = CATEGORIES[0].scenes[0];

export const clampLevel = (scene: Scene, level: number) => Math.max(1, Math.min(scene.levels || 1, Math.round(level)));

/** The scene's payload at a speed level. Parts of a scene with their own speeds all shift by the same amount. */
export function sceneParam(scene: Scene, level = scene.defaultLevel): Buffer {
	const out = Buffer.from(scene.param);
	if (!scene.levels) return out;
	const shift = clampLevel(scene, level) - scene.defaultLevel;
	for (const { at, values, def } of scene.slots) out[at] = values[Math.max(0, Math.min(values.length - 1, def + shift))];
	return out;
}

/** Upload of the payload (a3 packets, the last one numbered ff), then "play scene" (33 05 04 + code). */
export function scenePackets(code: number, param: Buffer): Buffer[] {
	const play = blePacket([0x33, 0x05, 0x04, code & 0xff, code >> 8]);
	if (!param.length) return [play];
	const body = [0x01, 0, 0x02, ...param];
	const count = Math.ceil(body.length / 17);
	body[1] = count;
	const upload = Array.from({ length: count }, (_, i) => blePacket([0xa3, i === count - 1 ? 0xff : i, ...body.slice(i * 17, (i + 1) * 17)]));
	return [...upload, play];
}
