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
import { BallPhysics, solveShotToTarget } from '../physics/ballPhysics.ts';
import { ArenaManager } from '../scene/arenas.ts';
import { HoopAssembly } from '../scene/hoop.ts';
import { BallVisualAndEffects } from '../scene/effects.ts';
import { PlayerModel, type PlayerAnimState } from '../scene/playerModel.ts';
import { SoundEngine } from '../audio/soundEngine.ts';
import { InputController, type PureTimingRelease } from './inputController.ts';
import { Match3v3Controller, type PlayerEntity } from './match3v3.ts';
import type {
  BallSkinId,
  CameraMode3v3,
  ContestTier,
  DifficultyLevel,
  GameModeId,
  GamePhase,
  GameSnapshot,
  HighScoresMap,
  PersistedSettings,
  QualityPreset,
  ShotQuality,
  ShotTelemetry,
  TeamId,
  VenueId,
  WindState,
} from '../types.ts';

const STORAGE_SETTINGS_KEY = 'rimbreaker_settings_v2';
const STORAGE_SCORES_KEY = 'rimbreaker_scores_v2';

const MODE_LABELS: Record<GameModeId, string> = {
  match3v3: 'MATCH 3v3',
  rimbreaker: 'RIM-BREAKER',
  threepoint: '3-PT CONTEST',
  suddendeath: 'STREET SURVIVAL',
  freestyle: 'SHOOTAROUND',
};

interface PendingShotMeta {
  scorerTeam: TeamId;
  isDunk: boolean;
  releasePct: number;
  shotQuality: ShotQuality;
  contestPct: number;
  contestTier: ContestTier;
  distanceMeters: number;
  arcPeakMeters: number;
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
  private readonly match3v3: Match3v3Controller;
  private readonly soloPlayer: PlayerModel;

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
  private readonly maxLives = 3;
  private makes = 0;
  private attempts = 0;
  private swishes = 0;
  private shatterCount = 0;

  // Solo shooter state
  private shooterX = 0;
  private shooterZ = 5.85;
  private shooterFacingYaw = Math.PI;
  private soloAnimState: PlayerAnimState = 'dribble';
  private soloActionTimer = 0;
  private soloMoveSpeed = 0;
  private soloDunkActive = false;
  private soloDunkProgress = 0;
  private soloDunkScored = false;
  private soloDunkStartPos = new THREE.Vector3();
  private soloDribbleBounceProg = 0;

  private spotLabel = '罰球線中距離';
  private spotMultiplier = 1;
  private spotIsThree = false;

  // 3-Point Contest progression
  private rackIndex = 0;
  private rackBallIndex = 0;

  // Sudden Death progression
  private sdStage = 0;
  private wind: WindState = { x: 0, z: 0, speedMps: 0, directionDeg: 0 };

  // Shot lifecycle & telemetry
  private shotInFlight = false;
  private shotLaunchedWhileTimePositive = true;
  private shotReleasePct = 0.78;
  private shotQuality: ShotQuality = 'perfect';
  private shotArcPeakMeters = 4.6;
  private shotDistanceMeters = 4.25;
  private shotWasMoneyBall = false;
  private shotIdCounter = 0;
  private lastShot: ShotTelemetry | null = null;
  private lastCountdownWhole = -1;
  private pending3v3Shot: PendingShotMeta | null = null;

  // Contest & meter projection
  private currentContestPct = 0;
  private currentContestTier: ContestTier = 'open';

  // Slow-mo shatter & camera dynamics
  private slowMoTimer = 0;
  private glassResetTimer = 0;
  private screenShake = 0;
  private releaseJumpLift = 0;
  private releaseFovBoost = 0;
  private cameraLookAt = new THREE.Vector3(0, 1.8, 4.6);
  private cameraPosSmooth = new THREE.Vector3(0, 5.2, 14.0);
  private titleOrbitAngle = 0.25;
  private lastEmberSpawnTime = 0;
  private lastDribbleSfxTime = 0;

  // Reusable scratch vectors
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();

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
    this.renderer.setPixelRatio(this.computeTargetPixelRatio(this.settings.quality));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = this.settings.quality !== 'balanced';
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
      0.34,
      0.42,
      0.90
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

    // 5. Articulated 3D Players: 6-player 3v3 roster + dedicated solo #0 shooter
    this.match3v3 = new Match3v3Controller(this.arena.maxAnisotropy, {
      launchBallPhysics: (startPos, velocity, spin) => {
        this.shotInFlight = true;
        this.physics.launch(startPos, velocity, spin);
        this.effects.ballMesh.position.copy(startPos);
        this.effects.spawnChalkPuff(startPos);
      },
      resetBallHeld: (pos) => {
        this.shotInFlight = false;
        this.physics.resetToHeld(pos.x, pos.y, pos.z);
        this.effects.ballMesh.position.copy(pos);
        this.effects.ballMesh.quaternion.copy(this.physics.quat);
      },
      getBallPos: () => this.physics.pos,
      getBallVel: () => this.physics.vel,
      isBallShotActive: () => this.physics.isShotActive,
      onDribbleBounce: () => {
        const now = performance.now();
        if (now - this.lastDribbleSfxTime > 160) {
          this.lastDribbleSfxTime = now;
          this.sound.playBounce(2.1);
        }
      },
      onReleaseShot: (info) => this.handle3v3ShotReleased(info),
      onPass: () => this.sound.playPassWhoosh(),
      onBlock: (blocker) => this.handle3v3Block(blocker),
      onStealSuccess: (stealer) => this.handle3v3Steal(stealer),
      onRebound: (player, isOffensive) => this.handle3v3Rebound(player, isOffensive),
      onDunkComplete: (dunker, points, assist) => this.handle3v3DunkComplete(dunker, points, assist),
      onWhistle: (reason) => {
        this.sound.playWhistle();
        this.showTransientCallout('哨響 WHISTLE', reason, true);
      },
      onSneakerSqueak: () => this.sound.playSneakerSqueak(),
      onBanner: (title, subtitle) => {
        this.arena.jumbotron.flashBanner(title, subtitle, 1.9);
      },
      onGameOver: (winner) => this.handle3v3GameOver(winner),
    });
    this.match3v3.setDifficulty(this.settings.difficulty);
    this.match3v3.startWarmupPose();
    this.scene.add(this.match3v3.root);

    this.soloPlayer = new PlayerModel(
      {
        id: 'solo-0',
        name: 'MERCER',
        team: 'home',
        role: 'PG',
        jerseyNumber: 0,
        heightMeters: 1.92,
        skinColor: '#C68652',
        hairColor: '#1a1410',
        hairStyle: 'fade',
        armSleeveRight: true,
        sneakerPrimary: '#1a1e28',
        sneakerAccent: '#E8A838',
      },
      this.arena.maxAnisotropy
    );
    this.soloPlayer.group.visible = false;
    this.scene.add(this.soloPlayer.group);

    // 6. Pure-Timing Input Controller
    this.input = new InputController(canvas, {
      onShotRelease: (release) => this.handleShotRelease(release),
      onChargeStart: () => this.handleChargeStart(),
      onDefenseJump: () => {
        if (this.phase === 'playing' && this.settings.mode === 'match3v3') {
          this.match3v3.handleUserDefenseJump();
        }
      },
      onPassOrSwitch: () => {
        if (this.phase === 'playing' && this.settings.mode === 'match3v3') {
          this.match3v3.handleUserPassOrSwitch();
        }
      },
      onCrossover: () => {
        if (this.phase === 'playing' && this.settings.mode === 'match3v3') {
          const mv = this.input.getMoveVector();
          this.match3v3.handleUserCrossover(mv.x, mv.z);
        }
      },
      onSteal: () => {
        if (this.phase === 'playing' && this.settings.mode === 'match3v3') {
          this.match3v3.handleUserSteal();
        }
      },
      onToggleCamera: () => {
        if (this.phase === 'playing' && this.settings.mode === 'match3v3') {
          this.toggleCameraMode();
        }
      },
      onUnlockAudio: () => this.sound.unlock(),
    });
    this.input.setConfig(this.settings.mode, this.settings.difficulty);

    this.prepareSpotForCurrentMode(true);
    this.syncEntityVisibility();

    window.addEventListener('resize', this.handleResize);
    this.lastFrameMs = performance.now();
    this.emitSnapshot();
    this.loop(this.lastFrameMs);
  }

  private computeTargetPixelRatio(quality: QualityPreset): number {
    return Math.min(window.devicePixelRatio || 1, quality === 'ultra' ? 2 : quality === 'high' ? 1.25 : 1);
  }

  private loadSettings(): PersistedSettings {
    const defaults: PersistedSettings = {
      venue: 'arena',
      skin: 'classic',
      mode: 'match3v3',
      difficulty: 'standard',
      cameraMode: '2k',
      quality: 'high',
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
      match3v3: 0,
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

  private syncEntityVisibility(): void {
    const showMatch = this.phase === 'title' || this.settings.mode === 'match3v3';
    this.match3v3.setVisible(showMatch);
    this.soloPlayer.group.visible = !showMatch;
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
    this.input.setConfig(mode, this.settings.difficulty);
    if (this.phase === 'title') {
      this.prepareSpotForCurrentMode(true);
      this.syncEntityVisibility();
    }
    this.emitSnapshot();
  }

  setDifficulty(difficulty: DifficultyLevel): void {
    this.settings.difficulty = difficulty;
    this.saveSettings();
    this.input.setConfig(this.settings.mode, difficulty);
    this.match3v3.setDifficulty(difficulty);
    this.emitSnapshot();
  }

  setCameraMode(cameraMode: CameraMode3v3): void {
    this.settings.cameraMode = cameraMode;
    this.saveSettings();
    this.emitSnapshot();
  }

  toggleCameraMode(): void {
    this.setCameraMode(this.settings.cameraMode === '2k' ? 'sideline' : '2k');
  }

  setQuality(quality: QualityPreset): void {
    this.settings.quality = quality;
    this.saveSettings();
    this.renderer.shadowMap.enabled = quality !== 'balanced';
    this.renderer.setPixelRatio(this.computeTargetPixelRatio(quality));
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.arena.setQuality(quality);
    this.emitSnapshot();
  }

  toggleMute(): void {
    this.settings.muted = !this.settings.muted;
    this.sound.setMuted(this.settings.muted);
    this.saveSettings();
    this.emitSnapshot();
  }

  startGame(modeOverride?: GameModeId): void {
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.sound.unlock();
    if (modeOverride) {
      this.settings.mode = modeOverride;
      this.saveSettings();
    }
    this.input.setConfig(this.settings.mode, this.settings.difficulty);
    this.input.resetCharge();

    this.phase = 'playing';
    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.overdrive = 0;
    this.lives = this.maxLives;
    this.makes = 0;
    this.attempts = 0;
    this.swishes = 0;
    this.shatterCount = 0;
    this.rackIndex = 0;
    this.rackBallIndex = 0;
    this.sdStage = 0;
    this.lastShot = null;
    this.pending3v3Shot = null;
    this.shotInFlight = false;
    this.soloDunkActive = false;
    this.soloDunkProgress = 0;
    this.soloDunkScored = false;
    this.soloAnimState = 'dribble';
    this.soloActionTimer = 0;
    this.slowMoTimer = 0;
    this.glassResetTimer = 0;
    this.lastCountdownWhole = -1;
    this.releaseJumpLift = 0;
    this.currentContestPct = 0;
    this.currentContestTier = 'open';

    this.hoop.resetGlass();
    this.hoop.net.reset();
    this.syncEntityVisibility();

    if (this.settings.mode === 'match3v3') {
      this.timeRemaining = 0;
      this.wind = { x: 0, z: 0, speedMps: 0, directionDeg: 0 };
      this.match3v3.setDifficulty(this.settings.difficulty);
      this.match3v3.resetMatch();
      this.snapCameraForCurrentMode();
      this.input.setState(true, this.match3v3.canUserShootNow(), !this.match3v3.isUserOnOffense());
      this.syncDisplayedBallSkin();
    } else {
      if (this.settings.mode === 'rimbreaker') {
        this.timeRemaining = 90.0;
      } else if (this.settings.mode === 'threepoint') {
        this.timeRemaining = 70.0;
      } else {
        this.timeRemaining = 0;
      }
      this.prepareSpotForCurrentMode(true);
      this.syncSoloPlayerPose(0.016, 0, 0);
      this.resetSoloBallToPlayer();
      this.snapCameraForCurrentMode();
      this.input.setDynamicSweetSpotHalfWidth(this.settings.difficulty === 'pro' ? 0.056 : 0.088);
      this.input.setState(true, true, false);
      this.arena.jumbotron.flashBanner('TIP-OFF!', MODE_LABELS[this.settings.mode], 1.8);
    }

    this.emitSnapshot();
  }

  pauseGame(): void {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.input.setState(false, false, false);
      this.emitSnapshot();
    }
  }

  resumeGame(): void {
    if (this.phase === 'paused') {
      (document.activeElement as HTMLElement | null)?.blur?.();
      this.phase = 'playing';
      if (this.settings.mode === 'match3v3') {
        this.input.setState(
          true,
          this.match3v3.canUserShootNow() && !this.hoop.backboardShattered,
          !this.match3v3.isUserOnOffense()
        );
      } else {
        this.input.setState(true, !this.shotInFlight && !this.soloDunkActive && !this.hoop.backboardShattered, false);
      }
      this.emitSnapshot();
    }
  }

  returnToTitle(): void {
    this.phase = 'title';
    this.shotInFlight = false;
    this.soloDunkActive = false;
    this.pending3v3Shot = null;
    this.input.setState(false, false, false);
    this.hoop.resetGlass();
    this.match3v3.startWarmupPose();
    this.syncEntityVisibility();
    this.prepareSpotForCurrentMode(true);
    this.emitSnapshot();
  }

  jumpToFreestyleSpot(spotId: string): void {
    if (this.settings.mode !== 'freestyle' || this.shotInFlight || this.soloDunkActive) return;
    const spot = FREESTYLE_SPOTS.find((s) => s.id === spotId);
    if (!spot) return;
    this.shooterX = spot.x;
    this.shooterZ = spot.z;
    this.spotLabel = spot.label;
    this.spotMultiplier = spot.multiplier;
    this.spotIsThree = spot.isThreePointer;
    this.shooterFacingYaw = Math.atan2(HOOP.rimCenterX - this.shooterX, HOOP.rimCenterZ - this.shooterZ);
    this.syncSoloPlayerPose(0.016, 0, 0);
    this.resetSoloBallToPlayer();
    this.snapCameraForCurrentMode();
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
      const idx = initial ? 0 : Math.floor(Math.random() * RIM_BREAKER_SPOTS.length);
      const spot = RIM_BREAKER_SPOTS[idx];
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
      const distList = [4.25, 5.25, 6.2, 7.35, 8.2, 9.2, 10.6];
      const d = distList[Math.min(distList.length - 1, this.sdStage)];
      const angleSpread =
        this.sdStage === 0 ? 0 : (this.sdStage % 2 === 0 ? 1 : -1) * Math.min(0.95, 0.28 + this.sdStage * 0.14);
      this.shooterX = Math.max(-6.8, Math.min(6.8, Math.sin(angleSpread) * d));
      this.shooterZ = Math.max(2.1, Math.min(12.8, HOOP.rimCenterZ + Math.cos(angleSpread) * d));
      this.spotIsThree = this.computeIsThreePointer(this.shooterX, this.shooterZ);
      this.spotMultiplier = d >= 10.0 ? 2 : 1;
      this.spotLabel = `生存關卡 ${this.sdStage + 1}`;
    } else if (mode === 'freestyle' && initial) {
      const spot = FREESTYLE_SPOTS[0];
      this.shooterX = spot.x;
      this.shooterZ = spot.z;
      this.spotLabel = spot.label;
      this.spotMultiplier = spot.multiplier;
      this.spotIsThree = spot.isThreePointer;
    }

    this.shooterFacingYaw = Math.atan2(HOOP.rimCenterX - this.shooterX, HOOP.rimCenterZ - this.shooterZ);
    this.refreshWindForSpot();
    this.syncDisplayedBallSkin();
  }

  private refreshWindForSpot(): void {
    const outdoor = this.settings.venue !== 'arena';
    if (outdoor && this.settings.mode === 'suddendeath') {
      if (this.sdStage >= 1) {
        const speed = Math.min(2.4, 0.7 + this.sdStage * 0.26);
        const dir = ((this.sdStage * 137) % 360) * (Math.PI / 180);
        this.wind = {
          x: Math.cos(dir) * speed,
          z: Math.sin(dir) * speed,
          speedMps: speed,
          directionDeg: Math.round((dir * 180) / Math.PI),
        };
      } else {
        this.wind = { x: 0.65, z: 0.45, speedMps: 0.8, directionDeg: 35 };
      }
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

  private canSoloDunkNow(): boolean {
    if (this.settings.mode !== 'freestyle') return false;
    return Math.hypot(this.shooterX - HOOP.rimCenterX, this.shooterZ - HOOP.rimCenterZ) <= 2.75;
  }

  private resetSoloBallToPlayer(): void {
    this.shotInFlight = false;
    this.soloDunkActive = false;
    this.soloAnimState = 'dribble';
    const sock = this.soloPlayer.getBallSocketWorldPosition(this.tmpVec, 'dribble', this.soloDribbleBounceProg);
    this.physics.resetToHeld(sock.x, sock.y, sock.z);
    this.effects.ballMesh.position.copy(sock);
    this.effects.ballMesh.quaternion.copy(this.physics.quat);
    if (this.phase === 'playing') {
      this.input.setState(true, !this.hoop.backboardShattered, false);
    }
  }

  // --- Input Hooks ---

  private handleChargeStart(): { canDunk: boolean } {
    if (this.settings.mode === 'match3v3') {
      const canDunk = this.match3v3.canUserDunkNow();
      return { canDunk };
    }
    return { canDunk: this.canSoloDunkNow() };
  }

  private handleShotRelease(release: PureTimingRelease): void {
    if (this.phase !== 'playing' || this.hoop.backboardShattered) return;

    if (this.settings.mode === 'match3v3') {
      const powerMult = this.input.computePowerMultiplier(release.releasePct);
      this.match3v3.executeUserShotRelease(release.releasePct, release.isDunk, powerMult, this.wind.x, this.wind.z);
      return;
    }

    if (this.shotInFlight || this.soloDunkActive) return;

    // Solo mode pure-timing release
    if (release.isDunk && this.canSoloDunkNow()) {
      this.startSoloDunk(release.releasePct);
      return;
    }

    this.soloAnimState = 'jumpshot';
    this.soloActionTimer = 0;
    this.shooterFacingYaw = Math.atan2(HOOP.rimCenterX - this.shooterX, HOOP.rimCenterZ - this.shooterZ);
    this.soloPlayer.group.position.set(this.shooterX, 0, this.shooterZ);
    this.soloPlayer.group.rotation.y = this.shooterFacingYaw;

    const releasePos = this.soloPlayer.getBallSocketWorldPosition(this.tmpVec, 'shoot');
    releasePos.y = Math.max(2.38, releasePos.y);

    const dist = Math.hypot(this.shooterX - HOOP.rimCenterX, this.shooterZ - HOOP.rimCenterZ);
    const isNaturalBankAngle =
      Math.abs(this.shooterX) >= 2.1 && dist <= 5.3 && Math.abs(this.shooterZ - HOOP.rimCenterZ) >= 1.8;
    const target = isNaturalBankAngle
      ? new THREE.Vector3(Math.sign(this.shooterX) * 0.24, 3.30, HOOP.backboardFrontZ + BALL.radius)
      : new THREE.Vector3(HOOP.rimCenterX, HOOP.rimCenterY, HOOP.rimCenterZ);

    const sol = solveShotToTarget(releasePos, target, isNaturalBankAngle, this.wind.x, this.wind.z);
    const powerMult = this.input.computePowerMultiplier(release.releasePct);
    const velocity = new THREE.Vector3(
      sol.velocity.x * powerMult,
      sol.velocity.y * (1.0 + (powerMult - 1.0) * 0.72),
      sol.velocity.z * powerMult
    );

    this.shotInFlight = true;
    this.shotLaunchedWhileTimePositive =
      this.settings.mode === 'freestyle' || this.settings.mode === 'suddendeath' || this.timeRemaining > 0;
    this.shotReleasePct = release.releasePct;
    this.shotArcPeakMeters = sol.arcPeakMeters;
    this.shotDistanceMeters = dist;
    this.shotWasMoneyBall = this.getCurrentMoneyBallActive();
    this.shotQuality = this.classifyShotQuality(release.releasePct, this.input.sweetSpotHalfWidth);

    this.attempts++;
    this.releaseJumpLift = BALL.jumpLiftMeters;
    this.releaseFovBoost = 3.0;

    this.input.setState(true, false, false);
    this.physics.launch(releasePos, velocity, sol.spin);
    this.effects.spawnChalkPuff(releasePos);
    this.sound.playRelease();
    this.emitSnapshot();
  }

  private startSoloDunk(releasePct: number): void {
    this.soloDunkActive = true;
    this.soloDunkProgress = 0;
    this.soloDunkScored = false;
    this.soloDunkStartPos.set(this.shooterX, 0, this.shooterZ);
    this.soloAnimState = 'dunk';
    this.soloActionTimer = 0;
    this.shotReleasePct = releasePct;
    this.shotQuality = this.classifyShotQuality(releasePct, this.input.sweetSpotHalfWidth);
    this.shotDistanceMeters = Math.hypot(this.shooterX - HOOP.rimCenterX, this.shooterZ - HOOP.rimCenterZ);
    this.shotArcPeakMeters = 3.6;
    this.attempts++;
    this.input.setState(true, false, false);
    this.sound.playRelease();
  }

  private classifyShotQuality(releasePct: number, halfWidth: number): ShotQuality {
    const sweetDiff = Math.abs(releasePct - this.input.sweetSpotCenter);
    if (sweetDiff <= halfWidth * 0.55) return 'perfect';
    if (sweetDiff <= halfWidth * 1.15) return 'great';
    if (sweetDiff <= halfWidth * 2.0) return 'good';
    return releasePct < this.input.sweetSpotCenter ? 'early' : 'late';
  }

  // --- 3v3 Host Callbacks ---

  private handle3v3ShotReleased(info: {
    shooter: PlayerEntity;
    isDunk: boolean;
    releasePct: number;
    shotQuality: ShotQuality;
    contestPct: number;
    contestTier: ContestTier;
    distanceMeters: number;
    arcPeakMeters: number;
  }): void {
    this.pending3v3Shot = {
      scorerTeam: info.shooter.team,
      isDunk: info.isDunk,
      releasePct: info.releasePct,
      shotQuality: info.shotQuality,
      contestPct: info.contestPct,
      contestTier: info.contestTier,
      distanceMeters: info.distanceMeters,
      arcPeakMeters: info.arcPeakMeters,
    };
    if (info.shooter.team === 'home') {
      this.attempts++;
      this.releaseJumpLift = info.isDunk ? 0.55 : BALL.jumpLiftMeters;
      this.releaseFovBoost = info.isDunk ? 4.2 : 2.6;
    }
    this.sound.playRelease();
    this.emitSnapshot();
  }

  private handle3v3Block(blocker: PlayerEntity): void {
    this.sound.playBlockSwat();
    this.effects.spawnRimSparks(this.physics.pos, 18);
    this.screenShake = Math.max(this.screenShake, 0.45);
    this.showTransientCallout('火鍋封蓋 BLOCKED!', `#${blocker.number} 霸氣阻攻`, false);
  }

  private handle3v3Steal(stealer: PlayerEntity): void {
    this.sound.playPassWhoosh();
    this.showTransientCallout('抄截成功 STEAL!', `#${stealer.number} 發動快攻`, false);
  }

  private handle3v3Rebound(player: PlayerEntity, isOffensive: boolean): void {
    this.sound.playBounce(3.2);
    if (player.team === 'home') {
      this.showTransientCallout(
        isOffensive ? '進攻籃板!' : '防守籃板!',
        isOffensive ? '二次進攻機會' : '帶球或傳球至三分線外洗球',
        false
      );
    }
  }

  private handle3v3DunkComplete(dunker: PlayerEntity, points: number, assist: boolean): void {
    this.sound.playDunkSlam();
    this.hoop.applyRimImpulse(8.0);
    this.hoop.net.impulseBurst(0.036);
    this.effects.spawnRimSparks(new THREE.Vector3(0, HOOP.rimCenterY, HOOP.rimCenterZ), 30);
    this.screenShake = Math.max(this.screenShake, 0.72);

    const isHome = dunker.team === 'home';
    let triggerShatter = false;

    if (isHome) {
      this.makes++;
      this.score += points;
      this.streak++;
      if (this.streak > this.bestStreak) this.bestStreak = this.streak;
      triggerShatter = this.overdrive >= 100 && !this.hoop.backboardShattered;
      if (triggerShatter) {
        this.executeOverdriveShatter(
          new THREE.Vector3(0, HOOP.backboardCenterY - 0.12, HOOP.backboardFrontZ),
          new THREE.Vector3(0, -1.2, -8.2)
        );
      } else {
        this.overdrive = Math.min(100, this.overdrive + 42);
        if (this.overdrive >= 100) {
          this.sound.playOverdriveReady();
          this.arena.jumbotron.flashBanner('OVERDRIVE CHARGED!', 'NEXT MAKE SHATTERS GLASS!', 2.2);
        }
      }
      this.sound.playCrowdCheer(3);
      this.arena.triggerCelebrationFlash(12);
    } else {
      this.streak = 0;
      this.sound.playCrowdOoh();
    }

    const meta = this.pending3v3Shot;
    this.lastShot = {
      id: ++this.shotIdCounter,
      made: true,
      isSwish: false,
      isBankShot: false,
      isMoneyBall: false,
      isBuzzerBeater: false,
      isShatter: triggerShatter,
      isDunk: true,
      pointsAwarded: points,
      distanceMeters: meta?.distanceMeters ?? 1.8,
      entryAngleDeg: 85,
      releasePct: meta?.releasePct ?? 0.78,
      shotQuality: meta?.shotQuality ?? 'perfect',
      contestPct: meta?.contestPct ?? 0,
      contestTier: meta?.contestTier ?? 'open',
      arcPeakMeters: 3.6,
      streakAfter: this.streak,
      calloutTitle: triggerShatter ? '破框暴扣 RIM-BREAKER!' : isHome ? '暴扣得分 SLAM DUNK!' : '對手暴扣!',
      calloutSubtitle: `${isHome ? 'BREAKERS' : 'TITANS'} +${points}${assist ? ' • 助攻配合' : ''}`,
      scorerTeam: dunker.team,
    };
    this.arena.jumbotron.flashBanner(
      triggerShatter ? 'SHATTER SLAM!' : isHome ? 'SLAM DUNK!' : 'TITANS DUNK',
      `${this.match3v3.homeScore + (isHome ? points : 0)} - ${this.match3v3.awayScore + (isHome ? 0 : points)}`,
      2.0
    );
    this.emitSnapshot();
  }

  private handle3v3GameOver(winner: TeamId): void {
    this.phase = 'gameover';
    this.input.setState(false, false, false);
    this.sound.playBuzzer();
    this.hoop.flashBuzzer(2.2);
    if (winner === 'home') {
      this.highScores.match3v3 = (this.highScores.match3v3 ?? 0) + 1;
      this.saveHighScores();
      this.effects.triggerConfetti(new THREE.Vector3(0, 3.6, 4.0));
      this.sound.playCrowdCheer(3);
      this.arena.jumbotron.flashBanner('VICTORY!', `BREAKERS ${this.match3v3.homeScore} - ${this.match3v3.awayScore}`, 3.5);
    } else {
      this.arena.jumbotron.flashBanner('FINAL', `TITANS ${this.match3v3.awayScore} - ${this.match3v3.homeScore}`, 3.5);
    }
    this.emitSnapshot();
  }

  private showTransientCallout(title: string, subtitle: string, isMiss: boolean): void {
    const prev = this.lastShot;
    this.lastShot = {
      id: ++this.shotIdCounter,
      made: !isMiss,
      isSwish: false,
      isBankShot: false,
      isMoneyBall: false,
      isBuzzerBeater: false,
      isShatter: false,
      isDunk: false,
      pointsAwarded: 0,
      distanceMeters: prev?.distanceMeters ?? 0,
      entryAngleDeg: prev?.entryAngleDeg ?? 0,
      releasePct: prev?.releasePct ?? 0.78,
      shotQuality: prev?.shotQuality ?? 'good',
      contestPct: this.currentContestPct,
      contestTier: this.currentContestTier,
      arcPeakMeters: prev?.arcPeakMeters ?? 0,
      streakAfter: this.streak,
      calloutTitle: title,
      calloutSubtitle: subtitle,
    };
    this.emitSnapshot();
  }

  // --- Shared Overdrive Shatter ---

  private executeOverdriveShatter(impactPt: THREE.Vector3, impactVel: THREE.Vector3): void {
    this.overdrive = 0;
    this.shatterCount++;
    if (this.settings.mode === 'rimbreaker') {
      this.timeRemaining += 5.0;
    }
    this.hoop.triggerBackboardShatter(impactPt, impactVel);
    this.effects.spawnRimSparks(new THREE.Vector3(0, HOOP.rimCenterY, HOOP.rimCenterZ), 36);
    this.effects.triggerConfetti(new THREE.Vector3(0, 3.8, 2.0));
    this.sound.playGlassShatter();
    this.sound.playCrowdCheer(3);
    this.arena.triggerCelebrationFlash(14);
    this.arena.jumbotron.flashBanner('GLASS SHATTERED!', 'RIM-BREAKER!', 3.2);
    this.slowMoTimer = 1.45;
    this.glassResetTimer = 3.5;
    this.screenShake = 1.0;
  }

  // --- Physics Score / Dead Callbacks ---

  private handleScore(info: {
    isSwish: boolean;
    isBankShot: boolean;
    entryAngleDeg: number;
    entryPos: THREE.Vector3;
    entryVel: THREE.Vector3;
  }): void {
    if (this.settings.mode === 'match3v3') {
      const scored = this.match3v3.onBallScored();
      if (!scored) return;

      const isHome = scored.scorerTeam === 'home';
      let triggerShatter = false;

      if (isHome) {
        this.makes++;
        this.score += scored.points;
        this.streak++;
        if (this.streak > this.bestStreak) this.bestStreak = this.streak;
        if (info.isSwish) this.swishes++;

        triggerShatter = this.overdrive >= 100 && !this.hoop.backboardShattered;
        if (triggerShatter) {
          this.executeOverdriveShatter(
            new THREE.Vector3(info.entryPos.x * 0.4, HOOP.backboardCenterY - 0.12, HOOP.backboardFrontZ),
            new THREE.Vector3(info.entryVel.x, info.entryVel.y, -7.5)
          );
        } else {
          this.overdrive = Math.min(100, this.overdrive + (info.isSwish ? 35 : 26));
          if (this.overdrive >= 100) {
            this.sound.playOverdriveReady();
            this.arena.jumbotron.flashBanner('OVERDRIVE CHARGED!', 'NEXT MAKE SHATTERS GLASS!', 2.2);
          }
          this.sound.playSwish(info.isSwish);
          this.sound.playCrowdCheer(this.streak >= 3 || scored.points === 3 ? 2 : 1);
          this.arena.triggerCelebrationFlash(scored.points === 3 ? 9 : 5);
        }
      } else {
        this.streak = 0;
        this.sound.playSwish(false);
        this.sound.playCrowdOoh();
      }

      const meta = this.pending3v3Shot;
      this.pending3v3Shot = null;
      this.lastShot = {
        id: ++this.shotIdCounter,
        made: true,
        isSwish: info.isSwish,
        isBankShot: info.isBankShot,
        isMoneyBall: false,
        isBuzzerBeater: false,
        isShatter: triggerShatter,
        isDunk: false,
        pointsAwarded: scored.points,
        distanceMeters: meta?.distanceMeters ?? 6.5,
        entryAngleDeg: info.entryAngleDeg,
        releasePct: meta?.releasePct ?? 0.78,
        shotQuality: meta?.shotQuality ?? 'great',
        contestPct: meta?.contestPct ?? 0,
        contestTier: meta?.contestTier ?? 'open',
        arcPeakMeters: meta?.arcPeakMeters ?? 4.6,
        streakAfter: this.streak,
        calloutTitle: triggerShatter
          ? '破框碎板 RIM-BREAKER!'
          : isHome
            ? info.isSwish
              ? '空心入網 SWISH!'
              : info.isBankShot
                ? '精準擦板 BANK!'
                : '命中得分!'
            : '對手得分!',
        calloutSubtitle: `${isHome ? 'BREAKERS' : 'TITANS'} +${scored.points}${scored.isAssist ? ' • 助攻' : ''}`,
        scorerTeam: scored.scorerTeam,
      };
      this.arena.jumbotron.flashBanner(
        isHome ? `+${scored.points} BREAKERS` : `+${scored.points} TITANS`,
        `${this.match3v3.homeScore} - ${this.match3v3.awayScore}`,
        1.8
      );
      this.emitSnapshot();
      return;
    }

    // Solo Modes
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

    if (this.settings.mode === 'rimbreaker' || this.settings.mode === 'suddendeath') {
      if (info.isSwish) pointsAwarded += 1;
      if (info.isBankShot && this.physics.didHitShooterSquare) pointsAwarded += 1;
      if (this.streak >= 3) pointsAwarded += 1;
    }
    if (isBuzzerBeater) pointsAwarded += 3;

    const triggerShatter = this.overdrive >= 100 && !this.hoop.backboardShattered;
    if (triggerShatter) {
      pointsAwarded += 10;
      this.executeOverdriveShatter(
        new THREE.Vector3(info.entryPos.x * 0.4, HOOP.backboardCenterY - 0.12, HOOP.backboardFrontZ),
        new THREE.Vector3(info.entryVel.x, info.entryVel.y, -7.5)
      );
    } else {
      const gain = (info.isSwish ? 35 : info.isBankShot ? 34 : 25) * (this.spotMultiplier >= 2 ? 1.35 : 1);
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
      isDunk: false,
      pointsAwarded,
      distanceMeters: this.shotDistanceMeters,
      entryAngleDeg: info.entryAngleDeg,
      releasePct: this.shotReleasePct,
      shotQuality: this.shotQuality,
      contestPct: 0,
      contestTier: 'open',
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
    if (this.settings.mode === 'match3v3') {
      this.shotInFlight = false;
      if (!this.physics.hasScoredCurrentShot) {
        const meta = this.pending3v3Shot;
        if (meta && meta.scorerTeam === 'home') {
          this.streak = 0;
          this.sound.playCrowdOoh();
          this.lastShot = {
            id: ++this.shotIdCounter,
            made: false,
            isSwish: false,
            isBankShot: false,
            isMoneyBall: false,
            isBuzzerBeater: false,
            isShatter: false,
            isDunk: false,
            pointsAwarded: 0,
            distanceMeters: meta.distanceMeters,
            entryAngleDeg: 0,
            releasePct: meta.releasePct,
            shotQuality: meta.shotQuality,
            contestPct: meta.contestPct,
            contestTier: meta.contestTier,
            arcPeakMeters: meta.arcPeakMeters,
            streakAfter: 0,
            calloutTitle: '惜敗彈框',
            calloutSubtitle:
              meta.shotQuality === 'early'
                ? '出手過早 (偏短)'
                : meta.shotQuality === 'late'
                  ? '出手過晚 (偏長)'
                  : '爭搶籃板!',
            scorerTeam: 'home',
          };
        }
        this.pending3v3Shot = null;
        this.match3v3.onBallMissedOrDead();
      }
      this.emitSnapshot();
      return;
    }

    // Solo modes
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
          ? '出手過早 (力道不足)'
          : this.shotQuality === 'late'
            ? '出手過晚 (力道過猛)'
            : '彈框而出';

      this.lastShot = {
        id: ++this.shotIdCounter,
        made: false,
        isSwish: false,
        isBankShot: false,
        isMoneyBall: this.shotWasMoneyBall,
        isBuzzerBeater: false,
        isShatter: false,
        isDunk: false,
        pointsAwarded: 0,
        distanceMeters: this.shotDistanceMeters,
        entryAngleDeg: 0,
        releasePct: this.shotReleasePct,
        shotQuality: this.shotQuality,
        contestPct: 0,
        contestTier: 'open',
        arcPeakMeters: this.shotArcPeakMeters,
        streakAfter: 0,
        calloutTitle: '惜敗彈框',
        calloutSubtitle: missReason,
      };
    }

    if (this.settings.mode === 'suddendeath' && this.lives <= 0) {
      this.triggerSoloGameOver();
      return;
    }

    if (this.settings.mode === 'threepoint') {
      this.rackBallIndex++;
      if (this.rackBallIndex >= 5) {
        this.rackBallIndex = 0;
        this.rackIndex++;
        if (this.rackIndex >= THREE_POINT_SPOTS.length) {
          this.triggerSoloGameOver();
          return;
        }
        this.prepareSpotForCurrentMode(false);
      } else {
        this.syncDisplayedBallSkin();
      }
      if (this.timeRemaining <= 0) {
        this.triggerSoloGameOver();
        return;
      }
    } else if (this.settings.mode === 'rimbreaker') {
      if (this.timeRemaining <= 0) {
        this.triggerSoloGameOver();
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
      this.resetSoloBallToPlayer();
    }
    this.emitSnapshot();
  }

  private triggerSoloGameOver(): void {
    this.phase = 'gameover';
    this.input.setState(false, false, false);
    this.sound.playBuzzer();
    this.hoop.flashBuzzer(2.0);
    if (this.score >= 15) {
      this.effects.triggerConfetti(new THREE.Vector3(0, 3.6, 4.0));
      this.sound.playCrowdCheer(3);
    }
    this.emitSnapshot();
  }

  // --- Solo Player Sync ---

  private syncSoloPlayerPose(dt: number, moveSpeed: number, chargeProgress: number): void {
    this.soloPlayer.group.position.set(this.shooterX, 0, this.shooterZ);
    this.soloPlayer.group.rotation.y = this.shooterFacingYaw;

    const res = this.soloPlayer.updateAnimation(dt, {
      state: this.soloAnimState,
      moveSpeed,
      chargeProgress,
      actionTimer: this.soloActionTimer,
      hasBall: !this.shotInFlight,
      dribbleHand: -1,
      isUserControlled: true,
      staminaPct: 100,
    });
    this.soloDribbleBounceProg = res.dribbleBounceProgress;
    if (!this.shotInFlight && !this.soloDunkActive && res.didDribbleBounce) {
      const now = performance.now();
      if (now - this.lastDribbleSfxTime > 170) {
        this.lastDribbleSfxTime = now;
        this.sound.playBounce(2.0);
      }
    }
  }

  // --- Main Loop & Frame Update ---

  private loop = (nowMs: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = Math.min(0.05, Math.max(0.0005, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    this.update(rawDt, nowMs * 0.001);
    this.render();
  };

  private update(dt: number, timeSec: number): void {
    // 1. Slow-mo shatter time scale
    let timeScale = 1.0;
    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - dt);
      const t = 1 - this.slowMoTimer / 1.45;
      timeScale = t < 0.7 ? 0.24 : 0.24 + ((t - 0.7) / 0.3) * 0.76;
    }

    // 2. Glass restore countdown
    if (this.glassResetTimer > 0) {
      this.glassResetTimer = Math.max(0, this.glassResetTimer - dt);
      if (this.glassResetTimer === 0) {
        this.hoop.resetGlass();
        if (this.phase === 'playing' && this.settings.mode !== 'match3v3' && !this.shotInFlight) {
          this.resetSoloBallToPlayer();
        }
      }
    }

    // 3. Solo game clock countdown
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
          if (!this.shotInFlight && !this.soloDunkActive) {
            this.triggerSoloGameOver();
          }
        }
      }
    }

    // Decay transient camera effects
    this.releaseJumpLift = Math.max(0, this.releaseJumpLift - dt * 1.1);
    this.releaseFovBoost = Math.max(0, this.releaseFovBoost - dt * 6.5);
    this.screenShake = Math.max(0, this.screenShake - dt * 1.4);

    // 4. Mode-specific update
    if (this.phase === 'title') {
      // Gentle warmup dribbling animation on title screen
      this.match3v3.players.forEach((p, idx) => {
        p.model.updateAnimation(dt, {
          state: idx === 0 ? 'dribble' : idx >= 3 ? 'defense' : 'idle',
          moveSpeed: 0,
          chargeProgress: 0,
          actionTimer: 0,
          hasBall: idx === 0,
          isUserControlled: false,
          staminaPct: 100,
        });
      });
      const pg = this.match3v3.players[0];
      pg.model.getBallSocketWorldPosition(this.tmpVec, 'dribble', 0.25);
      this.effects.ballMesh.position.copy(this.tmpVec);
    } else if (this.settings.mode === 'match3v3') {
      // Update dynamic contest & input state
      const activeUser = this.match3v3.getActiveUserPlayer();
      const contest = this.match3v3.computeContest(activeUser);
      this.currentContestPct = contest.pct;
      this.currentContestTier = contest.tier;
      this.input.setDynamicSweetSpotHalfWidth(contest.sweetSpotHalfWidth);

      if (this.phase === 'playing') {
        const canShootNow = this.match3v3.canUserShootNow() && !this.hoop.backboardShattered;
        this.input.setState(true, canShootNow || this.input.isCharging, !this.match3v3.isUserOnOffense());
        this.input.update(dt);

        const mv = this.input.getMoveVector();
        this.match3v3.update(
          dt * timeScale,
          mv,
          this.input.isSprinting,
          this.input.isCharging,
          this.input.currentMeterValue,
          this.wind.x,
          this.wind.z
        );
      }
    } else {
      // Solo modes
      this.currentContestPct = 0;
      this.currentContestTier = 'open';
      this.input.setDynamicSweetSpotHalfWidth(this.settings.difficulty === 'pro' ? 0.056 : 0.088);
      this.soloActionTimer += dt;

      if (this.phase === 'playing') {
        this.input.update(dt);

        if (this.soloDunkActive) {
          this.soloDunkProgress += dt / 0.48;
          const t = Math.min(1, this.soloDunkProgress);
          this.shooterX = this.soloDunkStartPos.x + (HOOP.rimCenterX - this.soloDunkStartPos.x) * t;
          this.shooterZ = this.soloDunkStartPos.z + (HOOP.rimCenterZ + 0.55 - this.soloDunkStartPos.z) * t;
          this.soloAnimState = 'dunk';
          this.syncSoloPlayerPose(dt, 0, t);
          const dPos = this.soloPlayer.getBallSocketWorldPosition(this.tmpVec, 'dunk');
          this.physics.resetToHeld(dPos.x, dPos.y, dPos.z);
          this.effects.ballMesh.position.copy(dPos);

          if (t >= 0.72 && !this.soloDunkScored) {
            this.soloDunkScored = true;
            this.makes++;
            this.score += 2;
            this.streak++;
            if (this.streak > this.bestStreak) this.bestStreak = this.streak;
            this.sound.playDunkSlam();
            this.hoop.applyRimImpulse(8.0);
            this.hoop.net.impulseBurst(0.036);
            this.effects.spawnRimSparks(new THREE.Vector3(0, HOOP.rimCenterY, HOOP.rimCenterZ), 30);
            this.screenShake = Math.max(this.screenShake, 0.72);
            const triggerShatter = this.overdrive >= 100 && !this.hoop.backboardShattered;
            if (triggerShatter) {
              this.executeOverdriveShatter(
                new THREE.Vector3(0, HOOP.backboardCenterY - 0.12, HOOP.backboardFrontZ),
                new THREE.Vector3(0, -1.2, -8.2)
              );
            } else {
              this.overdrive = Math.min(100, this.overdrive + 40);
            }
            this.lastShot = {
              id: ++this.shotIdCounter,
              made: true,
              isSwish: false,
              isBankShot: false,
              isMoneyBall: false,
              isBuzzerBeater: false,
              isShatter: triggerShatter,
              isDunk: true,
              pointsAwarded: 2,
              distanceMeters: this.shotDistanceMeters,
              entryAngleDeg: 85,
              releasePct: this.shotReleasePct,
              shotQuality: this.shotQuality,
              contestPct: 0,
              contestTier: 'open',
              arcPeakMeters: 3.6,
              streakAfter: this.streak,
              calloutTitle: triggerShatter ? '破框暴扣 RIM-BREAKER!' : '暴扣得分 SLAM DUNK!',
              calloutSubtitle: '+2 分 • 強勢灌籃',
            };
          }

          if (this.soloDunkProgress >= 1.0) {
            this.soloDunkActive = false;
            this.shooterX = 0;
            this.shooterZ = 5.85;
            this.shooterFacingYaw = Math.PI;
            this.resetSoloBallToPlayer();
            this.emitSnapshot();
          }
        } else if (this.settings.mode === 'freestyle' && !this.shotInFlight && !this.input.isCharging) {
          const mv = this.input.getMoveVector();
          const speed = this.input.isSprinting ? 5.6 : 4.4;
          if (Math.hypot(mv.x, mv.z) > 0.05) {
            this.shooterX = Math.max(-7.1, Math.min(7.1, this.shooterX + mv.x * dt * speed));
            this.shooterZ = Math.max(2.0, Math.min(12.8, this.shooterZ + mv.z * dt * speed));
            const dRim = Math.hypot(this.shooterX - HOOP.rimCenterX, this.shooterZ - HOOP.rimCenterZ);
            if (dRim < 1.25) {
              const push = (1.25 - dRim) / Math.max(0.01, dRim);
              this.shooterX += (this.shooterX - HOOP.rimCenterX) * push;
              this.shooterZ += (this.shooterZ - HOOP.rimCenterZ) * push;
            }
            this.spotIsThree = this.computeIsThreePointer(this.shooterX, this.shooterZ);
            this.spotMultiplier = Math.hypot(this.shooterX, this.shooterZ - HOOP.rimCenterZ) >= 10.5 ? 2 : 1;
            this.spotLabel = this.canSoloDunkNow() ? '禁區切入 (可灌籃!)' : this.spotIsThree ? '自由三分位置' : '自由中距離';
            this.soloMoveSpeed = speed;
          } else {
            this.soloMoveSpeed = 0;
          }
          this.shooterFacingYaw = Math.atan2(HOOP.rimCenterX - this.shooterX, HOOP.rimCenterZ - this.shooterZ);
        } else {
          this.soloMoveSpeed = 0;
        }
      }

      if (!this.soloDunkActive) {
        if (this.input.isCharging) {
          this.soloAnimState = 'jumpshot';
        } else if (this.shotInFlight && this.soloActionTimer < 0.65) {
          this.soloAnimState = 'jumpshot';
        } else if (this.shotInFlight) {
          this.soloAnimState = 'idle';
        } else {
          this.soloAnimState = 'dribble';
        }
        const chargeProg = this.input.isCharging
          ? this.input.currentMeterValue
          : this.shotInFlight
            ? 0.95
            : 0;
        this.syncSoloPlayerPose(dt, this.soloMoveSpeed, chargeProg);
        if (!this.shotInFlight) {
          const sockMode = this.input.isCharging ? 'shoot' : 'dribble';
          const sockPos = this.soloPlayer.getBallSocketWorldPosition(
            this.tmpVec,
            sockMode,
            this.soloDribbleBounceProg
          );
          this.physics.pos.copy(sockPos);
          this.effects.ballMesh.position.copy(sockPos);
          this.effects.ballMesh.quaternion.copy(this.physics.quat);
        }
      }
    }

    // 5. Step 240Hz Ball + Verlet Net Physics
    this.physics.stepFrame(
      dt,
      timeScale,
      this.hoop.currentRimTiltRad,
      this.wind.x,
      this.wind.z,
      this.hoop.net,
      {
        onFloorBounce: (speed) => this.sound.playBounce(speed),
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

    if (this.shotInFlight && this.physics.isShotActive) {
      this.effects.ballMesh.position.copy(this.physics.pos);
      this.effects.ballMesh.quaternion.copy(this.physics.quat);

      if ((this.streak >= 3 || this.overdrive >= 100) && timeSec - this.lastEmberSpawnTime > 0.018) {
        this.lastEmberSpawnTime = timeSec;
        this.effects.spawnEmberTrail(this.physics.pos, this.physics.vel, this.overdrive >= 100);
      }
    }

    // 6. Sync Verlet Net, Hoop, Shot Clock & Arena Displays
    this.hoop.net.syncMeshes();
    this.hoop.update(dt * timeScale, this.overdrive >= 100);

    if (this.settings.mode === 'match3v3') {
      this.hoop.shotClock.update(this.match3v3.shotClock, this.streak, this.overdrive >= 100, false);
      this.arena.update(
        dt,
        this.match3v3.homeScore,
        this.streak,
        this.match3v3.shotClock,
        false,
        `3v3 ${this.match3v3.homeScore}-${this.match3v3.awayScore}`,
        this.overdrive >= 100
      );
    } else {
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
    }

    // 7. Hotspot Marker & 3-Point Rack (solo modes only)
    const isSoloPlaying = this.phase === 'playing' && this.settings.mode !== 'match3v3';
    this.effects.updateHotspot(
      this.shooterX,
      this.shooterZ,
      this.spotMultiplier,
      isSoloPlaying && this.settings.mode !== 'freestyle',
      timeSec
    );
    this.effects.updateRack(
      isSoloPlaying && this.settings.mode === 'threepoint',
      this.shooterX,
      this.shooterZ,
      this.rackBallIndex
    );

    this.effects.update(dt * timeScale, this.streak >= 3, this.overdrive >= 100);

    // 8. Update Broadcast Camera
    this.updateCamera(dt, timeSec);

    // 9. Throttled UI Snapshot (~60Hz when charging, ~20Hz otherwise)
    this.snapshotAccum += dt;
    const snapInterval = this.input.isCharging ? 0.016 : 0.05;
    if (this.snapshotAccum >= snapInterval) {
      this.snapshotAccum = 0;
      this.emitSnapshot();
    }
  }

  // --- Broadcast Camera System ---

  private snapCameraForCurrentMode(): void {
    const pose = this.computeActiveCameraPose(0);
    this.cameraPosSmooth.copy(pose.pos);
    this.cameraLookAt.copy(pose.lookAt);
    this.camera.fov = pose.fov;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(this.cameraPosSmooth);
    this.camera.lookAt(this.cameraLookAt);
  }

  private computeActiveCameraPose(timeSec: number): { pos: THREE.Vector3; lookAt: THREE.Vector3; fov: number } {
    if (this.settings.mode === 'match3v3') {
      const handler = this.match3v3.getBallHandler();
      const focusX = this.shotInFlight ? this.physics.pos.x : handler?.pos.x ?? this.match3v3.getActiveUserPlayer().pos.x;
      if (this.settings.cameraMode === 'sideline') {
        return {
          pos: new THREE.Vector3(-12.5, 5.6, 5.8 + focusX * 0.08),
          lookAt: new THREE.Vector3(0, 1.8, 4.2),
          fov: 52,
        };
      }
      return {
        pos: new THREE.Vector3(focusX * 0.38, 5.15, 13.9),
        lookAt: new THREE.Vector3(focusX * 0.28, 1.55, 4.4),
        fov: 52,
      };
    }

    // Solo Over-the-Shoulder behind animated #0 player
    const dx = HOOP.rimCenterX - this.shooterX;
    const dz = HOOP.rimCenterZ - this.shooterZ;
    const dist = Math.max(0.5, Math.hypot(dx, dz));
    const ux = dx / dist;
    const uz = dz / dist;
    const nearSideline = Math.abs(this.shooterX) > 5.4;
    const backDist = nearSideline ? 2.85 : 4.25;
    const rightX = -uz;
    const rightZ = ux;

    const lift = this.input.isCharging
      ? Math.min(BALL.jumpLiftMeters, (this.input.currentMeterValue / 0.78) * BALL.jumpLiftMeters)
      : this.releaseJumpLift;

    const swayX = Math.sin(timeSec * 1.1) * 0.018;
    const swayY = Math.cos(timeSec * 1.5) * 0.012;

    const camX = Math.max(-7.95, Math.min(7.95, this.shooterX - ux * backDist + rightX * 0.42 + swayX));
    const camY = 2.85 + lift * 0.6 + swayY;
    const camZ = Math.max(0.5, Math.min(14.9, this.shooterZ - uz * backDist + rightZ * 0.42));

    return {
      pos: new THREE.Vector3(camX, camY, camZ),
      lookAt: new THREE.Vector3(HOOP.rimCenterX, 1.88 + lift * 0.1, HOOP.rimCenterZ),
      fov: 58,
    };
  }

  private updateCamera(dt: number, timeSec: number): void {
    if (this.phase === 'title') {
      this.titleOrbitAngle += dt * 0.14;
      const targetPos = new THREE.Vector3(
        Math.sin(this.titleOrbitAngle) * 6.8,
        3.65 + Math.sin(timeSec * 0.4) * 0.35,
        12.4 + Math.cos(this.titleOrbitAngle * 0.5) * 1.4
      );
      const targetLook = new THREE.Vector3(0, 1.85, 4.8);
      this.cameraPosSmooth.lerp(targetPos, Math.min(1, dt * 2.8));
      this.cameraLookAt.lerp(targetLook, Math.min(1, dt * 2.8));
      if (Math.abs(this.camera.fov - 50) > 0.05) {
        this.camera.fov += (50 - this.camera.fov) * Math.min(1, dt * 4);
        this.camera.updateProjectionMatrix();
      }
    } else if (this.slowMoTimer > 0) {
      const dramaticPos = new THREE.Vector3(1.6, 2.95, HOOP.rimCenterZ + 4.35);
      const dramaticLook = new THREE.Vector3(0, 3.25, HOOP.backboardFrontZ);
      this.cameraPosSmooth.lerp(dramaticPos, Math.min(1, dt * 5.0));
      this.cameraLookAt.lerp(dramaticLook, Math.min(1, dt * 7.0));
      if (Math.abs(this.camera.fov - 44) > 0.05) {
        this.camera.fov += (44 - this.camera.fov) * Math.min(1, dt * 6);
        this.camera.updateProjectionMatrix();
      }
    } else {
      const pose = this.computeActiveCameraPose(timeSec);
      if (this.shotInFlight && this.settings.mode !== 'match3v3') {
        pose.lookAt.lerp(this.physics.pos, 0.28);
      }
      const lerpRate = this.settings.mode === 'match3v3' ? 4.8 : this.shotInFlight ? 5.5 : 8.2;
      this.cameraPosSmooth.lerp(pose.pos, Math.min(1, dt * lerpRate));
      this.cameraLookAt.lerp(pose.lookAt, Math.min(1, dt * (lerpRate + 1.4)));

      const targetFov = pose.fov + this.releaseFovBoost;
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

  private computeMeterScreenPos(): { x: number; y: number } | null {
    if (this.phase !== 'playing' || !this.input.isCharging) return null;
    const model =
      this.settings.mode === 'match3v3' ? this.match3v3.getActiveUserPlayer().model : this.soloPlayer;
    model.getRightShoulderWorldPosition(this.tmpVec);

    // Offset slightly right of shoulder in camera space so curved arc hugs the shooter cleanly
    this.camera.getWorldDirection(this.tmpForward);
    this.tmpRight.crossVectors(this.tmpForward, this.camera.up).normalize();
    this.tmpVecB.copy(this.tmpVec).addScaledVector(this.tmpRight, 0.55);
    this.tmpVecB.y += 0.35;
    this.tmpVecB.project(this.camera);

    if (this.tmpVecB.z < -1 || this.tmpVecB.z > 1) return null;

    const w = window.innerWidth;
    const h = window.innerHeight;
    const sx = (this.tmpVecB.x * 0.5 + 0.5) * w;
    const sy = (-this.tmpVecB.y * 0.5 + 0.5) * h;

    return {
      x: Math.round(Math.max(104, Math.min(w - 104, sx))),
      y: Math.round(Math.max(120, Math.min(h - 150, sy))),
    };
  }

  private render(): void {
    if (this.settings.quality === 'balanced') {
      this.renderer.render(this.scene, this.camera);
    } else {
      this.composer.render();
    }
  }

  private emitSnapshot(): void {
    const is3v3 = this.settings.mode === 'match3v3';
    const activePlayer = is3v3 ? this.match3v3.getActiveUserPlayer() : null;
    const spotDist = is3v3
      ? Math.hypot((activePlayer?.pos.x ?? 0) - HOOP.rimCenterX, (activePlayer?.pos.z ?? 8) - HOOP.rimCenterZ)
      : Math.hypot(this.shooterX - HOOP.rimCenterX, this.shooterZ - HOOP.rimCenterZ);

    this.onSnapshot({
      phase: this.phase,
      mode: this.settings.mode,
      venue: this.settings.venue,
      skin: this.settings.skin,
      difficulty: this.settings.difficulty,
      cameraMode: this.settings.cameraMode,
      quality: this.settings.quality,
      muted: this.settings.muted,

      score: is3v3 ? this.match3v3.homeScore : this.score,
      highScore: this.highScores[this.settings.mode],
      timeRemaining: is3v3 ? this.match3v3.shotClock : this.timeRemaining,
      shotActive: this.shotInFlight || this.soloDunkActive,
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

      spotLabel: is3v3 ? '3v3 半場比賽' : this.spotLabel,
      spotMultiplier: is3v3 ? 1 : this.spotMultiplier,
      spotDistanceMeters: spotDist,
      isThreePointer: is3v3
        ? this.computeIsThreePointer(activePlayer?.pos.x ?? 0, activePlayer?.pos.z ?? 8)
        : this.spotIsThree,

      rackIndex: this.rackIndex,
      rackBallIndex: this.rackBallIndex,
      totalRacks: THREE_POINT_SPOTS.length,
      ballsPerRack: 5,
      isMoneyBall: this.getCurrentMoneyBallActive(),

      meterValue: this.input.currentMeterValue,
      meterCharging: this.input.isCharging,
      isDunkCharging: this.input.isDunkCharging,
      sweetSpotCenter: this.input.sweetSpotCenter,
      sweetSpotHalfWidth: this.input.sweetSpotHalfWidth,
      contestPct: this.currentContestPct,
      contestTier: this.currentContestTier,
      meterScreenPos: this.computeMeterScreenPos(),

      wind: { ...this.wind },
      lastShot: this.lastShot,
      match3v3: is3v3 ? this.match3v3.getSnapshot() : null,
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
    this.match3v3.dispose();
    this.soloPlayer.dispose();
    this.arena.dispose();
    this.hoop.dispose();
    this.effects.dispose();
    this.sound.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
