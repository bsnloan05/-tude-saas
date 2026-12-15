import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

// Filet de sécurité côté serveur pour une génération qui échoue (quota Groq
// saturé, onglet fermé...) : contrairement à la sauvegarde locale au
// navigateur (12h max, un seul appareil), ce brouillon ne periment jamais et
// est récupérable depuis n'importe quel appareil, tant que l'utilisateur est
// connecté sur le même compte. Un seul brouillon à la fois par utilisateur.
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Non connecté." }, { status: 401 });
  }

  const { transcript, durationSeconds } = await request.json();
  if (!transcript || typeof transcript !== "string" || !transcript.trim()) {
    return NextResponse.json({ error: "Transcription vide." }, { status: 400 });
  }

  const admin = createAdminClient();
  await admin.from("pending_transcripts").delete().eq("user_id", user.id);
  await admin.from("pending_transcripts").insert({
    user_id: user.id,
    transcript: transcript.trim(),
    duration_seconds:
      typeof durationSeconds === "number" && durationSeconds > 0 ? durationSeconds : 0,
  });

  return NextResponse.json({ ok: true });
}

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Non connecté." }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data } = await admin
    .from("pending_transcripts")
    .select("transcript, duration_seconds, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  return NextResponse.json({ pending: data ?? null });
}

export async function DELETE() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Non connecté." }, { status: 401 });
  }

  const admin = createAdminClient();
  await admin.from("pending_transcripts").delete().eq("user_id", user.id);

  return NextResponse.json({ ok: true });
}
