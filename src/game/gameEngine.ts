import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import {
  BALL,
  COURT,
  FREESTYLE_SPOTS,
  HOOP,
  RIM_BREAKER_SPOTS,
  THREE_POINT_SPOTS,
} from '../physics/constants.ts';
import { BallPhysics, solveShotToTarget, type ShotSolution } from '../physics/ballPhysics.ts';
import { ArenaManager } from '../scene/arenas.ts';
import { HoopAssembly } from '../scene/hoop.ts';
import { BallVisualAndEffects } from '../scene/effects.ts';
import { SoundEngine } from '../audio/soundEngine.ts';
import { InputController, type ShotInputRelease } from './inputController.ts';
import type {
  AimTargetMode,
  BallSkinId,
  ControlScheme,
  GameModeId,
  GamePhase,
  GameSnapshot,
  HighScoresMap,
  PersistedSettings,
  PreviewLockStatus,
  QualityPreset,
  ShotQuality,
  ShotTelemetry,
  VenueId,
  WindState,
} from '../types.ts';

const STORAGE_SETTINGS_KEY = 'rimbreaker_settings_v1';
const STORAGE_SCORES_KEY = 'rimbreaker_scores_v1';

const MODE_LABELS: Record<GameModeId, string> = {
  rimbreaker: 'RIM-BREAKER',
  threepoint: '3-PT CONTEST',
  suddendeath: 'STREET SURVIVAL',
  freestyle: 'SHOOTAROUND',
};

interface ResolvedAimTarget {
  mode: AimTargetMode;
  point: THREE.Vector3;
}

export class GameEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;

  private readonly arena: ArenaManager;
  private readonly hoop: HoopAssembly;
  private readonly effects: BallVisualAndEffects;
  private readonly physics: BallPhysics;
  private readonly sound: SoundEngine;
  private readonly input: InputController;

  private readonly onSnapshot: (snap: GameSnapshot) => void;

  // Settings & Persistent High Scores
  private settings: PersistedSettings;
  private highScores: HighScoresMap;

  // Game Session State
  private phase: GamePhase = 'title';
  private score = 0;
  private timeRemaining = 90;
  private streak = 0;
  private bestStreak = 0;
  private overdrive = 0;
  private lives = 3;
  private maxLives = 3;
  private makes = 0;
  private attempts = 0;
  private swishes = 0;
  private shatterCount = 0;

  private shooterX = 0;
  private shooterZ = 5.85;
  private spotLabel = '罰球線中距離';
  private spotMultiplier = 1;
  private spotIsThree = false;

  // 3-Point Contest progression
  private rackIndex = 0;
  private rackBallIndex = 0;

  // Sudden Death progression
  private sdStage = 0;
  private wind: WindState = { x: 0, z: 0, speedMps: 0, directionDeg: 0 };

  // Shot lifecycle & slow-mo
  private shotInFlight = false;
  private shotLaunchedWhileTimePositive = true;
  private shotDeadWaitTimer = 0;
  private shotReleasePct = 0.78;
  private shotQuality: ShotQuality = 'perfect';
  private shotAimErrorMeters = 0;
  private shotArcPeakMeters = 4.6;
  private shotDistanceMeters = 4.25;
  private shotWasMoneyBall = false;
  private shotIdCounter = 0;
  private lastShot: ShotTelemetry | null = null;
  private lastCountdownWhole = -1;
  private previewLock: PreviewLockStatus = 'swish';
  private aimMode: AimTargetMode = 'rim';
  private aimTargetPoint = new THREE.Vector3(HOOP.rimCenterX, HOOP.rimCenterY, HOOP.rimCenterZ);
  private aimOffsetXMeters = 0;
  private lockedChargeTarget: ResolvedAimTarget | null = null;
  private readonly aimRaycaster = new THREE.Raycaster();
  private readonly tmpNdc = new THREE.Vector2();

  // Slow-mo shatter & camera dynamics
  private slowMoTimer = 0;
  private glassResetTimer = 0;
  private screenShake = 0;
  private releaseJumpLift = 0;
  private releaseFovBoost = 0;
  private cameraLookAt = new THREE.Vector3(0, 2.75, HOOP.rimCenterZ);
  private cameraPosSmooth = new THREE.Vector3(0, 2.4, 8.2);
  private titleOrbitAngle = 0.25;
  private lastEmberSpawnTime = 0;

  // Cached ballistic solution for live preview & release
  private cachedIdeal: ShotSolution | null = null;
  private cachedIdealKey = '';

  private rafId = 0;
  private lastFrameMs = 0;
  private snapshotAccum = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, onSnapshot: (snap: GameSnapshot) => void) {
    this.onSnapshot = onSnapshot;
    this.settings = this.loadSettings();
    this.highScores = this.loadHighScores();

    // 1. WebGLRenderer setup
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, this.settings.quality === 'ultra' ? 2 : this.settings.quality === 'high' ? 1.25 : 1)
    );
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // 2. Scene & Camera
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(52, window.innerWidth / Math.max(1, window.innerHeight), 0.12, 240);
    this.camera.position.copy(this.cameraPosSmooth);
    this.camera.lookAt(this.cameraLookAt);

    // 3. Postprocessing Composer (RenderPass -> UnrealBloomPass -> OutputPass)
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(window.innerWidth, window.innerHeight);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.34, // subtle strength
      0.42, // radius
      0.90 // high threshold so court lines & HUD never bloom
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // 4. Core Subsystems
    this.arena = new ArenaManager(this.scene, this.renderer);
    this.arena.setQuality(this.settings.quality);
    this.arena.applyVenue(this.settings.venue);

    this.hoop = new HoopAssembly();
    this.scene.add(this.hoop.group);
    this.syncNetStyleToVenue();

    this.effects = new BallVisualAndEffects(this.arena.maxAnisotropy);
    this.effects.setBallSkin(this.settings.skin);
    this.scene.add(this.effects.group);

    this.physics = new BallPhysics();
    this.sound = new SoundEngine();
    this.sound.setMuted(this.settings.muted);

    this.input = new InputController(
      canvas,
      (release) => this.handleShotRelease(release),
      () => this.sound.unlock()
    );
    this.input.setConfig(this.settings.controlScheme, this.settings.mode, this.settings.aimAssist);

    this.prepareSpotForCurrentMode(true);
    this.resetBallToShooter();

    window.addEventListener('resize', this.handleResize);
    this.lastFrameMs = performance.now();
    this.emitSnapshot();
    this.loop(this.lastFrameMs);
  }

  private loadSettings(): PersistedSettings {
    const defaults: PersistedSettings = {
      venue: 'arena',
      skin: 'classic',
      mode: 'rimbreaker',
      controlScheme: 'meter',
      quality: 'high',
      aimAssist: true,
      trajectoryPreview: true,
      muted: false,
    };
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (!raw) return defaults;
      return { ...defaults, ...(JSON.parse(raw) as Partial<PersistedSettings>) };
    } catch {
      return defaults;
    }
  }

  private saveSettings(): void {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // Ignore storage failures
    }
  }

  private loadHighScores(): HighScoresMap {
    const defaults: HighScoresMap = {
      rimbreaker: 0,
      threepoint: 0,
      suddendeath: 0,
      freestyle: 0,
    };
    try {
      const raw = localStorage.getItem(STORAGE_SCORES_KEY);
      if (!raw) return defaults;
      return { ...defaults, ...(JSON.parse(raw) as Partial<HighScoresMap>) };
    } catch {
      return defaults;
    }
  }

  private saveHighScores(): void {
    try {
      localStorage.setItem(STORAGE_SCORES_KEY, JSON.stringify(this.highScores));
    } catch {
      // Ignore storage failures
    }
  }

  private syncNetStyleToVenue(): void {
    this.hoop.net.setStyle(this.settings.venue === 'arena' ? 'nylon' : 'chain');
  }

  // --- Public UI Controls ---

  setVenue(venue: VenueId): void {
    if (this.settings.venue === venue) return;
    this.settings.venue = venue;
    this.saveSettings();
    this.arena.applyVenue(venue);
    this.syncNetStyleToVenue();
    this.refreshWindForSpot();
    this.emitSnapshot();
  }

  setBallSkin(skin: BallSkinId): void {
    this.settings.skin = skin;
    this.saveSettings();
    this.syncDisplayedBallSkin();
    this.emitSnapshot();
  }

  setMode(mode: GameModeId): void {
    this.settings.mode = mode;
    this.saveSettings();
    this.input.setConfig(this.settings.controlScheme, mode, this.settings.aimAssist);
    if (this.phase === 'title') {
      this.prepareSpotForCurrentMode(true);
      this.resetBallToShooter();
    }
    this.emitSnapshot();
  }

  setControlScheme(scheme: ControlScheme): void {
    this.settings.controlScheme = scheme;
    this.saveSettings();
    this.input.setConfig(scheme, this.settings.mode, this.settings.aimAssist);
    this.emitSnapshot();
  }

  setQuality(quality: QualityPreset): void {
    this.settings.quality = quality;
    this.saveSettings();
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, quality === 'ultra' ? 2 : quality === 'high' ? 1.25 : 1)
    );
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.arena.setQuality(quality);
    this.emitSnapshot();
  }

  setAimAssist(enabled: boolean): void {
    this.settings.aimAssist = enabled;
    this.saveSettings();
    this.input.setConfig(this.settings.controlScheme, this.settings.mode, enabled);
    this.emitSnapshot();
  }

  setTrajectoryPreview(enabled: boolean): void {
    this.settings.trajectoryPreview = enabled;
    this.saveSettings();
    this.emitSnapshot();
  }

  toggleMute(): void {
    this.settings.muted = !this.settings.muted;
    this.sound.setMuted(this.settings.muted);
    this.saveSettings();
    this.emitSnapshot();
  }

  startGame(modeOverride?: GameModeId): void {
    this.sound.unlock();
    if (modeOverride) {
      this.settings.mode = modeOverride;
      this.saveSettings();
    }
    this.input.setConfig(this.settings.controlScheme, this.settings.mode, this.settings.aimAssist);

    this.phase = 'playing';
    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.overdrive = 0;
    this.lives = 3;
    this.makes = 0;
    this.attempts = 0;
    this.swishes = 0;
    this.shatterCount = 0;
    this.rackIndex = 0;
    this.rackBallIndex = 0;
    this.sdStage = 0;
    this.lastShot = null;
    this.shotInFlight = false;
    this.shotDeadWaitTimer = 0;
    this.slowMoTimer = 0;
    this.glassResetTimer = 0;
    this.lastCountdownWhole = -1;
    this.releaseJumpLift = 0;

    if (this.settings.mode === 'rimbreaker') {
      this.timeRemaining = 90.0;
    } else if (this.settings.mode === 'threepoint') {
      this.timeRemaining = 70.0;
    } else {
      this.timeRemaining = 0;
    }

    this.hoop.resetGlass();
    this.hoop.net.reset();
    this.prepareSpotForCurrentMode(true);
    this.snapCameraBehindShooter();
    this.resetBallToShooter(true);
    this.input.setCanShoot(true);
    this.arena.jumbotron.flashBanner('TIP-OFF!', MODE_LABELS[this.settings.mode], 1.8);
    this.emitSnapshot();
  }

  pauseGame(): void {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.input.setCanShoot(false);
      this.emitSnapshot();
    }
  }

  resumeGame(): void {
    if (this.phase === 'paused') {
      this.phase = 'playing';
      this.input.setCanShoot(!this.shotInFlight && !this.hoop.backboardShattered);
      this.emitSnapshot();
    }
  }

  returnToTitle(): void {
    this.phase = 'title';
    this.shotInFlight = false;
    this.input.setCanShoot(false);
    this.hoop.resetGlass();
    this.prepareSpotForCurrentMode(true);
    this.resetBallToShooter(true);
    this.emitSnapshot();
  }

  jumpToFreestyleSpot(spotId: string): void {
    if (this.settings.mode !== 'freestyle' || this.shotInFlight) return;
    const spot = FREESTYLE_SPOTS.find((s) => s.id === spotId);
    if (!spot) return;
    this.shooterX = spot.x;
    this.shooterZ = spot.z;
    this.spotLabel = spot.label;
    this.spotMultiplier = spot.multiplier;
    this.spotIsThree = spot.isThreePointer;
    this.cachedIdealKey = '';
    this.snapCameraBehindShooter();
    this.resetBallToShooter(true);
    this.emitSnapshot();
  }

  chargeOverdriveNow(): void {
    if (this.settings.mode !== 'freestyle') return;
    this.sound.unlock();
    this.overdrive = 100;
    this.sound.playOverdriveReady();
    this.arena.jumbotron.flashBanner('OVERDRIVE READY', 'SHATTER THE GLASS!', 2.0);
    this.emitSnapshot();
  }

  // --- Spot & Wind Management ---

  private getCurrentMoneyBallActive(): boolean {
    return this.settings.mode === 'threepoint' && this.rackBallIndex === 4;
  }

  private syncDisplayedBallSkin(): void {
    if (this.getCurrentMoneyBallActive()) {
      this.effects.setBallSkin('moneyball');
    } else {
      this.effects.setBallSkin(this.settings.skin);
    }
  }

  private prepareSpotForCurrentMode(initial = false): void {
    const mode = this.settings.mode;
    if (mode === 'rimbreaker') {
      const pool = RIM_BREAKER_SPOTS;
      const idx = initial ? 0 : Math.floor(Math.random() * pool.length);
      const spot = pool[idx];
      this.shooterX = spot.x;
      this.shooterZ = spot.z;
      this.spotLabel = spot.label;
      this.spotMultiplier = spot.multiplier;
      this.spotIsThree = spot.isThreePointer;
    } else if (mode === 'threepoint') {
      const spot = THREE_POINT_SPOTS[this.rackIndex % THREE_POINT_SPOTS.length];
      this.shooterX = spot.x;
      this.shooterZ = spot.z;
      this.spotLabel = `第 ${this.rackIndex + 1} 點 • ${spot.label}`;
      this.spotMultiplier = 1;
      this.spotIsThree = true;
    } else if (mode === 'suddendeath') {
      // Escalate distance with stage
      const distList = [4.25, 5.25, 6.2, 7.35, 8.2, 9.2, 10.6];
      const d = distList[Math.min(distList.length - 1, this.sdStage)];
      const angleSpread = this.sdStage === 0 ? 0 : ((this.sdStage % 2 === 0 ? 1 : -1) * Math.min(0.95, 0.28 + this.sdStage * 0.14));
      this.shooterX = Math.sin(angleSpread) * d;
      this.shooterZ = HOOP.rimCenterZ + Math.cos(angleSpread) * d;
      this.shooterX = Math.max(-6.8, Math.min(6.8, this.shooterX));
      this.shooterZ = Math.max(2.1, Math.min(12.8, this.shooterZ));
      this.spotIsThree = this.computeIsThreePointer(this.shooterX, this.shooterZ);
      this.spotMultiplier = d >= 10.0 ? 2 : 1;
      this.spotLabel = `生存關卡 ${this.sdStage + 1}`;
    } else {
      if (initial) {
        const spot = FREESTYLE_SPOTS[0];
        this.shooterX = spot.x;
        this.shooterZ = spot.z;
        this.spotLabel = spot.label;
        this.spotMultiplier = spot.multiplier;
        this.spotIsThree = spot.isThreePointer;
      }
    }

    this.refreshWindForSpot();
    this.syncDisplayedBallSkin();
    this.cachedIdealKey = '';
  }

  private refreshWindForSpot(): void {
    const outdoor = this.settings.venue !== 'arena';
    if (!outdoor || this.settings.mode === 'freestyle' || this.settings.mode === 'rimbreaker') {
      if (this.settings.mode === 'suddendeath' && outdoor && this.sdStage >= 1) {
        const speed = Math.min(2.4, 0.7 + this.sdStage * 0.26);
        const dir = ((this.sdStage * 137) % 360) * (Math.PI / 180);
        this.wind = {
          x: Math.cos(dir) * speed,
          z: Math.sin(dir) * speed,
          speedMps: speed,
          directionDeg: Math.round((dir * 180) / Math.PI),
        };
      } else {
        this.wind = { x: 0, z: 0, speedMps: 0, directionDeg: 0 };
      }
    } else if (this.settings.mode === 'suddendeath' && outdoor) {
      const speed = 0.8;
      this.wind = { x: 0.65, z: 0.45, speedMps: speed, directionDeg: 35 };
    } else {
      this.wind = { x: 0, z: 0, speedMps: 0, directionDeg: 0 };
    }
  }

  private computeIsThreePointer(x: number, z: number): boolean {
    if (z <= COURT.threePointCornerBreakZ) {
      return Math.abs(x) >= COURT.threePointCornerX;
    }
    return Math.hypot(x - HOOP.rimCenterX, z - HOOP.rimCenterZ) >= COURT.threePointRadius;
  }

  private getShooterBallHoldPosition(): THREE.Vector3 {
    const toHoopX = HOOP.rimCenterX - this.shooterX;
    const toHoopZ = HOOP.rimCenterZ - this.shooterZ;
    const len = Math.max(0.01, Math.hypot(toHoopX, toHoopZ));
    const ux = toHoopX / len;
    const uz = toHoopZ / len;

    const lift = this.input.isCharging
      ? Math.min(BALL.jumpLiftMeters, (this.input.currentMeterValue / 0.78) * BALL.jumpLiftMeters)
      : this.releaseJumpLift;

    return new THREE.Vector3(
      this.shooterX + ux * 0.24,
      BALL.releaseHeightStanding + lift,
      this.shooterZ + uz * 0.24
    );
  }

  private getShotSolutionCached(
    startPos: THREE.Vector3,
    target: THREE.Vector3,
    isBackboard: boolean
  ): ShotSolution {
    const key = `${startPos.x.toFixed(2)}|${startPos.y.toFixed(2)}|${startPos.z.toFixed(2)}|${target.x.toFixed(2)}|${target.y.toFixed(2)}|${target.z.toFixed(2)}|${isBackboard ? 1 : 0}|${this.wind.x.toFixed(2)}|${this.wind.z.toFixed(2)}`;
    if (this.cachedIdeal && this.cachedIdealKey === key) {
      return this.cachedIdeal;
    }
    this.cachedIdeal = solveShotToTarget(startPos, target, isBackboard, this.wind.x, this.wind.z);
    this.cachedIdealKey = key;
    return this.cachedIdeal;
  }

  /**
   * Resolve exact 3D world aim point from pointer/keyboard NDC via 3-stage raycast:
   * 1. Horizontal Rim Plane (Y = 3.048) within rim circle
   * 2. Tempered Glass Backboard Front Face (Z = 1.22) for bank shots
   * 3. Camera-Facing Vertical Plane through Rim Center for unrestricted free aiming
   */
  private resolveCursorAimTarget(): ResolvedAimTarget {
    const toHoopX = HOOP.rimCenterX - this.shooterX;
    const toHoopZ = HOOP.rimCenterZ - this.shooterZ;
    const dist = Math.max(0.5, Math.hypot(toHoopX, toHoopZ));
    const ux = toHoopX / dist;
    const uz = toHoopZ / dist;
    const rightX = -uz;
    const rightZ = ux;

    if (this.settings.controlScheme === 'swipe') {
      const offX = this.input.currentSwipeAimOffsetX;
      return {
        mode: 'rim',
        point: new THREE.Vector3(
          HOOP.rimCenterX + rightX * offX,
          HOOP.rimCenterY,
          HOOP.rimCenterZ + rightZ * offX
        ),
      };
    }

    // Lock 3D target point at charge start so jump-lift camera movement doesn't shift aim mid-charge
    if (this.input.isCharging && this.lockedChargeTarget) {
      return {
        mode: this.lockedChargeTarget.mode,
        point: this.lockedChargeTarget.point.clone(),
      };
    }

    const { x: ndcX, y: ndcY, hasManualAim } = this.input.currentAimNdc;
    if (!hasManualAim) {
      return {
        mode: 'rim',
        point: new THREE.Vector3(HOOP.rimCenterX, HOOP.rimCenterY, HOOP.rimCenterZ),
      };
    }

    this.camera.updateMatrixWorld();
    this.aimRaycaster.setFromCamera(this.tmpNdc.set(ndcX, ndcY), this.camera);
    const ray = this.aimRaycaster.ray;

    // 1. Horizontal Rim Plane (Y = 3.048) within outer rim silhouette (0.28m)
    if (Math.abs(ray.direction.y) > 1e-4) {
      const tRim = (HOOP.rimCenterY - ray.origin.y) / ray.direction.y;
      if (tRim > 0.2) {
        const rx = ray.origin.x + ray.direction.x * tRim;
        const rz = ray.origin.z + ray.direction.z * tRim;
        if (Math.hypot(rx - HOOP.rimCenterX, rz - HOOP.rimCenterZ) <= 0.28) {
          return {
            mode: 'rim',
            point: new THREE.Vector3(rx, HOOP.rimCenterY, rz),
          };
        }
      }
    }

    // 2. Tempered Glass Backboard Front Face (Z = 1.22)
    if (ray.direction.z < -1e-4) {
      const tBb = (HOOP.backboardFrontZ - ray.origin.z) / ray.direction.z;
      if (tBb > 0.2) {
        const bx = ray.origin.x + ray.direction.x * tBb;
        const by = ray.origin.y + ray.direction.y * tBb;
        if (
          Math.abs(bx) <= HOOP.backboardHalfWidth &&
          by >= HOOP.backboardBottomY &&
          by <= HOOP.backboardTopY
        ) {
          return {
            mode: 'backboard',
            point: new THREE.Vector3(bx, by, HOOP.backboardFrontZ + BALL.radius),
          };
        }
      }
    }

    // 3. Camera-facing vertical plane through rim center (unrestricted free aiming everywhere else)
    const denom = ray.direction.x * ux + ray.direction.z * uz;
    if (Math.abs(denom) > 1e-4) {
      const tPlane =
        ((HOOP.rimCenterX - ray.origin.x) * ux + (HOOP.rimCenterZ - ray.origin.z) * uz) / denom;
      if (tPlane > 0.2) {
        const hx = ray.origin.x + ray.direction.x * tPlane;
        const hy = ray.origin.y + ray.direction.y * tPlane;
        const hz = ray.origin.z + ray.direction.z * tPlane;

        const latOff = Math.max(
          -1.6,
          Math.min(1.6, (hx - HOOP.rimCenterX) * rightX + (hz - HOOP.rimCenterZ) * rightZ)
        );
        const depthOff = Math.max(-0.8, Math.min(0.8, (hy - HOOP.rimCenterY) * 0.55));
        return {
          mode: 'free',
          point: new THREE.Vector3(
            HOOP.rimCenterX + rightX * latOff + ux * depthOff,
            HOOP.rimCenterY,
            HOOP.rimCenterZ + rightZ * latOff + uz * depthOff
          ),
        };
      }
    }

    return {
      mode: 'rim',
      point: new THREE.Vector3(HOOP.rimCenterX, HOOP.rimCenterY, HOOP.rimCenterZ),
    };
  }

  private computeAimedShot(
    startPos: THREE.Vector3,
    aimTarget: ResolvedAimTarget,
    powerMultiplier: number
  ): { velocity: THREE.Vector3; spin: THREE.Vector3; arcPeakMeters: number; lateralErrorMeters: number } {
    const isBackboard = aimTarget.mode === 'backboard';
    const base = this.getShotSolutionCached(startPos, aimTarget.point, isBackboard);

    const velocity = new THREE.Vector3(
      base.velocity.x * powerMultiplier,
      base.velocity.y * (1.0 + (powerMultiplier - 1.0) * 0.72),
      base.velocity.z * powerMultiplier
    );

    const toHoopX = HOOP.rimCenterX - startPos.x;
    const toHoopZ = HOOP.rimCenterZ - startPos.z;
    const d = Math.max(0.5, Math.hypot(toHoopX, toHoopZ));
    const rightX = -toHoopZ / d;
    const rightZ = toHoopX / d;
    const lateralErrorMeters =
      (aimTarget.point.x - HOOP.rimCenterX) * rightX +
      (aimTarget.point.z - HOOP.rimCenterZ) * rightZ;

    return {
      velocity,
      spin: base.spin.clone(),
      arcPeakMeters: base.arcPeakMeters,
      lateralErrorMeters,
    };
  }

  private resetBallToShooter(clearManualAim = false): void {
    this.shotInFlight = false;
    this.shotDeadWaitTimer = 0;
    this.lockedChargeTarget = null;
    const holdPos = this.getShooterBallHoldPosition();
    this.physics.resetToHeld(holdPos.x, holdPos.y, holdPos.z);
    this.effects.ballMesh.position.copy(holdPos);
    this.effects.ballMesh.quaternion.copy(this.physics.quat);
    this.input.resetAim(clearManualAim);
    if (this.phase === 'playing') {
      this.input.setCanShoot(!this.hoop.backboardShattered);
    }
  }

  // --- Shot Execution & Outcome ---

  private handleShotRelease(release: ShotInputRelease): void {
    if (this.phase !== 'playing' || this.shotInFlight || this.hoop.backboardShattered) return;

    const startPos = this.getShooterBallHoldPosition();
    const aimTarget = this.lockedChargeTarget
      ? { mode: this.lockedChargeTarget.mode, point: this.lockedChargeTarget.point.clone() }
      : this.resolveCursorAimTarget();
    this.lockedChargeTarget = null;

    const { velocity, spin, arcPeakMeters, lateralErrorMeters } = this.computeAimedShot(
      startPos,
      aimTarget,
      release.powerMultiplier
    );

    this.shotInFlight = true;
    this.shotDeadWaitTimer = 0;
    this.shotLaunchedWhileTimePositive =
      this.settings.mode === 'freestyle' || this.settings.mode === 'suddendeath' || this.timeRemaining > 0;
    this.shotReleasePct = release.releasePct;
    this.shotAimErrorMeters = release.isSwipe ? release.swipeAimOffsetX : lateralErrorMeters;
    this.shotArcPeakMeters = arcPeakMeters;
    this.shotDistanceMeters = Math.hypot(this.shooterX - HOOP.rimCenterX, this.shooterZ - HOOP.rimCenterZ);
    this.shotWasMoneyBall = this.getCurrentMoneyBallActive();

    // Classify release timing quality
    const sweetDiff = Math.abs(release.releasePct - this.input.sweetSpotCenter);
    const hw = this.input.sweetSpotHalfWidth;
    if (sweetDiff <= hw * 0.55) {
      this.shotQuality = 'perfect';
    } else if (sweetDiff <= hw * 1.15) {
      this.shotQuality = 'great';
    } else if (sweetDiff <= hw * 2.0) {
      this.shotQuality = 'good';
    } else {
      this.shotQuality = release.releasePct < this.input.sweetSpotCenter ? 'early' : 'late';
    }

    this.attempts++;
    this.releaseJumpLift = BALL.jumpLiftMeters;
    this.releaseFovBoost = 3.2;

    this.input.setCanShoot(false);
    this.physics.launch(startPos, velocity, spin);
    this.effects.spawnChalkPuff(startPos);
    this.sound.playRelease();
    this.emitSnapshot();
  }

  private handleScore(info: {
    isSwish: boolean;
    isBankShot: boolean;
    entryAngleDeg: number;
    entryPos: THREE.Vector3;
    entryVel: THREE.Vector3;
  }): void {
    this.makes++;
    this.streak++;
    if (this.streak > this.bestStreak) this.bestStreak = this.streak;
    if (info.isSwish) this.swishes++;

    const isThree = this.computeIsThreePointer(this.shooterX, this.shooterZ);
    const isBuzzerBeater =
      (this.settings.mode === 'rimbreaker' || this.settings.mode === 'threepoint') &&
      this.shotLaunchedWhileTimePositive &&
      this.timeRemaining <= 0;

    let basePts = isThree ? 3 : 2;
    if (this.settings.mode === 'threepoint') {
      basePts = this.shotWasMoneyBall ? 2 : 1;
    }

    const mult = this.settings.mode === 'rimbreaker' ? this.spotMultiplier : 1;
    let pointsAwarded = basePts * mult;

    // Swish / Bank / Perfect bonus in Rim-Breaker & Survival
    if (this.settings.mode === 'rimbreaker' || this.settings.mode === 'suddendeath') {
      if (info.isSwish) pointsAwarded += 1;
      if (info.isBankShot && this.physics.didHitShooterSquare) pointsAwarded += 1;
      if (this.streak >= 3) pointsAwarded += 1;
    }
    if (isBuzzerBeater) pointsAwarded += 3;

    // Overdrive Shatter Check!
    const triggerShatter = this.overdrive >= 100 && !this.hoop.backboardShattered;
    if (triggerShatter) {
      this.overdrive = 0;
      this.shatterCount++;
      pointsAwarded += 10;
      if (this.settings.mode === 'rimbreaker') {
        this.timeRemaining += 5.0;
      }

      // Launch dramatic glass shatter + slow-mo + shake + confetti + roar
      const impactPt = new THREE.Vector3(
        info.entryPos.x * 0.4,
        HOOP.backboardCenterY - 0.12,
        HOOP.backboardFrontZ
      );
      const impactVel = new THREE.Vector3(info.entryVel.x, info.entryVel.y, -7.5);
      this.hoop.triggerBackboardShatter(impactPt, impactVel);
      this.effects.spawnRimSparks(new THREE.Vector3(0, HOOP.rimCenterY, HOOP.rimCenterZ), 36);
      this.effects.triggerConfetti(new THREE.Vector3(0, 3.8, 2.0));
      this.sound.playGlassShatter();
      this.sound.playCrowdCheer(3);
      this.arena.triggerCelebrationFlash(14);
      this.arena.jumbotron.flashBanner('GLASS SHATTERED!', '+10 PTS  •  RIM-BREAKER', 3.2);
      this.slowMoTimer = 1.45;
      this.glassResetTimer = 3.5;
      this.screenShake = 1.0;
    } else {
      // Normal make Overdrive build
      const gain =
        (info.isSwish ? 35 : info.isBankShot ? 34 : 25) * (this.spotMultiplier >= 2 ? 1.35 : 1);
      const wasReady = this.overdrive >= 100;
      this.overdrive = Math.min(100, this.overdrive + gain);
      if (!wasReady && this.overdrive >= 100) {
        this.sound.playOverdriveReady();
        this.arena.jumbotron.flashBanner('OVERDRIVE CHARGED!', 'NEXT MAKE SHATTERS GLASS!', 2.2);
      }

      if (info.isSwish) {
        this.sound.playSwish(this.shotQuality === 'perfect');
        this.sound.playCrowdCheer(this.streak >= 3 || isThree ? 2 : 1);
        this.arena.triggerCelebrationFlash(this.streak >= 3 ? 10 : 5);
        this.arena.jumbotron.flashBanner(
          this.streak >= 3 ? `ON FIRE x${this.streak}!` : 'PERFECT SWISH!',
          `+${pointsAwarded} PTS`,
          1.8
        );
      } else {
        this.sound.playSwish(false);
        this.sound.playCrowdCheer(1);
        this.arena.triggerCelebrationFlash(4);
        this.arena.jumbotron.flashBanner(
          info.isBankShot ? 'GLASS BANK!' : 'BUCKET!',
          `+${pointsAwarded} PTS`,
          1.6
        );
      }
    }

    this.score += pointsAwarded;
    if (this.score > this.highScores[this.settings.mode]) {
      this.highScores[this.settings.mode] = this.score;
      this.saveHighScores();
    }

    // Callout label
    let calloutTitle = '命中得分!';
    if (triggerShatter) calloutTitle = '破框碎板 RIM-BREAKER!';
    else if (isBuzzerBeater) calloutTitle = '壓哨絕殺 BUZZER BEATER!';
    else if (this.shotWasMoneyBall) calloutTitle = '花球命中 MONEY BALL!';
    else if (info.isSwish && this.shotQuality === 'perfect') calloutTitle = '完美空心 PERFECT SWISH!';
    else if (info.isSwish) calloutTitle = '空心入網 CLEAN SWISH!';
    else if (info.isBankShot) calloutTitle = '精準擦板 GLASS BANK!';

    const subParts: string[] = [`+${pointsAwarded} 分`];
    if (this.streak >= 2) subParts.push(`${this.streak} 連進`);
    if (triggerShatter && this.settings.mode === 'rimbreaker') subParts.push('+5.0 秒獎勵');
    else if (this.spotMultiplier >= 2 && this.settings.mode === 'rimbreaker') subParts.push('2X 熱點加成');

    this.lastShot = {
      id: ++this.shotIdCounter,
      made: true,
      isSwish: info.isSwish,
      isBankShot: info.isBankShot,
      isMoneyBall: this.shotWasMoneyBall,
      isBuzzerBeater,
      isShatter: triggerShatter,
      pointsAwarded,
      distanceMeters: this.shotDistanceMeters,
      entryAngleDeg: info.entryAngleDeg,
      releasePct: this.shotReleasePct,
      shotQuality: this.shotQuality,
      aimErrorMeters: this.shotAimErrorMeters,
      arcPeakMeters: this.shotArcPeakMeters,
      streakAfter: this.streak,
      calloutTitle,
      calloutSubtitle: subParts.join(' • '),
    };

    if (this.settings.mode === 'suddendeath') {
      this.sdStage++;
    }

    this.emitSnapshot();
  }

  private handleShotDead(): void {
    this.shotInFlight = false;
    const missed = !this.physics.hasScoredCurrentShot;

    if (missed) {
      this.streak = 0;
      this.sound.playCrowdOoh();

      if (this.settings.mode === 'suddendeath') {
        this.lives = Math.max(0, this.lives - 1);
      }

      const missReason =
        this.shotQuality === 'early'
          ? '出手過早 (偏短)'
          : this.shotQuality === 'late'
            ? '出手過晚 (偏長)'
            : Math.abs(this.shotAimErrorMeters) > 0.16
              ? '左右瞄準偏移'
              : '彈框而出';

      this.lastShot = {
        id: ++this.shotIdCounter,
        made: false,
        isSwish: false,
        isBankShot: false,
        isMoneyBall: this.shotWasMoneyBall,
        isBuzzerBeater: false,
        isShatter: false,
        pointsAwarded: 0,
        distanceMeters: this.shotDistanceMeters,
        entryAngleDeg: 0,
        releasePct: this.shotReleasePct,
        shotQuality: this.shotQuality,
        aimErrorMeters: this.shotAimErrorMeters,
        arcPeakMeters: this.shotArcPeakMeters,
        streakAfter: 0,
        calloutTitle: '惜敗彈框',
        calloutSubtitle: missReason,
      };
    }

    // Check mode termination or advance to next ball / spot
    if (this.settings.mode === 'suddendeath' && this.lives <= 0) {
      this.triggerGameOver();
      return;
    }

    if (this.settings.mode === 'threepoint') {
      this.rackBallIndex++;
      if (this.rackBallIndex >= 5) {
        this.rackBallIndex = 0;
        this.rackIndex++;
        if (this.rackIndex >= THREE_POINT_SPOTS.length) {
          this.triggerGameOver();
          return;
        }
        this.prepareSpotForCurrentMode(false);
      } else {
        this.syncDisplayedBallSkin();
      }
      if (this.timeRemaining <= 0) {
        this.triggerGameOver();
        return;
      }
    } else if (this.settings.mode === 'rimbreaker') {
      if (this.timeRemaining <= 0) {
        this.triggerGameOver();
        return;
      }
      if (!missed) {
        this.prepareSpotForCurrentMode(false);
      }
    } else if (this.settings.mode === 'suddendeath') {
      if (!missed) {
        this.prepareSpotForCurrentMode(false);
      }
    }

    if (this.glassResetTimer <= 0) {
      this.resetBallToShooter();
    } else {
      // Wait for glass shatter animation to finish resetting before unlocking next shot
      this.shotDeadWaitTimer = this.glassResetTimer;
    }
    this.emitSnapshot();
  }

  private triggerGameOver(): void {
    this.phase = 'gameover';
    this.input.setCanShoot(false);
    this.sound.playBuzzer();
    this.hoop.flashBuzzer(2.0);
    if (this.score >= 15) {
      this.effects.triggerConfetti(new THREE.Vector3(0, 3.6, 4.0));
      this.sound.playCrowdCheer(3);
    }
    this.emitSnapshot();
  }

  // --- Main Loop & Camera ---

  private loop = (nowMs: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = Math.min(0.05, Math.max(0.0005, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    this.update(rawDt, nowMs * 0.001);
    this.render();
  };

  private update(dt: number, timeSec: number): void {
    // 1. Time scale for dramatic slow-mo shatter
    let timeScale = 1.0;
    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - dt);
      const t = 1 - this.slowMoTimer / 1.45;
      timeScale = t < 0.7 ? 0.24 : 0.24 + ((t - 0.7) / 0.3) * 0.76;
    }

    // 2. Glass restore countdown after shatter
    if (this.glassResetTimer > 0) {
      this.glassResetTimer = Math.max(0, this.glassResetTimer - dt);
      if (this.glassResetTimer === 0) {
        this.hoop.resetGlass();
        if (this.phase === 'playing' && !this.shotInFlight) {
          this.resetBallToShooter();
        }
      }
    }

    // 3. Game clock countdown
    if (this.phase === 'playing' && (this.settings.mode === 'rimbreaker' || this.settings.mode === 'threepoint')) {
      if (this.timeRemaining > 0) {
        this.timeRemaining = Math.max(0, this.timeRemaining - dt);
        const whole = Math.ceil(this.timeRemaining);
        if (whole <= 5 && whole > 0 && whole !== this.lastCountdownWhole) {
          this.lastCountdownWhole = whole;
          this.sound.playCountdownTick();
        }
        if (this.timeRemaining === 0) {
          this.sound.playBuzzer();
          this.hoop.flashBuzzer(1.6);
          if (!this.shotInFlight) {
            this.triggerGameOver();
          }
        }
      }
    }

    // 4. Input & Freestyle movement
    if (this.phase === 'playing') {
      this.input.update(dt);

      if (this.settings.mode === 'freestyle' && !this.shotInFlight && !this.input.isCharging) {
        const mv = this.input.getFreestyleMoveVector();
        if (mv.x !== 0 || mv.z !== 0) {
          this.shooterX = Math.max(-7.1, Math.min(7.1, this.shooterX + mv.x * dt * 4.4));
          this.shooterZ = Math.max(2.3, Math.min(12.8, this.shooterZ + mv.z * dt * 4.4));
          // Prevent standing inside stanchion/under basket cylinder
          const dRim = Math.hypot(this.shooterX - HOOP.rimCenterX, this.shooterZ - HOOP.rimCenterZ);
          if (dRim < 1.35) {
            const push = (1.35 - dRim) / Math.max(0.01, dRim);
            this.shooterX += (this.shooterX - HOOP.rimCenterX) * push;
            this.shooterZ += (this.shooterZ - HOOP.rimCenterZ) * push;
          }
          this.spotIsThree = this.computeIsThreePointer(this.shooterX, this.shooterZ);
          this.spotMultiplier = Math.hypot(this.shooterX, this.shooterZ - HOOP.rimCenterZ) >= 10.5 ? 2 : 1;
          this.spotLabel = this.spotIsThree ? '自由三分位置' : '自由中距離';
          this.cachedIdealKey = '';
        }
      }
    }

    // Decay release jump & FOV punch
    this.releaseJumpLift = Math.max(0, this.releaseJumpLift - dt * 1.1);
    this.releaseFovBoost = Math.max(0, this.releaseFovBoost - dt * 6.5);
    this.screenShake = Math.max(0, this.screenShake - dt * 1.4);

    // 5. Hold ball at shooter hand when not in flight
    if (!this.shotInFlight) {
      const holdPos = this.getShooterBallHoldPosition();
      this.physics.pos.copy(holdPos);
      this.effects.ballMesh.position.copy(holdPos);
      this.effects.ballMesh.quaternion.copy(this.physics.quat);
    }

    // 6. Step 240Hz Ball + Verlet Net Physics
    this.physics.stepFrame(
      dt,
      timeScale,
      this.hoop.currentRimTiltRad,
      this.wind.x,
      this.wind.z,
      this.hoop.net,
      {
        onFloorBounce: (speed) => {
          this.sound.playBounce(speed);
        },
        onRimHit: (impactSpeed, contactPos, downwardImpulse) => {
          this.hoop.applyRimImpulse(downwardImpulse);
          this.sound.playRimHit(impactSpeed);
          if (impactSpeed > 4.2 || this.overdrive >= 100) {
            this.effects.spawnRimSparks(contactPos, this.overdrive >= 100 ? 28 : 14);
          }
        },
        onBackboardHit: (impactSpeed, hitPos, inSquare) => {
          this.sound.playBackboardHit(impactSpeed);
          if (this.overdrive >= 100 && impactSpeed > 5.2 && inSquare) {
            this.hoop.showCrackStress(true);
            this.effects.spawnRimSparks(hitPos, 16);
          }
        },
        onScore: (info) => this.handleScore(info),
        onShotDead: () => this.handleShotDead(),
      }
    );

    if (this.shotInFlight) {
      this.effects.ballMesh.position.copy(this.physics.pos);
      this.effects.ballMesh.quaternion.copy(this.physics.quat);

      // Hot streak / Overdrive ember trail
      if ((this.streak >= 3 || this.overdrive >= 100) && timeSec - this.lastEmberSpawnTime > 0.018) {
        this.lastEmberSpawnTime = timeSec;
        this.effects.spawnEmberTrail(this.physics.pos, this.physics.vel, this.overdrive >= 100);
      }
    }

    // 7. Sync Verlet Net, Breakaway Rim, Shatter System, Shot Clock & Arenas
    this.hoop.net.syncMeshes();
    this.hoop.update(dt * timeScale, this.overdrive >= 100);

    const isUntimed = this.settings.mode === 'freestyle' || this.settings.mode === 'suddendeath';
    this.hoop.shotClock.update(this.timeRemaining, this.streak, this.overdrive >= 100, isUntimed);
    this.arena.update(
      dt,
      this.score,
      this.streak,
      this.timeRemaining,
      isUntimed,
      MODE_LABELS[this.settings.mode],
      this.overdrive >= 100
    );

    // 8. Trajectory Preview, Hotspot Marker & 3-Point Rack
    if (this.phase === 'playing' && !this.shotInFlight) {
      this.camera.updateMatrixWorld();
      const rimProj = new THREE.Vector3(HOOP.rimCenterX, HOOP.rimCenterY, HOOP.rimCenterZ).project(this.camera);
      this.input.setDefaultRimNdc(rimProj.x, rimProj.y);

      if (this.input.isCharging) {
        if (!this.lockedChargeTarget) {
          this.lockedChargeTarget = this.resolveCursorAimTarget();
        }
      } else {
        this.lockedChargeTarget = null;
      }
    } else {
      this.lockedChargeTarget = null;
    }

    const showPreview =
      this.phase === 'playing' &&
      this.settings.trajectoryPreview &&
      !this.shotInFlight &&
      !this.hoop.backboardShattered;
    if (showPreview) {
      const startPos = this.getShooterBallHoldPosition();
      const aimTarget = this.resolveCursorAimTarget();
      this.aimMode = aimTarget.mode;
      this.aimTargetPoint.copy(aimTarget.point);

      const powerMult = this.input.getPreviewPowerMultiplier();
      const preview = this.computeAimedShot(startPos, aimTarget, powerMult);
      this.aimOffsetXMeters = preview.lateralErrorMeters;

      const inSweet =
        (this.input.isCharging &&
          Math.abs(this.input.currentMeterValue - this.input.sweetSpotCenter) <= this.input.sweetSpotHalfWidth) ||
        (this.input.isDraggingSwipe && Math.abs(powerMult - 1.0) <= 0.02);
      this.previewLock = this.effects.updateTrajectoryPreview(
        true,
        startPos,
        preview.velocity,
        preview.spin,
        this.wind.x,
        this.wind.z,
        inSweet,
        timeSec
      );
    } else {
      this.effects.updateTrajectoryPreview(false, this.physics.pos, this.physics.vel, this.physics.spin, 0, 0, false, timeSec);
    }

    this.effects.updateHotspot(
      this.shooterX,
      this.shooterZ,
      this.spotMultiplier,
      this.phase === 'playing' && this.settings.mode !== 'freestyle',
      timeSec
    );
    this.effects.updateRack(
      this.phase === 'playing' && this.settings.mode === 'threepoint',
      this.shooterX,
      this.shooterZ,
      this.rackBallIndex
    );

    this.effects.update(dt * timeScale, this.streak >= 3, this.overdrive >= 100);

    // 9. Update Broadcast Camera
    this.updateCamera(dt, timeSec);

    // 10. Throttled UI Snapshot (~60Hz when charging/dragging, ~20Hz idle)
    this.snapshotAccum += dt;
    const snapInterval = this.input.isCharging || this.input.isDraggingSwipe ? 0.016 : 0.05;
    if (this.snapshotAccum >= snapInterval) {
      this.snapshotAccum = 0;
      this.emitSnapshot();
    }
    void this.shotDeadWaitTimer;
  }

  private snapCameraBehindShooter(): void {
    const camPose = this.computeShooterCameraPose(0);
    this.cameraPosSmooth.copy(camPose.pos);
    this.cameraLookAt.copy(camPose.lookAt);
    this.camera.fov = 58;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(this.cameraPosSmooth);
    this.camera.lookAt(this.cameraLookAt);
  }

  private computeShooterCameraPose(timeSec: number): { pos: THREE.Vector3; lookAt: THREE.Vector3 } {
    const dx = HOOP.rimCenterX - this.shooterX;
    const dz = HOOP.rimCenterZ - this.shooterZ;
    const dist = Math.max(0.5, Math.hypot(dx, dz));
    const ux = dx / dist;
    const uz = dz / dist;

    // Pull camera back comfortably behind shooter so full arc + hoop + reticle fit cleanly
    const nearSideline = Math.abs(this.shooterX) > 5.4;
    const backDist = nearSideline ? 1.55 : 2.10;
    const rightX = -uz;
    const rightZ = ux;

    const lift = this.input.isCharging
      ? Math.min(BALL.jumpLiftMeters, (this.input.currentMeterValue / 0.78) * BALL.jumpLiftMeters)
      : this.releaseJumpLift;

    const swayX = Math.sin(timeSec * 1.1) * 0.02;
    const swayY = Math.cos(timeSec * 1.55) * 0.014;

    let camX = this.shooterX - ux * backDist + rightX * 0.1 + swayX;
    const camY = 2.38 + lift * 0.72 + swayY;
    let camZ = this.shooterZ - uz * backDist + rightZ * 0.1;

    // Clamp cleanly inside court fences/boards
    camX = Math.max(-7.95, Math.min(7.95, camX));
    camZ = Math.max(0.5, Math.min(14.6, camZ));

    // Keep lookAt steady at rim center so cursor aiming stays 1:1 with backboard & rim
    const lookAt = new THREE.Vector3(
      HOOP.rimCenterX,
      3.04 + lift * 0.12,
      HOOP.rimCenterZ
    );
    return { pos: new THREE.Vector3(camX, camY, camZ), lookAt };
  }

  private updateCamera(dt: number, timeSec: number): void {
    if (this.phase === 'title') {
      this.titleOrbitAngle += dt * 0.16;
      const orbitRadius = 7.4;
      const targetPos = new THREE.Vector3(
        Math.sin(this.titleOrbitAngle) * orbitRadius * 0.78,
        2.65 + Math.sin(timeSec * 0.45) * 0.45,
        HOOP.rimCenterZ + Math.cos(this.titleOrbitAngle * 0.5) * 1.4 + 6.2
      );
      const targetLook = new THREE.Vector3(0, 2.55, HOOP.rimCenterZ + 0.6);
      this.cameraPosSmooth.lerp(targetPos, Math.min(1, dt * 3.0));
      this.cameraLookAt.lerp(targetLook, Math.min(1, dt * 3.0));
      this.camera.fov += (50 - this.camera.fov) * Math.min(1, dt * 4);
      this.camera.updateProjectionMatrix();
    } else if (this.slowMoTimer > 0) {
      // Dramatic slow-mo zoom toward shattering glass
      const dramaticPos = new THREE.Vector3(
        this.shooterX * 0.25 + 1.4,
        2.95,
        HOOP.rimCenterZ + 4.35
      );
      const dramaticLook = new THREE.Vector3(0, 3.25, HOOP.backboardFrontZ);
      this.cameraPosSmooth.lerp(dramaticPos, Math.min(1, dt * 5.0));
      this.cameraLookAt.lerp(dramaticLook, Math.min(1, dt * 7.0));
      this.camera.fov += (44 - this.camera.fov) * Math.min(1, dt * 6);
      this.camera.updateProjectionMatrix();
    } else {
      const pose = this.computeShooterCameraPose(timeSec);
      if (this.shotInFlight) {
        // Blend gaze gently toward the flying ball
        pose.lookAt.lerp(this.physics.pos, 0.32);
        pose.pos.y += 0.16;
      }
      const lerpRate = this.shotInFlight ? 5.5 : 8.5;
      this.cameraPosSmooth.lerp(pose.pos, Math.min(1, dt * lerpRate));
      this.cameraLookAt.lerp(pose.lookAt, Math.min(1, dt * 9.5));

      const targetFov = 58 + this.releaseFovBoost;
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 8);
        this.camera.updateProjectionMatrix();
      }
    }

    this.camera.position.copy(this.cameraPosSmooth);
    if (this.screenShake > 0.005) {
      const amp = this.screenShake * 0.075;
      this.camera.position.x += (Math.random() - 0.5) * amp;
      this.camera.position.y += (Math.random() - 0.5) * amp;
    }
    this.camera.lookAt(this.cameraLookAt);
  }

  private render(): void {
    if (this.settings.quality === 'balanced') {
      this.renderer.render(this.scene, this.camera);
    } else {
      this.composer.render();
    }
  }

  private emitSnapshot(): void {
    this.onSnapshot({
      phase: this.phase,
      mode: this.settings.mode,
      venue: this.settings.venue,
      skin: this.settings.skin,
      controlScheme: this.settings.controlScheme,
      quality: this.settings.quality,
      aimAssist: this.settings.aimAssist,
      trajectoryPreview: this.settings.trajectoryPreview,
      muted: this.settings.muted,

      score: this.score,
      highScore: this.highScores[this.settings.mode],
      timeRemaining: this.timeRemaining,
      shotActive: this.shotInFlight,
      streak: this.streak,
      bestStreak: this.bestStreak,
      overdrive: this.overdrive,
      overdriveReady: this.overdrive >= 100,
      glassShattered: this.hoop.backboardShattered,

      lives: this.lives,
      maxLives: this.maxLives,
      makes: this.makes,
      attempts: this.attempts,
      swishes: this.swishes,
      shatterCount: this.shatterCount,

      spotLabel: this.spotLabel,
      spotMultiplier: this.spotMultiplier,
      spotDistanceMeters: Math.hypot(this.shooterX - HOOP.rimCenterX, this.shooterZ - HOOP.rimCenterZ),
      isThreePointer: this.spotIsThree,

      rackIndex: this.rackIndex,
      rackBallIndex: this.rackBallIndex,
      totalRacks: THREE_POINT_SPOTS.length,
      ballsPerRack: 5,
      isMoneyBall: this.getCurrentMoneyBallActive(),

      meterValue: this.input.currentMeterValue,
      meterCharging: this.input.isCharging,
      isDraggingSwipe: this.input.isDraggingSwipe,
      previewLock: this.previewLock,
      aimMode: this.aimMode,
      aimTargetY: this.aimTargetPoint.y,
      sweetSpotCenter: this.input.sweetSpotCenter,
      sweetSpotHalfWidth: this.input.sweetSpotHalfWidth,
      aimOffsetX: Math.max(-this.input.maxAimOffsetX, Math.min(this.input.maxAimOffsetX, this.aimOffsetXMeters)),
      maxAimOffsetX: this.input.maxAimOffsetX,

      wind: { ...this.wind },
      lastShot: this.lastShot,
    });
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.input.dispose();
    this.arena.dispose();
    this.hoop.dispose();
    this.effects.dispose();
    this.sound.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
