import * as THREE from "three";
import { BEND, FOG_MIX, INK, type SharedUniforms } from "./toon";

export const LANE_WIDTH = 2.8;
export const LANE_X = [-LANE_WIDTH, 0, LANE_WIDTH] as const;
export const PAGE_LEFT = -6.1;
/** Le défilement boucle sur un multiple commun de tous les motifs du sol. */
export const SCROLL_LOOP = 1260;

const HASH = /* glsl */ `
  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 345.45));
    p += dot(p, p + 34.345);
    return fract(p.x * p.y);
  }
`;

const SURFACE_VERTEX = /* glsl */ `
  varying vec3 vWorld;
  ${BEND}
  void main() {
    vec3 w = (modelMatrix * vec4(position, 1.0)).xyz;
    vWorld = w;
    gl_Position = projectionMatrix * viewMatrix * vec4(bendWorld(w), 1.0);
  }
`;

/** La piste : une page de cahier géante qui défile sous le coureur. */
export function createTrack(shared: SharedUniforms) {
  const geometry = new THREE.PlaneGeometry(11.4, 120, 1, 160);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    vertexShader: SURFACE_VERTEX,
    fragmentShader: /* glsl */ `
      uniform float uScroll;
      uniform float uLaneX;
      uniform float uLaneGlow;
      uniform vec3 uInk;
      varying vec3 vWorld;
      ${FOG_MIX}
      ${HASH}
      float line(float v, float w) {
        float aa = fwidth(v);
        return 1.0 - smoothstep(w, w + aa, abs(v));
      }
      void main() {
        float x = vWorld.x;
        float s = vWorld.z - uScroll;
        vec3 c = vec3(0.985, 0.975, 1.0);

        // Grain du papier, façon coups de feutre : c'est lui qui donne la vitesse.
        vec2 cell = vec2(1.5, 0.9);
        vec2 id = floor(vec2(x, s) / cell);
        vec2 f = fract(vec2(x, s) / cell) - 0.5;
        float h = hash(mod(id, 1400.0));
        float h2 = hash(mod(id, 1400.0) + 17.0);
        vec2 q = f - (vec2(h, h2) - 0.5) * 0.4;
        q.y += q.x * (h - 0.5) * 0.7;
        float blob = length(q * vec2(2.6 + h * 2.5, 6.0 + h2 * 5.0));
        float fleck = (1.0 - smoothstep(0.9, 1.0, blob)) * step(0.45, h2);
        c = mix(c, h > 0.5 ? vec3(0.9, 0.89, 0.98) : vec3(1.0), fleck * (1.0 - smoothstep(14.0, 34.0, -vWorld.z)));

        float glow = 1.0 - smoothstep(1.3, 1.36, abs(x - uLaneX));
        c = mix(c, vec3(1.0, 0.86, 0.42), glow * uLaneGlow);

        float ruleDist = abs(fract(s / 1.4) - 0.5) * 1.4;
        float rule = 1.0 - smoothstep(0.022, 0.022 + fwidth(s), ruleDist);
        c = mix(c, vec3(0.6, 0.74, 1.0), rule * 0.75);
        c = mix(c, vec3(1.0, 0.36, 0.47), line(x + 4.75, 0.045));

        float lanes = max(line(abs(x) - 1.4, 0.065), line(abs(x) - 4.2, 0.065));
        c = mix(c, uInk, lanes);
        float hole = length(vec2(x + 5.55, (fract(s / 0.9) - 0.5) * 0.9));
        c = mix(c, uInk, 1.0 - smoothstep(0.13, 0.13 + fwidth(x), hole));
        float border = max(smoothstep(5.22, 5.24, x), smoothstep(6.02, 6.04, -x));
        c = mix(c, uInk, border);
        if (x > 5.34 || x < -6.14) discard;
        gl_FragColor = vec4(applyFog(c, vWorld.z), 1.0);
      }
    `,
    uniforms: {
      ...shared,
      uBend: { value: 1 },
      uLaneX: { value: 0 },
      uLaneGlow: { value: 0 },
      uInk: { value: new THREE.Color("#2b2275") },
    },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(-0.4, 0, -48);
  mesh.frustumCulled = false;
  return { mesh, material };
}

export function createGround(shared: SharedUniforms) {
  const geometry = new THREE.PlaneGeometry(260, 130, 1, 120);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    vertexShader: SURFACE_VERTEX,
    fragmentShader: /* glsl */ `
      uniform float uScroll;
      varying vec3 vWorld;
      ${FOG_MIX}
      ${HASH}
      vec3 craters(vec3 c, vec2 p, float size, float amount) {
        vec2 id = floor(p / size);
        vec2 f = fract(p / size) - 0.5;
        float h = hash(mod(id, 1260.0 / size) + size);
        if (h > amount) return c;
        vec2 q = f - (vec2(hash(id + 3.1), h / amount) - 0.5) * 0.35;
        float r = 0.13 + 0.16 * hash(mod(id, 1260.0 / size) + 9.7);
        float d = length(q);
        float aa = fwidth(d) + 0.002;
        c = mix(c, vec3(0.86, 0.76, 1.0), 1.0 - smoothstep(r, r + aa, d));
        c = mix(c, vec3(0.58, 0.44, 0.88), 1.0 - smoothstep(r * 0.84, r * 0.84 + aa, d));
        c = mix(c, vec3(0.66, 0.52, 0.94), 1.0 - smoothstep(r * 0.76, r * 0.76 + aa, length(q - vec2(0.0, r * 0.14))));
        return c;
      }
      void main() {
        vec2 p = vec2(vWorld.x, vWorld.z - uScroll);
        vec3 c = vec3(0.74, 0.61, 0.98);
        c = craters(c, p, 9.0, 0.6);
        c = craters(c, p + 1.7, 3.0, 0.3);
        float shade = smoothstep(7.2, 5.0, abs(vWorld.x + 0.4));
        c *= 1.0 - 0.24 * step(0.15, shade);
        gl_FragColor = vec4(applyFog(c, vWorld.z), 1.0);
      }
    `,
    uniforms: { ...shared, uBend: { value: 1 } },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(0, -0.3, -52);
  mesh.frustumCulled = false;
  return mesh;
}

export function createSky(shared: SharedUniforms) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = (projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0)).xyww;
        gl_Position.z *= 0.99999;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vDir;
      ${HASH}
      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;
        vec3 c = mix(vec3(1.0, 0.85, 0.9), vec3(0.98, 0.66, 0.93), smoothstep(-0.24, -0.06, y));
        c = mix(c, vec3(0.62, 0.45, 0.98), smoothstep(-0.08, 0.13, y));
        c = mix(c, vec3(0.3, 0.22, 0.8), smoothstep(0.08, 0.42, y));
        c = mix(c, vec3(0.16, 0.12, 0.52), smoothstep(0.38, 0.85, y));

        float az = atan(d.x, -d.z);
        float ribbon = y - 0.2 - 0.07 * sin(az * 2.3 + 0.6) - 0.03 * sin(az * 5.1);
        c += vec3(0.16, 0.07, 0.12) * (1.0 - smoothstep(0.05, 0.055, abs(ribbon)));
        c += vec3(0.1, 0.06, 0.08) * (1.0 - smoothstep(0.022, 0.026, abs(ribbon - 0.015)));

        vec2 g = vec2(az, y) * 15.0;
        vec2 id = floor(g);
        vec2 f = fract(g) - 0.5;
        float h = hash(id);
        if (h > 0.45) {
          f -= (vec2(hash(id + 5.0), hash(id + 11.0)) - 0.5) * 0.6;
          float twinkle = 0.75 + 0.25 * sin(uTime * (1.5 + h * 2.0) + h * 40.0);
          float aa = fwidth(g.y);
          float dot1 = 1.0 - smoothstep(0.045 * twinkle, 0.045 * twinkle + aa, length(f));
          float spark = 0.0;
          if (h > 0.9) {
            vec2 a = abs(f);
            spark = 1.0 - smoothstep(0.0, aa * 1.5, sqrt(a.x) + sqrt(a.y) - 0.5 * twinkle);
          }
          c = mix(c, vec3(1.0, 0.98, 0.9), max(dot1, spark) * smoothstep(-0.02, 0.16, y));
        }
        gl_FragColor = vec4(c, 1.0);
      }
    `,
    uniforms: { uTime: shared.uTime },
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 32), material);
  mesh.renderOrder = 10;
  mesh.frustumCulled = false;
  return mesh;
}

/** Ombre ronde et pleine posée au sol, comme dans un dessin animé. */
export function createBlobMaterial(shared: SharedUniforms) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: SURFACE_VERTEX,
    fragmentShader: /* glsl */ `
      void main() { gl_FragColor = vec4(0.36, 0.22, 0.78, 0.45); }
    `,
    uniforms: { uCurve: shared.uCurve, uBend: { value: 1 } },
  });
}

export function createSignFaceMaterial(shared: SharedUniforms, map: THREE.Texture) {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      ${BEND}
      void main() {
        vUv = uv;
        vec3 w = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(bendWorld(w), 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      varying vec2 vUv;
      void main() { gl_FragColor = vec4(texture2D(map, vUv).rgb, 1.0); }
    `,
    uniforms: { uCurve: shared.uCurve, uBend: { value: 1 }, map: { value: map } },
  });
}

const FACE_W = 1024;
const FACE_H = 579;

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let current = "";
  // Un mot composé peut se couper après son trait d'union.
  for (const piece of text.trim().split(/\s+/).join(" ").match(/[^\s-]+-?\s?|-\s?/g) ?? []) {
    const word = piece.trimEnd();
    const joined = current.endsWith("-") && !current.endsWith(" -") ? current + word : `${current} ${word}`;
    const candidate = current ? joined : word;
    if (current && ctx.measureText(candidate).width > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function createSignFace() {
  const canvas = document.createElement("canvas");
  canvas.width = FACE_W;
  canvas.height = FACE_H;
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;

  /** Écrit la réponse dans la plus grande taille qui tient sur le panneau. */
  const draw = (text: string, fontFamily: string) => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, FACE_W, FACE_H);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 18;
    ctx.strokeRect(0, 0, FACE_W, FACE_H);

    const maxW = FACE_W - 84;
    const maxH = FACE_H - 70;
    let size = 180;
    let lines: string[] = [];
    for (; size > 44; size -= 4) {
      ctx.font = `700 ${size}px ${fontFamily}`;
      lines = wrap(ctx, text, maxW);
      const fits = lines.length * size * 1.08 <= maxH && lines.every((l) => ctx.measureText(l).width <= maxW);
      if (fits) break;
    }
    ctx.fillStyle = INK;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const lineHeight = size * 1.08;
    lines.forEach((l, i) => {
      ctx.fillText(l, FACE_W / 2, FACE_H / 2 + (i - (lines.length - 1) / 2) * lineHeight + size * 0.04, maxW);
    });
    texture.needsUpdate = true;
  };

  return { texture, draw };
}
