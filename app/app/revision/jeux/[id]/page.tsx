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
interface RunnerFact {
  text: string;
  correct: boolean;
}
interface GameData {
  title: string | null;
  subject: string | null;
  sourceFicheId: string | null;
  gates: RunnerGate[];
  facts: RunnerFact[];
  bestScore: number | null;
}

type Phase = "intro" | "playing" | "regenerating" | "gameover";
type ItemKind = "coin" | "bomb" | "gate";

interface RunnerItem {
  id: number;
  kind: ItemKind;
  lane: 0 | 1 | 2; // pour coin/bomb : la voie où se trouve l'objet
  y: number; // 0 (haut) -> 100+ (hors écran après le joueur)
  resolved: boolean;
  label: string;
  gate?: RunnerGate;
}

const PLAYER_ROW = 86;
const LANE_COUNT = 3;
const START_SPEED = 0.028; // % de la hauteur par ms
const SPEED_RAMP_PER_SEC = 0.00045;
const START_SPAWN_MS = 1400;
const MIN_SPAWN_MS = 650;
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
  const [activeGateId, setActiveGateId] = useState<number | null>(null);
  const [finalScore, setFinalScore] = useState(0);
  const [regenerateError, setRegenerateError] = useState("");
  const [regenerateProgress, setRegenerateProgress] = useState("");

  const laneRef = useRef<0 | 1 | 2>(1);
  const nextIdRef = useRef(0);
  const factsQueueRef = useRef<RunnerFact[]>([]);
  const gatesQueueRef = useRef<RunnerGate[]>([]);
  const livesRef = useRef(3);
  const scoreRef = useRef(0);
  const startTimeRef = useRef(0);
  const spawnTimerRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  const fetchGame = useCallback(() => {
    const supabase = createClient();
    return supabase
      .from("game_sets")
      .select("title, source_fiche_id, gates, facts, best_score")
      .eq("id", params.id)
      .single()
      .then(({ data, error }) => {
        if (error || !data) {
          setError("Ce jeu est introuvable.");
          return;
        }
        setGame({
          title: data.title,
          subject: null,
          sourceFicheId: data.source_fiche_id,
          gates: Array.isArray(data.gates) ? data.gates : [],
          facts: Array.isArray(data.facts) ? data.facts : [],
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

  const nextFact = (): RunnerFact | null => {
    if (factsQueueRef.current.length === 0) {
      if (!game || game.facts.length === 0) return null;
      factsQueueRef.current = shuffle(game.facts);
    }
    return factsQueueRef.current.shift() ?? null;
  };

  const nextGate = (): RunnerGate | null => {
    if (gatesQueueRef.current.length === 0) {
      if (!game || game.gates.length === 0) return null;
      gatesQueueRef.current = shuffle(game.gates);
    }
    return gatesQueueRef.current.shift() ?? null;
  };

  const spawnItem = () => {
    const spawnGate = nextIdRef.current % 4 === 3;
    const id = nextIdRef.current++;

    if (spawnGate) {
      const gate = nextGate();
      if (gate) {
        setItems((prev) => [
          ...prev,
          { id, kind: "gate", lane: 1, y: -8, resolved: false, label: gate.question, gate },
        ]);
        return;
      }
    }

    const fact = nextFact();
    if (!fact) return;
    const randomLane = Math.floor(Math.random() * LANE_COUNT) as 0 | 1 | 2;
    setItems((prev) => [
      ...prev,
      {
        id,
        kind: fact.correct ? "coin" : "bomb",
        lane: randomLane,
        y: -8,
        resolved: false,
        label: fact.text,
      },
    ]);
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
    setActiveGateId(null);
    nextIdRef.current = 0;
    factsQueueRef.current = [];
    gatesQueueRef.current = [];
    spawnTimerRef.current = 0;
    startTimeRef.current = performance.now();
    setPhase("playing");
  };

  // Boucle de jeu.
  useEffect(() => {
    if (phase !== "playing") return;

    let last = performance.now();

    const loop = (time: number) => {
      const dt = time - last;
      last = time;
      const elapsedSec = (time - startTimeRef.current) / 1000;
      const speed = START_SPEED + elapsedSec * SPEED_RAMP_PER_SEC;
      const spawnInterval = Math.max(MIN_SPAWN_MS, START_SPAWN_MS - elapsedSec * 25);

      spawnTimerRef.current += dt;
      if (spawnTimerRef.current >= spawnInterval) {
        spawnTimerRef.current = 0;
        spawnItem();
      }

      setItems((prev) => {
        const updated: RunnerItem[] = [];
        for (const item of prev) {
          const newY = item.y + dt * speed;
          let resolved = item.resolved;

          if (!resolved && newY >= PLAYER_ROW) {
            resolved = true;
            if (item.kind === "gate") {
              setActiveGateId(null);
              // Le portail couvre les 3 voies (item.lane vaut toujours 1) :
              // on compare la voie du joueur à gate.correctIndex, pas à item.lane.
              if (item.gate) {
                if (laneRef.current === item.gate.correctIndex) {
                  scoreRef.current += 20;
                  setScore(scoreRef.current);
                } else {
                  livesRef.current -= 1;
                  setLives(livesRef.current);
                }
              }
            } else if (item.lane === laneRef.current) {
              if (item.kind === "coin") {
                scoreRef.current += 10;
                setScore(scoreRef.current);
              } else {
                livesRef.current -= 1;
                setLives(livesRef.current);
              }
            }
            if (livesRef.current <= 0) {
              requestAnimationFrame(() => endGame());
            }
          }

          if (item.kind === "gate" && !resolved) {
            setActiveGateId(item.id);
          }

          if (newY < 120) {
            updated.push({ ...item, y: newY, resolved });
          }
        }
        return updated;
      });

      rafRef.current = requestAnimationFrame(loop);
    };

    rafRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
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

    const basePayload = {
      title: game.title,
      sourceFicheId: game.sourceFicheId,
      gameSetId: params.id,
    };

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
    <div className="mb-6 flex w-full max-w-3xl items-center justify-between">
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

  if (phase === "intro") {
    return (
      <div className="flex flex-col items-center px-4 py-12">
        {headerBar}
        <div className="w-full max-w-2xl text-center">
          <h1 className="mb-2 text-3xl font-bold text-[#e7ecf5]">{game.title || "Jeu"}</h1>
          <p className="mb-8 text-base text-[#8b97b0]">
            Cours dans la bonne voie ! Ramasse les 🪙 vraies, évite les 💣 fausses, et à chaque
            portail choisis la voie avec la bonne réponse. ← → (ou A/D) pour changer de voie.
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
      </div>
    );
  }

  if (phase === "regenerating") {
    return (
      <div className="flex flex-col items-center px-4 py-12">
        {headerBar}
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#38bdf8]" />
          <p className="text-base text-[#8b97b0]">{regenerateProgress}</p>
        </div>
      </div>
    );
  }

  if (phase === "gameover") {
    const best = Math.max(finalScore, game.bestScore ?? 0);
    return (
      <div className="flex flex-col items-center px-4 py-12">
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
      </div>
    );
  }

  // phase === "playing"
  const activeGate = items.find((it) => it.id === activeGateId)?.gate;

  return (
    <div className="flex flex-col items-center px-4 py-8">
      <div className="mb-4 flex w-full max-w-2xl items-center justify-between">
        <span className="text-2xl font-bold text-[#e7ecf5]">{score}</span>
        <span className="text-xl">
          {"❤️".repeat(Math.max(0, lives))}
          {"🖤".repeat(Math.max(0, 3 - lives))}
        </span>
      </div>

      {activeGate && (
        <div className="mb-3 grid w-full max-w-2xl grid-cols-3 gap-2 text-center text-sm font-medium text-[#c3cbdc]">
          <p className="col-span-3 mb-1 text-base font-semibold text-[#e7ecf5]">
            {activeGate.question}
          </p>
          {activeGate.options.map((opt, i) => (
            <span
              key={i}
              className={`rounded-md border px-2 py-1.5 ${lane === i ? "border-[#2563eb] bg-[#2563eb]/20" : "border-[#2a3552]"}`}
            >
              {opt}
            </span>
          ))}
        </div>
      )}

      <div className="relative h-[60vh] w-full max-w-2xl overflow-hidden rounded-xl border border-[#232d45] bg-gradient-to-b from-[#0b1120] to-[#131b30]">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="absolute top-0 bottom-0 border-r border-dashed border-[#232d45]/60"
            style={{ left: `${((i + 1) * 100) / 3}%` }}
          />
        ))}

        {items.map((item) => {
          if (item.kind === "gate") {
            return (
              <div
                key={item.id}
                className="absolute inset-x-0 h-1 bg-[#38bdf8]/70"
                style={{ top: `${item.y}%` }}
              />
            );
          }
          return (
            <div
              key={item.id}
              className="absolute flex -translate-x-1/2 flex-col items-center text-3xl"
              style={{ left: `${((item.lane + 0.5) * 100) / 3}%`, top: `${item.y}%` }}
            >
              {item.kind === "coin" ? "🪙" : "💣"}
              <span className="max-w-20 text-center text-[10px] leading-tight text-[#8b97b0]">
                {item.label}
              </span>
            </div>
          );
        })}

        <div
          className="absolute flex -translate-x-1/2 items-center justify-center text-4xl transition-[left] duration-100"
          style={{ left: `${((lane + 0.5) * 100) / 3}%`, top: `${PLAYER_ROW}%` }}
        >
          🏃
        </div>
      </div>

      <div className="mt-6 flex items-center gap-6">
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
