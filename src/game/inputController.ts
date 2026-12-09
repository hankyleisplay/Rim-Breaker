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

const CHARGE_RATE_PER_SEC = 0.84; // reaches sweetSpotCenter (0.78) at ~905ms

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
  private keyboardAimUsed = false;

  // Drag / Swipe state
  private swipeStartX = 0;
  private swipeStartY = 0;
  private swipePowerMult = 1.0;
  private swipeReleasePct = 0.78;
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
    this.keyboardAimUsed = false;
    this.charging = false;
    this.meterVal = 0;
    this.swipePowerMult = 1.0;
    this.swipeReleasePct = this.sweetSpotCenter;
  }

  get maxAimOffsetX(): number {
    return this.aimAssist ? 0.34 : 0.62;
  }

  get sweetSpotHalfWidth(): number {
    return this.aimAssist ? 0.088 : 0.052;
  }

  get isCharging(): boolean {
    return this.charging;
  }

  get isDraggingSwipe(): boolean {
    return this.scheme === 'swipe' && this.pointerDown;
  }

  get currentMeterValue(): number {
    return this.meterVal;
  }

  get currentAimOffsetX(): number {
    return this.aimOffsetX;
  }

  computePowerMultiplier(releasePct: number): number {
    const err = releasePct - this.sweetSpotCenter;
    const hw = this.sweetSpotHalfWidth;
    if (Math.abs(err) <= hw) {
      // Generous sweet-spot plateau so anywhere inside Gold Zone is a clean make
      return 1.0 + (err / hw) * 0.008;
    }
    const excess = err - Math.sign(err) * hw;
    const slope = this.aimAssist ? 0.22 : 0.30;
    return Math.max(0.76, Math.min(1.22, 1.0 + Math.sign(err) * 0.008 + excess * slope));
  }

  getPreviewPowerMultiplier(): number {
    if (this.scheme === 'meter') {
      return this.charging ? this.computePowerMultiplier(this.meterVal) : 1.0;
    }
    return this.pointerDown ? this.swipePowerMult : 1.0;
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
        this.keyboardAimUsed = true;
        this.aimOffsetX = Math.max(
          -this.maxAimOffsetX,
          Math.min(this.maxAimOffsetX, this.aimOffsetX + aimKey * dt * 0.68)
        );
      }
    }

    if (this.scheme === 'meter' && this.charging) {
      const elapsedSec = Math.max(0, (performance.now() - this.chargeStartMs) * 0.001);
      this.meterVal = 0.02 + elapsedSec * CHARGE_RATE_PER_SEC;
      if (this.meterVal >= 1.12) {
        this.meterVal = 1.12;
        this.fireMeterShot();
      }
    }
  }

  private mapPointerToAimOffset(clientX: number): number {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const normX = (clientX - rect.left) / rect.width - 0.5;
    const deadzone = this.aimAssist ? 0.18 : 0.04;
    if (Math.abs(normX) <= deadzone) return 0;
    const adjusted = (normX - Math.sign(normX) * deadzone) / (0.5 - deadzone);
    return Math.max(-this.maxAimOffsetX, Math.min(this.maxAimOffsetX, adjusted * this.maxAimOffsetX));
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.onUnlockAudio();
    if (!this.canShoot) return;

    this.pointerDown = true;
    this.swipeStartX = e.clientX;
    this.swipeStartY = e.clientY;
    this.swipePowerMult = 1.0;
    this.swipeReleasePct = this.sweetSpotCenter;

    if (this.scheme === 'meter') {
      if (!this.keyboardAimUsed) {
        this.aimOffsetX = this.mapPointerToAimOffset(e.clientX);
      }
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
      this.keyboardAimUsed = false;
      this.aimOffsetX = this.mapPointerToAimOffset(e.clientX);
    } else if (this.pointerDown) {
      const dxNorm = (e.clientX - this.swipeStartX) / Math.max(240, rect.width);
      this.aimOffsetX = Math.max(
        -this.maxAimOffsetX,
        Math.min(this.maxAimOffsetX, dxNorm * 1.45)
      );
      const dragDistY = Math.abs(e.clientY - this.swipeStartY);
      const t = Math.max(0, Math.min(1, (dragDistY - 30) / 230));
      // 145px drag (t = 0.50) => 1.000 ideal power
      this.swipePowerMult = 0.82 + t * 0.36;
      this.swipeReleasePct = Math.max(
        0.15,
        Math.min(1.12, this.sweetSpotCenter + (this.swipePowerMult - 1.0) / 0.22)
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
        this.meterVal = Math.min(1.12, 0.02 + elapsedSec * CHARGE_RATE_PER_SEC);
        this.fireMeterShot();
      }
    } else {
      const dragDistY = Math.abs(e.clientY - this.swipeStartY);
      if (dragDistY < 28) return;

      this.onShotCallback({
        aimOffsetX: this.aimOffsetX,
        powerMultiplier: this.swipePowerMult,
        releasePct: this.swipeReleasePct,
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
        this.meterVal = Math.min(1.12, 0.02 + elapsedSec * CHARGE_RATE_PER_SEC);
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

    this.onShotCallback({
      aimOffsetX: this.aimOffsetX,
      powerMultiplier: this.computePowerMultiplier(releasePct),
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
