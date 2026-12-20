import type { DifficultyLevel, GameModeId } from '../types.ts';

export interface PureTimingRelease {
  releasePct: number;
  isDunk: boolean;
}

export interface MovementVector {
  x: number;
  z: number;
}

export interface InputCallbacks {
  onShotRelease: (release: PureTimingRelease) => void;
  onChargeStart: () => { canDunk: boolean };
  onDefenseJump: () => void;
  onPassOrSwitch: () => void;
  onCrossover: () => void;
  onSteal: () => void;
  onToggleCamera: () => void;
  onUnlockAudio: () => void;
}

const JUMP_CHARGE_RATE = 0.88; // reaches sweetSpotCenter (0.78) at ~865ms
const DUNK_CHARGE_RATE = 1.35; // faster crisp dunk/layup timing (~560ms)

/**
 * Pure charge-timing input controller with zero manual aiming.
 * Supports full 3v3 movement/sprint/pass/crossover/block/steal controls and solo pure-timing shooting.
 */
export class InputController {
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: InputCallbacks;

  private mode: GameModeId = 'match3v3';
  private difficulty: DifficultyLevel = 'standard';
  private canShoot = false;
  private onDefense = false;
  private active = false;

  // Charge meter state
  private charging = false;
  private dunkCharging = false;
  private chargeStartMs = 0;
  private meterVal = 0;
  readonly sweetSpotCenter = 0.78;
  private dynamicHalfWidth = 0.088;

  private pointerDown = false;
  private spaceDown = false;
  private readonly keysDown = new Set<string>();

  constructor(canvas: HTMLCanvasElement, callbacks: InputCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.bindEvents();
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerCancel);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  setConfig(mode: GameModeId, difficulty: DifficultyLevel): void {
    this.mode = mode;
    this.difficulty = difficulty;
  }

  setState(active: boolean, canShoot: boolean, onDefense: boolean): void {
    this.active = active;
    this.canShoot = canShoot;
    this.onDefense = onDefense;
    if (!active || !canShoot) {
      this.charging = false;
      this.dunkCharging = false;
      this.meterVal = 0;
      this.pointerDown = false;
    }
  }

  setDynamicSweetSpotHalfWidth(hw: number): void {
    this.dynamicHalfWidth = Math.max(0.028, Math.min(0.11, hw));
  }

  resetCharge(): void {
    this.charging = false;
    this.dunkCharging = false;
    this.meterVal = 0;
  }

  get isCharging(): boolean {
    return this.charging;
  }

  get isDunkCharging(): boolean {
    return this.dunkCharging;
  }

  get currentMeterValue(): number {
    return this.meterVal;
  }

  get sweetSpotHalfWidth(): number {
    return this.dynamicHalfWidth;
  }

  get isSprinting(): boolean {
    return this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');
  }

  getMoveVector(): MovementVector {
    if (this.mode !== 'match3v3' && this.mode !== 'freestyle') {
      return { x: 0, z: 0 };
    }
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

  /**
   * Pure charge-timing power error mapping:
   * - Inside sweet spot => near-perfect swish/bank (1.0 +/- 0.007)
   * - Outside sweet spot => honest short/long power miss leading to live rebounds
   */
  computePowerMultiplier(releasePct: number): number {
    const err = releasePct - this.sweetSpotCenter;
    const hw = this.dynamicHalfWidth;
    if (Math.abs(err) <= hw) {
      return 1.0 + (err / Math.max(0.01, hw)) * 0.007;
    }
    const excess = err - Math.sign(err) * hw;
    const slope = this.difficulty === 'pro' ? 0.30 : 0.24;
    return Math.max(0.76, Math.min(1.24, 1.0 + Math.sign(err) * 0.007 + excess * slope));
  }

  update(_dt: number): void {
    if (this.charging) {
      const rate = this.dunkCharging ? DUNK_CHARGE_RATE : JUMP_CHARGE_RATE;
      const elapsedSec = Math.max(0, (performance.now() - this.chargeStartMs) * 0.001);
      this.meterVal = 0.02 + elapsedSec * rate;
      if (this.meterVal >= 1.12) {
        this.meterVal = 1.12;
        this.fireShot();
      }
    }
  }

  private startChargeOrDefenseJump(): void {
    if (!this.active) return;
    if (this.canShoot && !this.charging) {
      const info = this.callbacks.onChargeStart();
      this.charging = true;
      this.dunkCharging = info.canDunk;
      this.chargeStartMs = performance.now();
      this.meterVal = 0.02;
    } else if (this.onDefense && this.mode === 'match3v3') {
      this.callbacks.onDefenseJump();
    }
  }

  private finishCharge(): void {
    if (!this.charging) return;
    const rate = this.dunkCharging ? DUNK_CHARGE_RATE : JUMP_CHARGE_RATE;
    const elapsedSec = Math.max(0, (performance.now() - this.chargeStartMs) * 0.001);
    this.meterVal = Math.min(1.12, 0.02 + elapsedSec * rate);
    this.fireShot();
  }

  private fireShot(): void {
    const releasePct = this.meterVal;
    const isDunk = this.dunkCharging;
    this.charging = false;
    this.dunkCharging = false;
    this.meterVal = 0;
    this.callbacks.onShotRelease({ releasePct, isDunk });
  }

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handlePointerDown = (e: PointerEvent): void => {
    // Only respond to clicks directly on canvas (never UI buttons/overlays)
    if (e.target !== this.canvas) return;
    this.callbacks.onUnlockAudio();
    if (!this.active) return;

    if (e.button === 2) {
      this.callbacks.onPassOrSwitch();
      return;
    }
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.pointerDown = true;
    this.startChargeOrDefenseJump();
  };

  private handlePointerUp = (): void => {
    if (!this.pointerDown) return;
    this.pointerDown = false;
    this.finishCharge();
  };

  private handlePointerCancel = (): void => {
    this.pointerDown = false;
    this.resetCharge();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.keysDown.add(e.code);
    if (!this.active) return;

    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      this.callbacks.onUnlockAudio();
      if (!this.spaceDown) {
        this.spaceDown = true;
        this.startChargeOrDefenseJump();
      }
    } else if ((e.code === 'KeyE' || k === 'e') && !e.repeat) {
      this.callbacks.onUnlockAudio();
      this.callbacks.onPassOrSwitch();
    } else if ((e.code === 'KeyQ' || k === 'q') && !e.repeat) {
      this.callbacks.onUnlockAudio();
      this.callbacks.onCrossover();
    } else if ((e.code === 'KeyF' || k === 'f') && !e.repeat) {
      this.callbacks.onUnlockAudio();
      this.callbacks.onSteal();
    } else if ((e.code === 'KeyC' || k === 'c') && !e.repeat) {
      e.preventDefault();
      this.callbacks.onToggleCamera();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
    if (e.code === 'Space' || e.key === ' ') {
      this.spaceDown = false;
      this.finishCharge();
    }
  };

  private handleBlur = (): void => {
    this.keysDown.clear();
    this.pointerDown = false;
    this.spaceDown = false;
    this.resetCharge();
  };

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerCancel);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
  }
}
