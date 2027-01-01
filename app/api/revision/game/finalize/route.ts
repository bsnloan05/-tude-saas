import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { hasRevisionAccess } from "@/lib/plans";
import { isGroqRateLimitError } from "@/lib/fiche-generation";
import { generateRunnerContent } from "@/lib/revision-generation";

export const maxDuration = 60;

// Dernière étape après condensation des morceaux via /api/generate-notes/chunk
// (voir /api/revision/game) : fusionne les morceaux condensés et génère le
// jeu final.
export async function POST(request: NextRequest) {
  const { condensedChunks, title, sourceFicheId, gameSetId } = await request.json();

  if (
    !Array.isArray(condensedChunks) ||
    condensedChunks.length === 0 ||
    !condensedChunks.every((c) => typeof c === "string")
  ) {
    return NextResponse.json({ error: "Données invalides." }, { status: 400 });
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

  try {
    const content = await generateRunnerContent(condensedChunks.join("\n\n---\n\n"));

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
    console.error("Erreur Groq API (jeu, fusion finale):", error);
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
