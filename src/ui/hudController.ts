import type { GameEngine } from '../game/gameEngine.ts';
import type {
  BallSkinId,
  ControlScheme,
  GameModeId,
  GameSnapshot,
  QualityPreset,
  VenueId,
} from '../types.ts';

function arcPoint(cx: number, cy: number, r: number, tNorm: number): [number, number] {
  // Arc sweeps from bottom-left (225 deg in math? Wait: SVG Y-down!)
  // Start (38, 142) around center (90, 90), r=68: angle = +135 deg -> clockwise up to -45 deg (142, 38)!
  // Let's verify: cos(135 deg) = -0.707 -> 90 - 48 = 42, sin(135 deg) = +0.707 -> 90 + 48 = 138.
  // Sweeping clockwise (decreasing angle in SVG? No, clockwise in SVG Y-down is INCREASING angle!):
  // +135 deg -> +180 (left) -> +270 (top: 90, 22) -> +315 (-45 deg: 138, 42)!
  // Wait: tNorm = 0 => +135 deg, tNorm = 1 => +315 deg (180 degree sweep)!
  const deg = 135 + Math.max(0, Math.min(1, tNorm)) * 180;
  const rad = (deg * Math.PI) / 180;
  return [cx + Math.cos(rad) * r, cy + Math.sin(rad) * r];
}

function describeArc(cx: number, cy: number, r: number, tStart: number, tEnd: number): string {
  const s = Math.max(0, Math.min(1, tStart));
  const e = Math.max(s + 0.002, Math.min(1, tEnd));
  const [x0, y0] = arcPoint(cx, cy, r, s);
  const [x1, y1] = arcPoint(cx, cy, r, e);
  const largeArc = e - s > 0.99 ? 1 : 0;
  return `M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 ${largeArc} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}

export class HudController {
  private readonly engine: GameEngine;

  // Screens
  private readonly screenTitle = document.getElementById('screen-title')!;
  private readonly hudPlaying = document.getElementById('hud-playing')!;
  private readonly screenPause = document.getElementById('screen-pause')!;
  private readonly screenGameover = document.getElementById('screen-gameover')!;

  // Playing HUD fields
  private readonly hudModeBadge = document.getElementById('hud-mode-badge')!;
  private readonly hudBestLabel = document.getElementById('hud-best-label')!;
  private readonly hudScore = document.getElementById('hud-score')!;
  private readonly hudStreak = document.getElementById('hud-streak')!;
  private readonly hudFg = document.getElementById('hud-fg')!;
  private readonly hudOdPct = document.getElementById('hud-overdrive-pct')!;
  private readonly hudOdFill = document.getElementById('hud-overdrive-fill')!;
  private readonly hudExtraRow = document.getElementById('hud-extra-row')!;

  private readonly hudSpotLabel = document.getElementById('hud-spot-label')!;
  private readonly hudSpotDist = document.getElementById('hud-spot-dist')!;
  private readonly hudClock = document.getElementById('hud-clock')!;
  private readonly hudWindBadge = document.getElementById('hud-wind-badge')!;
  private readonly hudWindArrow = document.getElementById('hud-wind-arrow')!;
  private readonly hudWindText = document.getElementById('hud-wind-text')!;

  private readonly hudCallout = document.getElementById('hud-callout')!;
  private readonly hudCalloutTitle = document.getElementById('hud-callout-title')!;
  private readonly hudCalloutSub = document.getElementById('hud-callout-sub')!;

  private readonly shotMeterWrap = document.getElementById('shot-meter-wrap')!;
  private readonly meterSweetArc = document.getElementById('meter-sweet-arc')!;
  private readonly meterFillArc = document.getElementById('meter-fill-arc')!;
  private readonly meterNeedle = document.getElementById('meter-needle')!;
  private readonly meterLabel = document.getElementById('meter-label')!;
  private readonly aimDot = document.getElementById('aim-dot')!;
  private readonly aimPrompt = document.getElementById('aim-prompt')!;
  private readonly aimLockDot = document.getElementById('aim-lock-dot')!;
  private readonly aimPromptText = document.getElementById('aim-prompt-text')!;

  private readonly freestyleBar = document.getElementById('freestyle-bar')!;
  private readonly telemetryBar = document.getElementById('telemetry-bar')!;
  private readonly teleDist = document.getElementById('tele-dist')!;
  private readonly teleAngle = document.getElementById('tele-angle')!;
  private readonly telePeak = document.getElementById('tele-peak')!;
  private readonly teleQuality = document.getElementById('tele-quality')!;

  private readonly btnMute = document.getElementById('btn-mute')!;
  private readonly btnToggleArc = document.getElementById('btn-toggle-arc')!;
  private readonly btnToggleAssist = document.getElementById('btn-toggle-assist')!;

  // Title Highscores
  private readonly tsHsRim = document.getElementById('ts-hs-rimbreaker')!;
  private readonly tsHsThree = document.getElementById('ts-hs-threepoint')!;
  private readonly tsHsSudden = document.getElementById('ts-hs-suddendeath')!;

  // Game Over fields
  private readonly goTitle = document.getElementById('go-title')!;
  private readonly goScore = document.getElementById('go-score')!;
  private readonly goHs = document.getElementById('go-highscore')!;
  private readonly goFg = document.getElementById('go-fg')!;
  private readonly goSwishes = document.getElementById('go-swishes')!;
  private readonly goStreak = document.getElementById('go-streak')!;
  private readonly goShatters = document.getElementById('go-shatters')!;

  private lastCalloutShotId = 0;
  private calloutHideTimeout: number | null = null;
  private lastSnap: GameSnapshot | null = null;

  constructor(engine: GameEngine) {
    this.engine = engine;
    this.bindControls();
  }

  private bindControls(): void {
    // Mode cards
    document.querySelectorAll<HTMLButtonElement>('.mode-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode as GameModeId;
        this.engine.setMode(mode);
      });
    });

    // Segmented button groups
    const bindGroup = (groupName: string, handler: (val: string) => void) => {
      document.querySelectorAll<HTMLButtonElement>(`[data-group="${groupName}"] .seg-btn`).forEach((btn) => {
        btn.addEventListener('click', () => {
          if (btn.dataset.val) handler(btn.dataset.val);
        });
      });
    };

    bindGroup('venue', (v) => this.engine.setVenue(v as VenueId));
    bindGroup('pause-venue', (v) => this.engine.setVenue(v as VenueId));
    bindGroup('skin', (v) => this.engine.setBallSkin(v as BallSkinId));
    bindGroup('pause-skin', (v) => this.engine.setBallSkin(v as BallSkinId));
    bindGroup('control', (v) => this.engine.setControlScheme(v as ControlScheme));
    bindGroup('pause-control', (v) => this.engine.setControlScheme(v as ControlScheme));
    bindGroup('quality', (v) => this.engine.setQuality(v as QualityPreset));

    document.getElementById('btn-start-game')?.addEventListener('click', () => {
      this.engine.startGame();
    });

    this.btnMute.addEventListener('click', () => this.engine.toggleMute());
    document.getElementById('btn-pause')?.addEventListener('click', () => this.engine.pauseGame());
    document.getElementById('btn-resume')?.addEventListener('click', () => this.engine.resumeGame());
    document.getElementById('btn-resume-primary')?.addEventListener('click', () => this.engine.resumeGame());
    document.getElementById('btn-restart')?.addEventListener('click', () => this.engine.startGame());
    document.getElementById('btn-to-title')?.addEventListener('click', () => this.engine.returnToTitle());

    document.getElementById('btn-go-retry')?.addEventListener('click', () => this.engine.startGame());
    document.getElementById('btn-go-title')?.addEventListener('click', () => this.engine.returnToTitle());

    // Freestyle buttons
    document.querySelectorAll<HTMLButtonElement>('.fs-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const spot = btn.dataset.spot;
        if (spot) this.engine.jumpToFreestyleSpot(spot);
      });
    });
    document.getElementById('btn-charge-od')?.addEventListener('click', () => {
      this.engine.chargeOverdriveNow();
    });

    this.btnToggleArc.addEventListener('click', () => {
      if (this.lastSnap) this.engine.setTrajectoryPreview(!this.lastSnap.trajectoryPreview);
    });
    this.btnToggleAssist.addEventListener('click', () => {
      if (this.lastSnap) this.engine.setAimAssist(!this.lastSnap.aimAssist);
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.lastSnap) {
        if (this.lastSnap.phase === 'playing') this.engine.pauseGame();
        else if (this.lastSnap.phase === 'paused') this.engine.resumeGame();
      }
    });
  }

  private syncSegGroup(groupName: string, activeVal: string): void {
    document.querySelectorAll<HTMLButtonElement>(`[data-group="${groupName}"] .seg-btn`).forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === activeVal);
    });
  }

  render(snap: GameSnapshot): void {
    this.lastSnap = snap;

    // Visibility per phase
    this.screenTitle.classList.toggle('hidden', snap.phase !== 'title');
    this.hudPlaying.classList.toggle('hidden', snap.phase === 'title');
    this.screenPause.classList.toggle('hidden', snap.phase !== 'paused');
    this.screenGameover.classList.toggle('hidden', snap.phase !== 'gameover');

    // Sync title / pause controls
    document.querySelectorAll<HTMLButtonElement>('.mode-card').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === snap.mode);
    });
    this.syncSegGroup('venue', snap.venue);
    this.syncSegGroup('pause-venue', snap.venue);
    this.syncSegGroup('skin', snap.skin);
    this.syncSegGroup('pause-skin', snap.skin);
    this.syncSegGroup('control', snap.controlScheme);
    this.syncSegGroup('pause-control', snap.controlScheme);
    this.syncSegGroup('quality', snap.quality);

    this.btnMute.textContent = snap.muted ? '音效: 關' : '音效: 開';
    this.btnToggleArc.textContent = snap.trajectoryPreview ? '彈道預覽: 開' : '彈道預覽: 關';
    this.btnToggleArc.classList.toggle('active', snap.trajectoryPreview);
    this.btnToggleAssist.textContent = snap.aimAssist ? '輔助: 標準' : '輔助: 專家無輔助';
    this.btnToggleAssist.classList.toggle('active', snap.aimAssist);

    // Title high scores
    try {
      const raw = localStorage.getItem('rimbreaker_scores_v1');
      const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
      this.tsHsRim.textContent = String(parsed.rimbreaker ?? 0);
      this.tsHsThree.textContent = String(parsed.threepoint ?? 0);
      this.tsHsSudden.textContent = String(parsed.suddendeath ?? 0);
    } catch {
      // Ignore
    }

    if (snap.phase === 'title') return;

    // Scorebug
    const modeNames: Record<GameModeId, string> = {
      rimbreaker: '破框挑戰 RIM-BREAKER',
      threepoint: '三分球大賽 3PT CONTEST',
      suddendeath: '街頭連進生存 SURVIVAL',
      freestyle: '自由練球 SHOOTAROUND',
    };
    this.hudModeBadge.textContent = modeNames[snap.mode];
    this.hudBestLabel.textContent = `BEST ${snap.highScore}`;
    this.hudScore.textContent = String(snap.score);
    this.hudStreak.textContent = `${snap.streak}x`;
    this.hudStreak.classList.toggle('hot', snap.streak >= 3);

    const fgPct = snap.attempts > 0 ? Math.round((snap.makes / snap.attempts) * 100) : 0;
    this.hudFg.textContent = `${fgPct}% (${snap.makes}/${snap.attempts})`;

    // Overdrive bar
    const od = Math.round(snap.overdrive);
    this.hudOdPct.textContent = snap.overdriveReady ? 'READY!' : `${od}%`;
    this.hudOdFill.style.width = `${od}%`;
    this.hudOdFill.classList.toggle('ready', snap.overdriveReady);

    // Extra row (Survival lives or 3PT rack progress)
    if (snap.mode === 'suddendeath') {
      this.hudExtraRow.classList.remove('hidden');
      let pips = '';
      for (let i = 0; i < snap.maxLives; i++) {
        pips += `<span class="life-pip ${i < snap.lives ? '' : 'lost'}"></span>`;
      }
      this.hudExtraRow.innerHTML = `<span class="label-xs">LIVES</span><span>${pips}</span>`;
    } else if (snap.mode === 'threepoint') {
      this.hudExtraRow.classList.remove('hidden');
      let balls = '';
      for (let i = 0; i < snap.ballsPerRack; i++) {
        const cls = i < snap.rackBallIndex ? 'done' : i === snap.rackBallIndex ? 'current' : i === 4 ? 'money' : '';
        balls += `<span class="rack-pip ${cls}"></span>`;
      }
      this.hudExtraRow.innerHTML = `<span class="label-xs">RACK ${snap.rackIndex + 1}/${snap.totalRacks}</span><span>${balls}</span>`;
    } else {
      this.hudExtraRow.classList.add('hidden');
    }

    // Spot & Clock
    this.hudSpotLabel.textContent = snap.spotLabel;
    const ptLabel = snap.isThreePointer ? '3PT' : '2PT';
    const multLabel = snap.spotMultiplier >= 2 && snap.mode === 'rimbreaker' ? ' • 2X 熱點' : '';
    this.hudSpotDist.textContent = `${snap.spotDistanceMeters.toFixed(1)}m • ${ptLabel}${multLabel}`;

    if (snap.mode === 'freestyle' || snap.mode === 'suddendeath') {
      this.hudClock.textContent = snap.mode === 'freestyle' ? 'OPEN' : `STG ${snap.streak + 1}`;
      this.hudClock.classList.remove('urgent');
    } else {
      this.hudClock.textContent = snap.timeRemaining >= 10 ? Math.ceil(snap.timeRemaining).toString() : snap.timeRemaining.toFixed(1);
      this.hudClock.classList.toggle('urgent', snap.timeRemaining <= 5.0);
    }

    // Wind badge
    if (snap.wind.speedMps > 0.05) {
      this.hudWindBadge.classList.remove('hidden');
      this.hudWindArrow.style.transform = `rotate(${snap.wind.directionDeg}deg)`;
      this.hudWindText.textContent = `風速 ${snap.wind.speedMps.toFixed(1)} m/s`;
    } else {
      this.hudWindBadge.classList.add('hidden');
    }

    // Curved SVG Shot Meter (shown while aiming/charging in meter mode)
    const showMeter =
      snap.phase === 'playing' &&
      snap.controlScheme === 'meter' &&
      !snap.shotActive &&
      !snap.glassShattered &&
      snap.meterCharging;

    this.shotMeterWrap.classList.toggle('hidden', !showMeter);
    if (showMeter) {
      const maxVal = 1.12;
      const sweetS = (snap.sweetSpotCenter - snap.sweetSpotHalfWidth) / maxVal;
      const sweetE = (snap.sweetSpotCenter + snap.sweetSpotHalfWidth) / maxVal;
      this.meterSweetArc.setAttribute('d', describeArc(90, 90, 68, sweetS, sweetE));

      const prog = Math.min(1, snap.meterValue / maxVal);
      this.meterFillArc.setAttribute('d', describeArc(90, 90, 68, 0, Math.max(0.01, prog)));

      const inSweet = Math.abs(snap.meterValue - snap.sweetSpotCenter) <= snap.sweetSpotHalfWidth;
      const fillStroke =
        snap.previewLock === 'bank'
          ? '#38BDF8'
          : inSweet && snap.previewLock === 'swish'
            ? '#38E58C'
            : inSweet
              ? '#FFCA5F'
              : '#F7F5F0';
      this.meterFillArc.setAttribute('stroke', fillStroke);
      const [nx, ny] = arcPoint(90, 90, 68, prog);
      this.meterNeedle.setAttribute('cx', nx.toFixed(1));
      this.meterNeedle.setAttribute('cy', ny.toFixed(1));
      this.meterNeedle.setAttribute('fill', inSweet ? '#FFCA5F' : '#F7F5F0');
      if (snap.previewLock === 'bank' && inSweet) {
        this.meterLabel.textContent = '打板鎖定 BANK SHOT • 放開擦板入網!';
        this.meterLabel.style.color = '#7DD3FC';
      } else if (snap.previewLock === 'swish' && inSweet) {
        this.meterLabel.textContent = '空心鎖定 SWISH • 放開空心入網!';
        this.meterLabel.style.color = '#38E58C';
      } else if (inSweet) {
        this.meterLabel.textContent = '金色甜區 • 依預測弧線放開出手!';
        this.meterLabel.style.color = '#FFCA5F';
      } else {
        this.meterLabel.textContent = '對準金色區間放開 • 看準預測線落點';
        this.meterLabel.style.color = '#FFCA5F';
      }

      const aimPct = 50 + (snap.aimOffsetX / Math.max(0.01, snap.maxAimOffsetX)) * 45;
      this.aimDot.style.left = `${aimPct.toFixed(1)}%`;
    }

    // Idle / Dragging Aim Prompt + Live Trajectory Lock Indicator
    const showPrompt = snap.phase === 'playing' && !snap.shotActive && !snap.meterCharging;
    this.aimPrompt.classList.toggle('hidden', !showPrompt);
    this.aimPrompt.classList.toggle('freestyle-lift', snap.mode === 'freestyle');
    if (showPrompt) {
      this.aimLockDot.className = `aim-lock-dot ${snap.previewLock}`;
      if (snap.controlScheme === 'swipe') {
        if (snap.isDraggingSwipe) {
          if (snap.previewLock === 'bank') {
            this.aimPromptText.textContent = '打板鎖定 BANK SHOT • 放開立即擦板入網!';
          } else if (snap.previewLock === 'swish') {
            this.aimPromptText.textContent = '空心鎖定 SWISH • 放開立即空心入網!';
          } else {
            this.aimPromptText.textContent = '自由拖曳調力度與方向 • 讓預測線進框或打板反彈進框';
          }
        } else {
          this.aimPromptText.textContent = '按住並自由拖曳控制方向與力度 • 拉深可打出擦板進球';
        }
      } else if (snap.previewLock === 'bank') {
        this.aimPromptText.textContent = '打板鎖定 BANK SHOT • 按住左鍵/空白鍵蓄力並在金色區放開';
      } else if (snap.previewLock === 'swish') {
        this.aimPromptText.textContent =
          snap.mode === 'freestyle'
            ? '空心鎖定 SWISH • WASD 移動 • 滑鼠移至白框可打板 • 按住蓄力投籃'
            : '空心鎖定 SWISH • 滑鼠自由瞄準籃框或白框 • 按住左鍵/空白鍵蓄力';
      } else if (snap.previewLock === 'rim') {
        this.aimPromptText.textContent = '擦框邊緣 • 微調鼠標對準籃框中心或玻璃白框打板';
      } else {
        this.aimPromptText.textContent = '自由瞄準 • 將鼠標移向籃框空心或白框處打板';
      }
    }

    // Freestyle bottom bar
    this.freestyleBar.classList.toggle('hidden', snap.phase !== 'playing' || snap.mode !== 'freestyle');

    // Last Shot Telemetry & Callout
    if (snap.lastShot) {
      this.telemetryBar.classList.remove('hidden');
      this.teleDist.textContent = `${snap.lastShot.distanceMeters.toFixed(1)}m`;
      this.teleAngle.textContent = snap.lastShot.made ? `${snap.lastShot.entryAngleDeg.toFixed(1)}°` : '--';
      this.telePeak.textContent = `${snap.lastShot.arcPeakMeters.toFixed(2)}m`;
      const qLabels = {
        perfect: 'PERFECT',
        great: 'GREAT',
        good: 'GOOD',
        early: 'EARLY',
        late: 'LATE',
      };
      this.teleQuality.textContent = qLabels[snap.lastShot.shotQuality];
      this.teleQuality.style.color =
        snap.lastShot.shotQuality === 'perfect'
          ? '#FFCA5F'
          : snap.lastShot.made
            ? '#22C55E'
            : '#F87171';

      if (snap.lastShot.id !== this.lastCalloutShotId) {
        this.lastCalloutShotId = snap.lastShot.id;
        this.showCallout(snap.lastShot.calloutTitle, snap.lastShot.calloutSubtitle, !snap.lastShot.made);
      }
    } else {
      this.telemetryBar.classList.add('hidden');
    }

    // Game Over Summary
    if (snap.phase === 'gameover') {
      this.goTitle.textContent =
        snap.mode === 'threepoint'
          ? '三分球大賽結束'
          : snap.mode === 'suddendeath'
            ? '街頭生存挑戰結束'
            : '時間到 • 比賽結束';
      this.goScore.textContent = String(snap.score);
      this.goHs.textContent = `模式最高紀錄: ${snap.highScore}`;
      this.goFg.textContent = `${fgPct}% (${snap.makes}/${snap.attempts})`;
      this.goSwishes.textContent = String(snap.swishes);
      this.goStreak.textContent = `${snap.bestStreak}x`;
      this.goShatters.textContent = String(snap.shatterCount);
    }
  }

  private showCallout(title: string, sub: string, isMiss: boolean): void {
    this.hudCalloutTitle.textContent = title;
    this.hudCalloutSub.textContent = sub;
    this.hudCallout.classList.toggle('miss', isMiss);
    this.hudCallout.classList.remove('hidden');

    if (this.calloutHideTimeout !== null) {
      window.clearTimeout(this.calloutHideTimeout);
    }
    this.calloutHideTimeout = window.setTimeout(() => {
      this.hudCallout.classList.add('hidden');
      this.calloutHideTimeout = null;
    }, 2100);
  }
}
