# SHAI-HULUD — Arrakis Sandworm

**Play Online:** [https://eaksu73.github.io/shai-hulud/](https://eaksu73.github.io/shai-hulud/) *(served as a self-contained single-file HTML build via GitHub Pages; direct download: [`shai-hulud.html`](https://eaksu73.github.io/shai-hulud/shai-hulud.html))*

A modern, *Dune*-inspired **2D & 3D** sandworm arcade web game built with **TypeScript**, **Three.js**, **HTML5 Canvas**, and **Vite**.

Ride a towering sandworm across the dunes of Arrakis with a Fremen perched behind the maw, gripping twin Maker Hooks and leaning dynamically into every turn. Harvest Melange Spice, cross safely over burrowing rival worms, and ambush surfaced Makers inside the Shield Wall.

---

## Features

- **Seamless Live `3D ↔ 2D` Switching** — Toggle anytime (even mid-run) between **3D Arrakis** (Three.js with real-time sun shadows, PBR armored worm hide, volumetric dust plumes, and rolling dunes) and **2D Tactical** (high-contrast aerial Canvas view with seamless wind-rippled sand and liquid-sand wakes). Both views share a single deterministic 60 Hz simulation engine.
- **Authentic Fremen Surface Rider** — Your worm always stays on the surface. A Fremen clad in a dark charcoal stillsuit, sand-khaki headscarf (*ishwan*), and flowing *Jubba* desert cloak rides behind the armored head rings with twin steel Maker Hooks and banks into left and right turns.
- **Burrowing Rival Sandworms & Safe Sub-Sand Crossing** — Rival worms dive beneath the sand and breach back out with fair seismic telegraphing (`TELEGRAPH` ripples and boiling sand mounds). While rival segments are underground (`y < -0.35`), you can safely glide right over them for a **+25 Sub-Sand Crossing** bonus.
- **100% Procedural Graphics & Audio** — Zero external image, model, or audio downloads:
  - Procedural 512×512 PBR worm hide (color, bump, roughness), organic Wadi Rum wind-rippled sand, woven linen *Jubba* cloak texture, radial baleen maw iris, and dust sprites.
  - Procedural Web Audio synthesizer for desert wind, dynamic worm rumble, seismic telegraph thrums, breach bursts, Spice chimes, and takedown booms.
- **Desktop, Tablet & Mobile Controls** — Smooth 360° mouse/keyboard steering and scroll-wheel zoom on desktop; floating thumbstick steering, two-finger pinch-to-zoom, on-screen `−`/`+` zoom buttons, and a radial `BOOST` button on phones and tablets. Supports portrait and landscape orientations with safe-area insets and adaptive mobile 3D resolution/shadow scaling.
- **Offline-Ready PWA** — Production builds (`dist/`) include a Web App Manifest, custom bore-maw icons, and an auto-generated versioned Service Worker for full offline play once loaded over HTTPS.

---

## Gameplay

### Objective & Scoring
- **Harvest Melange Spice** — Collect ambient amber Spice crystals, high-value cyan **Spice Blow** eruptions (every ~24 seconds), and golden remains dropped by defeated rivals. Chaining pickups within **5 seconds** increases your combo multiplier.
- **Safe Sub-Sand Crossing (`+25`)** — Your worm always stays on the surface. When a rival worm dives underneath, crossing over its submerged sand ridge awards a **SUB-SAND** bonus.
- **Rival Takedowns (`+250` / `+500`)** — Cut off the head of a **surfaced** rival so it crashes into your body; it bursts into a rich trail of Melange Spice. Taking down a **Colossus** awards `+500`.
- **Shield Wall** — The desert arena (`radius = 180`) is ringed by rocky cliffs. Striking the Shield Wall ends the run.
- **Classic Self-Collision (Optional)** — Off by default for modern *Slither*-style play; toggle it **On** from the Title screen for a classic Snake challenge.

### Rival Sandworm Archetypes
| Archetype | Behavior | Color / Visual Cue |
| --- | --- | --- |
| **Forager** | Wanders between Spice clusters, occasionally diving to relocate | Warm sienna/brown armored tube |
| **Stalker** | Patrols and dives toward fixed world-space waypoints before breaching | Dark charcoal/ash armored tube |
| **Colossus** | Massive late-game Maker (spawns after `450` Spice); `+500` takedown | Giant weathered pale-brown/ochre tube |

### Burrowing Lifecycle
Every rival worm transitions through a fair, telegraphed state machine:

```
SURFACE → DIVING → SUBMERGED → TELEGRAPH (1.1s warning) → EMERGING → SURFACE
```

- Submerged worms commit to fixed world-space waypoints on dive (they never magnetically drift with your worm or snap-track while underground).
- During `TELEGRAPH`, the rising head remains safely below the collision threshold (`-0.45 < -0.35`) while radiating concentric seismic rings and boiling sand.
- The **Thumper Radar** minimap distinguishes surfaced rivals (solid arcs), submerged rivals (dashed faint lines), telegraphing breaches (pulsing rings), and Spice Blows (cyan dots).

---

## Controls

### Desktop
| Action | Input |
| --- | --- |
| Steer | **Mouse** (follow cursor) or **`A`/`D`** / **`←`/`→`** |
| Spice Boost | **`Space`**, **Left Click**, **`Shift`**, **`W`**, or **`↑`** |
| Zoom In / Out | **Mouse Wheel** (`0.8×` – `1.65×`) or **`−` / `+`** HUD buttons |
| Switch 2D / 3D | **`V`**, **`Tab`**, or top-center **`2D` / `3D`** toggle |
| Pause / Resume | **`P`**, **`Esc`**, or **`❚❚`** button |
| Mute / Unmute Audio | **`M`** or **`♪`** button |

### Mobile & Tablet
| Action | Input |
| --- | --- |
| Steer | **Drag anywhere** on screen (floating thumbstick) |
| Spice Boost | Hold the bottom-right circular **`BOOST`** button |
| Zoom In / Out | **Two-finger pinch** or **`−` / `+`** buttons under the radar |
| Switch 2D / 3D | Tap the **`2D` / `3D`** pill |
| Pause / Audio | Tap **`❚❚`** or **`♪`** under the radar |

---

## Getting Started

### Prerequisites
- **Node.js** `>= 18` and **npm**

### Install & Run Locally
```bash
npm install
npm run dev
```

- **Local PC**: `http://localhost:5179/`
- **Phone / Tablet on the same Wi-Fi**: `http://<your-computer-lan-ip>:5179/` (printed by Vite as `Network:`).
  - On Windows, if your phone cannot reach the dev server, allow inbound TCP port `5179` (or Node.js) for **Private** networks in Windows Defender Firewall.

### Available Scripts
| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite dev server on port `5179` with LAN access (`host: true`) |
| `npm run typecheck` | Run strict TypeScript type checking (`tsc --noEmit`) |
| `npm test` | Run Vitest unit & asset tests (`17` tests across `2` files) |
| `npm run build` | Build production bundle into `dist/` and generate versioned `dist/sw.js` |
| `npm run build:standalone` | Build self-contained single-file HTML into `dist-standalone/shai-hulud.html` |
| `npm run preview` | Preview the production build locally on port `4173` (`host: true`) |

---

## Deploying & Offline PWA Usage

`vite.config.ts` builds with `base: './'` and automatically emits a SHA-256 versioned Service Worker (`dist/sw.js`) precaching the HTML shell, hashed JS/CSS bundle, manifest, and app icons.

1. Run `npm run build`.
2. Deploy the static **`dist/`** directory to any **HTTPS** host (e.g., GitHub Pages, Cloudflare Pages, Vercel, or Netlify).
3. Open the HTTPS URL once on your phone or tablet (and optionally choose **Add to Home Screen**).
   - *Note*: Mobile Safari and Chrome only activate Service Workers over **`https://`** (or `localhost`), not plain `http://<lan-ip>`. Once cached over HTTPS, the game launches and plays completely offline.

Dev mode (`npm run dev`) intentionally skips Service Worker registration so live development is never cached.

---

## Project Structure

```text
├── public/
│   ├── manifest.webmanifest      # Installable PWA manifest
│   ├── icon.svg                  # Vector sandworm bore-maw emblem
│   ├── icon-192.png              # 192×192 app icon
│   ├── icon-512.png              # 512×512 app icon
│   └── apple-touch-icon.png      # 180×180 iOS home screen icon
├── src/
│   ├── game/
│   │   ├── ai.ts                 # Rival worm AI & burrowing state machine
│   │   ├── audio.ts              # Procedural Web Audio synthesizer
│   │   ├── config.ts             # Tunable gameplay, camera, zoom & palette constants
│   │   ├── input.ts              # Keyboard, mouse, floating touch joystick & pinch input
│   │   ├── mobile.ts             # Portrait/tablet camera framing & touch math helpers
│   │   ├── simulation.ts         # Headless fixed-60Hz simulation & collision engine
│   │   ├── terrain.ts            # Deterministic dune height & normal field
│   │   ├── types.ts              # Shared domain & event types
│   │   └── __tests__/
│   │       ├── pwa.test.mjs      # Manifest & icon integrity test
│   │       └── simulation.test.ts# Simulation, physics, AI, zoom & touch tests
│   ├── renderers/
│   │   ├── renderer.ts           # Common IGameRenderer interface
│   │   ├── renderer3d.ts         # Three.js 3D Arrakis renderer
│   │   └── renderer2d.ts         # Canvas 2D aerial tactical renderer
│   ├── ui/
│   │   └── hud.ts                # HUD, overlays, touch boost ring & Thumper Radar
│   ├── styles/
│   │   └── main.css              # Arrakis glassmorphism & responsive mobile/tablet CSS
│   ├── main.ts                   # Bootstrap, game loop, renderer switch & SW registration
│   └── vite-env.d.ts             # Vite client type declarations
├── index.html                    # App shell, HUD markup & PWA meta tags
├── tsconfig.json                 # Strict TypeScript config
└── vite.config.ts                # Dev/preview ports & build-time PWA Service Worker plugin
```

### Tuning Gameplay
Most gameplay and visual balance knobs live in [`src/game/config.ts`](src/game/config.ts): arena radius, worm speed/boost/inertia, segment spacing, burrow timing, Spice Blow frequency, scoring bonuses, zoom bounds, and worm color palettes.

---

## Tech Stack

- **[TypeScript](https://www.typescriptlang.org/)** `5.7` (strict mode)
- **[Three.js](https://threejs.org/)** `0.172` (3D rendering)
- **[Vite](https://vite.dev/)** `6.0` (dev server, bundling & inline PWA Service Worker generator)
- **[Vitest](https://vitest.dev/)** `2.1` (unit & asset tests)
- **Web Audio API** & **HTML5 Canvas 2D**

---

## Disclaimer & License

**SHAI-HULUD** is a non-commercial fan tribute inspired by Frank Herbert's *Dune* universe and the *Dune* films. *Dune*, *Arrakis*, *Fremen*, *Shai-Hulud*, and related terms are trademarks/properties of their respective owners.

Licensed under the **MIT License** — see [`LICENSE`](./LICENSE) for full terms, scope notice, and the bundled `three.js` MIT license.
