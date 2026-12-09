import * as THREE from 'three';
import { COURT, HOOP } from '../physics/constants.ts';
import type { BallSkinId } from '../types.ts';

export interface PBRTextureSet {
  map: THREE.Texture;
  bumpMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  dispose: () => void;
}

const COURT_SPAN = COURT.planeMaxX - COURT.planeMinX; // 16.4m (square 1:1 with Z [-1.2, 15.2])

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function worldToCanvas(wx: number, wz: number, size: number): [number, number] {
  const px = ((wx - COURT.planeMinX) / COURT_SPAN) * size;
  const py = ((wz - COURT.planeMinZ) / COURT_SPAN) * size;
  return [px, py];
}

function worldLenToPx(meters: number, size: number): number {
  return (meters / COURT_SPAN) * size;
}

/**
 * Hexagonal leather pebble height field on 2D coordinates (returns 0..1)
 */
function hexPebbleHeight(u: number, v: number): number {
  const s = 1.7320508; // sqrt(3)
  const gx = u;
  const gy = v / (s * 0.5);
  const row = Math.floor(gy);
  const fy = gy - row;
  const shift = (row & 1) * 0.5;
  const col = Math.floor(gx - shift);
  const fx = gx - shift - col;

  let minD2 = 1e9;
  for (let dy = -1; dy <= 1; dy++) {
    const r = row + dy;
    const rShift = (r & 1) * 0.5;
    for (let dx = -1; dx <= 1; dx++) {
      const cx = col + dx + rShift + 0.5 - shift - col;
      const cy = (r + 0.5) * (s * 0.5) - row * (s * 0.5);
      const px = fx - (cx - 0.5);
      const py = fy * (s * 0.5) - cy;
      const d2 = px * px + py * py;
      if (d2 < minD2) minD2 = d2;
    }
  }
  const d = Math.sqrt(minD2);
  // Dome profile for each leather pebble
  return smoothstep(0.46, 0.14, d);
}

/**
 * Triplanar hexagonal pebble sampler on unit sphere normal (nx, ny, nz) to prevent pole pinching
 */
function triplanarPebble(nx: number, ny: number, nz: number, scale: number): number {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  const wx = ax * ax * ax * ax;
  const wy = ay * ay * ay * ay;
  const wz = az * az * az * az;
  const wSum = wx + wy + wz + 1e-6;

  let acc = 0;
  if (wx > 0.01) acc += (wx / wSum) * hexPebbleHeight(ny * scale, nz * scale);
  if (wy > 0.01) acc += (wy / wSum) * hexPebbleHeight(nx * scale, nz * scale);
  if (wz > 0.01) acc += (wz / wSum) * hexPebbleHeight(nx * scale, ny * scale);
  return acc;
}

/**
 * Render crisp offscreen logo mask for spherical projection onto basketball front panel
 */
function createBallLogoMask(w = 320, h = 96): Uint8Array {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 32px "Arial Black", Impact, sans-serif';
  ctx.fillText('RIM-BREAKER', w / 2, h * 0.4);

  ctx.font = '700 14px Arial, sans-serif';
  ctx.fillText('OFFICIAL PRO LEATHER', w / 2, h * 0.72);

  // Subtle decorative horizontal bar
  ctx.fillRect(w * 0.16, h * 0.56, w * 0.68, 2);

  const img = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    mask[i] = img[i * 4 + 3];
  }
  return mask;
}

export function createBasketballTextures(skin: BallSkinId, maxAnisotropy: number): PBRTextureSet {
  const width = 1024;
  const height = 512;
  const albedoData = new Uint8Array(width * height * 4);
  const bumpData = new Uint8Array(width * height * 4);
  const roughData = new Uint8Array(width * height * 4);

  const logoW = 320;
  const logoH = 96;
  const logoMask = createBallLogoMask(logoW, logoH);

  const seamHalfWidth = 0.0165;
  const seamSlopeWidth = 0.009;
  const pebbleScale = 44.0;

  for (let row = 0; row < height; row++) {
    // flipY = false: row 0 -> uv.y = 0 (theta = PI), row height-1 -> uv.y = 1 (theta = 0)
    const uvY = row / (height - 1);
    const theta = (1 - uvY) * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    for (let col = 0; col < width; col++) {
      const uvX = col / width;
      const phi = uvX * Math.PI * 2;

      // Three.js SphereGeometry unit normal
      const nx = -Math.cos(phi) * sinT;
      const ny = cosT;
      const nz = Math.sin(phi) * sinT;

      // Exact geodesic channel distances:
      // 1. Equator (ny = 0)
      const dEquator = Math.abs(ny);
      // 2. Meridian (nz = 0)
      const dMeridian = Math.abs(nz);
      // 3. Curved figure-8 rib: |nx| = 0.48 + 0.24 * (nz^2 - ny^2) / (ny^2 + nz^2)
      const r2 = ny * ny + nz * nz + 1e-6;
      const ribTarget = 0.48 + 0.24 * ((nz * nz - ny * ny) / r2);
      const fRib = Math.abs(nx) - ribTarget;
      // Tangent-plane gradient magnitude for uniform channel width everywhere
      const sx = nx >= 0 ? 1 : -1;
      const dgDny = (-0.96 * ny * nz * nz) / (r2 * r2);
      const dgDnz = (0.96 * nz * ny * ny) / (r2 * r2);
      const gx = sx;
      const gy = -dgDny;
      const gz = -dgDnz;
      const gDotN = gx * nx + gy * ny + gz * nz;
      const tx = gx - gDotN * nx;
      const ty = gy - gDotN * ny;
      const tz = gz - gDotN * nz;
      const gradMag = Math.sqrt(tx * tx + ty * ty + tz * tz) + 1e-4;
      const dRib = Math.abs(fRib) / gradMag;

      const dSeam = Math.min(dEquator, dMeridian, dRib);
      const seamMask = 1 - smoothstep(seamHalfWidth, seamHalfWidth + seamSlopeWidth, dSeam);

      // Subtle beveled lip edge right beside rubber channel
      const lipMask =
        smoothstep(seamHalfWidth, seamHalfWidth + 0.008, dSeam) *
        (1 - smoothstep(seamHalfWidth + 0.008, seamHalfWidth + 0.025, dSeam));

      // Triplanar leather pebbles
      const pebble = triplanarPebble(nx, ny, nz, pebbleScale);
      // Micro organic grain hash
      const hash = Math.sin(nx * 137.1 + ny * 263.7 + nz * 419.3) * 0.5 + 0.5;
      const panelShading = 0.94 + 0.06 * (ny * 0.5 + 0.5);

      // Determine panel ID for Money Ball
      const qy = ny >= 0 ? 1 : 0;
      const qz = nz >= 0 ? 1 : 0;
      const insideRib = Math.abs(nx) < ribTarget ? 1 : 0;
      const panelId = qy * 4 + qz * 2 + insideRib;

      let baseR = 200;
      let baseG = 82;
      let baseB = 26;
      let seamR = 24;
      let seamG = 24;
      let seamB = 27;
      let seamRough = 0.84;
      let leatherRoughBase = 0.52;

      if (skin === 'classic') {
        // Rich deep burnt-orange full-grain leather
        baseR = (198 + pebble * 18 - hash * 12) * panelShading;
        baseG = (82 + pebble * 11 - hash * 7) * panelShading;
        baseB = (28 + pebble * 5 - hash * 4) * panelShading;
        seamR = 22;
        seamG = 22;
        seamB = 24;
        seamRough = 0.88;
        leatherRoughBase = 0.52;
      } else if (skin === 'moneyball') {
        // Official Red / Cream-Ivory / Championship-Navy panels
        const colorSlot = (panelId + (nx < 0 ? 1 : 0)) % 3;
        if (colorSlot === 0) {
          // Deep Crimson Red
          baseR = (196 + pebble * 16 - hash * 10) * panelShading;
          baseG = (34 + pebble * 8 - hash * 5) * panelShading;
          baseB = (38 + pebble * 7 - hash * 5) * panelShading;
        } else if (colorSlot === 1) {
          // Warm Cream Ivory
          baseR = (236 + pebble * 10 - hash * 8) * panelShading;
          baseG = (228 + pebble * 10 - hash * 8) * panelShading;
          baseB = (208 + pebble * 9 - hash * 8) * panelShading;
        } else {
          // Championship Navy
          baseR = (24 + pebble * 10 - hash * 6) * panelShading;
          baseG = (48 + pebble * 12 - hash * 6) * panelShading;
          baseB = (96 + pebble * 14 - hash * 8) * panelShading;
        }
        seamR = 216;
        seamG = 212;
        seamB = 204;
        seamRough = 0.72;
        leatherRoughBase = 0.48;
      } else {
        // Obsidian Pro: Matte charcoal leather + brushed metallic gold channels
        baseR = (34 + pebble * 10 - hash * 5) * panelShading;
        baseG = (36 + pebble * 10 - hash * 5) * panelShading;
        baseB = (42 + pebble * 11 - hash * 5) * panelShading;
        seamR = 224;
        seamG = 172;
        seamB = 64;
        seamRough = 0.28;
        leatherRoughBase = 0.62;
      }

      // Check spherical front-panel embossed logo (nz > 0.75, |nx| < 0.36, ny in [0.06, 0.30])
      let logoAlpha = 0;
      if (nz > 0.72 && Math.abs(nx) < 0.38 && ny > 0.05 && ny < 0.30) {
        const lu = (nx + 0.38) / 0.76;
        const lv = 1 - (ny - 0.05) / 0.25;
        const lx = Math.min(logoW - 1, Math.max(0, Math.floor(lu * logoW)));
        const ly = Math.min(logoH - 1, Math.max(0, Math.floor(lv * logoH)));
        logoAlpha = (logoMask[ly * logoW + lx] / 255) * (1 - seamMask);
      }

      // Mix leather + seam + logo
      let r = baseR * (1 - seamMask) + seamR * seamMask;
      let g = baseG * (1 - seamMask) + seamG * seamMask;
      let b = baseB * (1 - seamMask) + seamB * seamMask;

      if (logoAlpha > 0.02) {
        const goldR = skin === 'moneyball' ? 218 : 232;
        const goldG = skin === 'moneyball' ? 170 : 178;
        const goldB = skin === 'moneyball' ? 68 : 66;
        r = r * (1 - logoAlpha * 0.9) + goldR * (logoAlpha * 0.9);
        g = g * (1 - logoAlpha * 0.9) + goldG * (logoAlpha * 0.9);
        b = b * (1 - logoAlpha * 0.9) + goldB * (logoAlpha * 0.9);
      }

      // Bump height: recessed channels (15), rounded edge lip (235), leather pebbles (95..225)
      const leatherBump = 95 + pebble * 130 + hash * 12;
      const bumpVal =
        leatherBump * (1 - seamMask) * (1 - lipMask * 0.4) +
        235 * lipMask * (1 - seamMask) +
        18 * seamMask -
        logoAlpha * 42;

      // Roughness: pebble peaks are slightly burnished/shinier, valleys are matte, seams depend on skin
      const leatherRough = leatherRoughBase - pebble * 0.16 + hash * 0.05;
      let roughVal = leatherRough * (1 - seamMask) + seamRough * seamMask;
      if (logoAlpha > 0.05) {
        roughVal = roughVal * (1 - logoAlpha) + 0.24 * logoAlpha;
      }

      const idx = (row * width + col) * 4;
      albedoData[idx] = clampByte(r);
      albedoData[idx + 1] = clampByte(g);
      albedoData[idx + 2] = clampByte(b);
      albedoData[idx + 3] = 255;

      const bByte = clampByte(bumpVal);
      bumpData[idx] = bByte;
      bumpData[idx + 1] = bByte;
      bumpData[idx + 2] = bByte;
      bumpData[idx + 3] = 255;

      const rByte = clampByte(roughVal * 255);
      roughData[idx] = rByte;
      roughData[idx + 1] = rByte;
      roughData[idx + 2] = rByte;
      roughData[idx + 3] = 255;
    }
  }

  const configureTex = (tex: THREE.DataTexture, isColor: boolean): THREE.DataTexture => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.flipY = false;
    tex.anisotropy = maxAnisotropy;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const map = configureTex(new THREE.DataTexture(albedoData, width, height, THREE.RGBAFormat), true);
  const bumpMap = configureTex(new THREE.DataTexture(bumpData, width, height, THREE.RGBAFormat), false);
  const roughnessMap = configureTex(new THREE.DataTexture(roughData, width, height, THREE.RGBAFormat), false);

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Draw standard NBA regulation court markings using worldToCanvas alignment
 */
function drawCourtLines(
  ctx: CanvasRenderingContext2D,
  size: number,
  lineColor: string,
  lineWidthMeters = 0.052,
  dashedLowerFt = true
): void {
  const lw = Math.max(2, worldLenToPx(lineWidthMeters, size));
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = lw;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';

  // Outer court rectangle: X in [-7.62, 7.62], Z in [0, 14.32]
  const [x0, z0] = worldToCanvas(-COURT.halfWidth, COURT.baselineZ, size);
  const [x1, z1] = worldToCanvas(COURT.halfWidth, COURT.halfCourtZ, size);
  ctx.strokeRect(x0, z0, x1 - x0, z1 - z0);

  // Outer paint box: X in [-2.44, 2.44], Z in [0, 5.79]
  const [px0, pz0] = worldToCanvas(-COURT.paintHalfWidth, 0, size);
  const [px1, pz1] = worldToCanvas(COURT.paintHalfWidth, COURT.paintDepth, size);
  ctx.strokeRect(px0, pz0, px1 - px0, pz1 - pz0);

  // Inner FT lane lines (X = +-1.83)
  const [ix0] = worldToCanvas(-1.83, 0, size);
  const [ix1] = worldToCanvas(1.83, 0, size);
  ctx.beginPath();
  ctx.moveTo(ix0, pz0);
  ctx.lineTo(ix0, pz1);
  ctx.moveTo(ix1, pz0);
  ctx.lineTo(ix1, pz1);
  ctx.stroke();

  // Lane hash marks
  const hashDepths = [2.13, 2.44, 3.35, 4.27, 5.18];
  ctx.lineWidth = lw * 0.9;
  for (let i = 0; i < hashDepths.length; i++) {
    const [, hy] = worldToCanvas(0, hashDepths[i], size);
    const tick = worldLenToPx(0.18, size);
    const blockH = i === 0 ? worldLenToPx(0.28, size) : lw;
    ctx.fillStyle = lineColor;
    ctx.fillRect(px0 - tick, hy - blockH * 0.5, tick, blockH);
    ctx.fillRect(px1, hy - blockH * 0.5, tick, blockH);
  }
  ctx.lineWidth = lw;

  // Free throw circle centered at (0, 5.79), radius 1.83m
  const [ftCx, ftCy] = worldToCanvas(0, COURT.freeThrowZ, size);
  const ftR = worldLenToPx(COURT.freeThrowCircleRadius, size);
  ctx.beginPath();
  // Upper half (towards half-court, Z > 5.79 -> angle 0..PI in canvas Y-down)
  ctx.arc(ftCx, ftCy, ftR, 0, Math.PI, false);
  ctx.stroke();

  if (dashedLowerFt) {
    ctx.save();
    ctx.setLineDash([worldLenToPx(0.26, size), worldLenToPx(0.24, size)]);
    ctx.beginPath();
    ctx.arc(ftCx, ftCy, ftR, Math.PI, Math.PI * 2, false);
    ctx.stroke();
    ctx.restore();
  }

  // Restricted area arc centered at hoop (0, 1.595), radius 1.22m
  const [hcX, hcY] = worldToCanvas(0, HOOP.rimCenterZ, size);
  const restR = worldLenToPx(COURT.restrictedArcRadius, size);
  ctx.beginPath();
  ctx.arc(hcX, hcY, restR, 0, Math.PI, false);
  ctx.stroke();

  // Backboard baseline projection tick (purely visual cue on baseline)
  const [bbL, bbY] = worldToCanvas(-HOOP.backboardHalfWidth * 0.4, HOOP.backboardFrontZ, size);
  const [bbR] = worldToCanvas(HOOP.backboardHalfWidth * 0.4, HOOP.backboardFrontZ, size);
  ctx.beginPath();
  ctx.moveTo(bbL, bbY);
  ctx.lineTo(bbR, bbY);
  ctx.stroke();

  // 3-Point Line: straight corner lines from Z=0 to threePointCornerBreakZ at X = +-6.71, then arc of R=7.24 centered at (0, 1.595)
  const r3 = worldLenToPx(COURT.threePointRadius, size);
  const [clX, clY0] = worldToCanvas(-COURT.threePointCornerX, 0, size);
  const [crX, crY0] = worldToCanvas(COURT.threePointCornerX, 0, size);
  const [, cBreakY] = worldToCanvas(0, COURT.threePointCornerBreakZ, size);
  const startAngle = Math.atan2(cBreakY - hcY, crX - hcX); // positive small angle ~0.386 rad
  const endAngle = Math.PI - startAngle;

  ctx.beginPath();
  ctx.moveTo(clX, clY0);
  ctx.lineTo(clX, cBreakY);
  ctx.arc(hcX, hcY, r3, endAngle, startAngle, true);
  ctx.lineTo(crX, crY0);
  ctx.stroke();

  // Half-court circles at (0, 14.32)
  const [midX, midY] = worldToCanvas(0, COURT.halfCourtZ, size);
  const midOuterR = worldLenToPx(COURT.centerCircleOuterRadius, size);
  const midInnerR = worldLenToPx(COURT.centerCircleInnerRadius, size);
  ctx.beginPath();
  ctx.arc(midX, midY, midOuterR, Math.PI, Math.PI * 2, false);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(midX, midY, midInnerR, Math.PI, Math.PI * 2, false);
  ctx.stroke();

  // Coach boxes & sideline hash marks
  const [slL, tickY] = worldToCanvas(-COURT.halfWidth, 8.53, size);
  const [slR] = worldToCanvas(COURT.halfWidth, 8.53, size);
  const coachTick = worldLenToPx(0.9, size);
  ctx.beginPath();
  ctx.moveTo(slL, tickY);
  ctx.lineTo(slL + coachTick, tickY);
  ctx.moveTo(slR, tickY);
  ctx.lineTo(slR - coachTick, tickY);
  ctx.stroke();
}

export function createHardwoodCourtTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 2048;
  const rng = seededRandom(20261208);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  // Base fill
  aCtx.fillStyle = '#C8985C';
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(200,200,200)';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(52,52,52)'; // ~0.20 glossy clearcoat
  rCtx.fillRect(0, 0, size, size);

  // Staggered maple hardwood planks running along Z (vertical on canvas)
  const plankWidthPx = worldLenToPx(0.135, size); // ~16.8px wide
  const numCols = Math.ceil(size / plankWidthPx);

  for (let col = 0; col < numCols; col++) {
    const x = col * plankWidthPx;
    let y = -rng() * 140;
    while (y < size) {
      const len = worldLenToPx(0.95 + rng() * 1.35, size);
      // Warm honey / blond / amber maple palette
      const tone = rng();
      const hue = 31 + (rng() - 0.5) * 7;
      const sat = 46 + rng() * 16;
      const light = 54 + (tone - 0.5) * 18;

      aCtx.fillStyle = `hsl(${hue.toFixed(1)}, ${sat.toFixed(1)}%, ${light.toFixed(1)}%)`;
      aCtx.fillRect(x, y, plankWidthPx + 0.5, len + 0.5);

      // Subtle wood grain fibers along plank
      const grainCount = 4 + Math.floor(rng() * 4);
      for (let g = 0; g < grainCount; g++) {
        const gx = x + 1 + rng() * (plankWidthPx - 2);
        const alpha = 0.045 + rng() * 0.055;
        aCtx.strokeStyle = rng() > 0.4 ? `rgba(110, 62, 22, ${alpha})` : `rgba(255, 232, 194, ${alpha})`;
        aCtx.lineWidth = 0.7 + rng() * 1.1;
        aCtx.beginPath();
        aCtx.moveTo(gx, y + 1);
        aCtx.bezierCurveTo(
          gx + (rng() - 0.5) * 2.5,
          y + len * 0.33,
          gx + (rng() - 0.5) * 2.5,
          y + len * 0.66,
          gx + (rng() - 0.5) * 1.5,
          y + len - 1
        );
        aCtx.stroke();
      }

      // Roughness micro-variation per plank (0.16..0.25)
      const rVal = clampByte((0.16 + rng() * 0.09) * 255);
      rCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
      rCtx.fillRect(x, y, plankWidthPx, len);

      // Bump variation per plank + recessed seam grooves
      const bVal = clampByte(188 + (rng() - 0.5) * 32);
      bCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      bCtx.fillRect(x, y, plankWidthPx, len);

      // Plank seams in albedo & bump
      aCtx.strokeStyle = 'rgba(72, 42, 16, 0.24)';
      aCtx.lineWidth = 1;
      aCtx.strokeRect(x + 0.5, y + 0.5, plankWidthPx - 0.5, len - 0.5);

      bCtx.strokeStyle = 'rgb(85,85,85)';
      bCtx.lineWidth = 1.2;
      bCtx.strokeRect(x + 0.5, y + 0.5, plankWidthPx - 0.5, len - 0.5);

      y += len;
    }
  }

  // Translucent stained deep slate-navy key so maple grain remains visible beneath
  const [kx0, kz0] = worldToCanvas(-COURT.paintHalfWidth, 0, size);
  const [kx1, kz1] = worldToCanvas(COURT.paintHalfWidth, COURT.paintDepth, size);
  aCtx.save();
  aCtx.globalCompositeOperation = 'multiply';
  aCtx.fillStyle = '#243C61';
  aCtx.fillRect(kx0, kz0, kx1 - kx0, kz1 - kz0);
  aCtx.restore();

  aCtx.save();
  aCtx.fillStyle = 'rgba(18, 32, 56, 0.58)';
  aCtx.fillRect(kx0, kz0, kx1 - kx0, kz1 - kz0);
  aCtx.restore();

  // Dark obsidian outer court apron (outside playable floor)
  const [cl, ct] = worldToCanvas(-COURT.halfWidth, COURT.baselineZ, size);
  const [cr, cb] = worldToCanvas(COURT.halfWidth, COURT.halfCourtZ, size);
  aCtx.fillStyle = '#12161F';
  aCtx.fillRect(0, 0, size, ct); // behind baseline
  aCtx.fillRect(0, 0, cl, size); // left apron
  aCtx.fillRect(cr, 0, size - cr, size); // right apron
  aCtx.fillRect(0, cb, size, size - cb); // beyond half court

  // Matte apron roughness (~0.45) & smooth bump
  rCtx.fillStyle = 'rgb(112,112,112)';
  rCtx.fillRect(0, 0, size, ct);
  rCtx.fillRect(0, 0, cl, size);
  rCtx.fillRect(cr, 0, size - cr, size);
  rCtx.fillRect(0, cb, size, size - cb);

  // Subtle gold inner key accent + Center Court "RIM-BREAKER" crest
  aCtx.strokeStyle = 'rgba(232, 168, 56, 0.72)';
  aCtx.lineWidth = worldLenToPx(0.035, size);
  aCtx.strokeRect(kx0 + 5, kz0 + 5, kx1 - kx0 - 10, kz1 - kz0 - 10);

  const [midX, midY] = worldToCanvas(0, COURT.halfCourtZ, size);
  const midR = worldLenToPx(COURT.centerCircleOuterRadius, size);
  aCtx.save();
  aCtx.beginPath();
  aCtx.arc(midX, midY, midR - 3, Math.PI, Math.PI * 2);
  aCtx.fillStyle = 'rgba(21, 34, 56, 0.72)';
  aCtx.fill();
  aCtx.fillStyle = 'rgba(232, 168, 56, 0.85)';
  aCtx.textAlign = 'center';
  aCtx.textBaseline = 'middle';
  aCtx.font = `900 ${Math.round(worldLenToPx(0.36, size))}px "Arial Black", sans-serif`;
  aCtx.fillText('RIM-BREAKER', midX, midY - midR * 0.42);
  aCtx.restore();

  // Baseline wordmark in apron
  aCtx.save();
  aCtx.fillStyle = 'rgba(247, 245, 240, 0.85)';
  aCtx.textAlign = 'center';
  aCtx.textBaseline = 'middle';
  aCtx.font = `900 ${Math.round(worldLenToPx(0.46, size))}px "Arial Black", sans-serif`;
  const [baseMidX, baseApY] = worldToCanvas(0, -0.58, size);
  aCtx.fillText('RIM - BREAKER   ARENA', baseMidX, baseApY);
  aCtx.restore();

  // Crisp regulation ivory-white court lines
  drawCourtLines(aCtx, size, '#F7F3EA', 0.052, true);

  // Glossy painted lines slightly smoother in roughness map
  rCtx.save();
  drawCourtLines(rCtx, size, 'rgb(42,42,42)', 0.052, true);
  rCtx.restore();

  // Realistic court patina: subtle sneaker scuffs & higher-wear zones in paint + FT + corners
  const wearSpots: Array<[number, number, number, number]> = [
    [0, 3.2, 2.2, 0.42],
    [0, 5.8, 1.4, 0.39],
    [-6.7, 1.8, 1.3, 0.36],
    [6.7, 1.8, 1.3, 0.36],
    [0, 8.9, 1.6, 0.34],
  ];
  for (const [wx, wz, radM, targetR] of wearSpots) {
    const [cx, cy] = worldToCanvas(wx, wz, size);
    const crPx = worldLenToPx(radM, size);
    const grad = rCtx.createRadialGradient(cx, cy, 0, cx, cy, crPx);
    const rByte = clampByte(targetR * 255);
    grad.addColorStop(0, `rgba(${rByte},${rByte},${rByte},0.65)`);
    grad.addColorStop(1, `rgba(${rByte},${rByte},${rByte},0.0)`);
    rCtx.fillStyle = grad;
    rCtx.beginPath();
    rCtx.arc(cx, cy, crPx, 0, Math.PI * 2);
    rCtx.fill();
  }

  // Faint rubber sneaker scuff arcs in paint
  aCtx.strokeStyle = 'rgba(24, 24, 28, 0.09)';
  rCtx.strokeStyle = 'rgba(130, 130, 130, 0.25)';
  for (let i = 0; i < 65; i++) {
    const sx = (rng() - 0.5) * 9.5;
    const sz = 0.8 + rng() * 7.8;
    const [px, py] = worldToCanvas(sx, sz, size);
    const len = worldLenToPx(0.18 + rng() * 0.32, size);
    const ang = rng() * Math.PI * 2;
    aCtx.lineWidth = 1.5;
    aCtx.beginPath();
    aCtx.moveTo(px, py);
    aCtx.quadraticCurveTo(px + Math.cos(ang + 0.4) * len * 0.5, py + Math.sin(ang + 0.4) * len * 0.5, px + Math.cos(ang) * len, py + Math.sin(ang) * len);
    aCtx.stroke();

    rCtx.lineWidth = 2;
    rCtx.beginPath();
    rCtx.moveTo(px, py);
    rCtx.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len);
    rCtx.stroke();
  }

  const makeTex = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = maxAnisotropy;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const map = makeTex(albedoCanvas, true);
  const bumpMap = makeTex(bumpCanvas, false);
  const roughnessMap = makeTex(roughCanvas, false);

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createRooftopCourtTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 2048;
  const rng = seededRandom(77319);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  // Sun-baked concrete slab base
  aCtx.fillStyle = '#8F8478';
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(155,155,155)';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(206,206,206)'; // ~0.81 rough matte concrete
  rCtx.fillRect(0, 0, size, size);

  // Concrete aggregate blotches
  for (let i = 0; i < 4800; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const rad = 2 + rng() * 16;
    const shade = 115 + Math.floor(rng() * 52);
    aCtx.fillStyle = `rgba(${shade}, ${shade - 8}, ${shade - 15}, ${0.06 + rng() * 0.08})`;
    aCtx.beginPath();
    aCtx.arc(x, y, rad, 0, Math.PI * 2);
    aCtx.fill();

    const bShade = 115 + Math.floor(rng() * 80);
    bCtx.fillStyle = `rgba(${bShade}, ${bShade}, ${bShade}, 0.22)`;
    bCtx.beginPath();
    bCtx.arc(x, y, rad * 0.45, 0, Math.PI * 2);
    bCtx.fill();
  }

  // Concrete slab expansion joints (every ~2.7m)
  const slabStep = worldLenToPx(2.733, size);
  aCtx.strokeStyle = 'rgba(48, 42, 37, 0.45)';
  aCtx.lineWidth = 3;
  bCtx.strokeStyle = 'rgb(45,45,45)';
  bCtx.lineWidth = 4;
  for (let p = slabStep; p < size; p += slabStep) {
    aCtx.beginPath();
    aCtx.moveTo(p, 0);
    aCtx.lineTo(p, size);
    aCtx.moveTo(0, p);
    aCtx.lineTo(size, p);
    aCtx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(p, 0);
    bCtx.lineTo(p, size);
    bCtx.moveTo(0, p);
    bCtx.lineTo(size, p);
    bCtx.stroke();
  }

  // Weathered terracotta key & teal-slate outer apron
  const [cl, ct] = worldToCanvas(-COURT.halfWidth, COURT.baselineZ, size);
  const [cr, cb] = worldToCanvas(COURT.halfWidth, COURT.halfCourtZ, size);
  aCtx.fillStyle = 'rgba(56, 68, 72, 0.78)';
  aCtx.fillRect(0, 0, size, ct);
  aCtx.fillRect(0, 0, cl, size);
  aCtx.fillRect(cr, 0, size - cr, size);
  aCtx.fillRect(0, cb, size, size - cb);

  const [kx0, kz0] = worldToCanvas(-COURT.paintHalfWidth, 0, size);
  const [kx1, kz1] = worldToCanvas(COURT.paintHalfWidth, COURT.paintDepth, size);
  aCtx.fillStyle = 'rgba(176, 84, 52, 0.72)';
  aCtx.fillRect(kx0, kz0, kx1 - kx0, kz1 - kz0);

  // Subtle hairline cracks
  aCtx.strokeStyle = 'rgba(46, 40, 35, 0.42)';
  bCtx.strokeStyle = 'rgb(30,30,30)';
  for (let c = 0; c < 18; c++) {
    let cx = rng() * size;
    let cy = rng() * size;
    let ang = rng() * Math.PI * 2;
    aCtx.lineWidth = 1.2;
    bCtx.lineWidth = 1.8;
    aCtx.beginPath();
    bCtx.beginPath();
    aCtx.moveTo(cx, cy);
    bCtx.moveTo(cx, cy);
    for (let s = 0; s < 8; s++) {
      ang += (rng() - 0.5) * 0.9;
      cx += Math.cos(ang) * (12 + rng() * 24);
      cy += Math.sin(ang) * (12 + rng() * 24);
      aCtx.lineTo(cx, cy);
      bCtx.lineTo(cx, cy);
    }
    aCtx.stroke();
    bCtx.stroke();
  }

  // Crisp weathered cream lines
  drawCourtLines(aCtx, size, 'rgba(244, 236, 218, 0.86)', 0.055, true);

  const makeTex = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = maxAnisotropy;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const map = makeTex(albedoCanvas, true);
  const bumpMap = makeTex(bumpCanvas, false);
  const roughnessMap = makeTex(roughCanvas, false);

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createMidnightCourtTextures(maxAnisotropy: number): PBRTextureSet {
  const size = 2048;
  const rng = seededRandom(998811);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  // Damp dark urban asphalt base
  aCtx.fillStyle = '#21262E';
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = 'rgb(145,145,145)';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(210,210,210)'; // 0.82 damp matte asphalt
  rCtx.fillRect(0, 0, size, size);

  // Asphalt mineral aggregate
  for (let i = 0; i < 9000; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const rad = 1 + rng() * 3.5;
    const v = 24 + Math.floor(rng() * 38);
    aCtx.fillStyle = `rgba(${v}, ${v + 4}, ${v + 10}, 0.35)`;
    aCtx.fillRect(x, y, rad, rad);

    const bv = 90 + Math.floor(rng() * 130);
    bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.35)`;
    bCtx.fillRect(x, y, rad, rad);
  }

  // Painted street court key (slate teal-cobalt)
  const [kx0, kz0] = worldToCanvas(-COURT.paintHalfWidth, 0, size);
  const [kx1, kz1] = worldToCanvas(COURT.paintHalfWidth, COURT.paintDepth, size);
  aCtx.fillStyle = 'rgba(26, 48, 66, 0.72)';
  aCtx.fillRect(kx0, kz0, kx1 - kx0, kz1 - kz0);

  // Worn warm-ivory / sodium-amber court lines
  drawCourtLines(aCtx, size, 'rgba(240, 224, 192, 0.82)', 0.055, true);

  // Organic rain puddles: mirror smooth (roughness ~0.04 = byte 10), flat bump (150), darker wet asphalt
  const puddles: Array<[number, number, number, number]> = [
    [-1.4, 3.8, 2.2, 1.35],
    [2.3, 6.2, 2.6, 1.55],
    [-4.6, 5.1, 1.9, 1.2],
    [0.4, 9.5, 2.8, 1.65],
    [4.9, 2.5, 1.85, 1.25],
    [-3.8, 10.6, 2.1, 1.4],
    [0.0, 1.8, 1.65, 1.05],
  ];

  for (const [wx, wz, rxM, rzM] of puddles) {
    const [cx, cy] = worldToCanvas(wx, wz, size);
    const rx = worldLenToPx(rxM, size);
    const ry = worldLenToPx(rzM, size);
    const lobes = 14;
    const pts: Array<[number, number]> = [];
    for (let k = 0; k < lobes; k++) {
      const ang = (k / lobes) * Math.PI * 2;
      const wobble = 0.74 + rng() * 0.42;
      pts.push([cx + Math.cos(ang) * rx * wobble, cy + Math.sin(ang) * ry * wobble]);
    }

    const drawBlob = (ctx: CanvasRenderingContext2D) => {
      ctx.beginPath();
      const firstMidX = (pts[lobes - 1][0] + pts[0][0]) * 0.5;
      const firstMidY = (pts[lobes - 1][1] + pts[0][1]) * 0.5;
      ctx.moveTo(firstMidX, firstMidY);
      for (let k = 0; k < lobes; k++) {
        const next = pts[(k + 1) % lobes];
        const midX = (pts[k][0] + next[0]) * 0.5;
        const midY = (pts[k][1] + next[1]) * 0.5;
        ctx.quadraticCurveTo(pts[k][0], pts[k][1], midX, midY);
      }
      ctx.closePath();
    };

    // Darken wet asphalt slightly
    aCtx.save();
    drawBlob(aCtx);
    aCtx.fillStyle = 'rgba(8, 11, 16, 0.46)';
    aCtx.fill();
    aCtx.restore();

    // Smooth water surface in bump
    bCtx.save();
    drawBlob(bCtx);
    bCtx.fillStyle = 'rgb(160,160,160)';
    bCtx.fill();
    bCtx.restore();

    // Mirror-gloss puddle roughness (0.04) with feathered damp rim
    rCtx.save();
    drawBlob(rCtx);
    const grad = rCtx.createRadialGradient(cx, cy, Math.min(rx, ry) * 0.25, cx, cy, Math.max(rx, ry) * 1.15);
    grad.addColorStop(0, 'rgba(10, 10, 10, 1.0)');
    grad.addColorStop(0.72, 'rgba(16, 16, 16, 0.96)');
    grad.addColorStop(1, 'rgba(120, 120, 120, 0.0)');
    rCtx.fillStyle = grad;
    rCtx.fill();
    rCtx.restore();
  }

  const makeTex = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = maxAnisotropy;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const map = makeTex(albedoCanvas, true);
  const bumpMap = makeTex(bumpCanvas, false);
  const roughnessMap = makeTex(roughCanvas, false);

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Tempered glass backboard overlay (regulation white perimeter + exact 0.61m x 0.45m shooter's square)
 */
export function createBackboardTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 600;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Subtle tempered glass tint & top highlight gradient
  const glassGrad = ctx.createLinearGradient(0, 0, 0, h);
  glassGrad.addColorStop(0, 'rgba(220, 238, 255, 0.14)');
  glassGrad.addColorStop(0.5, 'rgba(200, 225, 245, 0.06)');
  glassGrad.addColorStop(1, 'rgba(210, 232, 250, 0.12)');
  ctx.fillStyle = glassGrad;
  ctx.fillRect(0, 0, w, h);

  // Outer white regulation border (5.08cm)
  const borderPx = Math.round((0.0508 / HOOP.backboardWidth) * w);
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.94)';
  ctx.lineWidth = borderPx;
  ctx.strokeRect(borderPx * 0.5, borderPx * 0.5, w - borderPx, h - borderPx);

  // Shooter's inner square: X in [-0.305, 0.305], Y in [3.05, 3.50] mapped onto backboard Y in [2.90, 3.97]
  const sqLeft = ((HOOP.backboardHalfWidth - HOOP.shooterSquareHalfWidth) / HOOP.backboardWidth) * w;
  const sqWidth = ((HOOP.shooterSquareHalfWidth * 2) / HOOP.backboardWidth) * w;
  const sqTop = ((HOOP.backboardTopY - HOOP.shooterSquareTopY) / HOOP.backboardHeight) * h;
  const sqHeight = ((HOOP.shooterSquareTopY - HOOP.shooterSquareBottomY) / HOOP.backboardHeight) * h;

  ctx.lineWidth = borderPx;
  ctx.strokeRect(sqLeft, sqTop, sqWidth, sqHeight);

  // Tiny tempered safety stamp at lower right
  ctx.fillStyle = 'rgba(240, 248, 255, 0.42)';
  ctx.font = '700 13px Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('RIM-BREAKER TEMPERED 12MM', w - borderPx - 14, h - borderPx - 12);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Spiderweb radial + concentric fracture texture shown on stressed / remnant glass
 */
export function createCrackOverlayTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 600;
  const rng = seededRandom(5150);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * 0.72;

  // Radial shatter lines
  const rays = 36;
  for (let i = 0; i < rays; i++) {
    let ang = (i / rays) * Math.PI * 2 + (rng() - 0.5) * 0.08;
    let x = cx;
    let y = cy;
    ctx.strokeStyle = `rgba(235, 248, 255, ${0.55 + rng() * 0.35})`;
    ctx.lineWidth = 1.1 + rng() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const steps = 10;
    for (let s = 0; s < steps; s++) {
      ang += (rng() - 0.5) * 0.22;
      const dist = 42 + rng() * 58;
      x += Math.cos(ang) * dist;
      y += Math.sin(ang) * dist;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Concentric spiderweb rings
  for (let r = 34; r < 520; r += 36 + rng() * 28) {
    ctx.strokeStyle = 'rgba(225, 244, 255, 0.52)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    const segs = 28;
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const rr = r * (0.92 + rng() * 0.16);
      const px = cx + Math.cos(a) * rr;
      const py = cy + Math.sin(a) * rr;
      if (s === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Seamless 256x256 diamond chain-link fence texture with transparency
 */
export function createChainLinkTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const step = 32;
  ctx.lineCap = 'round';

  for (let pass = 0; pass < 2; pass++) {
    ctx.strokeStyle = pass === 0 ? 'rgba(38, 42, 48, 0.92)' : 'rgba(188, 198, 210, 0.88)';
    ctx.lineWidth = pass === 0 ? 5.2 : 2.6;

    for (let offset = -size; offset <= size * 2; offset += step) {
      // Diagonal down-right with subtle zigzag weave
      ctx.beginPath();
      for (let t = 0; t <= size; t += 8) {
        const x = offset + t;
        const y = t + Math.sin(t * 0.39) * 1.4;
        if (t === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Diagonal down-left
      ctx.beginPath();
      for (let t = 0; t <= size; t += 8) {
        const x = offset - t;
        const y = t - Math.sin(t * 0.39) * 1.4;
        if (t === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
