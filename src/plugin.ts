import streamDeck from "@elgato/streamdeck";
import { BrightnessDial, HueDial, lan, SaturationDial, TemperatureDial } from "./actions.js";
import { SceneDial, SceneKey } from "./scene-actions.js";

streamDeck.actions.registerAction(new BrightnessDial());
streamDeck.actions.registerAction(new HueDial());
streamDeck.actions.registerAction(new SaturationDial());
streamDeck.actions.registerAction(new TemperatureDial());
streamDeck.actions.registerAction(new SceneDial());
streamDeck.actions.registerAction(new SceneKey());

void lan.start();
void streamDeck.connect();
