# Govee LAN for Stream Deck

Control a Govee light from a Stream Deck: brightness, color, white temperature and the light's built-in animated scenes. It talks to the light directly over the local network by IP address, using Govee's LAN API, so there's no API key and no cloud.

There are five dials (Stream Deck +) and one key (any Stream Deck):

| Action | Turn | Tap screen / press |
|---|---|---|
| Brightness dial | 1–100 % | Power on/off |
| Color Hue dial | 0–359°, wraps around (switches the light to color mode) | Power on/off |
| Color Saturation dial | 0–100 % (switches the light to color mode) | Power on/off |
| White Temperature dial | Kelvin, within the range you set (switches the light to white mode) | Power on/off |
| [Scene dial](#scene-dial) | Scene, speed or brightness | Tap: pick what the dial changes. Press: power on/off |
| [Scene Key](#scene-key) | – | Press: start the scene, or stop it |

- **Step per click** is set separately on each dial except Scene. Defaults: 5 %, 10°, 5 %, 100 K. Steps land on multiples of the step size, so a 5 % step goes 37 → 40 → 45.
- Everything pointed at the same IP shares one state and stays in sync. The light is polled every 10 s, so changes made in the Govee app show up (except color changes made while a scene is playing).
- The first turn of a dial for another mode (for example Temperature while the light shows a color) switches mode at the value you last had.
- Turning any dial while the light is off turns it on.
- Fast spins are merged into the newest value, so the light isn't flooded with packets.

## Scenes

The plugin includes Govee's 110 scenes for the **H6076 floor lamp** (Fire, Aurora, Sunset, Thunderstorm…). The lamp runs the animation itself, so a scene keeps playing without the computer.

### Scene dial

```
┌────────────────────────────┐
│ Natural 4/40 ›           ⏻ │
│ Fire                       │
│ [Scene]  [Speed]  [Bright] │
└────────────────────────────┘
```

What you can change is picked by tapping the screen, not by pressing the dial, so it works inside a Dial Stack, which uses the press to switch actions.

- **Scene / Speed / Bright**: tap one, then turn. After 5 s without input the dial goes back to Scene.
- **Category name** (top left): tap for the next category.
- **Power symbol** (top right): tap for on/off.
- **Favorites**: scenes ticked in the dial's settings become the first list.
- The lamp changes once the dial has rested for 0.3 s, so scrolling doesn't start every scene on the way.
- Speed can be changed for 42 of the scenes and is gray for the rest. Each scene remembers its speed until the plugin restarts.

### Scene Key

Starts one scene, with its own speed and brightness if you like, and lights up while it plays. Press it again to go back to the previous color or white.

### Other models

Scenes differ per model. To use another model's, run this and install again:

```bash
npm run scenes -- H6022
```

Govee doesn't document how scene speed works; `scripts/fetch-scenes.mjs` explains what was worked out from its data. Scenes have only been tried on an H6076.

## Setup

1. In the Govee Home app, open the light's settings and turn on **LAN Control**.
2. Drag an action from **Govee LAN** onto your Stream Deck. In its settings, click **Find Govee lights on this network** or type the IP, then click **Test**.
   New dials and keys reuse the last IP you entered.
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
