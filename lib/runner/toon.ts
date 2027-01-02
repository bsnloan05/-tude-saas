import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// Les couleurs sont écrites telles quelles à l'écran par nos shaders : sans
// ça, three les convertirait en linéaire et la palette sortirait ternie.
THREE.ColorManagement.enabled = false;

export const INK = "#1d1548";
const FOG = "#c9a5f5";

export interface SharedUniforms {
  uCurve: { value: THREE.Vector2 };
  uScroll: { value: number };
  uTime: { value: number };
  uFog: { value: THREE.Color };
}

export function createSharedUniforms(): SharedUniforms {
  return {
    uCurve: { value: new THREE.Vector2(0, 0.004) },
    uScroll: { value: 0 },
    uTime: { value: 0 },
    uFog: { value: new THREE.Color(FOG) },
  };
}

// Monde courbé : tout ce qui est loin plonge derrière l'horizon, ce qui évite
// de voir le bord du sol ou les objets apparaître d'un coup.
export const BEND = /* glsl */ `
  uniform vec2 uCurve;
  uniform float uBend;
  vec3 bendWorld(vec3 w) {
    float d = max(0.0, -w.z);
    w.x += uCurve.x * d * d * uBend;
    w.y -= uCurve.y * d * d * uBend;
    return w;
  }
`;

export const FOG_MIX = /* glsl */ `
  uniform vec3 uFog;
  uniform float uBend;
  vec3 applyFog(vec3 c, float z) {
    return mix(c, uFog, smoothstep(26.0, 62.0, -z) * 0.85 * uBend);
  }
`;

const TOON_VERTEX = /* glsl */ `
  attribute vec3 aColor;
  attribute float aFlat;
  attribute vec3 aOutline;
  uniform float uOutline;
  varying vec3 vColor;
  varying vec3 vNormalW;
  varying float vFlat;
  varying float vZ;
  ${BEND}
  void main() {
    mat4 m = modelMatrix;
    vColor = aColor;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
    #endif
    #ifdef USE_INSTANCING_COLOR
      vColor *= instanceColor;
    #endif
    vec3 w = (m * vec4(position, 1.0)).xyz;
    vNormalW = normalize(mat3(m) * normal);
    vFlat = aFlat;
    vZ = w.z;
    w = bendWorld(w);
    if (uOutline > 0.0) {
      float dist = distance(w, cameraPosition);
      vec3 o = mat3(m) * aOutline;
      w += o / max(length(o), 0.0001) * clamp(dist * 0.0034, 0.018, 0.075) * uOutline;
    }
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }
`;

const TOON_FRAGMENT = /* glsl */ `
  uniform vec3 uTint;
  uniform float uTintAmount;
  varying vec3 vColor;
  varying vec3 vNormalW;
  varying float vFlat;
  varying float vZ;
  ${FOG_MIX}
  void main() {
    vec3 base = mix(vColor, uTint, uTintAmount);
    vec3 n = normalize(vNormalW);
    float l = dot(n, normalize(vec3(-0.45, 0.8, 0.55)));
    float lit = smoothstep(0.0, 0.05, l - 0.08);
    vec3 shaded = base * mix(vec3(0.7, 0.63, 0.88), vec3(1.0), lit);
    shaded += (1.0 - base) * smoothstep(0.9, 0.93, l) * 0.22;
    gl_FragColor = vec4(applyFog(mix(shaded, base, vFlat), vZ), 1.0);
  }
`;

const INK_FRAGMENT = /* glsl */ `
  uniform vec3 uInk;
  varying float vZ;
  ${FOG_MIX}
  void main() {
    gl_FragColor = vec4(applyFog(uInk, vZ), 1.0);
  }
`;

export function createToonMaterial(shared: SharedUniforms, bend = 1): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: TOON_VERTEX,
    fragmentShader: TOON_FRAGMENT,
    uniforms: {
      ...shared,
      uBend: { value: bend },
      uOutline: { value: 0 },
      uTint: { value: new THREE.Color("#ffffff") },
      uTintAmount: { value: 0 },
    },
  });
}

export function createInkMaterial(shared: SharedUniforms, bend = 1, width = 1): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: TOON_VERTEX,
    fragmentShader: INK_FRAGMENT,
    side: THREE.BackSide,
    uniforms: {
      ...shared,
      uBend: { value: bend },
      uOutline: { value: width },
      uInk: { value: new THREE.Color(INK) },
    },
  });
}

interface PartOptions {
  at?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
  /** Couleur pleine, sans ombrage (flammes, reflets, nuages). */
  flat?: boolean;
  /** Détail trop fin pour porter un contour. */
  bare?: boolean;
}

// Normales lissées par position : sans elles, le contour extrudé s'ouvre à
// chaque arête vive (coins de livres, de panneaux...).
function outlineNormals(geometry: THREE.BufferGeometry): THREE.BufferAttribute {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const buckets = new Map<string, { sum: THREE.Vector3; seen: Set<string> }>();
  const keys: string[] = [];
  const n = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const key = `${position.getX(i).toFixed(3)},${position.getY(i).toFixed(3)},${position.getZ(i).toFixed(3)}`;
    keys.push(key);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { sum: new THREE.Vector3(), seen: new Set() };
      buckets.set(key, bucket);
    }
    n.fromBufferAttribute(normal, i);
    const normalKey = `${n.x.toFixed(1)},${n.y.toFixed(1)},${n.z.toFixed(1)}`;
    if (!bucket.seen.has(normalKey)) {
      bucket.seen.add(normalKey);
      bucket.sum.add(n);
    }
  }
  const out = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    n.copy(buckets.get(keys[i])!.sum);
    if (n.lengthSq() < 1e-6) n.fromBufferAttribute(normal, i);
    n.normalize().toArray(out, i * 3);
  }
  return new THREE.BufferAttribute(out, 3);
}

export function part(source: THREE.BufferGeometry, color: string, options: PartOptions = {}): THREE.BufferGeometry {
  const geometry = source.index ? source.toNonIndexed() : source.clone();
  source.dispose();
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(...(options.at ?? [0, 0, 0])),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...(options.rot ?? [0, 0, 0]))),
    new THREE.Vector3(...(options.scale ?? [1, 1, 1])),
  );
  geometry.applyMatrix4(matrix);
  for (const name of Object.keys(geometry.attributes)) {
    if (name !== "position" && name !== "normal") geometry.deleteAttribute(name);
  }
  geometry.clearGroups();
  const count = geometry.getAttribute("position").count;
  const c = new THREE.Color(color);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) c.toArray(colors, i * 3);
  geometry.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("aFlat", new THREE.BufferAttribute(new Float32Array(count).fill(options.flat ? 1 : 0), 1));
  geometry.setAttribute(
    "aOutline",
    options.bare ? new THREE.BufferAttribute(new Float32Array(count * 3), 3) : outlineNormals(geometry),
  );
  return geometry;
}

/** Fusionne toutes les pièces d'un objet : un seul appel de rendu par modèle. */
export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}
