# Spidey Blocks — Autonomous Agent Master Plan

> **Purpose:** Single source of truth for Antigravity (`agy`) to plan, architect, implement, and verify all remaining sprints of **Spidey Blocks** (a stylized low-poly/blocky LEGO-style 3D open-world Spider-Man web-swinging game).

---

## 1. Agent Execution Protocol (MANDATORY)

Read this entire file before writing code. Follow these rules on every sprint:

1. **One Sprint Per Branch:** Never combine multiple sprints into one change. Before starting a sprint, create/switch to its dedicated branch (`git checkout -b sprint-2b`, `sprint-3a`, etc.).
2. **Read Before Editing:** Inspect the relevant existing files first. Never blindly regenerate whole files when targeted modular edits suffice.
3. **Zero-Regression Contract:**
   - **DO NOT** alter Phase 1 core traversal feel in `src/player/physics.js` (pendulum rope constraint, cone-raycast swing anchor search, `18-58 deg` release-boost window, `28 m/s` tangent / `26 m/s` climb wall-run, `2.4x` freefall / `1.8x` swing dive gravity multipliers, empty-sky Web-Zip no-op fallback).
   - **DO NOT** break Sprint 2A states (`ZIP_TO_PERCH`, `PERCHING`, `WALL_STICK`, `SLAM_RECOVERY`) or their animation hooks.
4. **Verification Gate (Required Before Finishing Any Sprint):**
   - Run `npm run build` and ensure exit code `0` with zero bundler or ES module errors.
   - Run a headless Node + Rapier3D assertion script whenever physics, colliders, or mission logic change.
   - Update the **Sprint Status Tracker** at the bottom of this file with branch name, status, and verification notes.
   - Stop after completing one sprint so the user can playtest in the browser and merge before moving to the next sprint (unless explicitly instructed to run multiple sprints).

---

## 2. Hardware & Performance Guardrails (NON-NEGOTIABLE)

Target hardware: **4GB RAM Linux laptop (integrated GPU)** and **budget Android mobile browsers (e.g., Galaxy M05)** at a locked **60 FPS**.

- **Pixel Ratio Cap:** Keep `renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))`.
- **Zero Post-Processing:** No `EffectComposer`, no `UnrealBloomPass`, no SSAO, no screen-space reflections.
- **Lighting Budget:** Keep **one** player-following shadow-casting `DirectionalLight` + ambient/hemisphere lights. Never add shadow-casting `PointLight` or `SpotLight` instances.
- **Draw Call Budget:** Use `THREE.InstancedMesh` (or `THREE.BatchedMesh` for varied building profiles sharing a material) for buildings, rooftop props, park trees, and background traffic.
- **Physics Budget:** Keep the ~90 ambient traffic cars **visual-only** (zero Rapier colliders). Only attach Rapier bodies to active mission vehicles/enemies (max 1 to 6 active entities at a time).
- **Zero Runtime Allocations in Loop:** Pre-allocate and pool all `THREE.Vector3` scratch objects, shockwave rings, trick particles, neon rings, and projectiles. Never call `new THREE.BoxGeometry()` or `new THREE.Mesh()` inside `requestAnimationFrame`.
- **Zero External Binary Assets:** Maintain the cohesive stylized LEGO/blocky aesthetic using procedural geometry, HTML5 Canvas textures, and Web Audio API synthesized SFX. No `.glb`, `.fbx`, `.png`, or `.mp3` dependencies.
- **Dual Input Parity:** Every new gameplay action must work cleanly on both Desktop (`Keyboard + Mouse`) and Mobile (`Touch HUD`) without cluttering the phone screen.

---

## 3. Completed Baseline Architecture

- **Stack:** Vite (`^8.4.0`), Three.js (`^0.187.0`), Rapier3D (`@dimforge/rapier3d-compat ^0.21.0`), Vanilla ES Modules.
- **Existing Files:**
  - `index.html` — Start overlay, HUD (`#speed-display`, `#state-badge`, `#fps-counter`, `#perch-reticle`, toggleable legend), Mobile controls (`joystick-zone`, `btn-swing`, `btn-zip`, `btn-dive`).
  - `src/main.js` — Scene/renderer setup, lighting, main loop, HUD bindings.
  - `src/world/city.js` — 24x24 procedural city grid (`BLOCK_SIZE = 38`, `AVENUE_WIDTH = 26`), instanced buildings across 5 canvas window textures, rooftop props, `perchPoints` + `getBestPerchTarget()`, 90 visual traffic cars.
  - `src/world/fx.js` — Pooled `ShockwaveFX` ring mesh.
  - `src/player/physics.js` — Kinematic character controller + states (`IDLE`, `RUNNING`, `AIRBORNE`, `SWINGING`, `DIVING`, `WALL-RUN`, `WALL_STICK`, `ZIPPING`, `ZIP_TO_PERCH`, `PERCHING`, `SLAM_RECOVERY`).
  - `src/player/model.js` — Articulated blocky LEGO-style Spider-Man + state-driven procedural animations.
  - `src/camera/rig.js` — Spring-damped orbit camera, Rapier wall-clip prevention, dynamic FOV (`65-98 deg`), speed lines, `triggerShake()`.
  - `src/input/controls.js` — Desktop Pointer Lock + Mobile touch joystick/look/buttons.
  - `src/audio/sfx.js` — Procedural Web Audio SFX (thwip, boost whoosh, speed-reactive wind, ground slam).

---

## 4. Planned Directory Structure (Target End-State)

Keep modules small and focused. Add new files cleanly under these directories:

```text
src/
├── main.js
├── audio/
│   └── sfx.js
├── camera/
│   └── rig.js
├── input/
│   └── controls.js
├── player/
│   ├── physics.js
│   ├── model.js
│   └── focus.js           # [Sprint 2B] Air tricks & Focus meter state
├── world/
│   ├── city.js
│   ├── atmosphere.js      # [Sprint 2B] Day / Sunset / Night lighting controller
│   └── fx.js              # Expanded with pooled burst/web/explosion FX
├── ui/
│   ├── minimap.js         # [Sprint 2C] Lightweight 2D Canvas radar
│   └── hud.js             # [Sprint 3A+] Mission banners, timers, boss bar, settings
├── combat/
│   └── system.js          # [Sprint 4A] Web-Strike, Web-Shot, Spider-Sense, Perfect Dodge
└── missions/
    ├── manager.js         # [Sprint 3A] Mission state machine, beacons, localStorage scores
    ├── ringRace.js        # [Sprint 3A] Neon Ring Time-Trials
    ├── carChase.js        # [Sprint 3B] Getaway Car Street Crimes
    ├── rooftopBrawl.js    # [Sprint 4A] Rooftop Thug Encounters
    └── goblinBoss.js      # [Sprint 4B] Sky-Goblin Glider Boss Fight
```

---

## 5. Complete Sprint-by-Sprint Execution Plan

### Sprint 2B — Sprint 2A Hardening, Atmosphere Toggle & Air Tricks
**Goal:** Lock in Sprint 2A edge cases, make the blocky city look dramatically better at sunset/night with zero GPU overhead, and reward high-altitude swinging with Air Tricks + Focus boost.

1. **Sprint 2A Edge-Case Hardening:**
   - **Perch Line-of-Sight Check:** In `src/main.js` / `src/player/physics.js`, after `city.getBestPerchTarget()` returns its single winning candidate, cast **one** Rapier ray from the player's eye position toward the perch point. Reject the lock if a closer building blocks the path so the reticle never locks through skyscrapers.
   - **Mobile Button Consumption:** Ensure tapping Mobile `SWING` during `PERCHING`, `WALL_STICK`, or `SLAM_RECOVERY` consumes the press for Point-Launch / Wall-Kick / Jump-Cancel and does not accidentally start a web-swing on the same frame.
2. **Zero-Cost Atmosphere System (`src/world/atmosphere.js`):**
   - Add 3 presets toggled via `T` key (Desktop) or a compact top-right HUD button (Mobile/Desktop):
     - **NOON:** Crisp blue sky, warm white sun, subtle pale fog.
     - **GOLDEN HOUR (Sunset):** Low-angle directional sun (`elevation ~16 deg`), deep amber-orange directional light, violet/indigo hemisphere fill, warm horizon fog.
     - **NEON NIGHT:** Deep midnight-blue sky/fog, cool moonlight directional light, ramp `emissiveIntensity` on building window materials so city windows glow brightly, and activate bright emissive headlight/taillight quads on the instanced traffic cars.
   - Smoothly interpolate colors and sun angle over `0.6s` using `THREE.Color.lerpColors` when switching presets.
3. **Air Tricks & Focus Boost (`src/player/focus.js`, `src/player/model.js`, `src/input/controls.js`):**
   - While `AIRBORNE` at height `y > 12m` (not swinging/diving), holding `F` (Desktop) or tapping/holding a contextual `TRICK` button (only visible on Mobile when airborne) + directional input performs procedural blocky tricks:
     - Forward: Tuck Front-Flip | Back: Layout Backflip | Left/Right: 360 Corkscrew Spin.
   - Landing a trick cleanly (entering `SWINGING`, `PERCHING`, `WALL-RUN`, or grounded without slamming) banks **Focus** (`0` to `100`) and displays a crisp trick popup (`+15 CORKSCREW`).
   - **Focus Slingshot Burst:** At `>= 50` Focus, pressing `Q` (or tapping the Focus bar on Mobile) consumes `50` Focus to trigger an instant forward/upward velocity surge (`+22 m/s` along camera direction), brief FOV punch, and rising synth chime in `sfx.js`.

---

### Sprint 2C — Landmarks, Central Park, Soft Borders & 2D Minimap
**Goal:** Eliminate the "identical gray grid" disorientation so the player always knows where they are in the city.

1. **City Silhouette Upgrade (`src/world/city.js`):**
   - **Central Block-Park:** Carve out the center 3x3 blocks of the grid into an open green park with grass slabs, stone walkways, a central blocky fountain/monument (with perch points), and instanced blocky trees (trunk + canopy instances).
   - **Stepped Skyscrapers & Landmark Spire:** Give ~20% of tall buildings 2-tier or 3-tier setbacks (using existing instanced box batches so draw calls stay minimal). Place 1 iconic **310m Landmark Spire** bordering Central Park with a glowing beacon tip and rooftop crane perch points.
   - **Soft Map Boundary:** Replace the 280m translucent perimeter walls with a soft aerodynamic boundary. Passing city limits gently applies inward wind force, steers velocity back toward the city, plays wind gust audio, and flashes a subtle HUD notice (`RETURNING TO CITY`).
2. **Lightweight 2D Radar (`src/ui/minimap.js`):**
   - Add a `130x130px` circular HTML5 Canvas minimap in the bottom-left (Desktop) or top-left (Mobile, away from the virtual thumbstick).
   - Pre-render the static city grid + Central Park + Landmark Spire once onto an offscreen canvas buffer.
   - Each frame (or at 30Hz), composite the rotated offscreen map centered on the player, draw the player's directional arrow, and support an extensible `blips[]` array (`{ x, z, color, pulse, icon }`) for Phase 3/4 missions.

---

### Sprint 3A — Core Gameplay Loop: Neon Ring Time-Trials
**Goal:** Introduce the first addictive skill-based objective loop built directly around traversal mastery.

1. **Mission Framework (`src/missions/manager.js`, `src/ui/hud.js`):**
   - Manages active mission state (`FREE_ROAM`, `ACTIVE`, `COMPLETED`, `FAILED`), prevents overlapping missions, renders mission objective HUD (timer, progress counter, medal target), and persists best times/medals to `localStorage`.
   - Renders glowing vertical rooftop start beacons (`THREE.CylinderGeometry`, additive, pooled) and registers their positions as minimap blips. Entering a beacon's radius and pressing `E` (or tapping an on-screen `START` prompt) launches the mission.
2. **Ring Time-Trials (`src/missions/ringRace.js`):**
   - Create 3 distinct deterministic courses tailored to the city layout:
     1. **Midtown Canyon Sprint** (fast low-altitude avenue swinging through traffic)
     2. **Central Park Dive Circuit** (high skyscraper dives skimming over the park)
     3. **Landmark Spire Ascent** (vertical wall-running, web-zips, and point-launches up the 310m spire)
   - Pool 3 glowing `THREE.TorusGeometry` ring meshes (current ring bright cyan/gold, next ring translucent preview) plus a subtle 3D HUD/world chevron pointing toward the active ring.
   - Passing through a ring plays an ascending pitch synth chime, adds a tiny speed/Focus bonus, and advances the waypoint. Pressing `R` during a race restarts instantly from ring 1.

---

### Sprint 3B — Dynamic Street Crimes: High-Speed Getaway Chases
**Goal:** Bring the streets alive with kinetic Spider-Man car chases while keeping ambient traffic dirt-cheap.

1. **Scanner Alert System (`src/missions/carChase.js`):**
   - Periodically during `FREE_ROAM` (or manually triggered via a debug/scanner key `M`), trigger a procedural police-radio static chime in `sfx.js`, a flashing red blip on the minimap, and a crisp HUD alert (`CRIME: GETAWAY VEHICLE`).
2. **Physics Target Vehicle:**
   - Spawn **1 dedicated kinematic/Rapier-collided blocky Getaway Muscle Car** (distinct dark red/black body with blocky roof rack and exhaust trail) + 1 visual-only pursuing blocky police cruiser with alternating red/blue emissive roof bars.
   - The getaway car navigates avenue intersections smoothly at `26-34 m/s`, taking 90-degree turns along valid road lanes.
3. **Takedown Mechanics (Two Ways to Stop It):**
   - **Roof Ride & Web-Down:** Web-Zip directly onto the getaway car's rooftop perch point (uses Sprint 2A's reticle system dynamically tracking the moving car!). Once latched onto the moving roof, rapidly tap `Space` / `SWING` (3 taps within 3s) to fire twin webs anchoring the wheels/chassis to the street, skidding the car to a halt.
   - **Dive Shockwave Takedown:** Execute a Sprint 2A Dive Ground-Slam within `10m` of the car to launch it slightly, spin it out, and disable it immediately.
   - Display `CRIME STOPPED` banner, award full Focus, increment saved Crimes Stopped counter, and despawn cleanly after 3s.

---

### Sprint 4A — Kinetic Rooftop Combat & Spider-Sense
**Goal:** Add fast, agile, Spider-Man-style melee/web combat without clunky tank controls.

1. **Combat System (`src/combat/system.js`, `src/player/model.js`):**
   - **Web-Strike (`Left-Click` / `F` near enemy):** Auto-targets the nearest enemy within `22m` in camera cone, zips Spidey straight in for a kinetic flying kick that knocks the enemy back.
   - **Web-Shot (`Right-Click` tap / `E` in combat):** Fires a fast pooled white web projectile (4 charges, fast recharge). 3 hits wrap a blocky thug in a translucent white web-cube (`WEBBED` state—incapacitated for 6s or instant KO if knocked into a wall/edge).
   - **Spider-Sense & Perfect Dodge:** Before any enemy strikes or fires a slow blocky plasma bolt, render a crisp glowing red zigzag halo around Spidey's head for `0.45s` + sharp audio sting. Pressing Dive/Dodge (`C` / Mobile `DIVE`) inside that window triggers a snappy dodge roll, brief `0.25s` time-dilation (`timeScale = 0.35`), and instant free Web-Shot counter.
   - **Ground-Slam AoE:** Sprint 2A's Dive Ground-Slam knocks back and stuns all enemies within the shockwave radius.
2. **Rooftop Brawl Crimes (`src/missions/rooftopBrawl.js`):**
   - Spawn 3 to 5 blocky rooftop thugs (mix of melee bruisers and ranged blaster thugs) on flat skyscraper rooftops, marked on the minimap.
   - Clearing all thugs completes the encounter and awards Focus + stats.

---

### Sprint 4B — Boss Fight: The Blocky Sky-Goblin
**Goal:** A memorable vertical aerial boss battle combining swinging, dodging, web-yanking, and rooftop combat.

1. **Boss Entity & AI (`src/missions/goblinBoss.js`):**
   - Triggered from a glowing green beacon atop the **310m Landmark Spire**.
   - **Visuals:** Articulated blocky green/purple Goblin riding a sleek blocky V-wing glider with glowing orange thruster trails (pooled particles) and a dedicated top-center Boss Health Bar in `src/ui/hud.js`.
   - **3 Escalating Phases:**
     - *Phase 1 (100%-66% HP):* Circles skyscrapers near the spire, telegraphing and lobbing glowing orange blocky **Pumpkin Bombs** in readable parabolic arcs.
     - *Phase 2 (66%-33% HP):* Faster high-speed strafing runs firing twin laser bursts + wider bomb spreads; drops onto rooftops briefly to taunt/recharge.
     - *Phase 3 (<33% HP):* Aggressive aerial pursuit through skyscraper canyons with frequent glider boost dashes.
   - **Counterplay Loop (How to Damage Him):**
     - **Bomb Yank:** When a Pumpkin Bomb lands or arcs nearby (highlighted with a brief reticle), pressing Web-Zip / Web-Shot grabs and slingshots it right back at the Goblin, stunning his glider for `3.5s`.
     - **Glider Takedown:** While stunned (or during Phase 2 rooftop hovers), a perch/strike reticle locks onto the Goblin—Web-Zip in to land a high-impact combo smash before leaping back off into a swing.
   - Add a pulsing low-synth boss music/tension loop in `src/audio/sfx.js` that resolves on victory.

---

### Sprint 5 — Polish, Gamepad API, PWA & Settings
**Goal:** Turn the prototype into a shippable, installable personal game on both Linux laptop and Android phone.

1. **Gamepad Support (`src/input/controls.js`):**
   - Poll `navigator.getGamepads()` in the update loop with standard PlayStation/Xbox mapping: Left Stick move/steer, Right Stick camera, `R2` Swing, `A/Cross` Jump/Point-Launch, `L2+R2` or `RB` Web-Zip, `L3/B` Dive/Dodge, `Y/Triangle` Web-Strike, `X/Square` Web-Shot/Trick.
2. **Android PWA Setup (`public/manifest.json`, `index.html`):**
   - Add a clean Web App Manifest (`display: "fullscreen"`, `orientation: "landscape"`) and inline SVG blocky Spidey icon so Android Chrome/Brave installs it to the home screen without an address bar.
3. **Settings & Pause Drawer (`src/ui/hud.js`):**
   - Toggleable via `Esc` or gear icon:
     - Graphics preset (`Mobile Low`: shadows off, pixelRatio `1.0`, traffic `45` vs `Desktop High`: shadows on, pixelRatio `1.5`, traffic `90`).
     - Camera sensitivity slider, Master SFX volume slider, Atmosphere selector, Show/Hide FPS & HUD, and Quick Teleport to Central Park / Spire Top.

---

## 6. Sprint Status Tracker (Agent Updates After Every Sprint)

| Sprint | Scope | Branch | Status | Build & Test Verification |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 1** | Core Traversal, Blocky City, Physics, Model, Camera, SFX | `main` | `[x] DONE` | Verified & Playtested |
| **Sprint 2A** | Point-Launch Reticle, Wall-Stick Idle, Dive Ground-Slam | `sprint-2a` | `[x] DONE` | `npm run build` + Node/Rapier assertions passed |
| **Sprint 2B** | 2A Hardening, Day/Sunset/Night Toggle, Air Tricks & Focus | `sprint-2b` | `[ ] TODO` | Pending |
| **Sprint 2C** | Central Park, Stepped Skyscrapers, Spire, Soft Borders, Minimap | `sprint-2c` | `[ ] TODO` | Pending |
| **Sprint 3A** | Mission Framework + 3 Neon Ring Time-Trial Courses | `sprint-3a` | `[ ] TODO` | Pending |
| **Sprint 3B** | Dynamic Getaway Car Street Crimes | `sprint-3b` | `[ ] TODO` | Pending |
| **Sprint 4A** | Rooftop Thug Combat, Web-Shots & Spider-Sense Dodge | `sprint-4a` | `[ ] TODO` | Pending |
| **Sprint 4B** | Sky-Goblin Aerial Boss Fight | `sprint-4b` | `[ ] TODO` | Pending |
| **Sprint 5** | Gamepad API, Android Fullscreen PWA, Settings Drawer | `sprint-5` | `[ ] TODO` | Pending |