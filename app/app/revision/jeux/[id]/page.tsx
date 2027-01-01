"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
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

interface RunnerItem {
  id: number;
  kind: ItemKind;
  lane: 0 | 1 | 2;
  y: number;
  resolved: boolean;
}

interface Popup {
  id: number;
  lane: 0 | 1 | 2;
  y: number;
  text: string;
  color: string;
}

const PLAYER_ROW = 84;
const LANE_COUNT = 3;
const RUN_SPEED = 0.046; // % de hauteur par ms en vitesse de croisière
const GATE_WAIT_SPEED = 0.006;
const BOOST_SPEED = 0.072;
const BOOST_MS = 900;
const GATE_COUNTDOWN_MS = 7000;
const SPAWN_MS = 850;
const GATE_INTERVAL_MIN_MS = 6000;
const GATE_INTERVAL_MAX_MS = 9500;
const CHUNK_DELAY_MS = 60000;

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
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
  const [items, setItems] = useState<RunnerItem[]>([]);
  const [popups, setPopups] = useState<Popup[]>([]);
  const [runMode, setRunMode] = useState<RunMode>("run");
  const [activeGate, setActiveGate] = useState<RunnerGate | null>(null);
  const [gateProgress, setGateProgress] = useState(1);
  const [hitFlash, setHitFlash] = useState(false);
  const [finalScore, setFinalScore] = useState(0);
  const [regenerateError, setRegenerateError] = useState("");
  const [regenerateProgress, setRegenerateProgress] = useState("");

  const laneRef = useRef<0 | 1 | 2>(1);
  const nextIdRef = useRef(0);
  const gatesQueueRef = useRef<RunnerGate[]>([]);
  const livesRef = useRef(3);
  const scoreRef = useRef(0);
  const spawnTimerRef = useRef(0);
  const runModeRef = useRef<RunMode>("run");
  const gateTimeLeftRef = useRef(0);
  const boostTimeLeftRef = useRef(0);
  const nextGateInRef = useRef(7000);
  const activeGateRef = useRef<RunnerGate | null>(null);
  const rafRef = useRef<number | null>(null);
  const bgOffsetRef = useRef(0);
  const [bgTick, setBgTick] = useState(0);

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

  const spawnItem = () => {
    const id = nextIdRef.current++;
    const isCoin = Math.random() < 0.65;
    const randomLane = Math.floor(Math.random() * LANE_COUNT) as 0 | 1 | 2;
    setItems((prev) => [
      ...prev,
      { id, kind: isCoin ? "coin" : "obstacle", lane: randomLane, y: -10, resolved: false },
    ]);
  };

  const spawnPopup = (lane: 0 | 1 | 2, text: string, color: string) => {
    const id = nextIdRef.current++;
    setPopups((prev) => [...prev, { id, lane, y: PLAYER_ROW, text, color }]);
    setTimeout(() => setPopups((prev) => prev.filter((p) => p.id !== id)), 700);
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
    setItems([]);
    setPopups([]);
    setActiveGate(null);
    activeGateRef.current = null;
    runModeRef.current = "run";
    setRunMode("run");
    nextIdRef.current = 0;
    gatesQueueRef.current = [];
    spawnTimerRef.current = 0;
    nextGateInRef.current = 3500;
    setPhase("playing");
  };

  const beginGateWait = () => {
    const gate = nextGate();
    if (!gate) return;
    activeGateRef.current = gate;
    setActiveGate(gate);
    runModeRef.current = "gate-wait";
    setRunMode("gate-wait");
    gateTimeLeftRef.current = GATE_COUNTDOWN_MS;
    setGateProgress(1);
  };

  const resolveGate = () => {
    const gate = activeGateRef.current;
    if (gate) {
      if (laneRef.current === gate.correctIndex) {
        scoreRef.current += 25;
        setScore(scoreRef.current);
        spawnPopup(laneRef.current, "+25", "text-emerald-400");
      } else {
        livesRef.current -= 1;
        setLives(livesRef.current);
        spawnPopup(laneRef.current, "-1 vie", "text-red-400");
        triggerHitFlash();
      }
    }
    activeGateRef.current = null;
    setActiveGate(null);
    runModeRef.current = "gate-boost";
    setRunMode("gate-boost");
    boostTimeLeftRef.current = BOOST_MS;
    nextGateInRef.current =
      GATE_INTERVAL_MIN_MS + Math.random() * (GATE_INTERVAL_MAX_MS - GATE_INTERVAL_MIN_MS);

    if (livesRef.current <= 0) {
      requestAnimationFrame(() => endGame());
    }
  };

  // Boucle de jeu.
  useEffect(() => {
    if (phase !== "playing") return;

    let last = performance.now();

    const loop = (time: number) => {
      const dt = Math.min(48, time - last);
      last = time;

      let speed = RUN_SPEED;
      if (runModeRef.current === "gate-wait") {
        speed = GATE_WAIT_SPEED;
        gateTimeLeftRef.current -= dt;
        setGateProgress(Math.max(0, gateTimeLeftRef.current / GATE_COUNTDOWN_MS));
        if (gateTimeLeftRef.current <= 0) resolveGate();
      } else if (runModeRef.current === "gate-boost") {
        speed = BOOST_SPEED;
        boostTimeLeftRef.current -= dt;
        if (boostTimeLeftRef.current <= 0) {
          runModeRef.current = "run";
          setRunMode("run");
        }
      } else {
        nextGateInRef.current -= dt;
        if (nextGateInRef.current <= 0) beginGateWait();
      }

      bgOffsetRef.current = (bgOffsetRef.current + dt * speed * 3) % 200;
      setBgTick(bgOffsetRef.current);

      if (runModeRef.current === "run") {
        spawnTimerRef.current += dt;
        if (spawnTimerRef.current >= SPAWN_MS) {
          spawnTimerRef.current = 0;
          spawnItem();
        }
      }

      setItems((prev) => {
        const updated: RunnerItem[] = [];
        for (const item of prev) {
          const newY = item.y + dt * speed;
          let resolved = item.resolved;

          if (!resolved && newY >= PLAYER_ROW) {
            resolved = true;
            if (item.lane === laneRef.current) {
              if (item.kind === "coin") {
                scoreRef.current += 5;
                setScore(scoreRef.current);
                spawnPopup(item.lane, "+5", "text-[#38bdf8]");
              } else {
                livesRef.current -= 1;
                setLives(livesRef.current);
                spawnPopup(item.lane, "-1 vie", "text-red-400");
                triggerHitFlash();
                if (livesRef.current <= 0) {
                  requestAnimationFrame(() => endGame());
                }
              }
            }
          }

          if (newY < 120) updated.push({ ...item, y: newY, resolved });
        }
        return updated;
      });

      rafRef.current = requestAnimationFrame(loop);
    };

    rafRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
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
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [phase]);

  const moveLane = (direction: -1 | 1) => {
    laneRef.current = Math.max(0, Math.min(2, laneRef.current + direction)) as 0 | 1 | 2;
    setLane(laneRef.current);
  };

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

  void bgTick;
  const laneCenter = (l: number) => (l + 0.5) * (100 / LANE_COUNT);
  // Effet de profondeur simple : les objets grossissent et les voies
  // convergent légèrement vers le haut, pour simuler une perspective.
  const depthScale = (y: number) => 0.45 + Math.max(0, Math.min(1, y / 100)) * 0.85;
  const converge = (x: number, y: number) => {
    const t = Math.max(0, Math.min(1, y / 100));
    const narrow = (1 - t) * 18; // jusqu'à 18% de resserrement vers l'horizon
    return 50 + (x - 50) * (1 - narrow / 100);
  };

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
            A/D) pour changer de voie.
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
  } else {
    // phase === "playing"
    content = (
      <div className="flex h-full w-full max-w-md flex-col items-center">
        <div className="mb-3 flex w-full items-center justify-between px-1">
          <Link href="/app/revision" className="text-sm font-medium text-[#8b97b0] transition-colors hover:text-[#e7ecf5]">
            ← Quitter
          </Link>
          <span className="text-2xl font-bold text-[#e7ecf5]">{score}</span>
          <span className="text-xl">
            {"❤️".repeat(Math.max(0, lives))}
            {"🖤".repeat(Math.max(0, 3 - lives))}
          </span>
        </div>

        <div
          className={`relative w-full flex-1 overflow-hidden rounded-xl border transition-colors duration-150 ${
            hitFlash ? "border-red-500" : "border-[#232d45]"
          }`}
          style={{
            background: "linear-gradient(to bottom, #0a0e1a 0%, #0f1630 55%, #16203f 100%)",
          }}
        >
          {hitFlash && <div className="pointer-events-none absolute inset-0 z-30 bg-red-500/20" />}

          {/* Lignes de vitesse défilantes (parallax). */}
          <div
            className="pointer-events-none absolute inset-0 opacity-30"
            style={{
              backgroundImage:
                "repeating-linear-gradient(to bottom, transparent 0px, transparent 26px, rgba(56,189,248,0.25) 27px, transparent 28px)",
              backgroundPositionY: `${bgOffsetRef.current}px`,
            }}
          />

          {/* Route en trapèze (perspective). */}
          <div
            className="absolute inset-x-0 bottom-0 top-0"
            style={{
              clipPath: "polygon(18% 0%, 82% 0%, 100% 100%, 0% 100%)",
              background: "linear-gradient(to bottom, #111a33 0%, #18213f 100%)",
            }}
          >
            {[1, 2].map((i) => (
              <div
                key={i}
                className="absolute top-0 bottom-0 w-px bg-[#2a3654]/70"
                style={{ left: `${(i * 100) / 3}%` }}
              />
            ))}
          </div>

          {/* Bannière de portail. */}
          {activeGate && (
            <div className="absolute inset-x-0 top-0 z-20 bg-[#0b1120]/95 px-4 pt-3 pb-2 shadow-lg">
              <div className="mb-2 h-1 w-full overflow-hidden rounded-full bg-[#232d45]">
                <div
                  className="h-full rounded-full bg-[#38bdf8] transition-[width] duration-100"
                  style={{ width: `${gateProgress * 100}%` }}
                />
              </div>
              <p className="text-center text-base font-semibold text-[#e7ecf5]">
                {activeGate.question}
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center text-sm font-medium">
                {activeGate.options.map((opt, i) => (
                  <span
                    key={i}
                    className={`rounded-md border px-2 py-1.5 transition-colors ${
                      lane === i
                        ? "border-[#2563eb] bg-[#2563eb]/25 text-[#e7ecf5]"
                        : "border-[#2a3552] text-[#8b97b0]"
                    }`}
                  >
                    {opt}
                  </span>
                ))}
              </div>
            </div>
          )}

          {items.map((item) => {
            const scale = depthScale(item.y);
            return (
              <div
                key={item.id}
                className="absolute flex items-center justify-center"
                style={{
                  left: `${converge(laneCenter(item.lane), item.y)}%`,
                  top: `${item.y}%`,
                  transform: `translate(-50%, -50%) scale(${scale})`,
                  fontSize: "2rem",
                }}
              >
                {item.kind === "coin" ? (
                  <span className="inline-block animate-[spin_1.1s_linear_infinite]">🪙</span>
                ) : (
                  <span>🚧</span>
                )}
              </div>
            );
          })}

          {popups.map((p) => (
            <span
              key={p.id}
              className={`popup-float pointer-events-none absolute -translate-x-1/2 text-lg font-bold ${p.color}`}
              style={{
                left: `${converge(laneCenter(p.lane), p.y)}%`,
                top: `${p.y}%`,
              }}
            >
              {p.text}
            </span>
          ))}

          {/* Personnage. */}
          <div
            className="runner-bob absolute flex items-center justify-center text-5xl transition-[left] duration-150 ease-out"
            style={{
              left: `${converge(laneCenter(lane), PLAYER_ROW)}%`,
              top: `${PLAYER_ROW}%`,
              transform: "translate(-50%, -50%)",
            }}
          >
            🏃
          </div>
        </div>

        <div className="mt-4 flex items-center gap-6 pb-2">
          <button
            onClick={() => moveLane(-1)}
            className="flex h-14 w-14 items-center justify-center rounded-full border border-[#2a3552] text-2xl text-[#c3cbdc] transition-colors hover:bg-[#1b2440] active:scale-95"
          >
            ←
          </button>
          <button
            onClick={() => moveLane(1)}
            className="flex h-14 w-14 items-center justify-center rounded-full border border-[#2a3552] text-2xl text-[#c3cbdc] transition-colors hover:bg-[#1b2440] active:scale-95"
          >
            →
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center overflow-y-auto bg-[#070a12] px-4 py-6">
      {content}
    </div>
  );
}
