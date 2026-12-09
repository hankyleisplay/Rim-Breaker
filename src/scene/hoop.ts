import * as THREE from 'three';
import { HOOP } from '../physics/constants.ts';
import { createBackboardTexture, createCrackOverlayTexture } from '../graphics/textures.ts';
import { ShotClockDisplay } from '../graphics/ledDisplays.ts';
import { NetSim } from '../physics/netSim.ts';
import { ShatterSystem } from './shatterSystem.ts';

export class HoopAssembly {
  readonly group = new THREE.Group();
  readonly net: NetSim;
  readonly shatter: ShatterSystem;
  readonly shotClock: ShotClockDisplay;

  private readonly glassPane: THREE.Mesh;
  private readonly glassOverlay: THREE.Mesh;
  private readonly crackOverlay: THREE.Mesh;
  private readonly remnantRing: THREE.Group;
  private readonly rimPivot = new THREE.Group();
  private readonly buzzerLedMat: THREE.MeshStandardMaterial;

  private readonly texBackboard: THREE.CanvasTexture;
  private readonly texCracks: THREE.CanvasTexture;

  private rimAngleRad = 0;
  private rimAngularVel = 0;
  private buzzerTimer = 0;
  private isShattered = false;

  constructor() {
    this.group.name = 'HeroHoopAssembly';

    this.texBackboard = createBackboardTexture();
    this.texCracks = createCrackOverlayTexture();
    this.shotClock = new ShotClockDisplay();
    this.net = new NetSim();
    this.shatter = new ShatterSystem();

    // Shared materials
    const darkSteelMat = new THREE.MeshStandardMaterial({
      color: '#1b2029',
      roughness: 0.42,
      metalness: 0.72,
    });
    const anodizedAlumMat = new THREE.MeshStandardMaterial({
      color: '#c4cdd6',
      roughness: 0.24,
      metalness: 0.88,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: '#e8edf2',
      roughness: 0.1,
      metalness: 0.95,
    });
    const padMat = new THREE.MeshStandardMaterial({
      color: '#161a22',
      roughness: 0.82,
      metalness: 0.04,
    });

    // 1. Heavy Hydraulic Base & Stanchion Mast behind baseline (Z = -0.95 to -1.75)
    const basePad = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.15, 1.35), padMat);
    basePad.position.set(0, 0.575, -1.18);
    basePad.castShadow = true;
    basePad.receiveShadow = true;
    this.group.add(basePad);

    const mastLower = new THREE.Mesh(new THREE.BoxGeometry(0.32, 2.35, 0.32), darkSteelMat);
    mastLower.position.set(0, 1.25, -0.95);
    mastLower.castShadow = true;
    mastLower.receiveShadow = true;
    this.group.add(mastLower);

    // Front stanchion pad facing court
    const frontPad = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.15, 0.14), padMat);
    frontPad.position.set(0, 1.12, -0.74);
    frontPad.castShadow = true;
    frontPad.receiveShadow = true;
    this.group.add(frontPad);

    // Gold badge plate on front stanchion pad
    const badgePlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.34, 0.02),
      new THREE.MeshStandardMaterial({ color: '#E8A838', roughness: 0.32, metalness: 0.75 })
    );
    badgePlate.position.set(0, 1.48, -0.665);
    this.group.add(badgePlate);

    // Angled heavy hydraulic boom from mast top (0, 2.28, -0.95) to backboard rear carriage (0, 3.35, 1.05)
    const boomStart = new THREE.Vector3(0, 2.25, -0.95);
    const boomEnd = new THREE.Vector3(0, 3.34, 1.04);
    const boomVec = boomEnd.clone().sub(boomStart);
    const boomLen = boomVec.length();
    const boomMesh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, boomLen), darkSteelMat);
    boomMesh.position.copy(boomStart).addScaledVector(boomVec, 0.5);
    boomMesh.lookAt(boomEnd);
    boomMesh.castShadow = true;
    boomMesh.receiveShadow = true;
    this.group.add(boomMesh);

    // Boom protective bottom wrap
    const boomPad = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.28, 1.35), padMat);
    boomPad.position.set(0, 2.98, 0.35);
    boomPad.rotation.x = -Math.atan2(boomEnd.y - boomStart.y, boomEnd.z - boomStart.z);
    boomPad.castShadow = true;
    this.group.add(boomPad);

    // Dual polished chrome hydraulic cylinders underneath main boom
    for (const side of [-0.14, 0.14]) {
      const pStart = new THREE.Vector3(side, 1.32, -0.82);
      const pEnd = new THREE.Vector3(side, 2.74, 0.12);
      const pVec = pEnd.clone().sub(pStart);
      const cylOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, pVec.length() * 0.58, 12), darkSteelMat);
      cylOuter.position.copy(pStart).addScaledVector(pVec, 0.29);
      cylOuter.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pVec.clone().normalize());
      cylOuter.castShadow = true;
      this.group.add(cylOuter);

      const pistonRod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, pVec.length() * 0.56, 12), chromeMat);
      pistonRod.position.copy(pStart).addScaledVector(pVec, 0.72);
      pistonRod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pVec.clone().normalize());
      pistonRod.castShadow = true;
      this.group.add(pistonRod);
    }

    // Backboard rear H-frame & diagonal upper tension struts
    const hFrameGeo = new THREE.BoxGeometry(0.055, 0.94, 0.055);
    for (const sx of [-0.52, 0.52]) {
      const vBar = new THREE.Mesh(hFrameGeo, darkSteelMat);
      vBar.position.set(sx, HOOP.backboardCenterY, HOOP.backboardFrontZ - 0.065);
      vBar.castShadow = true;
      this.group.add(vBar);

      const strutStart = new THREE.Vector3(sx * 0.35, 3.24, 0.72);
      const strutEnd = new THREE.Vector3(sx, 3.82, HOOP.backboardFrontZ - 0.065);
      const sVec = strutEnd.clone().sub(strutStart);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, sVec.length(), 10), darkSteelMat);
      strut.position.copy(strutStart).addScaledVector(sVec, 0.5);
      strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sVec.clone().normalize());
      strut.castShadow = true;
      this.group.add(strut);
    }

    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.065, 0.06), darkSteelMat);
    crossBar.position.set(0, 3.048, HOOP.backboardFrontZ - 0.065);
    crossBar.castShadow = true;
    this.group.add(crossBar);

    // 2. Anodized Aluminum Outer Backboard Frame + Corner Gussets + Hex Bolts
    const frameThick = 0.036;
    const frameDepth = HOOP.backboardThickness;
    const frameZ = HOOP.backboardFrontZ - frameDepth * 0.5;

    const topBar = new THREE.Mesh(new THREE.BoxGeometry(HOOP.backboardWidth, frameThick, frameDepth), anodizedAlumMat);
    topBar.position.set(0, HOOP.backboardTopY - frameThick * 0.5, frameZ);
    topBar.castShadow = true;

    const botBar = new THREE.Mesh(new THREE.BoxGeometry(HOOP.backboardWidth, frameThick, frameDepth), anodizedAlumMat);
    botBar.position.set(0, HOOP.backboardBottomY + frameThick * 0.5, frameZ);
    botBar.castShadow = true;

    const leftBar = new THREE.Mesh(new THREE.BoxGeometry(frameThick, HOOP.backboardHeight, frameDepth), anodizedAlumMat);
    leftBar.position.set(-HOOP.backboardHalfWidth + frameThick * 0.5, HOOP.backboardCenterY, frameZ);
    leftBar.castShadow = true;

    const rightBar = new THREE.Mesh(new THREE.BoxGeometry(frameThick, HOOP.backboardHeight, frameDepth), anodizedAlumMat);
    rightBar.position.set(HOOP.backboardHalfWidth - frameThick * 0.5, HOOP.backboardCenterY, frameZ);
    rightBar.castShadow = true;
    this.group.add(topBar, botBar, leftBar, rightBar);

    // Bottom protective rubber padding along backboard lower edge
    const bottomPad = new THREE.Mesh(new THREE.BoxGeometry(HOOP.backboardWidth + 0.02, 0.062, 0.056), padMat);
    bottomPad.position.set(0, HOOP.backboardBottomY - 0.025, frameZ);
    bottomPad.castShadow = true;
    this.group.add(bottomPad);

    // Side corner gussets & hex bolts
    const boltGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.044, 6);
    boltGeo.rotateX(Math.PI / 2);
    const boltPositions: Array<[number, number]> = [
      [-HOOP.backboardHalfWidth + 0.02, HOOP.backboardTopY - 0.02],
      [HOOP.backboardHalfWidth - 0.02, HOOP.backboardTopY - 0.02],
      [-HOOP.backboardHalfWidth + 0.02, HOOP.backboardBottomY + 0.02],
      [HOOP.backboardHalfWidth - 0.02, HOOP.backboardBottomY + 0.02],
      [-0.08, 3.09],
      [0.08, 3.09],
      [-0.08, 3.00],
      [0.08, 3.00],
    ];
    const bolts = new THREE.InstancedMesh(boltGeo, chromeMat, boltPositions.length);
    const m4 = new THREE.Matrix4();
    boltPositions.forEach(([bx, by], i) => {
      m4.makeTranslation(bx, by, frameZ + 0.004);
      bolts.setMatrixAt(i, m4);
    });
    bolts.instanceMatrix.needsUpdate = true;
    this.group.add(bolts);

    // Perimeter LED buzzer strip around inner edge of backboard
    this.buzzerLedMat = new THREE.MeshStandardMaterial({
      color: '#3a0d0d',
      emissive: '#ff1f1f',
      emissiveIntensity: 0.12,
      roughness: 0.3,
    });
    const ledInset = 0.04;
    const ledTop = new THREE.Mesh(new THREE.BoxGeometry(HOOP.backboardWidth - ledInset * 2, 0.012, 0.014), this.buzzerLedMat);
    ledTop.position.set(0, HOOP.backboardTopY - ledInset, HOOP.backboardFrontZ - 0.005);
    const ledBot = new THREE.Mesh(new THREE.BoxGeometry(HOOP.backboardWidth - ledInset * 2, 0.012, 0.014), this.buzzerLedMat);
    ledBot.position.set(0, HOOP.backboardBottomY + ledInset, HOOP.backboardFrontZ - 0.005);
    const ledL = new THREE.Mesh(new THREE.BoxGeometry(0.012, HOOP.backboardHeight - ledInset * 2, 0.014), this.buzzerLedMat);
    ledL.position.set(-HOOP.backboardHalfWidth + ledInset, HOOP.backboardCenterY, HOOP.backboardFrontZ - 0.005);
    const ledR = new THREE.Mesh(new THREE.BoxGeometry(0.012, HOOP.backboardHeight - ledInset * 2, 0.014), this.buzzerLedMat);
    ledR.position.set(HOOP.backboardHalfWidth - ledInset, HOOP.backboardCenterY, HOOP.backboardFrontZ - 0.005);
    this.group.add(ledTop, ledBot, ledL, ledR);

    // 3. Tempered Glass Pane (NEVER castShadow so it stays crystal-clear) + Shooter's Square Overlay
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#d8eeff',
      roughness: 0.05,
      metalness: 0.02,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      transparent: true,
      opacity: 0.24,
      envMapIntensity: 2.2,
      depthWrite: false,
    });
    this.glassPane = new THREE.Mesh(
      new THREE.BoxGeometry(HOOP.backboardWidth - 0.065, HOOP.backboardHeight - 0.065, 0.016),
      glassMat
    );
    this.glassPane.position.set(0, HOOP.backboardCenterY, HOOP.backboardFrontZ - 0.014);
    this.glassPane.castShadow = false;
    this.group.add(this.glassPane);

    const overlayMat = new THREE.MeshBasicMaterial({
      map: this.texBackboard,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.glassOverlay = new THREE.Mesh(
      new THREE.PlaneGeometry(HOOP.backboardWidth, HOOP.backboardHeight),
      overlayMat
    );
    this.glassOverlay.position.set(0, HOOP.backboardCenterY, HOOP.backboardFrontZ + 0.0015);
    this.glassOverlay.castShadow = false;
    this.group.add(this.glassOverlay);

    // Spiderweb fracture overlay (hidden until shattered or heavy stress)
    const crackMat = new THREE.MeshBasicMaterial({
      map: this.texCracks,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.crackOverlay = new THREE.Mesh(
      new THREE.PlaneGeometry(HOOP.backboardWidth - 0.07, HOOP.backboardHeight - 0.07),
      crackMat
    );
    this.crackOverlay.position.set(0, HOOP.backboardCenterY, HOOP.backboardFrontZ + 0.0025);
    this.crackOverlay.visible = false;
    this.group.add(this.crackOverlay);

    // Jagged edge glass remnants clinging to frame while shattered
    this.remnantRing = this.createFrameRemnants(glassMat);
    this.remnantRing.visible = false;
    this.group.add(this.remnantRing);

    // 4. Shot Clock Unit mounted cleanly atop backboard
    const scHousing = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.36, 0.14), darkSteelMat);
    scHousing.position.set(0, HOOP.backboardTopY + 0.24, HOOP.backboardFrontZ - 0.06);
    scHousing.castShadow = true;
    this.group.add(scHousing);

    const scBracket = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.08), darkSteelMat);
    scBracket.position.set(0, HOOP.backboardTopY + 0.04, HOOP.backboardFrontZ - 0.04);
    this.group.add(scBracket);

    const scFace = new THREE.Mesh(
      new THREE.PlaneGeometry(0.62, 0.31),
      new THREE.MeshBasicMaterial({ map: this.shotClock.texture })
    );
    scFace.position.set(0, HOOP.backboardTopY + 0.24, HOOP.backboardFrontZ + 0.012);
    this.group.add(scFace);

    // 5. Spring-Loaded Breakaway Rim pivoted at (0, 3.048, 1.3664)
    const rimPlate = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.13, 0.02), darkSteelMat);
    rimPlate.position.set(0, 3.038, HOOP.backboardFrontZ + 0.01);
    rimPlate.castShadow = true;
    this.group.add(rimPlate);

    const rimOrangeMat = new THREE.MeshStandardMaterial({
      color: '#E85314',
      roughness: 0.24,
      metalness: 0.62,
    });

    this.rimPivot.position.set(HOOP.rimHingeX, HOOP.rimHingeY, HOOP.rimHingeZ);
    this.group.add(this.rimPivot);

    // Neck connecting backboard plate to rim ring
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.018, 0.16), rimOrangeMat);
    neck.position.set(0, -0.004, -0.06);
    neck.castShadow = true;
    this.rimPivot.add(neck);

    // Main steel rim torus centered at (0, 3.048, 1.595) -> local Z = 1.595 - 1.3664 = 0.2286
    const rimLocalZ = HOOP.rimCenterZ - HOOP.rimHingeZ;
    const rimGeo = new THREE.TorusGeometry(HOOP.rimCenterlineRadius, HOOP.rimTubeRadius, 18, 48);
    rimGeo.rotateX(Math.PI / 2);
    const rimTorus = new THREE.Mesh(rimGeo, rimOrangeMat);
    rimTorus.position.set(0, 0, rimLocalZ);
    rimTorus.castShadow = true;
    this.rimPivot.add(rimTorus);

    // 2 visible helical breakaway compression springs under rim neck
    for (const sx of [-0.032, 0.032]) {
      const springPts: THREE.Vector3[] = [];
      const turns = 4.5;
      const segs = 28;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const a = t * turns * Math.PI * 2;
        springPts.push(new THREE.Vector3(Math.cos(a) * 0.011, -0.018 - t * 0.048, -0.08 + Math.sin(a) * 0.011));
      }
      const helixCurve = new THREE.CatmullRomCurve3(springPts);
      const springMesh = new THREE.Mesh(new THREE.TubeGeometry(helixCurve, 24, 0.0028, 6, false), chromeMat);
      springMesh.position.x = sx;
      this.rimPivot.add(springMesh);
    }

    // 12 curved steel wire net hooks welded under rim
    const hookCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.008, 0),
      new THREE.Vector3(0, -0.024, 0.005),
      new THREE.Vector3(0, -0.019, 0.014),
    ]);
    const hookGeo = new THREE.TubeGeometry(hookCurve, 8, 0.0026, 6, false);
    for (let c = 0; c < 12; c++) {
      const theta = (c / 12) * Math.PI * 2;
      const hook = new THREE.Mesh(hookGeo, rimOrangeMat);
      hook.position.set(
        Math.cos(theta) * (HOOP.rimCenterlineRadius - 0.002),
        0,
        rimLocalZ + Math.sin(theta) * (HOOP.rimCenterlineRadius - 0.002)
      );
      hook.rotation.y = -theta + Math.PI / 2;
      this.rimPivot.add(hook);
    }

    // Net & Shatter system attached to assembly
    this.group.add(this.net.group);
    this.group.add(this.shatter.group);
  }

  private createFrameRemnants(glassMat: THREE.MeshPhysicalMaterial): THREE.Group {
    const g = new THREE.Group();
    const spikeCoords: Array<[number, number, number]> = [
      [-0.84, 3.88, -0.3],
      [-0.52, 3.91, 0.2],
      [0.48, 3.90, -0.4],
      [0.83, 3.87, 0.35],
      [-0.85, 3.22, 0.5],
      [0.85, 3.30, -0.5],
      [-0.68, 2.95, 0.2],
      [0.72, 2.95, -0.25],
    ];
    for (const [x, y, rotZ] of spikeCoords) {
      const shape = new THREE.Shape();
      shape.moveTo(-0.06, -0.04);
      shape.lineTo(0.06, -0.02);
      shape.lineTo(0.01, 0.08);
      shape.closePath();
      const geo = new THREE.ShapeGeometry(shape);
      const shard = new THREE.Mesh(geo, glassMat);
      shard.position.set(x, y, HOOP.backboardFrontZ - 0.01);
      shard.rotation.z = rotZ;
      g.add(shard);
    }
    return g;
  }

  get currentRimTiltRad(): number {
    return this.rimAngleRad;
  }

  get backboardShattered(): boolean {
    return this.isShattered;
  }

  applyRimImpulse(downwardImpulse: number): void {
    this.rimAngularVel += downwardImpulse;
  }

  flashBuzzer(duration = 1.6): void {
    this.buzzerTimer = Math.max(this.buzzerTimer, duration);
  }

  triggerBackboardShatter(impactPoint: THREE.Vector3, impactVelocity: THREE.Vector3): void {
    if (this.isShattered) return;
    this.isShattered = true;
    this.glassPane.visible = false;
    this.glassOverlay.visible = false;
    this.crackOverlay.visible = false;
    this.remnantRing.visible = true;

    this.applyRimImpulse(5.4);
    this.net.impulseBurst(0.032);
    this.shatter.triggerShatter(impactPoint, impactVelocity);
  }

  showCrackStress(show: boolean): void {
    if (!this.isShattered) {
      this.crackOverlay.visible = show;
    }
  }

  resetGlass(): void {
    this.isShattered = false;
    this.glassPane.visible = true;
    this.glassOverlay.visible = true;
    this.crackOverlay.visible = false;
    this.remnantRing.visible = false;
    this.shatter.reset();
  }

  update(dt: number, overdriveReady: boolean): void {
    // Harmonic spring solver for breakaway rim flex
    const stiffness = 148.0;
    const damping = 12.5;
    const accel = -stiffness * this.rimAngleRad - damping * this.rimAngularVel;
    this.rimAngularVel += accel * dt;
    this.rimAngleRad += this.rimAngularVel * dt;

    // Clamp realistic breakaway angle [0, 16 deg] (allow tiny negative rebound oscillation)
    const maxTilt = (16 * Math.PI) / 180;
    const minTilt = (-2.5 * Math.PI) / 180;
    if (this.rimAngleRad > maxTilt) {
      this.rimAngleRad = maxTilt;
      this.rimAngularVel = Math.min(0, this.rimAngularVel);
    } else if (this.rimAngleRad < minTilt) {
      this.rimAngleRad = minTilt;
      this.rimAngularVel = Math.max(0, this.rimAngularVel);
    }

    this.rimPivot.rotation.x = this.rimAngleRad;
    this.net.setRimTilt(this.rimAngleRad);

    // Buzzer / Overdrive perimeter LED glow
    if (this.buzzerTimer > 0) {
      this.buzzerTimer = Math.max(0, this.buzzerTimer - dt);
      this.buzzerLedMat.emissive.set('#ff1f1f');
      this.buzzerLedMat.emissiveIntensity = 3.2;
    } else if (overdriveReady) {
      this.buzzerLedMat.emissive.set('#E8A838');
      this.buzzerLedMat.emissiveIntensity = 1.65;
    } else {
      this.buzzerLedMat.emissive.set('#ff1f1f');
      this.buzzerLedMat.emissiveIntensity = 0.08;
    }

    this.shatter.update(dt);
  }

  dispose(): void {
    this.texBackboard.dispose();
    this.texCracks.dispose();
    this.shotClock.dispose();
    this.net.dispose();
    this.shatter.dispose();
  }
}
