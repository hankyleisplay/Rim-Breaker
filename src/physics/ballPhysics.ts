import * as THREE from 'three';
import { BALL, COURT, HOOP, PHYSICS } from './constants.ts';
import type { NetSim } from './netSim.ts';

export interface PhysicsCallbacks {
  onFloorBounce: (speed: number, pos: THREE.Vector3) => void;
  onRimHit: (impactSpeed: number, contactPos: THREE.Vector3, downwardImpulse: number) => void;
  onBackboardHit: (impactSpeed: number, hitPos: THREE.Vector3, inShooterSquare: boolean) => void;
  onScore: (info: {
    isSwish: boolean;
    isBankShot: boolean;
    entryAngleDeg: number;
    entryPos: THREE.Vector3;
    entryVel: THREE.Vector3;
  }) => void;
  onShotDead: () => void;
}

export interface ShotSolution {
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  flightTime: number;
  arcPeakMeters: number;
}

/**
 * Shared tempered-glass bounce physics used identically by both BallPhysics and TrajectoryPreview.
 * Combines normal restitution (0.50), rubber-on-glass tangential friction, and backspin downward kiss.
 */
export function applyBackboardBounce(
  vel: THREE.Vector3,
  spin: THREE.Vector3,
  normal: THREE.Vector3
): void {
  const vn = vel.dot(normal);
  if (vn >= 0) return;

  // Separate normal & tangential components prior to bounce
  const vxN = normal.x * vn;
  const vyN = normal.y * vn;
  const vzN = normal.z * vn;

  const vtx = vel.x - vxN;
  const vty = vel.y - vyN;
  const vtz = vel.z - vzN;

  // Normal rebound + tangential leather-on-glass grip
  const refl = -BALL.backboardRestitution * vn;
  vel.x = normal.x * refl + vtx * 0.74;
  vel.y = normal.y * refl + vty * 0.76;
  vel.z = normal.z * refl + vtz * 0.74;

  // Backspin downward friction kick at contact point r = -R_ball * normal
  const rx = -BALL.radius * normal.x;
  const ry = -BALL.radius * normal.y;
  const rz = -BALL.radius * normal.z;
  // vSurf = spin x r
  const surfVy = spin.z * rx - spin.x * rz;
  const spinKickY = Math.max(-0.28, Math.min(0.32, surfVy * 0.14));
  vel.y -= spinKickY;
  void ry;

  spin.multiplyScalar(0.55);
}

/**
 * Compute initial velocity & backspin under full drag + Magnus + wind to hit any 3D target:
 * - isBackboardTarget = false: arcs cleanly down through (tx, ty, tz)
 * - isBackboardTarget = true: strikes tempered glass point (gx, gy, gz) on a natural bank-shot arc
 */
export function solveShotToTarget(
  startPos: THREE.Vector3,
  targetPos: THREE.Vector3,
  isBackboardTarget: boolean,
  windX: number,
  windZ: number
): ShotSolution {
  const dx = targetPos.x - startPos.x;
  const dz = targetPos.z - startPos.z;
  const horizDist = Math.max(0.4, Math.hypot(dx, dz));
  const ux = dx / horizDist;
  const uz = dz / horizDist;

  // Backspin axis: u x +Y = (-uz, 0, ux), rate ~ 16 rad/s (~2.5 rev/s)
  const spinRate = 16.0;
  const spin = new THREE.Vector3(-uz * spinRate, 0, ux * spinRate);

  const simPos = new THREE.Vector3();
  const simVel = new THREE.Vector3();
  const cross = new THREE.Vector3();
  const dtSim = 1 / 120;

  if (isBackboardTarget) {
    // Authentic bank-shot arc: hits the glass just past apex so rebound drops softly into rim center
    const desiredPeakY = Math.max(
      targetPos.y + 0.12,
      startPos.y + 0.35,
      targetPos.y + Math.min(0.32, horizDist * 0.028)
    );
    const hUp = Math.max(0.28, desiredPeakY - startPos.y);
    const hDown = Math.max(0.18, desiredPeakY - targetPos.y);
    const vyUp = Math.sqrt(2 * PHYSICS.gravity * hUp);
    const tDesired = vyUp / PHYSICS.gravity + Math.sqrt((2 * hDown) / PHYSICS.gravity);

    const vGuess = new THREE.Vector3(dx / tDesired, vyUp, dz / tDesired);
    let finalFlightTime = tDesired;
    let finalPeakY = desiredPeakY;

    for (let iter = 0; iter < 8; iter++) {
      simPos.copy(startPos);
      simVel.copy(vGuess);
      let peakY = startPos.y;
      let hitBoard = false;
      let hitX = targetPos.x;
      let hitY = targetPos.y;
      let tHit = tDesired;

      for (let step = 0; step < 320; step++) {
        const prevX = simPos.x;
        const prevY = simPos.y;
        const prevZ = simPos.z;

        const relVx = simVel.x - windX;
        const relVy = simVel.y;
        const relVz = simVel.z - windZ;
        const speed = Math.hypot(relVx, relVy, relVz);
        const drag = BALL.airDragCoeff * speed;
        cross.crossVectors(spin, simVel).multiplyScalar(BALL.magnusCoeff);

        simVel.x += (-drag * relVx + cross.x) * dtSim;
        simVel.y += (-PHYSICS.gravity - drag * relVy + cross.y) * dtSim;
        simVel.z += (-drag * relVz + cross.z) * dtSim;

        simPos.addScaledVector(simVel, dtSim);
        if (simPos.y > peakY) peakY = simPos.y;

        if (simVel.z < 0 && prevZ >= targetPos.z && simPos.z <= targetPos.z) {
          const frac = (prevZ - targetPos.z) / Math.max(1e-6, prevZ - simPos.z);
          hitX = prevX + (simPos.x - prevX) * frac;
          hitY = prevY + (simPos.y - prevY) * frac;
          tHit = (step + frac) * dtSim;
          hitBoard = true;
          break;
        }
        if (simPos.y < 0.2) break;
      }

      finalPeakY = peakY;
      if (hitBoard) {
        finalFlightTime = tHit;
        vGuess.x += ((targetPos.x - hitX) / tHit) * 0.90;
        vGuess.y += ((targetPos.y - hitY) / tHit) * 0.90;
        const timeAdj = Math.max(-0.25, Math.min(0.25, (tHit / tDesired - 1) * 0.65));
        vGuess.z *= 1 + timeAdj;
      } else {
        vGuess.y += 0.45;
        vGuess.z *= 1.12;
      }
    }

    return {
      velocity: vGuess,
      spin,
      flightTime: finalFlightTime,
      arcPeakMeters: finalPeakY,
    };
  }

  // Rim / Free Target: arc down cleanly through targetPos
  const desiredPeakY = Math.max(
    targetPos.y + 0.65,
    startPos.y + 0.72,
    3.92 + Math.min(1.65, horizDist * 0.115)
  );
  const hUp = Math.max(0.35, desiredPeakY - startPos.y);
  const hDown = Math.max(0.35, desiredPeakY - targetPos.y);

  const vyUp = Math.sqrt(2 * PHYSICS.gravity * hUp);
  const tUp = vyUp / PHYSICS.gravity;
  const tDown = Math.sqrt((2 * hDown) / PHYSICS.gravity);
  const tEst = tUp + tDown;

  const vGuess = new THREE.Vector3(dx / tEst, vyUp, dz / tEst);
  let finalFlightTime = tEst;
  let finalPeakY = desiredPeakY;

  for (let iter = 0; iter < 6; iter++) {
    simPos.copy(startPos);
    simVel.copy(vGuess);
    let peakY = startPos.y;
    let crossed = false;
    let hitX = targetPos.x;
    let hitZ = targetPos.z;
    let tHit = tEst;

    for (let step = 0; step < 360; step++) {
      const prevY = simPos.y;
      const prevX = simPos.x;
      const prevZ = simPos.z;

      const relVx = simVel.x - windX;
      const relVy = simVel.y;
      const relVz = simVel.z - windZ;
      const speed = Math.hypot(relVx, relVy, relVz);
      const drag = BALL.airDragCoeff * speed;
      cross.crossVectors(spin, simVel).multiplyScalar(BALL.magnusCoeff);

      simVel.x += (-drag * relVx + cross.x) * dtSim;
      simVel.y += (-PHYSICS.gravity - drag * relVy + cross.y) * dtSim;
      simVel.z += (-drag * relVz + cross.z) * dtSim;

      simPos.addScaledVector(simVel, dtSim);
      if (simPos.y > peakY) peakY = simPos.y;

      if (simVel.y < 0 && prevY >= targetPos.y && simPos.y <= targetPos.y) {
        const frac = (prevY - targetPos.y) / Math.max(1e-6, prevY - simPos.y);
        hitX = prevX + (simPos.x - prevX) * frac;
        hitZ = prevZ + (simPos.z - prevZ) * frac;
        tHit = (step + frac) * dtSim;
        crossed = true;
        break;
      }
      if (simPos.y < 0.2) break;
    }

    finalPeakY = peakY;
    if (crossed) {
      finalFlightTime = tHit;
      vGuess.x += ((targetPos.x - hitX) / tHit) * 0.96;
      vGuess.z += ((targetPos.z - hitZ) / tHit) * 0.96;
      vGuess.y += (desiredPeakY - peakY) * 1.35;
    } else {
      vGuess.y += 0.65;
    }
  }

  return {
    velocity: vGuess,
    spin,
    flightTime: finalFlightTime,
    arcPeakMeters: finalPeakY,
  };
}

/**
 * Convenience wrapper for direct rim swish solution
 */
export function solveIdealShotVelocity(
  startPos: THREE.Vector3,
  targetPos: THREE.Vector3,
  windX: number,
  windZ: number
): ShotSolution {
  return solveShotToTarget(startPos, targetPos, false, windX, windZ);
}

export class BallPhysics {
  readonly pos = new THREE.Vector3(0, BALL.releaseHeightStanding, 5.85);
  readonly vel = new THREE.Vector3();
  readonly spin = new THREE.Vector3(); // rad/s
  readonly quat = new THREE.Quaternion();

  private accumulator = 0;
  private timeElapsed = 0;
  private activeShot = false;
  private shotAge = 0;
  private rimTouches = 0;
  private hitBackboard = false;
  private hitShooterSquare = false;
  private enteredUpperRim = false;
  private entryAngleDeg = 48;
  private entryPos = new THREE.Vector3();
  private entryVel = new THREE.Vector3();
  private scoredThisShot = false;
  private floorBouncesThisShot = 0;
  private hitCooldown = 0;

  private readonly tmpCross = new THREE.Vector3();
  private readonly tmpSpinStep = new THREE.Quaternion();
  private readonly tmpAxis = new THREE.Vector3();

  resetToHeld(x: number, y: number, z: number): void {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.spin.set(0, 0, 0);
    this.activeShot = false;
    this.shotAge = 0;
    this.rimTouches = 0;
    this.hitBackboard = false;
    this.hitShooterSquare = false;
    this.enteredUpperRim = false;
    this.scoredThisShot = false;
    this.floorBouncesThisShot = 0;
    this.hitCooldown = 0;
  }

  launch(startPos: THREE.Vector3, velocity: THREE.Vector3, spinVec: THREE.Vector3): void {
    this.pos.copy(startPos);
    this.vel.copy(velocity);
    this.spin.copy(spinVec);
    this.activeShot = true;
    this.shotAge = 0;
    this.rimTouches = 0;
    this.hitBackboard = false;
    this.hitShooterSquare = false;
    this.enteredUpperRim = false;
    this.scoredThisShot = false;
    this.floorBouncesThisShot = 0;
    this.hitCooldown = 0;
  }

  get isShotActive(): boolean {
    return this.activeShot;
  }

  get hasScoredCurrentShot(): boolean {
    return this.scoredThisShot;
  }

  stepFrame(
    frameDt: number,
    timeScale: number,
    rimTiltRad: number,
    windX: number,
    windZ: number,
    netSim: NetSim,
    callbacks: PhysicsCallbacks
  ): void {
    const scaledDt = Math.min(frameDt, 0.05) * timeScale;
    this.accumulator += scaledDt;

    let steps = 0;
    while (this.accumulator >= PHYSICS.fixedDt && steps < PHYSICS.maxSubStepsPerFrame) {
      this.stepSub(PHYSICS.fixedDt, rimTiltRad, windX, windZ, netSim, callbacks);
      this.accumulator -= PHYSICS.fixedDt;
      steps++;
    }
    if (steps >= PHYSICS.maxSubStepsPerFrame) {
      this.accumulator = 0;
    }

    // Smooth visual quaternion spin integration
    const spinMag = this.spin.length();
    if (spinMag > 1e-4) {
      this.tmpAxis.copy(this.spin).divideScalar(spinMag);
      this.tmpSpinStep.setFromAxisAngle(this.tmpAxis, spinMag * scaledDt);
      this.quat.premultiply(this.tmpSpinStep).normalize();
    }
  }

  private stepSub(
    dt: number,
    rimTiltRad: number,
    windX: number,
    windZ: number,
    netSim: NetSim,
    callbacks: PhysicsCallbacks
  ): void {
    this.timeElapsed += dt;
    if (this.hitCooldown > 0) this.hitCooldown = Math.max(0, this.hitCooldown - dt);

    // Step Verlet net cloth every substep for rock-solid stability
    netSim.step(dt, windX, windZ, this.timeElapsed);

    if (!this.activeShot) return;
    this.shotAge += dt;

    const prevY = this.pos.y;

    // 1. Gravity + Aerodynamic Drag + Backspin Magnus Force
    const relVx = this.vel.x - windX;
    const relVy = this.vel.y;
    const relVz = this.vel.z - windZ;
    const speed = Math.hypot(relVx, relVy, relVz);
    const drag = BALL.airDragCoeff * speed;

    this.tmpCross.crossVectors(this.spin, this.vel).multiplyScalar(BALL.magnusCoeff);

    this.vel.x += (-drag * relVx + this.tmpCross.x) * dt;
    this.vel.y += (-PHYSICS.gravity - drag * relVy + this.tmpCross.y) * dt;
    this.vel.z += (-drag * relVz + this.tmpCross.z) * dt;

    // Spin air damping
    this.spin.multiplyScalar(1 - 0.14 * dt);

    // Integrate position
    this.pos.addScaledVector(this.vel, dt);

    // 2. Analytic Torus-Sphere Rim Collision (in tilted rim frame)
    this.collideRimTorus(rimTiltRad, callbacks);

    // 3. Backboard Front/Rear/Edge & Rim Neck & Stanchion Collisions
    this.collideBackboardAndStructure(callbacks);

    // 4. Real-time Verlet Net Collision
    netSim.collideSphere(this.pos, this.vel, BALL.radius);

    // 5. Floor & Court Apron Bounce
    if (this.pos.y <= BALL.radius) {
      this.pos.y = BALL.radius;
      if (this.vel.y < 0) {
        const impactSpeed = -this.vel.y;
        this.vel.y = impactSpeed * BALL.floorRestitution;
        // Rolling traction
        this.vel.x *= 0.88;
        this.vel.z *= 0.88;
        this.spin.set(this.vel.z / BALL.radius, this.spin.y * 0.7, -this.vel.x / BALL.radius);

        this.floorBouncesThisShot++;
        if (impactSpeed > 1.1) {
          callbacks.onFloorBounce(impactSpeed, this.pos);
        }
        if (this.vel.y < 0.45) {
          this.vel.y = 0;
        }
      }
    }

    // Soft out-of-bounds back/side safety walls (keeps ball inside court view)
    if (this.pos.z < -2.4) {
      this.pos.z = -2.4;
      this.vel.z = Math.abs(this.vel.z) * 0.55;
    } else if (this.pos.z > COURT.planeMaxZ + 1.5) {
      this.pos.z = COURT.planeMaxZ + 1.5;
      this.vel.z = -Math.abs(this.vel.z) * 0.55;
    }
    if (Math.abs(this.pos.x) > COURT.planeMaxX + 1.2) {
      this.pos.x = Math.sign(this.pos.x) * (COURT.planeMaxX + 1.2);
      this.vel.x = -this.vel.x * 0.55;
    }

    // 6. Dual-Plane Score & Swish Detector
    if (!this.scoredThisShot) {
      if (this.enteredUpperRim && this.pos.y > HOOP.rimCenterY + 0.12 && this.vel.y > 0) {
        this.enteredUpperRim = false;
      }

      if (this.vel.y < 0) {
        const radialDist = Math.hypot(this.pos.x - HOOP.rimCenterX, this.pos.z - HOOP.rimCenterZ);
        // Upper plane crossing (Y = 3.048)
        if (!this.enteredUpperRim && prevY >= HOOP.rimCenterY && this.pos.y <= HOOP.rimCenterY) {
          if (radialDist < HOOP.rimInnerRadius - 0.015) {
            this.enteredUpperRim = true;
            this.entryPos.copy(this.pos);
            this.entryVel.copy(this.vel);
            this.entryAngleDeg =
              (Math.atan2(-this.vel.y, Math.max(1e-4, Math.hypot(this.vel.x, this.vel.z))) * 180) / Math.PI;
          }
        }

        // Confirmation lower plane crossing (Y = 2.86)
        if (this.enteredUpperRim && prevY >= 2.86 && this.pos.y <= 2.86) {
          if (radialDist < HOOP.rimInnerRadius + 0.03) {
            this.scoredThisShot = true;
            const isSwish = this.rimTouches === 0 && !this.hitBackboard;
            const isBankShot = this.hitBackboard;
            callbacks.onScore({
              isSwish,
              isBankShot,
              entryAngleDeg: this.entryAngleDeg,
              entryPos: this.entryPos.clone(),
              entryVel: this.entryVel.clone(),
            });
          } else {
            this.enteredUpperRim = false;
          }
        }
      }
    }

    // Shot completion check: either scored + dropped low, or bounced/timed out
    if (
      (this.scoredThisShot && this.pos.y < 1.35 && this.shotAge > 0.6) ||
      (!this.scoredThisShot && this.floorBouncesThisShot >= 1 && this.shotAge > 1.35) ||
      this.shotAge > 5.2
    ) {
      this.activeShot = false;
      callbacks.onShotDead();
    }
  }

  private collideRimTorus(rimTiltRad: number, callbacks: PhysicsCallbacks): void {
    // Transform ball into tilted rim frame centered at rimHinge (0, 3.048, 1.3664)
    const rx = this.pos.x - HOOP.rimHingeX;
    const ry = this.pos.y - HOOP.rimHingeY;
    const rz = this.pos.z - HOOP.rimHingeZ;

    const cosT = Math.cos(rimTiltRad);
    const sinT = Math.sin(rimTiltRad);
    const ly = ry * cosT + rz * sinT;
    const lz = -ry * sinT + rz * cosT;

    const rimLocalZ = HOOP.rimCenterZ - HOOP.rimHingeZ; // 0.2286
    const dx = rx;
    const dz = lz - rimLocalZ;
    const rho = Math.hypot(dx, dz);

    let cx = 0;
    let cz = rimLocalZ;
    if (rho > 1e-6) {
      cx = (dx / rho) * HOOP.rimCenterlineRadius;
      cz = rimLocalZ + (dz / rho) * HOOP.rimCenterlineRadius;
    } else {
      cx = HOOP.rimCenterlineRadius;
    }

    const qx = rx - cx;
    const qy = ly;
    const qz = lz - cz;
    const dist = Math.hypot(qx, qy, qz);
    const sumR = BALL.radius + HOOP.rimTubeRadius;

    if (dist < sumR && dist > 1e-6) {
      // Local outward normal from tube surface
      const nlx = qx / dist;
      const nly = qy / dist;
      const nlz = qz / dist;

      // Rotate normal back into world space (+rimTiltRad around X)
      const nx = nlx;
      const ny = nly * cosT - nlz * sinT;
      const nz = nly * sinT + nlz * cosT;

      const pen = sumR - dist;
      this.pos.x += nx * pen;
      this.pos.y += ny * pen;
      this.pos.z += nz * pen;

      // Surface contact velocity including spin (omega x (-R * n))
      const armX = -BALL.radius * nx;
      const armY = -BALL.radius * ny;
      const armZ = -BALL.radius * nz;

      const rotVx = this.spin.y * armZ - this.spin.z * armY;
      const rotVy = this.spin.z * armX - this.spin.x * armZ;
      const rotVz = this.spin.x * armY - this.spin.y * armX;

      const vcx = this.vel.x + rotVx;
      const vcy = this.vel.y + rotVy;
      const vcz = this.vel.z + rotVz;

      const vn = vcx * nx + vcy * ny + vcz * nz;
      if (vn < 0) {
        // "Shooter's touch": backspin dampens harsh rim bounce slightly
        const spinSoftener = Math.min(0.11, this.spin.length() * 0.004);
        const e = Math.max(0.42, BALL.rimRestitution - spinSoftener);
        const jn = -(1 + e) * vn;

        this.vel.x += jn * nx;
        this.vel.y += jn * ny;
        this.vel.z += jn * nz;

        // Tangential spin-velocity friction
        const vtx = vcx - vn * nx;
        const vty = vcy - vn * ny;
        const vtz = vcz - vn * nz;
        const vtMag = Math.hypot(vtx, vty, vtz);
        if (vtMag > 1e-4) {
          const mu = 0.25;
          const jt = Math.min(vtMag * 0.35, mu * jn);
          const tx = vtx / vtMag;
          const ty = vty / vtMag;
          const tz = vtz / vtMag;
          this.vel.x -= jt * tx;
          this.vel.y -= jt * ty;
          this.vel.z -= jt * tz;

          // Spin kick from rim contact
          this.spin.x += (ny * tz - nz * ty) * jt * 4.5;
          this.spin.y += (nz * tx - nx * tz) * jt * 4.5;
          this.spin.z += (nx * ty - ny * tx) * jt * 4.5;
        }

        this.rimTouches++;
        if (this.hitCooldown <= 0 && -vn > 0.75) {
          this.hitCooldown = 0.05;
          const contactPos = new THREE.Vector3(
            this.pos.x - nx * BALL.radius,
            this.pos.y - ny * BALL.radius,
            this.pos.z - nz * BALL.radius
          );
          const downImpulse = Math.max(0.3, -vn * 0.62 * Math.max(0.25, ny + 0.35));
          callbacks.onRimHit(-vn, contactPos, downImpulse);
        }
      }
    }

    // Rim rear mounting neck box collision (|X| < 0.055, |Y - 3.044| < 0.018, Z in [1.22, 1.37])
    const neckMinX = -0.055;
    const neckMaxX = 0.055;
    const neckMinY = 3.025;
    const neckMaxY = 3.062;
    const neckMinZ = HOOP.backboardFrontZ;
    const neckMaxZ = HOOP.rimHingeZ;
    this.collideAABB(neckMinX, neckMaxX, neckMinY, neckMaxY, neckMinZ, neckMaxZ, BALL.rimRestitution, (speed, cPos) => {
      this.rimTouches++;
      if (this.hitCooldown <= 0 && speed > 0.75) {
        this.hitCooldown = 0.05;
        callbacks.onRimHit(speed, cPos, speed * 0.35);
      }
    });
  }

  private collideBackboardAndStructure(callbacks: PhysicsCallbacks): void {
    // Backboard box: X in [-0.915, 0.915], Y in [2.90, 3.97], Z in [1.185, 1.22]
    const minX = -HOOP.backboardHalfWidth;
    const maxX = HOOP.backboardHalfWidth;
    const minY = HOOP.backboardBottomY;
    const maxY = HOOP.backboardTopY;
    const minZ = HOOP.backboardFrontZ - HOOP.backboardThickness;
    const maxZ = HOOP.backboardFrontZ;

    this.collideAABB(
      minX,
      maxX,
      minY,
      maxY,
      minZ,
      maxZ,
      BALL.backboardRestitution,
      (speed, cPos, normal) => {
        this.hitBackboard = true;
        const inSquare =
          normal.z > 0.7 &&
          Math.abs(cPos.x) <= HOOP.shooterSquareHalfWidth + 0.04 &&
          cPos.y >= HOOP.shooterSquareBottomY - 0.04 &&
          cPos.y <= HOOP.shooterSquareTopY + 0.04;
        if (inSquare) {
          this.hitShooterSquare = true;
        }
        if (this.hitCooldown <= 0 && speed > 0.85) {
          this.hitCooldown = 0.06;
          callbacks.onBackboardHit(speed, cPos, inSquare);
        }
      },
      (normal) => {
        applyBackboardBounce(this.vel, this.spin, normal);
      }
    );

    // Shot clock housing atop backboard: X in [-0.34, 0.34], Y in [3.97, 4.42], Z in [1.08, 1.24]
    this.collideAABB(-0.34, 0.34, HOOP.backboardTopY, HOOP.backboardTopY + 0.44, 1.08, 1.24, 0.55);

    // Stanchion vertical post cylinder (0, Y, -0.95)
    const sx = this.pos.x;
    const sz = this.pos.z - HOOP.stanchionPostZ;
    const sDist = Math.hypot(sx, sz);
    const sSumR = BALL.radius + HOOP.stanchionRadius + 0.08;
    if (this.pos.y < 2.5 && sDist < sSumR && sDist > 1e-6) {
      const nx = sx / sDist;
      const nz = sz / sDist;
      this.pos.x += nx * (sSumR - sDist);
      this.pos.z += nz * (sSumR - sDist);
      const vn = this.vel.x * nx + this.vel.z * nz;
      if (vn < 0) {
        this.vel.x -= 1.5 * vn * nx;
        this.vel.z -= 1.5 * vn * nz;
      }
    }
  }

  private collideAABB(
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number,
    restitution: number,
    onHit?: (impactSpeed: number, contactPos: THREE.Vector3, normal: THREE.Vector3) => void,
    customBounce?: (normal: THREE.Vector3) => void
  ): void {
    const cx = Math.max(minX, Math.min(maxX, this.pos.x));
    const cy = Math.max(minY, Math.min(maxY, this.pos.y));
    const cz = Math.max(minZ, Math.min(maxZ, this.pos.z));

    const dx = this.pos.x - cx;
    const dy = this.pos.y - cy;
    const dz = this.pos.z - cz;
    const d2 = dx * dx + dy * dy + dz * dz;

    if (d2 >= BALL.radius * BALL.radius || d2 < 1e-9) return;
    const d = Math.sqrt(d2);
    const nx = dx / d;
    const ny = dy / d;
    const nz = dz / d;

    const pen = BALL.radius - d;
    this.pos.x += nx * pen;
    this.pos.y += ny * pen;
    this.pos.z += nz * pen;

    const vn = this.vel.x * nx + this.vel.y * ny + this.vel.z * nz;
    if (vn < 0) {
      const normal = new THREE.Vector3(nx, ny, nz);
      if (customBounce) {
        customBounce(normal);
      } else {
        this.vel.x -= (1 + restitution) * vn * nx;
        this.vel.y -= (1 + restitution) * vn * ny;
        this.vel.z -= (1 + restitution) * vn * nz;
        this.vel.x *= 0.94;
        this.vel.y *= 0.94;
        this.vel.z *= 0.94;
      }

      if (onHit) {
        onHit(-vn, new THREE.Vector3(cx, cy, cz), normal);
      }
    }
  }

  get didHitShooterSquare(): boolean {
    return this.hitShooterSquare;
  }
}
