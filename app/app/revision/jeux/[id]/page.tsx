"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import RunnerGame from "@/components/RunnerGame";
import { createClient } from "@/lib/supabase/client";
import type { RunnerGate } from "@/lib/runner/engine";

interface GameData {
  title: string | null;
  sourceFicheId: string | null;
  gates: RunnerGate[];
  bestScore: number | null;
}

const CHUNK_DELAY_MS = 60000;

export default function GamePracticePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [game, setGame] = useState<GameData | null>(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [regenerateError, setRegenerateError] = useState("");
  const [regenerateProgress, setRegenerateProgress] = useState("");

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

  const saveScore = (score: number) => {
    if (!game || score <= (game.bestScore ?? 0)) return;
    setGame({ ...game, bestScore: score });
    const supabase = createClient();
    supabase
      .from("game_sets")
      .update({ best_score: score })
      .eq("id", params.id)
      .then(() => {});
  };

  const generateNewCourse = async (): Promise<boolean> => {
    if (!game) return false;
    if (!game.sourceFicheId) {
      setRegenerateError("La fiche d'origine de ce jeu est introuvable.");
      return false;
    }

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
      return false;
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
      return true;
    } catch (err) {
      setRegenerateError(err instanceof Error ? err.message : "Une erreur est survenue.");
      return false;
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

  return (
    <RunnerGame
      title={game.title || "Jeu"}
      gates={game.gates}
      bestScore={game.bestScore}
      onFinish={saveScore}
      onDelete={handleDelete}
      deleting={deleting}
      onNewCourse={generateNewCourse}
      newCourseStatus={regenerateProgress}
      newCourseError={regenerateError}
    />
  );
}
