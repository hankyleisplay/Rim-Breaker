# RIM-BREAKER

High-fidelity 3D WebGL basketball shooting game built with **Three.js**, **TypeScript**, and **Vite**.

## Features
- **240Hz Sub-Stepped Ball Physics & Precision Inverse Ballistic Solver**: Gravity, quadratic air drag, backspin Magnus lift, analytic tilted-torus rim collision, dual-plane swish/bank detection, and real-time trajectory calibration.
- **Real-Time Verlet Cloth Net**: 72-node diamond-knotted basketball net rendered with 3D instanced cords & intersection knots, switching dynamically between braided nylon (indoor arena) and galvanized chain links (street courts).
- **Rim-Breaker Glass Shatter System**: Overdrive charges up to 100% and triggers a dramatic slow-motion camera zoom, 140+ faceted crystalline tempered-glass shard explosion, rim flex, sparks, and crowd roar.
- **3 Distinct Atmospheric Venues**:
  - **Championship Arena (`arena`)**: Lacquered maple hardwood court with subtle patina, volumetric Fresnel spotlights, 4-sided live Jumbotron, courtside LED ribbon boards, tiered seating & camera flashes.
  - **Sunset Rooftop (`rooftop`)**: Golden-hour sky shader, concrete parapet & chain-link perimeter fences, HVAC/water tower silhouettes, city skyline, and long sunset shadows.
  - **Midnight Street (`midnight`)**: Rain-puddled wet asphalt reflecting warm amber sodium streetlamps, falling rain streaks, and urban warehouse skyline.
- **4 Game Modes**:
  - **破框挑戰 (`rimbreaker`)**: 90s rotating hotspots (`2X` bonuses) + Overdrive backboard shatter bonuses.
  - **三分球大賽 (`threepoint`)**: 70s, 5 racks × 5 balls including 2-pt Money Balls.
  - **街頭連進生存 (`suddendeath`)**: 3 lives, escalating shot distance, and outdoor wind gusts.
  - **自由練球 (`freestyle`)**: Open court `WASD` movement, quick spot jumps, live telemetry, and instant Overdrive test button.
- **Procedural PBR Textures & Web Audio Engine**: Zero external asset files—1024×512 pebbled basketball skins (`classic`, `moneyball`, `obsidian`), 2048×2048 court textures, PMREM HDR environments, and synthesized stadium audio with hall reverb.

## Controls
- **Precision Meter Mode (Default)**: Move mouse / `A` `D` to aim laterally; hold Left-Click or `Space` to rise and charge; release inside the Gold Sweet Spot for a `PERFECT` release.
- **Swipe Mode**: Drag upward and release toward the hoop.
- **Freestyle Movement**: `W` `A` `S` `D` or Arrow keys to move around the court (`Q` / `E` or mouse to fine-aim).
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