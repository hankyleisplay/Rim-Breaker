import type { CourtSpot } from '../types.ts';

// Exact regulation NBA court dimensions in meters (Y-Up, X width, Z depth from baseline)
export const COURT = {
  width: 15.24,
  halfWidth: 7.62,
  halfLength: 14.32,
  baselineZ: 0.0,
  halfCourtZ: 14.32,

  // Textured court plane world bounds (slightly wider than sidelines for apron overlap)
  planeMinX: -8.2,
  planeMaxX: 8.2,
  planeMinZ: -1.2,
  planeMaxZ: 15.2,

  paintHalfWidth: 2.44,
  paintDepth: 5.79,
  freeThrowZ: 5.79,
  freeThrowCircleRadius: 1.83,
  restrictedArcRadius: 1.22,
  centerCircleOuterRadius: 1.83,
  centerCircleInnerRadius: 0.61,

  threePointRadius: 7.24,
  threePointCornerX: 6.71,
  // Where 3pt arc meets straight corner line: hoopZ + sqrt(7.24^2 - 6.71^2)
  threePointCornerBreakZ: 1.595 + Math.sqrt(7.24 * 7.24 - 6.71 * 6.71),
} as const;

export const HOOP = {
  backboardFrontZ: 1.22,
  backboardThickness: 0.035,
  backboardWidth: 1.83,
  backboardHalfWidth: 0.915,
  backboardHeight: 1.07,
  backboardBottomY: 2.90,
  backboardTopY: 3.97,
  backboardCenterY: 3.435,

  shooterSquareHalfWidth: 0.305,
  shooterSquareBottomY: 3.05,
  shooterSquareTopY: 3.50,

  rimHingeX: 0.0,
  rimHingeY: 3.048,
  rimHingeZ: 1.3664,

  rimCenterX: 0.0,
  rimCenterY: 3.048,
  rimCenterZ: 1.595,

  rimInnerRadius: 0.2286,
  rimTubeRadius: 0.0105,
  rimCenterlineRadius: 0.2286 + 0.0105, // 0.2391m

  stanchionPostZ: -0.95,
  stanchionRadius: 0.14,
} as const;

export const BALL = {
  radius: 0.1213,
  massKg: 0.6237,
  floorRestitution: 0.76,
  backboardRestitution: 0.64,
  rimRestitution: 0.56,
  airDragCoeff: 0.022, // quadratic drag acceleration factor (1/m)
  magnusCoeff: 0.0052, // realistic subtle lift from backspin
  releaseHeightStanding: 2.16,
  jumpLiftMeters: 0.38,
} as const;

export const PHYSICS = {
  fixedDt: 1 / 240,
  gravity: 9.81,
  maxSubStepsPerFrame: 24,
} as const;

// 5 official 3-Point Contest spots around the 3-pt perimeter (at ~7.55m from rim)
export const THREE_POINT_SPOTS: readonly CourtSpot[] = [
  { id: 'left-corner', label: '左底角三分', x: -6.92, z: 1.85, multiplier: 1, isThreePointer: true },
  { id: 'left-wing', label: '左翼 45°', x: -5.42, z: 6.95, multiplier: 1, isThreePointer: true },
  { id: 'top-key', label: '弧頂三分', x: 0.0, z: 9.15, multiplier: 1, isThreePointer: true },
  { id: 'right-wing', label: '右翼 45°', x: 5.42, z: 6.95, multiplier: 1, isThreePointer: true },
  { id: 'right-corner', label: '右底角三分', x: 6.92, z: 1.85, multiplier: 1, isThreePointer: true },
];

// Rim-Breaker dynamic hotspots (mix of mid-range, FT, 3pt, and deep logo spots)
export const RIM_BREAKER_SPOTS: readonly CourtSpot[] = [
  { id: 'ft-line', label: '罰球線中距離', x: 0.0, z: 5.85, multiplier: 1, isThreePointer: false },
  { id: 'left-elbow', label: '左肘區跳投', x: -2.45, z: 5.75, multiplier: 1, isThreePointer: false },
  { id: 'right-elbow', label: '右肘區跳投', x: 2.45, z: 5.75, multiplier: 1, isThreePointer: false },
  { id: 'left-wing-3', label: '左翼三分熱區', x: -5.25, z: 7.05, multiplier: 1, isThreePointer: true },
  { id: 'top-key-3', label: '弧頂三分冷箭', x: 0.0, z: 9.15, multiplier: 1, isThreePointer: true },
  { id: 'right-wing-3', label: '右翼三分熱區', x: 5.25, z: 7.05, multiplier: 1, isThreePointer: true },
  { id: 'left-corner-3', label: '左底角雙倍熱點', x: -6.90, z: 1.95, multiplier: 2, isThreePointer: true },
  { id: 'right-corner-3', label: '右底角雙倍熱點', x: 6.90, z: 1.95, multiplier: 2, isThreePointer: true },
  { id: 'deep-logo', label: 'Logo 超遠雙倍區', x: 0.0, z: 11.45, multiplier: 2, isThreePointer: true },
];

// Freestyle quick-jump presets
export const FREESTYLE_SPOTS: readonly CourtSpot[] = [
  { id: 'free-throw', label: '罰球線', x: 0.0, z: 5.85, multiplier: 1, isThreePointer: false },
  { id: 'bank-angle', label: '45° 擦板甜區', x: 3.15, z: 4.55, multiplier: 1, isThreePointer: false },
  { id: 'top-three', label: '弧頂三分線', x: 0.0, z: 9.15, multiplier: 1, isThreePointer: true },
  { id: 'corner-three', label: '底角三分線', x: -6.90, z: 1.95, multiplier: 1, isThreePointer: true },
  { id: 'logo-deep', label: '半場 Logo 砲', x: 0.0, z: 12.10, multiplier: 2, isThreePointer: true },
];
