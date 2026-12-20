import * as THREE from 'three';
import type { TeamId } from '../types.ts';

export interface JerseyTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

const jerseyCache = new Map<string, JerseyTextureSet>();
const shortsCache = new Map<TeamId, THREE.CanvasTexture>();
let sharedMeshBump: THREE.CanvasTexture | null = null;

function getSharedMeshBump(maxAnisotropy: number): THREE.CanvasTexture {
  if (sharedMeshBump) return sharedMeshBump;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgb(160,160,160)';
  ctx.fillRect(0, 0, size, size);

  // Breathable athletic micro-perforation mesh grid
  ctx.fillStyle = 'rgb(95,95,95)';
  for (let y = 0; y < size; y += 6) {
    const offset = ((y / 6) & 1) * 3;
    for (let x = offset; x < size; x += 6) {
      ctx.beginPath();
      ctx.arc(x, y, 1.35, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  sharedMeshBump = tex;
  return tex;
}

/**
 * Generates 512x512 jersey albedo aligned so after geometry.rotateY(Math.PI):
 * - u = 0.5 (x = 256) => FRONT (+Z)
 * - u = 0.25 / 0.75 (x = 128 / 384) => SIDE PANELS
 * - u = 0.0 / 1.0 (x = 0 / 512) => BACK (-Z, seamlessly wrapped!)
 */
export function createJerseyTextures(
  team: TeamId,
  jerseyNumber: number,
  maxAnisotropy: number
): JerseyTextureSet {
  const key = `${team}-${jerseyNumber}`;
  const cached = jerseyCache.get(key);
  if (cached) return cached;

  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const isHome = team === 'home';
  const bodyColor = isHome ? '#141923' : '#F2EEE5';
  const accentColor = isHome ? '#E8A838' : '#C8282B';
  const trimSecondary = isHome ? '#F7F5F0' : '#182438';
  const wordmark = isHome ? 'BREAKERS' : 'TITANS';
  const numStr = String(jerseyNumber);

  // Base breathable fabric tone
  ctx.fillStyle = bodyColor;
  ctx.fillRect(0, 0, w, h);

  // Subtle vertical jersey seam shading gradient
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, isHome ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.16)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle athletic mesh dots
  ctx.fillStyle = isHome ? 'rgba(255,255,255,0.035)' : 'rgba(20,25,35,0.035)';
  for (let y = 4; y < h; y += 8) {
    const off = ((y / 8) & 1) * 4;
    for (let x = off; x < w; x += 8) {
      ctx.fillRect(x, y, 2, 2);
    }
  }

  // Side accent panels (x = 128 and x = 384)
  for (const sx of [128, 384]) {
    ctx.fillStyle = accentColor;
    ctx.fillRect(sx - 20, 48, 40, h - 56);
    ctx.fillStyle = trimSecondary;
    ctx.fillRect(sx - 24, 48, 4, h - 56);
    ctx.fillRect(sx + 20, 48, 4, h - 56);
  }

  // Collar trim band at top
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, 0, w, 26);
  ctx.fillStyle = trimSecondary;
  ctx.fillRect(0, 26, w, 8);

  // Bottom hem piping
  ctx.fillStyle = trimSecondary;
  ctx.fillRect(0, h - 16, w, 6);
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, h - 10, w, 10);

  // V-neck collar notch centered on FRONT (x = 256)
  ctx.beginPath();
  ctx.moveTo(212, 0);
  ctx.lineTo(256, 86);
  ctx.lineTo(300, 0);
  ctx.closePath();
  ctx.fillStyle = isHome ? '#0c0f15' : '#1b263b';
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = accentColor;
  ctx.stroke();

  // FRONT Wordmark & Number (centered at x = 256)
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = '900 34px "Arial Black", Impact, sans-serif';
  ctx.fillStyle = accentColor;
  ctx.fillText(wordmark, 256, 152);

  ctx.font = '900 128px "Arial Black", Impact, sans-serif';
  ctx.lineWidth = 6;
  ctx.strokeStyle = trimSecondary;
  ctx.strokeText(numStr, 256, 268);
  ctx.fillStyle = isHome ? '#F7F5F0' : '#182438';
  ctx.fillText(numStr, 256, 268);

  // Tiny gold championship crest tag above back neck
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, 56, 22, 12);
  ctx.fillRect(w - 22, 56, 22, 12);

  // BACK Name Bar & Large Jersey Number (split seamlessly across x = 0 and x = 512)
  const playerNames: Record<number, string> = {
    0: 'MERCER',
    7: 'KAI',
    34: 'VANCE',
    3: 'COLE',
    11: 'SATO',
    23: 'REYES',
  };
  const lastName = playerNames[jerseyNumber] ?? (isHome ? 'BREAKER' : 'TITAN');

  for (const bx of [0, w]) {
    ctx.font = '800 30px "Arial Black", sans-serif';
    ctx.fillStyle = isHome ? '#E8A838' : '#182438';
    ctx.fillText(lastName, bx, 122);

    ctx.font = '900 176px "Arial Black", Impact, sans-serif';
    ctx.lineWidth = 7;
    ctx.strokeStyle = isHome ? '#E8A838' : '#C8282B';
    ctx.strokeText(numStr, bx, 272);
    ctx.fillStyle = isHome ? '#F7F5F0' : '#182438';
    ctx.fillText(numStr, bx, 272);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = maxAnisotropy;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const set: JerseyTextureSet = {
    map,
    bumpMap: getSharedMeshBump(maxAnisotropy),
  };
  jerseyCache.set(key, set);
  return set;
}

export function createShortsTexture(team: TeamId, maxAnisotropy: number): THREE.CanvasTexture {
  const cached = shortsCache.get(team);
  if (cached) return cached;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const isHome = team === 'home';
  const body = isHome ? '#141923' : '#F2EEE5';
  const accent = isHome ? '#E8A838' : '#C8282B';
  const trim = isHome ? '#F7F5F0' : '#182438';

  ctx.fillStyle = body;
  ctx.fillRect(0, 0, size, size);

  // Waistband
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, size, 32);
  ctx.fillStyle = trim;
  ctx.fillRect(0, 32, size, 8);

  // Bottom hem stripes
  ctx.fillStyle = trim;
  ctx.fillRect(0, size - 24, size, 8);
  ctx.fillStyle = accent;
  ctx.fillRect(0, size - 16, size, 16);

  // Side leg stripes
  for (const sx of [64, 192]) {
    ctx.fillStyle = accent;
    ctx.fillRect(sx - 12, 36, 24, size - 52);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAnisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  shortsCache.set(team, tex);
  return tex;
}
