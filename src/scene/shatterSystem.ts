import * as THREE from 'three';
import { HOOP, PHYSICS } from '../physics/constants.ts';

interface ShardState {
  mesh: THREE.Mesh;
  homePos: THREE.Vector3;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotAxis: THREE.Vector3;
  rotSpeed: number;
  settled: boolean;
}

interface DustParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scale: number;
  life: number;
  maxLife: number;
}

export class ShatterSystem {
  readonly group = new THREE.Group();

  private readonly shards: ShardState[] = [];
  private readonly shardMat: THREE.MeshPhysicalMaterial;
  private readonly dustMesh: THREE.InstancedMesh;
  private readonly dustMat: THREE.MeshPhysicalMaterial;
  private readonly dustParticles: DustParticle[] = [];

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();

  private active = false;
  private elapsed = 0;

  constructor() {
    this.group.name = 'BackboardShatterSystem';

    this.shardMat = new THREE.MeshPhysicalMaterial({
      color: '#dff2ff',
      roughness: 0.06,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      transparent: true,
      opacity: 0.78,
      envMapIntensity: 2.6,
      side: THREE.DoubleSide,
    });

    this.buildFacetedShards();

    const dustGeo = new THREE.OctahedronGeometry(0.013, 0);
    this.dustMat = new THREE.MeshPhysicalMaterial({
      color: '#f0f8ff',
      emissive: '#9bd8ff',
      emissiveIntensity: 0.35,
      roughness: 0.05,
      metalness: 0.15,
      transparent: true,
      opacity: 0.85,
    });
    const dustCount = 160;
    this.dustMesh = new THREE.InstancedMesh(dustGeo, this.dustMat, dustCount);
    this.dustMesh.frustumCulled = false;
    this.dustMesh.visible = false;
    this.group.add(this.dustMesh);

    for (let i = 0; i < dustCount; i++) {
      this.dustParticles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        scale: 1,
        life: 0,
        maxLife: 1.4,
      });
    }
  }

  private buildFacetedShards(): void {
    // Tile backboard inner glass area X in [-0.88, 0.88], Y in [2.935, 3.935]
    const cols = 11;
    const rows = 7;
    const minX = -HOOP.backboardHalfWidth + 0.035;
    const maxX = HOOP.backboardHalfWidth - 0.035;
    const minY = HOOP.backboardBottomY + 0.035;
    const maxY = HOOP.backboardTopY - 0.035;
    const spanX = maxX - minX;
    const spanY = maxY - minY;

    // Deterministic jittered grid vertices
    let seed = 424242;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const grid: Array<Array<[number, number]>> = [];
    for (let r = 0; r <= rows; r++) {
      const rowPts: Array<[number, number]> = [];
      for (let c = 0; c <= cols; c++) {
        const baseX = minX + (c / cols) * spanX;
        const baseY = minY + (r / rows) * spanY;
        const jx = c === 0 || c === cols ? 0 : (rng() - 0.5) * (spanX / cols) * 0.52;
        const jy = r === 0 || r === rows ? 0 : (rng() - 0.5) * (spanY / rows) * 0.52;
        rowPts.push([baseX + jx, baseY + jy]);
      }
      grid.push(rowPts);
    }

    const addTriShard = (p0: [number, number], p1: [number, number], p2: [number, number]) => {
      const cx = (p0[0] + p1[0] + p2[0]) / 3;
      const cy = (p0[1] + p1[1] + p2[1]) / 3;

      const shape = new THREE.Shape();
      shape.moveTo(p0[0] - cx, p0[1] - cy);
      shape.lineTo(p1[0] - cx, p1[1] - cy);
      shape.lineTo(p2[0] - cx, p2[1] - cy);
      shape.closePath();

      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: 0.011,
        bevelEnabled: false,
        steps: 1,
      });
      geo.translate(0, 0, -0.0055);

      const mesh = new THREE.Mesh(geo, this.shardMat);
      mesh.visible = false;
      mesh.castShadow = true;
      const homePos = new THREE.Vector3(cx, cy, HOOP.backboardFrontZ - 0.012);
      mesh.position.copy(homePos);
      this.group.add(mesh);

      this.shards.push({
        mesh,
        homePos,
        pos: homePos.clone(),
        vel: new THREE.Vector3(),
        rotAxis: new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize(),
        rotSpeed: 4 + rng() * 14,
        settled: false,
      });
    };

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = grid[r][c];
        const b = grid[r][c + 1];
        const d = grid[r + 1][c + 1];
        const e = grid[r + 1][c];

        // Subdivide central shooter-square area into 4 finer shards for richer density near rim impact
        const cellCenterX = (a[0] + d[0]) * 0.5;
        const cellCenterY = (a[1] + d[1]) * 0.5;
        if (Math.abs(cellCenterX) < 0.42 && cellCenterY > 2.98 && cellCenterY < 3.65) {
          const mid: [number, number] = [
            cellCenterX + (rng() - 0.5) * 0.02,
            cellCenterY + (rng() - 0.5) * 0.02,
          ];
          addTriShard(a, b, mid);
          addTriShard(b, d, mid);
          addTriShard(d, e, mid);
          addTriShard(e, a, mid);
        } else if (rng() > 0.5) {
          addTriShard(a, b, d);
          addTriShard(a, d, e);
        } else {
          addTriShard(a, b, e);
          addTriShard(b, d, e);
        }
      }
    }
  }

  get isActive(): boolean {
    return this.active;
  }

  triggerShatter(impactPoint: THREE.Vector3, impactVelocity: THREE.Vector3): void {
    this.active = true;
    this.elapsed = 0;
    this.shardMat.opacity = 0.82;

    const baseFwd = Math.max(2.2, Math.abs(impactVelocity.z) * 0.48 + 1.8);

    for (let i = 0; i < this.shards.length; i++) {
      const s = this.shards[i];
      s.pos.copy(s.homePos);
      s.mesh.position.copy(s.pos);
      s.mesh.rotation.set(0, 0, 0);
      s.mesh.visible = true;
      s.settled = false;

      const dx = s.homePos.x - impactPoint.x;
      const dy = s.homePos.y - impactPoint.y;
      const dist = Math.hypot(dx, dy) + 0.14;
      const falloff = 1.0 / (0.45 + dist * 1.45);

      const radialSpeed = (2.8 + Math.random() * 4.4) * falloff;
      const nx = dx / dist;
      const ny = dy / dist;

      s.vel.set(
        nx * radialSpeed + impactVelocity.x * 0.25 + (Math.random() - 0.5) * 1.8,
        ny * radialSpeed + 0.9 + Math.random() * 2.2,
        baseFwd * (0.55 + Math.random() * 0.95) * (0.65 + falloff * 0.45)
      );
      s.rotAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      s.rotSpeed = 5 + Math.random() * 16;
    }

    // Launch sparkling glass dust particles
    this.dustMesh.visible = true;
    for (let i = 0; i < this.dustParticles.length; i++) {
      const p = this.dustParticles[i];
      p.active = true;
      p.life = 0;
      p.maxLife = 1.0 + Math.random() * 1.2;
      p.scale = 0.6 + Math.random() * 1.4;
      p.pos.set(
        impactPoint.x + (Math.random() - 0.5) * 1.2,
        Math.min(HOOP.backboardTopY - 0.05, Math.max(HOOP.backboardBottomY + 0.05, impactPoint.y + (Math.random() - 0.5) * 0.7)),
        HOOP.backboardFrontZ + 0.01
      );
      p.vel.set(
        (Math.random() - 0.5) * 5.2,
        (Math.random() - 0.25) * 4.4,
        1.5 + Math.random() * 5.2
      );
    }
    this.syncDustInstances();
  }

  update(dt: number): void {
    if (!this.active) return;
    this.elapsed += dt;

    // Update crystalline shards
    for (let i = 0; i < this.shards.length; i++) {
      const s = this.shards[i];
      if (!s.settled) {
        s.vel.y -= PHYSICS.gravity * dt;
        s.pos.addScaledVector(s.vel, dt);

        if (s.pos.y <= 0.012) {
          s.pos.y = 0.012;
          s.vel.y = -s.vel.y * 0.26;
          s.vel.x *= 0.68;
          s.vel.z *= 0.68;
          s.rotSpeed *= 0.45;
          if (Math.abs(s.vel.y) < 0.35 && Math.hypot(s.vel.x, s.vel.z) < 0.25) {
            s.settled = true;
            s.vel.set(0, 0, 0);
          }
        }
        s.mesh.position.copy(s.pos);
        s.mesh.rotateOnAxis(s.rotAxis, s.rotSpeed * dt);
      }
    }

    // Gentle fade-out in final 0.8s before board reset
    if (this.elapsed > 2.6) {
      const fade = Math.max(0, 1 - (this.elapsed - 2.6) / 0.85);
      this.shardMat.opacity = 0.82 * fade;
    }

    // Update crystal dust glints
    let anyDust = false;
    for (let i = 0; i < this.dustParticles.length; i++) {
      const p = this.dustParticles[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      anyDust = true;
      p.vel.y -= PHYSICS.gravity * 0.55 * dt;
      p.vel.multiplyScalar(1 - 0.8 * dt);
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < 0.01) {
        p.pos.y = 0.01;
        p.vel.y = Math.abs(p.vel.y) * 0.3;
      }
    }
    this.dustMesh.visible = anyDust;
    if (anyDust) {
      this.syncDustInstances();
    }
  }

  private syncDustInstances(): void {
    this.tmpQuat.identity();
    for (let i = 0; i < this.dustParticles.length; i++) {
      const p = this.dustParticles[i];
      if (!p.active) {
        this.tmpScale.set(0, 0, 0);
        this.tmpMat.compose(p.pos, this.tmpQuat, this.tmpScale);
      } else {
        const s = p.scale * (1 - p.life / p.maxLife);
        this.tmpScale.set(s, s, s);
        this.tmpMat.compose(p.pos, this.tmpQuat, this.tmpScale);
      }
      this.dustMesh.setMatrixAt(i, this.tmpMat);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    this.active = false;
    this.elapsed = 0;
    this.dustMesh.visible = false;
    for (let i = 0; i < this.shards.length; i++) {
      this.shards[i].mesh.visible = false;
    }
  }

  dispose(): void {
    for (const s of this.shards) {
      s.mesh.geometry.dispose();
    }
    this.shardMat.dispose();
    this.dustMesh.geometry.dispose();
    this.dustMat.dispose();
  }
}
