"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import * as THREE from "three";
import { createClient } from "@/lib/supabase/client";

interface RunnerGate {
  question: string;
  options: [string, string, string];
  correctIndex: 0 | 1 | 2;
}
interface GameData {
  title: string | null;
  sourceFicheId: string | null;
  gates: RunnerGate[];
  bestScore: number | null;
}

type Phase = "intro" | "playing" | "regenerating" | "gameover";
type RunMode = "run" | "gate-wait" | "gate-boost";
type ItemKind = "coin" | "obstacle";
type Clearance = "low" | "high";

interface RunnerItem {
  id: number;
  kind: ItemKind;
  lane: 0 | 1 | 2;
  z: number;
  resolved: boolean;
  mesh: THREE.Object3D;
  clearance?: Clearance;
}

interface Popup {
  id: number;
  x: number;
  y: number;
  text: string;
  color: string;
}

const LANE_COUNT = 3;
const LANE_WIDTH = 2.4;
const LANE_X: [number, number, number] = [-LANE_WIDTH, 0, LANE_WIDTH];
const SPAWN_Z = -42;
const PLAYER_Z = 0;
const DESPAWN_Z = 5;
const GATE_Z = -20;

const RUN_SPEED = 0.013; // unités/ms en vitesse de croisière
const GATE_WAIT_SPEED = 0.0018;
const BOOST_SPEED = 0.021;
const BOOST_MS = 900;
const SPAWN_MS = 900;
const GATE_INTERVAL_MIN_MS = 6000;
const GATE_INTERVAL_MAX_MS = 9500;
const CHUNK_DELAY_MS = 60000;
const JUMP_DURATION_MS = 650;
const JUMP_HEIGHT = 1.3;
const DUCK_SCALE_Y = 0.45;

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Rendu "dessin animé" (façon Subway Surfer) : ombrage à paliers + contour
// noir sur chaque forme, à la place du plastique PBR réaliste d'origine.
let toonGradient: THREE.DataTexture | null = null;
function getToonGradient(): THREE.DataTexture {
  if (!toonGradient) {
    const data = new Uint8Array([70, 150, 210, 255]);
    toonGradient = new THREE.DataTexture(data, data.length, 1, THREE.RedFormat);
    toonGradient.needsUpdate = true;
    toonGradient.minFilter = THREE.NearestFilter;
    toonGradient.magFilter = THREE.NearestFilter;
  }
  return toonGradient;
}

function toonMat(color: string, extra: Partial<THREE.MeshToonMaterialParameters> = {}): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({ color, gradientMap: getToonGradient(), ...extra });
}

// Technique de la "coque inversée" : une copie agrandie de chaque maillage,
// rendue face arrière et en noir plat, donne l'impression d'un contour
// dessiné à la main tout autour de la forme.
function addOutline(root: THREE.Object3D, color = "#161a2c", thickness = 0.07) {
  const outlineMat = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  const targets: THREE.Mesh[] = [];
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) targets.push(child);
  });
  for (const mesh of targets) {
    const outline = new THREE.Mesh(mesh.geometry, outlineMat);
    outline.scale.setScalar(1 + thickness);
    outline.userData.outlineMesh = true;
    mesh.add(outline);
  }
}

// Active les ombres portées sur chaque maillage "réel" d'un objet (jamais
// sur les coques de contour, qui sont légèrement agrandies et donneraient
// une ombre floue/décalée).
function enableShadows(root: THREE.Object3D, cast = true, receive = false) {
  root.traverse((child) => {
    if (child instanceof THREE.Mesh && !child.userData.outlineMesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

// Ciel étoilé avec quelques planètes et une lune peintes, à la place du
// bleu uni d'origine : ancre tout de suite le décor dans l'espace.
function makeSkyTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
  gradient.addColorStop(0, "#0b1033");
  gradient.addColorStop(0.5, "#1c2a63");
  gradient.addColorStop(0.82, "#3c5aa0");
  gradient.addColorStop(1, "#8fb3d9");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = "rgba(255,255,255,0.9)";
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * canvas.width;
    const y = Math.random() * canvas.height * 0.75;
    const r = Math.random() < 0.85 ? 1.1 : 2.2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const planetX = canvas.width * 0.78;
  const planetY = canvas.height * 0.2;
  ctx.strokeStyle = "rgba(235,210,160,0.85)";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.ellipse(planetX, planetY, 50, 15, -0.3, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#e0a85c";
  ctx.beginPath();
  ctx.arc(planetX, planetY, 24, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#cbd3e6";
  ctx.beginPath();
  ctx.arc(canvas.width * 0.16, canvas.height * 0.16, 16, 0, Math.PI * 2);
  ctx.fill();

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

// Texture de sol (régolithe + petits cratères), répétée en tuile : un plan
// de couleur unie a l'air vide et plat une fois au sol, même ombragé.
function makeGroundTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#8b90a3";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = Math.random() < 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.06)";
    const r = 8 + Math.random() * 22;
    ctx.beginPath();
    ctx.arc(Math.random() * canvas.width, Math.random() * canvas.height, r, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 14; i++) {
    const x = Math.random() * canvas.width;
    const y = Math.random() * canvas.height;
    const r = 4 + Math.random() * 10;
    ctx.fillStyle = "rgba(0,0,0,0.14)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.09)";
    ctx.beginPath();
    ctx.arc(x - r * 0.25, y - r * 0.25, r * 0.55, 0, Math.PI * 2);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(8, 40);
  texture.needsUpdate = true;
  return texture;
}

// Décor (petites planètes à anneau / piles de livres flottantes) de chaque
// côté de la route : mélange espace + scolarité, recyclé en boucle, jamais
// lié à la logique de jeu.
function buildPlanetDecor(): THREE.Group {
  const group = new THREE.Group();
  const colors = ["#e0566f", "#4f8fe0", "#f2b33d", "#34d399"];
  const color = colors[Math.floor(Math.random() * colors.length)];
  const standMat = toonMat("#6b6f85");
  const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.85, 8), standMat);
  stand.position.y = 0.42;
  const planetMat = toonMat(color);
  const planet = new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 12), planetMat);
  planet.position.y = 0.9;
  const ringMat = toonMat("#e8e3f5", { side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.05, 8, 24), ringMat);
  ring.rotation.x = Math.PI / 2.6;
  ring.position.y = 0.9;
  group.add(stand, planet, ring);
  addOutline(group);
  return group;
}

function buildBookStack(): THREE.Group {
  const group = new THREE.Group();
  const colors = ["#e0566f", "#f2b33d", "#4f8fe0"];
  let y = 0.08;
  for (let i = 0; i < 3; i++) {
    const mat = toonMat(colors[i % colors.length]);
    const book = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.16, 0.65), mat);
    book.position.set((Math.random() - 0.5) * 0.06, y, (Math.random() - 0.5) * 0.06);
    group.add(book);
    y += 0.17;
  }
  addOutline(group);
  return group;
}

// Obstacles thématiques ("fournitures scolaires") : chacun est un groupe
// dont l'origine est au sol (comme buildPlanetDecor/buildBookStack), pour varier
// l'allure du jeu sans jamais y mettre de texte (illisible à cette vitesse).
function buildRulerObstacle(): THREE.Group {
  const group = new THREE.Group();
  const bodyMat = toonMat("#f2c94c");
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.16, 0.5), bodyMat);
  body.position.y = 0.42;
  group.add(body);
  const tickMat = toonMat("#2b2b2b");
  const tickCount = 9;
  for (let i = 0; i < tickCount; i++) {
    const tall = i % 2 === 0;
    const tick = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.01, tall ? 0.34 : 0.2), tickMat);
    tick.position.set(-0.85 + (i / (tickCount - 1)) * 1.7, 0.505, tall ? 0 : 0.07);
    group.add(tick);
  }
  addOutline(group);
  return group;
}

function buildPencilObstacle(): THREE.Group {
  const group = new THREE.Group();
  const woodMat = toonMat("#f4b942");
  const tipMat = toonMat("#e8c89a");
  const leadMat = toonMat("#2b2b2b");
  const eraserMat = toonMat("#ef8b9f");
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 1.3, 10), woodMat);
  shaft.rotation.z = Math.PI / 2;
  shaft.position.y = 0.4;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.34, 10), tipMat);
  tip.rotation.z = -Math.PI / 2;
  tip.position.set(0.82, 0.4, 0);
  const lead = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.1, 8), leadMat);
  lead.rotation.z = -Math.PI / 2;
  lead.position.set(0.98, 0.4, 0);
  const eraser = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.16, 10), eraserMat);
  eraser.rotation.z = Math.PI / 2;
  eraser.position.set(-0.73, 0.4, 0);
  group.add(shaft, tip, lead, eraser);
  addOutline(group);
  return group;
}

function buildMeteorObstacle(): THREE.Group {
  const group = new THREE.Group();
  const rockMat = toonMat("#6b6f7d");
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 0), rockMat);
  core.position.y = 0.42;
  core.rotation.set(0.4, 0.3, 0.1);
  const bump1 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.18, 0), rockMat);
  bump1.position.set(0.28, 0.55, 0.12);
  const bump2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.14, 0), rockMat);
  bump2.position.set(-0.22, 0.3, -0.18);
  group.add(core, bump1, bump2);
  addOutline(group, "#161a2c", 0.09);
  return group;
}

// Guirlande de fanions tendue en hauteur : seul obstacle à esquiver en
// s'abaissant plutôt qu'en sautant (les autres sont tous au sol).
function buildBannerObstacle(): THREE.Group {
  const group = new THREE.Group();
  const halfWidth = LANE_WIDTH * 0.42;
  const poleMat = toonMat("#8b7cc9");
  const poleGeo = new THREE.CylinderGeometry(0.06, 0.06, 1.0, 8);
  const left = new THREE.Mesh(poleGeo, poleMat);
  left.position.set(-halfWidth, 0.5, 0);
  const right = new THREE.Mesh(poleGeo, poleMat);
  right.position.set(halfWidth, 0.5, 0);
  const ropeMat = toonMat("#5c4f86");
  const rope = new THREE.Mesh(new THREE.BoxGeometry(halfWidth * 2 + 0.1, 0.05, 0.05), ropeMat);
  rope.position.y = 0.95;
  group.add(left, right, rope);
  const pennantColors = ["#e0566f", "#f2b33d", "#4f8fe0", "#38bdf8", "#34d399"];
  const pennantCount = 7;
  for (let i = 0; i < pennantCount; i++) {
    const mat = toonMat(pennantColors[i % pennantColors.length], { side: THREE.DoubleSide });
    const pennant = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.26, 3), mat);
    pennant.rotation.x = Math.PI;
    pennant.position.set(-halfWidth + 0.15 + (i / (pennantCount - 1)) * (halfWidth * 2 - 0.3), 0.78, 0);
    group.add(pennant);
  }
  addOutline(group);
  return group;
}

// Dispose géométries (toujours) + matériaux : seulement pour les obstacles
// (leurs matériaux sont créés un par un à chaque instance, contrairement
// aux pièces qui partagent coinMat, qu'il ne faut surtout pas dispose ici) —
// sauf les contours ajoutés par addOutline, toujours uniques à l'instance
// et donc toujours sûrs (et nécessaires) à libérer.
function disposeObject3D(obj: THREE.Object3D, disposeMaterial: boolean) {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry?.dispose();
      if (disposeMaterial || child.userData.outlineMesh) {
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material?.dispose();
      }
    }
  });
}

function buildPlayer(): THREE.Group {
  const group = new THREE.Group();

  // Combinaison (le rebond de course s'applique à cette sphère, nommée
  // "body" pour rester compatible avec l'animation du personnage).
  const suitMat = toonMat("#eef2f6");
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.5, 20, 16), suitMat);
  body.scale.set(1, 1, 1.05);
  body.position.y = 0.52;
  body.name = "body";

  // Sac à dos propulseur, côté caméra (le joueur est vu de dos).
  const packMat = toonMat("#9aa4b2");
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.22), packMat);
  pack.position.set(0, 0.55, 0.32);
  const thrusterMat = toonMat("#5c6b7a");
  const thrusterGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.18, 8);
  const thrusterL = new THREE.Mesh(thrusterGeo, thrusterMat);
  thrusterL.position.set(-0.12, 0.3, 0.34);
  const thrusterR = new THREE.Mesh(thrusterGeo, thrusterMat);
  thrusterR.position.set(0.12, 0.3, 0.34);

  // Casque + visière.
  const helmetMat = toonMat("#f4fbff");
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.4, 20, 16), helmetMat);
  helmet.position.y = 1.02;
  const visorMat = toonMat("#1c3a6b");
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.26, 16, 12), visorMat);
  visor.scale.set(1, 0.85, 0.35);
  visor.position.set(0, 1.02, 0.34);
  const highlightMat = new THREE.MeshBasicMaterial({ color: "#eaf6ff" });
  const highlight = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), highlightMat);
  highlight.scale.set(1.6, 0.6, 0.3);
  highlight.rotation.z = 0.5;
  highlight.position.set(-0.1, 1.1, 0.42);

  // Antenne.
  const antennaMat = toonMat("#c5ccd8");
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 6), antennaMat);
  antenna.position.set(0.18, 1.42, -0.1);
  const antennaTip = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), toonMat("#e0566f"));
  antennaTip.position.set(0.18, 1.54, -0.1);

  group.add(body, pack, thrusterL, thrusterR, helmet, visor, highlight, antenna, antennaTip);
  addOutline(group, "#161a2c", 0.05);
  return group;
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function makeTextTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext("2d")!;
  const r = 28;
  const pad = 6;
  ctx.fillStyle = "#151a2e";
  ctx.beginPath();
  ctx.roundRect(pad, pad, canvas.width - pad * 2, canvas.height - pad * 2, r);
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#38bdf8";
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 46px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lines = wrapLines(ctx, text, canvas.width - 70).slice(0, 2);
  const lineHeight = 54;
  const startY = canvas.height / 2 - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, i) => ctx.fillText(line, canvas.width / 2, startY + i * lineHeight));
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

interface DoorHandle {
  group: THREE.Group;
  pillarMat: THREE.MeshToonMaterial;
}

function buildDoor(text: string): DoorHandle {
  const group = new THREE.Group();
  const pillarMat = toonMat("#8b7cc9");
  const halfWidth = LANE_WIDTH * 0.42;
  const pillarGeo = new THREE.BoxGeometry(0.2, 2.5, 0.2);
  const left = new THREE.Mesh(pillarGeo, pillarMat);
  left.position.set(-halfWidth, 1.25, 0);
  const right = new THREE.Mesh(pillarGeo, pillarMat);
  right.position.set(halfWidth, 1.25, 0);
  const beam = new THREE.Mesh(new THREE.BoxGeometry(halfWidth * 2 + 0.2, 0.22, 0.22), pillarMat);
  beam.position.set(0, 2.5, 0);
  group.add(left, right, beam);
  addOutline(group);
  enableShadows(group);
  const plateTexture = makeTextTexture(text);
  const plateMat = new THREE.MeshBasicMaterial({ map: plateTexture });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(halfWidth * 1.85, (halfWidth * 1.85 * 192) / 512), plateMat);
  plate.position.set(0, 2.05, 0.12);
  group.add(plate);
  return { group, pillarMat };
}

export default function GamePracticePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [game, setGame] = useState<GameData | null>(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [phase, setPhase] = useState<Phase>("intro");

  const [score, setScore] = useState(0);
  const [lives, setLives] = useState(3);
  const [lane, setLane] = useState<0 | 1 | 2>(1);
  const [popups, setPopups] = useState<Popup[]>([]);
  const [activeGate, setActiveGate] = useState<RunnerGate | null>(null);
  const [gateProgress, setGateProgress] = useState(1);
  const [hitFlash, setHitFlash] = useState(false);
  const [finalScore, setFinalScore] = useState(0);
  const [regenerateError, setRegenerateError] = useState("");
  const [regenerateProgress, setRegenerateProgress] = useState("");

  const mountRef = useRef<HTMLDivElement | null>(null);
  const laneRef = useRef<0 | 1 | 2>(1);
  const nextIdRef = useRef(0);
  const gatesQueueRef = useRef<RunnerGate[]>([]);
  const livesRef = useRef(3);
  const scoreRef = useRef(0);
  const spawnTimerRef = useRef(0);
  const runModeRef = useRef<RunMode>("run");
  const boostTimeLeftRef = useRef(0);
  const nextGateInRef = useRef(3500);
  const activeGateRef = useRef<RunnerGate | null>(null);
  const itemsRef = useRef<RunnerItem[]>([]);
  const doorsRef = useRef<{ lane: 0 | 1 | 2; handle: DoorHandle; z: number }[]>([]);
  const rafRef = useRef<number | null>(null);
  const isJumpingRef = useRef(false);
  const jumpTRef = useRef(0);
  const isDuckingRef = useRef(false);

  const fetchGame = useCallback(() => {
    const supabase = createClient();
    return supabase
      .from("game_sets")
      .select("title, source_fiche_id, gates, best_score")
      .eq("id", params.id)
      .single()
      .then(({ data, error }) => {
        if (error || !data) {
          setError("Ce jeu est introuvable.");
          return;
        }
        setGame({
          title: data.title,
          sourceFicheId: data.source_fiche_id,
          gates: Array.isArray(data.gates) ? data.gates : [],
          bestScore: data.best_score,
        });
      });
  }, [params.id]);

  useEffect(() => {
    fetchGame();
  }, [fetchGame]);

  const handleDelete = async () => {
    if (!window.confirm("Supprimer définitivement ce jeu ?")) return;
    setDeleting(true);
    const supabase = createClient();
    await supabase.from("game_sets").delete().eq("id", params.id);
    router.push("/app/revision");
  };

  const nextGate = (): RunnerGate | null => {
    if (gatesQueueRef.current.length === 0) {
      if (!game || game.gates.length === 0) return null;
      gatesQueueRef.current = shuffle(game.gates);
    }
    return gatesQueueRef.current.shift() ?? null;
  };

  const spawnPopup = (laneIndex: 0 | 1 | 2, text: string, color: string, scene: THREE.Scene, camera: THREE.Camera, container: HTMLDivElement) => {
    const worldPos = new THREE.Vector3(LANE_X[laneIndex], 1.1, PLAYER_Z);
    const projected = worldPos.clone().project(camera);
    const rect = container.getBoundingClientRect();
    const x = ((projected.x + 1) / 2) * rect.width;
    const y = ((1 - projected.y) / 2) * rect.height;
    const id = nextIdRef.current++;
    setPopups((prev) => [...prev, { id, x, y, text, color }]);
    setTimeout(() => setPopups((prev) => prev.filter((p) => p.id !== id)), 700);
    void scene;
  };

  const triggerHitFlash = () => {
    setHitFlash(true);
    setTimeout(() => setHitFlash(false), 180);
  };

  const endGame = useCallback(() => {
    setPhase("gameover");
    setFinalScore(scoreRef.current);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    const supabase = createClient();
    const newBest = Math.max(scoreRef.current, game?.bestScore ?? 0);
    supabase.from("game_sets").update({ best_score: newBest }).eq("id", params.id).then(() => {});
  }, [game, params.id]);

  const startGame = () => {
    setScore(0);
    setLives(3);
    setLane(1);
    laneRef.current = 1;
    scoreRef.current = 0;
    livesRef.current = 3;
    setPopups([]);
    setActiveGate(null);
    activeGateRef.current = null;
    runModeRef.current = "run";
    nextIdRef.current = 0;
    gatesQueueRef.current = [];
    spawnTimerRef.current = 0;
    nextGateInRef.current = 3500;
    itemsRef.current = [];
    doorsRef.current = [];
    isJumpingRef.current = false;
    jumpTRef.current = 0;
    isDuckingRef.current = false;
    setPhase("playing");
  };

  const beginGateWait = (scene: THREE.Scene) => {
    const gate = nextGate();
    if (!gate) return;
    activeGateRef.current = gate;
    setActiveGate(gate);
    runModeRef.current = "gate-wait";
    setGateProgress(1);

    // Les obstacles encore en vol sont retirés : on ne veut jamais qu'un
    // obstacle se retrouve superposé aux portes du portail.
    itemsRef.current = itemsRef.current.filter((item) => {
      if (item.kind === "obstacle" && !item.resolved) {
        scene.remove(item.mesh);
        disposeObject3D(item.mesh, true);
        return false;
      }
      return true;
    });

    doorsRef.current.forEach((d) => {
      scene.remove(d.handle.group);
    });
    doorsRef.current = ([0, 1, 2] as const).map((laneIndex) => {
      const handle = buildDoor(gate.options[laneIndex]);
      handle.group.position.set(LANE_X[laneIndex], 0, GATE_Z);
      scene.add(handle.group);
      return { lane: laneIndex, handle, z: GATE_Z };
    });
  };

  const resolveGate = (scene: THREE.Scene, camera: THREE.Camera, container: HTMLDivElement) => {
    const gate = activeGateRef.current;
    if (gate) {
      if (laneRef.current === gate.correctIndex) {
        scoreRef.current += 25;
        setScore(scoreRef.current);
        spawnPopup(laneRef.current, "+25", "#34d399", scene, camera, container);
      } else {
        livesRef.current -= 1;
        setLives(livesRef.current);
        spawnPopup(laneRef.current, "-1 vie", "#f87171", scene, camera, container);
        triggerHitFlash();
      }
    }
    activeGateRef.current = null;
    setActiveGate(null);
    runModeRef.current = "gate-boost";
    boostTimeLeftRef.current = BOOST_MS;
    nextGateInRef.current =
      GATE_INTERVAL_MIN_MS + Math.random() * (GATE_INTERVAL_MAX_MS - GATE_INTERVAL_MIN_MS);

    if (livesRef.current <= 0) {
      requestAnimationFrame(() => endGame());
    }
  };

  // Scène 3D + boucle de jeu.
  useEffect(() => {
    if (phase !== "playing" || !mountRef.current) return;
    const container = mountRef.current;

    const scene = new THREE.Scene();
    scene.background = makeSkyTexture();
    scene.fog = new THREE.Fog("#6f8fc2", 20, 42);

    const camera = new THREE.PerspectiveCamera(58, container.clientWidth / container.clientHeight, 0.1, 100);
    camera.position.set(0, 4.3, 6.6);
    camera.lookAt(0, 1.1, -10);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight("#ffffff", "#505a78", 1.1));
    const sun = new THREE.DirectionalLight("#fdf6ff", 1.1);
    sun.position.set(3, 6, 4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -12;
    sun.shadow.camera.right = 12;
    sun.shadow.camera.top = 26;
    sun.shadow.camera.bottom = -10;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 30;
    sun.shadow.bias = -0.002;
    sun.target.position.set(0, 0, -8);
    scene.add(sun, sun.target);

    // Sol (surface lunaire, texture de cratères) + route (3 voies).
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 200),
      toonMat("#ffffff", { map: makeGroundTexture() }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.01, -70);
    ground.receiveShadow = true;
    scene.add(ground);

    const road = new THREE.Mesh(new THREE.PlaneGeometry(LANE_WIDTH * LANE_COUNT, 200), toonMat("#dfe3ee"));
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0, -70);
    road.receiveShadow = true;
    scene.add(road);

    const dividerMat = toonMat("#8b7cc9");
    for (const x of [-LANE_WIDTH / 2, LANE_WIDTH / 2]) {
      const divider = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.02, 200), dividerMat);
      divider.position.set(x, 0.015, -70);
      scene.add(divider);
    }

    // Décor recyclé le long de la route.
    const decor: { mesh: THREE.Object3D; baseZ: number }[] = [];
    const decorCount = 14;
    for (let i = 0; i < decorCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const mesh = i % 3 === 0 ? buildBookStack() : buildPlanetDecor();
      const z = -4 - (i / decorCount) * 90;
      mesh.position.set(side * (LANE_WIDTH * 1.9 + Math.random() * 1.2), 0, z);
      enableShadows(mesh);
      scene.add(mesh);
      decor.push({ mesh, baseZ: z });
    }

    const player = buildPlayer();
    player.position.set(LANE_X[laneRef.current], 0, PLAYER_Z);
    enableShadows(player);
    scene.add(player);

    const coinMat = toonMat("#f5c445");
    // "low" : obstacle au sol, à sauter. "high" : en hauteur, à esquiver en s'abaissant.
    const obstacleDefs: { build: () => THREE.Group; clearance: Clearance }[] = [
      { build: buildRulerObstacle, clearance: "low" },
      { build: buildPencilObstacle, clearance: "low" },
      { build: buildMeteorObstacle, clearance: "low" },
      { build: buildBannerObstacle, clearance: "high" },
    ];

    const spawnItem = () => {
      const id = nextIdRef.current++;
      const isCoin = Math.random() < 0.65;
      const laneIndex = Math.floor(Math.random() * LANE_COUNT) as 0 | 1 | 2;
      let mesh: THREE.Object3D;
      let clearance: Clearance | undefined;
      if (isCoin) {
        mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.14, 20), coinMat);
        mesh.rotation.x = Math.PI / 2;
        addOutline(mesh, "#161a2c", 0.12);
      } else {
        const def = obstacleDefs[Math.floor(Math.random() * obstacleDefs.length)];
        mesh = def.build();
        clearance = def.clearance;
      }
      mesh.position.set(LANE_X[laneIndex], isCoin ? 0.85 : 0, SPAWN_Z);
      enableShadows(mesh);
      scene.add(mesh);
      itemsRef.current.push({
        id,
        kind: isCoin ? "coin" : "obstacle",
        lane: laneIndex,
        z: SPAWN_Z,
        resolved: false,
        mesh,
        clearance,
      });
    };

    let last = performance.now();
    let bobPhase = 0;
    let leanTarget = 0;

    const loop = (time: number) => {
      const dt = Math.min(48, time - last);
      last = time;

      let speed = RUN_SPEED;
      if (runModeRef.current === "gate-wait") {
        speed = GATE_WAIT_SPEED;
        // La résolution se fait plus bas, au moment où la porte franchit
        // réellement le joueur (pas sur un minuteur indépendant) : on ne
        // veut jamais perdre/gagner le point avant d'avoir vraiment
        // dépassé la porte choisie.
      } else if (runModeRef.current === "gate-boost") {
        speed = BOOST_SPEED;
        boostTimeLeftRef.current -= dt;
        if (boostTimeLeftRef.current <= 0) runModeRef.current = "run";
      } else {
        nextGateInRef.current -= dt;
        if (nextGateInRef.current <= 0) beginGateWait(scene);
      }

      if (runModeRef.current === "run") {
        spawnTimerRef.current += dt;
        if (spawnTimerRef.current >= SPAWN_MS) {
          spawnTimerRef.current = 0;
          spawnItem();
        }
      }

      const distance = dt * speed;

      // Décor.
      for (const d of decor) {
        d.mesh.position.z += distance;
        if (d.mesh.position.z > 6) d.mesh.position.z -= decorCount * 6.4;
      }

      // Portes du portail en cours : avancent avec le joueur, se colorent
      // pour indiquer la voie actuellement choisie. La résolution (point
      // gagné/perdu) se déclenche ici, au moment exact où la porte franchit
      // le joueur — jamais avant, même si le choix final est déjà fait.
      if (doorsRef.current.length > 0) {
        setGateProgress(
          Math.max(0, Math.min(1, (PLAYER_Z - doorsRef.current[0].z) / (PLAYER_Z - GATE_Z))),
        );
      }
      const remainingDoors: typeof doorsRef.current = [];
      for (const d of doorsRef.current) {
        d.z += distance;
        d.handle.group.position.z = d.z;
        d.handle.pillarMat.color.set(d.lane === laneRef.current ? "#38bdf8" : "#8b7cc9");

        if (runModeRef.current === "gate-wait" && d.z >= PLAYER_Z) {
          resolveGate(scene, camera, container);
        }

        if (d.z > DESPAWN_Z) {
          scene.remove(d.handle.group);
          continue;
        }
        remainingDoors.push(d);
      }
      doorsRef.current = remainingDoors;

      // Objets (pièces / obstacles).
      const remaining: RunnerItem[] = [];
      for (const item of itemsRef.current) {
        item.z += distance;
        item.mesh.position.z = item.z;
        if (item.kind === "coin") item.mesh.rotation.z += dt * 0.006;

        if (!item.resolved && item.z >= PLAYER_Z) {
          item.resolved = true;
          if (item.lane === laneRef.current) {
            if (item.kind === "coin") {
              scoreRef.current += 5;
              setScore(scoreRef.current);
              spawnPopup(item.lane, "+5", "#38bdf8", scene, camera, container);
            } else {
              const avoided =
                (item.clearance === "low" && isJumpingRef.current) ||
                (item.clearance === "high" && isDuckingRef.current);
              if (!avoided) {
                livesRef.current -= 1;
                setLives(livesRef.current);
                spawnPopup(item.lane, "-1 vie", "#f87171", scene, camera, container);
                triggerHitFlash();
                if (livesRef.current <= 0) requestAnimationFrame(() => endGame());
              }
            }
          }
        }

        if (item.z > DESPAWN_Z) {
          scene.remove(item.mesh);
          disposeObject3D(item.mesh, item.kind === "obstacle");
          continue;
        }
        remaining.push(item);
      }
      itemsRef.current = remaining;

      // Personnage : suit la voie, rebondit, s'incline dans les virages.
      const targetX = LANE_X[laneRef.current];
      leanTarget = (targetX - player.position.x) * -0.25;
      player.position.x += (targetX - player.position.x) * Math.min(1, dt * 0.012);
      player.rotation.z += (leanTarget - player.rotation.z) * Math.min(1, dt * 0.01);
      bobPhase += dt * (runModeRef.current === "gate-wait" ? 0.004 : 0.012);
      const body = player.getObjectByName("body");
      if (body) body.position.y = 0.58 + Math.sin(bobPhase) * 0.06;

      // Saut (arc temporel) et abaissement (mise à l'échelle verticale,
      // pieds ancrés au sol car le groupe a son origine à y=0).
      if (isJumpingRef.current) {
        jumpTRef.current += dt;
        if (jumpTRef.current >= JUMP_DURATION_MS) {
          isJumpingRef.current = false;
          jumpTRef.current = 0;
          player.position.y = 0;
        } else {
          player.position.y = Math.sin((jumpTRef.current / JUMP_DURATION_MS) * Math.PI) * JUMP_HEIGHT;
        }
      }
      player.scale.y += ((isDuckingRef.current ? DUCK_SCALE_Y : 1) - player.scale.y) * Math.min(1, dt * 0.02);

      // Caméra : suit doucement le joueur.
      camera.position.x += (player.position.x * 0.6 - camera.position.x) * Math.min(1, dt * 0.006);
      camera.lookAt(player.position.x * 0.4, 1.1, -10);

      renderer.render(scene, camera);
      rafRef.current = requestAnimationFrame(loop);
    };

    rafRef.current = requestAnimationFrame(loop);

    const handleResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener("resize", handleResize);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      window.removeEventListener("resize", handleResize);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, endGame]);

  // Contrôles clavier.
  useEffect(() => {
    if (phase !== "playing") return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" || e.key === "a") {
        laneRef.current = Math.max(0, laneRef.current - 1) as 0 | 1 | 2;
        setLane(laneRef.current);
      } else if (e.key === "ArrowRight" || e.key === "d") {
        laneRef.current = Math.min(2, laneRef.current + 1) as 0 | 1 | 2;
        setLane(laneRef.current);
      } else if (e.key === "ArrowUp" || e.key === "w" || e.key === " ") {
        e.preventDefault();
        if (!isJumpingRef.current && !isDuckingRef.current) {
          isJumpingRef.current = true;
          jumpTRef.current = 0;
        }
      } else if (e.key === "ArrowDown" || e.key === "s") {
        e.preventDefault();
        if (!isJumpingRef.current) isDuckingRef.current = true;
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown" || e.key === "s") isDuckingRef.current = false;
    };
    window.addEventListener("keydown", handleKey);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [phase]);

  const continueWithNewGame = async () => {
    if (!game) return;
    if (!game.sourceFicheId) {
      setRegenerateError("La fiche d'origine de ce jeu est introuvable.");
      return;
    }

    setPhase("regenerating");
    setRegenerateError("");
    setRegenerateProgress("Lecture de la fiche...");

    const supabase = createClient();
    const { data: fiche, error: ficheError } = await supabase
      .from("fiches")
      .select("content")
      .eq("id", game.sourceFicheId)
      .single();

    if (ficheError || !fiche?.content) {
      setRegenerateError("La fiche d'origine de ce jeu est introuvable.");
      setPhase("gameover");
      return;
    }

    const basePayload = { title: game.title, sourceFicheId: game.sourceFicheId, gameSetId: params.id };

    try {
      setRegenerateProgress("Génération d'un nouveau parcours...");
      const response = await fetch("/api/revision/game", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: fiche.content, ...basePayload }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "La génération a échoué.");
      }
      const data = await response.json();

      if (data.needsChunking) {
        const condensedChunks: string[] = [];
        for (let i = 0; i < data.chunks.length; i++) {
          if (i > 0) {
            setRegenerateProgress(`Pause anti-surcharge avant la suite (${i}/${data.chunks.length})...`);
            await new Promise((resolve) => setTimeout(resolve, CHUNK_DELAY_MS));
          }
          setRegenerateProgress(`Lecture du contenu (${i + 1}/${data.chunks.length})...`);
          const chunkResponse = await fetch("/api/generate-notes/chunk", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chunk: data.chunks[i], source: "document" }),
          });
          if (!chunkResponse.ok) {
            const chunkData = await chunkResponse.json().catch(() => ({}));
            throw new Error(chunkData.error || "La génération a échoué.");
          }
          const chunkData = await chunkResponse.json();
          condensedChunks.push(chunkData.condensed ?? "");
        }
        setRegenerateProgress("Génération d'un nouveau parcours...");
        await new Promise((resolve) => setTimeout(resolve, CHUNK_DELAY_MS));
        const finalResponse = await fetch("/api/revision/game/finalize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ condensedChunks, ...basePayload }),
        });
        if (!finalResponse.ok) {
          const finalData = await finalResponse.json().catch(() => ({}));
          throw new Error(finalData.error || "La génération a échoué.");
        }
      }

      await fetchGame();
      startGame();
    } catch (err) {
      setRegenerateError(err instanceof Error ? err.message : "Une erreur est survenue.");
      setPhase("gameover");
    }
  };

  if (error) {
    return (
      <div className="flex flex-col items-center px-4 py-12">
        <div className="w-full max-w-xl text-center">
          <p className="mb-4 text-sm text-red-200">{error}</p>
          <Link href="/app/revision" className="text-sm font-medium text-[#38bdf8] hover:underline">
            ← Retour à Révision
          </Link>
        </div>
      </div>
    );
  }

  if (!game) {
    return (
      <div className="flex flex-col items-center px-4 py-12">
        <p className="text-sm text-[#8b97b0]">Chargement...</p>
      </div>
    );
  }

  const headerBar = (
    <div className="mb-6 flex w-full max-w-2xl items-center justify-between">
      <Link href="/app/revision" className="text-base font-medium text-[#8b97b0] transition-colors hover:text-[#e7ecf5]">
        ← Révision
      </Link>
      <button
        onClick={handleDelete}
        disabled={deleting}
        className="text-base font-medium text-red-300 transition-colors hover:text-red-200 disabled:opacity-50"
      >
        Supprimer
      </button>
    </div>
  );

  if (phase === "playing") {
    return (
      <div className="fixed inset-0 z-50 overflow-hidden bg-[#070a12]">
        <div ref={mountRef} className="absolute inset-0" />

        {hitFlash && <div className="pointer-events-none absolute inset-0 z-30 bg-red-500/25" />}

        <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between px-4 pt-4">
          <Link
            href="/app/revision"
            className="rounded-full bg-black/35 px-3 py-1.5 text-sm font-medium text-white/90 backdrop-blur-sm transition-colors hover:bg-black/45 hover:text-white"
          >
            ← Quitter
          </Link>
          <span className="rounded-full bg-black/35 px-4 py-1.5 text-2xl font-extrabold text-white backdrop-blur-sm">
            {score}
          </span>
          <span className="rounded-full bg-black/35 px-3 py-1.5 text-lg backdrop-blur-sm">
            {"❤️".repeat(Math.max(0, lives))}
            {"🖤".repeat(Math.max(0, 3 - lives))}
          </span>
        </div>

        {activeGate && (
          <div className="absolute inset-x-0 top-16 z-20 flex justify-center px-4">
            <div className="w-full max-w-md rounded-2xl bg-[#0b1120]/90 px-5 py-4 shadow-xl ring-1 ring-white/10 backdrop-blur-sm">
              <div className="mb-3 h-1.5 w-full overflow-hidden rounded-full bg-[#232d45]">
                <div
                  className="h-full rounded-full bg-[#38bdf8] transition-[width] duration-100"
                  style={{ width: `${gateProgress * 100}%` }}
                />
              </div>
              <p className="text-center text-base font-semibold text-[#e7ecf5]">
                {activeGate.question}
              </p>
            </div>
          </div>
        )}

        {popups.map((p) => (
          <span
            key={p.id}
            className="popup-float pointer-events-none absolute z-10 -translate-x-1/2 text-xl font-extrabold drop-shadow-[0_2px_2px_rgba(0,0,0,0.5)]"
            style={{ left: p.x, top: p.y, color: p.color }}
          >
            {p.text}
          </span>
        ))}
      </div>
    );
  }

  let content: React.ReactNode;

  if (phase === "intro") {
    content = (
      <>
        {headerBar}
        <div className="w-full max-w-2xl text-center">
          <h1 className="mb-2 text-3xl font-bold text-[#e7ecf5]">{game.title || "Jeu"}</h1>
          <p className="mb-8 text-base text-[#8b97b0]">
            Cours dans la bonne voie, ramasse les pièces, évite les obstacles. À chaque portail, ça
            ralentit : lis la question, place-toi dans la bonne voie avant que ça reparte. ← → (ou
            A/D) pour changer de voie, ↑ (ou espace) pour sauter, ↓ (ou S) pour t&apos;abaisser.
          </p>
          {game.bestScore !== null && (
            <p className="mb-8 text-sm text-[#6b7690]">Meilleur score : {game.bestScore}</p>
          )}
          <button
            onClick={startGame}
            className="rounded-full bg-[#2563eb] px-8 py-3.5 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
          >
            Commencer à courir
          </button>
        </div>
      </>
    );
  } else if (phase === "regenerating") {
    content = (
      <>
        {headerBar}
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#38bdf8]" />
          <p className="text-base text-[#8b97b0]">{regenerateProgress}</p>
        </div>
      </>
    );
  } else if (phase === "gameover") {
    const best = Math.max(finalScore, game.bestScore ?? 0);
    content = (
      <>
        {headerBar}
        <div className="w-full max-w-2xl text-center">
          <h1 className="mb-3 text-3xl font-bold text-[#e7ecf5]">Course terminée</h1>
          {regenerateError && <p className="mb-4 text-sm text-red-300">{regenerateError}</p>}
          <p className="mb-2 text-7xl font-bold text-[#38bdf8]">{finalScore}</p>
          <p className="mb-10 text-base text-[#8b97b0]">Meilleur score : {best}</p>
          <div className="flex items-center justify-center gap-4">
            <button
              onClick={startGame}
              className="rounded-full border border-[#2a3552] px-8 py-3.5 text-base font-medium text-[#c3cbdc] transition-colors transition-transform duration-150 hover:bg-[#1b2440] active:scale-95"
            >
              Rejouer
            </button>
            <button
              onClick={continueWithNewGame}
              className="rounded-full bg-[#2563eb] px-8 py-3.5 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
            >
              Nouveau parcours
            </button>
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center overflow-y-auto bg-[#070a12] px-4 py-6">
      {content}
    </div>
  );
}
