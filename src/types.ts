export type VenueId = 'arena' | 'rooftop' | 'midnight';

export type BallSkinId = 'classic' | 'moneyball' | 'obsidian';

export type GameModeId = 'match3v3' | 'rimbreaker' | 'threepoint' | 'suddendeath' | 'freestyle';

export type DifficultyLevel = 'standard' | 'pro';

export type CameraMode3v3 = '2k' | 'sideline';

export type QualityPreset = 'ultra' | 'high' | 'balanced';

export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';

export type ShotQuality = 'perfect' | 'great' | 'good' | 'early' | 'late';

export type ContestTier = 'open' | 'light' | 'heavy' | 'smothered';

export type TeamId = 'home' | 'away';

export type PlayerRole = 'PG' | 'WING' | 'BIG';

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
  isDunk: boolean;
  pointsAwarded: number;
  distanceMeters: number;
  entryAngleDeg: number;
  releasePct: number;
  shotQuality: ShotQuality;
  contestPct: number;
  contestTier: ContestTier;
  arcPeakMeters: number;
  streakAfter: number;
  calloutTitle: string;
  calloutSubtitle: string;
  scorerTeam?: TeamId;
}

export interface WindState {
  x: number;
  z: number;
  speedMps: number;
  directionDeg: number;
}

export interface Match3v3StateSnapshot {
  homeScore: number;
  awayScore: number;
  targetScore: number;
  shotClock: number;
  possession: TeamId;
  needsClearArc: boolean;
  isOnOffense: boolean;
  userHasBall: boolean;
  activePlayerNumber: number;
  activePlayerRole: PlayerRole;
  stamina: number;
  assists: number;
  rebounds: number;
  blocks: number;
  steals: number;
  dunks: number;
  winner: TeamId | null;
  statusHint: string;
}

export interface GameSnapshot {
  phase: GamePhase;
  mode: GameModeId;
  venue: VenueId;
  skin: BallSkinId;
  difficulty: DifficultyLevel;
  cameraMode: CameraMode3v3;
  quality: QualityPreset;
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
  isDunkCharging: boolean;
  sweetSpotCenter: number;
  sweetSpotHalfWidth: number;
  contestPct: number;
  contestTier: ContestTier;
  meterScreenPos: { x: number; y: number } | null;

  wind: WindState;
  lastShot: ShotTelemetry | null;
  match3v3: Match3v3StateSnapshot | null;
}

export interface PersistedSettings {
  venue: VenueId;
  skin: BallSkinId;
  mode: GameModeId;
  difficulty: DifficultyLevel;
  cameraMode: CameraMode3v3;
  quality: QualityPreset;
  muted: boolean;
}

export type HighScoresMap = Record<GameModeId, number>;
