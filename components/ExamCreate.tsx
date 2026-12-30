"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { ficheTitle } from "@/lib/ficheTitle";
import { hasRevisionAccess } from "@/lib/plans";

interface Fiche {
  id: string;
  content: string;
  title: string | null;
  created_at: string;
}

// Doit correspondre à DELAY_BETWEEN_CALLS_MS dans lib/fiche-generation.ts.
const CHUNK_DELAY_MS = 60000;

const MONTH_NAMES = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const DAY_LABELS = ["L", "M", "M", "J", "V", "S", "D"];

function toDateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function ExamCalendar({
  value,
  onChange,
}: {
  value: string;
  onChange: (date: string) => void;
}) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  const firstOfMonth = new Date(viewYear, viewMonth, 1);
  // getDay() : 0 = dimanche -> on veut un calendrier commençant le lundi.
  const leadingBlanks = (firstOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

  const isCurrentMonth = viewYear === today.getFullYear() && viewMonth === today.getMonth();

  const goPrevMonth = () => {
    if (isCurrentMonth) return;
    const prev = new Date(viewYear, viewMonth - 1, 1);
    setViewYear(prev.getFullYear());
    setViewMonth(prev.getMonth());
  };
  const goNextMonth = () => {
    const next = new Date(viewYear, viewMonth + 1, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const cells: (number | null)[] = [
    ...Array(leadingBlanks).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <button
          type="button"
          onClick={goPrevMonth}
          disabled={isCurrentMonth}
          className="rounded-md px-2 py-1 text-base text-[#8b97b0] transition-colors hover:text-[#e7ecf5] disabled:cursor-not-allowed disabled:opacity-30"
        >
          ←
        </button>
        <span className="text-base font-medium text-[#e7ecf5] capitalize">
          {MONTH_NAMES[viewMonth]} {viewYear}
        </span>
        <button
          type="button"
          onClick={goNextMonth}
          className="rounded-md px-2 py-1 text-base text-[#8b97b0] transition-colors hover:text-[#e7ecf5]"
        >
          →
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1.5 text-center">
        {DAY_LABELS.map((label, i) => (
          <span key={i} className="text-xs font-semibold text-[#6b7690]">
            {label}
          </span>
        ))}
        {cells.map((day, i) => {
          if (day === null) return <span key={`blank-${i}`} />;
          const key = toDateKey(viewYear, viewMonth, day);
          const cellDate = new Date(viewYear, viewMonth, day);
          const isPast = cellDate < today;
          const isSelected = key === value;
          return (
            <button
              key={key}
              type="button"
              disabled={isPast}
              onClick={() => onChange(key)}
              className={`aspect-square rounded-md text-sm font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:text-[#3a4260] ${
                isSelected
                  ? "bg-[#2563eb] text-white"
                  : isPast
                    ? ""
                    : "text-[#c3cbdc] hover:bg-[#1b2440]"
              }`}
            >
              {day}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function RocketSlider({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const updateFromClientX = (clientX: number) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const ratio = (clientX - rect.left) / rect.width;
    const clamped = Math.max(0, Math.min(100, Math.round(ratio * 100)));
    onChange(clamped);
  };

  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      if (!draggingRef.current) return;
      updateFromClientX(e.clientX);
    };
    const handleUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, []);

  return (
    <div className="px-2 pt-8 pb-2">
      <div
        ref={trackRef}
        onPointerDown={(e) => {
          draggingRef.current = true;
          updateFromClientX(e.clientX);
        }}
        className="relative h-2 w-full cursor-pointer touch-none rounded-full bg-[#1b2440]"
      >
        <div
          className="absolute top-0 left-0 h-2 rounded-full bg-[#2563eb]"
          style={{ width: `${value}%` }}
        />
        <div
          className="absolute top-1/2 flex h-10 w-10 -translate-y-1/2 -translate-x-1/2 items-center justify-center rounded-full bg-[#2563eb] text-xl shadow-lg select-none"
          style={{ left: `${value}%` }}
        >
          🚀
        </div>
      </div>
      <p className="mt-6 text-center text-3xl font-bold text-[#e7ecf5]">{value}%</p>
      <p className="text-center text-sm text-[#8b97b0]">
        Objectif : {Math.round((value / 100) * 20 * 10) / 10} / 20
      </p>
    </div>
  );
}

export default function ExamCreate() {
  const router = useRouter();
  const [fiches, setFiches] = useState<Fiche[] | null>(null);
  const [selectedFicheId, setSelectedFicheId] = useState("");
  const [subject, setSubject] = useState("");
  const [examDate, setExamDate] = useState("");
  const [targetPercent, setTargetPercent] = useState(70);
  const [status, setStatus] = useState<"idle" | "generating" | "error">("idle");
  const [progress, setProgress] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isPlanError, setIsPlanError] = useState(false);
  const [plan, setPlan] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/usage")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => setPlan(data?.plan ?? "free"));

    const supabase = createClient();
    supabase
      .from("fiches")
      .select("id, content, title, created_at")
      .order("created_at", { ascending: false })
      .then(({ data }) => setFiches(data ?? []));
  }, []);

  const redirectToPaywall = () => {
    window.posthog?.capture("free_paywall_redirect", { source: "revision_exam" });
    setStatus("generating");
    setProgress("Redirection...");
    setTimeout(() => {
      router.push("/pricing?from=revision");
    }, 1500);
  };

  const runChunkedGeneration = async (
    chunks: string[],
    title: string | null,
    sourceFicheId: string | null,
  ): Promise<string> => {
    const condensedChunks: string[] = [];

    for (let i = 0; i < chunks.length; i++) {
      if (i > 0) {
        setProgress(`Pause anti-surcharge avant la suite (${i}/${chunks.length})...`);
        await new Promise((resolve) => setTimeout(resolve, CHUNK_DELAY_MS));
      }
      setProgress(`Lecture du contenu (${i + 1}/${chunks.length})...`);

      const response = await fetch("/api/generate-notes/chunk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chunk: chunks[i], source: "document" }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "La génération a échoué.");
      }
      const data = await response.json();
      condensedChunks.push(data.condensed ?? "");
    }

    setProgress("Génération de l'examen...");
    await new Promise((resolve) => setTimeout(resolve, CHUNK_DELAY_MS));

    const finalResponse = await fetch("/api/revision/exam/finalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        condensedChunks,
        title,
        sourceFicheId,
        subject,
        examDate: examDate || null,
        targetPercent,
      }),
    });
    if (!finalResponse.ok) {
      const data = await finalResponse.json().catch(() => ({}));
      if (data.code === "plan_required") setIsPlanError(true);
      throw new Error(data.error || "La génération a échoué.");
    }
    const finalData = await finalResponse.json();
    return finalData.setId;
  };

  const handleGenerate = async () => {
    const fiche = fiches?.find((f) => f.id === selectedFicheId);
    if (!fiche || !subject.trim()) return;
    if (!hasRevisionAccess(plan)) {
      redirectToPaywall();
      return;
    }

    setStatus("generating");
    setErrorMessage("");
    setIsPlanError(false);
    setProgress("Génération de l'examen...");
    const title = ficheTitle(fiche.title, fiche.content);

    try {
      const response = await fetch("/api/revision/exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: fiche.content,
          title,
          sourceFicheId: fiche.id,
          subject,
          examDate: examDate || null,
          targetPercent,
        }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (data.code === "plan_required") setIsPlanError(true);
        throw new Error(data.error || "La génération a échoué.");
      }
      const data = await response.json();
      const setId = data.needsChunking
        ? await runChunkedGeneration(data.chunks, title, fiche.id)
        : data.setId;

      router.push(`/app/revision/examens/${setId}`);
    } catch (error) {
      setStatus("error");
      setErrorMessage(error instanceof Error ? error.message : "Une erreur est survenue.");
    }
  };

  if (status === "generating") {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-12 text-center">
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#38bdf8]" />
        <p className="text-base text-[#8b97b0]">{progress}</p>
      </div>
    );
  }

  const canGenerate = subject.trim().length > 0 && !!selectedFicheId;

  return (
    <div className="flex flex-col gap-6">
      {errorMessage && (
        <div className="rounded-md border border-red-900/50 bg-red-950/50 px-4 py-3 text-base text-red-200">
          <p>{errorMessage}</p>
          {isPlanError && (
            <Link
              href="/pricing"
              className="mt-2 inline-block font-medium text-[#38bdf8] hover:underline"
            >
              Voir les tarifs
            </Link>
          )}
        </div>
      )}

      <div className="rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-8">
        <h2 className="mb-5 text-lg font-semibold text-[#e7ecf5]">Matière</h2>
        <input
          type="text"
          value={subject}
          onChange={(event) => setSubject(event.target.value)}
          placeholder="Ex : Maths, Histoire, SVT..."
          className="w-full rounded-md border border-[#2a3552] bg-[#0b1120] px-4 py-3 text-base text-[#e7ecf5] placeholder:text-[#4a5574]"
        />
      </div>

      <div className="rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-8">
        <h2 className="mb-5 text-lg font-semibold text-[#e7ecf5]">Fiche à réviser</h2>
        {fiches === null ? (
          <p className="text-base text-[#8b97b0]">Chargement...</p>
        ) : fiches.length === 0 ? (
          <p className="text-base text-[#8b97b0]">
            Tu n&apos;as encore aucune fiche. Crée d&apos;abord une fiche de cours.
          </p>
        ) : (
          <select
            value={selectedFicheId}
            onChange={(event) => setSelectedFicheId(event.target.value)}
            className="w-full rounded-md border border-[#2a3552] bg-[#0b1120] px-4 py-3 text-base text-[#e7ecf5]"
          >
            <option value="">Choisis une fiche...</option>
            {fiches.map((fiche) => (
              <option key={fiche.id} value={fiche.id}>
                {ficheTitle(fiche.title, fiche.content)}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-8">
        <h2 className="mb-5 text-lg font-semibold text-[#e7ecf5]">Date de l&apos;examen</h2>
        <p className="mb-4 text-sm text-[#8b97b0]">Optionnel, juste pour te motiver.</p>
        <ExamCalendar value={examDate} onChange={setExamDate} />
      </div>

      <div className="rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-8">
        <h2 className="mb-1 text-lg font-semibold text-[#e7ecf5]">Objectif de réussite</h2>
        <p className="mb-2 text-sm text-[#8b97b0]">
          Plus l&apos;objectif est élevé, plus l&apos;examen sera exigeant.
        </p>
        <RocketSlider value={targetPercent} onChange={setTargetPercent} />
      </div>

      <button
        onClick={handleGenerate}
        disabled={!canGenerate}
        className="rounded-full bg-[#2563eb] px-6 py-3.5 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Créer mon examen
      </button>
    </div>
  );
}
