# Govee LAN dials for Stream Deck +

Stream Deck + dials, plus a scene key, that control a Govee light over the local network by IP address. They use Govee's LAN API, so there's no API key and no cloud.

| Dial | Turn | Tap screen / press dial |
|---|---|---|
| Brightness | 1–100 % | Power on/off |
| Color Hue | 0–359°, wraps around (switches the light to color mode) | Power on/off |
| Color Saturation | 0–100 % (switches the light to color mode) | Power on/off |
| White Temperature | Kelvin, within the range you set (switches the light to white mode) | Power on/off |
| Scene | Scene, speed or brightness, whichever is highlighted | Screen: see below. Press: power on/off |

**Scene dial.** It plays the lamp's built-in animations. The dial press isn't needed, so it works in a Dial Stack:

- Tap **Scene**, **Speed** or **Bright** at the bottom of the screen to pick what the dial changes. After 5 s without input it goes back to Scene.
- Tap the category name (top left) for the next category. Scenes ticked as favorites in the settings come first.
- Tap the power symbol (top right) for on/off.
- Scenes and speeds are sent once the dial rests for 0.3 s. Speed is gray for scenes where it's fixed.

**Scene Key** (a normal key) starts one scene, with its own speed and brightness if you like. Press it again to go back to the previous color or white.

The scene list is for the H6076 floor lamp. For another model, run `npm run scenes -- <model>` and rebuild.

- **Step per click** is set separately on each dial. Defaults: 5 %, 10°, 5 %, 100 K. Steps land on multiples of the step size, so a 5 % step goes 37 → 40 → 45.
- All dials pointed at the same IP share one state and stay in sync. They poll the light every 10 s, so changes made in the Govee app show up.
- The first turn of a dial for the other mode (for example Temperature while the light shows a color) switches mode at the value you last had.
- Turning any dial while the light is off turns it on.
- Fast spins are merged into the newest value, so the light isn't flooded with packets.

## Setup

1. In the Govee Home app, open the light's settings and turn on **LAN Control**.
2. Drag a dial onto the Stream Deck +. In its settings, click **Find Govee lights on this network** or type the IP, then click **Test**.
   New dials reuse the last IP you entered.
3. Give the light a DHCP reservation in the router so its IP doesn't change.

The plugin listens on UDP 4002 for status and discovery replies. If another Govee plugin holds that port, commands still work, but status and discovery don't.

## Development

```bash
npm install
npm test                # builds, then tests against a simulated Govee light on loopback
npm run install-windows # build, copy into Stream Deck's plugin folder, reload just this plugin
npm run scenes          # re-download the scene list from Govee (sends only the model number)
npm run icons           # re-render PNG icons (needs Chrome/Edge + ImageMagick)
npm run pack            # dist/com.gtun.goveelan.streamDeckPlugin
```

Source: `src/govee.ts` (UDP protocol), `src/lamp.ts` (shared state and send queue), `src/dials.ts` (rotation and touch-strip drawing), `src/scenes.ts` (scene packets), `src/scene-dial.ts` (scene dial and key logic), `src/actions.ts` and `src/scene-actions.ts` (Stream Deck actions). Settings UI: `com.gtun.goveelan.sdPlugin/ui/settings.html`.
