export type VenueId = 'arena' | 'rooftop' | 'midnight';

export type BallSkinId = 'classic' | 'moneyball' | 'obsidian';

export type GameModeId = 'rimbreaker' | 'threepoint' | 'suddendeath' | 'freestyle';

export type ControlScheme = 'meter' | 'swipe';

export type QualityPreset = 'ultra' | 'high' | 'balanced';

export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';

export type ShotQuality = 'perfect' | 'great' | 'good' | 'early' | 'late';

export type PreviewLockStatus = 'swish' | 'bank' | 'rim' | 'miss';

export type AimTargetMode = 'rim' | 'backboard' | 'free';

export interface CourtSpot {
  id: string;
  label: string;
  x: number;
  z: number;
  multiplier: number;
  isThreePointer: boolean;
}

export interface ShotTelemetry {
  id: number;
  made: boolean;
  isSwish: boolean;
  isBankShot: boolean;
  isMoneyBall: boolean;
  isBuzzerBeater: boolean;
  isShatter: boolean;
  pointsAwarded: number;
  distanceMeters: number;
  entryAngleDeg: number;
  releasePct: number;
  shotQuality: ShotQuality;
  aimErrorMeters: number;
  arcPeakMeters: number;
  streakAfter: number;
  calloutTitle: string;
  calloutSubtitle: string;
}

export interface WindState {
  x: number;
  z: number;
  speedMps: number;
  directionDeg: number;
}

export interface GameSnapshot {
  phase: GamePhase;
  mode: GameModeId;
  venue: VenueId;
  skin: BallSkinId;
  controlScheme: ControlScheme;
  quality: QualityPreset;
  aimAssist: boolean;
  trajectoryPreview: boolean;
  muted: boolean;

  score: number;
  highScore: number;
  timeRemaining: number;
  shotActive: boolean;
  streak: number;
  bestStreak: number;
  overdrive: number;
  overdriveReady: boolean;
  glassShattered: boolean;

  lives: number;
  maxLives: number;
  makes: number;
  attempts: number;
  swishes: number;
  shatterCount: number;

  spotLabel: string;
  spotMultiplier: number;
  spotDistanceMeters: number;
  isThreePointer: boolean;

  rackIndex: number;
  rackBallIndex: number;
  totalRacks: number;
  ballsPerRack: number;
  isMoneyBall: boolean;

  meterValue: number;
  meterCharging: boolean;
  isDraggingSwipe: boolean;
  previewLock: PreviewLockStatus;
  aimMode: AimTargetMode;
  aimTargetY: number;
  sweetSpotCenter: number;
  sweetSpotHalfWidth: number;
  aimOffsetX: number;
  maxAimOffsetX: number;

  wind: WindState;
  lastShot: ShotTelemetry | null;
}

export interface PersistedSettings {
  venue: VenueId;
  skin: BallSkinId;
  mode: GameModeId;
  controlScheme: ControlScheme;
  quality: QualityPreset;
  aimAssist: boolean;
  trajectoryPreview: boolean;
  muted: boolean;
}

export type HighScoresMap = Record<GameModeId, number>;
