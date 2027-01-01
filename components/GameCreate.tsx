"use client";

import { useEffect, useState } from "react";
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

export default function GameCreate() {
  const router = useRouter();
  const [fiches, setFiches] = useState<Fiche[] | null>(null);
  const [selectedFicheId, setSelectedFicheId] = useState("");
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
    window.posthog?.capture("free_paywall_redirect", { source: "revision_game" });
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

    setProgress("Génération du jeu...");
    await new Promise((resolve) => setTimeout(resolve, CHUNK_DELAY_MS));

    const finalResponse = await fetch("/api/revision/game/finalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ condensedChunks, title, sourceFicheId }),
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
    if (!fiche) return;
    if (!hasRevisionAccess(plan)) {
      redirectToPaywall();
      return;
    }

    setStatus("generating");
    setErrorMessage("");
    setIsPlanError(false);
    setProgress("Génération du jeu...");
    const title = ficheTitle(fiche.title, fiche.content);

    try {
      const response = await fetch("/api/revision/game", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: fiche.content, title, sourceFicheId: fiche.id }),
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

      router.push(`/app/revision/jeux/${setId}`);
    } catch (error) {
      setStatus("error");
      setErrorMessage(error instanceof Error ? error.message : "Une erreur est survenue.");
    }
  };

  if (status === "generating") {
    return (
      <div className="flex flex-col items-center gap-7 py-20 text-center">
        <div className="highlight-glow flex h-20 w-20 items-center justify-center rounded-full bg-[#38bdf8]/10">
          <svg viewBox="0 0 24 24" fill="none" className="h-10 w-10 animate-spin text-[#38bdf8]">
            <path
              d="M12 2a10 10 0 010 20"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          </svg>
        </div>
        <p className="text-base text-[#8b97b0]">{progress}</p>
      </div>
    );
  }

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

      <div>
        <h2 className="mb-5 text-lg font-semibold text-[#e7ecf5]">Sur quelle fiche courir ?</h2>
        {fiches === null ? (
          <p className="text-base text-[#8b97b0]">Chargement...</p>
        ) : fiches.length === 0 ? (
          <p className="text-base text-[#8b97b0]">Tu n&apos;as encore aucune fiche.</p>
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

      <button
        onClick={handleGenerate}
        disabled={!selectedFicheId}
        className="rounded-full bg-[#2563eb] px-6 py-3.5 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Lancer la course
      </button>
    </div>
  );
}
