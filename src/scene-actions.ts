import streamDeck, {
	action,
	SingletonAction,
	type DialAction,
	type DialDownEvent,
	type DialRotateEvent,
	type DidReceiveSettingsEvent,
	type KeyAction,
	type KeyDownEvent,
	type SendToPluginEvent,
	type TouchTapEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";
import { handlePiMessage, lampAt, rememberIp, withLastIp, type PiMessage } from "./actions.js";
import type { Lamp } from "./lamp.js";
import { isPlaying, pressSceneKey, SceneControl, type SceneDialSettings, type SceneKeySettings } from "./scene-dial.js";
import { sceneByCode } from "./scenes.js";

interface DialView {
	control: SceneControl;
	/** Unset while the dial isn't on screen. The control is kept, so its category survives page and stack switches. */
	action?: DialAction<SceneDialSettings>;
	unsubscribe?: () => void;
}

@action({ UUID: "com.gtun.goveelan.scene" })
export class SceneDial extends SingletonAction<SceneDialSettings> {
	#views = new Map<string, DialView>();

	override async onWillAppear(ev: WillAppearEvent<SceneDialSettings>) {
		if (ev.action.isDial()) this.#attach(ev.action, await withLastIp(ev.action, ev.payload.settings));
	}

	override onWillDisappear(ev: WillDisappearEvent<SceneDialSettings>) {
		const view = this.#views.get(ev.action.id);
		if (!view) return;
		view.unsubscribe?.();
		view.unsubscribe = view.action = undefined;
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<SceneDialSettings>) {
		if (!ev.action.isDial()) return;
		await rememberIp(ev.payload.settings.ip);
		this.#attach(ev.action, ev.payload.settings);
	}

	override onDialRotate(ev: DialRotateEvent<SceneDialSettings>) {
		const control = this.#control(ev.action);
		control?.rotate(ev.payload.ticks);
	}

	override onTouchTap(ev: TouchTapEvent<SceneDialSettings>) {
		this.#control(ev.action)?.tap(ev.payload.tapPos);
	}

	override onDialDown(ev: DialDownEvent<SceneDialSettings>) {
		this.#control(ev.action)?.lamp?.togglePower();
	}

	override onSendToPlugin(ev: SendToPluginEvent<PiMessage, SceneDialSettings>) {
		return handlePiMessage(ev.payload);
	}

	/** The dial's control, or an alert on the dial when it has no lamp. */
	#control(action: DialAction<SceneDialSettings>) {
		const control = this.#views.get(action.id)?.control;
		if (control?.lamp) return control;
		void action.showAlert();
	}

	#attach(action: DialAction<SceneDialSettings>, settings: SceneDialSettings) {
		let view = this.#views.get(action.id);
		if (!view) {
			const created: DialView = { control: new SceneControl(() => this.#draw(created)) };
			this.#views.set(action.id, (view = created));
		}
		const v = view;
		v.unsubscribe?.();
		v.action = action;
		v.control.settings = settings;
		v.control.lamp = lampAt(settings.ip);
		v.unsubscribe = v.control.lamp?.subscribe(() => this.#draw(v));
		this.#draw(v);
	}

	#draw(view: DialView) {
		view.action?.setFeedback(view.control.feedback()).catch(() => {});
	}
}

interface KeyView {
	action: KeyAction<SceneKeySettings>;
	settings: SceneKeySettings;
	lamp?: Lamp;
	unsubscribe?: () => void;
	drawn?: string;
}

@action({ UUID: "com.gtun.goveelan.scenekey" })
export class SceneKey extends SingletonAction<SceneKeySettings> {
	#views = new Map<string, KeyView>();

	override async onWillAppear(ev: WillAppearEvent<SceneKeySettings>) {
		if (ev.action.isKey()) this.#attach(ev.action, await withLastIp(ev.action, ev.payload.settings));
	}

	override onWillDisappear(ev: WillDisappearEvent<SceneKeySettings>) {
		this.#views.get(ev.action.id)?.unsubscribe?.();
		this.#views.delete(ev.action.id);
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<SceneKeySettings>) {
		if (!ev.action.isKey()) return;
		await rememberIp(ev.payload.settings.ip);
		this.#attach(ev.action, ev.payload.settings);
	}

	override onKeyDown(ev: KeyDownEvent<SceneKeySettings>) {
		const view = this.#views.get(ev.action.id);
		if (!view || !pressSceneKey(view.lamp, view.settings)) void ev.action.showAlert();
	}

	override onSendToPlugin(ev: SendToPluginEvent<PiMessage, SceneKeySettings>) {
		return handlePiMessage(ev.payload);
	}

	#attach(action: KeyAction<SceneKeySettings>, settings: SceneKeySettings) {
		this.#views.get(action.id)?.unsubscribe?.();
		const view: KeyView = { action, settings, lamp: lampAt(settings.ip) };
		this.#views.set(action.id, view);
		view.unsubscribe = view.lamp?.subscribe(() => this.#draw(view));
		this.#draw(view);
	}

	#draw(view: KeyView) {
		const title = (sceneByCode(view.settings.scene)?.name ?? "Pick a\nscene").replace(/ /g, "\n");
		const state = isPlaying(view.lamp, view.settings) ? 1 : 0;
		if (view.drawn === `${state}${title}`) return;
		view.drawn = `${state}${title}`;
		for (const s of [0, 1] as const) view.action.setTitle(title, { state: s }).catch(() => {});
		view.action.setState(state).catch(() => {});
	}
}
