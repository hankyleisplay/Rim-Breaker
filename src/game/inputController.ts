import type { ControlScheme, GameModeId } from '../types.ts';

export interface ShotInputRelease {
  aimOffsetX: number;
  powerMultiplier: number; // 1.0 = ideal power
  releasePct: number; // 0..1.15 for HUD meter feedback
}

export interface MovementVector {
  x: number;
  z: number;
}

export class InputController {
  private readonly canvas: HTMLCanvasElement;

  private scheme: ControlScheme = 'meter';
  private mode: GameModeId = 'rimbreaker';
  private aimAssist = true;
  private canShoot = false;

  // Meter state
  private charging = false;
  private chargeStartMs = 0;
  private meterVal = 0;
  readonly sweetSpotCenter = 0.78;
  private aimOffsetX = 0;
  private swipeStartX = 0;
  private swipeStartY = 0;
  private swipeStartTime = 0;
  private pointerDown = false;
  private spaceDown = false;

  private readonly keysDown = new Set<string>();
  private readonly onShotCallback: (release: ShotInputRelease) => void;
  private readonly onUnlockAudio: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    onShot: (release: ShotInputRelease) => void,
    onUnlockAudio: () => void
  ) {
    this.canvas = canvas;
    this.onShotCallback = onShot;
    this.onUnlockAudio = onUnlockAudio;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerCancel);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  setConfig(scheme: ControlScheme, mode: GameModeId, aimAssist: boolean): void {
    this.scheme = scheme;
    this.mode = mode;
    this.aimAssist = aimAssist;
  }

  setCanShoot(canShoot: boolean): void {
    this.canShoot = canShoot;
    if (!canShoot) {
      this.charging = false;
      this.meterVal = 0;
      this.pointerDown = false;
    }
  }

  resetAim(): void {
    this.aimOffsetX = 0;
    this.charging = false;
    this.meterVal = 0;
  }

  get maxAimOffsetX(): number {
    return this.aimAssist ? 0.42 : 0.72;
  }

  get sweetSpotHalfWidth(): number {
    return this.aimAssist ? 0.068 : 0.044;
  }

  get isCharging(): boolean {
    return this.charging;
  }

  get currentMeterValue(): number {
    return this.meterVal;
  }

  get currentAimOffsetX(): number {
    return this.aimOffsetX;
  }

  getFreestyleMoveVector(): MovementVector {
    if (this.mode !== 'freestyle') return { x: 0, z: 0 };
    let x = 0;
    let z = 0;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) x -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) x += 1;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) z -= 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) z += 1;
    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }
    return { x, z };
  }

  update(dt: number): void {
    // Keyboard lateral aim adjustment in non-freestyle modes (or Q/E anytime)
    if (this.canShoot && !this.charging) {
      let aimKey = 0;
      if (this.keysDown.has('KeyQ')) aimKey -= 1;
      if (this.keysDown.has('KeyE')) aimKey += 1;
      if (this.mode !== 'freestyle') {
        if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) aimKey -= 1;
        if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) aimKey += 1;
      }
      if (aimKey !== 0) {
        this.aimOffsetX = Math.max(
          -this.maxAimOffsetX,
          Math.min(this.maxAimOffsetX, this.aimOffsetX + aimKey * dt * 0.85)
        );
      }
    }

    if (this.scheme === 'meter' && this.charging) {
      // Wall-clock jump-shot arc charge: reaches sweet spot (0.78) at ~704ms regardless of FPS
      const elapsedSec = Math.max(0, (performance.now() - this.chargeStartMs) * 0.001);
      this.meterVal = 0.02 + elapsedSec * 1.08;
      if (this.meterVal >= 1.12) {
        this.meterVal = 1.12;
        this.fireMeterShot();
      }
    }
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.onUnlockAudio();
    if (!this.canShoot) return;

    this.pointerDown = true;
    this.swipeStartX = e.clientX;
    this.swipeStartY = e.clientY;
    this.swipeStartTime = performance.now();

    if (this.scheme === 'meter') {
      this.charging = true;
      this.chargeStartMs = performance.now();
      this.meterVal = 0.02;
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.canShoot) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0) return;

    if (this.scheme === 'meter') {
      // Map normalized screen X around center [-0.5..+0.5] to subtle lateral aim
      const normX = (e.clientX - rect.left) / rect.width - 0.5;
      // Deadzone in center 8% so quick centered clicks stay dead-on
      const adjusted = Math.abs(normX) < 0.04 ? 0 : (normX - Math.sign(normX) * 0.04) / 0.46;
      const scale = this.aimAssist ? 0.55 : 1.0;
      this.aimOffsetX = Math.max(
        -this.maxAimOffsetX,
        Math.min(this.maxAimOffsetX, adjusted * this.maxAimOffsetX * scale)
      );
    } else if (this.pointerDown) {
      const dxNorm = (e.clientX - this.swipeStartX) / Math.max(240, rect.width);
      this.aimOffsetX = Math.max(
        -this.maxAimOffsetX,
        Math.min(this.maxAimOffsetX, dxNorm * 1.65)
      );
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (!this.pointerDown) return;
    this.pointerDown = false;

    if (!this.canShoot) {
      this.charging = false;
      this.meterVal = 0;
      return;
    }

    if (this.scheme === 'meter') {
      if (this.charging) {
        const elapsedSec = Math.max(0, (performance.now() - this.chargeStartMs) * 0.001);
        this.meterVal = Math.min(1.12, 0.02 + elapsedSec * 1.08);
        this.fireMeterShot();
      }
    } else {
      // Swipe shot: upward drag (-dy > 28px) fires ball
      const dy = this.swipeStartY - e.clientY;
      const dx = e.clientX - this.swipeStartX;
      if (dy < 28) return;

      const elapsedMs = Math.max(55, Math.min(750, performance.now() - this.swipeStartTime));
      const speedPxPerSec = dy / (elapsedMs / 1000);
      // Calibrated comfortable swipe speed ~1150 px/s -> 1.0 ideal power
      const normSpeed = speedPxPerSec / 1150;
      const powerMult = Math.max(0.84, Math.min(1.18, 0.72 + normSpeed * 0.28));
      const releasePct = Math.max(0.15, Math.min(1.12, this.sweetSpotCenter + (powerMult - 1.0) / 0.22));
      const rect = this.canvas.getBoundingClientRect();
      const aimOff = Math.max(
        -this.maxAimOffsetX,
        Math.min(this.maxAimOffsetX, (dx / Math.max(260, rect.width)) * 1.5)
      );

      this.onShotCallback({
        aimOffsetX: aimOff,
        powerMultiplier: powerMult,
        releasePct,
      });
    }
  };

  private handlePointerCancel = (): void => {
    this.pointerDown = false;
    this.charging = false;
    this.meterVal = 0;
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.keysDown.add(e.code);
    if (e.code === 'Space') {
      if (this.canShoot) {
        e.preventDefault();
      }
      this.onUnlockAudio();
      if (this.canShoot && this.scheme === 'meter' && !this.spaceDown && !this.charging) {
        this.spaceDown = true;
        this.charging = true;
        this.chargeStartMs = performance.now();
        this.meterVal = 0.02;
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
    if (e.code === 'Space') {
      this.spaceDown = false;
      if (this.canShoot && this.scheme === 'meter' && this.charging) {
        const elapsedSec = Math.max(0, (performance.now() - this.chargeStartMs) * 0.001);
        this.meterVal = Math.min(1.12, 0.02 + elapsedSec * 1.08);
        this.fireMeterShot();
      }
    }
  };

  private handleBlur = (): void => {
    this.keysDown.clear();
    this.pointerDown = false;
    this.spaceDown = false;
    this.charging = false;
    this.meterVal = 0;
  };

  private fireMeterShot(): void {
    const releasePct = this.meterVal;
    this.charging = false;
    this.meterVal = 0;

    // Power curve: sweetSpotCenter (0.78) => 1.000 ideal velocity
    const err = releasePct - this.sweetSpotCenter;
    const assistDamp = this.aimAssist ? 0.21 : 0.28;
    const powerMultiplier = Math.max(0.78, Math.min(1.22, 1.0 + err * assistDamp));

    this.onShotCallback({
      aimOffsetX: this.aimOffsetX,
      powerMultiplier,
      releasePct,
    });
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerCancel);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
  }
}
