import * as THREE from 'three';
import { BALL, COURT, HOOP } from '../physics/constants.ts';
import { solveShotToTarget } from '../physics/ballPhysics.ts';
import { PlayerModel, type PlayerAnimState, type PlayerAppearance } from '../scene/playerModel.ts';
import type {
  ContestTier,
  DifficultyLevel,
  Match3v3StateSnapshot,
  PlayerRole,
  ShotQuality,
  TeamId,
} from '../types.ts';

export type MatchSubPhase = 'checkball' | 'live' | 'pass' | 'dunk' | 'shot' | 'rebound' | 'scorepause' | 'gameover';

export interface PlayerEntity {
  index: number;
  model: PlayerModel;
  team: TeamId;
  role: PlayerRole;
  number: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  facingYaw: number;
  stamina: number;
  animState: PlayerAnimState;
  actionTimer: number;
  dribbleHand: 1 | -1;
  crossoverTimer: number;
  crossoverDirX: number;
  crossoverDirZ: number;
  stealCooldown: number;
  jumpCooldown: number;
  aiThinkTimer: number;
  aiSpotTarget: THREE.Vector3;
  aiHoldingTime: number;
  aiWantPass: boolean;
  aiPlannedShotQuality: number;
}

export interface Match3v3HostCallbacks {
  launchBallPhysics: (startPos: THREE.Vector3, velocity: THREE.Vector3, spin: THREE.Vector3) => void;
  resetBallHeld: (pos: THREE.Vector3) => void;
  getBallPos: () => THREE.Vector3;
  getBallVel: () => THREE.Vector3;
  isBallShotActive: () => boolean;
  onDribbleBounce: () => void;
  onReleaseShot: (info: {
    shooter: PlayerEntity;
    isDunk: boolean;
    releasePct: number;
    shotQuality: ShotQuality;
    contestPct: number;
    contestTier: ContestTier;
    distanceMeters: number;
    arcPeakMeters: number;
  }) => void;
  onPass: () => void;
  onBlock: (blocker: PlayerEntity) => void;
  onStealSuccess: (stealer: PlayerEntity) => void;
  onRebound: (player: PlayerEntity, isOffensive: boolean) => void;
  onDunkComplete: (dunker: PlayerEntity, points: number, assist: boolean) => void;
  onWhistle: (reason: string) => void;
  onSneakerSqueak: () => void;
  onBanner: (title: string, subtitle: string) => void;
  onGameOver: (winner: TeamId) => void;
}

const ROSTER: readonly PlayerAppearance[] = [
  // HOME: BREAKERS (Obsidian + Championship Gold)
  {
    id: 'home-0', name: 'MERCER', team: 'home', role: 'PG', jerseyNumber: 0,
    heightMeters: 1.88, skinColor: '#C68652', hairColor: '#1a1410', hairStyle: 'fade',
    armSleeveRight: true, sneakerPrimary: '#1a1e28', sneakerAccent: '#E8A838',
  },
  {
    id: 'home-7', name: 'KAI', team: 'home', role: 'WING', jerseyNumber: 7,
    heightMeters: 1.98, skinColor: '#D9A073', hairColor: '#161414', hairStyle: 'headband',
    legSleeve: true, sneakerPrimary: '#E8A838', sneakerAccent: '#141923',
  },
  {
    id: 'home-34', name: 'VANCE', team: 'home', role: 'BIG', jerseyNumber: 34,
    heightMeters: 2.08, skinColor: '#7A482A', hairColor: '#141110', hairStyle: 'curly',
    armSleeveLeft: true, sneakerPrimary: '#161a24', sneakerAccent: '#F7F5F0',
  },
  // AWAY: TITANS (Warm Ivory + Arena Crimson)
  {
    id: 'away-3', name: 'COLE', team: 'away', role: 'PG', jerseyNumber: 3,
    heightMeters: 1.88, skinColor: '#9B6237', hairColor: '#181412', hairStyle: 'braids',
    armSleeveLeft: true, sneakerPrimary: '#C8282B', sneakerAccent: '#F2EEE5',
  },
  {
    id: 'away-11', name: 'SATO', team: 'away', role: 'WING', jerseyNumber: 11,
    heightMeters: 1.97, skinColor: '#DCA97E', hairColor: '#151518', hairStyle: 'fade',
    sneakerPrimary: '#F2EEE5', sneakerAccent: '#C8282B',
  },
  {
    id: 'away-23', name: 'REYES', team: 'away', role: 'BIG', jerseyNumber: 23,
    heightMeters: 2.07, skinColor: '#6E3F24', hairColor: '#121010', hairStyle: 'headband',
    armSleeveRight: true, sneakerPrimary: '#182438', sneakerAccent: '#C8282B',
  },
];

function computeIsThree(x: number, z: number): boolean {
  if (z <= COURT.threePointCornerBreakZ) {
    return Math.abs(x) >= COURT.threePointCornerX;
  }
  return Math.hypot(x - HOOP.rimCenterX, z - HOOP.rimCenterZ) >= COURT.threePointRadius;
}

export class Match3v3Controller {
  readonly root = new THREE.Group();
  readonly players: PlayerEntity[] = [];

  private readonly host: Match3v3HostCallbacks;
  private difficulty: DifficultyLevel = 'standard';

  // Match state
  subPhase: MatchSubPhase = 'checkball';
  homeScore = 0;
  awayScore = 0;
  readonly targetScore = 21;
  shotClock = 24.0;
  possession: TeamId = 'home';
  needsClearArc = false;
  winner: TeamId | null = null;

  activeHomeIdx = 0; // 0..2
  ballHandlerIdx = 0; // 0..5, or -1 during flight/rebound
  lastShooterIdx = 0;
  lastShotIsThree = false;
  lastPasserIdx = -1;
  assistTimer = 0;
  shotReleaseAge = 0;
  shotBlockedThisPossession = false;

  // Timers
  private phaseTimer = 0;
  private looseBallTimer = 0;
  private passToIdx = 1;
  private passProgress = 0;
  private passDuration = 0.34;
  private passStartPos = new THREE.Vector3();

  private dunkerIdx = 0;
  private dunkStartPos = new THREE.Vector3();
  private dunkProgress = 0;
  private dunkDuration = 0.50;
  private dunkScoredFlag = false;

  private statusHint = '';
  private currentBallDisplayPos = new THREE.Vector3(0, 1.2, 9.0);
  private dribbleBounceProg = 0;
  private tmpVec = new THREE.Vector3();
  private tmpVecB = new THREE.Vector3();

  // Telemetry stats for user team
  assists = 0;
  rebounds = 0;
  blocks = 0;
  steals = 0;
  dunks = 0;

  constructor(maxAnisotropy: number, host: Match3v3HostCallbacks) {
    this.host = host;
    this.root.name = 'Match3v3Players';

    ROSTER.forEach((app, idx) => {
      const model = new PlayerModel(app, maxAnisotropy);
      this.root.add(model.group);
      this.players.push({
        index: idx,
        model,
        team: app.team,
        role: app.role,
        number: app.jerseyNumber,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        facingYaw: Math.PI,
        stamina: 100,
        animState: 'idle',
        actionTimer: 0,
        dribbleHand: -1,
        crossoverTimer: 0,
        crossoverDirX: 0,
        crossoverDirZ: 0,
        stealCooldown: 0,
        jumpCooldown: 0,
        aiThinkTimer: 0.4 + idx * 0.12,
        aiSpotTarget: new THREE.Vector3(),
        aiHoldingTime: 0,
        aiWantPass: false,
        aiPlannedShotQuality: 0.78,
      });
    });

    this.arrangeFormation('home', true);
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  setDifficulty(diff: DifficultyLevel): void {
    this.difficulty = diff;
  }

  resetMatch(): void {
    this.homeScore = 0;
    this.awayScore = 0;
    this.winner = null;
    this.assists = 0;
    this.rebounds = 0;
    this.blocks = 0;
    this.steals = 0;
    this.dunks = 0;
    this.activeHomeIdx = 0;
    this.lastPasserIdx = -1;
    this.assistTimer = 0;
    this.shotClock = 24.0;
    this.needsClearArc = false;
    this.startCheckBall('home', '開球 TIP-OFF');
  }

  startWarmupPose(): void {
    this.arrangeFormation('home', true);
    this.players.forEach((p, idx) => {
      p.animState = idx === 0 ? 'dribble' : 'idle';
      p.model.group.position.copy(p.pos);
      p.model.group.rotation.y = p.facingYaw;
    });
  }

  private startCheckBall(team: TeamId, banner?: string): void {
    this.possession = team;
    this.subPhase = 'checkball';
    this.phaseTimer = 0.95;
    this.shotClock = 24.0;
    this.needsClearArc = false;
    this.lastPasserIdx = -1;
    this.assistTimer = 0;
    this.arrangeFormation(team, true);
    this.ballHandlerIdx = team === 'home' ? 0 : 3;
    if (team === 'home') {
      this.activeHomeIdx = 0;
    }
    const handler = this.players[this.ballHandlerIdx];
    handler.model.getBallSocketWorldPosition(this.currentBallDisplayPos, 'hold');
    this.host.resetBallHeld(this.currentBallDisplayPos);
    this.statusHint = team === 'home' ? '我方發球 • 準備進攻' : '對手發球 • 準備防守';
    if (banner) {
      this.host.onBanner(banner, this.statusHint);
    }
  }

  private arrangeFormation(offenseTeam: TeamId, resetPositions: boolean): void {
    const offBase = offenseTeam === 'home' ? 0 : 3;
    const defBase = offenseTeam === 'home' ? 3 : 0;

    const offSpots: Array<[number, number]> = [
      [0.0, 9.25],     // PG top of key
      [-5.15, 6.25],   // Wing left
      [2.65, 3.35],    // Big right dunker/post
    ];
    const defSpots: Array<[number, number]> = [
      [0.0, 7.15],
      [-3.95, 5.25],
      [1.85, 2.55],
    ];

    for (let k = 0; k < 3; k++) {
      const o = this.players[offBase + k];
      const d = this.players[defBase + k];
      o.aiSpotTarget.set(offSpots[k][0], 0, offSpots[k][1]);
      d.aiSpotTarget.set(defSpots[k][0], 0, defSpots[k][1]);
      if (resetPositions) {
        o.pos.set(offSpots[k][0], 0, offSpots[k][1]);
        o.vel.set(0, 0, 0);
        o.facingYaw = Math.atan2(HOOP.rimCenterX - o.pos.x, HOOP.rimCenterZ - o.pos.z);
        o.animState = 'idle';
        o.aiHoldingTime = 0;
        o.stamina = 100;

        d.pos.set(defSpots[k][0], 0, defSpots[k][1]);
        d.vel.set(0, 0, 0);
        d.facingYaw = Math.atan2(o.pos.x - d.pos.x, o.pos.z - d.pos.z);
        d.animState = 'defense';
        d.stamina = 100;
      }
    }
  }

  getActiveUserPlayer(): PlayerEntity {
    return this.players[this.activeHomeIdx];
  }

  getBallHandler(): PlayerEntity | null {
    return this.ballHandlerIdx >= 0 ? this.players[this.ballHandlerIdx] : null;
  }

  isUserOnOffense(): boolean {
    return this.possession === 'home';
  }

  doesUserHaveBall(): boolean {
    return this.ballHandlerIdx === this.activeHomeIdx && this.possession === 'home' && this.subPhase === 'live';
  }

  canUserShootNow(): boolean {
    return this.doesUserHaveBall() && !this.needsClearArc;
  }

  canUserDunkNow(): boolean {
    if (!this.canUserShootNow()) return false;
    const p = this.getActiveUserPlayer();
    const dist = Math.hypot(p.pos.x - HOOP.rimCenterX, p.pos.z - HOOP.rimCenterZ);
    return dist <= 2.75;
  }

  computeContest(shooter: PlayerEntity): { pct: number; tier: ContestTier; sweetSpotHalfWidth: number } {
    const oppBase = shooter.team === 'home' ? 3 : 0;
    let maxPressure = 0;

    const toRimX = HOOP.rimCenterX - shooter.pos.x;
    const toRimZ = HOOP.rimCenterZ - shooter.pos.z;
    const rimDist = Math.max(0.1, Math.hypot(toRimX, toRimZ));
    const ux = toRimX / rimDist;
    const uz = toRimZ / rimDist;

    for (let k = 0; k < 3; k++) {
      const def = this.players[oppBase + k];
      const dx = def.pos.x - shooter.pos.x;
      const dz = def.pos.z - shooter.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 2.8) continue;

      // Defenders standing between shooter and rim create stronger contest
      const forwardDot = (dx * ux + dz * uz) / Math.max(0.1, d);
      const laneFactor = forwardDot > 0.15 ? 1.0 : 0.45;
      const jumpBonus = def.animState === 'block' ? 1.38 : 1.0;
      const raw = Math.max(0, (2.6 - d) / 1.95) * laneFactor * jumpBonus * 100;
      if (raw > maxPressure) maxPressure = raw;
    }

    const pct = Math.round(Math.max(0, Math.min(100, maxPressure)));
    const isPro = this.difficulty === 'pro';

    let tier: ContestTier = 'open';
    let hw = isPro ? 0.068 : 0.095;
    if (pct >= 80) {
      tier = 'smothered';
      hw = isPro ? 0.022 : 0.032;
    } else if (pct >= 50) {
      tier = 'heavy';
      hw = isPro ? 0.033 : 0.046;
    } else if (pct >= 20) {
      tier = 'light';
      hw = isPro ? 0.048 : 0.068;
    }

    return { pct, tier, sweetSpotHalfWidth: hw };
  }

  // --- User Actions ---

  handleUserPassOrSwitch(): void {
    if (this.subPhase !== 'live') return;
    if (this.possession === 'home') {
      if (this.ballHandlerIdx === this.activeHomeIdx) {
        // Pass to open/nearest directional teammate
        const passer = this.players[this.activeHomeIdx];
        const mates = [0, 1, 2].filter((i) => i !== this.activeHomeIdx);
        let bestIdx = mates[0];
        let bestScore = -999;
        for (const mIdx of mates) {
          const m = this.players[mIdx];
          const contest = this.computeContest(m).pct;
          const dist = passer.pos.distanceTo(m.pos);
          const clearBonus = this.needsClearArc && computeIsThree(m.pos.x, m.pos.z) ? 120 : 0;
          const score = (100 - contest) + clearBonus - dist * 2;
          if (score > bestScore) {
            bestScore = score;
            bestIdx = mIdx;
          }
        }
        this.initiatePass(this.activeHomeIdx, bestIdx);
        this.activeHomeIdx = bestIdx;
      } else if (this.ballHandlerIdx >= 0 && this.ballHandlerIdx < 3) {
        // Call for pass from AI teammate
        this.initiatePass(this.ballHandlerIdx, this.activeHomeIdx);
      }
    } else {
      // Defense: switch to defender closest to opposing ball handler
      const target = this.getBallHandler()?.pos ?? this.host.getBallPos();
      let best = this.activeHomeIdx;
      let bestD = Infinity;
      for (let i = 0; i < 3; i++) {
        const d = Math.hypot(this.players[i].pos.x - target.x, this.players[i].pos.z - target.z);
        if (d < bestD && i !== this.activeHomeIdx) {
          bestD = d;
          best = i;
        }
      }
      this.activeHomeIdx = best;
      this.statusHint = `切換防守 #${this.players[best].number}`;
    }
  }

  handleUserCrossover(moveX: number, moveZ: number): void {
    if (this.subPhase !== 'live' || !this.doesUserHaveBall()) return;
    const p = this.getActiveUserPlayer();
    if (p.crossoverTimer > 0 || p.stamina < 14) return;
    p.stamina = Math.max(0, p.stamina - 14);
    p.crossoverTimer = 0.24;
    p.dribbleHand = p.dribbleHand === 1 ? -1 : 1;

    if (Math.hypot(moveX, moveZ) > 0.2) {
      p.crossoverDirX = moveX;
      p.crossoverDirZ = moveZ;
    } else {
      // Quick lateral cross step relative to hoop
      const dx = HOOP.rimCenterX - p.pos.x;
      const dz = HOOP.rimCenterZ - p.pos.z;
      const len = Math.max(0.1, Math.hypot(dx, dz));
      p.crossoverDirX = (-dz / len) * -p.dribbleHand;
      p.crossoverDirZ = (dx / len) * -p.dribbleHand;
    }
    this.host.onSneakerSqueak();
  }

  handleUserDefenseJump(): void {
    if (this.subPhase !== 'live' && this.subPhase !== 'shot' && this.subPhase !== 'rebound') return;
    const p = this.getActiveUserPlayer();
    if (p.jumpCooldown > 0) return;
    p.animState = 'block';
    p.actionTimer = 0;
    p.jumpCooldown = 0.72;

    // Immediate block check if opposing shooter just released right in front of us
    if (this.subPhase === 'shot' && this.possession === 'away' && !this.shotBlockedThisPossession && this.shotReleaseAge <= 0.36) {
      const bPos = this.host.getBallPos();
      const dHoriz = Math.hypot(p.pos.x - bPos.x, p.pos.z - bPos.z);
      if (dHoriz <= 1.38 && bPos.y <= 3.55) {
        this.executeBlock(p);
      }
    }
  }

  handleUserSteal(): void {
    if (this.subPhase !== 'live' || this.possession !== 'away') return;
    const def = this.getActiveUserPlayer();
    if (def.stealCooldown > 0) return;
    def.stealCooldown = 0.85;
    def.actionTimer = 0;

    const handler = this.getBallHandler();
    if (!handler) return;
    const d = def.pos.distanceTo(handler.pos);
    if (d <= 1.45) {
      const chance = this.difficulty === 'pro' ? 0.28 : 0.42;
      if (Math.random() < chance) {
        this.steals++;
        this.possession = 'home';
        this.ballHandlerIdx = def.index;
        this.needsClearArc = !computeIsThree(def.pos.x, def.pos.z);
        this.shotClock = 24.0;
        this.lastPasserIdx = -1;
        this.statusHint = this.needsClearArc ? '抄截成功! 帶球至三分線外洗球!' : '抄截成功! 快攻反擊!';
        this.host.onStealSuccess(def);
        this.host.onBanner('STEAL!', '抄截成功');
      } else {
        this.host.onSneakerSqueak();
        this.statusHint = '抄球落空 • 保持站位';
      }
    }
  }

  executeUserShotRelease(releasePct: number, isDunk: boolean, powerMult: number, windX: number, windZ: number): void {
    if (!this.canUserShootNow()) return;
    const shooter = this.getActiveUserPlayer();
    const contest = this.computeContest(shooter);
    if (isDunk) {
      this.startDunkAction(shooter, releasePct, contest.pct, contest.tier);
    } else {
      this.launchJumper(shooter, releasePct, powerMult, contest.pct, contest.tier, windX, windZ);
    }
  }

  private executeBlock(blocker: PlayerEntity): void {
    this.shotBlockedThisPossession = true;
    this.blocks++;
    const bVel = this.host.getBallVel();
    // Swat ball sharply away from rim into live loose rebound
    bVel.set(
      (Math.random() - 0.5) * 3.8 + (blocker.pos.x - HOOP.rimCenterX) * -0.4,
      1.8 + Math.random() * 1.4,
      3.5 + Math.random() * 2.2
    );
    this.subPhase = 'rebound';
    this.looseBallTimer = 0;
    this.host.onBlock(blocker);
    this.host.onBanner('BLOCKED!', '霸氣火鍋封蓋!');
    this.statusHint = '封蓋成功! 搶下籃板!';
  }

  private initiatePass(fromIdx: number, toIdx: number): void {
    this.passToIdx = toIdx;
    const from = this.players[fromIdx];
    const to = this.players[toIdx];
    from.model.getBallSocketWorldPosition(this.passStartPos, 'hold');
    from.animState = 'pass';
    from.actionTimer = 0;
    from.facingYaw = Math.atan2(to.pos.x - from.pos.x, to.pos.z - from.pos.z);

    const dist = from.pos.distanceTo(to.pos);
    this.passDuration = Math.max(0.22, Math.min(0.46, dist * 0.055));
    this.passProgress = 0;
    this.subPhase = 'pass';
    this.ballHandlerIdx = -1;
    this.lastPasserIdx = fromIdx;
    this.assistTimer = 4.5;
    this.host.onPass();
  }

  private startDunkAction(shooter: PlayerEntity, releasePct: number, contestPct: number, contestTier: ContestTier): void {
    this.dunkerIdx = shooter.index;
    this.dunkStartPos.copy(shooter.pos);
    this.dunkProgress = 0;
    this.dunkDuration = 0.48;
    this.dunkScoredFlag = false;
    this.lastShooterIdx = shooter.index;
    this.lastShotIsThree = false;
    this.ballHandlerIdx = -1;
    this.subPhase = 'dunk';
    shooter.animState = 'dunk';
    shooter.actionTimer = 0;
    shooter.facingYaw = Math.atan2(HOOP.rimCenterX - shooter.pos.x, HOOP.rimCenterZ - shooter.pos.z);
    if (shooter.team === 'home') this.dunks++;

    this.host.onReleaseShot({
      shooter,
      isDunk: true,
      releasePct,
      shotQuality: Math.abs(releasePct - 0.78) <= 0.12 ? 'perfect' : 'great',
      contestPct,
      contestTier,
      distanceMeters: Math.hypot(shooter.pos.x - HOOP.rimCenterX, shooter.pos.z - HOOP.rimCenterZ),
      arcPeakMeters: 3.6,
    });
  }

  private launchJumper(
    shooter: PlayerEntity,
    releasePct: number,
    powerMult: number,
    contestPct: number,
    contestTier: ContestTier,
    windX: number,
    windZ: number
  ): void {
    shooter.animState = 'jumpshot';
    shooter.actionTimer = 0;
    shooter.facingYaw = Math.atan2(HOOP.rimCenterX - shooter.pos.x, HOOP.rimCenterZ - shooter.pos.z);
    const releasePos = shooter.model.getBallSocketWorldPosition(this.tmpVec, 'shoot');
    releasePos.y = Math.max(2.38, releasePos.y);

    const dist = Math.hypot(shooter.pos.x - HOOP.rimCenterX, shooter.pos.z - HOOP.rimCenterZ);
    const isBankAngle = Math.abs(shooter.pos.x) >= 2.1 && dist <= 5.3 && Math.abs(shooter.pos.z - HOOP.rimCenterZ) >= 1.8;
    const bankTargetX = Math.sign(shooter.pos.x) * 0.24;
    const target = isBankAngle
      ? new THREE.Vector3(bankTargetX, 3.30, HOOP.backboardFrontZ + BALL.radius)
      : new THREE.Vector3(HOOP.rimCenterX, HOOP.rimCenterY, HOOP.rimCenterZ);

    const sol = solveShotToTarget(releasePos, target, isBankAngle, windX, windZ);
    const velocity = new THREE.Vector3(
      sol.velocity.x * powerMult,
      sol.velocity.y * (1.0 + (powerMult - 1.0) * 0.72),
      sol.velocity.z * powerMult
    );

    const sweetDiff = Math.abs(releasePct - 0.78);
    let shotQuality: ShotQuality = 'good';
    if (sweetDiff <= 0.045) shotQuality = 'perfect';
    else if (sweetDiff <= 0.088) shotQuality = 'great';
    else if (sweetDiff > 0.14) shotQuality = releasePct < 0.78 ? 'early' : 'late';

    this.lastShooterIdx = shooter.index;
    this.lastShotIsThree = computeIsThree(shooter.pos.x, shooter.pos.z);
    this.ballHandlerIdx = -1;
    this.shotReleaseAge = 0;
    this.shotBlockedThisPossession = false;
    this.subPhase = 'shot';
    this.looseBallTimer = 0;
    this.host.launchBallPhysics(releasePos, velocity, sol.spin);

    this.host.onReleaseShot({
      shooter,
      isDunk: false,
      releasePct,
      shotQuality,
      contestPct,
      contestTier,
      distanceMeters: dist,
      arcPeakMeters: sol.arcPeakMeters,
    });
  }

  onBallScored(): { points: number; scorerTeam: TeamId; isAssist: boolean } | null {
    if (this.subPhase !== 'shot' && this.subPhase !== 'rebound') return null;
    const scorer = this.players[this.lastShooterIdx];
    const pts = this.lastShotIsThree ? 3 : 2;
    const isAssist =
      this.lastPasserIdx >= 0 &&
      this.lastPasserIdx !== this.lastShooterIdx &&
      this.players[this.lastPasserIdx].team === scorer.team &&
      this.assistTimer > 0;

    this.applyScore(scorer.team, pts, isAssist);
    return { points: pts, scorerTeam: scorer.team, isAssist };
  }

  private applyScore(team: TeamId, pts: number, isAssist: boolean): void {
    if (team === 'home') {
      this.homeScore += pts;
      if (isAssist) this.assists++;
    } else {
      this.awayScore += pts;
    }

    if (this.homeScore >= this.targetScore || this.awayScore >= this.targetScore) {
      this.winner = this.homeScore >= this.targetScore ? 'home' : 'away';
      this.subPhase = 'gameover';
      this.host.onGameOver(this.winner);
      return;
    }

    // Standard streetball: possession switches to team scored upon
    this.possession = team === 'home' ? 'away' : 'home';
    this.subPhase = 'scorepause';
    this.phaseTimer = 1.35;
    this.statusHint = team === 'home' ? '我方得分!' : '對手得分!';
  }

  onBallMissedOrDead(): void {
    if (this.subPhase === 'shot') {
      this.subPhase = 'rebound';
      this.looseBallTimer = 0;
      this.statusHint = '籃板爭奪!';
    }
  }

  // --- Main Fixed/Variable Frame Step ---

  update(
    dt: number,
    moveInput: { x: number; z: number },
    isSprinting: boolean,
    isUserCharging: boolean,
    userChargeProgress: number,
    windX: number,
    windZ: number
  ): void {
    // Decrement cooldowns
    if (this.assistTimer > 0) this.assistTimer = Math.max(0, this.assistTimer - dt);
    for (const p of this.players) {
      p.actionTimer += dt;
      if (p.crossoverTimer > 0) p.crossoverTimer = Math.max(0, p.crossoverTimer - dt);
      if (p.stealCooldown > 0) p.stealCooldown = Math.max(0, p.stealCooldown - dt);
      if (p.jumpCooldown > 0) p.jumpCooldown = Math.max(0, p.jumpCooldown - dt);
    }

    if (this.subPhase === 'gameover') {
      this.players.forEach((p) => {
        p.animState = p.team === this.winner ? 'celebrate' : 'idle';
        p.model.updateAnimation(dt, {
          state: p.animState,
          moveSpeed: 0,
          chargeProgress: 0,
          actionTimer: p.actionTimer,
          hasBall: false,
          isUserControlled: false,
          staminaPct: p.stamina,
        });
      });
      return;
    }

    if (this.subPhase === 'checkball') {
      this.phaseTimer -= dt;
      this.updateAllAnimations(dt, false, 0);
      const handler = this.players[this.ballHandlerIdx];
      handler.model.getBallSocketWorldPosition(this.currentBallDisplayPos, 'hold');
      this.host.resetBallHeld(this.currentBallDisplayPos);
      if (this.phaseTimer <= 0) {
        this.subPhase = 'live';
        this.statusHint = this.possession === 'home' ? '進攻開始 • WASD 移動 • 空白鍵蓄力投籃' : '全力防守 • 空白鍵起跳火鍋 • F 抄截';
      }
      return;
    }

    if (this.subPhase === 'scorepause') {
      this.phaseTimer -= dt;
      this.updateAllAnimations(dt, false, 0);
      if (this.phaseTimer <= 0) {
        this.startCheckBall(this.possession);
      }
      return;
    }

    // Shot clock countdown during live play & rebounding
    if (this.subPhase === 'live' || this.subPhase === 'pass') {
      this.shotClock = Math.max(0, this.shotClock - dt);
      if (this.shotClock === 0) {
        this.host.onWhistle('24秒違例!');
        this.host.onBanner('24s VIOLATION', '進攻違例 • 換邊發球');
        this.startCheckBall(this.possession === 'home' ? 'away' : 'home');
        return;
      }
    }

    if (this.subPhase === 'pass') {
      this.passProgress += dt / this.passDuration;
      const to = this.players[this.passToIdx];
      to.model.getBallSocketWorldPosition(this.tmpVecB, 'hold');
      const t = Math.min(1, this.passProgress);
      this.currentBallDisplayPos.lerpVectors(this.passStartPos, this.tmpVecB, t);
      this.currentBallDisplayPos.y += Math.sin(t * Math.PI) * 0.22;
      this.host.resetBallHeld(this.currentBallDisplayPos);

      this.updateMovementAI(dt, moveInput, isSprinting, isUserCharging);
      this.updateAllAnimations(dt, isUserCharging, userChargeProgress);

      if (this.passProgress >= 1) {
        this.ballHandlerIdx = this.passToIdx;
        this.subPhase = 'live';
        to.aiHoldingTime = 0;
        if (this.needsClearArc && computeIsThree(to.pos.x, to.pos.z)) {
          this.needsClearArc = false;
          this.statusHint = '洗球完成! 可以進攻!';
          this.host.onBanner('CLEARED!', '洗球完成');
        }
      }
      return;
    }

    if (this.subPhase === 'dunk') {
      this.dunkProgress += dt / this.dunkDuration;
      const dunker = this.players[this.dunkerIdx];
      const endX = HOOP.rimCenterX;
      const endZ = HOOP.rimCenterZ + 0.55;
      const t = Math.min(1, this.dunkProgress);
      dunker.pos.set(
        this.dunkStartPos.x + (endX - this.dunkStartPos.x) * t,
        0,
        this.dunkStartPos.z + (endZ - this.dunkStartPos.z) * t
      );
      dunker.facingYaw = Math.atan2(HOOP.rimCenterX - dunker.pos.x, HOOP.rimCenterZ - dunker.pos.z);
      dunker.model.group.position.copy(dunker.pos);
      dunker.model.group.rotation.y = dunker.facingYaw;
      dunker.model.updateAnimation(dt, {
        state: 'dunk',
        moveSpeed: 0,
        chargeProgress: t,
        actionTimer: dunker.actionTimer,
        hasBall: true,
        isUserControlled: dunker.index === this.activeHomeIdx,
        staminaPct: dunker.stamina,
      });

      dunker.model.getBallSocketWorldPosition(this.currentBallDisplayPos, 'dunk');
      this.host.resetBallHeld(this.currentBallDisplayPos);

      if (t >= 0.72 && !this.dunkScoredFlag) {
        this.dunkScoredFlag = true;
        const isAssist =
          this.lastPasserIdx >= 0 &&
          this.lastPasserIdx !== dunker.index &&
          this.players[this.lastPasserIdx].team === dunker.team &&
          this.assistTimer > 0;
        this.host.onDunkComplete(dunker, 2, isAssist);
        this.applyScore(dunker.team, 2, isAssist);
      }
      return;
    }

    if (this.subPhase === 'shot') {
      this.shotReleaseAge += dt;
      this.updateMovementAI(dt, moveInput, isSprinting, false);
      this.updateAllAnimations(dt, false, 0);
      // Transition to live rebound once ball bounces below rim without scoring
      const bPos = this.host.getBallPos();
      const bVel = this.host.getBallVel();
      if (this.shotReleaseAge > 0.75 && bVel.y < 0 && bPos.y < 2.95) {
        this.subPhase = 'rebound';
        this.looseBallTimer = 0;
      }
      return;
    }

    if (this.subPhase === 'rebound') {
      this.looseBallTimer += dt;
      const bPos = this.host.getBallPos();
      this.updateReboundChase(dt, bPos);
      this.updateAllAnimations(dt, false, 0);

      // Grab loose rebound check
      if (bPos.y < 2.68 && this.looseBallTimer > 0.15) {
        for (const p of this.players) {
          const d = Math.hypot(p.pos.x - bPos.x, p.pos.z - bPos.z);
          if (d < 1.02) {
            const isOff = p.team === this.possession;
            this.possession = p.team;
            this.ballHandlerIdx = p.index;
            if (p.team === 'home') {
              this.activeHomeIdx = p.index;
              this.rebounds++;
            }
            this.shotClock = isOff ? 14.0 : 24.0;
            this.needsClearArc = !isOff && !computeIsThree(p.pos.x, p.pos.z);
            this.lastPasserIdx = -1;
            this.subPhase = 'live';
            this.host.onRebound(p, isOff);
            this.statusHint = this.needsClearArc
              ? '抓下防守籃板! 帶球或傳球至三分線外洗球!'
              : p.team === 'home'
                ? '進攻籃板! 繼續進攻!'
                : '對手籃板 • 迅速回防!';
            return;
          }
        }
      }

      if (this.looseBallTimer > 3.6 || !this.host.isBallShotActive()) {
        this.host.onWhistle('籃下出界 • 重新發球');
        this.startCheckBall(this.possession === 'home' ? 'away' : 'home');
      }
      return;
    }

    // LIVE play
    this.updateMovementAI(dt, moveInput, isSprinting, isUserCharging, windX, windZ);
    this.resolvePlayerSeparation();

    // Check clear-the-arc status automatically for whoever holds the ball
    const handler = this.getBallHandler();
    if (handler && this.needsClearArc && computeIsThree(handler.pos.x, handler.pos.z)) {
      this.needsClearArc = false;
      this.statusHint = '洗球完成! 可以出手!';
      this.host.onBanner('CLEARED!', '洗球完成');
    }

    const animInfo = this.updateAllAnimations(dt, isUserCharging, userChargeProgress);
    if (handler) {
      const sockMode = isUserCharging && handler.index === this.activeHomeIdx ? 'shoot' : 'dribble';
      handler.model.getBallSocketWorldPosition(this.currentBallDisplayPos, sockMode, this.dribbleBounceProg);
      this.host.resetBallHeld(this.currentBallDisplayPos);
      if (animInfo.handlerBounced) {
        this.host.onDribbleBounce();
      }
    }
  }

  private updateMovementAI(
    dt: number,
    moveInput: { x: number; z: number },
    isSprinting: boolean,
    isUserCharging: boolean,
    windX = 0,
    windZ = 0
  ): void {
    const user = this.players[this.activeHomeIdx];

    // 1. User movement
    if (user.crossoverTimer > 0) {
      user.pos.x += user.crossoverDirX * 7.2 * dt;
      user.pos.z += user.crossoverDirZ * 7.2 * dt;
      user.vel.set(user.crossoverDirX * 7.2, 0, user.crossoverDirZ * 7.2);
    } else if (!isUserCharging) {
      const hasInput = Math.hypot(moveInput.x, moveInput.z) > 0.05;
      const sprinting = isSprinting && hasInput && user.stamina > 8;
      if (sprinting) user.stamina = Math.max(0, user.stamina - 22 * dt);
      else user.stamina = Math.min(100, user.stamina + 14 * dt);

      const baseSpd = user.index === this.ballHandlerIdx ? 4.3 : 4.75;
      const speed = baseSpd * (sprinting ? 1.32 : 1.0);
      user.vel.set(moveInput.x * speed, 0, moveInput.z * speed);
      user.pos.x += user.vel.x * dt;
      user.pos.z += user.vel.z * dt;
    } else {
      user.vel.set(0, 0, 0);
    }

    // Clamp inside half-court
    this.clampToCourt(user);
    if (user.vel.lengthSq() > 0.25 && !isUserCharging && user.index !== this.ballHandlerIdx) {
      user.facingYaw = Math.atan2(user.vel.x, user.vel.z);
    } else if (this.possession === 'home') {
      user.facingYaw = Math.atan2(HOOP.rimCenterX - user.pos.x, HOOP.rimCenterZ - user.pos.z);
    } else if (this.getBallHandler()) {
      const h = this.getBallHandler()!;
      user.facingYaw = Math.atan2(h.pos.x - user.pos.x, h.pos.z - user.pos.z);
    }

    // 2. AI movement for the remaining 5 players
    const offBase = this.possession === 'home' ? 0 : 3;
    const defBase = this.possession === 'home' ? 3 : 0;

    for (let k = 0; k < 3; k++) {
      const off = this.players[offBase + k];
      const def = this.players[defBase + k];

      if (off.index !== this.activeHomeIdx) {
        if (off.index === this.ballHandlerIdx && this.subPhase === 'live') {
          this.updateAIBallHandler(dt, off, windX, windZ);
        } else {
          // Off-ball 3-out spacing with subtle dynamic motion
          const sway = Math.sin(performance.now() * 0.001 + off.index * 2.1) * 0.45;
          const tx = off.aiSpotTarget.x + (k === 2 ? sway * 0.7 : 0);
          const tz = off.aiSpotTarget.z + (k === 1 ? sway : 0);
          this.moveToward(off, tx, tz, 3.6, dt);
          off.facingYaw = Math.atan2(HOOP.rimCenterX - off.pos.x, HOOP.rimCenterZ - off.pos.z);
        }
      }

      if (def.index !== this.activeHomeIdx) {
        // Guard matched offensive player: position 1.15m between man & hoop
        const dx = HOOP.rimCenterX - off.pos.x;
        const dz = HOOP.rimCenterZ - off.pos.z;
        const dLen = Math.max(0.1, Math.hypot(dx, dz));
        const guardDist = off.index === this.ballHandlerIdx ? 1.15 : 1.55;
        const gx = off.pos.x + (dx / dLen) * Math.min(guardDist, dLen * 0.6);
        const gz = off.pos.z + (dz / dLen) * Math.min(guardDist, dLen * 0.6);
        const maxSpd = this.difficulty === 'pro' ? 4.35 : 3.55;
        this.moveToward(def, gx, gz, maxSpd, dt);
        def.facingYaw = Math.atan2(off.pos.x - def.pos.x, off.pos.z - def.pos.z);
      }
    }
  }

  private updateAIBallHandler(dt: number, handler: PlayerEntity, windX: number, windZ: number): void {
    handler.aiHoldingTime += dt;
    handler.aiThinkTimer -= dt;

    // 1. If needsClearArc, immediately dribble straight out past 3PT arc!
    if (this.needsClearArc) {
      const dx = handler.pos.x - HOOP.rimCenterX;
      const dz = handler.pos.z - HOOP.rimCenterZ;
      const len = Math.max(0.1, Math.hypot(dx, dz));
      this.moveToward(handler, HOOP.rimCenterX + (dx / len) * 8.6, HOOP.rimCenterZ + (dz / len) * 8.6, 4.1, dt);
      return;
    }

    // 2. Drive toward open mid-range / rim or perimeter space
    const distToRim = Math.hypot(handler.pos.x - HOOP.rimCenterX, handler.pos.z - HOOP.rimCenterZ);
    const contest = this.computeContest(handler);

    if (handler.aiThinkTimer <= 0) {
      handler.aiThinkTimer = 0.8 + Math.random() * 0.7;

      // Decide: shoot if open or shot clock low, or pass to open teammate
      if (this.shotClock <= 5.5 || (contest.pct < 38 && distToRim < 8.4 && handler.aiHoldingTime > 1.1)) {
        if (distToRim <= 2.55) {
          this.startDunkAction(handler, 0.78, contest.pct, contest.tier);
          return;
        }
        const errSpread = this.difficulty === 'pro' ? 0.085 : 0.13;
        const releasePct = 0.78 + (Math.random() - 0.5) * 2 * errSpread;
        const slope = this.difficulty === 'pro' ? 0.25 : 0.22;
        const err = releasePct - 0.78;
        const powerMult = Math.abs(err) <= contest.sweetSpotHalfWidth ? 1.0 : 1.0 + err * slope;
        this.launchJumper(handler, releasePct, powerMult, contest.pct, contest.tier, windX, windZ);
        return;
      }

      if (handler.aiHoldingTime > 2.2 || contest.pct > 62) {
        const base = handler.team === 'home' ? 0 : 3;
        const mates = [base, base + 1, base + 2].filter((i) => i !== handler.index);
        const pick = mates[Math.floor(Math.random() * mates.length)];
        this.initiatePass(handler.index, pick);
        return;
      }
    }

    // Probe subtly toward paint/wing
    const probeX = handler.aiSpotTarget.x * 0.6 + Math.sin(performance.now() * 0.0014) * 1.4;
    const probeZ = Math.max(3.6, handler.aiSpotTarget.z - Math.min(2.2, handler.aiHoldingTime * 0.5));
    this.moveToward(handler, probeX, probeZ, 3.1, dt);
    handler.facingYaw = Math.atan2(HOOP.rimCenterX - handler.pos.x, HOOP.rimCenterZ - handler.pos.z);
  }

  private updateReboundChase(dt: number, bPos: THREE.Vector3): void {
    for (const p of this.players) {
      if (p.index === this.activeHomeIdx) continue;
      const spd = p.role === 'BIG' ? 4.6 : 4.2;
      this.moveToward(p, bPos.x, bPos.z, spd, dt);
      p.facingYaw = Math.atan2(bPos.x - p.pos.x, bPos.z - p.pos.z);
    }
  }

  private moveToward(p: PlayerEntity, tx: number, tz: number, maxSpeed: number, dt: number): void {
    const dx = tx - p.pos.x;
    const dz = tz - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.12) {
      p.vel.set(0, 0, 0);
      return;
    }
    const sp = Math.min(maxSpeed, d * 5.0);
    p.vel.set((dx / d) * sp, 0, (dz / d) * sp);
    p.pos.x += p.vel.x * dt;
    p.pos.z += p.vel.z * dt;
    this.clampToCourt(p);
  }

  private clampToCourt(p: PlayerEntity): void {
    p.pos.x = Math.max(-7.1, Math.min(7.1, p.pos.x));
    p.pos.z = Math.max(1.0, Math.min(13.2, p.pos.z));
    // Keep outside hydraulic stanchion post area
    const dRim = Math.hypot(p.pos.x - HOOP.rimCenterX, p.pos.z - HOOP.rimCenterZ);
    if (dRim < 0.65 && p.pos.z < HOOP.rimCenterZ) {
      p.pos.z = HOOP.rimCenterZ;
    }
  }

  private resolvePlayerSeparation(): void {
    const minDist = 0.72;
    for (let i = 0; i < this.players.length; i++) {
      for (let j = i + 1; j < this.players.length; j++) {
        const a = this.players[i];
        const b = this.players[j];
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < minDist && d > 1e-4) {
          const push = (minDist - d) * 0.5;
          const nx = dx / d;
          const nz = dz / d;
          a.pos.x -= nx * push;
          a.pos.z -= nz * push;
          b.pos.x += nx * push;
          b.pos.z += nz * push;
          this.clampToCourt(a);
          this.clampToCourt(b);
        }
      }
    }
  }

  private updateAllAnimations(
    dt: number,
    isUserCharging: boolean,
    userChargeProgress: number
  ): { handlerBounced: boolean } {
    let handlerBounced = false;
    const ballHandler = this.getBallHandler();

    for (const p of this.players) {
      p.model.group.position.copy(p.pos);
      p.model.group.rotation.y = p.facingYaw;

      const isUser = p.index === this.activeHomeIdx;
      const hasBall = p.index === this.ballHandlerIdx;
      const spd = Math.hypot(p.vel.x, p.vel.z);

      let state: PlayerAnimState = 'idle';
      let chargeProg = 0;

      if (p.animState === 'block' && p.actionTimer < 0.55) {
        state = 'block';
      } else if (p.animState === 'pass' && p.actionTimer < 0.35) {
        state = 'pass';
      } else if (p.animState === 'jumpshot' && p.actionTimer < 0.65) {
        state = 'jumpshot';
        chargeProg = 0.85 + Math.min(0.25, p.actionTimer * 0.5);
      } else if (hasBall && isUser && isUserCharging) {
        state = 'jumpshot';
        chargeProg = userChargeProgress;
      } else if (hasBall) {
        state = 'dribble';
      } else if (p.team !== this.possession && spd > 0.1) {
        state = 'defense';
      } else if (p.team !== this.possession) {
        state = 'defense';
      } else if (spd > 0.25) {
        state = 'run';
      } else {
        state = 'idle';
      }

      const contest = this.computeContest(p);
      const isOpenTeammate =
        this.possession === 'home' &&
        p.team === 'home' &&
        !hasBall &&
        contest.pct < 28 &&
        !isUser;
      const isPrimaryDef =
        this.possession === 'away' &&
        p.team === 'away' &&
        p.index === this.ballHandlerIdx;

      let showBadge = false;
      let label = '';
      if (isOpenTeammate) {
        showBadge = true;
        label = `[E] #${p.number}`;
      } else if (isUser && this.needsClearArc && hasBall) {
        showBadge = true;
        label = 'CLEAR 3PT';
      }

      const res = p.model.updateAnimation(dt, {
        state,
        moveSpeed: spd,
        chargeProgress: chargeProg,
        actionTimer: p.actionTimer,
        hasBall,
        dribbleHand: p.dribbleHand,
        isUserControlled: isUser,
        staminaPct: p.stamina,
        isOpenTeammate,
        isPrimaryDefender: isPrimaryDef,
        showOverheadBadge: showBadge,
        overheadLabel: label,
      });

      if (hasBall && ballHandler && res.didDribbleBounce) {
        handlerBounced = true;
      }
      if (hasBall) {
        this.dribbleBounceProg = res.dribbleBounceProgress;
      }
    }

    return { handlerBounced };
  }

  getSnapshot(): Match3v3StateSnapshot {
    const active = this.getActiveUserPlayer();
    return {
      homeScore: this.homeScore,
      awayScore: this.awayScore,
      targetScore: this.targetScore,
      shotClock: this.shotClock,
      possession: this.possession,
      needsClearArc: this.needsClearArc,
      isOnOffense: this.possession === 'home',
      userHasBall: this.doesUserHaveBall(),
      activePlayerNumber: active.number,
      activePlayerRole: active.role,
      stamina: Math.round(active.stamina),
      assists: this.assists,
      rebounds: this.rebounds,
      blocks: this.blocks,
      steals: this.steals,
      dunks: this.dunks,
      winner: this.winner,
      statusHint: this.statusHint,
    };
  }

  dispose(): void {
    for (const p of this.players) {
      p.model.dispose();
    }
  }
}
