# Folio 2019 — VR port

An unofficial WebXR port of [Bruno Simon](https://bruno-simon.com)'s 2019
portfolio ([original repository](https://github.com/brunosimon/folio-2019))
for Meta Quest 3: drive the car in first person, with controllers or with
your hands (steering wheel, gear lever, door handles, wrist menu).

All credit for the original website, its design, code, models and sounds
goes to Bruno Simon. This fork only adds the VR mode and keeps the original
MIT license (see `license.md`).

## Deploy (Vercel or any static host)

WebXR needs HTTPS, which Vercel provides. Import the repository in Vercel,
pick the `vr-port` branch; the Vite preset works as is (build command
`npm run build`, output directory `dist`). Visitors open the URL in Quest
Browser and press **Enter VR**; desktop visitors get the original site.

## Setup
Download [Node.js](https://nodejs.org/en/download/).
Run this followed commands:

``` bash
# Install dependencies
npm install

# Serve at localhost:1234
npm run dev

# Build for production in the dist/ directory
npm run build
```

## VR mode (Meta Quest 3)

The website also runs as a first-person WebXR experience in Quest Browser.
When the page is opened in a VR-capable browser, an **Enter VR** button
appears at the bottom of the screen. Nothing changes for desktop visitors.

### Run it on a Quest

USB (simplest; `http://localhost` counts as a secure context):

```bash
npm run dev
metavr adb reverse tcp:5173 tcp:5173
metavr device browser http://localhost:5173
```

Wi-Fi (headset on the same network):

```bash
npm run dev:https   # self-signed HTTPS, accept the warning once in Quest Browser
```

then open the printed `https://<your-lan-ip>:5173` URL in Quest Browser.

### Test without a headset

Open `http://localhost:5173/?emulate`. Meta's Immersive Web Emulation Runtime
(IWER) emulates a Quest 3 with Touch controllers; use the DevUI overlay, or
script it from the console with `xrTest`:

```js
await xrTest.enter()
await xrTest.tap('left', 'y-button')   // call the car / get in
xrTest.press('right', 'trigger', 1)    // gas
xrTest.stick('left', -0.5, 0)          // steer left
```

### Controls

| On foot | | In the car | |
|---|---|---|---|
| Left stick | Walk (head relative), click to run | Right trigger | Gas (analog) |
| Right stick left / right | Snap turn 30° (or smooth) | Left trigger | Brake / reverse (analog) |
| Right stick forward | Aim teleport, release to jump | Left stick | Steer (analog) |
| Grip | Grab & throw (touch it, or point at it to pull it in) | Right grip | Boost |
| Trigger | Point & select zones and menu buttons | Left grip | Handbrake |
| A | Use the zone you stand in | A | Use the zone you drive into |
| Y | Get in the car, or call it when far | B | Horn |
| B | Menu (controls + comfort settings) | X | Recenter seat |
| | | Y | Get out |
| | | Left stick click | Flip the car upright |
| | | Right stick click | Change view: cockpit → chase → top-down |
| | | Right stick | Orbit (45° snaps) and zoom in chase / top-down |

### Hand tracking (no controllers)

Put the controllers down: hands are tracked and drawn.

| Gesture | On foot | In the car |
|---|---|---|
| Point + pinch | Select menus, zones, the "Get in" prompt | Select menus |
| Fist (or pinch) on an object | Grab and throw; pinch while pointing pulls it to you | Hold the steering wheel: turn it to steer, hands on the wheel = gas, let go = brake |
| Fist (or pinch) on the gear lever | | Push it forward for D, pull it back for R (console, right hand) |
| Fist (or pinch) on a door handle | Outside handle on the driver's door: get in | Inside handle on the driver's door: get out |
| Hold a left pinch, release | Teleport | |
| Left palm toward your face | Wrist menu: Get in / Call car, Use zone, Menu, Turn | Wrist menu: View, Horn, Flip car, Get out |
| Right index poke | Press wrist-menu buttons | Press wrist-menu buttons |

In the chase and top-down views there is no wheel in reach: hold two fists like an
invisible wheel (right hand lower = turn right). Letting go brakes to a stop in
about 2.5 s from 50 km/h; reverse is capped at 20 km/h. The door handles also
work with a controller's grip, and light up when a hand is close enough.

### How it works

- `src/javascript/XR/` holds everything VR. The original engine (three.js +
  cannon physics) is unchanged in behavior.
- The world is Z-up in world units; VR is Y-up meters. The VR rig is rotated
  +90° on X and scaled by `1 / worldScale`, so the camera and controllers land
  directly in world space. World scale is 1.5 (the car feels like a real car).
- You are a sphere body in the same physics world as the car and the props,
  so walls block you and you push things. Real room-scale steps move the body;
  if it is blocked, the view is pushed back.
- In the car the view follows position and heading only. Pitch, roll and
  suspension bounce are filtered out (stable horizon). A comfort vignette
  tightens on turns, hard acceleration and while walking with the stick.
- Three driving views: the cockpit, a chase camera, and a top-down view at
  the website's original angle so the text on the ground reads upright.
  Outside views follow the car on the ground (no bounce), orbit in snaps and
  switch behind a short fade.
- The driver sits in a real cabin (`XRCockpit.js`, left-hand drive): a
  dashboard with a live speedometer and a controls screen, a tinted
  windshield with A-pillars, doors with sills and side windows, a roof, side
  and rear-view mirrors, seats and a console. While driving, the original
  open-jeep body is clipped away behind the windshield so only its hood,
  headlights and antenna show through the glass. From outside the car is
  unchanged.
- Matcap shading uses a fixed virtual camera in VR, so the lighting doesn't
  swim when you turn your head and the look matches the website.
- The website's screen-space background is replaced by a ground plane that
  fades into a sky dome in the same palette.
- Sharpness: MSAA, 1.3× eye-buffer resolution, light fixed foveation, 90 Hz,
  trilinear + anisotropic texture filtering, and keyboard labels redrawn at 4×
  resolution with controller hints.
- Draw calls: static scenery is merged per material and 30-unit cell, repeated
  props (124 bricks, ...) are instanced, and all blob shadows are one
  instanced draw. That's about 110 draws per eye, down from about 176.

### Tuning (URL parameters)

`?scale=1.5` world scale · `?fb=1.3` eye-buffer scale · `?fov=0.3` fixed
foveation (0–1) · `?hz=90` target refresh rate. Other values live in
`src/javascript/XR/XRConfig.js` (speeds, seat position, grab range...).
