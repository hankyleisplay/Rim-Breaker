import * as THREE from 'three';
import {
  createChainLinkTexture,
  createHardwoodCourtTextures,
  createMidnightCourtTextures,
  createRooftopCourtTextures,
  type PBRTextureSet,
} from '../graphics/textures.ts';
import { buildVenueEnvironment, type VenueEnvironmentBundle } from '../graphics/environment.ts';
import { JumbotronDisplay, RibbonBoardDisplay } from '../graphics/ledDisplays.ts';
import { COURT } from '../physics/constants.ts';
import type { QualityPreset, VenueId } from '../types.ts';

interface CameraFlash {
  pos: THREE.Vector3;
  life: number;
  maxLife: number;
}

export class ArenaManager {
  readonly root = new THREE.Group();
  readonly jumbotron = new JumbotronDisplay();
  readonly ribbon = new RibbonBoardDisplay();

  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly rimAccentLight: THREE.PointLight;

  private venueGroup = new THREE.Group();
  private envBundle: VenueEnvironmentBundle | null = null;
  private courtTexSet: PBRTextureSet | null = null;
  private chainTex: THREE.CanvasTexture | null = null;
  private disposables: Array<{ dispose: () => void }> = [];

  private currentVenue: VenueId = 'arena';
  private quality: QualityPreset = 'high';

  // Animated venue elements
  private dustPoints: THREE.Points | null = null;
  private dustPositions: Float32Array | null = null;
  private rainMesh: THREE.InstancedMesh | null = null;
  private rainData: Float32Array | null = null;
  private flashMesh: THREE.InstancedMesh | null = null;
  private flashes: CameraFlash[] = [];
  private sodiumLights: THREE.PointLight[] = [];

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.root.name = 'ArenaRoot';
    this.scene.add(this.root);

    // Core lights configured once and tuned per venue
    this.hemiLight = new THREE.HemisphereLight('#d6e4ff', '#2a221c', 0.72);
    this.root.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight('#fff5e4', 2.4);
    this.keyLight.position.set(7.5, 16.5, 9.5);
    this.keyLight.target.position.set(0, 1.2, 4.8);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.camera.left = -10.5;
    this.keyLight.shadow.camera.right = 10.5;
    this.keyLight.shadow.camera.top = 13.5;
    this.keyLight.shadow.camera.bottom = -4.5;
    this.keyLight.shadow.camera.near = 2.0;
    this.keyLight.shadow.camera.far = 42.0;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.025;
    this.root.add(this.keyLight, this.keyLight.target);

    this.fillLight = new THREE.DirectionalLight('#93b5e8', 0.65);
    this.fillLight.position.set(-10, 9, -4);
    this.root.add(this.fillLight);

    this.rimAccentLight = new THREE.PointLight('#ffe5b8', 1.8, 18, 1.6);
    this.rimAccentLight.position.set(0, 5.8, 2.8);
    this.root.add(this.rimAccentLight);
  }

  get maxAnisotropy(): number {
    const cap = this.renderer.capabilities.getMaxAnisotropy();
    if (this.quality === 'balanced') return Math.min(4, cap);
    if (this.quality === 'high') return Math.min(8, cap);
    return Math.min(16, cap);
  }

  setQuality(quality: QualityPreset): void {
    this.quality = quality;
    this.keyLight.castShadow = quality !== 'balanced';
    const mapRes = quality === 'ultra' ? 2048 : quality === 'high' ? 1024 : 512;
    if (this.keyLight.shadow.mapSize.width !== mapRes) {
      this.keyLight.shadow.mapSize.set(mapRes, mapRes);
      if (this.keyLight.shadow.map) {
        this.keyLight.shadow.map.dispose();
        this.keyLight.shadow.map = null;
      }
    }
    this.applyVenue(this.currentVenue);
  }

  applyVenue(venue: VenueId): void {
    this.currentVenue = venue;
    this.clearVenue();

    this.venueGroup = new THREE.Group();
    this.venueGroup.name = `Venue_${venue}`;
    this.root.add(this.venueGroup);

    // Environment PMREM & Sky
    this.envBundle = buildVenueEnvironment(this.renderer, venue);
    this.scene.environment = this.envBundle.envMap;
    this.scene.background = this.envBundle.backgroundColor;
    this.scene.fog = this.envBundle.fog;
    if (this.envBundle.skyMesh) {
      this.venueGroup.add(this.envBundle.skyMesh);
    }

    if (venue === 'arena') {
      this.buildChampionshipArena();
    } else if (venue === 'rooftop') {
      this.buildSunsetRooftop();
    } else {
      this.buildMidnightStreet();
    }
  }

  private clearVenue(): void {
    this.root.remove(this.venueGroup);
    for (const d of this.disposables) d.dispose();
    this.disposables = [];

    if (this.courtTexSet) {
      this.courtTexSet.dispose();
      this.courtTexSet = null;
    }
    if (this.chainTex) {
      this.chainTex.dispose();
      this.chainTex = null;
    }
    if (this.envBundle) {
      this.envBundle.dispose();
      this.envBundle = null;
    }

    this.dustPoints = null;
    this.dustPositions = null;
    this.rainMesh = null;
    this.rainData = null;
    this.flashMesh = null;
    this.flashes = [];
    this.sodiumLights = [];
  }

  private createCourtMesh(
    texSet: PBRTextureSet,
    physical: boolean,
    clearcoat: number,
    clearcoatRough: number,
    bumpScale: number,
    envIntensity: number
  ): THREE.Mesh {
    const spanX = COURT.planeMaxX - COURT.planeMinX; // 16.4
    const spanZ = COURT.planeMaxZ - COURT.planeMinZ; // 16.4
    const geo = new THREE.PlaneGeometry(spanX, spanZ);

    let mat: THREE.Material;
    if (physical && this.quality !== 'balanced') {
      mat = new THREE.MeshPhysicalMaterial({
        map: texSet.map,
        bumpMap: texSet.bumpMap,
        bumpScale,
        roughnessMap: texSet.roughnessMap,
        roughness: 1.0,
        metalness: 0.04,
        clearcoat,
        clearcoatRoughness: clearcoatRough,
        envMapIntensity: envIntensity,
      });
    } else {
      mat = new THREE.MeshStandardMaterial({
        map: texSet.map,
        bumpMap: texSet.bumpMap,
        bumpScale,
        roughnessMap: texSet.roughnessMap,
        roughness: 1.0,
        metalness: 0.04,
        envMapIntensity: envIntensity,
      });
    }

    this.disposables.push(geo, mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(0, 0, (COURT.planeMinZ + COURT.planeMaxZ) * 0.5); // (0, 0, 7.0)
    mesh.receiveShadow = true;
    return mesh;
  }

  private buildChampionshipArena(): void {
    // Tune arena spotlights & warm stadium fill
    this.hemiLight.color.set('#e2edff');
    this.hemiLight.groundColor.set('#403024');
    this.hemiLight.intensity = 0.78;

    this.keyLight.color.set('#fff6ea');
    this.keyLight.intensity = 2.7;
    this.keyLight.position.set(6.5, 16.8, 9.2);
    this.keyLight.target.position.set(0, 1.0, 4.6);

    this.fillLight.color.set('#8db4f0');
    this.fillLight.intensity = 0.85;
    this.fillLight.position.set(-9, 10, -3);

    this.rimAccentLight.color.set('#ffe4bc');
    this.rimAccentLight.intensity = 2.4;
    this.rimAccentLight.position.set(0, 6.2, 2.2);

    // 1. Lacquered Hardwood Court
    this.courtTexSet = createHardwoodCourtTextures(this.maxAnisotropy);
    const court = this.createCourtMesh(this.courtTexSet, true, 0.86, 0.14, 0.008, 1.35);
    this.venueGroup.add(court);

    // Surrounding matte arena floor slab
    const floorGeo = new THREE.PlaneGeometry(70, 70);
    const floorMat = new THREE.MeshStandardMaterial({ color: '#0d1119', roughness: 0.84, metalness: 0.1 });
    this.disposables.push(floorGeo, floorMat);
    const outerFloor = new THREE.Mesh(floorGeo, floorMat);
    outerFloor.rotation.x = -Math.PI / 2;
    outerFloor.position.set(0, -0.015, 7);
    outerFloor.receiveShadow = true;
    this.venueGroup.add(outerFloor);

    // 2. Courtside LED Ribbon Boards & Scorer's Table
    this.ribbon.texture.anisotropy = this.maxAnisotropy;
    this.ribbon.baselineTexture.anisotropy = this.maxAnisotropy;

    const ribbonMat = new THREE.MeshStandardMaterial({
      map: this.ribbon.texture,
      emissiveMap: this.ribbon.texture,
      emissive: '#ffffff',
      emissiveIntensity: 0.85,
      roughness: 0.25,
    });
    const baselineRibbonMat = new THREE.MeshStandardMaterial({
      map: this.ribbon.baselineTexture,
      emissiveMap: this.ribbon.baselineTexture,
      emissive: '#ffffff',
      emissiveIntensity: 0.85,
      roughness: 0.25,
    });
    const tableDarkMat = new THREE.MeshStandardMaterial({ color: '#141821', roughness: 0.6, metalness: 0.4 });
    this.disposables.push(ribbonMat, baselineRibbonMat, tableDarkMat);

    // Left & right baseline LED boards (leaving center open for stanchion)
    for (const sx of [-5.2, 5.2]) {
      const boxGeo = new THREE.BoxGeometry(6.4, 0.82, 0.36);
      const box = new THREE.Mesh(boxGeo, [
        tableDarkMat,
        tableDarkMat,
        tableDarkMat,
        tableDarkMat,
        baselineRibbonMat,
        tableDarkMat,
      ]);
      box.position.set(sx, 0.41, -1.85);
      box.castShadow = true;
      box.receiveShadow = true;
      this.disposables.push(boxGeo);
      this.venueGroup.add(box);
    }

    // Side court LED ribbons
    for (const side of [-1, 1]) {
      const sideGeo = new THREE.BoxGeometry(0.36, 0.82, 16.5);
      const faceOrder =
        side < 0
          ? [ribbonMat, tableDarkMat, tableDarkMat, tableDarkMat, tableDarkMat, tableDarkMat]
          : [tableDarkMat, ribbonMat, tableDarkMat, tableDarkMat, tableDarkMat, tableDarkMat];
      const sideBoard = new THREE.Mesh(sideGeo, faceOrder);
      sideBoard.position.set(side * 9.4, 0.41, 6.8);
      sideBoard.castShadow = true;
      this.disposables.push(sideGeo);
      this.venueGroup.add(sideBoard);
    }

    // 3. Enclosed Tiered Stadium Seating Bowls + Crowd + Camera Flashes
    const bowlGeo = new THREE.BoxGeometry(1.0, 0.46, 0.72);
    const seatMat = new THREE.MeshStandardMaterial({ color: '#243450', roughness: 0.65, metalness: 0.12 });
    const fanMat = new THREE.MeshStandardMaterial({ color: '#11151d', roughness: 0.85 });
    const fanGeo = new THREE.CapsuleGeometry(0.18, 0.36, 4, 6);
    this.disposables.push(bowlGeo, seatMat, fanMat, fanGeo);

    const seatTransforms: THREE.Matrix4[] = [];
    const fanTransforms: THREE.Matrix4[] = [];
    const fanColors: THREE.Color[] = [];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s1 = new THREE.Vector3(1, 1, 1);

    const palette = ['#2c3e5e', '#3c485e', '#4f282d', '#223142', '#52422a', '#2c303a'];

    // Baseline stands (Z < -2.7)
    for (let row = 0; row < 10; row++) {
      const y = 0.75 + row * 0.56;
      const z = -2.85 - row * 0.92;
      for (let x = -14.5; x <= 14.5; x += 1.05) {
        q.identity();
        m4.compose(new THREE.Vector3(x, y, z), q, s1);
        seatTransforms.push(m4.clone());
        if ((Math.abs(Math.round(x * 3 + row * 7)) % 5) !== 0) {
          m4.compose(new THREE.Vector3(x + (Math.sin(row * 5 + x) * 0.08), y + 0.45, z + 0.08), q, s1);
          fanTransforms.push(m4.clone());
          fanColors.push(new THREE.Color(palette[Math.abs(Math.floor(x * 11 + row * 3)) % palette.length]));
        }
      }
    }

    // Left & Right sideline stands
    for (const side of [-1, 1]) {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), side < 0 ? Math.PI / 2 : -Math.PI / 2);
      for (let row = 0; row < 10; row++) {
        const y = 0.75 + row * 0.56;
        const x = side * (10.6 + row * 0.92);
        for (let z = -2.2; z <= 17.5; z += 1.05) {
          m4.compose(new THREE.Vector3(x, y, z), q, s1);
          seatTransforms.push(m4.clone());
          if ((Math.abs(Math.round(z * 5 + row * 3)) % 5) !== 0) {
            m4.compose(new THREE.Vector3(x - side * 0.08, y + 0.45, z + Math.cos(z + row) * 0.08), q, s1);
            fanTransforms.push(m4.clone());
            fanColors.push(new THREE.Color(palette[Math.abs(Math.floor(z * 7 + row * 5)) % palette.length]));
          }
        }
      }
    }

    const seatInst = new THREE.InstancedMesh(bowlGeo, seatMat, seatTransforms.length);
    seatTransforms.forEach((mat, i) => seatInst.setMatrixAt(i, mat));
    seatInst.instanceMatrix.needsUpdate = true;
    seatInst.receiveShadow = true;
    this.venueGroup.add(seatInst);

    const fanInst = new THREE.InstancedMesh(fanGeo, fanMat, fanTransforms.length);
    fanTransforms.forEach((mat, i) => {
      fanInst.setMatrixAt(i, mat);
      fanInst.setColorAt(i, fanColors[i]);
    });
    fanInst.instanceMatrix.needsUpdate = true;
    if (fanInst.instanceColor) fanInst.instanceColor.needsUpdate = true;
    this.venueGroup.add(fanInst);

    // Arena bowl outer backdrop wall
    const wallMat = new THREE.MeshStandardMaterial({ color: '#0a0e16', roughness: 0.9, side: THREE.BackSide });
    const wallGeo = new THREE.CylinderGeometry(28, 28, 22, 32, 1, true);
    this.disposables.push(wallMat, wallGeo);
    const bowlWall = new THREE.Mesh(wallGeo, wallMat);
    bowlWall.position.set(0, 9, 7);
    this.venueGroup.add(bowlWall);

    // Sparkling camera flashes in crowd
    const flashGeo = new THREE.OctahedronGeometry(0.14, 0);
    const flashMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.5, 3.6, 4.2) });
    this.disposables.push(flashGeo, flashMat);
    const flashPoolSize = 18;
    this.flashMesh = new THREE.InstancedMesh(flashGeo, flashMat, flashPoolSize);
    this.flashMesh.frustumCulled = false;
    this.flashes = [];
    for (let i = 0; i < flashPoolSize; i++) {
      this.flashes.push({
        pos: new THREE.Vector3(0, -10, 0),
        life: 0,
        maxLife: 0.18,
      });
    }
    this.venueGroup.add(this.flashMesh);

    // 4. Overhead Steel Roof Trusses, High-Bay Fixtures & Volumetric Fresnel Spotlight Cones
    const trussMat = new THREE.MeshStandardMaterial({ color: '#1b222e', roughness: 0.5, metalness: 0.78 });
    const lampFaceMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.5, 2.2) });
    this.disposables.push(trussMat, lampFaceMat);

    for (const tz of [1.5, 6.8, 12.2]) {
      const beamGeo = new THREE.BoxGeometry(26, 0.42, 0.42);
      const beam = new THREE.Mesh(beamGeo, trussMat);
      beam.position.set(0, 14.5, tz);
      this.disposables.push(beamGeo);
      this.venueGroup.add(beam);
    }

    const coneShaderMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color('#ffeed4') },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mvPos.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vec3 v = normalize(vViewPos);
          float fresnel = pow(abs(dot(vNormalView, v)), 1.65);
          float verticalFade = smoothstep(0.0, 0.75, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
          float alpha = fresnel * verticalFade * 0.092;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    });
    this.disposables.push(coneShaderMat);

    const spotCoords: Array<[number, number, number, number, number]> = [
      [-6.5, 14.1, 2.2, -1.2, 3.2],
      [6.5, 14.1, 2.2, 1.2, 3.2],
      [-7.2, 14.1, 10.2, -1.5, 6.0],
      [7.2, 14.1, 10.2, 1.5, 6.0],
    ];
    for (const [sx, sy, sz, tx, tz] of spotCoords) {
      const podGeo = new THREE.BoxGeometry(1.1, 0.25, 0.65);
      const pod = new THREE.Mesh(podGeo, lampFaceMat);
      pod.position.set(sx, sy, sz);
      pod.lookAt(tx, 0, tz);
      this.disposables.push(podGeo);
      this.venueGroup.add(pod);

      if (this.quality !== 'balanced') {
        const target = new THREE.Vector3(tx, 0, tz);
        const start = new THREE.Vector3(sx, sy, sz);
        const dir = target.clone().sub(start);
        const len = dir.length();
        const coneGeo = new THREE.CylinderGeometry(0.45, 3.8, len, 20, 1, true);
        const cone = new THREE.Mesh(coneGeo, coneShaderMat);
        cone.position.copy(start).addScaledVector(dir, 0.5);
        cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize().negate());
        this.disposables.push(coneGeo);
        this.venueGroup.add(cone);
      }
    }

    // 5. Overhead 4-sided Stadium Jumbotron (high above mid-court so it frames dramatically without obstructing arc)
    const jGroup = new THREE.Group();
    jGroup.position.set(0, 8.9, 11.2);
    const jFrameGeo = new THREE.BoxGeometry(4.4, 2.25, 4.4);
    const jFrameMat = new THREE.MeshStandardMaterial({ color: '#141923', roughness: 0.4, metalness: 0.7 });
    const jScreenMat = new THREE.MeshBasicMaterial({ map: this.jumbotron.texture });
    const jPlaneGeo = new THREE.PlaneGeometry(4.0, 2.0);
    this.disposables.push(jFrameGeo, jFrameMat, jScreenMat, jPlaneGeo);

    const jCore = new THREE.Mesh(jFrameGeo, jFrameMat);
    jGroup.add(jCore);
    // Suspension cables
    for (const cx of [-1.6, 1.6]) {
      for (const cz of [-1.6, 1.6]) {
        const cabGeo = new THREE.CylinderGeometry(0.03, 0.03, 4.5, 6);
        const cab = new THREE.Mesh(cabGeo, trussMat);
        cab.position.set(cx, 3.3, cz);
        this.disposables.push(cabGeo);
        jGroup.add(cab);
      }
    }
    const faces: Array<[number, number, number]> = [
      [0, 2.21, 0], // -Z facing shooter
      [0, -2.21, Math.PI],
      [-2.21, 0, -Math.PI / 2],
      [2.21, 0, Math.PI / 2],
    ];
    // Wait: -Z face points toward shooter (Z < 12.8), so plane normal must face -Z (rotation.y = Math.PI)
    const correctedFaces: Array<[number, number, number]> = [
      [0, -2.21, Math.PI],
      [0, 2.21, 0],
      [-2.21, 0, -Math.PI / 2],
      [2.21, 0, Math.PI / 2],
    ];
    for (const [fx, fz, ry] of correctedFaces) {
      const scr = new THREE.Mesh(jPlaneGeo, jScreenMat);
      scr.position.set(fx, 0, fz);
      scr.rotation.y = ry;
      jGroup.add(scr);
    }
    void faces;
    this.venueGroup.add(jGroup);

    // 6. Floating Sunlit Dust Motes
    const moteCount = this.quality === 'balanced' ? 80 : 180;
    this.dustPositions = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      this.dustPositions[i * 3] = (Math.random() - 0.5) * 16;
      this.dustPositions[i * 3 + 1] = 0.6 + Math.random() * 8.5;
      this.dustPositions[i * 3 + 2] = -0.5 + Math.random() * 14;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(this.dustPositions, 3));
    const dustMat = new THREE.PointsMaterial({
      color: '#ffeed2',
      size: 0.055,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.disposables.push(dustGeo, dustMat);
    this.dustPoints = new THREE.Points(dustGeo, dustMat);
    this.venueGroup.add(this.dustPoints);
  }

  private buildSunsetRooftop(): void {
    // Low golden-hour sun casting rich long shadows across concrete
    this.hemiLight.color.set('#ffd4a8');
    this.hemiLight.groundColor.set('#4c3832');
    this.hemiLight.intensity = 0.85;

    this.keyLight.color.set('#ffb46b');
    this.keyLight.intensity = 3.1;
    this.keyLight.position.set(-13.5, 7.6, -11.0);
    this.keyLight.target.position.set(0, 1.0, 5.2);

    this.fillLight.color.set('#7a8ec2');
    this.fillLight.intensity = 0.72;
    this.fillLight.position.set(11, 8, 12);

    this.rimAccentLight.color.set('#ff9e58');
    this.rimAccentLight.intensity = 1.4;
    this.rimAccentLight.position.set(-2, 5.5, 3.0);

    // 1. Weathered concrete court
    this.courtTexSet = createRooftopCourtTextures(this.maxAnisotropy);
    const court = this.createCourtMesh(this.courtTexSet, false, 0, 0, 0.015, 0.85);
    this.venueGroup.add(court);

    // Rooftop structural concrete slab
    const roofDeckGeo = new THREE.BoxGeometry(24, 1.4, 24);
    const concreteMat = new THREE.MeshStandardMaterial({ color: '#6b645c', roughness: 0.88, metalness: 0.04 });
    this.disposables.push(roofDeckGeo, concreteMat);
    const roofDeck = new THREE.Mesh(roofDeckGeo, concreteMat);
    roofDeck.position.set(0, -0.715, 7.0);
    roofDeck.receiveShadow = true;
    this.venueGroup.add(roofDeck);

    // Concrete perimeter parapet walls
    const parapetH = 0.92;
    const pBackGeo = new THREE.BoxGeometry(24.4, parapetH, 0.42);
    const pSideGeo = new THREE.BoxGeometry(0.42, parapetH, 24.0);
    this.disposables.push(pBackGeo, pSideGeo);

    const pBack = new THREE.Mesh(pBackGeo, concreteMat);
    pBack.position.set(0, parapetH * 0.5, -4.8);
    pBack.castShadow = true;
    pBack.receiveShadow = true;
    const pLeft = new THREE.Mesh(pSideGeo, concreteMat);
    pLeft.position.set(-12.0, parapetH * 0.5, 7.0);
    pLeft.castShadow = true;
    const pRight = new THREE.Mesh(pSideGeo, concreteMat);
    pRight.position.set(12.0, parapetH * 0.5, 7.0);
    pRight.castShadow = true;
    this.venueGroup.add(pBack, pLeft, pRight);

    // Chain-link perimeter fences around court
    this.buildChainLinkPerimeter(9.6, -2.5, 16.5, 3.1);

    // Rooftop HVAC units & classic wooden water tower silhouette
    const metalMat = new THREE.MeshStandardMaterial({ color: '#586168', roughness: 0.62, metalness: 0.55 });
    const woodTowerMat = new THREE.MeshStandardMaterial({ color: '#6b4730', roughness: 0.82, metalness: 0.05 });
    this.disposables.push(metalMat, woodTowerMat);

    for (const hx of [-10.8, 10.8]) {
      const hvacGeo = new THREE.BoxGeometry(1.4, 1.1, 2.1);
      const hvac = new THREE.Mesh(hvacGeo, metalMat);
      hvac.position.set(hx, 0.55, -2.8);
      hvac.castShadow = true;
      this.disposables.push(hvacGeo);
      this.venueGroup.add(hvac);
    }

    // Water tower at corner outside fence
    const wtGroup = new THREE.Group();
    wtGroup.position.set(-10.5, 0, 14.5);
    const tankGeo = new THREE.CylinderGeometry(1.15, 1.15, 2.2, 16);
    const coneGeo = new THREE.ConeGeometry(1.26, 0.85, 16);
    const legGeo = new THREE.CylinderGeometry(0.06, 0.06, 2.5, 8);
    this.disposables.push(tankGeo, coneGeo, legGeo);
    const tank = new THREE.Mesh(tankGeo, woodTowerMat);
    tank.position.y = 3.2;
    const roofCap = new THREE.Mesh(coneGeo, metalMat);
    roofCap.position.y = 4.72;
    wtGroup.add(tank, roofCap);
    for (const [lx, lz] of [
      [-0.75, -0.75],
      [0.75, -0.75],
      [-0.75, 0.75],
      [0.75, 0.75],
    ]) {
      const leg = new THREE.Mesh(legGeo, metalMat);
      leg.position.set(lx, 1.25, lz);
      wtGroup.add(leg);
    }
    this.venueGroup.add(wtGroup);

    // Golden-hour city skyline towers surrounding rooftop
    this.buildCitySkyline('rooftop');
  }

  private buildMidnightStreet(): void {
    // Cool twilight sky + warm sodium lamps reflecting off rain puddles
    this.hemiLight.color.set('#5a7bb8');
    this.hemiLight.groundColor.set('#141822');
    this.hemiLight.intensity = 0.45;

    this.keyLight.color.set('#9ec0ff');
    this.keyLight.intensity = 1.45;
    this.keyLight.position.set(9.0, 15.0, -7.0);
    this.keyLight.target.position.set(0, 1.0, 5.2);

    this.fillLight.color.set('#ffb15c');
    this.fillLight.intensity = 0.75;
    this.fillLight.position.set(-8, 6.5, 6);

    this.rimAccentLight.color.set('#ffaa4c');
    this.rimAccentLight.intensity = 2.6;
    this.rimAccentLight.position.set(0, 5.6, 2.5);

    // 1. Wet Rain-Puddled Asphalt Court (high envMapIntensity so sodium lights mirror in puddles!)
    this.courtTexSet = createMidnightCourtTextures(this.maxAnisotropy);
    const court = this.createCourtMesh(this.courtTexSet, false, 0, 0, 0.014, 1.9);
    this.venueGroup.add(court);

    // Outer damp street deck
    const streetGeo = new THREE.PlaneGeometry(52, 52);
    const streetMat = new THREE.MeshStandardMaterial({ color: '#141820', roughness: 0.42, metalness: 0.12 });
    this.disposables.push(streetGeo, streetMat);
    const street = new THREE.Mesh(streetGeo, streetMat);
    street.rotation.x = -Math.PI / 2;
    street.position.set(0, -0.015, 7);
    street.receiveShadow = true;
    this.venueGroup.add(street);

    // Chain-link cages
    this.buildChainLinkPerimeter(8.9, -2.0, 15.8, 3.6);

    // 4 Tall Urban Sodium Streetlamps flanking the court
    const poleMat = new THREE.MeshStandardMaterial({ color: '#242933', roughness: 0.45, metalness: 0.75 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 2.4, 0.85) });
    const poleGeo = new THREE.CylinderGeometry(0.065, 0.09, 6.2, 10);
    const armGeo = new THREE.BoxGeometry(1.1, 0.08, 0.08);
    const hoodGeo = new THREE.BoxGeometry(0.45, 0.1, 0.24);
    const bulbGeo = new THREE.PlaneGeometry(0.38, 0.18);
    this.disposables.push(poleGeo, armGeo, hoodGeo, bulbGeo, poleMat, bulbMat);

    const lampPosts: Array<[number, number]> = [
      [-9.3, 2.0],
      [9.3, 2.0],
      [-9.3, 10.6],
      [9.3, 10.6],
    ];

    for (const [lx, lz] of lampPosts) {
      const sign = lx < 0 ? 1 : -1;
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(lx, 3.1, lz);
      pole.castShadow = true;
      const arm = new THREE.Mesh(armGeo, poleMat);
      arm.position.set(lx + sign * 0.48, 6.15, lz);
      const hood = new THREE.Mesh(hoodGeo, poleMat);
      hood.position.set(lx + sign * 0.95, 6.12, lz);
      const bulb = new THREE.Mesh(bulbGeo, bulbMat);
      bulb.rotation.x = Math.PI / 2;
      bulb.position.set(lx + sign * 0.95, 6.06, lz);
      this.venueGroup.add(pole, arm, hood, bulb);

      const pLight = new THREE.PointLight('#ffaa46', 14.0, 19.0, 1.5);
      pLight.position.set(lx + sign * 0.95, 5.9, lz);
      this.venueGroup.add(pLight);
      this.sodiumLights.push(pLight);
    }

    // Industrial urban brick warehouses & skyline silhouettes
    this.buildCitySkyline('midnight');

    // Falling rain streaks illuminated by streetlamps
    const rainCount = this.quality === 'balanced' ? 140 : 320;
    const dropGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.42, 4);
    const dropMat = new THREE.MeshBasicMaterial({
      color: '#ffd9a8',
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });
    this.disposables.push(dropGeo, dropMat);
    this.rainMesh = new THREE.InstancedMesh(dropGeo, dropMat, rainCount);
    this.rainMesh.frustumCulled = false;
    this.rainData = new Float32Array(rainCount * 4);
    for (let i = 0; i < rainCount; i++) {
      this.rainData[i * 4] = (Math.random() - 0.5) * 18;
      this.rainData[i * 4 + 1] = Math.random() * 11;
      this.rainData[i * 4 + 2] = -2 + Math.random() * 17;
      this.rainData[i * 4 + 3] = 11.5 + Math.random() * 4.5; // fall speed
    }
    this.venueGroup.add(this.rainMesh);
  }

  private buildChainLinkPerimeter(halfX: number, minZ: number, maxZ: number, height: number): void {
    this.chainTex = createChainLinkTexture(this.maxAnisotropy);
    const postMat = new THREE.MeshStandardMaterial({ color: '#6e7680', roughness: 0.42, metalness: 0.82 });
    const meshMat = new THREE.MeshStandardMaterial({
      map: this.chainTex,
      alphaMap: this.chainTex,
      transparent: true,
      alphaTest: 0.25,
      roughness: 0.35,
      metalness: 0.78,
      side: THREE.DoubleSide,
    });
    this.disposables.push(postMat, meshMat);

    // Back fence (behind hoop) + left/right side fences
    const buildFenceRun = (x1: number, z1: number, x2: number, z2: number) => {
      const len = Math.hypot(x2 - x1, z2 - z1);
      const cx = (x1 + x2) * 0.5;
      const cz = (z1 + z2) * 0.5;
      const ang = Math.atan2(x2 - x1, z2 - z1);

      const texCopy = this.chainTex!.clone();
      texCopy.repeat.set(len * 1.1, height * 1.1);
      texCopy.needsUpdate = true;
      this.disposables.push(texCopy);

      const segMat = meshMat.clone();
      segMat.map = texCopy;
      segMat.alphaMap = null;
      this.disposables.push(segMat);

      const pGeo = new THREE.PlaneGeometry(len, height);
      const panel = new THREE.Mesh(pGeo, segMat);
      panel.position.set(cx, height * 0.5, cz);
      panel.rotation.y = ang + Math.PI / 2;
      this.disposables.push(pGeo);
      this.venueGroup.add(panel);

      // Top rail & steel posts every 2.8m
      const railGeo = new THREE.CylinderGeometry(0.025, 0.025, len, 8);
      railGeo.rotateX(Math.PI / 2);
      const rail = new THREE.Mesh(railGeo, postMat);
      rail.position.set(cx, height, cz);
      rail.rotation.y = ang;
      this.disposables.push(railGeo);
      this.venueGroup.add(rail);

      const posts = Math.max(2, Math.round(len / 2.8) + 1);
      const postGeo = new THREE.CylinderGeometry(0.035, 0.035, height + 0.08, 8);
      this.disposables.push(postGeo);
      for (let i = 0; i < posts; i++) {
        const t = i / (posts - 1);
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(x1 + (x2 - x1) * t, (height + 0.08) * 0.5, z1 + (z2 - z1) * t);
        post.castShadow = true;
        this.venueGroup.add(post);
      }
    };

    buildFenceRun(-halfX, minZ, halfX, minZ);
    buildFenceRun(-halfX, minZ, -halfX, maxZ);
    buildFenceRun(halfX, minZ, halfX, maxZ);
  }

  private buildCitySkyline(mode: 'rooftop' | 'midnight'): void {
    const bldgMat = new THREE.MeshStandardMaterial({
      color: mode === 'rooftop' ? '#2c2730' : '#111622',
      roughness: mode === 'rooftop' ? 0.72 : 0.84,
      metalness: 0.2,
    });
    const winColor = mode === 'rooftop' ? new THREE.Color(1.4, 0.85, 0.42) : new THREE.Color(2.2, 1.35, 0.55);
    const winMat = new THREE.MeshBasicMaterial({ color: winColor });
    this.disposables.push(bldgMat, winMat);

    let seed = mode === 'rooftop' ? 313 : 818;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // Ring of buildings behind baseline and flanking both sides
    const spots: Array<[number, number, number, number, number]> = [];
    for (let i = 0; i < 18; i++) {
      const ang = -Math.PI * 0.95 + (i / 17) * Math.PI * 1.9;
      const dist = 26 + rng() * 20;
      const bx = Math.sin(ang) * dist;
      const bz = 5 + Math.cos(ang) * -dist;
      const w = 4.5 + rng() * 5.5;
      const d = 4.5 + rng() * 5.5;
      const h = 10 + rng() * 26;
      spots.push([bx, bz, w, h, d]);
    }

    const winGeo = new THREE.PlaneGeometry(0.45, 0.65);
    this.disposables.push(winGeo);
    const winMatrices: THREE.Matrix4[] = [];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s1 = new THREE.Vector3(1, 1, 1);

    for (const [bx, bz, w, h, d] of spots) {
      const bGeo = new THREE.BoxGeometry(w, h, d);
      this.disposables.push(bGeo);
      const b = new THREE.Mesh(bGeo, bldgMat);
      b.position.set(bx, h * 0.5 - 6, bz);
      this.venueGroup.add(b);

      // Lit window grid facing court
      const dirToCourt = new THREE.Vector3(0 - bx, 0, 6 - bz).normalize();
      const faceYaw = Math.atan2(dirToCourt.x, dirToCourt.z);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), faceYaw);

      const rows = Math.floor(h / 2.2);
      for (let r = 1; r < rows; r++) {
        for (let c = -1; c <= 1; c++) {
          if (rng() > 0.55) continue;
          const wy = r * 2.1 - 5.2;
          const lateral = c * (w * 0.25);
          const wx = bx + Math.cos(faceYaw) * lateral + Math.sin(faceYaw) * (d * 0.52);
          const wz = bz - Math.sin(faceYaw) * lateral + Math.cos(faceYaw) * (d * 0.52);
          m4.compose(new THREE.Vector3(wx, wy, wz), q, s1);
          winMatrices.push(m4.clone());
        }
      }
    }

    if (winMatrices.length > 0) {
      const winInst = new THREE.InstancedMesh(winGeo, winMat, winMatrices.length);
      winMatrices.forEach((mat, i) => winInst.setMatrixAt(i, mat));
      winInst.instanceMatrix.needsUpdate = true;
      this.venueGroup.add(winInst);
    }
  }

  triggerCelebrationFlash(count = 8): void {
    if (!this.flashMesh) return;
    let spawned = 0;
    for (let i = 0; i < this.flashes.length && spawned < count; i++) {
      const f = this.flashes[i];
      if (f.life <= 0) {
        const side = Math.random();
        if (side < 0.4) {
          f.pos.set((Math.random() - 0.5) * 24, 1.5 + Math.random() * 4.5, -3.5 - Math.random() * 7);
        } else if (side < 0.7) {
          f.pos.set(-11 - Math.random() * 7, 1.5 + Math.random() * 4.5, Math.random() * 14);
        } else {
          f.pos.set(11 + Math.random() * 7, 1.5 + Math.random() * 4.5, Math.random() * 14);
        }
        f.maxLife = 0.11 + Math.random() * 0.1;
        f.life = f.maxLife;
        spawned++;
      }
    }
  }

  update(dt: number, score: number, streak: number, timeLeft: number, isUntimed: boolean, modeLabel: string, overdriveReady: boolean): void {
    this.ribbon.update(dt, overdriveReady);
    this.jumbotron.tick(dt, score, streak, timeLeft, isUntimed, modeLabel);

    // Arena dust drift
    if (this.dustPoints && this.dustPositions) {
      const len = this.dustPositions.length / 3;
      const now = performance.now() * 0.001;
      for (let i = 0; i < len; i++) {
        const i3 = i * 3;
        this.dustPositions[i3] += Math.sin(now * 0.4 + i) * 0.0015;
        this.dustPositions[i3 + 1] += 0.0022;
        if (this.dustPositions[i3 + 1] > 9.2) {
          this.dustPositions[i3 + 1] = 0.6;
        }
      }
      this.dustPoints.geometry.attributes.position.needsUpdate = true;
    }

    // Crowd camera flashes
    if (this.flashMesh) {
      this.tmpQuat.identity();
      for (let i = 0; i < this.flashes.length; i++) {
        const f = this.flashes[i];
        if (f.life > 0) {
          f.life = Math.max(0, f.life - dt);
          const s = (f.life / f.maxLife) * 1.1;
          this.tmpScale.set(s, s, s);
          this.tmpMat.compose(f.pos, this.tmpQuat, this.tmpScale);
        } else {
          this.tmpScale.set(0, 0, 0);
          this.tmpMat.compose(f.pos, this.tmpQuat, this.tmpScale);
        }
        this.flashMesh.setMatrixAt(i, this.tmpMat);
      }
      this.flashMesh.instanceMatrix.needsUpdate = true;
    }

    // Rain fall in Midnight Street
    if (this.rainMesh && this.rainData) {
      const count = this.rainData.length / 4;
      this.tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.06);
      this.tmpScale.set(1, 1, 1);
      for (let i = 0; i < count; i++) {
        const i4 = i * 4;
        this.rainData[i4 + 1] -= this.rainData[i4 + 3] * dt;
        this.rainData[i4] += 0.6 * dt;
        if (this.rainData[i4 + 1] < 0.05) {
          this.rainData[i4] = (Math.random() - 0.5) * 18;
          this.rainData[i4 + 1] = 9.5 + Math.random() * 2.5;
          this.rainData[i4 + 2] = -2 + Math.random() * 17;
        }
        this.tmpPos.set(this.rainData[i4], this.rainData[i4 + 1], this.rainData[i4 + 2]);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.rainMesh.setMatrixAt(i, this.tmpMat);
      }
      this.rainMesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    this.clearVenue();
    this.jumbotron.dispose();
    this.ribbon.dispose();
  }
}
