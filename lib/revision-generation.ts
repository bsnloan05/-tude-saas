import { groqClient, maxOutputTokensFor } from "@/lib/fiche-generation";

export interface FlashcardItem {
  front: string;
  back: string;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
}

export interface RunnerGate {
  question: string;
  options: [string, string, string];
  correctIndex: 0 | 1 | 2;
}

export interface RunnerFact {
  text: string;
  correct: boolean;
}

export interface RunnerContent {
  gates: RunnerGate[];
  facts: RunnerFact[];
}

export interface OpenQuestion {
  question: string;
  idealAnswer: string;
}

export interface ExamContent {
  quiz: QuizQuestion[];
  flashcards: FlashcardItem[];
  written: OpenQuestion[];
  oral: OpenQuestion[];
}

const FLASHCARDS_SYSTEM_PROMPT = `Tu transformes des notes de cours en flashcards de révision (recto/verso) pour un étudiant.

Règles :
- Réponds UNIQUEMENT avec un objet JSON de la forme {"cards": [{"front": "...", "back": "..."}, ...]}, rien d'autre avant ou après.
- "front" est une question courte ou un terme à retenir, "back" est la réponse ou la définition correspondante, courte et précise.
- Couvre les notions, définitions, dates et chiffres les plus importants des notes fournies, sans te limiter à un nombre fixe : une dizaine à une vingtaine de cartes selon la richesse du contenu.
- N'invente aucune information qui n'est pas dans les notes fournies.
- Écris dans la même langue que les notes fournies.`;

const QUIZ_SYSTEM_PROMPT = `Tu transformes des notes de cours en quiz à choix multiples pour un étudiant.

Règles :
- Réponds UNIQUEMENT avec un objet JSON de la forme {"questions": [{"question": "...", "options": ["...", "...", "...", "..."], "correctIndex": 0}, ...]}, rien d'autre avant ou après.
- Chaque question a EXACTEMENT 4 options, une seule correcte. "correctIndex" est l'index (0 à 3) de la bonne réponse dans "options".
- Les mauvaises réponses doivent être plausibles (pas absurdes), pour que le quiz soit un vrai entraînement.
- Couvre les notions les plus importantes des notes fournies, sans te limiter à un nombre fixe : une dizaine à une quinzaine de questions selon la richesse du contenu.
- N'invente aucune information qui n'est pas dans les notes fournies.
- Écris dans la même langue que les notes fournies.`;

// Traduit l'objectif de réussite (0-100 %) choisi par l'utilisateur en
// consigne de difficulté : viser 100 % doit vraiment tester la maîtrise
// complète (questions difficiles, pièges), viser plus bas doit rester
// accessible pour une première révision.
function difficultyLabel(targetPercent: number): string {
  if (targetPercent >= 71) {
    return "difficile, niveau examen final : questions exigeantes, distracteurs/pièges plausibles";
  }
  if (targetPercent >= 41) {
    return "intermédiaire : un vrai entraînement, sans être piégeux";
  }
  return "facile : une première révision en douceur, questions directes";
}

function buildExamSystemPrompt(subject: string, targetPercent: number): string {
  return `Tu prépares un·e étudiant·e à un examen de ${subject} à partir de ses notes de cours.
Niveau de difficulté souhaité : ${difficultyLabel(targetPercent)}.

Réponds UNIQUEMENT avec un objet JSON de la forme :
{
  "quiz": [{"question": "...", "options": ["...", "...", "...", "..."], "correctIndex": 0}, ...],
  "flashcards": [{"front": "...", "back": "..."}, ...],
  "written": [{"question": "...", "idealAnswer": "..."}, ...],
  "oral": [{"question": "...", "idealAnswer": "..."}, ...]
}

Règles :
- "quiz" : exactement 4 questions à choix multiples, EXACTEMENT 4 options chacune, une seule correcte ("correctIndex" entre 0 et 3).
- "flashcards" : exactement 4 cartes recto (terme/question courte) / verso (réponse).
- "written" : exactement 3 questions à réponse rédigée courte, avec "idealAnswer" = la réponse attendue, claire et vérifiable à partir des notes.
- "oral" : exactement 2 questions à répondre à voix haute (formulation naturelle à l'oral), avec "idealAnswer" = la réponse attendue.
- N'invente aucune information qui n'est pas dans les notes fournies.
- Adapte la difficulté de TOUTES les sections au niveau demandé ci-dessus.
- Écris dans la même langue que les notes fournies.`;
}

const GRADE_OPEN_ANSWERS_SYSTEM_PROMPT = `Tu corriges les réponses d'un·e étudiant·e à des questions d'examen.
Pour chaque question reçue, compare "userAnswer" à "idealAnswer" et donne un score :
- 1 si la réponse est correcte et complète
- 0.5 si elle est partiellement correcte ou incomplète
- 0 si elle est fausse, hors-sujet ou vide

Sois tolérant sur la formulation exacte, les synonymes et les fautes d'orthographe : seul le sens compte.
Réponds UNIQUEMENT avec un objet JSON de la forme {"scores": [1, 0.5, 0, ...]}, un score par question, dans le même ordre que la liste reçue, rien d'autre.`;

function extractJsonObject(raw: string): unknown {
  // Le mode JSON de Groq renvoie en principe un objet JSON pur, mais au cas
  // où le modèle ajoute du texte autour (markdown, phrase d'intro), on ne
  // garde que le premier bloc {...} pour rester tolérant.
  const match = raw.match(/\{[\s\S]*\}/);
  return JSON.parse(match ? match[0] : raw);
}

export async function generateFlashcards(text: string): Promise<FlashcardItem[]> {
  const response = await groqClient.chat.completions.create({
    model: "openai/gpt-oss-120b",
    max_tokens: maxOutputTokensFor(text, 2000, 4000),
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: FLASHCARDS_SYSTEM_PROMPT },
      { role: "user", content: text },
    ],
  });

  const raw = response.choices[0]?.message?.content ?? "{}";
  const parsed = extractJsonObject(raw) as { cards?: unknown };
  const cards = Array.isArray(parsed.cards) ? parsed.cards : [];

  return cards.filter(
    (c): c is FlashcardItem =>
      !!c &&
      typeof c === "object" &&
      typeof (c as FlashcardItem).front === "string" &&
      typeof (c as FlashcardItem).back === "string" &&
      (c as FlashcardItem).front.trim() !== "" &&
      (c as FlashcardItem).back.trim() !== "",
  );
}

export async function generateExam(
  text: string,
  subject: string,
  targetPercent: number,
): Promise<ExamContent> {
  const response = await groqClient.chat.completions.create({
    model: "openai/gpt-oss-120b",
    max_tokens: maxOutputTokensFor(text, 3000, 6000),
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: buildExamSystemPrompt(subject, targetPercent) },
      { role: "user", content: text },
    ],
  });

  const raw = response.choices[0]?.message?.content ?? "{}";
  const parsed = extractJsonObject(raw) as Partial<ExamContent>;

  const quiz = (Array.isArray(parsed.quiz) ? parsed.quiz : []).filter(
    (q): q is QuizQuestion => {
      if (!q || typeof q !== "object") return false;
      const item = q as QuizQuestion;
      return (
        typeof item.question === "string" &&
        item.question.trim() !== "" &&
        Array.isArray(item.options) &&
        item.options.length === 4 &&
        item.options.every((o) => typeof o === "string" && o.trim() !== "") &&
        Number.isInteger(item.correctIndex) &&
        item.correctIndex >= 0 &&
        item.correctIndex <= 3
      );
    },
  );

  const flashcards = (Array.isArray(parsed.flashcards) ? parsed.flashcards : []).filter(
    (c): c is FlashcardItem =>
      !!c &&
      typeof c === "object" &&
      typeof (c as FlashcardItem).front === "string" &&
      typeof (c as FlashcardItem).back === "string" &&
      (c as FlashcardItem).front.trim() !== "" &&
      (c as FlashcardItem).back.trim() !== "",
  );

  const isOpenQuestion = (q: unknown): q is OpenQuestion =>
    !!q &&
    typeof q === "object" &&
    typeof (q as OpenQuestion).question === "string" &&
    (q as OpenQuestion).question.trim() !== "" &&
    typeof (q as OpenQuestion).idealAnswer === "string" &&
    (q as OpenQuestion).idealAnswer.trim() !== "";

  const written = (Array.isArray(parsed.written) ? parsed.written : []).filter(isOpenQuestion);
  const oral = (Array.isArray(parsed.oral) ? parsed.oral : []).filter(isOpenQuestion);

  return { quiz, flashcards, written, oral };
}

export async function gradeOpenAnswers(
  items: { question: string; idealAnswer: string; userAnswer: string }[],
): Promise<number[]> {
  if (items.length === 0) return [];

  const response = await groqClient.chat.completions.create({
    model: "openai/gpt-oss-120b",
    max_tokens: 500,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: GRADE_OPEN_ANSWERS_SYSTEM_PROMPT },
      { role: "user", content: JSON.stringify(items) },
    ],
  });

  const raw = response.choices[0]?.message?.content ?? "{}";
  const parsed = extractJsonObject(raw) as { scores?: unknown };
  const scores = Array.isArray(parsed.scores) ? parsed.scores : [];

  return items.map((_, i) => {
    const s = scores[i];
    return typeof s === "number" && s >= 0 && s <= 1 ? s : 0;
  });
}

export async function generateQuiz(text: string): Promise<QuizQuestion[]> {
  const response = await groqClient.chat.completions.create({
    model: "openai/gpt-oss-120b",
    max_tokens: maxOutputTokensFor(text, 2000, 4500),
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: QUIZ_SYSTEM_PROMPT },
      { role: "user", content: text },
    ],
  });

  const raw = response.choices[0]?.message?.content ?? "{}";
  const parsed = extractJsonObject(raw) as { questions?: unknown };
  const questions = Array.isArray(parsed.questions) ? parsed.questions : [];

  return questions.filter((q): q is QuizQuestion => {
    if (!q || typeof q !== "object") return false;
    const item = q as QuizQuestion;
    return (
      typeof item.question === "string" &&
      item.question.trim() !== "" &&
      Array.isArray(item.options) &&
      item.options.length === 4 &&
      item.options.every((o) => typeof o === "string" && o.trim() !== "") &&
      Number.isInteger(item.correctIndex) &&
      item.correctIndex >= 0 &&
      item.correctIndex <= 3
    );
  });
}

const RUNNER_SYSTEM_PROMPT = `Tu transformes des notes de cours en contenu pour un jeu de course sans fin à 3 voies (style "endless runner"), pour un étudiant.

Réponds UNIQUEMENT avec un objet JSON de la forme :
{
  "gates": [{"question": "...", "options": ["...", "...", "..."], "correctIndex": 0}, ...],
  "facts": [{"text": "...", "correct": true}, ...]
}

Règles :
- "gates" : exactement 8 questions, chacune avec EXACTEMENT 3 options courtes (quelques mots maximum, lisibles en un coup d'œil en pleine course), une seule correcte ("correctIndex" entre 0 et 2).
- "facts" : exactement 16 affirmations courtes (une phrase brève) tirées des notes, la moitié vraies ("correct": true) et l'autre moitié fausses mais plausibles ("correct": false) — une erreur plausible sur un détail (date, chiffre, nom, définition légèrement inversée), jamais une absurdité évidente.
- N'invente aucune information qui n'est pas dans les notes fournies (y compris pour les affirmations fausses : elles doivent être de fausses variantes d'un vrai fait du cours, pas du pur hors-sujet).
- Texte très court partout : ça doit rester lisible en une fraction de seconde pendant une course.
- Écris dans la même langue que les notes fournies.`;

export async function generateRunnerContent(text: string): Promise<RunnerContent> {
  const response = await groqClient.chat.completions.create({
    model: "openai/gpt-oss-120b",
    max_tokens: maxOutputTokensFor(text, 2500, 5000),
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: RUNNER_SYSTEM_PROMPT },
      { role: "user", content: text },
    ],
  });

  const raw = response.choices[0]?.message?.content ?? "{}";
  const parsed = extractJsonObject(raw) as Partial<RunnerContent>;

  const gates = (Array.isArray(parsed.gates) ? parsed.gates : []).filter(
    (g): g is RunnerGate => {
      if (!g || typeof g !== "object") return false;
      const item = g as RunnerGate;
      return (
        typeof item.question === "string" &&
        item.question.trim() !== "" &&
        Array.isArray(item.options) &&
        item.options.length === 3 &&
        item.options.every((o) => typeof o === "string" && o.trim() !== "") &&
        Number.isInteger(item.correctIndex) &&
        item.correctIndex >= 0 &&
        item.correctIndex <= 2
      );
    },
  );

  const facts = (Array.isArray(parsed.facts) ? parsed.facts : []).filter(
    (f): f is RunnerFact =>
      !!f &&
      typeof f === "object" &&
      typeof (f as RunnerFact).text === "string" &&
      (f as RunnerFact).text.trim() !== "" &&
      typeof (f as RunnerFact).correct === "boolean",
  );

  return { gates, facts };
}
