import * as THREE from 'three';
import { createJerseyTextures, createShortsTexture } from '../graphics/playerTextures.ts';
import type { PlayerRole, TeamId } from '../types.ts';

export type PlayerHairStyle = 'fade' | 'headband' | 'braids' | 'curly';

export type PlayerAnimState =
  | 'idle'
  | 'run'
  | 'dribble'
  | 'defense'
  | 'gather'
  | 'jumpshot'
  | 'dunk'
  | 'block'
  | 'pass'
  | 'celebrate';

export interface PlayerAppearance {
  id: string;
  name: string;
  team: TeamId;
  role: PlayerRole;
  jerseyNumber: number;
  heightMeters: number; // e.g. 1.88 PG, 1.98 Wing, 2.08 Big
  skinColor: string;
  hairColor: string;
  hairStyle: PlayerHairStyle;
  armSleeveLeft?: boolean;
  armSleeveRight?: boolean;
  legSleeve?: boolean;
  sneakerPrimary: string;
  sneakerAccent: string;
}

export interface PlayerAnimInput {
  state: PlayerAnimState;
  moveSpeed: number; // 0..7.5 m/s
  chargeProgress: number; // 0..1.12 during jumpshot/dunk charge
  actionTimer: number; // time since follow-through / pass / block started
  hasBall: boolean;
  dribbleHand?: 1 | -1; // 1 = right, -1 = left
  isUserControlled: boolean;
  staminaPct: number; // 0..100
  isOpenTeammate?: boolean;
  isPrimaryDefender?: boolean;
  showOverheadBadge?: boolean;
  overheadLabel?: string;
}

export interface AnimStepResult {
  didDribbleBounce: boolean;
  dribbleBounceProgress: number; // 0 = top in hand, 1 = on floor
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.min(1, t);
}

/**
 * High-detail articulated 3D basketball athlete with hierarchical skeletal rig,
 * breathable woven mesh jersey textures, multi-part high-top sneakers, and procedural animations.
 */
export class PlayerModel {
  readonly group = new THREE.Group();
  readonly appearance: PlayerAppearance;

  // Hierarchical skeletal pivots
  private readonly pelvis = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly headGroup = new THREE.Group();

  private readonly shoulderL = new THREE.Group();
  private readonly elbowL = new THREE.Group();
  private readonly handL = new THREE.Group();

  private readonly shoulderR = new THREE.Group();
  private readonly elbowR = new THREE.Group();
  private readonly handR = new THREE.Group();

  private readonly hipL = new THREE.Group();
  private readonly kneeL = new THREE.Group();
  private readonly ankleL = new THREE.Group();

  private readonly hipR = new THREE.Group();
  private readonly kneeR = new THREE.Group();
  private readonly ankleR = new THREE.Group();

  // Floor ring & diegetic indicators
  private readonly floorRingGroup = new THREE.Group();
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly chevronMesh: THREE.Mesh;
  private readonly badgeSprite: THREE.Sprite;
  private readonly badgeCanvas: HTMLCanvasElement;
  private readonly badgeCtx: CanvasRenderingContext2D;
  private readonly badgeTex: THREE.CanvasTexture;
  private lastBadgeKey = '';

  // Animation timers
  private walkPhase = 0;
  private dribblePhase = 0;
  private lastBounceHalf = 0;
  private currentHeightOffset = 0;
  private readonly scaleFactor: number;

  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();

  constructor(appearance: PlayerAppearance, maxAnisotropy: number) {
    this.appearance = appearance;
    this.scaleFactor = appearance.heightMeters / 1.96;
    this.group.name = `Player_${appearance.team}_${appearance.jerseyNumber}`;

    const isHome = appearance.team === 'home';
    const accentColor = isHome ? '#E8A838' : '#C8282B';
    const sleeveColor = isHome ? '#181c24' : '#ece8e0';

    const jerseyTex = createJerseyTextures(appearance.team, appearance.jerseyNumber, maxAnisotropy);
    const shortsTex = createShortsTexture(appearance.team, maxAnisotropy);

    const skinMat = new THREE.MeshStandardMaterial({
      color: appearance.skinColor,
      roughness: 0.62,
      metalness: 0.04,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: appearance.hairColor,
      roughness: 0.88,
      metalness: 0.02,
    });
    const jerseyMat = new THREE.MeshStandardMaterial({
      map: jerseyTex.map,
      bumpMap: jerseyTex.bumpMap,
      bumpScale: 0.004,
      roughness: 0.78,
      metalness: 0.04,
    });
    const shortsMat = new THREE.MeshStandardMaterial({
      map: shortsTex,
      roughness: 0.8,
      metalness: 0.03,
    });
    const sleeveMat = new THREE.MeshStandardMaterial({
      color: sleeveColor,
      roughness: 0.72,
      metalness: 0.06,
    });
    const sockMat = new THREE.MeshStandardMaterial({
      color: isHome ? '#f4f1ea' : '#181c24',
      roughness: 0.85,
    });
    const shoeMainMat = new THREE.MeshStandardMaterial({
      color: appearance.sneakerPrimary,
      roughness: 0.36,
      metalness: 0.14,
    });
    const shoeSoleMat = new THREE.MeshStandardMaterial({
      color: '#eae6de',
      roughness: 0.7,
    });
    const shoeAccentMat = new THREE.MeshStandardMaterial({
      color: appearance.sneakerAccent,
      roughness: 0.32,
      metalness: 0.22,
    });

    // Scale entire athlete rig proportionally to real height
    const rigRoot = new THREE.Group();
    rigRoot.scale.setScalar(this.scaleFactor);
    this.group.add(rigRoot);

    // 1. Pelvis / Shorts hip base (at y = 0.99m when standing)
    this.pelvis.position.set(0, 0.99, 0);
    rigRoot.add(this.pelvis);

    const pelvisGeo = new THREE.CylinderGeometry(0.165, 0.178, 0.24, 16);
    pelvisGeo.rotateY(Math.PI);
    const pelvisMesh = new THREE.Mesh(pelvisGeo, shortsMat);
    pelvisMesh.position.y = -0.02;
    pelvisMesh.castShadow = true;
    pelvisMesh.receiveShadow = true;
    this.pelvis.add(pelvisMesh);

    // 2. Sculpted Athletic Torso (Jersey)
    this.torso.position.set(0, 0.10, 0);
    this.pelvis.add(this.torso);

    const torsoGeo = new THREE.CylinderGeometry(0.188, 0.146, 0.50, 20, 1, false);
    torsoGeo.rotateY(Math.PI); // aligns front wordmark to +Z and wrapped back number to -Z
    torsoGeo.scale(1.06, 1.0, 0.72);
    const torsoMesh = new THREE.Mesh(torsoGeo, jerseyMat);
    torsoMesh.position.y = 0.25;
    torsoMesh.castShadow = true;
    torsoMesh.receiveShadow = true;
    this.torso.add(torsoMesh);

    // Subtle trapezius/collarbone slope blending neck cleanly into deltoids
    const shoulderBridge = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.23, 6, 12), skinMat);
    shoulderBridge.rotation.z = Math.PI / 2;
    shoulderBridge.scale.set(0.78, 1.0, 0.94);
    shoulderBridge.position.set(0, 0.48, 0);
    this.torso.add(shoulderBridge);

    // Jersey shoulder strap trim bands
    for (const side of [-1, 1]) {
      const strap = new THREE.Mesh(
        new THREE.BoxGeometry(0.056, 0.024, 0.14),
        new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.7 })
      );
      strap.position.set(side * 0.125, 0.502, 0);
      this.torso.add(strap);
    }

    // 3. Neck, Sculpted Head, Hair & Facial Silhouette
    this.headGroup.position.set(0, 0.535, 0.01);
    this.torso.add(this.headGroup);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.062, 0.10, 12), skinMat);
    neck.position.y = 0.025;
    this.headGroup.add(neck);

    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 14), skinMat);
    skull.scale.set(0.92, 1.08, 1.0);
    skull.position.set(0, 0.148, 0);
    skull.castShadow = true;
    skull.receiveShadow = true;
    this.headGroup.add(skull);

    // Ears
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), skinMat);
      ear.scale.set(0.55, 1.0, 0.8);
      ear.position.set(side * 0.102, 0.145, -0.01);
      this.headGroup.add(ear);
    }

    // Subtle nose & brow ridge facing +Z so head direction is unmistakable
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.038, 0.03), skinMat);
    nose.position.set(0, 0.145, 0.108);
    this.headGroup.add(nose);

    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.02), hairMat);
    brow.position.set(0, 0.175, 0.098);
    this.headGroup.add(brow);

    // Hairstyles
    if (appearance.hairStyle === 'fade') {
      const hair = new THREE.Mesh(new THREE.SphereGeometry(0.113, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.54), hairMat);
      hair.scale.set(0.92, 1.05, 1.0);
      hair.position.set(0, 0.165, -0.008);
      this.headGroup.add(hair);
    } else if (appearance.hairStyle === 'headband') {
      const hair = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat);
      hair.scale.set(0.93, 1.06, 1.01);
      hair.position.set(0, 0.168, -0.008);
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.105, 0.016, 8, 20),
        new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.78 })
      );
      band.rotation.x = Math.PI / 2;
      band.position.set(0, 0.20, 0.0);
      this.headGroup.add(hair, band);
    } else if (appearance.hairStyle === 'curly') {
      const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(0.122, 1), hairMat);
      puff.scale.set(0.95, 0.78, 1.02);
      puff.position.set(0, 0.23, -0.012);
      puff.castShadow = true;
      this.headGroup.add(puff);
    } else {
      // braids
      const top = new THREE.Mesh(new THREE.SphereGeometry(0.112, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), hairMat);
      top.position.set(0, 0.166, -0.01);
      this.headGroup.add(top);
      for (let i = -2; i <= 2; i++) {
        const braid = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.12, 4, 6), hairMat);
        braid.position.set(i * 0.032, 0.12, -0.10);
        braid.rotation.x = 0.28;
        this.headGroup.add(braid);
      }
    }

    // 4. Arms (Shoulder -> Upper Arm -> Elbow -> Forearm -> Hand)
    const buildArm = (
      shoulderGroup: THREE.Group,
      elbowGroup: THREE.Group,
      handGroup: THREE.Group,
      side: -1 | 1,
      hasSleeve: boolean
    ) => {
      shoulderGroup.position.set(side * 0.215, 0.445, 0);
      this.torso.add(shoulderGroup);

      const deltoid = new THREE.Mesh(new THREE.SphereGeometry(0.056, 10, 8), skinMat);
      shoulderGroup.add(deltoid);

      const upperArm = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.044, 0.21, 5, 10),
        hasSleeve ? sleeveMat : skinMat
      );
      upperArm.position.set(0, -0.145, 0);
      upperArm.castShadow = true;
      shoulderGroup.add(upperArm);

      elbowGroup.position.set(0, -0.28, 0);
      shoulderGroup.add(elbowGroup);

      const forearm = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.037, 0.20, 5, 10),
        hasSleeve ? sleeveMat : skinMat
      );
      forearm.position.set(0, -0.135, 0);
      forearm.castShadow = true;
      elbowGroup.add(forearm);

      handGroup.position.set(0, -0.265, 0);
      elbowGroup.add(handGroup);

      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.084, 0.032), skinMat);
      palm.position.set(0, -0.02, 0);
      handGroup.add(palm);

      // Subtle wristband accent
      const wrist = new THREE.Mesh(
        new THREE.CylinderGeometry(0.038, 0.038, 0.032, 10),
        new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.72 })
      );
      wrist.position.set(0, 0.035, 0);
      handGroup.add(wrist);
    };

    buildArm(this.shoulderL, this.elbowL, this.handL, 1, Boolean(appearance.armSleeveLeft));
    buildArm(this.shoulderR, this.elbowR, this.handR, -1, Boolean(appearance.armSleeveRight));

    // 5. Legs (Hip -> Shorts Thigh -> Knee -> Calf/Sock -> High-Top Sneaker)
    const buildLeg = (
      hipGroup: THREE.Group,
      kneeGroup: THREE.Group,
      ankleGroup: THREE.Group,
      side: -1 | 1,
      hasLegSleeve: boolean
    ) => {
      hipGroup.position.set(side * 0.105, -0.06, 0);
      this.pelvis.add(hipGroup);

      // Athletic shorts leg cuff
      const shortsLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.095, 0.26, 14), shortsMat);
      shortsLeg.position.set(0, -0.12, 0);
      shortsLeg.castShadow = true;
      hipGroup.add(shortsLeg);

      const thigh = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.068, 0.22, 5, 10),
        hasLegSleeve ? sleeveMat : skinMat
      );
      thigh.position.set(0, -0.26, 0);
      thigh.castShadow = true;
      hipGroup.add(thigh);

      kneeGroup.position.set(0, -0.44, 0);
      hipGroup.add(kneeGroup);

      const calf = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.052, 0.28, 5, 10),
        hasLegSleeve ? sleeveMat : skinMat
      );
      calf.position.set(0, -0.175, 0);
      calf.castShadow = true;
      kneeGroup.add(calf);

      // Crew athletic sock
      const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.049, 0.043, 0.16, 12), sockMat);
      sock.position.set(0, -0.33, 0);
      kneeGroup.add(sock);

      ankleGroup.position.set(0, -0.42, 0);
      kneeGroup.add(ankleGroup);

      // Multi-part High-Top Basketball Sneaker (grounded at y = -0.07 -> total standing height = 0.99 - 0.06 - 0.44 - 0.42 - 0.07 = 0.00!)
      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.028, 0.265), shoeSoleMat);
      sole.position.set(0, -0.056, 0.055);
      sole.receiveShadow = true;
      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.094, 0.058, 0.225), shoeMainMat);
      upper.position.set(0, -0.02, 0.04);
      upper.castShadow = true;
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.05, 0.055, 12), shoeAccentMat);
      collar.position.set(0, 0.015, -0.01);
      const toeCap = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.036, 0.06), shoeAccentMat);
      toeCap.position.set(0, -0.032, 0.15);
      ankleGroup.add(sole, upper, collar, toeCap);
    };

    buildLeg(this.hipL, this.kneeL, this.ankleL, 1, Boolean(appearance.legSleeve));
    buildLeg(this.hipR, this.kneeR, this.ankleR, -1, false);

    // 6. Diegetic On-Court Floor Ring & Facing Chevron
    this.ringMat = new THREE.MeshBasicMaterial({
      color: isHome ? '#E8A838' : '#D9383A',
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringGeo = new THREE.RingGeometry(0.42, 0.49, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMesh = new THREE.Mesh(ringGeo, this.ringMat);
    this.floorRingGroup.add(ringMesh);

    const chevShape = new THREE.Shape();
    chevShape.moveTo(0, 0.14);
    chevShape.lineTo(-0.11, -0.05);
    chevShape.lineTo(0.11, -0.05);
    chevShape.closePath();
    const chevGeo = new THREE.ShapeGeometry(chevShape);
    chevGeo.rotateX(-Math.PI / 2);
    chevGeo.rotateY(Math.PI);
    this.chevronMesh = new THREE.Mesh(chevGeo, this.ringMat);
    this.chevronMesh.position.set(0, 0.002, 0.56);
    this.floorRingGroup.add(this.chevronMesh);

    this.floorRingGroup.position.y = 0.012;
    this.group.add(this.floorRingGroup);

    // Grounded contact shadow disc keeps players anchored even in balanced quality mode
    const shadowDiscGeo = new THREE.CircleGeometry(0.36, 20);
    shadowDiscGeo.rotateX(-Math.PI / 2);
    const shadowDiscMat = new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const shadowDisc = new THREE.Mesh(shadowDiscGeo, shadowDiscMat);
    shadowDisc.position.y = 0.008;
    shadowDisc.name = 'ContactShadow';
    this.group.add(shadowDisc);

    // 7. Floating Canvas Sprite Overhead Tag ([E] #7 / OPEN!)
    this.badgeCanvas = document.createElement('canvas');
    this.badgeCanvas.width = 160;
    this.badgeCanvas.height = 56;
    this.badgeCtx = this.badgeCanvas.getContext('2d')!;
    this.badgeTex = new THREE.CanvasTexture(this.badgeCanvas);
    this.badgeTex.colorSpace = THREE.SRGBColorSpace;
    const spriteMat = new THREE.SpriteMaterial({ map: this.badgeTex, transparent: true, depthTest: false });
    this.badgeSprite = new THREE.Sprite(spriteMat);
    this.badgeSprite.position.set(0, appearance.heightMeters + 0.36, 0);
    this.badgeSprite.scale.set(0.86, 0.3, 1);
    this.badgeSprite.visible = false;
    this.group.add(this.badgeSprite);
  }

  private drawOverheadBadge(label: string, colorHex: string): void {
    const key = `${label}|${colorHex}`;
    if (key === this.lastBadgeKey) return;
    this.lastBadgeKey = key;

    const { badgeCtx: ctx, badgeCanvas: c } = this;
    ctx.clearRect(0, 0, c.width, c.height);

    ctx.fillStyle = 'rgba(10, 13, 20, 0.86)';
    ctx.strokeStyle = colorHex;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(8, 8, c.width - 16, c.height - 16, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#F7F5F0';
    ctx.font = '900 22px "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, c.width / 2, c.height / 2 + 1);
    this.badgeTex.needsUpdate = true;
  }

  updateAnimation(dt: number, input: PlayerAnimInput): AnimStepResult {
    const k = Math.min(1, dt * 14);
    let didDribbleBounce = false;
    let dribbleBounceProgress = 0;

    // Update diegetic floor ring visibility & style
    if (input.isUserControlled) {
      this.floorRingGroup.visible = true;
      this.ringMat.color.set('#E8A838');
      this.ringMat.opacity = 0.92;
      this.chevronMesh.visible = true;
    } else if (input.isOpenTeammate) {
      this.floorRingGroup.visible = true;
      this.ringMat.color.set('#38E58C');
      this.ringMat.opacity = 0.72 + Math.sin(performance.now() * 0.009) * 0.2;
      this.chevronMesh.visible = false;
    } else if (input.isPrimaryDefender) {
      this.floorRingGroup.visible = true;
      this.ringMat.color.set('#D9383A');
      this.ringMat.opacity = 0.56;
      this.chevronMesh.visible = false;
    } else if (this.appearance.team === 'home') {
      this.floorRingGroup.visible = true;
      this.ringMat.color.set('#93C5FD');
      this.ringMat.opacity = 0.34;
      this.chevronMesh.visible = false;
    } else {
      this.floorRingGroup.visible = false;
    }

    if (input.showOverheadBadge && input.overheadLabel) {
      this.badgeSprite.visible = true;
      this.drawOverheadBadge(
        input.overheadLabel,
        input.isOpenTeammate ? '#38E58C' : input.isUserControlled ? '#E8A838' : '#D9383A'
      );
    } else {
      this.badgeSprite.visible = false;
    }

    // Target skeletal joint Euler angles
    let pelvisY = 0.99;
    let torsoRotX = 0.04;
    let torsoRotY = 0;
    let torsoRotZ = 0;

    let shLX = 0.1; let shLZ = 0.16; let elLX = -0.35;
    let shRX = 0.1; let shRZ = -0.16; let elRX = -0.35;

    let hipLX = -0.06; let kneeLX = 0.12; let ankLX = -0.06;
    let hipRX = -0.06; let kneeRX = 0.12; let ankRX = -0.06;

    const handSign = input.dribbleHand ?? -1; // -1 = right hand (-X)

    if (input.state === 'run' || input.state === 'dribble') {
      const spdNorm = Math.min(1.4, Math.max(0.25, input.moveSpeed / 4.2));
      this.walkPhase += dt * (7.2 * spdNorm);
      const s = Math.sin(this.walkPhase);
      const c = Math.cos(this.walkPhase);

      pelvisY = 0.95 + Math.abs(c) * 0.045;
      torsoRotX = 0.16 * spdNorm;
      torsoRotY = -s * 0.12;

      hipLX = s * 0.62 * spdNorm;
      kneeLX = Math.max(0.08, -c * 0.65 * spdNorm + 0.18);
      ankLX = -hipLX * 0.35;

      hipRX = -s * 0.62 * spdNorm;
      kneeRX = Math.max(0.08, c * 0.65 * spdNorm + 0.18);
      ankRX = -hipRX * 0.35;

      if (input.state === 'dribble') {
        this.dribblePhase += dt * (input.moveSpeed > 0.6 ? 9.5 : 7.8);
        const dp = (Math.sin(this.dribblePhase) + 1) * 0.5; // 0 bottom .. 1 top
        dribbleBounceProgress = 1 - dp; // 0 top .. 1 floor
        const half = Math.floor(this.dribblePhase / Math.PI);
        if (half !== this.lastBounceHalf) {
          this.lastBounceHalf = half;
          if (Math.sin(this.dribblePhase) < 0) {
            didDribbleBounce = true;
          }
        }
        // Pump dribbling hand downward in sync with bounce, guard arm out
        if (handSign < 0) {
          shRX = -0.35 + (1 - dp) * 0.52;
          shRZ = -0.26;
          elRX = -0.78 + (1 - dp) * 0.42;
          shLX = -0.52;
          shLZ = 0.42;
          elLX = -1.1;
        } else {
          shLX = -0.35 + (1 - dp) * 0.52;
          shLZ = 0.26;
          elLX = -0.78 + (1 - dp) * 0.42;
          shRX = -0.52;
          shRZ = -0.42;
          elRX = -1.1;
        }
      } else {
        shLX = -s * 0.58;
        elLX = -0.68;
        shRX = s * 0.58;
        elRX = -0.68;
      }
    } else if (input.state === 'defense') {
      // Low athletic defensive stance with wide active hands
      pelvisY = 0.85;
      torsoRotX = 0.24;
      hipLX = -0.42; kneeLX = 0.72; ankLX = -0.28;
      hipRX = -0.42; kneeRX = 0.72; ankRX = -0.28;
      shLX = -0.75; shLZ = 0.72; elLX = -0.65;
      shRX = -0.75; shRZ = -0.72; elRX = -0.65;
      if (input.moveSpeed > 0.35) {
        this.walkPhase += dt * 8.5;
        const shuf = Math.sin(this.walkPhase);
        pelvisY += Math.abs(shuf) * 0.035;
        hipLX += shuf * 0.16;
        hipRX -= shuf * 0.16;
      }
    } else if (input.state === 'gather') {
      // Athletic dip & ball gathered to chest/right hip
      pelvisY = 0.86;
      torsoRotX = 0.16;
      hipLX = -0.32; kneeLX = 0.62; ankLX = -0.26;
      hipRX = -0.32; kneeRX = 0.62; ankRX = -0.26;
      shLX = -1.12; shLZ = -0.18; elLX = -1.15;
      shRX = -1.15; shRZ = 0.18; elRX = -1.2;
    } else if (input.state === 'jumpshot') {
      const p = Math.max(0, Math.min(1.1, input.chargeProgress));
      if (p < 0.28) {
        // Knee dip loading power
        const d = p / 0.28;
        pelvisY = 0.99 - d * 0.18;
        torsoRotX = 0.18 * d;
        hipLX = -0.38 * d; kneeLX = 0.72 * d; ankLX = -0.32 * d;
        hipRX = -0.38 * d; kneeRX = 0.72 * d; ankRX = -0.32 * d;
        shRX = -1.2 - d * 0.5; elRX = -1.1; shRZ = -0.05;
        shLX = -1.15 - d * 0.45; elLX = -1.05; shLZ = 0.08;
      } else {
        // Rise into vertical leap + release form + crisp follow-through gooseneck!
        const r = Math.min(1, (p - 0.28) / 0.55);
        pelvisY = 0.99 + Math.sin(r * Math.PI * 0.68) * 0.54;
        torsoRotX = -0.06;
        hipLX = 0.06; kneeLX = 0.14; ankLX = 0.24;
        hipRX = 0.06; kneeRX = 0.14; ankRX = 0.24;
        shRX = lerp(-1.85, -2.55, r);
        elRX = lerp(-0.95, -0.12, r);
        shRZ = -0.06;
        shLX = lerp(-1.75, -2.18, r);
        elLX = lerp(-0.9, -0.35, r);
        shLZ = 0.14;
      }
    } else if (input.state === 'dunk') {
      const p = Math.max(0, Math.min(1, input.chargeProgress));
      pelvisY = 0.99 + Math.sin(p * Math.PI * 0.85) * 0.95;
      torsoRotX = p > 0.7 ? 0.28 : -0.18;
      hipLX = -0.32 * Math.sin(p * Math.PI); kneeLX = 0.85 * Math.sin(p * Math.PI);
      hipRX = -0.12; kneeRX = 0.45;
      // Right arm cocked high behind head, slamming forward!
      shRX = p < 0.68 ? lerp(-1.2, -3.1, p / 0.68) : lerp(-3.1, -1.65, (p - 0.68) / 0.32);
      elRX = p < 0.68 ? -0.45 : -0.15;
      shRZ = -0.18;
      shLX = -1.1; shLZ = 0.52; elLX = -0.5;
    } else if (input.state === 'block') {
      const arc = Math.sin(Math.min(1, input.actionTimer / 0.55) * Math.PI);
      pelvisY = 0.99 + arc * 0.64;
      torsoRotX = -0.08;
      shRX = -2.85; elRX = -0.08; shRZ = -0.12;
      shLX = -2.2; elLX = -0.25; shLZ = 0.22;
      hipLX = 0.08; kneeLX = 0.22;
      hipRX = -0.14; kneeRX = 0.42;
    } else if (input.state === 'pass') {
      pelvisY = 0.94;
      torsoRotX = 0.14;
      shLX = -1.48; elLX = -0.15; shLZ = -0.12;
      shRX = -1.48; elRX = -0.15; shRZ = 0.12;
      hipLX = -0.26; kneeLX = 0.42;
      hipRX = 0.14; kneeRX = 0.16;
    } else if (input.state === 'celebrate') {
      const wave = Math.sin(performance.now() * 0.009);
      pelvisY = 0.99 + Math.abs(wave) * 0.14;
      shRX = -2.75; shRZ = -0.35 + wave * 0.15; elRX = -0.15;
      shLX = -2.75; shLZ = 0.35 - wave * 0.15; elLX = -0.15;
    } else {
      // Relaxed athletic idle (subtle breathing sway)
      const br = Math.sin(performance.now() * 0.0026 + this.appearance.jerseyNumber);
      pelvisY = 0.98 + br * 0.008;
      torsoRotX = 0.04 + br * 0.015;
      if (input.hasBall) {
        shRX = -0.82; shRZ = -0.14; elRX = -1.15;
        shLX = -0.78; shLZ = 0.18; elLX = -1.1;
      }
    }

    // Apply smooth damped lerp onto joint rotations
    this.currentHeightOffset = lerp(this.currentHeightOffset, pelvisY, k);
    this.pelvis.position.y = this.currentHeightOffset;
    this.torso.rotation.x = lerp(this.torso.rotation.x, torsoRotX, k);
    this.torso.rotation.y = lerp(this.torso.rotation.y, torsoRotY, k);
    this.torso.rotation.z = lerp(this.torso.rotation.z, torsoRotZ, k);

    this.shoulderL.rotation.x = lerp(this.shoulderL.rotation.x, shLX, k);
    this.shoulderL.rotation.z = lerp(this.shoulderL.rotation.z, shLZ, k);
    this.elbowL.rotation.x = lerp(this.elbowL.rotation.x, elLX, k);

    this.shoulderR.rotation.x = lerp(this.shoulderR.rotation.x, shRX, k);
    this.shoulderR.rotation.z = lerp(this.shoulderR.rotation.z, shRZ, k);
    this.elbowR.rotation.x = lerp(this.elbowR.rotation.x, elRX, k);

    this.hipL.rotation.x = lerp(this.hipL.rotation.x, hipLX, k);
    this.kneeL.rotation.x = lerp(this.kneeL.rotation.x, kneeLX, k);
    this.ankleL.rotation.x = lerp(this.ankleL.rotation.x, ankLX, k);

    this.hipR.rotation.x = lerp(this.hipR.rotation.x, hipRX, k);
    this.kneeR.rotation.x = lerp(this.kneeR.rotation.x, kneeRX, k);
    this.ankleR.rotation.x = lerp(this.ankleR.rotation.x, ankRX, k);

    void input.staminaPct;
    return { didDribbleBounce, dribbleBounceProgress };
  }

  /**
   * Returns exact world-space ball socket position synced to player's hands or floor dribble.
   */
  getBallSocketWorldPosition(
    out: THREE.Vector3,
    mode: 'hold' | 'dribble' | 'shoot' | 'dunk',
    dribbleBounceProgress = 0
  ): THREE.Vector3 {
    this.group.updateMatrixWorld(true);
    if (mode === 'dribble') {
      this.handR.getWorldPosition(this.tmpVec);
      // Bounce smoothly between hand height and court surface (radius = 0.1213)
      const handY = Math.max(0.68, this.tmpVec.y - 0.12);
      const y = handY * (1 - dribbleBounceProgress) + 0.13 * dribbleBounceProgress;
      return out.set(this.tmpVec.x, y, this.tmpVec.z);
    }
    if (mode === 'dunk') {
      this.handR.getWorldPosition(this.tmpVec);
      return out.copy(this.tmpVec).add(new THREE.Vector3(0, 0.08, 0.06));
    }
    // hold or shoot: centered right between palms
    this.handL.getWorldPosition(this.tmpVec);
    this.handR.getWorldPosition(this.tmpVecB);
    return out.copy(this.tmpVec).add(this.tmpVecB).multiplyScalar(0.5);
  }

  getRightShoulderWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.group.updateMatrixWorld(true);
    this.shoulderR.getWorldPosition(out);
    return out;
  }

  dispose(): void {
    this.badgeTex.dispose();
    (this.badgeSprite.material as THREE.Material).dispose();
    this.ringMat.dispose();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
  }
}
