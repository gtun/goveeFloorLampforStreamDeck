import streamDeck, {
	action,
	SingletonAction,
	type DialAction,
	type DialDownEvent,
	type DialRotateEvent,
	type DidReceiveSettingsEvent,
	type SendToPluginEvent,
	type TouchTapEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";
import { feedback, rotate, type DialKind, type DialSettings } from "./dials.js";
import { GoveeLan } from "./govee.js";
import { isIPv4, LampRegistry, type Lamp } from "./lamp.js";

const log = (msg: string) => streamDeck.logger.warn(msg);
export const lan = new GoveeLan({ log });
const lamps = new LampRegistry(lan, { log });

/** The last lamp IP entered anywhere, so newly added dials point at it without retyping. */
type Globals = { lastIp?: string };
let globals: Globals = {};
let globalsLoaded: Promise<void> | undefined;
const loadGlobals = () =>
	(globalsLoaded ??= streamDeck.settings
		.getGlobalSettings<Globals>()
		.then((g) => void (globals = g ?? {}))
		.catch(() => {}));
async function rememberIp(ip: string) {
	if (globals.lastIp === ip) return;
	globals = { ...globals, lastIp: ip };
	await streamDeck.settings.setGlobalSettings(globals);
}

interface View {
	action: DialAction<DialSettings>;
	settings: DialSettings;
	lamp?: Lamp;
	unsubscribe?: () => void;
}

type PiMessage = { cmd?: string; ip?: string };

class GoveeDial extends SingletonAction<DialSettings> {
	#views = new Map<string, View>();

	constructor(readonly kind: DialKind) {
		super();
	}

	override async onWillAppear(ev: WillAppearEvent<DialSettings>) {
		if (!ev.action.isDial()) return;
		let settings = ev.payload.settings;
		if (!settings.ip) await loadGlobals();
		if (!settings.ip && globals.lastIp) {
			settings = { ...settings, ip: globals.lastIp };
			await ev.action.setSettings(settings);
		}
		this.#attach(ev.action, settings);
	}

	override onWillDisappear(ev: WillDisappearEvent<DialSettings>) {
		this.#views.get(ev.action.id)?.unsubscribe?.();
		this.#views.delete(ev.action.id);
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<DialSettings>) {
		if (!ev.action.isDial()) return;
		const ip = ev.payload.settings.ip?.trim();
		if (ip && isIPv4(ip)) await rememberIp(ip);
		this.#attach(ev.action, ev.payload.settings);
	}

	override onDialRotate(ev: DialRotateEvent<DialSettings>) {
		const view = this.#views.get(ev.action.id);
		if (view?.lamp) rotate(this.kind, view.lamp, ev.payload.ticks, view.settings);
		else void ev.action.showAlert();
	}

	override onDialDown(ev: DialDownEvent<DialSettings>) {
		this.#toggle(ev.action);
	}

	override onTouchTap(ev: TouchTapEvent<DialSettings>) {
		this.#toggle(ev.action);
	}

	#toggle(action: DialAction<DialSettings>) {
		const view = this.#views.get(action.id);
		if (view?.lamp) view.lamp.togglePower();
		else void action.showAlert();
	}

	override async onSendToPlugin(ev: SendToPluginEvent<PiMessage, DialSettings>) {
		const msg = ev.payload;
		if (msg.cmd === "scan") {
			const devices = await lan.scan();
			await streamDeck.ui.sendToPropertyInspector({ cmd: "scanResult", listening: lan.listening, devices: devices.map((d) => ({ ...d })) });
		} else if (msg.cmd === "test" && msg.ip && isIPv4(msg.ip)) {
			const status = await lan.status(msg.ip.trim(), 2000);
			await streamDeck.ui.sendToPropertyInspector({
				cmd: "testResult",
				ip: msg.ip,
				listening: lan.listening,
				status: status ? { ...status, color: { ...status.color } } : null,
			});
		}
	}

	#attach(action: DialAction<DialSettings>, settings: DialSettings) {
		const old = this.#views.get(action.id);
		const ip = settings.ip?.trim() ?? "";
		const lamp = isIPv4(ip) ? lamps.get(ip) : undefined;
		const view: View = { action, settings: { ...settings, ip } };
		if (old?.lamp === lamp && old?.unsubscribe) {
			view.lamp = lamp;
			view.unsubscribe = old.unsubscribe;
		} else {
			old?.unsubscribe?.();
			if (lamp) {
				view.lamp = lamp;
				view.unsubscribe = lamp.subscribe(() => this.#draw(view));
			}
		}
		this.#views.set(action.id, view);
		this.#draw(view);
	}

	#draw(view: View) {
		// The view may have been replaced by a newer one (settings changed); always draw the current one.
		const current = this.#views.get(view.action.id) ?? view;
		const fb = feedback(this.kind, current.lamp?.state ?? null, current.settings);
		current.action.setFeedback({ ...fb }).catch(() => {});
	}
}

@action({ UUID: "com.gtun.goveelan.brightness" })
export class BrightnessDial extends GoveeDial {
	constructor() {
		super("brightness");
	}
}

@action({ UUID: "com.gtun.goveelan.hue" })
export class HueDial extends GoveeDial {
	constructor() {
		super("hue");
	}
}

@action({ UUID: "com.gtun.goveelan.saturation" })
export class SaturationDial extends GoveeDial {
	constructor() {
		super("saturation");
	}
}

@action({ UUID: "com.gtun.goveelan.temperature" })
export class TemperatureDial extends GoveeDial {
	constructor() {
		super("temperature");
	}
}
