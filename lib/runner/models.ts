import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { merge, part } from "./toon";

const { PI } = Math;
const box = (w: number, h: number, d: number, r = 0.06) => new RoundedBoxGeometry(w, h, d, 2, r);
const ball = (r: number, detail = 20) => new THREE.SphereGeometry(r, detail, Math.round(detail * 0.7));
const tube = (top: number, bottom: number, h: number, sides = 18) => new THREE.CylinderGeometry(top, bottom, h, sides);

const SUIT = "#ffffff";
const SUIT_TRIM = "#ff7a4d";
const BAG = "#7c4dff";
const PAPER = "#fff6e0";

export function starGeometry(radius: number, depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? radius : radius * 0.55;
    const a = (i / 10) * PI * 2 + PI / 2;
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSize: radius * 0.14,
    bevelThickness: radius * 0.14,
    bevelSegments: 2,
  });
  geometry.translate(0, 0, -depth / 2);
  return geometry;
}

export const buildStar = () => merge([part(starGeometry(0.3, 0.1), "#ffcf33")]);

// --- Personnage : écolier astronaute, vu de dos (il court vers -z). ---

export const buildTorso = () =>
  merge([
    part(new THREE.CapsuleGeometry(0.34, 0.3, 6, 18), SUIT, { at: [0, 0.3, 0] }),
    part(new THREE.TorusGeometry(0.33, 0.06, 8, 20), SUIT_TRIM, { at: [0, 0.1, 0], rot: [PI / 2, 0, 0] }),
    part(box(0.62, 0.66, 0.34, 0.13), BAG, { at: [0, 0.36, 0.42] }),
    part(box(0.48, 0.28, 0.14, 0.06), "#9b78ff", { at: [0, 0.22, 0.6] }),
    part(box(0.12, 0.1, 0.06, 0.02), "#ffcf33", { at: [0, 0.34, 0.68] }),
    part(tube(0.055, 0.055, 0.42, 8), "#ffcf33", { at: [-0.16, 0.8, 0.5], rot: [0, 0, 0.12] }),
    part(new THREE.ConeGeometry(0.055, 0.12, 8), "#ffd9a8", { at: [-0.193, 1.07, 0.5], rot: [0, 0, 0.12] }),
    part(box(0.12, 0.46, 0.04, 0.01), "#4dd6c1", { at: [0.15, 0.8, 0.5], rot: [0, 0, -0.14] }),
  ]);

export const buildHead = () =>
  merge([
    part(ball(0.47, 28), SUIT, { at: [0, 0.4, 0] }),
    part(ball(0.4, 24), "#2b2a7a", { at: [0, 0.4, -0.14], scale: [1, 0.82, 1] }),
    part(tube(0.13, 0.13, 0.1), SUIT_TRIM, { at: [-0.47, 0.4, 0], rot: [0, 0, PI / 2] }),
    part(tube(0.13, 0.13, 0.1), SUIT_TRIM, { at: [0.47, 0.4, 0], rot: [0, 0, PI / 2] }),
    part(tube(0.3, 0.34, 0.18), "#3b2f9e", { at: [0, 0.84, 0.02], rot: [-0.08, 0, 0.1] }),
    part(box(0.98, 0.07, 0.98, 0.03), "#4a3cc0", { at: [0, 0.96, 0.02], rot: [-0.08, PI / 4, 0.1] }),
    part(ball(0.055, 10), "#ffcf33", { at: [0, 1.02, 0.02] }),
    part(tube(0.022, 0.022, 0.44, 6), "#ffcf33", { at: [0.2, 1.0, 0.2], rot: [PI / 2, 0, 0.78] }),
    part(tube(0.022, 0.022, 0.26, 6), "#ffcf33", { at: [0.37, 0.87, 0.38] }),
    part(tube(0.03, 0.065, 0.16, 8), "#ffcf33", { at: [0.37, 0.7, 0.38] }),
  ]);

export const buildArm = () =>
  merge([
    part(new THREE.CapsuleGeometry(0.115, 0.26, 4, 12), SUIT, { at: [0, -0.18, 0] }),
    part(ball(0.14, 14), SUIT_TRIM, { at: [0, -0.4, 0] }),
  ]);

export const buildLeg = () =>
  merge([
    part(new THREE.CapsuleGeometry(0.145, 0.2, 4, 12), SUIT, { at: [0, -0.16, 0] }),
    part(box(0.29, 0.22, 0.4, 0.09), SUIT_TRIM, { at: [0, -0.4, -0.05] }),
  ]);

// --- Obstacles. ---

function rulerParts(width: number, y: number, z: number): THREE.BufferGeometry[] {
  const parts = [part(box(width, 0.62, 0.16, 0.04), "#ff9a3d", { at: [0, y, z] })];
  const count = Math.round(width / 0.2);
  for (let i = 1; i < count; i++) {
    const h = i % 5 === 0 ? 0.3 : 0.16;
    parts.push(
      part(new THREE.BoxGeometry(0.035, h, 0.02), "#7a2f12", {
        at: [-width / 2 + (i / count) * width, y + 0.31 - h / 2, z + 0.085],
        flat: true,
        bare: true,
      }),
    );
  }
  return parts;
}

/** Règle posée sur toute la largeur : impossible à contourner, il faut sauter. */
export const buildRulerWall = (width: number) => merge(rulerParts(width, 0.33, 0));

function pencilParts(length: number, color: string, at: [number, number, number], rot: [number, number, number]) {
  const r = 0.27;
  const spin = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot));
  const along = (y: number): [number, number, number] =>
    new THREE.Vector3(0, y, 0).applyQuaternion(spin).add(new THREE.Vector3(...at)).toArray() as [number, number, number];
  return [
    part(tube(r, r, length, 6), color, { at: along(0), rot }),
    part(new THREE.ConeGeometry(r, 0.5, 6), "#ffdcae", { at: along(length / 2 + 0.25), rot }),
    part(new THREE.ConeGeometry(r * 0.4, 0.2, 6), "#2b2a7a", { at: along(length / 2 + 0.42), rot }),
    part(tube(r * 1.04, r * 1.04, 0.16), "#cfd6f2", { at: along(-length / 2 - 0.06), rot }),
    part(tube(r, r, 0.24), "#ff7fa8", { at: along(-length / 2 - 0.24), rot }),
  ];
}

export const buildPencil = () => merge(pencilParts(1.35, "#ffcf33", [-0.05, 0.28, 0], [0, 0.12, -PI / 2]));

export const buildEraser = () =>
  merge([
    part(box(1.0, 0.68, 0.72, 0.12), "#ff7fa8", { at: [0.5, 0.35, 0] }),
    part(box(1.15, 0.74, 0.78, 0.05), "#3f8cff", { at: [-0.35, 0.37, 0] }),
    part(box(0.26, 0.75, 0.79, 0.04), "#ffffff", { at: [-0.35, 0.37, 0] }),
  ]);

export const buildMeteor = () =>
  merge([
    part(new THREE.IcosahedronGeometry(0.66, 1), "#8a5bd6", { at: [0, 0.6, 0] }),
    part(ball(0.19, 12), "#5f3aa8", { at: [-0.24, 0.84, 0.46], scale: [1, 1, 0.5] }),
    part(ball(0.13, 12), "#5f3aa8", { at: [0.3, 0.55, 0.53], scale: [1, 1, 0.5] }),
    part(ball(0.11, 12), "#5f3aa8", { at: [-0.06, 0.34, 0.56], scale: [1, 1, 0.5] }),
    part(new THREE.ConeGeometry(0.24, 0.6, 7), "#ff8a3d", { at: [-0.36, 1.25, -0.25], rot: [-0.3, 0, 0.35], flat: true }),
    part(new THREE.ConeGeometry(0.3, 0.9, 7), "#ffb52e", { at: [0.05, 1.42, -0.3], rot: [-0.3, 0, 0], flat: true }),
    part(new THREE.ConeGeometry(0.2, 0.5, 7), "#ff8a3d", { at: [0.42, 1.18, -0.25], rot: [-0.3, 0, -0.4], flat: true }),
  ]);

const BOOK_COLORS = ["#ff5f7e", "#2ec4b6", "#3f8cff", "#ffb52e", "#9b5cff", "#ff8a3d"];

function bookParts(w: number, h: number, d: number, y: number, spin: number, color: string, mark: string) {
  const rot: [number, number, number] = [0, spin, 0];
  const turn = (x: number, z: number): [number, number] => [
    x * Math.cos(spin) + z * Math.sin(spin),
    -x * Math.sin(spin) + z * Math.cos(spin),
  ];
  const cover = h * 0.16;
  const at = (x: number, dy: number, z: number): [number, number, number] => {
    const [rx, rz] = turn(x, z);
    return [rx, y + dy, rz];
  };
  return [
    part(box(w, cover, d, cover * 0.45), color, { at: at(0, cover / 2, 0), rot }),
    part(box(w, cover, d, cover * 0.45), color, { at: at(0, h - cover / 2, 0), rot }),
    part(new THREE.BoxGeometry(w * 0.9, h - cover * 1.8, d * 0.9), PAPER, { at: at(0, h / 2, 0), rot }),
    part(new THREE.BoxGeometry(w * 0.9, h * 0.035, d * 0.01), "#d9c6a0", { at: at(0, h * 0.4, d * 0.455), rot, flat: true, bare: true }),
    part(new THREE.BoxGeometry(w * 0.9, h * 0.035, d * 0.01), "#d9c6a0", { at: at(0, h * 0.62, d * 0.455), rot, flat: true, bare: true }),
    part(new THREE.BoxGeometry(w * 0.12, h * 0.95, 0.05), mark, { at: at(w * 0.22, h * 0.3, d * 0.47), rot }),
  ];
}

/** Pile trop haute pour être sautée : il faut changer de voie. */
export const buildBookBlock = () =>
  merge([
    ...bookParts(1.95, 0.72, 1.3, 0, 0.08, "#ff5f7e", "#ffcf33"),
    ...bookParts(1.75, 0.66, 1.2, 0.73, -0.14, "#2ec4b6", "#ff7fa8"),
    ...bookParts(1.85, 0.72, 1.2, 1.4, 0.1, "#3f8cff", "#ffcf33"),
  ]);

/** Règle tenue en l'air par deux crayons : il faut glisser dessous. */
export const buildOverheadBar = () =>
  merge([
    ...rulerParts(2.5, 1.62, 0),
    part(tube(0.1, 0.1, 2.1, 6), "#7c4dff", { at: [-1.12, 1.05, -0.05] }),
    part(tube(0.1, 0.1, 2.1, 6), "#7c4dff", { at: [1.12, 1.05, -0.05] }),
    part(ball(0.15, 12), "#ffcf33", { at: [-1.12, 2.18, -0.05] }),
    part(ball(0.15, 12), "#ffcf33", { at: [1.12, 2.18, -0.05] }),
  ]);

// --- Panneaux de réponse. ---

export const SIGN = { width: 2.56, height: 1.56, y: 3.0, faceWidth: 2.3, faceHeight: 1.3 };

export const buildSignFrame = () =>
  merge([part(box(SIGN.width, SIGN.height, 0.2, 0.1), "#7c4dff", { at: [0, SIGN.y, 0] })]);

export function buildSignPosts(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const x of [-0.95, 0.95]) {
    for (let i = 0; i < 6; i++) {
      parts.push(part(tube(0.1, 0.1, 0.4, 12), i % 2 === 0 ? "#ff5f7e" : "#ffffff", { at: [x, 0.2 + i * 0.4, -0.05] }));
    }
    parts.push(part(ball(0.2, 14), "#ffffff", { at: [x, 0.02, -0.05], scale: [1.3, 0.6, 1.3] }));
  }
  return merge(parts);
}

// --- Décor géant sur les côtés. ---

export function buildBookTower(seed: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  let y = -0.3;
  const count = 3 + (seed % 3);
  for (let i = 0; i < count; i++) {
    const h = 0.85 + ((seed * 7 + i * 5) % 4) * 0.14;
    const color = BOOK_COLORS[(seed + i) % BOOK_COLORS.length];
    const mark = BOOK_COLORS[(seed + i + 3) % BOOK_COLORS.length];
    const spin = (((seed * 3 + i * 4) % 7) - 3) * 0.07;
    parts.push(...bookParts(3.6 - i * 0.28, h, 2.7 - i * 0.16, y, spin, color, mark));
    y += h + 0.01;
  }
  return merge(parts);
}

export const buildPencilPot = () =>
  merge([
    part(tube(1.15, 0.95, 2.1, 24), "#2ec4b6", { at: [0, 0.75, 0] }),
    part(new THREE.TorusGeometry(1.15, 0.12, 10, 28), "#7ff0df", { at: [0, 1.8, 0], rot: [PI / 2, 0, 0] }),
    part(starGeometry(0.42, 0.06), "#ffffff", { at: [0, 0.8, 1.06], rot: [-0.09, 0, 0] }),
    ...pencilParts(2.4, "#ffcf33", [-0.45, 2.5, 0.1], [0, 0, 0.16]),
    ...pencilParts(2.8, "#ff5f7e", [0.15, 2.7, -0.35], [-0.08, 0, -0.05]),
    ...pencilParts(2.2, "#3f8cff", [0.55, 2.4, 0.2], [0.05, 0, -0.24]),
  ]);

export const buildRocket = () =>
  merge([
    part(
      new THREE.LatheGeometry(
        [
          [0, -0.1], [0.6, 0], [0.86, 0.7], [0.92, 1.5], [0.78, 2.5], [0.46, 3.3], [0, 3.9],
        ].map(([x, y]) => new THREE.Vector2(x, y)),
        26,
      ),
      "#ffffff",
      { at: [0, 0.7, 0] },
    ),
    part(new THREE.ConeGeometry(0.66, 1.25, 26), "#ff5f7e", { at: [0, 4.2, 0] }),
    part(new THREE.TorusGeometry(0.38, 0.11, 10, 22), "#ffcf33", { at: [0, 2.6, 0.82], rot: [-0.14, 0, 0] }),
    part(ball(0.36, 18), "#57c7ff", { at: [0, 2.6, 0.72], scale: [1, 1, 0.5] }),
    ...[0, 1, 2].map((i) => {
      const a = (i / 3) * PI * 2 + PI / 6;
      return part(box(0.22, 1.5, 0.95, 0.1), "#ff5f7e", {
        at: [Math.sin(a) * 1.05, 0.75, Math.cos(a) * 1.05],
        rot: [0, a, 0],
      });
    }),
    part(tube(0.42, 0.6, 0.4), "#4a3cc0", { at: [0, 0.5, 0] }),
  ]);

export const buildGlobe = () =>
  merge([
    part(tube(0.85, 1.0, 0.3, 24), "#9b5cff", { at: [0, -0.1, 0] }),
    part(tube(0.13, 0.18, 1.0, 12), "#ffcf33", { at: [0, 0.5, 0] }),
    part(new THREE.TorusGeometry(1.5, 0.1, 10, 36, PI * 1.15), "#ffcf33", { at: [0, 2.35, 0], rot: [0, 0, PI * 0.9] }),
    part(ball(1.3, 30), "#3fa9ff", { at: [0, 2.35, 0] }),
    ...(
      [
        [-0.45, 0.45, 1.05, 0.5], [0.15, 0.1, 1.2, 0.36], [0.55, -0.5, 1.0, 0.42], [-0.75, -0.35, 0.95, 0.34], [0.8, 0.7, 0.72, 0.34],
      ] as const
    ).map(([x, y, z, r]) => {
      const dir = new THREE.Vector3(x, y, z).normalize().multiplyScalar(1.14);
      return part(ball(r, 14), "#5fe08a", { at: [dir.x, 2.35 + dir.y, dir.z] });
    }),
  ]);

export const buildFlag = () =>
  merge([
    part(ball(1.1, 20), "#d9c8ff", { at: [0, -0.5, 0], scale: [1.4, 0.7, 1.2] }),
    part(tube(0.08, 0.08, 3.4, 10), "#ffffff", { at: [0, 1.7, 0] }),
    part(ball(0.17, 12), "#ffcf33", { at: [0, 3.45, 0] }),
    part(box(1.7, 1.05, 0.1, 0.04), "#ff5f7e", { at: [0.9, 2.75, 0] }),
    part(starGeometry(0.28, 0.05), "#ffffff", { at: [0.9, 2.75, 0.07] }),
  ]);

export const buildAsteroid = () =>
  merge([
    part(new THREE.IcosahedronGeometry(0.8, 1), "#b79bf0", { scale: [1.25, 0.9, 1] }),
    part(ball(0.26, 12), "#8f6fd6", { at: [0.25, 0.25, 0.68], scale: [1, 1, 0.45] }),
    part(ball(0.17, 12), "#8f6fd6", { at: [-0.45, -0.1, 0.66], scale: [1, 1, 0.45] }),
  ]);

/** Anneau de la spirale du cahier. */
export const buildSpiralRing = () =>
  merge([
    part(new THREE.TorusGeometry(0.42, 0.055, 6, 14, PI * 1.1), "#eef0ff", { at: [0, -0.02, 0], rot: [0, 0, -0.15] }),
  ]);

// --- Arrière-plan lointain. ---

export const buildRingedPlanet = () =>
  merge([
    part(ball(5, 40), "#ffb56b"),
    part(new THREE.TorusGeometry(5.0, 0.32, 8, 48), "#ff8f5c", { at: [0, 0.9, 0], rot: [PI / 2, 0, 0], scale: [0.98, 0.98, 1] }),
    part(new THREE.TorusGeometry(4.5, 0.3, 8, 48), "#ffd08f", { at: [0, -2, 0], rot: [PI / 2, 0, 0], scale: [1.0, 1.0, 1] }),
    part(new THREE.TorusGeometry(7.6, 0.75, 6, 64), "#ffe9c9", { rot: [PI / 2, 0, 0], scale: [1, 1, 0.16] }),
  ]);

export const buildCraterPlanet = () =>
  merge([
    part(ball(3.8, 36), "#6fe3d6"),
    ...(
      [
        [-0.4, 0.5, 0.9, 0.95], [0.55, 0.1, 0.9, 0.7], [-0.1, -0.5, 0.95, 0.8], [0.35, 0.75, 0.6, 0.45],
      ] as const
    ).map(([x, y, z, r]) => {
      const dir = new THREE.Vector3(x, y, z).normalize().multiplyScalar(3.55);
      return part(ball(r, 16), "#3fbdb5", { at: [dir.x, dir.y, dir.z] });
    }),
  ]);

export function buildCloudBank(seed: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    const r = 2.4 + Math.sin(t * PI) * 3.2 + ((seed * 13 + i * 7) % 5) * 0.35;
    parts.push(part(ball(r, 22), "#ffffff", { at: [(t - 0.5) * 24, r * 0.35, ((i * 3) % 4) * 0.5], flat: true }));
  }
  return merge(parts);
}

export const buildPuff = () => merge([part(ball(0.5, 16), "#ffffff", { flat: true })]);
