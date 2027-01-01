"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

interface SetRow {
  id: string;
  title: string | null;
  created_at: string;
  count: number;
}

interface ExamSetRow {
  id: string;
  subject: string;
  created_at: string;
}

interface GameSetRow {
  id: string;
  title: string | null;
  created_at: string;
  bestScore: number | null;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export default function RevisionHubPage() {
  const [flashcardSets, setFlashcardSets] = useState<SetRow[] | null>(null);
  const [quizSets, setQuizSets] = useState<SetRow[] | null>(null);
  const [examSets, setExamSets] = useState<ExamSetRow[] | null>(null);
  const [gameSets, setGameSets] = useState<GameSetRow[] | null>(null);

  useEffect(() => {
    const supabase = createClient();
    supabase
      .from("flashcard_sets")
      .select("id, title, created_at, cards")
      .order("created_at", { ascending: false })
      .then(({ data }) => {
        setFlashcardSets(
          (data ?? []).map((row) => ({
            id: row.id,
            title: row.title,
            created_at: row.created_at,
            count: Array.isArray(row.cards) ? row.cards.length : 0,
          })),
        );
      });
    supabase
      .from("quiz_sets")
      .select("id, title, created_at, questions")
      .order("created_at", { ascending: false })
      .then(({ data }) => {
        setQuizSets(
          (data ?? []).map((row) => ({
            id: row.id,
            title: row.title,
            created_at: row.created_at,
            count: Array.isArray(row.questions) ? row.questions.length : 0,
          })),
        );
      });
    supabase
      .from("exam_sets")
      .select("id, subject, created_at")
      .order("created_at", { ascending: false })
      .then(({ data }) => setExamSets(data ?? []));
    supabase
      .from("game_sets")
      .select("id, title, created_at, best_score")
      .order("created_at", { ascending: false })
      .then(({ data }) => {
        setGameSets(
          (data ?? []).map((row) => ({
            id: row.id,
            title: row.title,
            created_at: row.created_at,
            bestScore: row.best_score,
          })),
        );
      });
  }, []);

  return (
    <div className="flex flex-col items-center px-4 py-12">
      <div className="w-full max-w-4xl">
        <h1 className="mb-2 text-2xl font-bold text-[#e7ecf5]">Révision</h1>
        <p className="mb-8 text-sm text-[#8b97b0]">
          Entraîne-toi à partir de tes fiches, en flashcards ou en quiz.
        </p>

        <div className="mb-6 grid gap-6 sm:grid-cols-2">
          <Link
            href="/app/revision/flashcards/new"
            className="flex flex-col gap-4 rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-10 transition-colors duration-150 hover:bg-[#121a30]"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-12 w-12 text-[#38bdf8]">
              <rect x="4" y="5" width="13" height="16" rx="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M8 2v4M13 2v4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M20 8v11a2 2 0 01-2 2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="text-2xl font-bold text-[#e7ecf5]">Flashcards</span>
            <span className="text-base text-[#8b97b0]">
              Des cartes recto/verso pour mémoriser rapidement.
            </span>
          </Link>
          <Link
            href="/app/revision/quiz/new"
            className="flex flex-col gap-4 rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-10 transition-colors duration-150 hover:bg-[#121a30]"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-12 w-12 text-[#38bdf8]">
              <circle cx="12" cy="12" r="9" />
              <path d="M9.5 9.5a2.5 2.5 0 015 0c0 1.5-2.5 2-2.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="12" cy="16.5" r="0.5" fill="currentColor" />
            </svg>
            <span className="text-2xl font-bold text-[#e7ecf5]">Quiz</span>
            <span className="text-base text-[#8b97b0]">
              Des questions à choix multiples pour te tester.
            </span>
          </Link>
        </div>

        <div className="mb-10 grid gap-6 sm:grid-cols-2">
          <Link
            href="/app/revision/podcast/new"
            className="flex flex-col gap-4 rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-10 transition-colors duration-150 hover:bg-[#121a30]"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-12 w-12 text-[#38bdf8]">
              <path d="M12 14a3 3 0 003-3V6a3 3 0 10-6 0v5a3 3 0 003 3z" />
              <path d="M19 11a7 7 0 01-14 0M12 18v3" strokeLinecap="round" />
            </svg>
            <span className="text-2xl font-bold text-[#e7ecf5]">Podcast IA</span>
            <span className="text-base text-[#8b97b0]">
              Discute à voix haute avec une IA qui t&apos;explique ton cours.
            </span>
          </Link>
          <Link
            href="/app/revision/examens/new"
            className="flex flex-col gap-4 rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-10 transition-colors duration-150 hover:bg-[#121a30]"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-12 w-12 text-[#38bdf8]">
              <path d="M8 3h5l5 5v12a1 1 0 01-1 1H8a1 1 0 01-1-1V4a1 1 0 011-1z" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M13 3v5h5" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M9.5 14.5l2 2 3.5-4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="text-2xl font-bold text-[#e7ecf5]">Examens</span>
            <span className="text-base text-[#8b97b0]">
              Un examen blanc complet généré à partir d&apos;une fiche, avec un objectif à atteindre.
            </span>
          </Link>
          <Link
            href="/app/revision/jeux/new"
            className="flex flex-col gap-4 rounded-xl border border-[#232d45] bg-[#0d1424]/60 p-10 transition-colors duration-150 hover:bg-[#121a30]"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-12 w-12 text-[#38bdf8]">
              <path d="M12 3v4M12 17v4M3 12h4M17 12h4" strokeLinecap="round" />
              <circle cx="12" cy="12" r="5" />
            </svg>
            <span className="text-2xl font-bold text-[#e7ecf5]">Jeux</span>
            <span className="text-base text-[#8b97b0]">
              Un jeu de course sans fin : ramasse les bonnes réponses, évite les fausses.
            </span>
          </Link>
        </div>

        {flashcardSets && flashcardSets.length > 0 && (
          <div className="mb-8">
            <h2 className="mb-3 text-xs font-semibold tracking-wide text-[#6b7690] uppercase">
              Mes flashcards
            </h2>
            <div className="flex flex-col gap-2">
              {flashcardSets.map((set) => (
                <Link
                  key={set.id}
                  href={`/app/revision/flashcards/${set.id}`}
                  className="flex items-center justify-between rounded-md border border-[#232d45] bg-[#0d1424]/60 px-4 py-3 transition-colors duration-150 hover:bg-[#121a30]"
                >
                  <span className="truncate text-sm font-medium text-[#e7ecf5]">
                    {set.title || "Flashcards"}
                  </span>
                  <span className="shrink-0 text-xs text-[#6b7690]">
                    {set.count} cartes · {formatDate(set.created_at)}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}

        {quizSets && quizSets.length > 0 && (
          <div>
            <h2 className="mb-3 text-xs font-semibold tracking-wide text-[#6b7690] uppercase">
              Mes quiz
            </h2>
            <div className="flex flex-col gap-2">
              {quizSets.map((set) => (
                <Link
                  key={set.id}
                  href={`/app/revision/quiz/${set.id}`}
                  className="flex items-center justify-between rounded-md border border-[#232d45] bg-[#0d1424]/60 px-4 py-3 transition-colors duration-150 hover:bg-[#121a30]"
                >
                  <span className="truncate text-sm font-medium text-[#e7ecf5]">
                    {set.title || "Quiz"}
                  </span>
                  <span className="shrink-0 text-xs text-[#6b7690]">
                    {set.count} questions · {formatDate(set.created_at)}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}

        {examSets && examSets.length > 0 && (
          <div className="mt-8">
            <h2 className="mb-3 text-xs font-semibold tracking-wide text-[#6b7690] uppercase">
              Mes examens
            </h2>
            <div className="flex flex-col gap-2">
              {examSets.map((set) => (
                <Link
                  key={set.id}
                  href={`/app/revision/examens/${set.id}`}
                  className="flex items-center justify-between rounded-md border border-[#232d45] bg-[#0d1424]/60 px-4 py-3 transition-colors duration-150 hover:bg-[#121a30]"
                >
                  <span className="truncate text-sm font-medium text-[#e7ecf5]">
                    {set.subject}
                  </span>
                  <span className="shrink-0 text-xs text-[#6b7690]">
                    {formatDate(set.created_at)}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}

        {gameSets && gameSets.length > 0 && (
          <div className="mt-8">
            <h2 className="mb-3 text-xs font-semibold tracking-wide text-[#6b7690] uppercase">
              Mes jeux
            </h2>
            <div className="flex flex-col gap-2">
              {gameSets.map((set) => (
                <Link
                  key={set.id}
                  href={`/app/revision/jeux/${set.id}`}
                  className="flex items-center justify-between rounded-md border border-[#232d45] bg-[#0d1424]/60 px-4 py-3 transition-colors duration-150 hover:bg-[#121a30]"
                >
                  <span className="truncate text-sm font-medium text-[#e7ecf5]">
                    {set.title || "Jeu"}
                  </span>
                  <span className="shrink-0 text-xs text-[#6b7690]">
                    {set.bestScore !== null ? `Record ${set.bestScore} · ` : ""}
                    {formatDate(set.created_at)}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
