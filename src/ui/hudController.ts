import type { GameEngine } from '../game/gameEngine.ts';
import type {
  BallSkinId,
  CameraMode3v3,
  ContestTier,
  DifficultyLevel,
  GameModeId,
  GameSnapshot,
  QualityPreset,
  VenueId,
} from '../types.ts';

function arcPoint(cx: number, cy: number, r: number, tNorm: number): [number, number] {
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

const CONTEST_LABELS: Record<ContestTier, string> = {
  open: '空檔 OPEN',
  light: '輕微干擾',
  heavy: '嚴密防守',
  smothered: '極限壓迫',
};

export class HudController {
  private readonly engine: GameEngine;

  // Screens
  private readonly screenTitle = document.getElementById('screen-title')!;
  private readonly hudPlaying = document.getElementById('hud-playing')!;
  private readonly screenPause = document.getElementById('screen-pause')!;
  private readonly screenGameover = document.getElementById('screen-gameover')!;

  // Solo scorebug
  private readonly scorebugSolo = document.getElementById('scorebug-solo')!;
  private readonly clockSolo = document.getElementById('clock-solo')!;
  private readonly hudModeBadge = document.getElementById('hud-mode-badge')!;
  private readonly hudBestLabel = document.getElementById('hud-best-label')!;
  private readonly hudScore = document.getElementById('hud-score')!;
  private readonly hudStreak = document.getElementById('hud-streak')!;
  private readonly hudFg = document.getElementById('hud-fg')!;
  private readonly hudOdPct = document.getElementById('hud-overdrive-pct')!;
  private readonly hudOdFill = document.getElementById('hud-overdrive-fill')!;
  private readonly hudExtraRow = document.getElementById('hud-extra-row')!;

  // 3v3 TV Broadcast Scorebug
  private readonly scorebug3v3 = document.getElementById('scorebug-3v3')!;
  private readonly tvPossHome = document.getElementById('tv-poss-home')!;
  private readonly tvPossAway = document.getElementById('tv-poss-away')!;
  private readonly tvHomeScore = document.getElementById('tv-home-score')!;
  private readonly tvAwayScore = document.getElementById('tv-away-score')!;
  private readonly tvShotClock = document.getElementById('tv-shotclock')!;
  private readonly tvPlayerBadge = document.getElementById('tv-player-badge')!;
  private readonly tvStaminaFill = document.getElementById('tv-stamina-fill')!;
  private readonly tvOdFill = document.getElementById('tv-od-fill')!;
  private readonly tvStatusHint = document.getElementById('tv-status-hint')!;
  private readonly tvClearAlert = document.getElementById('tv-clear-alert')!;

  private readonly hudSpotLabel = document.getElementById('hud-spot-label')!;
  private readonly hudSpotDist = document.getElementById('hud-spot-dist')!;
  private readonly hudClock = document.getElementById('hud-clock')!;
  private readonly hudWindBadge = document.getElementById('hud-wind-badge')!;
  private readonly hudWindArrow = document.getElementById('hud-wind-arrow')!;
  private readonly hudWindText = document.getElementById('hud-wind-text')!;

  private readonly hudCallout = document.getElementById('hud-callout')!;
  private readonly hudCalloutTitle = document.getElementById('hud-callout-title')!;
  private readonly hudCalloutSub = document.getElementById('hud-callout-sub')!;

  // Pure-timing floating curved shot meter
  private readonly shotMeterWrap = document.getElementById('shot-meter-wrap')!;
  private readonly meterContestBadge = document.getElementById('meter-contest-badge')!;
  private readonly meterSweetArc = document.getElementById('meter-sweet-arc')!;
  private readonly meterFillArc = document.getElementById('meter-fill-arc')!;
  private readonly meterNeedle = document.getElementById('meter-needle')!;
  private readonly meterLabel = document.getElementById('meter-label')!;

  private readonly aimPrompt = document.getElementById('aim-prompt')!;
  private readonly aimLockDot = document.getElementById('aim-lock-dot')!;
  private readonly aimPromptText = document.getElementById('aim-prompt-text')!;

  private readonly freestyleBar = document.getElementById('freestyle-bar')!;
  private readonly telemetryBar = document.getElementById('telemetry-bar')!;
  private readonly teleDist = document.getElementById('tele-dist')!;
  private readonly teleAngle = document.getElementById('tele-angle')!;
  private readonly telePeak = document.getElementById('tele-peak')!;
  private readonly teleContest = document.getElementById('tele-contest')!;
  private readonly teleQuality = document.getElementById('tele-quality')!;

  private readonly btnCamToggle = document.getElementById('btn-cam-toggle')!;
  private readonly btnMute = document.getElementById('btn-mute')!;

  // Title Highscores
  private readonly tsHsMatch3v3 = document.getElementById('ts-hs-match3v3')!;
  private readonly tsHsRim = document.getElementById('ts-hs-rimbreaker')!;
  private readonly tsHsThree = document.getElementById('ts-hs-threepoint')!;
  private readonly tsHsSudden = document.getElementById('ts-hs-suddendeath')!;

  // Game Over fields
  private readonly goTitle = document.getElementById('go-title')!;
  private readonly goScoreLabel = document.getElementById('go-score-label')!;
  private readonly goScore = document.getElementById('go-score')!;
  private readonly goHs = document.getElementById('go-highscore')!;
  private readonly goStatsSolo = document.getElementById('go-stats-solo')!;
  private readonly goStats3v3 = document.getElementById('go-stats-3v3')!;
  private readonly goFg = document.getElementById('go-fg')!;
  private readonly goSwishes = document.getElementById('go-swishes')!;
  private readonly goStreak = document.getElementById('go-streak')!;
  private readonly goShatters = document.getElementById('go-shatters')!;

  private readonly go3Pts = document.getElementById('go3-pts')!;
  private readonly go3Fg = document.getElementById('go3-fg')!;
  private readonly go3Ast = document.getElementById('go3-ast')!;
  private readonly go3Reb = document.getElementById('go3-reb')!;
  private readonly go3Blk = document.getElementById('go3-blk')!;
  private readonly go3StlDnk = document.getElementById('go3-stl-dnk')!;

  private lastCalloutShotId = 0;
  private calloutHideTimeout: number | null = null;
  private lastSnap: GameSnapshot | null = null;

  constructor(engine: GameEngine) {
    this.engine = engine;
    this.bindControls();
  }

  private bindControls(): void {
    document.querySelectorAll<HTMLButtonElement>('.mode-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode as GameModeId;
        this.engine.setMode(mode);
      });
    });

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
    bindGroup('difficulty', (v) => this.engine.setDifficulty(v as DifficultyLevel));
    bindGroup('pause-difficulty', (v) => this.engine.setDifficulty(v as DifficultyLevel));
    bindGroup('pause-camera', (v) => this.engine.setCameraMode(v as CameraMode3v3));
    bindGroup('quality', (v) => this.engine.setQuality(v as QualityPreset));

    document.getElementById('btn-start-game')?.addEventListener('click', () => {
      this.engine.startGame();
    });

    this.btnCamToggle.addEventListener('click', () => {
      this.engine.toggleCameraMode();
      this.btnCamToggle.blur();
    });
    this.btnMute.addEventListener('click', () => {
      this.engine.toggleMute();
      this.btnMute.blur();
    });
    document.getElementById('btn-pause')?.addEventListener('click', () => this.engine.pauseGame());
    document.getElementById('btn-resume')?.addEventListener('click', () => this.engine.resumeGame());
    document.getElementById('btn-resume-primary')?.addEventListener('click', () => this.engine.resumeGame());
    document.getElementById('btn-restart')?.addEventListener('click', () => this.engine.startGame());
    document.getElementById('btn-to-title')?.addEventListener('click', () => this.engine.returnToTitle());

    document.getElementById('btn-go-retry')?.addEventListener('click', () => this.engine.startGame());
    document.getElementById('btn-go-title')?.addEventListener('click', () => this.engine.returnToTitle());

    document.querySelectorAll<HTMLButtonElement>('.fs-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const spot = btn.dataset.spot;
        if (spot) this.engine.jumpToFreestyleSpot(spot);
      });
    });
    document.getElementById('btn-charge-od')?.addEventListener('click', () => {
      this.engine.chargeOverdriveNow();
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
    const is3v3 = snap.mode === 'match3v3';

    this.screenTitle.classList.toggle('hidden', snap.phase !== 'title');
    this.hudPlaying.classList.toggle('hidden', snap.phase === 'title');
    this.screenPause.classList.toggle('hidden', snap.phase !== 'paused');
    this.screenGameover.classList.toggle('hidden', snap.phase !== 'gameover');

    document.querySelectorAll<HTMLButtonElement>('.mode-card').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === snap.mode);
    });
    this.syncSegGroup('venue', snap.venue);
    this.syncSegGroup('pause-venue', snap.venue);
    this.syncSegGroup('skin', snap.skin);
    this.syncSegGroup('pause-skin', snap.skin);
    this.syncSegGroup('difficulty', snap.difficulty);
    this.syncSegGroup('pause-difficulty', snap.difficulty);
    this.syncSegGroup('pause-camera', snap.cameraMode);
    this.syncSegGroup('quality', snap.quality);

    this.btnMute.textContent = snap.muted ? '音效: 關' : '音效: 開';
    this.btnCamToggle.classList.toggle('hidden', !is3v3 || snap.phase === 'title');
    this.btnCamToggle.textContent = snap.cameraMode === '2k' ? '視角: 2K (C)' : '視角: 側邊 (C)';

    // Title high scores
    try {
      const raw = localStorage.getItem('rimbreaker_scores_v2');
      const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
      this.tsHsMatch3v3.textContent = String(parsed.match3v3 ?? 0);
      this.tsHsRim.textContent = String(parsed.rimbreaker ?? 0);
      this.tsHsThree.textContent = String(parsed.threepoint ?? 0);
      this.tsHsSudden.textContent = String(parsed.suddendeath ?? 0);
    } catch {
      // Ignore
    }

    if (snap.phase === 'title') return;

    const fgPct = snap.attempts > 0 ? Math.round((snap.makes / snap.attempts) * 100) : 0;

    // Toggle Solo vs 3v3 scorebug
    this.scorebugSolo.classList.toggle('hidden', is3v3);
    this.clockSolo.classList.toggle('hidden', is3v3);
    this.scorebug3v3.classList.toggle('hidden', !is3v3);

    if (is3v3 && snap.match3v3) {
      const m = snap.match3v3;
      this.tvHomeScore.textContent = String(m.homeScore);
      this.tvAwayScore.textContent = String(m.awayScore);
      this.tvPossHome.className = `tv-poss-dot ${m.possession === 'home' ? 'active home' : ''}`;
      this.tvPossAway.className = `tv-poss-dot ${m.possession === 'away' ? 'active away' : ''}`;
      this.tvShotClock.textContent = m.shotClock >= 10 ? Math.ceil(m.shotClock).toString() : m.shotClock.toFixed(1);
      this.tvShotClock.classList.toggle('urgent', m.shotClock <= 5.0);
      this.tvPlayerBadge.textContent = `#${m.activePlayerNumber} ${m.activePlayerRole}`;
      this.tvStaminaFill.style.width = `${Math.max(0, Math.min(100, m.stamina))}%`;
      this.tvOdFill.style.width = `${Math.round(snap.overdrive)}%`;
      this.tvStatusHint.textContent = m.statusHint;
      this.tvClearAlert.classList.toggle('hidden', !m.needsClearArc);
    } else {
      const modeNames: Record<GameModeId, string> = {
        match3v3: '3v3 半場比賽 MATCH 3v3',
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
      this.hudFg.textContent = `${fgPct}% (${snap.makes}/${snap.attempts})`;

      const od = Math.round(snap.overdrive);
      this.hudOdPct.textContent = snap.overdriveReady ? 'READY!' : `${od}%`;
      this.hudOdFill.style.width = `${od}%`;
      this.hudOdFill.classList.toggle('ready', snap.overdriveReady);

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
    }

    // Wind badge (outdoor sudden death)
    if (snap.wind.speedMps > 0.05) {
      this.hudWindBadge.classList.remove('hidden');
      this.hudWindArrow.style.transform = `rotate(${snap.wind.directionDeg}deg)`;
      this.hudWindText.textContent = `風速 ${snap.wind.speedMps.toFixed(1)} m/s`;
    } else {
      this.hudWindBadge.classList.add('hidden');
    }

    // Floating Curved SVG Pure-Timing Shot Meter
    const showMeter =
      snap.phase === 'playing' &&
      !snap.shotActive &&
      !snap.glassShattered &&
      snap.meterCharging;

    this.shotMeterWrap.classList.toggle('hidden', !showMeter);
    if (showMeter) {
      if (snap.meterScreenPos) {
        this.shotMeterWrap.style.left = `${snap.meterScreenPos.x}px`;
        this.shotMeterWrap.style.top = `${snap.meterScreenPos.y}px`;
      } else {
        this.shotMeterWrap.style.left = '58%';
        this.shotMeterWrap.style.top = '52%';
      }

      const maxVal = 1.12;
      const sweetS = (snap.sweetSpotCenter - snap.sweetSpotHalfWidth) / maxVal;
      const sweetE = (snap.sweetSpotCenter + snap.sweetSpotHalfWidth) / maxVal;
      this.meterSweetArc.setAttribute('d', describeArc(90, 90, 68, sweetS, sweetE));

      const prog = Math.min(1, snap.meterValue / maxVal);
      this.meterFillArc.setAttribute('d', describeArc(90, 90, 68, 0, Math.max(0.01, prog)));

      const inSweet = Math.abs(snap.meterValue - snap.sweetSpotCenter) <= snap.sweetSpotHalfWidth;
      const fillStroke = inSweet ? '#38E58C' : snap.meterValue > snap.sweetSpotCenter + snap.sweetSpotHalfWidth ? '#F87171' : '#F7F5F0';
      this.meterFillArc.setAttribute('stroke', fillStroke);
      const [nx, ny] = arcPoint(90, 90, 68, prog);
      this.meterNeedle.setAttribute('cx', nx.toFixed(1));
      this.meterNeedle.setAttribute('cy', ny.toFixed(1));
      this.meterNeedle.setAttribute('fill', inSweet ? '#38E58C' : '#F7F5F0');

      this.meterContestBadge.className = `contest-badge ${snap.contestTier}`;
      this.meterContestBadge.textContent = `${CONTEST_LABELS[snap.contestTier]} ${snap.contestPct > 0 ? `${snap.contestPct}%` : ''}`.trim();

      if (inSweet) {
        this.meterLabel.textContent = snap.isDunkCharging ? '最佳暴扣區 • 立即放開!' : '金色綠區 • 立即放開出手!';
        this.meterLabel.style.color = '#38E58C';
      } else if (snap.meterValue > snap.sweetSpotCenter + snap.sweetSpotHalfWidth) {
        this.meterLabel.textContent = '過晚 LATE • 力道過猛';
        this.meterLabel.style.color = '#F87171';
      } else {
        this.meterLabel.textContent = snap.isDunkCharging ? '灌籃蓄力 DUNK • 金色區間放開' : '純蓄力出手 • 金色區間放開';
        this.meterLabel.style.color = '#FFCA5F';
      }
    }

    // Bottom Control Prompt
    const showPrompt = snap.phase === 'playing' && !snap.meterCharging;
    this.aimPrompt.classList.toggle('hidden', !showPrompt);
    this.aimPrompt.classList.toggle('freestyle-lift', snap.mode === 'freestyle');
    if (showPrompt) {
      if (is3v3 && snap.match3v3) {
        if (snap.match3v3.needsClearArc) {
          this.aimLockDot.className = 'aim-lock-dot clear';
          this.aimPromptText.textContent = '洗球提醒：帶球或按 E 傳球至三分線外，洗球後即可出手';
        } else if (snap.match3v3.isOnOffense) {
          this.aimLockDot.className = 'aim-lock-dot';
          this.aimPromptText.textContent =
            'WASD 移動 • Shift 加速 • Q 過人 • E/右鍵 傳球 • 按住空白鍵/左鍵 蓄力投籃或灌籃';
        } else {
          this.aimLockDot.className = 'aim-lock-dot defense';
          this.aimPromptText.textContent =
            '防守中：WASD 移動 • Shift 加速 • E/右鍵 切換防守 • 空白鍵/左鍵 火鍋 • F 抄截';
        }
      } else {
        this.aimLockDot.className = 'aim-lock-dot';
        this.aimPromptText.textContent =
          snap.mode === 'freestyle'
            ? 'WASD 自由移動切入灌籃 • 按住左鍵/空白鍵蓄力並在金色區放開'
            : '按住左鍵/空白鍵蓄力並在金色區放開';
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
      this.teleContest.textContent = is3v3 ? `${snap.lastShot.contestPct}%` : '空檔';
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
      if (is3v3 && snap.match3v3) {
        const m = snap.match3v3;
        const won = m.winner === 'home';
        this.goTitle.textContent = won ? '比賽勝利! VICTORY' : '惜敗對手 • FINAL';
        this.goScoreLabel.textContent = 'BREAKERS  VS  TITANS';
        this.goScore.textContent = `${m.homeScore} - ${m.awayScore}`;
        this.goHs.textContent = `3v3 累計勝場: ${snap.highScore}`;
        this.goStatsSolo.classList.add('hidden');
        this.goStats3v3.classList.remove('hidden');
        this.go3Pts.textContent = String(m.homeScore);
        this.go3Fg.textContent = `${fgPct}% (${snap.makes}/${snap.attempts})`;
        this.go3Ast.textContent = String(m.assists);
        this.go3Reb.textContent = String(m.rebounds);
        this.go3Blk.textContent = String(m.blocks);
        this.go3StlDnk.textContent = `${m.steals} / ${m.dunks}`;
      } else {
        this.goTitle.textContent =
          snap.mode === 'threepoint'
            ? '三分球大賽結束'
            : snap.mode === 'suddendeath'
              ? '街頭生存挑戰結束'
              : '時間到 • 比賽結束';
        this.goScoreLabel.textContent = 'FINAL SCORE';
        this.goScore.textContent = String(snap.score);
        this.goHs.textContent = `模式最高紀錄: ${snap.highScore}`;
        this.goStatsSolo.classList.remove('hidden');
        this.goStats3v3.classList.add('hidden');
        this.goFg.textContent = `${fgPct}% (${snap.makes}/${snap.attempts})`;
        this.goSwishes.textContent = String(snap.swishes);
        this.goStreak.textContent = `${snap.bestStreak}x`;
        this.goShatters.textContent = String(snap.shatterCount);
      }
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
