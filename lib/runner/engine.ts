import * as THREE from "three";
import * as models from "./models";
import { createInkMaterial, createSharedUniforms, createToonMaterial } from "./toon";
import {
  LANE_X,
  PAGE_LEFT,
  SCROLL_LOOP,
  createBlobMaterial,
  createGround,
  createSignFace,
  createSignFaceMaterial,
  createSky,
  createTrack,
} from "./world";

export interface RunnerGate {
  question: string;
  options: [string, string, string];
  correctIndex: 0 | 1 | 2;
}

export type PopupTone = "star" | "good" | "bad";

export interface RunnerEvents {
  onScore: (score: number, combo: number) => void;
  onLives: (lives: number) => void;
  onGate: (gate: RunnerGate | null) => void;
  onAnswer: (correct: boolean, answer: string) => void;
  onPopup: (text: string, tone: PopupTone, x: number, y: number) => void;
  onHit: () => void;
  onGameOver: (score: number) => void;
  /** Appelés à chaque image : à relier au DOM directement, pas à un état React. */
  onGateProgress: (remaining: number) => void;
  onBoost: (amount: number) => void;
}

export interface Runner {
  start: () => void;
  move: (direction: -1 | 1) => void;
  jump: () => void;
  duck: (held: boolean) => void;
  dispose: () => void;
}

// Distances en unités de scène, vitesses en unités par seconde.
const SPAWN_Z = -60;
const RECYCLE_Z = 9;
const BASE_SPEED = 13;
const MAX_SPEED = 19;
const GATE_SPEED = 1.5;
const BOOST_SPEED = 9;
const BOOST_TIME = 1.1;
const ROW_GAP = 15;
const JUMP_VELOCITY = 11.2;
const GRAVITY = 35;
const CLEAR_HEIGHT = 0.4;
const SLIDE_MIN = 0.55;
const JUMP_BUFFER = 0.16;
const INVINCIBLE_TIME = 1.3;
const STAR_POINTS = 5;
const GATE_POINTS = 25;
const MAX_COMBO = 5;
const MAX_STARS = 70;
const MAX_PUFFS = 180;
const RING_GAP = 0.9;
const RING_COUNT = 90;
const PLAYER_SCALE = 0.92;

type ObstacleKind = "ruler" | "pencil" | "eraser" | "meteor" | "book" | "bar";
type Avoid = "jump" | "duck" | "dodge";

interface Obstacle {
  kind: ObstacleKind;
  avoid: Avoid;
  /** null : occupe les trois voies. */
  lane: number | null;
  group: THREE.Group;
  z: number;
  resolved: boolean;
  knocked: number;
  active: boolean;
}

interface Star {
  x: number;
  y: number;
  z: number;
  active: boolean;
}

interface Puff {
  p: THREE.Vector3;
  v: THREE.Vector3;
  life: number;
  max: number;
  size: number;
  gravity: number;
}

interface Sign {
  group: THREE.Group;
  frame: THREE.ShaderMaterial;
  face: ReturnType<typeof createSignFace>;
}

const damp = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt));
const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

export function createRunner(
  container: HTMLElement,
  options: { events: RunnerEvents; nextGate: () => RunnerGate | null; fontFamily: string; calm: boolean },
): Runner {
  const { events } = options;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.domElement.style.display = "block";
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 260);
  const shared = createSharedUniforms();
  const toon = createToonMaterial(shared);
  const ink = createInkMaterial(shared);
  const farToon = createToonMaterial(shared, 0);
  const blobMaterial = createBlobMaterial(shared);
  const blobGeometry = new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2);

  const actor = (geometry: THREE.BufferGeometry, material = toon, outline: THREE.Material | null = ink) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    if (outline) {
      const shell = new THREE.Mesh(geometry, outline);
      shell.frustumCulled = false;
      mesh.add(shell);
    }
    return mesh;
  };
  const blob = (width: number, depth: number, y = 0.02) => {
    const mesh = new THREE.Mesh(blobGeometry, blobMaterial);
    mesh.scale.set(width, 1, depth);
    mesh.position.y = y;
    mesh.frustumCulled = false;
    return mesh;
  };

  // --- Décor fixe. ---
  const sky = createSky(shared);
  const track = createTrack(shared);
  scene.add(sky, createGround(shared), track.mesh);

  const backdrop = new THREE.Group();
  const ringed = actor(models.buildRingedPlanet(), farToon, null);
  ringed.position.set(-44, 13, -82);
  ringed.rotation.set(0.35, 0, 0.38);
  ringed.scale.setScalar(1.25);
  const cratered = actor(models.buildCraterPlanet(), farToon, null);
  cratered.position.set(43, 20, -88);
  cratered.scale.setScalar(1.3);
  backdrop.add(ringed, cratered);
  const clouds: THREE.Object3D[] = [];
  for (let i = 0; i < 7; i++) {
    const cloud = actor(models.buildCloudBank(i), farToon, null);
    cloud.position.set((i - 3) * 27, -18 - (i % 2) * 2, -92 - (i % 3) * 4);
    clouds.push(cloud);
    backdrop.add(cloud);
  }
  scene.add(backdrop);

  const rings = new THREE.InstancedMesh(models.buildSpiralRing(), toon, RING_COUNT);
  const ringOutline = new THREE.InstancedMesh(rings.geometry, ink, RING_COUNT);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < RING_COUNT; i++) {
    dummy.position.set(PAGE_LEFT + 0.12, 0.03, 8 - i * RING_GAP);
    dummy.updateMatrix();
    rings.setMatrixAt(i, dummy.matrix);
    ringOutline.setMatrixAt(i, dummy.matrix);
  }
  rings.frustumCulled = false;
  ringOutline.frustumCulled = false;
  scene.add(rings, ringOutline);

  const SLOT = 10.5;
  const PER_SIDE = 9;
  const builders = [
    () => models.buildBookTower(1),
    models.buildPencilPot,
    () => models.buildBookTower(2),
    models.buildRocket,
    () => models.buildBookTower(5),
    models.buildGlobe,
    models.buildFlag,
  ];
  const sceneryGeometries = builders.map((build) => build());
  const scenery: THREE.Object3D[] = [];
  for (let i = 0; i < PER_SIDE * 2; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const row = Math.floor(i / 2);
    const group = new THREE.Group();
    const index = (row * 2 + (side > 0 ? 3 : 0)) % sceneryGeometries.length;
    const mesh = actor(sceneryGeometries[index]);
    mesh.rotation.y = -side * 0.28;
    mesh.scale.setScalar(1.05 + (row % 3) * 0.12);
    group.add(mesh, blob(2.5, 2.1));
    group.position.set(side * (9.6 + (row % 2) * 1.8) - 0.4, -0.28, 4 - row * SLOT - (side > 0 ? SLOT / 2 : 0));
    scene.add(group);
    scenery.push(group);
  }
  const asteroidGeometry = models.buildAsteroid();
  const asteroids: THREE.Object3D[] = [];
  for (let i = 0; i < 6; i++) {
    const rock = actor(asteroidGeometry);
    rock.position.set((i % 2 ? 1 : -1) * (13 + (i % 3) * 3), 6.5 + (i % 3) * 1.6, -i * 16);
    scene.add(rock);
    asteroids.push(rock);
  }

  // --- Coureur. ---
  const player = new THREE.Group();
  const rig = new THREE.Group();
  const torso = new THREE.Group();
  const head = actor(models.buildHead());
  head.position.set(0, 0.7, -0.1);
  const armGeometry = models.buildArm();
  const legGeometry = models.buildLeg();
  const arms = [-1, 1].map((side) => {
    const arm = actor(armGeometry);
    arm.position.set(side * 0.42, 0.5, 0);
    return arm;
  });
  const legs = [-1, 1].map((side) => {
    const leg = actor(legGeometry);
    leg.position.set(side * 0.18, 0.5, 0);
    return leg;
  });
  torso.position.y = 0.55;
  torso.add(actor(models.buildTorso()), head, ...arms);
  rig.add(torso, ...legs);
  rig.scale.setScalar(PLAYER_SCALE);
  const playerBlob = blob(0.72, 0.5, 0.03);
  player.add(rig);
  scene.add(player, playerBlob);

  // --- Réserves d'objets : rien n'est créé pendant la course. ---
  const obstacleSpecs: Record<
    ObstacleKind,
    { geometry: THREE.BufferGeometry; count: number; avoid: Avoid; shadow: [number, number] }
  > = {
    ruler: { geometry: models.buildRulerWall(8.3), count: 3, avoid: "jump", shadow: [4.2, 0.4] },
    pencil: { geometry: models.buildPencil(), count: 5, avoid: "jump", shadow: [1.2, 0.45] },
    eraser: { geometry: models.buildEraser(), count: 5, avoid: "jump", shadow: [1.15, 0.6] },
    meteor: { geometry: models.buildMeteor(), count: 5, avoid: "jump", shadow: [0.9, 0.65] },
    book: { geometry: models.buildBookBlock(), count: 9, avoid: "dodge", shadow: [1.2, 0.9] },
    bar: { geometry: models.buildOverheadBar(), count: 6, avoid: "duck", shadow: [1.3, 0.35] },
  };
  const obstacles: Obstacle[] = [];
  for (const kind of Object.keys(obstacleSpecs) as ObstacleKind[]) {
    const spec = obstacleSpecs[kind];
    for (let i = 0; i < spec.count; i++) {
      const group = new THREE.Group();
      group.add(actor(spec.geometry), blob(...spec.shadow));
      group.visible = false;
      scene.add(group);
      obstacles.push({ kind, avoid: spec.avoid, lane: 1, group, z: 0, resolved: false, knocked: 0, active: false });
    }
  }

  const starGeometry = models.buildStar();
  const starMesh = new THREE.InstancedMesh(starGeometry, toon, MAX_STARS);
  const starOutline = new THREE.InstancedMesh(starGeometry, ink, MAX_STARS);
  starMesh.frustumCulled = false;
  starOutline.frustumCulled = false;
  scene.add(starMesh, starOutline);
  const stars: Star[] = Array.from({ length: MAX_STARS }, () => ({ x: 0, y: 0, z: 0, active: false }));

  const puffMesh = new THREE.InstancedMesh(models.buildPuff(), toon, MAX_PUFFS);
  puffMesh.frustumCulled = false;
  const puffs: Puff[] = Array.from({ length: MAX_PUFFS }, () => ({
    p: new THREE.Vector3(),
    v: new THREE.Vector3(),
    life: 0,
    max: 1,
    size: 0,
    gravity: 0,
  }));
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  const tint = new THREE.Color("#ffffff");
  for (let i = 0; i < MAX_PUFFS; i++) {
    puffMesh.setMatrixAt(i, hidden);
    puffMesh.setColorAt(i, tint);
  }
  scene.add(puffMesh);

  const signFrame = models.buildSignFrame();
  const signPosts = models.buildSignPosts();
  const signPlane = new THREE.PlaneGeometry(models.SIGN.faceWidth, models.SIGN.faceHeight);
  const signs: Sign[] = LANE_X.map((x) => {
    const group = new THREE.Group();
    const frame = createToonMaterial(shared);
    const face = createSignFace();
    const plate = new THREE.Mesh(signPlane, createSignFaceMaterial(shared, face.texture));
    plate.position.set(0, models.SIGN.y, 0.115);
    plate.frustumCulled = false;
    group.add(actor(signFrame, frame), actor(signPosts), plate, blob(1.25, 0.25));
    group.position.x = x;
    group.visible = false;
    scene.add(group);
    return { group, frame, face };
  });
  const SIGN_IDLE = new THREE.Color("#7c4dff");
  const SIGN_ACTIVE = new THREE.Color("#ffb52e");
  const SIGN_GOOD = new THREE.Color("#2fd47a");
  const SIGN_BAD = new THREE.Color("#ff4d6d");

  // --- État de la partie. ---
  let mode: "attract" | "play" | "dying" | "over" = "attract";
  let lane = 1;
  let y = 0;
  let vy = 0;
  let airborne = false;
  let jumpBuffer = 0;
  let duckHeld = false;
  let slideTime = 0;
  let invincible = 0;
  let stumble = 0;
  let lives = 3;
  let score = 0;
  let combo = 1;
  let speed = BASE_SPEED;
  let elapsed = 0;
  let boost = 0;
  let shake = 0;
  let dyingTime = 0;
  let runPhase = 0;
  let nextRowIn = 0;
  let gateIn = 4;
  let gateQueued = false;
  let restRow = false;
  let gate: RunnerGate | null = null;
  let gateZ = 0;
  let gateResolved = false;
  let gateExit = 0;
  let scroll = 0;
  let puffCursor = 0;
  let attractTimer = 2;
  let baseFov = 60;
  let follow = 0.62;
  let frame = 0;
  let last = performance.now();
  let disposed = false;

  const emit = (x: number, py: number, z: number, color: string, count: number, force: number, size = 0.2) => {
    tint.set(color);
    for (let i = 0; i < count; i++) {
      const index = puffCursor;
      puffCursor = (puffCursor + 1) % MAX_PUFFS;
      const puff = puffs[index];
      const a = Math.random() * Math.PI * 2;
      const r = force * (0.4 + Math.random() * 0.6);
      puff.p.set(x, py, z);
      puff.v.set(Math.cos(a) * r, Math.sin(a) * r + force * 0.5, (Math.random() - 0.3) * force);
      puff.max = puff.life = 0.35 + Math.random() * 0.35;
      puff.size = size * (0.7 + Math.random() * 0.7);
      puff.gravity = 9;
      puffMesh.setColorAt(index, tint);
    }
    if (puffMesh.instanceColor) puffMesh.instanceColor.needsUpdate = true;
  };

  const projected = new THREE.Vector3();
  const popup = (text: string, tone: PopupTone) => {
    projected.set(player.position.x, y + 2.5, 0).project(camera);
    events.onPopup(
      text,
      tone,
      ((projected.x + 1) / 2) * container.clientWidth,
      ((1 - projected.y) / 2) * container.clientHeight,
    );
  };

  const placeObstacle = (kind: ObstacleKind, atLane: number | null, z: number) => {
    const item = obstacles.find((o) => o.kind === kind && !o.active);
    if (!item) return;
    item.active = true;
    item.resolved = false;
    item.knocked = 0;
    item.lane = atLane;
    item.z = z;
    item.group.visible = true;
    item.group.rotation.set(0, 0, 0);
    item.group.position.set(atLane === null ? 0 : LANE_X[atLane], 0, z);
  };
  const placeStar = (x: number, py: number, z: number) => {
    const star = stars.find((s) => !s.active);
    if (!star) return;
    Object.assign(star, { x, y: py, z, active: true });
  };
  const starLine = (atLane: number, z: number) => {
    for (let i = -2; i <= 2; i++) placeStar(LANE_X[atLane], 0.95, z + i * 1.7);
  };
  const starArc = (atLane: number, z: number) => {
    for (let i = -2; i <= 2; i++) placeStar(LANE_X[atLane], 2.5 - i * i * 0.34, z + i * 1.6);
  };
  const starWeave = (z: number) => {
    const from = pick([0, 2]);
    for (let i = 0; i < 7; i++) placeStar(LANE_X[from] * (1 - i / 3), 0.95, z + 4.5 - i * 1.6);
  };

  // Chaque rangée laisse toujours au moins une façon de passer.
  const spawnRow = (z: number, gentle: boolean) => {
    if (gentle) {
      if (Math.random() < 0.5) starWeave(z);
      else starLine(pick([0, 1, 2]), z);
      return;
    }
    const order = [0, 1, 2].sort(() => Math.random() - 0.5);
    const low = pick(["pencil", "eraser", "meteor"] as const);
    const roll = Math.random();
    if (roll < 0.2) {
      placeObstacle("ruler", null, z);
      starArc(order[0], z);
    } else if (roll < 0.42) {
      placeObstacle("book", order[0], z);
      placeObstacle("book", order[1], z);
      starLine(order[2], z);
    } else if (roll < 0.62) {
      placeObstacle("bar", order[0], z);
      placeObstacle("book", order[1], z);
      placeObstacle(low, order[2], z);
      starLine(order[0], z);
    } else if (roll < 0.8) {
      placeObstacle(low, order[0], z);
      placeObstacle("bar", order[1], z);
      starArc(order[0], z);
    } else if (roll < 0.92) {
      placeObstacle(low, order[0], z);
      placeObstacle("book", order[1], z);
      starLine(order[2], z);
    } else {
      starWeave(z);
    }
  };

  const openGate = () => {
    const next = options.nextGate();
    if (!next) {
      gateIn = 8;
      return;
    }
    gate = next;
    gateZ = SPAWN_Z;
    gateResolved = false;
    gateExit = 0;
    signs.forEach((sign, i) => {
      sign.face.draw(next.options[i], options.fontFamily);
      renderer.initTexture(sign.face.texture);
      sign.group.visible = true;
      sign.group.scale.setScalar(1);
      sign.group.rotation.set(0, 0, 0);
      sign.frame.uniforms.uTintAmount.value = 1;
      (sign.frame.uniforms.uTint.value as THREE.Color).copy(SIGN_IDLE);
    });
    events.onGate(next);
  };

  const loseLife = () => {
    lives -= 1;
    combo = 1;
    invincible = INVINCIBLE_TIME;
    stumble = 0.45;
    shake = options.calm ? 0 : 0.5;
    events.onLives(lives);
    events.onScore(score, combo);
    events.onHit();
    popup("-1 vie", "bad");
    if (lives <= 0) {
      mode = "dying";
      dyingTime = 0;
      if (gate) events.onGate(null);
      vy = 8;
      airborne = true;
      boost = 0;
    }
  };

  const gain = (points: number, tone: PopupTone) => {
    const total = points * combo;
    score += total;
    events.onScore(score, combo);
    popup(`+${total}`, tone);
  };

  const resolveGate = () => {
    if (!gate) return;
    const { correctIndex, options: answers } = gate;
    const correct = lane === correctIndex;
    gateResolved = true;
    gateIn = 6 + Math.random() * 3.5;
    signs.forEach((sign, i) => {
      if (i === correctIndex) (sign.frame.uniforms.uTint.value as THREE.Color).copy(SIGN_GOOD);
      else if (i === lane) (sign.frame.uniforms.uTint.value as THREE.Color).copy(SIGN_BAD);
    });
    events.onAnswer(correct, answers[correctIndex]);
    if (correct) {
      gain(GATE_POINTS, "good");
      combo = Math.min(MAX_COMBO, combo + 1);
      events.onScore(score, combo);
      boost = BOOST_TIME;
      for (const color of ["#ffcf33", "#4dd6c1", "#ff7fa8", "#ffffff"]) {
        emit(player.position.x, 1.6, -0.6, color, 9, 7, 0.24);
      }
    } else {
      loseLife();
    }
    if (mode === "play") events.onGate(null);
  };

  const clearCourse = () => {
    for (const o of obstacles) {
      o.active = false;
      o.group.visible = false;
    }
    for (const s of stars) s.active = false;
    for (const s of signs) s.group.visible = false;
    gate = null;
  };

  const start = () => {
    clearCourse();
    mode = "play";
    lane = 1;
    y = vy = 0;
    airborne = false;
    jumpBuffer = slideTime = invincible = stumble = boost = shake = elapsed = 0;
    duckHeld = false;
    lives = 3;
    score = 0;
    combo = 1;
    speed = BASE_SPEED;
    gateIn = 4;
    gateQueued = false;
    restRow = false;
    starLine(1, -26);
    spawnRow(-42, false);
    nextRowIn = 0;
    rig.visible = true;
    events.onScore(0, 1);
    events.onLives(3);
    events.onGate(null);
  };

  const targetSpeed = () => {
    if (mode === "over") return 0;
    if (mode === "dying") return 0;
    if (mode === "attract") return 9;
    const cruise = Math.min(MAX_SPEED, BASE_SPEED + elapsed * 0.05);
    if (gate && !gateResolved) {
      // Ralentit en approchant des panneaux pour laisser le temps de lire.
      if (gateZ > -2.2) return 8;
      const t = THREE.MathUtils.clamp((-gateZ - 9.5) / 15, 0, 1);
      return GATE_SPEED + (cruise - GATE_SPEED) * t * t;
    }
    return cruise + (boost > 0 ? BOOST_SPEED : 0);
  };

  const updateSpawning = (distance: number) => {
    nextRowIn -= distance;
    if (nextRowIn > 0) return;
    const overshoot = nextRowIn;
    if (gateIn <= 0 && !gate && !gateQueued) {
      gateQueued = true;
      nextRowIn = 13 + overshoot;
      return;
    }
    if (gateQueued) {
      gateQueued = false;
      openGate();
      restRow = true;
      nextRowIn = 24 + overshoot;
      return;
    }
    spawnRow(SPAWN_Z - overshoot, restRow);
    restRow = false;
    nextRowIn = Math.max(ROW_GAP, speed * 1.1) + overshoot;
  };

  const updateObstacles = (distance: number, dt: number) => {
    const playerLane = Math.round(player.position.x / LANE_X[2]) + 1;
    for (const o of obstacles) {
      if (!o.active) continue;
      o.z += distance;
      o.group.position.z = o.z;
      if (o.knocked > 0) {
        o.knocked += dt;
        o.group.position.y += (9 - o.knocked * 16) * dt;
        o.group.position.z -= o.knocked * 16;
        o.group.rotation.x -= dt * 7;
        o.group.rotation.z += dt * 4;
      }
      if (!o.resolved && o.z >= -0.25) {
        o.resolved = true;
        const sameLane = o.lane === null || o.lane === playerLane;
        const cleared = (o.avoid === "jump" && y > CLEAR_HEIGHT) || (o.avoid === "duck" && slideTime > 0);
        if (mode === "play" && sameLane && !cleared && invincible <= 0) {
          o.knocked = 0.001;
          emit(player.position.x, 1, -0.6, "#ffffff", 10, 5, 0.3);
          emit(player.position.x, 1, -0.6, "#ff8a3d", 8, 6, 0.22);
          loseLife();
        }
      }
      if (o.z > RECYCLE_Z || o.knocked > 0.9) {
        o.active = false;
        o.group.visible = false;
      }
    }
  };

  const updateStars = (distance: number, time: number) => {
    stars.forEach((s, i) => {
      if (s.active) {
        s.z += distance;
        const near = Math.abs(s.z) < 0.9 && Math.abs(s.x - player.position.x) < 1.1 && Math.abs(s.y - (y + 0.95)) < 1.25;
        if (near && mode === "play") {
          s.active = false;
          emit(s.x, s.y, s.z, "#ffe27a", 6, 4.5, 0.17);
          gain(STAR_POINTS, "star");
        } else if (s.z > 3.4) s.active = false;
      }
      if (s.active) {
        dummy.position.set(s.x, s.y + Math.sin(time * 4 + s.z * 0.5) * 0.07, s.z);
        dummy.rotation.set(0, Math.sin(time * 3 + s.z * 0.35) * 0.9, 0);
        dummy.scale.setScalar(1.2);
        dummy.updateMatrix();
        starMesh.setMatrixAt(i, dummy.matrix);
        starOutline.setMatrixAt(i, dummy.matrix);
      } else {
        starMesh.setMatrixAt(i, hidden);
        starOutline.setMatrixAt(i, hidden);
      }
    });
    starMesh.instanceMatrix.needsUpdate = true;
    starOutline.instanceMatrix.needsUpdate = true;
  };

  const updatePuffs = (distance: number, dt: number) => {
    dummy.rotation.set(0, 0, 0);
    puffs.forEach((puff, i) => {
      if (puff.life <= 0) return;
      puff.life -= dt;
      if (puff.life <= 0) {
        puffMesh.setMatrixAt(i, hidden);
        return;
      }
      puff.v.y -= puff.gravity * dt;
      puff.p.addScaledVector(puff.v, dt);
      puff.p.z += distance * 0.5;
      dummy.position.copy(puff.p);
      dummy.scale.setScalar(puff.size * (puff.life / puff.max) * 1.6);
      dummy.updateMatrix();
      puffMesh.setMatrixAt(i, dummy.matrix);
    });
    puffMesh.instanceMatrix.needsUpdate = true;
  };

  const updateGate = (distance: number, dt: number) => {
    if (!gate) return;
    gateZ += distance;
    events.onGateProgress(THREE.MathUtils.clamp(-gateZ / -SPAWN_Z, 0, 1));
    if (!gateResolved && gateZ >= 0 && mode === "play") resolveGate();
    if (gateResolved) gateExit += dt;
    signs.forEach((sign, i) => {
      sign.group.position.z = gateZ;
      if (!gateResolved) {
        const selected = i === lane;
        const near = gateZ > -26;
        (sign.frame.uniforms.uTint.value as THREE.Color).lerp(selected && near ? SIGN_ACTIVE : SIGN_IDLE, 1 - Math.exp(-14 * dt));
        sign.group.scale.setScalar(damp(sign.group.scale.x, selected && near ? 1.05 : 0.98, 12, dt));
        sign.group.position.y = 0;
      } else {
        // Les panneaux s'envolent pour ne jamais masquer le coureur.
        sign.group.position.y = gateExit * gateExit * 46;
        sign.group.rotation.x = -gateExit * 1.6;
      }
    });
    if (gateResolved && gateExit > 0.6) {
      for (const sign of signs) sign.group.visible = false;
      gate = null;
    }
  };

  const updatePlayer = (dt: number, time: number) => {
    const targetX = LANE_X[lane];
    const before = player.position.x;
    player.position.x = damp(before, targetX, 15, dt);
    const sideways = dt > 0 ? (player.position.x - before) / dt : 0;

    jumpBuffer = Math.max(0, jumpBuffer - dt);
    if (jumpBuffer > 0 && !airborne && (mode === "play" || mode === "attract")) {
      jumpBuffer = 0;
      slideTime = 0;
      airborne = true;
      vy = JUMP_VELOCITY;
      emit(player.position.x, 0.15, 0.2, "#ffffff", 7, 2.6, 0.24);
    }
    if (airborne) {
      vy -= GRAVITY * (duckHeld && mode === "play" ? 2.6 : 1) * dt;
      y += vy * dt;
      if (y <= 0) {
        y = 0;
        vy = 0;
        airborne = false;
        emit(player.position.x, 0.12, 0.1, "#ffffff", 8, 2.8, 0.24);
        if (duckHeld) slideTime = SLIDE_MIN;
      }
    } else if (duckHeld && mode === "play") slideTime = Math.max(slideTime, 0.12);
    slideTime = Math.max(0, slideTime - dt);
    invincible = Math.max(0, invincible - dt);
    stumble = Math.max(0, stumble - dt);

    const sliding = slideTime > 0 && !airborne;
    const cadence = THREE.MathUtils.clamp(speed * 1.05, 7, 17);
    if (mode !== "over") runPhase += dt * cadence;
    const swing = Math.sin(runPhase);
    const k = (from: number, to: number) => damp(from, to, 20, dt);

    let hip = 0.06 + Math.abs(Math.cos(runPhase)) * 0.13;
    let lean = -0.2;
    let legA = swing * 1.05;
    let legB = -swing * 1.05;
    let armA = -swing * 1.1;
    let armB = swing * 1.1;
    let spread = 0.3;
    if (airborne) {
      hip = 0;
      lean = -0.32;
      legA = 1.0;
      legB = -0.55;
      armA = armB = 2.4;
      spread = 0.55;
    } else if (sliding) {
      hip = -0.34;
      lean = 0.95;
      legA = 1.45;
      legB = 1.2;
      armA = armB = -0.5;
      spread = 0.9;
    }
    if (mode === "over") {
      hip = -0.36;
      lean = 0.15;
      legA = legB = 1.5;
      armA = armB = 0.2;
    }
    player.position.y = y;
    rig.position.y = k(rig.position.y, hip);
    torso.rotation.x = k(torso.rotation.x, lean + (stumble > 0 ? -0.55 : 0));
    torso.rotation.y = swing * (airborne || sliding ? 0 : 0.1);
    head.rotation.x = k(head.rotation.x, -lean * 0.7);
    legs[0].rotation.x = k(legs[0].rotation.x, legA);
    legs[1].rotation.x = k(legs[1].rotation.x, legB);
    arms[0].rotation.x = k(arms[0].rotation.x, armA);
    arms[1].rotation.x = k(arms[1].rotation.x, armB);
    arms[0].rotation.z = k(arms[0].rotation.z, -spread);
    arms[1].rotation.z = k(arms[1].rotation.z, spread);
    rig.rotation.z = k(rig.rotation.z, THREE.MathUtils.clamp(-sideways * 0.022, -0.35, 0.35));
    rig.rotation.y = k(rig.rotation.y, THREE.MathUtils.clamp(-sideways * 0.03, -0.45, 0.45));
    rig.visible = mode !== "play" || invincible <= 0 || Math.floor(time * 14) % 2 === 0;

    const shrink = 1 - Math.min(0.5, y * 0.24);
    playerBlob.position.x = player.position.x;
    playerBlob.position.z = 0.05;
    playerBlob.scale.set(0.74 * shrink, 1, 0.5 * shrink);

    // Flammes du sac à réaction.
    if (mode !== "over" && Math.random() < dt * (boost > 0 ? 75 : airborne ? 45 : 14)) {
      const index = puffCursor;
      emit(player.position.x + (Math.random() - 0.5) * 0.3, y + 0.55, 0.55, pick(["#ff8a3d", "#ffcf33", "#ff5f7e"]), 1, 0.7, 0.13);
      puffs[index].v.set((Math.random() - 0.5) * 0.8, -1.4, 3);
      puffs[index].gravity = 0;
    }
  };

  const updateCamera = (dt: number) => {
    const reading = gate !== null && !gateResolved && gateZ > -24 ? 1 : 0;
    camera.position.x = damp(camera.position.x, player.position.x * follow * (reading ? 0.45 : 1), 7, dt);
    camera.position.y = damp(camera.position.y, 4.1 + y * 0.18, 8, dt);
    camera.position.z = 6.6;
    const fov = baseFov * (reading ? 0.9 : 1) + (boost > 0 && !options.calm ? 11 : 0);
    if (Math.abs(camera.fov - fov) > 0.02) {
      camera.fov = damp(camera.fov, fov, 4.5, dt);
      camera.updateProjectionMatrix();
    }
    shake = Math.max(0, shake - dt * 1.4);
    camera.lookAt(camera.position.x * 0.85, 1.75, -9);
    if (shake > 0) {
      camera.position.x += (Math.random() - 0.5) * shake * 0.5;
      camera.position.y += (Math.random() - 0.5) * shake * 0.4;
    }
    sky.position.copy(camera.position);
    backdrop.position.x = camera.position.x * 0.9;
  };

  const step = (dt: number, time: number) => {
    shared.uTime.value = time;
    speed = damp(speed, targetSpeed(), mode === "dying" ? 3.5 : 6, dt);
    const distance = speed * dt;
    scroll = (scroll + distance) % SCROLL_LOOP;
    shared.uScroll.value = scroll;
    rings.position.z = ringOutline.position.z = scroll % RING_GAP;
    boost = Math.max(0, boost - dt);

    if (mode === "play") {
      elapsed += dt;
      if (!gate) gateIn -= dt;
      updateSpawning(distance);
    } else if (mode === "attract") {
      attractTimer -= dt;
      if (attractTimer <= 0) {
        attractTimer = 2.2 + Math.random() * 1.6;
        if (Math.random() < 0.4) jumpBuffer = JUMP_BUFFER;
        else lane = pick([0, 1, 2]);
      }
    } else if (mode === "dying") {
      dyingTime += dt;
      if (dyingTime > 1.2) {
        mode = "over";
        events.onGameOver(score);
      }
    }

    // La piste ondule doucement pour donner l'impression de tourner.
    shared.uCurve.value.x = damp(shared.uCurve.value.x, gate ? 0 : Math.sin(time * 0.22) * 0.0016, 1.2, dt);

    updateObstacles(distance, dt);
    updateGate(distance, dt);
    updatePlayer(dt, time);
    updateStars(distance, time);
    updatePuffs(distance, dt);
    updateCamera(dt);

    for (const item of scenery) {
      item.position.z += distance;
      if (item.position.z > 13) item.position.z -= SLOT * PER_SIDE;
    }
    asteroids.forEach((rock, i) => {
      rock.position.z += distance * 0.7;
      rock.rotation.y += dt * 0.5;
      rock.rotation.x += dt * 0.25;
      rock.position.y += Math.sin(time * 1.2 + i * 2) * dt * 0.35;
      if (rock.position.z > 12) rock.position.z -= 96;
    });
    clouds.forEach((cloud, i) => {
      cloud.position.y += Math.sin(time * 0.4 + i) * dt * 0.12;
    });
    ringed.rotation.y += dt * 0.06;
    cratered.rotation.y = Math.sin(time * 0.1) * 0.4;

    const glow = gate && !gateResolved && gateZ > -26 ? 0.55 : 0;
    track.material.uniforms.uLaneGlow.value = damp(track.material.uniforms.uLaneGlow.value, glow, 8, dt);
    track.material.uniforms.uLaneX.value = player.position.x;
    events.onBoost(Math.min(1, boost * 2));
  };

  const resize = () => {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height);
    camera.aspect = width / height;
    // En portrait, on élargit le champ pour garder les trois voies visibles.
    const halfWide = Math.tan(THREE.MathUtils.degToRad(27)) / camera.aspect;
    baseFov = Math.min(84, Math.max(58, THREE.MathUtils.radToDeg(Math.atan(halfWide)) * 2));
    follow = camera.aspect < 1 ? 0.9 : 0.62;
    camera.fov = baseFov;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  // Si l'appareil peine, on baisse la résolution, mais seulement si ça
  // accélère vraiment : un écran bridé à 30 images/s garde sa netteté.
  let ratio = renderer.getPixelRatio();
  let sampleTime = 0;
  let sampleCount = -20;
  let slowBefore = 0;
  let settled = false;
  const adaptResolution = (ms: number) => {
    if (settled || ms > 250) return;
    sampleCount += 1;
    if (sampleCount <= 0) return;
    sampleTime += ms;
    if (sampleCount < 60) return;
    const average = sampleTime / sampleCount;
    sampleTime = 0;
    sampleCount = -20;
    if (slowBefore > 0 && average > slowBefore * 0.9) {
      ratio = Math.min(window.devicePixelRatio, 2, ratio + 0.5);
      renderer.setPixelRatio(ratio);
      settled = true;
    } else if (average > 20 && ratio > 1) {
      slowBefore = average;
      ratio = Math.max(1, ratio - 0.5);
      renderer.setPixelRatio(ratio);
    } else {
      slowBefore = 0;
    }
  };

  const loop = (now: number) => {
    if (disposed) return;
    adaptResolution(now - last);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    step(dt, now / 1000);
    renderer.render(scene, camera);
    frame = requestAnimationFrame(loop);
  };

  // Tout est compilé avant la première image : pas d'à-coup quand un obstacle
  // ou un panneau apparaît pour la première fois.
  const pooled = [...obstacles.map((o) => o.group), ...signs.map((s) => s.group)];
  for (const group of pooled) group.visible = true;
  renderer.compile(scene, camera);
  renderer.render(scene, camera);
  for (const group of pooled) group.visible = false;
  frame = requestAnimationFrame(loop);

  return {
    start,
    move: (direction) => {
      if (mode === "play") lane = THREE.MathUtils.clamp(lane + direction, 0, 2);
    },
    jump: () => {
      if (mode === "play") jumpBuffer = JUMP_BUFFER;
    },
    duck: (held) => {
      if (held && mode === "play" && !duckHeld && !airborne) slideTime = SLIDE_MIN;
      duckHeld = held;
    },
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      scene.traverse((object) => {
        if (object instanceof THREE.InstancedMesh) object.dispose();
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          (object.material as THREE.Material).dispose();
        }
      });
      for (const sign of signs) sign.face.texture.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
