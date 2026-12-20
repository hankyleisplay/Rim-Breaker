# RIM-BREAKER

High-fidelity 3D WebGL basketball game built with **Three.js**, **TypeScript**, and **Vite** — featuring pure charge-timing shots (no manual aiming required), articulated 3D athletes, and a full **3v3 Half-Court Match Mode**.

## Features
- **Pure Charge-Timing Shooting**: Hold `Space` or `Left-Click` and release inside the dynamic Gold/Green sweet spot. Sweet-spot width scales dynamically with difficulty (`標準` / `職業`) and defensive contest in 3v3 matches. Zero cursor aiming required.
- **Articulated 3D Basketball Players**: Hierarchical skeletal rigs with breathable woven-mesh jersey textures, team shorts, unique hairstyles/accessories, multi-part high-top sneakers, diegetic floor rings, overhead indicators, and procedural animations (dribble, run, defense shuffle, crossover, jump shot, dunk, block, pass, celebrate).
- **5 Game Modes**:
  - **3v3 半場比賽 (`match3v3`)**: First to 21 points with 6 articulated players (`BREAKERS` vs `TITANS`), 24s shot clock, check-ball, clear-the-arc (`洗球`), directional passing (`E` / Right-Click), crossover (`Q`), sprint (`Shift`), driving dunk/layup, defensive block jumps, steals (`F`), live rebounding, and toggleable `2K` / `Sideline` broadcast cameras (`C`).
  - **破框挑戰 (`rimbreaker`)**: 90s rotating hotspots (`2X` bonuses) + Overdrive backboard shatter bonuses.
  - **三分球大賽 (`threepoint`)**: 70s, 5 racks × 5 balls including 2-pt Money Balls.
  - **街頭連進生存 (`suddendeath`)**: 3 lives, escalating shot distance, and outdoor wind gusts.
  - **自由練球 (`freestyle`)**: Open court `WASD` movement, driving dunks, quick spot jumps, live telemetry, and instant Overdrive test button.
- **240Hz Sub-Stepped Ball Physics & Verlet Cloth Net**: Gravity, quadratic air drag, backspin Magnus lift, analytic tilted-torus rim collision, shared 45° tempered-glass bank physics, 72-node Verlet net (nylon / galvanized chain), and 140+ shard slow-motion backboard shatter.
- **3 Distinct Atmospheric Venues**: Championship Arena (`arena`), Sunset Rooftop (`rooftop`), and Midnight Street (`midnight`).
- **Procedural PBR Textures & Web Audio Engine**: Zero external asset files—1024×512 pebbled basketball skins, 2048×2048 court textures, jersey mesh textures, PMREM HDR environments, and synthesized stadium audio.

## Controls
- **Shoot / Dunk (Pure Timing)**: Hold `Space` or `Left-Click` and release in the Gold/Green sweet spot.
- **3v3 Offense**: `WASD` move • `Shift` sprint • `Q` crossover • `E` / Right-Click pass (or call for pass).
- **3v3 Defense**: `WASD` move • `Shift` sprint • `E` / Right-Click switch defender • `Space` / `Left-Click` block jump • `F` steal.
- **Camera Toggle (3v3)**: `C` toggles between `2K` and `Sideline` broadcast cameras.
- **Freestyle Movement**: `WASD` / Arrow keys to move around the court and drive to the rim to dunk.
- **Pause / Settings**: `Esc` or top-right `設定 / 暫停` button.

## Local Development
```bash
npm install
npm run typecheck
npm run dev
```

To build and preview the production bundle:
```bash
npm run build
npm run preview
```