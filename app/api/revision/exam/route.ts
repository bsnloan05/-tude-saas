import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { hasRevisionAccess } from "@/lib/plans";
import {
  isGroqRateLimitError,
  SINGLE_CALL_MAX_CHARS,
  CHUNK_CHAR_SIZE,
  splitIntoChunks,
} from "@/lib/fiche-generation";
import { generateExam } from "@/lib/revision-generation";

export const maxDuration = 60;

// Même logique de découpage que quiz/flashcards (voir ces routes) : un texte
// trop long pour tenir dans la limite de débit Groq en un seul appel est
// renvoyé en morceaux au navigateur, condensés via /api/generate-notes/chunk
// puis finalisés via /api/revision/exam/finalize.
export async function POST(request: NextRequest) {
  const { text, title, sourceFicheId, subject, examDate, targetPercent, examSetId } =
    await request.json();

  if (!text || typeof text !== "string" || text.trim().length === 0) {
    return NextResponse.json({ error: "Texte vide." }, { status: 400 });
  }
  if (!subject || typeof subject !== "string" || subject.trim().length === 0) {
    return NextResponse.json({ error: "Matière manquante." }, { status: 400 });
  }
  if (typeof targetPercent !== "number" || targetPercent < 0 || targetPercent > 100) {
    return NextResponse.json({ error: "Objectif invalide." }, { status: 400 });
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
        error: "La révision (examens) est réservée aux forfaits payants.",
        code: "plan_required",
      },
      { status: 403 },
    );
  }

  const cleanText = text.trim();
  const cleanSubject = subject.trim();
  const cleanExamDate = typeof examDate === "string" && examDate.trim() ? examDate.trim() : null;

  if (cleanText.length > SINGLE_CALL_MAX_CHARS) {
    return NextResponse.json({
      needsChunking: true,
      chunks: splitIntoChunks(cleanText, CHUNK_CHAR_SIZE),
      source: "document",
      title: title ?? null,
      sourceFicheId: sourceFicheId ?? null,
      subject: cleanSubject,
      examDate: cleanExamDate,
      targetPercent,
      examSetId: examSetId ?? null,
    });
  }

  try {
    const content = await generateExam(cleanText, cleanSubject, targetPercent);

    if (
      content.quiz.length === 0 &&
      content.flashcards.length === 0 &&
      content.written.length === 0 &&
      content.oral.length === 0
    ) {
      return NextResponse.json(
        { error: "Impossible de générer un examen à partir de ce contenu." },
        { status: 500 },
      );
    }

    // examSetId présent = régénération ("Continuer" avec de nouvelles
    // questions) sur un examen existant : on met à jour son contenu sans
    // toucher à son historique de tentatives (attempt_scores).
    if (examSetId && typeof examSetId === "string") {
      const { error: updateError } = await supabase
        .from("exam_sets")
        .update({
          quiz: content.quiz,
          flashcards: content.flashcards,
          written: content.written,
          oral: content.oral,
        })
        .eq("id", examSetId)
        .eq("user_id", user.id);

      if (updateError) {
        return NextResponse.json(
          { error: "L'examen a été régénéré mais n'a pas pu être enregistré." },
          { status: 500 },
        );
      }
      return NextResponse.json({ setId: examSetId });
    }

    const { data: set, error: insertError } = await supabase
      .from("exam_sets")
      .insert({
        user_id: user.id,
        title: title || null,
        subject: cleanSubject,
        source_fiche_id: sourceFicheId || null,
        exam_date: cleanExamDate,
        target_percent: targetPercent,
        quiz: content.quiz,
        flashcards: content.flashcards,
        written: content.written,
        oral: content.oral,
      })
      .select("id")
      .single();

    if (insertError || !set) {
      return NextResponse.json(
        { error: "L'examen a été généré mais n'a pas pu être enregistré." },
        { status: 500 },
      );
    }

    return NextResponse.json({ setId: set.id });
  } catch (error) {
    console.error("Erreur Groq API (examen):", error);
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
