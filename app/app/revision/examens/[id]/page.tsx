"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
}
interface FlashcardItem {
  front: string;
  back: string;
}
interface OpenQuestion {
  question: string;
  idealAnswer: string;
}
interface ExamData {
  subject: string;
  examDate: string | null;
  targetPercent: number;
  quiz: QuizQuestion[];
  flashcards: FlashcardItem[];
  written: OpenQuestion[];
  oral: OpenQuestion[];
  lastScore: number | null;
  lastTotal: number | null;
}

type Phase = "intro" | "quiz" | "flashcards" | "written" | "oral" | "grading" | "results";

// Mêmes interfaces locales que app/onboarding/page.tsx : on évite un second
// `declare global` (celui de app/app/page.tsx fait déjà foi projet-wide) et on
// caste `window` localement à la place.
interface SpeechRecognitionResultEvent extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [index: number]: { transcript: string };
    };
  };
}
interface SpeechRecognitionErrorEvent extends Event {
  error: string;
}
interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}

const FATAL_SPEECH_ERRORS = new Set(["not-allowed", "audio-capture", "service-not-allowed"]);

function daysUntil(dateStr: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(dateStr);
  target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

export default function ExamPracticePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [exam, setExam] = useState<ExamData | null>(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [phase, setPhase] = useState<Phase>("intro");

  // Quiz
  const [quizIndex, setQuizIndex] = useState(0);
  const [quizSelected, setQuizSelected] = useState<number | null>(null);
  const [quizScore, setQuizScore] = useState(0);

  // Flashcards
  const [cardIndex, setCardIndex] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);
  const [cardKnew, setCardKnew] = useState(0);

  // Written
  const [writtenIndex, setWrittenIndex] = useState(0);
  const [writtenAnswers, setWrittenAnswers] = useState<string[]>([]);
  const [writtenInput, setWrittenInput] = useState("");

  // Oral
  const [oralIndex, setOralIndex] = useState(0);
  const [oralAnswers, setOralAnswers] = useState<string[]>([]);
  const [oralInput, setOralInput] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [micUnsupported, setMicUnsupported] = useState(false);
  const [micBlocked, setMicBlocked] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const finalTranscriptRef = useRef("");
  const pendingInterimRef = useRef("");
  const recognitionStoppedResolveRef = useRef<(() => void) | null>(null);

  // Résultats
  const [overallPercent, setOverallPercent] = useState<number | null>(null);
  const [gradingError, setGradingError] = useState("");

  useEffect(() => {
    const supabase = createClient();
    supabase
      .from("exam_sets")
      .select("subject, exam_date, target_percent, quiz, flashcards, written, oral, last_score, last_total")
      .eq("id", params.id)
      .single()
      .then(({ data, error }) => {
        if (error || !data) {
          setError("Cet examen est introuvable.");
          return;
        }
        setExam({
          subject: data.subject,
          examDate: data.exam_date,
          targetPercent: data.target_percent,
          quiz: Array.isArray(data.quiz) ? data.quiz : [],
          flashcards: Array.isArray(data.flashcards) ? data.flashcards : [],
          written: Array.isArray(data.written) ? data.written : [],
          oral: Array.isArray(data.oral) ? data.oral : [],
          lastScore: data.last_score,
          lastTotal: data.last_total,
        });
      });
  }, [params.id]);

  // Prépare une instance de reconnaissance vocale dès l'entrée dans la phase
  // orale (recréée depuis zéro à chaque question suivante via startOralRecording).
  useEffect(() => {
    if (phase !== "oral") return;
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) {
      setMicUnsupported(true);
      return;
    }

    const recognition = new Ctor();
    const ua = navigator.userAgent;
    const isChromeEngine = /Chrome/.test(ua) && !/Edg|OPR/.test(ua);
    recognition.continuous = isChromeEngine;
    recognition.interimResults = true;
    recognition.lang = "fr-FR";

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0].transcript;
        if (result.isFinal) {
          finalTranscriptRef.current += text + " ";
        } else {
          interim += text;
        }
      }
      pendingInterimRef.current = interim;
    };
    recognition.onerror = (event) => {
      if (FATAL_SPEECH_ERRORS.has(event.error)) {
        setMicBlocked(true);
      }
    };
    recognition.onend = () => {
      if (recognitionStoppedResolveRef.current) {
        recognitionStoppedResolveRef.current();
        recognitionStoppedResolveRef.current = null;
      }
    };

    recognitionRef.current = recognition;
    return () => {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const startOralRecording = () => {
    finalTranscriptRef.current = "";
    pendingInterimRef.current = "";
    setIsRecording(true);
    try {
      recognitionRef.current?.start();
    } catch {
      // déjà démarré, on ignore
    }
  };

  const stopOralRecording = async (): Promise<string> => {
    const recognition = recognitionRef.current;
    if (!recognition) return "";
    recognition.stop();
    await new Promise<void>((resolve) => {
      const fallback = setTimeout(resolve, 2000);
      recognitionStoppedResolveRef.current = () => {
        clearTimeout(fallback);
        resolve();
      };
    });
    setIsRecording(false);
    return (finalTranscriptRef.current + pendingInterimRef.current).trim();
  };

  const handleDelete = async () => {
    if (!window.confirm("Supprimer définitivement cet examen ?")) return;
    setDeleting(true);
    const supabase = createClient();
    await supabase.from("exam_sets").delete().eq("id", params.id);
    router.push("/app/revision");
  };

  const finishWithGrading = async (
    finalWrittenAnswers: string[],
    finalOralAnswers: string[],
  ) => {
    if (!exam) return;
    setPhase("grading");
    setGradingError("");

    const items = [
      ...exam.written.map((q, i) => ({
        question: q.question,
        idealAnswer: q.idealAnswer,
        userAnswer: finalWrittenAnswers[i] ?? "",
      })),
      ...exam.oral.map((q, i) => ({
        question: q.question,
        idealAnswer: q.idealAnswer,
        userAnswer: finalOralAnswers[i] ?? "",
      })),
    ];

    let writtenFrac = 1;
    let oralFrac = 1;

    try {
      if (items.length > 0) {
        const response = await fetch("/api/revision/exam/grade", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items }),
        });
        if (!response.ok) throw new Error();
        const data = await response.json();
        const scores: number[] = Array.isArray(data.scores) ? data.scores : [];
        const writtenScores = scores.slice(0, exam.written.length);
        const oralScores = scores.slice(exam.written.length);
        writtenFrac =
          exam.written.length > 0
            ? writtenScores.reduce((a, b) => a + b, 0) / exam.written.length
            : 1;
        oralFrac =
          exam.oral.length > 0 ? oralScores.reduce((a, b) => a + b, 0) / exam.oral.length : 1;
      }
    } catch {
      setGradingError(
        "La correction automatique a rencontré un souci, tes réponses écrites/orales ne sont pas comptées dans ce score.",
      );
    }

    const quizFrac = exam.quiz.length > 0 ? quizScore / exam.quiz.length : 1;
    const flashFrac = exam.flashcards.length > 0 ? cardKnew / exam.flashcards.length : 1;
    const percent = Math.round(((quizFrac + flashFrac + writtenFrac + oralFrac) / 4) * 100);

    setOverallPercent(percent);
    setPhase("results");

    const supabase = createClient();
    await supabase.from("exam_sets").update({ last_score: percent, last_total: 100 }).eq("id", params.id);
  };

  const restart = () => {
    setQuizIndex(0);
    setQuizSelected(null);
    setQuizScore(0);
    setCardIndex(0);
    setCardFlipped(false);
    setCardKnew(0);
    setWrittenIndex(0);
    setWrittenAnswers([]);
    setWrittenInput("");
    setOralIndex(0);
    setOralAnswers([]);
    setOralInput("");
    setMicBlocked(false);
    setOverallPercent(null);
    setPhase("quiz");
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

  if (!exam) {
    return (
      <div className="flex flex-col items-center px-4 py-12">
        <p className="text-sm text-[#8b97b0]">Chargement...</p>
      </div>
    );
  }

  const headerBar = (
    <div className="mb-8 flex items-center justify-between">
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
    const remaining = exam.examDate ? daysUntil(exam.examDate) : null;
    return (
      <div className="flex flex-col items-center px-4 py-12">
        <div className="w-full max-w-2xl text-center">
          {headerBar}
          <h1 className="mb-2 text-3xl font-bold text-[#e7ecf5]">Examen de {exam.subject}</h1>
          {remaining !== null && (
            <p className="mb-6 text-base text-[#8b97b0]">
              {remaining > 0
                ? `J-${remaining} avant ton examen`
                : remaining === 0
                  ? "C'est le jour J !"
                  : "La date de ton examen est passée"}
            </p>
          )}
          <p className="mb-10 text-base text-[#8b97b0]">
            Objectif : {exam.targetPercent}% · {exam.quiz.length} questions de quiz,{" "}
            {exam.flashcards.length} flashcards, {exam.written.length} questions écrites et{" "}
            {exam.oral.length} questions à voix haute.
          </p>
          <button
            onClick={() => setPhase("quiz")}
            className="rounded-full bg-[#2563eb] px-8 py-3.5 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
          >
            Commencer l&apos;examen
          </button>
        </div>
      </div>
    );
  }

  if (phase === "quiz") {
    const q = exam.quiz[quizIndex];
    if (!q) {
      setPhase(exam.flashcards.length > 0 ? "flashcards" : exam.written.length > 0 ? "written" : exam.oral.length > 0 ? "oral" : "grading");
      return null;
    }
    return (
      <div className="flex flex-col items-center px-4 py-12">
        <div className="w-full max-w-3xl">
          {headerBar}
          <p className="mb-1 text-xs font-semibold tracking-wide text-[#6b7690] uppercase">Quiz</p>
          <p className="mb-8 text-base text-[#8b97b0]">
            Question {quizIndex + 1} / {exam.quiz.length}
          </p>
          <div className="rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-10">
            <p className="mb-8 text-xl font-medium text-[#e7ecf5]">{q.question}</p>
            <div className="flex flex-col gap-3.5">
              {q.options.map((option, optionIndex) => {
                const isCorrect = optionIndex === q.correctIndex;
                const isSelected = optionIndex === quizSelected;
                const showFeedback = quizSelected !== null;
                let style = "border-[#2a3552] bg-[#0b1120] text-[#c3cbdc] hover:bg-[#1b2440]";
                if (showFeedback && isCorrect) style = "border-emerald-500 bg-emerald-500/10 text-emerald-200";
                else if (showFeedback && isSelected && !isCorrect) style = "border-red-600 bg-red-950/50 text-red-200";
                return (
                  <button
                    key={optionIndex}
                    onClick={() => {
                      if (quizSelected !== null) return;
                      setQuizSelected(optionIndex);
                      if (isCorrect) setQuizScore((s) => s + 1);
                    }}
                    disabled={quizSelected !== null}
                    className={`rounded-md border px-5 py-3.5 text-left text-base font-medium transition-colors duration-150 disabled:cursor-default ${style}`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </div>
          {quizSelected !== null && (
            <div className="mt-8 flex justify-end">
              <button
                onClick={() => {
                  if (quizIndex + 1 < exam.quiz.length) {
                    setQuizIndex((i) => i + 1);
                    setQuizSelected(null);
                  } else {
                    setPhase(
                      exam.flashcards.length > 0
                        ? "flashcards"
                        : exam.written.length > 0
                          ? "written"
                          : exam.oral.length > 0
                            ? "oral"
                            : "grading",
                    );
                  }
                }}
                className="rounded-full bg-[#2563eb] px-7 py-3 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
              >
                {quizIndex + 1 < exam.quiz.length ? "Suivant" : "Continuer"}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (phase === "flashcards") {
    const card = exam.flashcards[cardIndex];
    if (!card) {
      setPhase(exam.written.length > 0 ? "written" : exam.oral.length > 0 ? "oral" : "grading");
      return null;
    }
    const goNext = () => {
      if (cardIndex + 1 < exam.flashcards.length) {
        setCardIndex((i) => i + 1);
        setCardFlipped(false);
      } else {
        setPhase(exam.written.length > 0 ? "written" : exam.oral.length > 0 ? "oral" : "grading");
      }
    };
    return (
      <div className="flex flex-col items-center px-4 py-12">
        <div className="w-full max-w-3xl">
          {headerBar}
          <p className="mb-1 text-xs font-semibold tracking-wide text-[#6b7690] uppercase">Flashcards</p>
          <p className="mb-8 text-base text-[#8b97b0]">
            Carte {cardIndex + 1} / {exam.flashcards.length}
          </p>
          <button
            onClick={() => setCardFlipped((f) => !f)}
            className="flex min-h-80 w-full flex-col items-center justify-center rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-12 text-center transition-colors duration-150 hover:bg-[#121a30]"
          >
            <span className="mb-5 text-sm font-semibold tracking-wide text-[#6b7690] uppercase">
              {cardFlipped ? "Réponse" : "Question"}
            </span>
            <span className="text-2xl font-medium text-[#e7ecf5]">
              {cardFlipped ? card.back : card.front}
            </span>
            {!cardFlipped && <span className="mt-6 text-sm text-[#6b7690]">Clique pour retourner</span>}
          </button>
          {cardFlipped && (
            <div className="mt-8 flex items-center justify-center gap-4">
              <button
                onClick={goNext}
                className="rounded-full border border-red-700 px-7 py-3 text-base font-medium text-red-300 transition-colors transition-transform duration-150 hover:bg-red-950/40 active:scale-95"
              >
                Je ne savais pas
              </button>
              <button
                onClick={() => {
                  setCardKnew((k) => k + 1);
                  goNext();
                }}
                className="rounded-full bg-[#2563eb] px-7 py-3 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
              >
                Je savais
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (phase === "written") {
    const q = exam.written[writtenIndex];
    if (!q) {
      setPhase(exam.oral.length > 0 ? "oral" : "grading");
      return null;
    }
    return (
      <div className="flex flex-col items-center px-4 py-12">
        <div className="w-full max-w-3xl">
          {headerBar}
          <p className="mb-1 text-xs font-semibold tracking-wide text-[#6b7690] uppercase">Question écrite</p>
          <p className="mb-8 text-base text-[#8b97b0]">
            Question {writtenIndex + 1} / {exam.written.length}
          </p>
          <div className="rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-10">
            <p className="mb-6 text-xl font-medium text-[#e7ecf5]">{q.question}</p>
            <textarea
              value={writtenInput}
              onChange={(e) => setWrittenInput(e.target.value)}
              rows={5}
              placeholder="Ta réponse..."
              className="w-full rounded-md border border-[#2a3552] bg-[#0b1120] px-4 py-3 text-base text-[#e7ecf5] placeholder:text-[#4a5574]"
            />
          </div>
          <div className="mt-8 flex justify-end">
            <button
              onClick={() => {
                const updated = [...writtenAnswers, writtenInput];
                setWrittenAnswers(updated);
                setWrittenInput("");
                if (writtenIndex + 1 < exam.written.length) {
                  setWrittenIndex((i) => i + 1);
                } else if (exam.oral.length > 0) {
                  setPhase("oral");
                } else {
                  finishWithGrading(updated, []);
                }
              }}
              className="rounded-full bg-[#2563eb] px-7 py-3 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
            >
              {writtenIndex + 1 < exam.written.length ? "Suivant" : "Continuer"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (phase === "oral") {
    const q = exam.oral[oralIndex];
    if (!q) {
      finishWithGrading(writtenAnswers, oralAnswers);
      return null;
    }
    const useTextFallback = micUnsupported || micBlocked;

    const handleNext = (answer: string) => {
      const updated = [...oralAnswers, answer];
      setOralAnswers(updated);
      setOralInput("");
      if (oralIndex + 1 < exam.oral.length) {
        setOralIndex((i) => i + 1);
      } else {
        finishWithGrading(writtenAnswers, updated);
      }
    };

    return (
      <div className="flex flex-col items-center px-4 py-12">
        <div className="w-full max-w-3xl">
          {headerBar}
          <p className="mb-1 text-xs font-semibold tracking-wide text-[#6b7690] uppercase">
            Question à voix haute
          </p>
          <p className="mb-8 text-base text-[#8b97b0]">
            Question {oralIndex + 1} / {exam.oral.length}
          </p>
          <div className="rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-10">
            <p className="mb-6 text-xl font-medium text-[#e7ecf5]">{q.question}</p>

            {useTextFallback ? (
              <textarea
                value={oralInput}
                onChange={(e) => setOralInput(e.target.value)}
                rows={4}
                placeholder="Le micro n'est pas disponible : écris ta réponse ici."
                className="w-full rounded-md border border-[#2a3552] bg-[#0b1120] px-4 py-3 text-base text-[#e7ecf5] placeholder:text-[#4a5574]"
              />
            ) : (
              <div className="flex flex-col items-center gap-4 py-6">
                <span
                  className={`h-4 w-4 rounded-full ${isRecording ? "animate-pulse bg-red-500" : "bg-[#2a3552]"}`}
                />
                <p className="text-sm text-[#8b97b0]">
                  {isRecording ? "Je t'écoute..." : "Clique pour répondre à voix haute"}
                </p>
              </div>
            )}
          </div>
          <div className="mt-8 flex justify-end gap-4">
            {!useTextFallback && !isRecording && (
              <button
                onClick={startOralRecording}
                className="rounded-full border border-[#2a3552] px-7 py-3 text-base font-medium text-[#c3cbdc] transition-colors transition-transform duration-150 hover:bg-[#1b2440] active:scale-95"
              >
                Commencer à parler
              </button>
            )}
            {!useTextFallback && isRecording && (
              <button
                onClick={async () => {
                  const answer = await stopOralRecording();
                  handleNext(answer);
                }}
                className="rounded-full bg-[#2563eb] px-7 py-3 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
              >
                J&apos;ai fini
              </button>
            )}
            {useTextFallback && (
              <button
                onClick={() => handleNext(oralInput)}
                className="rounded-full bg-[#2563eb] px-7 py-3 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
              >
                {oralIndex + 1 < exam.oral.length ? "Suivant" : "Continuer"}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (phase === "grading") {
    return (
      <div className="flex flex-col items-center gap-3 px-4 py-24 text-center">
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#38bdf8]" />
        <p className="text-base text-[#8b97b0]">Correction en cours...</p>
      </div>
    );
  }

  // phase === "results"
  const percent = overallPercent ?? 0;
  const note20 = Math.round((percent / 100) * 20 * 10) / 10;
  const reachedGoal = percent >= exam.targetPercent;
  const previousScore = exam.lastScore;

  return (
    <div className="flex flex-col items-center px-4 py-16">
      <div className="w-full max-w-2xl text-center">
        <h1 className="mb-3 text-3xl font-bold text-[#e7ecf5]">Examen de {exam.subject}</h1>
        <p className="mb-8 text-base text-[#8b97b0]">Terminé</p>
        {gradingError && (
          <p className="mb-6 text-sm text-amber-300">{gradingError}</p>
        )}
        <p className={`mb-2 text-7xl font-bold ${reachedGoal ? "text-emerald-400" : "text-[#38bdf8]"}`}>
          {note20} / 20
        </p>
        <p className="mb-3 text-base text-[#8b97b0]">
          {percent}% · objectif {exam.targetPercent}%{" "}
          {reachedGoal ? "— objectif atteint 🎉" : "— pas encore atteint"}
        </p>
        {previousScore !== null && (
          <p className="mb-10 text-sm text-[#6b7690]">Tentative précédente : {previousScore}%</p>
        )}
        {!previousScore && <div className="mb-10" />}
        <div className="flex items-center justify-center gap-4">
          <button
            onClick={restart}
            className="rounded-full bg-[#2563eb] px-8 py-3.5 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
          >
            Recommencer
          </button>
          <Link
            href="/app/revision"
            className="rounded-full border border-[#2a3552] px-8 py-3.5 text-base font-medium text-[#c3cbdc] transition-colors transition-transform duration-150 hover:bg-[#1b2440] active:scale-95"
          >
            Retour à Révision
          </Link>
        </div>
      </div>
    </div>
  );
}
