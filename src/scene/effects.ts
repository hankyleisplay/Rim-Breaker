import * as THREE from 'three';
import { BALL, HOOP, PHYSICS } from '../physics/constants.ts';
import { applyBackboardBounce } from '../physics/ballPhysics.ts';
import { createBasketballTextures, type PBRTextureSet } from '../graphics/textures.ts';
import type { BallSkinId, PreviewLockStatus } from '../types.ts';

interface EmberParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  scale: number;
  kind: 'ember' | 'chalk' | 'spark';
}

interface ConfettiPiece {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
}

export class BallVisualAndEffects {
  readonly group = new THREE.Group();
  readonly ballMesh: THREE.Mesh;
  readonly hotspotGroup = new THREE.Group();
  readonly rackGroup = new THREE.Group();

  private readonly ballMat: THREE.MeshStandardMaterial;
  private readonly skinCache = new Map<BallSkinId, PBRTextureSet>();
  private currentDisplaySkin: BallSkinId = 'classic';
  private maxAnisotropy = 8;

  // Full-parabola trajectory prediction (48 beam segments + 28 marching beads + dual 3D reticles)
  private readonly arcBeamMesh: THREE.InstancedMesh;
  private readonly arcBeamMat: THREE.MeshBasicMaterial;
  private readonly arcBeamCount = 48;

  private readonly arcBeadsMesh: THREE.InstancedMesh;
  private readonly arcBeadsMat: THREE.MeshBasicMaterial;
  private readonly arcBeadsCount = 28;

  private readonly landingReticleGroup = new THREE.Group();
  private readonly reticleOuterMat: THREE.MeshBasicMaterial;
  private readonly reticleInnerMat: THREE.MeshBasicMaterial;

  private readonly glassReticleGroup = new THREE.Group();
  private readonly glassReticleOuterMat: THREE.MeshBasicMaterial;
  private readonly glassReticleInnerMat: THREE.MeshBasicMaterial;

  private readonly upVec = new THREE.Vector3(0, 1, 0);

  // Embers / Chalk / Rim Sparks shared InstancedMesh
  private readonly fxMesh: THREE.InstancedMesh;
  private readonly fxParticles: EmberParticle[] = [];

  // Confetti burst InstancedMesh
  private readonly confettiMesh: THREE.InstancedMesh;
  private readonly confettiPool: ConfettiPiece[] = [];

  // Court Hotspot Rings
  private readonly hotspotOuterMat: THREE.MeshBasicMaterial;
  private readonly hotspotInnerMat: THREE.MeshBasicMaterial;
  private hotspotMultiplier = 1;

  // 3-Point Contest Rack Ball Visuals (5 balls on steel frame)
  private readonly rackBalls: THREE.Mesh[] = [];

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();

  constructor(maxAnisotropy: number) {
    this.maxAnisotropy = maxAnisotropy;
    this.group.name = 'BallAndEffects';

    // 1. High-poly Basketball Mesh
    const ballGeo = new THREE.SphereGeometry(BALL.radius, 48, 36);
    const tex = this.getOrCreateSkin('classic');
    this.ballMat = new THREE.MeshStandardMaterial({
      map: tex.map,
      bumpMap: tex.bumpMap,
      bumpScale: 0.014,
      roughnessMap: tex.roughnessMap,
      roughness: 1.0,
      metalness: 0.08,
      emissive: '#ff6a1a',
      emissiveIntensity: 0.0,
      envMapIntensity: 1.15,
    });
    this.ballMesh = new THREE.Mesh(ballGeo, this.ballMat);
    this.ballMesh.castShadow = true;
    this.ballMesh.receiveShadow = true;
    this.group.add(this.ballMesh);

    // 2. Full-Parabola Trajectory Prediction Ribbon + Marching Beads + Dual 3D Reticles
    const beamGeo = new THREE.CylinderGeometry(0.011, 0.011, 1.0, 6);
    this.arcBeamMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    this.arcBeamMesh = new THREE.InstancedMesh(beamGeo, this.arcBeamMat, this.arcBeamCount);
    this.arcBeamMesh.frustumCulled = false;
    this.arcBeamMesh.visible = false;
    this.group.add(this.arcBeamMesh);

    const beadGeo = new THREE.SphereGeometry(0.028, 10, 8);
    this.arcBeadsMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    this.arcBeadsMesh = new THREE.InstancedMesh(beadGeo, this.arcBeadsMat, this.arcBeadsCount);
    this.arcBeadsMesh.frustumCulled = false;
    this.arcBeadsMesh.visible = false;
    this.group.add(this.arcBeadsMesh);

    this.reticleOuterMat = new THREE.MeshBasicMaterial({
      color: '#38E58C',
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.reticleInnerMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const rOuter = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.15, 32), this.reticleOuterMat);
    rOuter.rotation.x = -Math.PI / 2;
    const rInner = new THREE.Mesh(new THREE.RingGeometry(0.042, 0.068, 24), this.reticleInnerMat);
    rInner.rotation.x = -Math.PI / 2;
    const rDot = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 10), this.reticleInnerMat);
    this.landingReticleGroup.add(rOuter, rInner, rDot);
    this.landingReticleGroup.visible = false;
    this.group.add(this.landingReticleGroup);

    // Vertical glass contact reticle flush on backboard front face (+Z facing shooter)
    this.glassReticleOuterMat = new THREE.MeshBasicMaterial({
      color: '#38BDF8',
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.glassReticleInnerMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const gOuter = new THREE.Mesh(new THREE.RingGeometry(0.085, 0.125, 28), this.glassReticleOuterMat);
    const gInner = new THREE.Mesh(new THREE.RingGeometry(0.028, 0.048, 20), this.glassReticleInnerMat);
    const gDot = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), this.glassReticleInnerMat);
    this.glassReticleGroup.add(gOuter, gInner, gDot);
    this.glassReticleGroup.visible = false;
    this.group.add(this.glassReticleGroup);
    this.group.add(this.landingReticleGroup);

    // 3. Particle Pool (Embers / Chalk / Sparks)
    const fxGeo = new THREE.DodecahedronGeometry(0.018, 0);
    const fxMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const fxCount = 140;
    this.fxMesh = new THREE.InstancedMesh(fxGeo, fxMat, fxCount);
    this.fxMesh.frustumCulled = false;
    for (let i = 0; i < fxCount; i++) {
      this.fxParticles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.6,
        scale: 1,
        kind: 'ember',
      });
    }
    this.group.add(this.fxMesh);

    // 4. Championship Confetti Burst Pool
    const confGeo = new THREE.PlaneGeometry(0.065, 0.032);
    const confMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      side: THREE.DoubleSide,
    });
    const confCount = 160;
    this.confettiMesh = new THREE.InstancedMesh(confGeo, confMat, confCount);
    this.confettiMesh.frustumCulled = false;
    this.confettiMesh.visible = false;
    const confColors = ['#E8A838', '#F7F5F0', '#D9383A', '#3B82F6', '#10B981'];
    for (let i = 0; i < confCount; i++) {
      this.confettiPool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        life: 0,
        maxLife: 3.0,
      });
      this.confettiMesh.setColorAt(i, new THREE.Color(confColors[i % confColors.length]));
    }
    if (this.confettiMesh.instanceColor) this.confettiMesh.instanceColor.needsUpdate = true;
    this.group.add(this.confettiMesh);

    // 5. Glowing Court Hotspot Marker flush on floor (Y = 0.006)
    this.hotspotOuterMat = new THREE.MeshBasicMaterial({
      color: '#E8A838',
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.hotspotInnerMat = new THREE.MeshBasicMaterial({
      color: '#F7F5F0',
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outerRing = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.49, 40), this.hotspotOuterMat);
    outerRing.rotation.x = -Math.PI / 2;
    const innerRing = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.25, 32), this.hotspotInnerMat);
    innerRing.rotation.x = -Math.PI / 2;
    this.hotspotGroup.position.y = 0.006;
    this.hotspotGroup.add(outerRing, innerRing);
    this.group.add(this.hotspotGroup);

    // 6. Rolling Steel 3-Point Contest Ball Rack
    this.buildBallRack();
    this.rackGroup.visible = false;
    this.group.add(this.rackGroup);
  }

  private buildBallRack(): void {
    const steelMat = new THREE.MeshStandardMaterial({ color: '#1b2029', roughness: 0.38, metalness: 0.8 });
    const railLen = 1.32;
    // Two angled rails + upright legs + cross base
    for (const rz of [-0.08, 0.08]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, railLen, 8), steelMat);
      rail.rotation.z = Math.PI / 2;
      rail.position.set(0, 0.82, rz);
      rail.castShadow = true;
      this.rackGroup.add(rail);
    }
    for (const lx of [-0.55, 0.55]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.82, 8), steelMat);
      leg.position.set(lx, 0.41, 0);
      leg.castShadow = true;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.03, 0.36), steelMat);
      foot.position.set(lx, 0.015, 0);
      this.rackGroup.add(leg, foot);
    }

    const stdTex = this.getOrCreateSkin('classic');
    const moneyTex = this.getOrCreateSkin('moneyball');
    const stdMat = new THREE.MeshStandardMaterial({
      map: stdTex.map,
      bumpMap: stdTex.bumpMap,
      bumpScale: 0.012,
      roughnessMap: stdTex.roughnessMap,
      roughness: 1.0,
    });
    const moneyMat = new THREE.MeshStandardMaterial({
      map: moneyTex.map,
      bumpMap: moneyTex.bumpMap,
      bumpScale: 0.012,
      roughnessMap: moneyTex.roughnessMap,
      roughness: 1.0,
    });
    const rBallGeo = new THREE.SphereGeometry(BALL.radius, 24, 18);
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(rBallGeo, i === 4 ? moneyMat : stdMat);
      m.position.set(-0.50 + i * 0.25, 0.82 + BALL.radius * 0.9, 0);
      m.castShadow = true;
      this.rackGroup.add(m);
      this.rackBalls.push(m);
    }
  }

  private getOrCreateSkin(skin: BallSkinId): PBRTextureSet {
    let set = this.skinCache.get(skin);
    if (!set) {
      set = createBasketballTextures(skin, this.maxAnisotropy);
      this.skinCache.set(skin, set);
    }
    return set;
  }

  setBallSkin(skin: BallSkinId): void {
    if (skin === this.currentDisplaySkin) return;
    this.currentDisplaySkin = skin;
    const tex = this.getOrCreateSkin(skin);
    this.ballMat.map = tex.map;
    this.ballMat.bumpMap = tex.bumpMap;
    this.ballMat.roughnessMap = tex.roughnessMap;
    this.ballMat.needsUpdate = true;
  }

  updateHotspot(x: number, z: number, multiplier: number, visible: boolean, timeNow: number): void {
    this.hotspotGroup.visible = visible;
    if (!visible) return;
    this.hotspotGroup.position.set(x, 0.006, z);
    this.hotspotMultiplier = multiplier;
    const pulse = 1 + Math.sin(timeNow * 4.2) * 0.06;
    this.hotspotGroup.scale.set(pulse, 1, pulse);
    if (multiplier >= 2) {
      this.hotspotOuterMat.color.set('#FFB833');
      this.hotspotOuterMat.opacity = 0.88;
      this.hotspotInnerMat.color.set('#FFE49E');
    } else {
      this.hotspotOuterMat.color.set('#E8A838');
      this.hotspotOuterMat.opacity = 0.62;
      this.hotspotInnerMat.color.set('#F7F5F0');
    }
  }

  updateRack(visible: boolean, shooterX: number, shooterZ: number, currentBallIndex: number): void {
    this.rackGroup.visible = visible;
    if (!visible) return;
    // Place rack neatly off shooter's right hand angled toward hoop
    const toHoop = new THREE.Vector3(HOOP.rimCenterX - shooterX, 0, HOOP.rimCenterZ - shooterZ).normalize();
    const right = new THREE.Vector3(-toHoop.z, 0, toHoop.x);
    this.rackGroup.position.set(shooterX + right.x * 0.85, 0, shooterZ + right.z * 0.85);
    this.rackGroup.lookAt(HOOP.rimCenterX, 0, HOOP.rimCenterZ);

    for (let i = 0; i < this.rackBalls.length; i++) {
      this.rackBalls[i].visible = i >= currentBallIndex;
    }
  }

  updateTrajectoryPreview(
    visible: boolean,
    startPos: THREE.Vector3,
    vel: THREE.Vector3,
    spinVec: THREE.Vector3,
    windX: number,
    windZ: number,
    isSweetSpot: boolean,
    timeNow: number
  ): PreviewLockStatus {
    this.arcBeamMesh.visible = visible;
    this.arcBeadsMesh.visible = visible;
    this.landingReticleGroup.visible = visible;
    if (!visible) {
      this.glassReticleGroup.visible = false;
      return 'swish';
    }

    // Simulate full shot trajectory at 1/120s matching BallPhysics stepSub + applyBackboardBounce
    const dtSim = 1 / 120;
    const maxSteps = 320;
    const p = startPos.clone();
    const v = vel.clone();
    const s = spinVec.clone();
    const cross = new THREE.Vector3();
    const bbNormal = new THREE.Vector3(0, 0, 1);
    const tracePts: THREE.Vector3[] = [p.clone()];

    let landedOnRimPlane = false;
    let landX: number = HOOP.rimCenterX;
    let landY: number = HOOP.rimCenterY;
    let landZ: number = HOOP.rimCenterZ;
    let bouncedBoard = false;
    let boardHitPos: THREE.Vector3 | null = null;

    const bbFaceZ = HOOP.backboardFrontZ + BALL.radius;

    for (let step = 0; step < maxSteps; step++) {
      const prevX = p.x;
      const prevY = p.y;
      const prevZ = p.z;

      const relVx = v.x - windX;
      const relVy = v.y;
      const relVz = v.z - windZ;
      const speed = Math.hypot(relVx, relVy, relVz);
      const drag = BALL.airDragCoeff * speed;
      cross.crossVectors(s, v).multiplyScalar(BALL.magnusCoeff);

      v.x += (-drag * relVx + cross.x) * dtSim;
      v.y += (-PHYSICS.gravity - drag * relVy + cross.y) * dtSim;
      v.z += (-drag * relVz + cross.z) * dtSim;
      s.multiplyScalar(1 - 0.14 * dtSim);
      p.addScaledVector(v, dtSim);

      // Exact shared backboard collision + bounce math
      if (
        !bouncedBoard &&
        v.z < 0 &&
        prevZ >= bbFaceZ &&
        p.z <= bbFaceZ &&
        Math.abs(p.x) <= HOOP.backboardHalfWidth + BALL.radius * 0.5 &&
        p.y >= HOOP.backboardBottomY - BALL.radius * 0.5 &&
        p.y <= HOOP.backboardTopY + BALL.radius * 0.5
      ) {
        const frac = (prevZ - bbFaceZ) / Math.max(1e-6, prevZ - p.z);
        const hx = prevX + (p.x - prevX) * frac;
        const hy = prevY + (p.y - prevY) * frac;
        p.set(hx, hy, bbFaceZ);
        applyBackboardBounce(v, s, bbNormal);
        bouncedBoard = true;
        boardHitPos = p.clone();
        tracePts.push(p.clone());
        continue;
      }

      if (step % 2 === 1) {
        tracePts.push(p.clone());
      }

      if (v.y < 0 && prevY >= HOOP.rimCenterY && p.y <= HOOP.rimCenterY) {
        const frac = (prevY - HOOP.rimCenterY) / Math.max(1e-6, prevY - p.y);
        landX = prevX + (p.x - prevX) * frac;
        landZ = prevZ + (p.z - prevZ) * frac;
        landY = HOOP.rimCenterY;
        tracePts.push(new THREE.Vector3(landX, landY, landZ));
        landedOnRimPlane = true;
        break;
      }

      if (p.y < 0.25) {
        landX = p.x;
        landY = p.y;
        landZ = p.z;
        tracePts.push(p.clone());
        break;
      }
    }

    if (!landedOnRimPlane && boardHitPos) {
      landX = boardHitPos.x;
      landY = boardHitPos.y;
      landZ = boardHitPos.z;
    }

    // Evaluate rim landing error for live color & lock feedback
    const rimErr = landedOnRimPlane
      ? Math.hypot(landX - HOOP.rimCenterX, landZ - HOOP.rimCenterZ)
      : 9.9;

    let lockStatus: PreviewLockStatus = 'miss';
    let mainHex = '#F87171';
    if (bouncedBoard && rimErr <= 0.165) {
      lockStatus = 'bank';
      mainHex = isSweetSpot ? '#7DD3FC' : '#38BDF8';
    } else if (!bouncedBoard && rimErr <= 0.135) {
      lockStatus = 'swish';
      mainHex = isSweetSpot ? '#FFD166' : '#38E58C';
    } else if (rimErr <= 0.275) {
      lockStatus = 'rim';
      mainHex = '#F5A623';
    }

    // Helper to sample uniformly along polyline tracePts
    const sampleTrace = (u: number, out: THREE.Vector3): THREE.Vector3 => {
      const clamped = Math.max(0, Math.min(1, u));
      const fIdx = clamped * (tracePts.length - 1);
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(tracePts.length - 1, i0 + 1);
      const a = fIdx - i0;
      return out.copy(tracePts[i0]).lerp(tracePts[i1], a);
    };

    // 1. Update continuous trajectory beam segments
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const dir = new THREE.Vector3();

    for (let i = 0; i < this.arcBeamCount; i++) {
      const u0 = i / this.arcBeamCount;
      const u1 = (i + 1) / this.arcBeamCount;
      sampleTrace(u0, pA);
      sampleTrace(u1, pB);
      mid.copy(pA).add(pB).multiplyScalar(0.5);
      dir.copy(pB).sub(pA);
      const len = dir.length();
      if (len > 1e-4) {
        dir.divideScalar(len);
        this.tmpQuat.setFromUnitVectors(this.upVec, dir);
        this.tmpScale.set(1, len * 1.03, 1);
      } else {
        this.tmpQuat.identity();
        this.tmpScale.set(0.001, 0.001, 0.001);
      }
      this.tmpMat.compose(mid, this.tmpQuat, this.tmpScale);
      this.arcBeamMesh.setMatrixAt(i, this.tmpMat);

      const brightness = 0.65 + (1 - Math.abs(u0 - 0.5)) * 0.45;
      this.tmpColor.set(mainHex).multiplyScalar(brightness);
      this.arcBeamMesh.setColorAt(i, this.tmpColor);
    }
    this.arcBeamMesh.instanceMatrix.needsUpdate = true;
    if (this.arcBeamMesh.instanceColor) this.arcBeamMesh.instanceColor.needsUpdate = true;

    // 2. Update 28 animated marching beads
    const marchPhase = (timeNow * 1.35) % 1;
    this.tmpQuat.identity();
    for (let i = 0; i < this.arcBeadsCount; i++) {
      const u = (i + marchPhase) / this.arcBeadsCount;
      sampleTrace(u, pA);
      const pulse = 0.72 + Math.sin(u * Math.PI) * 0.52;
      this.tmpScale.set(pulse, pulse, pulse);
      this.tmpMat.compose(pA, this.tmpQuat, this.tmpScale);
      this.arcBeadsMesh.setMatrixAt(i, this.tmpMat);
      this.tmpColor.set(mainHex).multiplyScalar(1.15);
      this.arcBeadsMesh.setColorAt(i, this.tmpColor);
    }
    this.arcBeadsMesh.instanceMatrix.needsUpdate = true;
    if (this.arcBeadsMesh.instanceColor) this.arcBeadsMesh.instanceColor.needsUpdate = true;

    // 3. Position 3D landing target reticle at predicted rim crossing
    this.landingReticleGroup.position.set(landX, landY + 0.015, landZ);
    const isLocked = lockStatus === 'swish' || lockStatus === 'bank';
    const rPulse = isLocked ? 1.0 + Math.sin(timeNow * 8.0) * 0.1 : 1.0;
    this.landingReticleGroup.scale.set(rPulse, 1, rPulse);
    this.reticleOuterMat.color.set(mainHex);
    this.reticleInnerMat.color.set(isLocked ? '#FFFFFF' : mainHex);

    // 4. Position vertical glass contact reticle whenever trajectory strikes the tempered glass
    if (boardHitPos) {
      this.glassReticleGroup.visible = true;
      this.glassReticleGroup.position.set(
        boardHitPos.x,
        boardHitPos.y,
        HOOP.backboardFrontZ + 0.016
      );
      const gPulse = lockStatus === 'bank' ? 1.0 + Math.sin(timeNow * 9.0) * 0.12 : 1.0;
      this.glassReticleGroup.scale.set(gPulse, gPulse, 1);
      this.glassReticleOuterMat.color.set(mainHex);
      this.glassReticleInnerMat.color.set(lockStatus === 'bank' ? '#FFFFFF' : mainHex);
    } else {
      this.glassReticleGroup.visible = false;
    }

    return lockStatus;
  }

  private spawnFxParticle(
    kind: 'ember' | 'chalk' | 'spark',
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    scale: number,
    maxLife: number
  ): void {
    for (let i = 0; i < this.fxParticles.length; i++) {
      const p = this.fxParticles[i];
      if (!p.active) {
        p.active = true;
        p.kind = kind;
        p.pos.copy(pos);
        p.vel.copy(vel);
        p.scale = scale;
        p.life = 0;
        p.maxLife = maxLife;
        return;
      }
    }
  }

  spawnChalkPuff(pos: THREE.Vector3): void {
    const v = new THREE.Vector3();
    for (let i = 0; i < 16; i++) {
      v.set((Math.random() - 0.5) * 1.4, 0.35 + Math.random() * 1.0, (Math.random() - 0.5) * 1.4);
      this.spawnFxParticle('chalk', pos, v, 0.9 + Math.random() * 0.9, 0.45 + Math.random() * 0.3);
    }
  }

  spawnRimSparks(pos: THREE.Vector3, count = 24): void {
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.set((Math.random() - 0.5) * 4.5, 1.2 + Math.random() * 3.8, (Math.random() - 0.5) * 4.5);
      this.spawnFxParticle('spark', pos, v, 0.7 + Math.random() * 0.8, 0.35 + Math.random() * 0.35);
    }
  }

  spawnEmberTrail(pos: THREE.Vector3, ballVel: THREE.Vector3, isOverdrive: boolean): void {
    const v = new THREE.Vector3(
      -ballVel.x * 0.08 + (Math.random() - 0.5) * 0.7,
      0.35 + Math.random() * 0.7,
      -ballVel.z * 0.08 + (Math.random() - 0.5) * 0.7
    );
    const offset = pos.clone().add(
      new THREE.Vector3((Math.random() - 0.5) * 0.14, (Math.random() - 0.5) * 0.14, (Math.random() - 0.5) * 0.14)
    );
    this.spawnFxParticle('ember', offset, v, isOverdrive ? 1.55 : 1.05, 0.32 + Math.random() * 0.22);
  }

  triggerConfetti(origin: THREE.Vector3): void {
    this.confettiMesh.visible = true;
    for (let i = 0; i < this.confettiPool.length; i++) {
      const c = this.confettiPool[i];
      c.active = true;
      c.life = 0;
      c.maxLife = 2.6 + Math.random() * 1.4;
      c.pos.set(
        origin.x + (Math.random() - 0.5) * 2.4,
        origin.y + Math.random() * 1.2,
        origin.z + (Math.random() - 0.5) * 2.4
      );
      c.vel.set((Math.random() - 0.5) * 6.5, 2.5 + Math.random() * 5.2, (Math.random() - 0.5) * 6.5);
      c.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      c.rotVel.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
    }
  }

  update(dt: number, isHot: boolean, overdriveReady: boolean): void {
    // Ball thermal glow when hot / Overdrive ready
    const targetEmissive = overdriveReady ? 0.58 : isHot ? 0.28 : 0.0;
    this.ballMat.emissive.set(overdriveReady ? '#ff9d2e' : '#ff5518');
    this.ballMat.emissiveIntensity += (targetEmissive - this.ballMat.emissiveIntensity) * Math.min(1, dt * 8);

    // Update FX particle pool
    this.tmpQuat.identity();
    for (let i = 0; i < this.fxParticles.length; i++) {
      const p = this.fxParticles[i];
      if (!p.active) {
        this.tmpScale.set(0, 0, 0);
        this.tmpMat.compose(p.pos, this.tmpQuat, this.tmpScale);
        this.fxMesh.setMatrixAt(i, this.tmpMat);
        continue;
      }

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.tmpScale.set(0, 0, 0);
        this.tmpMat.compose(p.pos, this.tmpQuat, this.tmpScale);
        this.fxMesh.setMatrixAt(i, this.tmpMat);
        continue;
      }

      if (p.kind === 'spark') {
        p.vel.y -= PHYSICS.gravity * 0.9 * dt;
      } else if (p.kind === 'ember') {
        p.vel.y += 1.2 * dt;
      } else {
        p.vel.multiplyScalar(1 - 3.2 * dt);
      }
      p.pos.addScaledVector(p.vel, dt);

      const t = 1 - p.life / p.maxLife;
      const sc = p.scale * t;
      this.tmpScale.set(sc, sc, sc);
      this.tmpMat.compose(p.pos, this.tmpQuat, this.tmpScale);
      this.fxMesh.setMatrixAt(i, this.tmpMat);

      if (p.kind === 'chalk') {
        this.tmpColor.set('#f2eee8').multiplyScalar(t * 0.7);
      } else if (p.kind === 'spark') {
        this.tmpColor.set('#ffcf56').multiplyScalar(1.8 * t);
      } else {
        this.tmpColor.set(t > 0.5 ? '#ffb732' : '#ff4d1a').multiplyScalar(1.5 * t);
      }
      this.fxMesh.setColorAt(i, this.tmpColor);
    }
    this.fxMesh.instanceMatrix.needsUpdate = true;
    if (this.fxMesh.instanceColor) this.fxMesh.instanceColor.needsUpdate = true;

    // Update Confetti
    if (this.confettiMesh.visible) {
      let anyConfetti = false;
      this.tmpScale.set(1, 1, 1);
      for (let i = 0; i < this.confettiPool.length; i++) {
        const c = this.confettiPool[i];
        if (!c.active) {
          this.tmpScale.set(0, 0, 0);
          this.tmpMat.compose(c.pos, this.tmpQuat, this.tmpScale);
          this.confettiMesh.setMatrixAt(i, this.tmpMat);
          continue;
        }
        c.life += dt;
        if (c.life >= c.maxLife) {
          c.active = false;
          continue;
        }
        anyConfetti = true;
        c.vel.y -= 3.6 * dt;
        c.vel.x += Math.sin(c.life * 6 + i) * 0.8 * dt;
        c.vel.multiplyScalar(1 - 1.1 * dt);
        c.pos.addScaledVector(c.vel, dt);
        if (c.pos.y < 0.02) {
          c.pos.y = 0.02;
          c.vel.set(0, 0, 0);
          c.rotVel.set(0, 0, 0);
        }
        c.rot.x += c.rotVel.x * dt;
        c.rot.y += c.rotVel.y * dt;
        c.rot.z += c.rotVel.z * dt;
        this.tmpQuat.setFromEuler(c.rot);
        this.tmpScale.set(1, 1, 1);
        this.tmpMat.compose(c.pos, this.tmpQuat, this.tmpScale);
        this.confettiMesh.setMatrixAt(i, this.tmpMat);
      }
      this.confettiMesh.instanceMatrix.needsUpdate = true;
      if (!anyConfetti) {
        this.confettiMesh.visible = false;
      }
    }
    void this.hotspotMultiplier;
  }

  dispose(): void {
    for (const set of this.skinCache.values()) set.dispose();
    this.skinCache.clear();
    this.ballMesh.geometry.dispose();
    this.ballMat.dispose();
    this.arcBeamMesh.geometry.dispose();
    this.arcBeamMat.dispose();
    this.arcBeadsMesh.geometry.dispose();
    this.arcBeadsMat.dispose();
    this.landingReticleGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    this.reticleOuterMat.dispose();
    this.reticleInnerMat.dispose();
    this.glassReticleGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    this.glassReticleOuterMat.dispose();
    this.glassReticleInnerMat.dispose();
    this.fxMesh.geometry.dispose();
    (this.fxMesh.material as THREE.Material).dispose();
    this.confettiMesh.geometry.dispose();
    (this.confettiMesh.material as THREE.Material).dispose();
    this.hotspotOuterMat.dispose();
    this.hotspotInnerMat.dispose();
  }
}
