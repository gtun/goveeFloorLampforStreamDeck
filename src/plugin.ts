import streamDeck from "@elgato/streamdeck";
import { BrightnessDial, HueDial, lan, SaturationDial, TemperatureDial } from "./actions.js";

streamDeck.actions.registerAction(new BrightnessDial());
streamDeck.actions.registerAction(new HueDial());
streamDeck.actions.registerAction(new SaturationDial());
streamDeck.actions.registerAction(new TemperatureDial());

void lan.start();
void streamDeck.connect();
