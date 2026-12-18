import type { ControlScheme, GameModeId } from '../types.ts';

export interface ShotInputRelease {
  isSwipe: boolean;
  swipeAimOffsetX: number;
  powerMultiplier: number; // 1.0 = exact target power
  releasePct: number; // 0..1.12 for HUD meter feedback
}

export interface MovementVector {
  x: number;
  z: number;
}

const CHARGE_RATE_PER_SEC = 0.86; // reaches sweetSpotCenter (0.78) at ~885ms

export class InputController {
  private readonly canvas: HTMLCanvasElement;

  private scheme: ControlScheme = 'meter';
  private mode: GameModeId = 'rimbreaker';
  private aimAssist = true;
  private canShoot = false;

  // Free 2D Normalized Device Coordinates (-1..+1) for 3D raycast aiming
  private pointerNdcX = 0;
  private pointerNdcY = 0.05;
  private defaultNdcX = 0;
  private defaultNdcY = 0.05;
  private hasManualAim = false;

  // Meter state
  private charging = false;
  private chargeStartMs = 0;
  private meterVal = 0;
  readonly sweetSpotCenter = 0.78;

  // Swipe / Drag-Aim state
  private swipeStartX = 0;
  private swipeStartY = 0;
  private swipeAimOffsetX = 0;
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
    if (this.scheme !== scheme) {
      this.swipeAimOffsetX = 0;
      this.swipePowerMult = 1.0;
      this.charging = false;
      this.meterVal = 0;
    }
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

  setDefaultRimNdc(ndcX: number, ndcY: number): void {
    this.defaultNdcX = ndcX;
    this.defaultNdcY = ndcY;
    if (!this.hasManualAim) {
      this.pointerNdcX = ndcX;
      this.pointerNdcY = ndcY;
    }
  }

  resetAim(clearManualAim = false): void {
    this.charging = false;
    this.meterVal = 0;
    this.swipeAimOffsetX = 0;
    this.swipePowerMult = 1.0;
    this.swipeReleasePct = this.sweetSpotCenter;
    if (clearManualAim) {
      this.hasManualAim = false;
      this.pointerNdcX = this.defaultNdcX;
      this.pointerNdcY = this.defaultNdcY;
    }
  }

  get maxAimOffsetX(): number {
    return this.scheme === 'swipe' ? 1.15 : 1.0;
  }

  get sweetSpotHalfWidth(): number {
    return this.aimAssist ? 0.072 : 0.045;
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

  get currentAimNdc(): { x: number; y: number; hasManualAim: boolean } {
    return {
      x: this.pointerNdcX,
      y: this.pointerNdcY,
      hasManualAim: this.hasManualAim,
    };
  }

  get currentSwipeAimOffsetX(): number {
    return this.swipeAimOffsetX;
  }

  /**
   * Honest linear power curve — releasing at sweetSpotCenter = 1.0 hits the exact 3D aimed point,
   * while early/late visibly shifts arc depth short or deeper onto the glass.
   */
  computePowerMultiplier(releasePct: number): number {
    const err = releasePct - this.sweetSpotCenter;
    const slope = this.aimAssist ? 0.16 : 0.24;
    return Math.max(0.76, Math.min(1.24, 1.0 + err * slope));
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
    // 2D keyboard fine-aim (Q/E/R/F anytime, or WASD/Arrows in non-freestyle modes)
    if (this.canShoot && !this.charging && this.scheme === 'meter') {
      let ax = 0;
      let ay = 0;
      if (this.keysDown.has('KeyQ')) ax -= 1;
      if (this.keysDown.has('KeyE')) ax += 1;
      if (this.keysDown.has('KeyR')) ay += 1;
      if (this.keysDown.has('KeyF')) ay -= 1;
      if (this.mode !== 'freestyle') {
        if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) ax -= 1;
        if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) ax += 1;
        if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) ay += 1;
        if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) ay -= 1;
      }
      if (ax !== 0 || ay !== 0) {
        if (!this.hasManualAim) {
          this.pointerNdcX = this.defaultNdcX;
          this.pointerNdcY = this.defaultNdcY;
          this.hasManualAim = true;
        }
        this.pointerNdcX = Math.max(-0.92, Math.min(0.92, this.pointerNdcX + ax * dt * 0.52));
        this.pointerNdcY = Math.max(-0.85, Math.min(0.92, this.pointerNdcY + ay * dt * 0.52));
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

  private updateNdcFromClient(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    this.pointerNdcX = Math.max(-0.98, Math.min(0.98, nx));
    this.pointerNdcY = Math.max(-0.95, Math.min(0.95, ny));
    this.hasManualAim = true;
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.onUnlockAudio();
    if (!this.canShoot) return;

    this.pointerDown = true;
    this.swipeStartX = e.clientX;
    this.swipeStartY = e.clientY;
    this.swipeAimOffsetX = 0;
    this.swipePowerMult = 1.0;
    this.swipeReleasePct = this.sweetSpotCenter;

    if (this.scheme === 'meter') {
      // Update aim point to clicked cursor location, then lock it during charge
      this.updateNdcFromClient(e.clientX, e.clientY);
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
      // Lock aim point while charging so click jitter never throws off your shot
      if (!this.charging) {
        this.updateNdcFromClient(e.clientX, e.clientY);
      }
    } else if (this.pointerDown) {
      const dxNorm = (e.clientX - this.swipeStartX) / Math.max(240, rect.width);
      this.swipeAimOffsetX = Math.max(-1.15, Math.min(1.15, dxNorm * 2.1));

      const dragDistY = Math.abs(e.clientY - this.swipeStartY);
      const t = Math.max(0, Math.min(1, (dragDistY - 30) / 220));
      // Sweeps freely from 0.74 (short) -> 1.00 (at 140px) -> 1.26 (deep bank shot)
      this.swipePowerMult = 0.74 + t * 0.52;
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
        isSwipe: true,
        swipeAimOffsetX: this.swipeAimOffsetX,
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
      isSwipe: false,
      swipeAimOffsetX: 0,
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
