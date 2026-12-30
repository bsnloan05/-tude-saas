import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isGroqRateLimitError } from "@/lib/fiche-generation";
import { gradeOpenAnswers } from "@/lib/revision-generation";

export const maxDuration = 30;

// Corrige par IA les réponses rédigées (section "written") ou dites à voix
// haute et transcrites (section "oral") d'un examen : compare chaque réponse
// à la réponse idéale générée en même temps que la question, renvoie un score
// 0/0.5/1 par question dans le même ordre que la liste reçue.
export async function POST(request: NextRequest) {
  const { items } = await request.json();

  if (!Array.isArray(items) || items.length === 0) {
    return NextResponse.json({ error: "Aucune réponse à corriger." }, { status: 400 });
  }
  const valid = items.every(
    (item) =>
      item &&
      typeof item === "object" &&
      typeof item.question === "string" &&
      typeof item.idealAnswer === "string" &&
      typeof item.userAnswer === "string",
  );
  if (!valid) {
    return NextResponse.json({ error: "Données invalides." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Non connecté." }, { status: 401 });
  }

  try {
    const scores = await gradeOpenAnswers(items);
    return NextResponse.json({ scores });
  } catch (error) {
    console.error("Erreur Groq API (correction examen):", error);
    return NextResponse.json(
      {
        error: isGroqRateLimitError(error)
          ? "Beaucoup de monde utilise Memoflash en ce moment. Attends quelques minutes puis réessaie."
          : "La correction a rencontré un petit souci. Réessaie.",
      },
      { status: 500 },
    );
  }
}
