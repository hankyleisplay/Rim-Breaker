import * as THREE from 'three';

/**
 * 7-segment LED Shot Clock mounted atop the backboard (256x128)
 */
export class ShotClockDisplay {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly texture: THREE.CanvasTexture;

  private lastKey = '';

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 256;
    this.canvas.height = 128;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.update(90, 0, false, false);
  }

  update(secondsLeft: number, streak: number, overdriveReady: boolean, isUntimed: boolean): void {
    const displayClock = isUntimed
      ? 'FREE'
      : secondsLeft >= 10
        ? Math.ceil(secondsLeft).toString().padStart(2, '0')
        : secondsLeft.toFixed(1);

    const status = overdriveReady ? 'OVERDRIVE' : streak >= 3 ? `HOT x${streak}` : 'RIM-BREAKER';
    const key = `${displayClock}|${status}`;
    if (key === this.lastKey) return;
    this.lastKey = key;

    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = '#090a0d';
    ctx.fillRect(0, 0, w, h);

    // Subtle LED housing grid & bezel
    ctx.strokeStyle = '#22262e';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    // Top status strip
    ctx.fillStyle = overdriveReady ? '#E8A838' : streak >= 3 ? '#F97316' : '#8b95a5';
    ctx.font = '800 18px "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(status, w / 2, 24);

    // Main bright LED clock digits
    const urgent = !isUntimed && secondsLeft <= 5.0;
    const digitColor = urgent ? '#FF3B3B' : overdriveReady ? '#FFB84D' : '#FF5733';

    ctx.save();
    ctx.shadowColor = digitColor;
    ctx.shadowBlur = 14;
    ctx.fillStyle = digitColor;
    ctx.font = '900 66px "Courier New", monospace';
    ctx.fillText(displayClock, w / 2, 82);
    ctx.restore();

    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }
}

/**
 * 4-sided Stadium Jumbotron display (512x256)
 */
export class JumbotronDisplay {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly texture: THREE.CanvasTexture;

  private bannerText = 'RIM-BREAKER LIVE';
  private bannerSub = 'READY TO TIP OFF';
  private bannerTimer = 0;
  private lastRenderHash = '';

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 512;
    this.canvas.height = 256;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.draw(0, 0, 90, false, 'ARENA');
  }

  flashBanner(title: string, sub: string, duration = 2.4): void {
    this.bannerText = title;
    this.bannerSub = sub;
    this.bannerTimer = duration;
  }

  tick(dt: number, score: number, streak: number, timeLeft: number, isUntimed: boolean, modeLabel: string): void {
    if (this.bannerTimer > 0) {
      this.bannerTimer = Math.max(0, this.bannerTimer - dt);
    }
    const clockStr = isUntimed ? 'OPEN' : Math.ceil(timeLeft).toString();
    const bannerActive = this.bannerTimer > 0 ? this.bannerText : '';
    const hash = `${score}|${streak}|${clockStr}|${bannerActive}|${modeLabel}`;
    if (hash === this.lastRenderHash) return;
    this.lastRenderHash = hash;
    this.draw(score, streak, timeLeft, isUntimed, modeLabel);
  }

  private draw(score: number, streak: number, timeLeft: number, isUntimed: boolean, modeLabel: string): void {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#0c1322');
    grad.addColorStop(1, '#121824');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Gold top header bar
    ctx.fillStyle = '#E8A838';
    ctx.fillRect(0, 0, w, 40);
    ctx.fillStyle = '#0c1018';
    ctx.font = '900 20px "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`RIM-BREAKER  •  ${modeLabel}`, w / 2, 21);

    if (this.bannerTimer > 0) {
      ctx.fillStyle = 'rgba(232, 168, 56, 0.16)';
      ctx.fillRect(18, 56, w - 36, h - 74);
      ctx.strokeStyle = '#E8A838';
      ctx.lineWidth = 3;
      ctx.strokeRect(18, 56, w - 36, h - 74);

      ctx.fillStyle = '#F7F5F0';
      ctx.font = '900 44px "Arial Black", sans-serif';
      ctx.fillText(this.bannerText, w / 2, 132);

      ctx.fillStyle = '#E8A838';
      ctx.font = '700 22px Arial, sans-serif';
      ctx.fillText(this.bannerSub, w / 2, 186);
    } else {
      // Score left, Clock center, Streak right
      ctx.textAlign = 'center';
      ctx.fillStyle = '#9aa6b8';
      ctx.font = '700 18px Arial, sans-serif';
      ctx.fillText('SCORE', 110, 82);
      ctx.fillText('CLOCK', w / 2, 82);
      ctx.fillText('STREAK', w - 110, 82);

      ctx.fillStyle = '#F7F5F0';
      ctx.font = '900 68px "Courier New", monospace';
      ctx.fillText(score.toString().padStart(2, '0'), 110, 152);

      const clockStr = isUntimed ? '--' : Math.ceil(timeLeft).toString().padStart(2, '0');
      ctx.fillStyle = !isUntimed && timeLeft <= 5 ? '#FF4D4D' : '#E8A838';
      ctx.fillText(clockStr, w / 2, 152);

      ctx.fillStyle = streak >= 3 ? '#FF7A2F' : '#F7F5F0';
      ctx.fillText(`${streak}x`, w - 110, 152);

      ctx.fillStyle = '#738296';
      ctx.font = '700 15px Arial, sans-serif';
      ctx.fillText('CHAMPIONSHIP ARENA • PRECISION 3D BASKETBALL', w / 2, 224);
    }

    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }
}

/**
 * Animated courtside LED ribbon board strip (1024x64)
 */
export class RibbonBoardDisplay {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly texture: THREE.CanvasTexture;
  readonly baselineTexture: THREE.CanvasTexture;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024;
    this.canvas.height = 64;
    this.ctx = this.canvas.getContext('2d')!;
    this.drawStatic();

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.repeat.set(1.25, 1);
    this.texture.colorSpace = THREE.SRGBColorSpace;

    this.baselineTexture = new THREE.CanvasTexture(this.canvas);
    this.baselineTexture.wrapS = THREE.RepeatWrapping;
    this.baselineTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.baselineTexture.repeat.set(0.5, 1);
    this.baselineTexture.colorSpace = THREE.SRGBColorSpace;
  }

  private drawStatic(): void {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#0c1018';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#E8A838';
    ctx.fillRect(0, 0, w, 4);
    ctx.fillRect(0, h - 4, w, 4);

    ctx.fillStyle = '#F7F5F0';
    ctx.font = '900 28px "Arial Black", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('  RIM-BREAKER  ///  CHAMPIONSHIP SERIES  ///  SHATTER THE GLASS  ///  ', 16, h / 2 + 1);
  }

  update(dt: number, overdriveReady: boolean): void {
    const speed = overdriveReady ? 0.22 : 0.08;
    this.texture.offset.x = (this.texture.offset.x + dt * speed) % 1;
    this.baselineTexture.offset.x = (this.baselineTexture.offset.x + dt * speed) % 1;
  }

  dispose(): void {
    this.texture.dispose();
    this.baselineTexture.dispose();
  }
}
