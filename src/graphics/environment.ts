import * as THREE from 'three';
import type { VenueId } from '../types.ts';

export interface VenueEnvironmentBundle {
  envMap: THREE.Texture;
  backgroundColor: THREE.Color;
  fog: THREE.FogExp2;
  skyMesh: THREE.Mesh | null;
  dispose: () => void;
}

function createArenaSkyEnvScene(): THREE.Scene {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#090c14');

  // Subtle dark arena ceiling dome
  const domeGeo = new THREE.SphereGeometry(28, 24, 16);
  const domeMat = new THREE.MeshBasicMaterial({ color: '#111826', side: THREE.BackSide });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  // High-intensity overhead stadium lightboxes (simulate bright rafters for glossy court/glass reflections)
  const lightPanelGeo = new THREE.PlaneGeometry(5.5, 2.2);
  const warmWhite = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 4.2, 3.8), side: THREE.DoubleSide });
  const coolFill = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.8, 3.5), side: THREE.DoubleSide });

  const positions: Array<[number, number, number, boolean]> = [
    [-6, 16, 4, true],
    [6, 16, 4, true],
    [-6, 16, 10, false],
    [6, 16, 10, false],
    [0, 17, 1, true],
    [0, 17, 13, false],
  ];
  for (const [x, y, z, warm] of positions) {
    const m = new THREE.Mesh(lightPanelGeo, warm ? warmWhite : coolFill);
    m.position.set(x, y, z);
    m.rotation.x = Math.PI / 2;
    envScene.add(m);
  }

  // Subtle warm gold/crimson arena LED ribbon horizon glow
  const ringGeo = new THREE.CylinderGeometry(24, 24, 1.4, 32, 1, true);
  const ringMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.4, 0.75, 0.25),
    side: THREE.BackSide,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 4.5;
  envScene.add(ring);

  return envScene;
}

function createSunsetEnvScene(): THREE.Scene {
  const envScene = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(30, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(-0.62, 0.22, -0.75).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, -0.2, 1.0);
        vec3 zenith = vec3(0.14, 0.26, 0.52);
        vec3 midSky = vec3(0.74, 0.45, 0.34);
        vec3 horizon = vec3(1.18, 0.64, 0.28);
        vec3 ground = vec3(0.18, 0.14, 0.14);

        vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.28, h));
        col = mix(col, zenith, smoothstep(0.24, 0.85, h));
        if (h < 0.0) {
          col = mix(horizon * 0.65, ground, smoothstep(0.0, -0.18, h));
        }
        float sunDot = max(dot(d, uSunDir), 0.0);
        col += vec3(2.8, 1.7, 0.75) * pow(sunDot, 22.0);
        col += vec3(6.5, 4.6, 2.5) * smoothstep(0.996, 0.9992, sunDot);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));
  return envScene;
}

function createMidnightEnvScene(): THREE.Scene {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#070b14');
  const domeGeo = new THREE.SphereGeometry(28, 24, 16);
  const domeMat = new THREE.MeshBasicMaterial({ color: '#0b1220', side: THREE.BackSide });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  // Warm sodium streetlamp bulbs + cool urban skylight fill for wet puddle reflections
  const bulbGeo = new THREE.SphereGeometry(0.9, 12, 10);
  const sodiumMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6.2, 3.3, 1.1) });
  const moonMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 2.0, 3.0) });

  const lamps: Array<[number, number, number]> = [
    [-8.5, 6.2, 2.0],
    [8.5, 6.2, 2.0],
    [-8.5, 6.2, 10.8],
    [8.5, 6.2, 10.8],
  ];
  for (const [x, y, z] of lamps) {
    const m = new THREE.Mesh(bulbGeo, sodiumMat);
    m.position.set(x, y, z);
    envScene.add(m);
  }
  const moon = new THREE.Mesh(new THREE.SphereGeometry(2.4, 16, 12), moonMat);
  moon.position.set(6, 18, -10);
  envScene.add(moon);

  return envScene;
}

function createSunsetSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(140, 40, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(-0.62, 0.21, -0.75).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.15, 1.0);
        vec3 zenith = vec3(0.08, 0.16, 0.34);
        vec3 upper = vec3(0.28, 0.30, 0.48);
        vec3 warmMid = vec3(0.76, 0.38, 0.25);
        vec3 horizon = vec3(0.98, 0.56, 0.24);
        vec3 below = vec3(0.12, 0.10, 0.12);

        vec3 col = mix(horizon, warmMid, smoothstep(0.0, 0.16, h));
        col = mix(col, upper, smoothstep(0.14, 0.45, h));
        col = mix(col, zenith, smoothstep(0.42, 0.92, h));
        if (h < 0.0) {
          col = mix(horizon * 0.5, below, smoothstep(0.0, -0.14, h));
        }

        float sunCos = max(dot(d, uSunDir), 0.0);
        // Mie scattering halo + crisp solar disc
        col += vec3(1.05, 0.52, 0.18) * pow(sunCos, 10.0) * 0.65;
        col += vec3(1.5, 0.95, 0.45) * pow(sunCos, 64.0);
        col += vec3(2.4, 2.0, 1.45) * smoothstep(0.9985, 0.9996, sunCos);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'SunsetSkyDome';
  return mesh;
}

function createMidnightSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(140, 36, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uMoonDir: { value: new THREE.Vector3(0.32, 0.58, -0.74).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uMoonDir;
      varying vec3 vDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.15, 1.0);
        vec3 zenith = vec3(0.025, 0.038, 0.075);
        vec3 horizon = vec3(0.085, 0.092, 0.145);
        vec3 cityAmber = vec3(0.18, 0.11, 0.06);

        vec3 col = mix(horizon, zenith, smoothstep(0.0, 0.55, h));
        // Subtle urban light pollution near horizon
        col += cityAmber * exp(-abs(h) * 11.0) * 0.65;

        // Crisp subtle stars overhead
        if (h > 0.12) {
          float s = hash(floor(d * 260.0));
          float star = smoothstep(0.9965, 0.9995, s) * smoothstep(0.12, 0.45, h);
          col += vec3(0.75, 0.84, 1.0) * star;
        }

        // Cool moon glow
        float moonCos = max(dot(d, uMoonDir), 0.0);
        col += vec3(0.18, 0.26, 0.42) * pow(moonCos, 16.0);
        col += vec3(0.95, 0.98, 1.15) * smoothstep(0.9988, 0.9997, moonCos);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'MidnightSkyDome';
  return mesh;
}

export function buildVenueEnvironment(
  renderer: THREE.WebGLRenderer,
  venue: VenueId
): VenueEnvironmentBundle {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  let envScene: THREE.Scene;
  let backgroundColor: THREE.Color;
  let fog: THREE.FogExp2;
  let skyMesh: THREE.Mesh | null = null;

  if (venue === 'arena') {
    envScene = createArenaSkyEnvScene();
    backgroundColor = new THREE.Color('#090c14');
    fog = new THREE.FogExp2('#090c14', 0.012);
  } else if (venue === 'rooftop') {
    envScene = createSunsetEnvScene();
    backgroundColor = new THREE.Color('#4d383c');
    fog = new THREE.FogExp2('#6a4538', 0.0085);
    skyMesh = createSunsetSkyDome();
  } else {
    envScene = createMidnightEnvScene();
    backgroundColor = new THREE.Color('#090d16');
    fog = new THREE.FogExp2('#0c111c', 0.014);
    skyMesh = createMidnightSkyDome();
  }

  const renderTarget = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();

  // Dispose temporary env scene geometries & materials
  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
      else obj.material.dispose();
    }
  });

  return {
    envMap: renderTarget.texture,
    backgroundColor,
    fog,
    skyMesh,
    dispose: () => {
      renderTarget.dispose();
      if (skyMesh) {
        skyMesh.geometry.dispose();
        (skyMesh.material as THREE.Material).dispose();
      }
    },
  };
}
