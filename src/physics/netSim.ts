import * as THREE from 'three';
import { HOOP, PHYSICS } from './constants.ts';

interface NetConstraint {
  a: number;
  b: number;
  restLen: number;
  stiffness: number;
  visible: boolean;
}

const COLS = 12;
const RINGS = 6;
const TOTAL_NODES = COLS * RINGS; // 72

export class NetSim {
  readonly group = new THREE.Group();

  private readonly pos = new Float32Array(TOTAL_NODES * 3);
  private readonly prevPos = new Float32Array(TOTAL_NODES * 3);
  private readonly restLocalTop = new Float32Array(COLS * 3);
  private readonly constraints: NetConstraint[] = [];
  private readonly visibleSegments: Array<[number, number]> = [];

  private readonly cordMesh: THREE.InstancedMesh;
  private readonly knotMesh: THREE.InstancedMesh;
  private readonly cordMat: THREE.MeshStandardMaterial;
  private readonly knotMat: THREE.MeshStandardMaterial;

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);

  private currentRimTiltRad = 0;

  constructor() {
    this.group.name = 'BasketballNet';

    this.initNodes();
    this.initConstraints();

    // 3D tapered cylinder segments for every visible cord (never 1px lines)
    const cordGeo = new THREE.CylinderGeometry(0.0038, 0.0046, 1.0, 6, 1);
    this.cordMat = new THREE.MeshStandardMaterial({
      color: '#f2f0eb',
      roughness: 0.72,
      metalness: 0.06,
    });
    this.cordMesh = new THREE.InstancedMesh(cordGeo, this.cordMat, this.visibleSegments.length);
    this.cordMesh.castShadow = true;
    this.cordMesh.receiveShadow = true;
    this.cordMesh.frustumCulled = false;

    // 60 intersection knot beads (rings 1..5)
    const knotGeo = new THREE.SphereGeometry(0.0068, 7, 6);
    this.knotMat = new THREE.MeshStandardMaterial({
      color: '#eae6de',
      roughness: 0.65,
      metalness: 0.08,
    });
    this.knotMesh = new THREE.InstancedMesh(knotGeo, this.knotMat, (RINGS - 1) * COLS);
    this.knotMesh.castShadow = true;
    this.knotMesh.frustumCulled = false;

    this.group.add(this.cordMesh, this.knotMesh);
    this.syncMeshes();
  }

  private idx(ring: number, col: number): number {
    const wrappedCol = ((col % COLS) + COLS) % COLS;
    return ring * COLS + wrappedCol;
  }

  private initNodes(): void {
    const ringRadii = [0.224, 0.198, 0.175, 0.156, 0.144, 0.142];
    const ringDrops = [0.015, 0.095, 0.178, 0.262, 0.345, 0.422];

    for (let r = 0; r < RINGS; r++) {
      const radius = ringRadii[r];
      const y = HOOP.rimCenterY - ringDrops[r];
      const stagger = (r % 2) * 0.5;

      for (let c = 0; c < COLS; c++) {
        const theta = ((c + stagger) / COLS) * Math.PI * 2;
        const x = HOOP.rimCenterX + Math.cos(theta) * radius;
        const z = HOOP.rimCenterZ + Math.sin(theta) * radius;
        const i3 = this.idx(r, c) * 3;
        this.pos[i3] = x;
        this.pos[i3 + 1] = y;
        this.pos[i3 + 2] = z;
        this.prevPos[i3] = x;
        this.prevPos[i3 + 1] = y;
        this.prevPos[i3 + 2] = z;

        if (r === 0) {
          this.restLocalTop[c * 3] = x - HOOP.rimHingeX;
          this.restLocalTop[c * 3 + 1] = y - HOOP.rimHingeY;
          this.restLocalTop[c * 3 + 2] = z - HOOP.rimHingeZ;
        }
      }
    }
  }

  private addConstraint(a: number, b: number, stiffness: number, visible: boolean): void {
    const ax = this.pos[a * 3];
    const ay = this.pos[a * 3 + 1];
    const az = this.pos[a * 3 + 2];
    const bx = this.pos[b * 3];
    const by = this.pos[b * 3 + 1];
    const bz = this.pos[b * 3 + 2];
    const restLen = Math.hypot(bx - ax, by - ay, bz - az);
    this.constraints.push({ a, b, restLen, stiffness, visible });
    if (visible) {
      this.visibleSegments.push([a, b]);
    }
  }

  private initConstraints(): void {
    // Diamond diagonal mesh between rings
    for (let r = 0; r < RINGS - 1; r++) {
      for (let c = 0; c < COLS; c++) {
        const curr = this.idx(r, c);
        if (r % 2 === 0) {
          this.addConstraint(curr, this.idx(r + 1, c - 1), 0.96, true);
          this.addConstraint(curr, this.idx(r + 1, c), 0.96, true);
        } else {
          this.addConstraint(curr, this.idx(r + 1, c), 0.96, true);
          this.addConstraint(curr, this.idx(r + 1, c + 1), 0.96, true);
        }
      }
    }

    // Visible bottom fringe ring + soft structural rings to keep cylindrical mouth open
    for (let r = 1; r < RINGS; r++) {
      const visible = r === RINGS - 1;
      const stiffness = r === RINGS - 1 ? 0.55 : 0.24;
      for (let c = 0; c < COLS; c++) {
        this.addConstraint(this.idx(r, c), this.idx(r, c + 1), stiffness, visible);
      }
    }

    // Subtle vertical anti-flip skip constraints (keeps net from inverting upward cleanly)
    for (let r = 0; r < RINGS - 2; r++) {
      for (let c = 0; c < COLS; c++) {
        this.addConstraint(this.idx(r, c), this.idx(r + 2, c), 0.14, false);
      }
    }
  }

  setStyle(mode: 'nylon' | 'chain'): void {
    if (mode === 'chain') {
      this.cordMat.color.set('#cfd7e0');
      this.cordMat.roughness = 0.28;
      this.cordMat.metalness = 0.88;
      this.knotMat.color.set('#dfe5ec');
      this.knotMat.roughness = 0.24;
      this.knotMat.metalness = 0.9;
    } else {
      this.cordMat.color.set('#f4f2ec');
      this.cordMat.roughness = 0.76;
      this.cordMat.metalness = 0.04;
      this.knotMat.color.set('#ece9e1');
      this.knotMat.roughness = 0.68;
      this.knotMat.metalness = 0.06;
    }
  }

  setRimTilt(tiltRadians: number): void {
    this.currentRimTiltRad = tiltRadians;
  }

  reset(): void {
    this.initNodes();
    this.syncMeshes();
  }

  /**
   * Advance Verlet cloth step inside fixed physics substep
   */
  step(dt: number, windX: number, windZ: number, timeNow: number): void {
    const dt2 = dt * dt;
    const damping = 0.992;
    const g = -PHYSICS.gravity;

    // Update top ring anchors rotated around rim hinge (X axis)
    const cosT = Math.cos(this.currentRimTiltRad);
    const sinT = Math.sin(this.currentRimTiltRad);
    for (let c = 0; c < COLS; c++) {
      const lx = this.restLocalTop[c * 3];
      const ly = this.restLocalTop[c * 3 + 1];
      const lz = this.restLocalTop[c * 3 + 2];
      // Rotation around +X tilts front (+Z) downward when tilt > 0
      const ry = ly * cosT - lz * sinT;
      const rz = ly * sinT + lz * cosT;
      const i3 = c * 3;
      this.pos[i3] = HOOP.rimHingeX + lx;
      this.pos[i3 + 1] = HOOP.rimHingeY + ry;
      this.pos[i3 + 2] = HOOP.rimHingeZ + rz;
      this.prevPos[i3] = this.pos[i3];
      this.prevPos[i3 + 1] = this.pos[i3 + 1];
      this.prevPos[i3 + 2] = this.pos[i3 + 2];
    }

    // Subtle organic air breeze
    const breezeX = windX * 2.2 + Math.sin(timeNow * 1.9) * 0.22;
    const breezeZ = windZ * 2.2 + Math.cos(timeNow * 1.4) * 0.18;

    for (let i = COLS; i < TOTAL_NODES; i++) {
      const i3 = i * 3;
      const px = this.pos[i3];
      const py = this.pos[i3 + 1];
      const pz = this.pos[i3 + 2];

      const vx = (px - this.prevPos[i3]) * damping;
      const vy = (py - this.prevPos[i3 + 1]) * damping;
      const vz = (pz - this.prevPos[i3 + 2]) * damping;

      this.prevPos[i3] = px;
      this.prevPos[i3 + 1] = py;
      this.prevPos[i3 + 2] = pz;

      this.pos[i3] = px + vx + breezeX * dt2;
      this.pos[i3 + 1] = py + vy + g * dt2;
      this.pos[i3 + 2] = pz + vz + breezeZ * dt2;
    }

    // Constraint relaxation (4 iterations)
    for (let iter = 0; iter < 4; iter++) {
      for (let k = 0; k < this.constraints.length; k++) {
        const con = this.constraints[k];
        const ia = con.a * 3;
        const ib = con.b * 3;
        const dx = this.pos[ib] - this.pos[ia];
        const dy = this.pos[ib + 1] - this.pos[ia + 1];
        const dz = this.pos[ib + 2] - this.pos[ia + 2];
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (len < 1e-6) continue;

        const diff = ((len - con.restLen) / len) * con.stiffness;
        const aPinned = con.a < COLS;
        const bPinned = con.b < COLS;

        if (aPinned && !bPinned) {
          this.pos[ib] -= dx * diff;
          this.pos[ib + 1] -= dy * diff;
          this.pos[ib + 2] -= dz * diff;
        } else if (!aPinned && bPinned) {
          this.pos[ia] += dx * diff;
          this.pos[ia + 1] += dy * diff;
          this.pos[ia + 2] += dz * diff;
        } else if (!aPinned && !bPinned) {
          const half = diff * 0.5;
          this.pos[ia] += dx * half;
          this.pos[ia + 1] += dy * half;
          this.pos[ia + 2] += dz * half;
          this.pos[ib] -= dx * half;
          this.pos[ib + 1] -= dy * half;
          this.pos[ib + 2] -= dz * half;
        }
      }
    }
  }

  /**
   * Collide basketball sphere with dynamic net nodes, whipping net outward & gently slowing ball
   */
  collideSphere(ballPos: THREE.Vector3, ballVel: THREE.Vector3, radius: number): number {
    // Quick bounding sphere pre-check around net volume
    const dxH = ballPos.x - HOOP.rimCenterX;
    const dyH = ballPos.y - (HOOP.rimCenterY - 0.21);
    const dzH = ballPos.z - HOOP.rimCenterZ;
    if (dxH * dxH + dyH * dyH + dzH * dzH > 0.42 * 0.42) return 0;

    const minDist = radius + 0.011;
    const minDist2 = minDist * minDist;
    let hits = 0;

    for (let i = COLS; i < TOTAL_NODES; i++) {
      const i3 = i * 3;
      const dx = this.pos[i3] - ballPos.x;
      const dy = this.pos[i3 + 1] - ballPos.y;
      const dz = this.pos[i3 + 2] - ballPos.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < minDist2 && d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const ny = dy / d;
        const nz = dz / d;
        const push = minDist - d;

        this.pos[i3] += nx * push;
        this.pos[i3 + 1] += ny * push;
        this.pos[i3 + 2] += nz * push;

        // Transfer slight tangential whip from ball velocity
        this.prevPos[i3] -= ballVel.x * 0.00055;
        this.prevPos[i3 + 1] -= ballVel.y * 0.00055;
        this.prevPos[i3 + 2] -= ballVel.z * 0.00055;
        hits++;
      }
    }

    if (hits > 0) {
      // Subtle realistic nylon/chain drag on ball passage
      const drag = Math.max(0.985, 1 - hits * 0.0011);
      ballVel.multiplyScalar(drag);
    }
    return hits;
  }

  /**
   * Apply explosive upward/outward ripple on Rim-Breaker shatter
   */
  impulseBurst(strength = 0.025): void {
    for (let i = COLS; i < TOTAL_NODES; i++) {
      const i3 = i * 3;
      const dx = this.pos[i3] - HOOP.rimCenterX;
      const dz = this.pos[i3 + 2] - HOOP.rimCenterZ;
      const len = Math.hypot(dx, dz) + 1e-4;
      this.prevPos[i3] -= (dx / len) * strength;
      this.prevPos[i3 + 1] -= strength * 0.6;
      this.prevPos[i3 + 2] -= (dz / len) * strength;
    }
  }

  syncMeshes(): void {
    // Update visible cord segments
    for (let s = 0; s < this.visibleSegments.length; s++) {
      const [a, b] = this.visibleSegments[s];
      const ia = a * 3;
      const ib = b * 3;

      this.tmpA.set(this.pos[ia], this.pos[ia + 1], this.pos[ia + 2]);
      this.tmpB.set(this.pos[ib], this.pos[ib + 1], this.pos[ib + 2]);

      this.tmpPos.copy(this.tmpA).add(this.tmpB).multiplyScalar(0.5);
      this.tmpDir.copy(this.tmpB).sub(this.tmpA);
      const len = this.tmpDir.length();

      if (len > 1e-5) {
        this.tmpDir.divideScalar(len);
        this.tmpQuat.setFromUnitVectors(this.upVec, this.tmpDir);
        this.tmpScale.set(1, len, 1);
      } else {
        this.tmpQuat.identity();
        this.tmpScale.set(0.001, 0.001, 0.001);
      }

      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.cordMesh.setMatrixAt(s, this.tmpMat);
    }
    this.cordMesh.instanceMatrix.needsUpdate = true;

    // Update knot beads for rings 1..5
    let kIdx = 0;
    this.tmpQuat.identity();
    this.tmpScale.set(1, 1, 1);
    for (let i = COLS; i < TOTAL_NODES; i++) {
      const i3 = i * 3;
      this.tmpPos.set(this.pos[i3], this.pos[i3 + 1], this.pos[i3 + 2]);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.knotMesh.setMatrixAt(kIdx++, this.tmpMat);
    }
    this.knotMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.cordMesh.geometry.dispose();
    this.cordMat.dispose();
    this.knotMesh.geometry.dispose();
    this.knotMat.dispose();
  }
}
