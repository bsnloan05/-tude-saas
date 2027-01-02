"use client";

import { useEffect, useRef, useState } from "react";
import { Fredoka } from "next/font/google";
import Link from "next/link";
import { createRunner, type PopupTone, type Runner, type RunnerGate } from "@/lib/runner/engine";

const fredoka = Fredoka({ subsets: ["latin"], weight: ["500", "600", "700"] });

const INK = "#1d1548";

interface RunnerGameProps {
  title: string;
  gates: RunnerGate[];
  bestScore: number | null;
  onFinish: (score: number) => void;
  onDelete: () => void;
  deleting: boolean;
  /** Lance la génération d'un nouveau parcours ; résout à false si elle échoue. */
  onNewCourse: () => Promise<boolean>;
  newCourseStatus: string;
  newCourseError: string;
}

type Phase = "intro" | "playing" | "regenerating" | "gameover";

interface Popup {
  id: number;
  x: number;
  y: number;
  text: string;
  tone: PopupTone;
}

const TONE_COLORS: Record<PopupTone, string> = { star: "#ffcf33", good: "#2fd47a", bad: "#ff4d6d" };

function shuffle<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function Heart({ full }: { full: boolean }) {
  return (
    <svg viewBox="0 0 32 30" className={`h-8 w-8 transition-transform duration-300 sm:h-10 sm:w-10 ${full ? "" : "scale-75"}`} aria-hidden>
      <path
        d="M16 27C7 20 3 15.500 3 10a6.500 6.500 0 0 1 13-2.200A6.500 6.500 0 0 1 29 10c0 5.500-4 10-13 17Z"
        fill={full ? "#ff4d6d" : "#8d7cc9"}
        stroke={INK}
        strokeWidth="3"
        strokeLinejoin="round"
      />
      {full && <path d="M8.500 9.500a3 3 0 0 1 3-2.700" stroke="#fff" strokeWidth="2.200" strokeLinecap="round" fill="none" />}
    </svg>
  );
}

function Key({ children }: { children: React.ReactNode }) {
  return (
    <kbd
      className="inline-flex h-10 min-w-10 items-center justify-center rounded-xl border-[3px] bg-white px-2 text-lg font-bold"
      style={{ borderColor: INK, boxShadow: `0 4px 0 ${INK}` }}
    >
      {children}
    </kbd>
  );
}

const BUTTON =
  "rounded-2xl border-4 px-8 py-3 text-xl font-bold transition-transform duration-100 hover:-translate-y-0.5 active:translate-y-1";
const buttonStyle = { borderColor: INK, boxShadow: `0 6px 0 ${INK}` };

export default function RunnerGame(props: RunnerGameProps) {
  const { title, gates, bestScore, onFinish, onDelete, deleting, onNewCourse, newCourseStatus, newCourseError } = props;
  const [phase, setPhase] = useState<Phase>("intro");
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(1);
  const [lives, setLives] = useState(3);
  const [gate, setGate] = useState<RunnerGate | null>(null);
  const [answer, setAnswer] = useState<{ correct: boolean; text: string } | null>(null);
  const [popups, setPopups] = useState<Popup[]>([]);
  const [hits, setHits] = useState(0);
  const [isRecord, setIsRecord] = useState(false);
  const [unsupported, setUnsupported] = useState(false);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const speedRef = useRef<HTMLDivElement | null>(null);
  const runnerRef = useRef<Runner | null>(null);
  const gatesRef = useRef(gates);
  const queueRef = useRef<RunnerGate[]>([]);
  const finishRef = useRef(onFinish);
  const popupIdRef = useRef(0);
  const bestRef = useRef(bestScore ?? 0);

  useEffect(() => {
    finishRef.current = onFinish;
  }, [onFinish]);
  useEffect(() => {
    gatesRef.current = gates;
    queueRef.current = [];
  }, [gates]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    const timers = new Set<number>();
    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
    };
    let answerTimer = 0;
    let runner: Runner;
    try {
      runner = createRunner(container, {
        fontFamily: fredoka.style.fontFamily,
        calm: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        nextGate: () => {
          if (queueRef.current.length === 0) queueRef.current = shuffle(gatesRef.current);
          return queueRef.current.shift() ?? null;
        },
        events: {
          onScore: (s, c) => {
            setScore(s);
            setCombo(c);
          },
          onLives: setLives,
          onGate: setGate,
          onAnswer: (correct, text) => {
            setAnswer({ correct, text });
            window.clearTimeout(answerTimer);
            answerTimer = window.setTimeout(() => setAnswer(null), correct ? 1300 : 3200);
          },
          onPopup: (text, tone, x, y) => {
            const id = popupIdRef.current++;
            setPopups((list) => [...list.slice(-5), { id, x, y, text, tone }]);
            later(() => setPopups((list) => list.filter((p) => p.id !== id)), 750);
          },
          onHit: () => setHits((n) => n + 1),
          onGameOver: (final) => {
            setPhase("gameover");
            setIsRecord(final > bestRef.current);
            bestRef.current = Math.max(final, bestRef.current);
            finishRef.current(final);
          },
          onGateProgress: (remaining) => {
            if (progressRef.current) progressRef.current.style.transform = `scaleX(${remaining})`;
          },
          onBoost: (amount) => {
            const layer = speedRef.current;
            if (!layer) return;
            layer.style.opacity = String(amount);
            layer.style.display = amount > 0 ? "block" : "none";
          },
        },
      });
    } catch {
      // WebGL indisponible (navigateur ou carte graphique trop ancienne).
      later(() => setUnsupported(true), 0);
      return;
    }
    runnerRef.current = runner;
    // La police doit être chargée avant d'être dessinée sur les panneaux.
    document.fonts.load(`700 80px ${fredoka.style.fontFamily}`).catch(() => {});

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.clearTimeout(answerTimer);
      runnerRef.current = null;
      runner.dispose();
    };
  }, []);

  const play = () => {
    setPopups([]);
    setAnswer(null);
    setHits(0);
    runnerRef.current?.start();
    setPhase("playing");
  };

  const newCourse = async () => {
    setPhase("regenerating");
    if (await onNewCourse()) play();
    else setPhase("gameover");
  };

  // Clavier + glissement du doigt sur mobile.
  useEffect(() => {
    if (phase !== "playing") return;
    const down = (e: KeyboardEvent) => {
      const runner = runnerRef.current;
      if (!runner) return;
      const key = e.key.toLowerCase();
      const isJump = key === "arrowup" || key === "w" || key === "z" || key === " ";
      const isDuck = key === "arrowdown" || key === "s";
      const isLeft = key === "arrowleft" || key === "a" || key === "q";
      const isRight = key === "arrowright" || key === "d";
      if (!isJump && !isDuck && !isLeft && !isRight) return;
      if (e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      if (e.repeat) return;
      if (isLeft) runner.move(-1);
      else if (isRight) runner.move(1);
      else if (isJump) runner.jump();
      else runner.duck(true);
    };
    const release = () => runnerRef.current?.duck(false);
    const up = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === "arrowdown" || key === "s") release();
    };
    let origin: { x: number; y: number } | null = null;
    const touchStart = (e: TouchEvent) => {
      origin = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const touchMove = (e: TouchEvent) => {
      const runner = runnerRef.current;
      if (!origin || !runner) return;
      const dx = e.touches[0].clientX - origin.x;
      const dy = e.touches[0].clientY - origin.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 28) return;
      origin = null;
      if (Math.abs(dx) > Math.abs(dy)) runner.move(dx > 0 ? 1 : -1);
      else if (dy < 0) runner.jump();
      else {
        runner.duck(true);
        runner.duck(false);
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", release);
    window.addEventListener("touchstart", touchStart, { passive: true });
    window.addEventListener("touchmove", touchMove, { passive: true });
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", release);
      window.removeEventListener("touchstart", touchStart);
      window.removeEventListener("touchmove", touchMove);
    };
  }, [phase]);

  const best = Math.max(score, bestScore ?? 0);
  const questionSize = gate && gate.question.length > 90 ? "text-xl sm:text-3xl" : "text-2xl sm:text-4xl";

  return (
    <div className={`${fredoka.className} fixed inset-0 z-50 touch-none select-none overflow-hidden bg-[#8f6bf0]`} style={{ color: INK }}>
      <div ref={mountRef} className="absolute inset-0" />
      <div ref={speedRef} className="runner-speed pointer-events-none absolute inset-0 opacity-0" />
      {phase === "playing" && hits > 0 && <div key={hits} className="runner-hit pointer-events-none absolute inset-0" />}

      {phase === "playing" && (
        <>
          <div className="absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 p-3 sm:p-5">
            <div className="flex items-center gap-2 sm:gap-4">
              <Link
                href="/app/revision"
                aria-label="Quitter le jeu"
                className="flex h-11 w-11 items-center justify-center rounded-full border-4 bg-white transition-transform hover:scale-105"
                style={{ borderColor: INK }}
              >
                <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden>
                  <path d="M3 3l14 14M17 3L3 17" stroke={INK} strokeWidth="4" strokeLinecap="round" />
                </svg>
              </Link>
              <div className="flex gap-0.5" role="img" aria-label={`${lives} vies`}>
                {[0, 1, 2].map((i) => (
                  <Heart key={i} full={i < lives} />
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span
                className="rounded-full border-4 bg-white px-4 py-0.5 text-xl font-bold tabular-nums sm:text-2xl"
                style={{ borderColor: INK }}
              >
                {score} <span className="hidden sm:inline">points</span>
              </span>
              <span
                key={combo}
                className={`rounded-full border-4 px-3 py-0.5 text-xl font-bold sm:text-2xl ${combo > 1 ? "runner-pop bg-[#ffcf33]" : "bg-white"}`}
                style={{ borderColor: INK }}
              >
                x{combo}
              </span>
            </div>
          </div>

          {gate && (
            <div className="pointer-events-none absolute inset-x-0 top-[4.5rem] z-10 flex justify-center px-3 sm:top-5">
              <div
                key={gate.question}
                className="runner-board w-full max-w-[44rem] rounded-2xl border-[5px] bg-[#7c4dff] p-2.5 sm:p-3.5"
                style={{ borderColor: INK, boxShadow: `0 8px 0 ${INK}` }}
              >
                <div className="rounded-lg border-4 bg-white px-4 py-3 sm:px-6 sm:py-4" style={{ borderColor: INK }}>
                  <p className={`text-balance text-center font-bold leading-tight ${questionSize}`}>{gate.question}</p>
                </div>
                <div className="mt-2.5 h-3 overflow-hidden rounded-full border-2 bg-[#4a2fb0]" style={{ borderColor: INK }}>
                  <div ref={progressRef} className="h-full origin-left bg-[#ffcf33]" />
                </div>
              </div>
            </div>
          )}

          {answer && !gate && (
            <div className="pointer-events-none absolute inset-x-0 top-24 z-10 flex justify-center px-4">
              <div
                className="runner-pop max-w-2xl rounded-2xl border-4 px-6 py-3 text-center text-xl font-bold sm:text-2xl"
                style={{ borderColor: INK, background: answer.correct ? "#5fe89a" : "#ffffff", boxShadow: `0 6px 0 ${INK}` }}
              >
                {answer.correct ? "Bonne réponse !" : `C'était : ${answer.text}`}
              </div>
            </div>
          )}

          {popups.map((p) => (
            <span
              key={p.id}
              className="popup-float runner-stroke pointer-events-none absolute z-10 text-3xl font-bold sm:text-4xl"
              style={{ left: p.x, top: p.y, color: TONE_COLORS[p.tone] }}
            >
              {p.text}
            </span>
          ))}
        </>
      )}

      {phase !== "playing" && (
        <div className="absolute inset-0 z-20 flex touch-auto flex-col overflow-y-auto p-4 sm:p-6">
          <div className="flex items-center justify-between">
            <Link href="/app/revision" className="rounded-full border-4 bg-white px-4 py-1 text-lg font-bold" style={{ borderColor: INK }}>
              ← Révision
            </Link>
            <button
              onClick={onDelete}
              disabled={deleting || phase === "regenerating"}
              className="rounded-full border-4 bg-white px-4 py-1 text-lg font-bold text-[#d92550] disabled:opacity-50"
              style={{ borderColor: INK }}
            >
              Supprimer
            </button>
          </div>

          <div className="m-auto w-full max-w-xl py-6">
            <div
              className="runner-pop rounded-3xl border-[5px] bg-white p-6 text-center sm:p-8"
              style={{ borderColor: INK, boxShadow: `0 10px 0 ${INK}` }}
            >
              {unsupported ? (
                <p className="text-xl font-semibold">Ton navigateur ne peut pas afficher ce jeu en 3D. Essaie avec une version récente de Chrome ou Safari.</p>
              ) : phase === "intro" ? (
                <>
                  <h1 className="mb-5 text-balance text-3xl font-bold sm:text-4xl">{title}</h1>
                  <div className="mb-5 hidden grid-cols-3 gap-3 text-base font-semibold sm:grid">
                    <div className="flex flex-col items-center gap-3">
                      <span className="flex gap-1.5">
                        <Key>←</Key>
                        <Key>→</Key>
                      </span>
                      Changer de voie
                    </div>
                    <div className="flex flex-col items-center gap-3">
                      <Key>↑</Key>
                      Sauter
                    </div>
                    <div className="flex flex-col items-center gap-3">
                      <Key>↓</Key>
                      Glisser
                    </div>
                  </div>
                  <p className="mb-5 text-lg font-semibold sm:hidden">Glisse le doigt pour changer de voie, sauter ou te baisser.</p>
                  <p className="mb-6 text-lg font-medium">Passe sous le panneau de la bonne réponse pour augmenter ton multiplicateur.</p>
                  <button onClick={play} className={`${BUTTON} bg-[#ffcf33]`} style={buttonStyle}>
                    Commencer à courir
                  </button>
                  {bestScore !== null && <p className="mt-6 text-lg font-semibold">Meilleur score : {bestScore}</p>}
                </>
              ) : phase === "regenerating" ? (
                <div className="flex flex-col items-center gap-4 py-6">
                  <span className="h-10 w-10 animate-spin rounded-full border-[6px] border-[#d9ccff] border-t-[#7c4dff]" />
                  <p className="text-xl font-semibold">{newCourseStatus}</p>
                </div>
              ) : (
                <>
                  <h1 className="text-3xl font-bold">{isRecord ? "Nouveau record !" : "Course terminée"}</h1>
                  <p className="my-3 text-8xl font-bold tabular-nums text-[#7c4dff]">{score}</p>
                  <p className="mb-6 text-lg font-semibold">Meilleur score : {best}</p>
                  {newCourseError && <p className="mb-5 text-base font-semibold text-[#d92550]">{newCourseError}</p>}
                  <div className="flex flex-wrap items-center justify-center gap-4">
                    <button onClick={play} className={`${BUTTON} bg-[#ffcf33]`} style={buttonStyle}>
                      Rejouer
                    </button>
                    <button onClick={newCourse} className={`${BUTTON} bg-white`} style={buttonStyle}>
                      Nouveau parcours
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
