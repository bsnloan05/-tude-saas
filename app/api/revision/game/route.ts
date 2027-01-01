import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { hasRevisionAccess } from "@/lib/plans";
import {
  isGroqRateLimitError,
  SINGLE_CALL_MAX_CHARS,
  CHUNK_CHAR_SIZE,
  splitIntoChunks,
} from "@/lib/fiche-generation";
import { generateRunnerContent } from "@/lib/revision-generation";

export const maxDuration = 60;

// Même logique de découpage que quiz/flashcards/exam (voir ces routes) : un
// texte trop long pour tenir dans la limite de débit Groq en un seul appel
// est renvoyé en morceaux au navigateur, condensés via /api/generate-notes/chunk
// puis finalisés via /api/revision/game/finalize.
export async function POST(request: NextRequest) {
  const { text, title, sourceFicheId, gameSetId } = await request.json();

  if (!text || typeof text !== "string" || text.trim().length === 0) {
    return NextResponse.json({ error: "Texte vide." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Non connecté." }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("plan")
    .eq("id", user.id)
    .single();

  if (!hasRevisionAccess(profile?.plan)) {
    return NextResponse.json(
      {
        error: "La révision (jeux) est réservée aux forfaits payants.",
        code: "plan_required",
      },
      { status: 403 },
    );
  }

  const cleanText = text.trim();

  if (cleanText.length > SINGLE_CALL_MAX_CHARS) {
    return NextResponse.json({
      needsChunking: true,
      chunks: splitIntoChunks(cleanText, CHUNK_CHAR_SIZE),
      source: "document",
      title: title ?? null,
      sourceFicheId: sourceFicheId ?? null,
      gameSetId: gameSetId ?? null,
    });
  }

  try {
    const content = await generateRunnerContent(cleanText);

    if (content.gates.length === 0 && content.facts.length === 0) {
      return NextResponse.json(
        { error: "Impossible de générer un jeu à partir de ce contenu." },
        { status: 500 },
      );
    }

    if (gameSetId && typeof gameSetId === "string") {
      const { error: updateError } = await supabase
        .from("game_sets")
        .update({ gates: content.gates, facts: content.facts })
        .eq("id", gameSetId)
        .eq("user_id", user.id);

      if (updateError) {
        return NextResponse.json(
          { error: "Le jeu a été régénéré mais n'a pas pu être enregistré." },
          { status: 500 },
        );
      }
      return NextResponse.json({ setId: gameSetId });
    }

    const { data: set, error: insertError } = await supabase
      .from("game_sets")
      .insert({
        user_id: user.id,
        title: title || null,
        source_fiche_id: sourceFicheId || null,
        gates: content.gates,
        facts: content.facts,
      })
      .select("id")
      .single();

    if (insertError || !set) {
      return NextResponse.json(
        { error: "Le jeu a été généré mais n'a pas pu être enregistré." },
        { status: 500 },
      );
    }

    return NextResponse.json({ setId: set.id });
  } catch (error) {
    console.error("Erreur Groq API (jeu):", error);
    return NextResponse.json(
      {
        error: isGroqRateLimitError(error)
          ? "Beaucoup de monde utilise Memoflash en ce moment. Attends quelques minutes puis réessaie."
          : "La génération a rencontré un petit souci. Réessaie.",
      },
      { status: 500 },
    );
  }
}
