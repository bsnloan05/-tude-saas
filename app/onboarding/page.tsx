"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import FicheContent from "@/components/FicheContent";

type Question = {
  question: string;
  options: string[];
};

const QUESTIONS: Question[] = [
  {
    question: "Qu'est-ce que tu étudies ?",
    options: [
      "Sciences / Ingénierie",
      "Économie / Gestion / Droit",
      "Médecine / Santé",
      "Lettres / Sciences humaines",
      "Autre",
    ],
  },
  {
    question: "C'est quoi ta plus grosse galère pendant les cours ?",
    options: [
      "Je n'arrive pas à tout noter à temps",
      "Je décroche ou je m'endors pendant le cours",
      "Je révise à la dernière minute dans le chaos",
      "Mes notes sont illisibles après coup",
    ],
  },
  {
    question: "Si tu pouvais gagner du temps sur une seule chose, ce serait quoi ?",
    options: [
      "Réviser plus efficacement",
      "Moins stresser",
      "Avoir de meilleures notes",
      "Avoir plus de temps libre",
    ],
  },
];

const GOAL_INDEX = 2;
const SUBJECT_INDEX = 0;

const GOAL_PHRASES: Record<string, string> = {
  "Réviser plus efficacement": "réviser plus efficacement",
  "Moins stresser": "moins stresser avant les examens",
  "Avoir de meilleures notes": "avoir de meilleures notes",
  "Avoir plus de temps libre": "avoir plus de temps libre",
};

const TOTAL_STEPS = QUESTIONS.length + 1;

// Un court extrait "à lire comme si c'était ton prof", par matière — et la
// fiche correspondante, pré-écrite une bonne fois pour toutes (pas générée
// en direct : zéro appel IA par utilisateur pendant l'onboarding, voir
// discussion du 2026-12-15). La fiche affichée correspond donc vraiment,
// mot pour mot, à l'extrait donné à lire, quoi que l'utilisateur dise
// réellement au micro.
type DemoKey = "sciences" | "eco" | "medecine" | "lettres" | "autre";

const SUBJECT_TO_DEMO: Record<string, DemoKey> = {
  "Sciences / Ingénierie": "sciences",
  "Économie / Gestion / Droit": "eco",
  "Médecine / Santé": "medecine",
  "Lettres / Sciences humaines": "lettres",
  Autre: "autre",
};

// Fiches d'exemple écrites dans le même format que les vraies fiches
// générées (voir STRUCTURE_RULES dans lib/fiche-generation.ts) : citation
// "L'essentiel" tout en haut, plusieurs parties ## distinctes, définitions
// en citation, un schéma placé au milieu — pas un résumé compact de 3
// puces, pour donner une vraie idée du rendu final.
const DEMOS: Record<DemoKey, { excerpt: string; fiche: string }> = {
  sciences: {
    excerpt:
      "Alors aujourd'hui on attaque le premier principe de la thermodynamique. Il faut retenir que l'énergie d'un système isolé se conserve toujours, elle ne se crée pas et ne se perd pas, elle change juste de forme. C'est exactement ce qui explique pourquoi un moteur ne peut jamais avoir un rendement de cent pour cent.",
    fiche:
      "> **L'essentiel** : l'énergie d'un système isolé reste toujours constante ; elle ne fait que changer de forme ; un moteur thermique perd toujours une partie de l'énergie en chaleur dissipée.\n\n## Le principe de conservation\n\n- Dans un **système isolé**, l'énergie totale reste **constante** dans le temps.\n- Elle ne peut ni apparaître ni disparaître : seule sa **forme** change.\n\n> **Système isolé** : un système qui n'échange ni matière ni énergie avec l'extérieur.\n\n## Les deux grandes formes d'énergie en jeu\n\n- La **chaleur** : énergie transférée à cause d'une différence de température.\n- Le **travail** : énergie transférée par une force qui déplace quelque chose.\n\n```mermaid\nflowchart TD\n  A[Systeme isole] --> B[Energie totale constante]\n  B --> C[Se transforme en chaleur]\n  B --> D[Se transforme en travail]\n```\n\n## Pourquoi le rendement n'est jamais parfait\n\n- Une partie de l'énergie utile se transforme toujours en **chaleur dissipée** dans l'environnement.\n- C'est cette perte qui explique qu'aucun moteur thermique n'atteigne **100% de rendement**.\n\n> ⚠️ **Attention** : conserver l'énergie ne veut pas dire qu'elle reste toute utilisable — une partie devient inexploitable sous forme de chaleur dispersée.",
  },
  eco: {
    excerpt:
      "Aujourd'hui on parle de l'équilibre entre l'offre et la demande sur un marché. Quand le prix d'un bien augmente, la quantité demandée par les consommateurs baisse, alors que les producteurs sont prêts à en vendre davantage. Le prix d'équilibre, c'est exactement le point où ces deux courbes se croisent.",
    fiche:
      "> **L'essentiel** : quand le prix augmente, la demande baisse et l'offre augmente ; le prix d'équilibre est le point où ces deux courbes se croisent ; tout choc externe déplace l'une des deux courbes.\n\n## La loi de la demande\n\n- Quand le **prix** d'un bien augmente, la quantité demandée par les consommateurs **baisse**.\n- À l'inverse, un prix plus bas pousse à consommer davantage.\n\n## La loi de l'offre\n\n- Les producteurs sont prêts à vendre **davantage** quand le prix augmente.\n\n> **Offre** : quantité d'un bien que les producteurs sont prêts à vendre à un prix donné.\n\n## Le point d'équilibre\n\n- Le **prix d'équilibre** correspond exactement au point où la quantité offerte égale la quantité demandée.\n\n```mermaid\nflowchart TD\n  A[Le prix augmente] --> B[La demande baisse]\n  A --> C[Offre augmente]\n  B --> D[Equilibre du marche]\n  C --> D\n```\n\n- Toute variation externe (coût de production, mode, pénurie) **déplace une des deux courbes** et change ce point d'équilibre.",
  },
  medecine: {
    excerpt:
      "On continue sur le cycle cardiaque. Le cœur fonctionne en deux temps principaux : la systole, où les ventricules se contractent et éjectent le sang vers les artères, et la diastole, où le cœur se relâche et se remplit à nouveau de sang. Ce cycle se répète environ soixante-dix à quatre-vingts fois par minute au repos.",
    fiche:
      "> **L'essentiel** : le cœur alterne en continu contraction (systole) et relâchement (diastole) ; ce cycle se répète 70 à 80 fois par minute au repos ; chaque phase a un rôle précis dans la circulation du sang.\n\n## La systole\n\n- Phase de **contraction** des ventricules.\n- Le sang est **éjecté** avec force vers les artères.\n\n> **Systole** : phase du cycle cardiaque où le cœur se contracte pour éjecter le sang.\n\n## La diastole\n\n- Phase de **relâchement** du cœur.\n- Les cavités cardiaques se **remplissent** à nouveau de sang.\n\n```mermaid\nflowchart TD\n  A[Systole] --> B[Ejection vers les arteres]\n  B --> C[Diastole]\n  C --> D[Remplissage en sang]\n  D --> A\n```\n\n## La fréquence cardiaque au repos\n\n- Le cycle complet se répète environ **70 à 80 fois par minute** chez un adulte au repos.\n- Cette fréquence **augmente fortement** à l'effort ou sous l'effet du stress.",
  },
  lettres: {
    excerpt:
      "Aujourd'hui on commence le mouvement romantique du dix-neuvième siècle. Contrairement aux classiques, les auteurs romantiques mettent en avant l'expression des sentiments personnels, la nature, et une certaine révolte contre les règles établies. On pense évidemment à Victor Hugo ou à Lamartine.",
    fiche:
      "> **L'essentiel** : le romantisme privilégie l'émotion et l'individu face aux règles classiques ; la nature et le sentiment personnel y tiennent une place centrale ; Victor Hugo et Lamartine en sont des figures majeures.\n\n## Une rupture avec le classicisme\n\n- Les auteurs romantiques **rejettent** les règles strictes héritées du classicisme.\n- Ils revendiquent une plus grande **liberté formelle**.\n\n> **Classicisme** : mouvement antérieur qui privilégiait la raison, l'ordre et des règles d'écriture strictes.\n\n## L'expression des sentiments\n\n- Place centrale donnée à l'**émotion**, au « moi » et au **lyrisme personnel**.\n- La **nature** devient un miroir des états d'âme de l'auteur.\n\n```mermaid\nflowchart TD\n  A[Romantisme XIXe siecle] --> B[Expression des sentiments]\n  A --> C[Lyrisme de la nature]\n  A --> D[Rupture avec le classicisme]\n```\n\n## Les figures majeures du mouvement\n\n- **Victor Hugo**, chef de file du romantisme français.\n- **Alphonse de Lamartine**, connu notamment pour ses Méditations poétiques.",
  },
  autre: {
    excerpt:
      "On termine aujourd'hui sur les grandes causes de la révolution industrielle en Europe. Il y a d'abord l'apparition de la machine à vapeur, qui permet de remplacer la force humaine et animale dans les usines. Ensuite, l'exode rural amène une main-d'œuvre importante vers les villes.",
    fiche:
      "> **L'essentiel** : la machine à vapeur remplace la force humaine et animale dans les usines ; l'exode rural fournit la main-d'œuvre nécessaire ; ces deux facteurs combinés expliquent l'explosion de la production au XIXe siècle.\n\n## L'innovation technique\n\n- Invention et diffusion de la **machine à vapeur**.\n- Elle permet de **remplacer** la force humaine et animale dans les usines.\n\n> **Révolution industrielle** : transformation profonde des modes de production, de l'artisanat manuel vers la mécanisation.\n\n## Le mouvement de population\n\n- L'**exode rural** amène une main-d'œuvre importante des campagnes vers les villes.\n- Les usines concentrent cette main-d'œuvre autour des nouvelles machines.\n\n```mermaid\nflowchart TD\n  A[Machine a vapeur] --> C[Explosion de la production]\n  B[Exode rural] --> C\n```\n\n## Les conséquences économiques\n\n- Forte **explosion de la production** entre 1800 et 1850.\n- Apparition de nouvelles classes sociales liées à l'industrie (ouvriers, patronat).",
  },
};

// L'API de reconnaissance vocale du navigateur (même usage que /app, voir
// components/PodcastLive.tsx et app/app/page.tsx) : déclarée localement ici
// aussi plutôt qu'importée, pour ne pas coupler une page d'onboarding au
// code de l'espace applicatif.
interface SpeechRecognitionResultEvent extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [index: number]: { transcript: string };
    };
  };
}

interface SpeechRecognitionErrorEvent extends Event {
  error: string;
}

interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}

// Délai de grâce avant la première parole détectée : nettement plus long
// que le délai "silence après avoir parlé", pour laisser le temps de lire
// la consigne et de commencer à parler sans se faire couper.
const INITIAL_GRACE_MS = 60000;
const SILENCE_STOP_MS = 2500;

// Erreurs de reconnaissance vocale qui signifient vraiment "le micro n'est
// pas utilisable" (refusé, absent...). Les autres (ex: "no-speech", très
// fréquente sur Safari dès qu'on appelle stop() nous-mêmes, ou "aborted")
// ne doivent pas être traitées comme un échec — sinon la démo bascule sur
// l'exemple statique alors que le micro fonctionnait très bien.
const FATAL_SPEECH_ERRORS = new Set(["not-allowed", "audio-capture", "service-not-allowed"]);

// Remplace l'ancien questionnaire de personnalité par une démonstration du
// vrai mécanisme de Memoflash (écoute en direct → fiche), conformément à la
// SOP 03 ("l'utilisateur charbonne, il s'investit") et à la SOP 12 (coût
// quasi nul avant paiement : la fiche affichée est pré-écrite, jamais
// générée en direct, donc zéro jeton consommé par utilisateur ici).
function DemoStep({
  subject,
  onBack,
  onContinue,
}: {
  subject: string | undefined;
  onBack: () => void;
  onContinue: () => void;
}) {
  const demoKey = (subject && SUBJECT_TO_DEMO[subject]) || "autre";
  const demo = DEMOS[demoKey];

  const [phase, setPhase] = useState<"intro" | "listening" | "revealed">("intro");
  const [transcript, setTranscript] = useState("");
  const [skippedLiveDemo, setSkippedLiveDemo] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Un stop() qu'on déclenche nous-mêmes (minuteur ou bouton "J'ai fini")
  // fait parfois remonter une erreur côté navigateur (Safari surtout) —
  // ce flag permet de ne jamais traiter CE cas comme un vrai échec micro.
  const intentionalStopRef = useRef(false);

  const stopListening = () => {
    intentionalStopRef.current = true;
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    recognitionRef.current?.stop();
  };

  useEffect(() => {
    return () => stopListening();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startListening = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRecognitionCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) {
      setSkippedLiveDemo(true);
      setPhase("revealed");
      return;
    }

    const recognition = new SpeechRecognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "fr-FR";
    intentionalStopRef.current = false;

    const armTimer = (delayMs: number) => {
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = setTimeout(stopListening, delayMs);
    };

    recognition.onresult = (event) => {
      let fullTranscript = "";
      for (let i = 0; i < event.results.length; i++) {
        fullTranscript += event.results[i][0].transcript;
      }
      setTranscript(fullTranscript);
      // Une fois qu'elle a capté quelque chose, un silence plus court suffit
      // à conclure que la personne a fini de parler.
      armTimer(SILENCE_STOP_MS);
    };
    recognition.onerror = (event) => {
      if (FATAL_SPEECH_ERRORS.has(event.error)) {
        setSkippedLiveDemo(true);
        setPhase("revealed");
        return;
      }
      // Erreur bénigne (ex: "no-speech" déclenchée par notre propre stop())
      // : on laisse onend gérer la suite normalement, sans forcer l'exemple.
    };
    recognition.onend = () => setPhase("revealed");

    recognitionRef.current = recognition;
    setPhase("listening");
    setTranscript("");
    try {
      recognition.start();
      // Large délai de grâce avant la première parole détectée.
      armTimer(INITIAL_GRACE_MS);
    } catch {
      setSkippedLiveDemo(true);
      setPhase("revealed");
    }
  };

  return (
    <div className="fiche-enter w-full">
      <button
        onClick={onBack}
        className="mb-6 flex items-center gap-1.5 text-sm text-[#8b97b0] transition-colors duration-150 hover:text-[#e7ecf5]"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
          <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Question précédente
      </button>

      <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
        {phase === "intro" && (
          <>
            <p className="mb-2 text-xs font-semibold tracking-[0.2em] text-[#6b7690] uppercase">
              Essaie Memoflash
            </p>
            <h1 className="mb-6 text-balance text-2xl font-bold text-[#e7ecf5] sm:text-3xl">
              Lis ce texte à voix haute, comme si c&apos;était ton prof qui parlait
            </h1>
            <div className="relative mb-8 w-full rounded-xl border-l-4 border-[#2563eb] bg-gradient-to-br from-[#141b2e] to-[#171f36] p-6 pt-8 text-left shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                className="absolute top-3 left-5 h-6 w-6 text-[#2563eb]/40"
              >
                <path d="M7.17 6A5.17 5.17 0 002 11.17V18h6.83v-6.83H4.5a2.67 2.67 0 012.67-2.67V6zm9 0A5.17 5.17 0 0011 11.17V18h6.83v-6.83H13.5a2.67 2.67 0 012.67-2.67V6z" />
              </svg>
              <p className="text-lg leading-relaxed text-[#c3cbdc] italic">{demo.excerpt}</p>
            </div>
            <button
              onClick={startListening}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#2563eb] px-8 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
            >
              🎙️ Je lis à voix haute
            </button>
            <button
              onClick={() => {
                setSkippedLiveDemo(true);
                setPhase("revealed");
              }}
              className="mt-4 text-sm text-[#8b97b0] transition-colors duration-150 hover:text-[#e7ecf5]"
            >
              Pas maintenant, montre-moi un exemple
            </button>
          </>
        )}

        {phase === "listening" && (
          <>
            <p className="mb-2 text-xs font-semibold tracking-[0.2em] text-[#6b7690] uppercase">
              Memoflash t&apos;écoute
            </p>
            <h1 className="mb-4 text-balance text-2xl font-bold text-[#e7ecf5] sm:text-3xl">
              Continue à parler...
            </h1>
            <div className="mb-4 w-full rounded-lg border border-[#232d45] bg-[#141b2e]/60 p-4 text-left">
              <p className="mb-1 text-xs font-semibold tracking-[0.15em] text-[#6b7690] uppercase">
                Le texte à lire
              </p>
              <p className="text-sm leading-relaxed text-[#8b97b0] italic">{demo.excerpt}</p>
            </div>
            <div className="relative mb-8 min-h-32 w-full rounded-xl border border-[#2563eb]/40 bg-gradient-to-br from-[#141b2e] to-[#171f36] p-6 pt-8 text-left shadow-[0_8px_24px_rgba(37,99,235,0.15)]">
              <span className="absolute top-4 left-5 flex items-center gap-1.5">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
                </span>
                <span className="text-[10px] font-semibold tracking-[0.15em] text-red-400 uppercase">
                  En direct
                </span>
              </span>
              <p className="text-lg leading-relaxed text-[#c3cbdc]">
                {transcript || (
                  <span className="text-[#6b7690] italic">La transcription apparaît ici en direct...</span>
                )}
              </p>
            </div>
            <button
              onClick={stopListening}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#2563eb] px-8 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
            >
              J&apos;ai fini
            </button>
          </>
        )}

        {phase === "revealed" && (
          <>
            <p className="mb-2 text-xs font-semibold tracking-[0.2em] text-[#6b7690] uppercase">
              {skippedLiveDemo ? "Exemple" : "Et voilà"}
            </p>
            <h1 className="mb-6 text-balance text-2xl font-bold text-[#e7ecf5] sm:text-3xl">
              {skippedLiveDemo
                ? "Voici le type de fiche que Memoflash te génère"
                : "C'est exactement comme ça que Memoflash capte un cours en direct"}
            </h1>
            {!skippedLiveDemo && (
              <p className="mb-6 max-w-xl text-sm text-[#8b97b0]">
                Et voici maintenant un exemple du type de fiche que tu peux obtenir, une fois ton vrai cours
                écouté en entier :
              </p>
            )}
            <div className="mb-8 w-full rounded-xl border border-[#232d45] bg-gradient-to-br from-[#141b2e] to-[#171f36] p-6 text-left shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
              <FicheContent notes={demo.fiche} highlightMode={true} />
            </div>
            <button
              onClick={() => {
                // Sert à app/app/page.tsx : ne pas réoffrir la démo post-signup
                // à ceux qui ont déjà vu celle-ci (SOP skip exclu, voir plus haut).
                window.localStorage.setItem(
                  "onboardingDemoCompleted",
                  skippedLiveDemo ? "0" : "1",
                );
                onContinue();
              }}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#2563eb] px-8 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
            >
              Continuer
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// Faux chargement (comme chez Pimzi) : ne reflète aucun vrai calcul, juste
// une séquence animée qui donne l'impression que Memoflash prépare un plan
// sur mesure avant de renvoyer vers l'espace applicatif.
function LoadingStep({ items, onDone }: { items: string[]; onDone: () => void }) {
  const [doneCount, setDoneCount] = useState(0);

  useEffect(() => {
    const stepDelay = 2100;
    const timers = items.map((_, i) =>
      setTimeout(() => setDoneCount((count) => Math.max(count, i + 1)), (i + 1) * stepDelay),
    );
    const finalTimer = setTimeout(onDone, items.length * stepDelay + 900);
    return () => {
      timers.forEach(clearTimeout);
      clearTimeout(finalTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const progress = Math.round((doneCount / items.length) * 100);

  return (
    <div className="fiche-enter w-full">
      <div className="mx-auto flex max-w-xl flex-col items-center py-16 text-center">
        <h1 className="mb-8 text-balance text-2xl font-bold text-[#e7ecf5] sm:text-3xl">
          Memoflash prépare ton espace<span className="text-[#38bdf8]">...</span>
        </h1>

        <div className="mb-6 flex w-full flex-col gap-3">
          {items.map((item, i) => {
            const isItemDone = i < doneCount;
            const isActive = i === doneCount;
            return (
              <div
                key={item}
                className={`flex items-center gap-3 rounded-xl border px-5 py-4 text-left transition-opacity duration-300 ${
                  isItemDone || isActive
                    ? "border-[#232d45] bg-[#141b2e] opacity-100"
                    : "border-[#1b2440] bg-[#0f1424] opacity-40"
                }`}
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                  {isItemDone ? (
                    <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6">
                      <circle cx="12" cy="12" r="10" fill="#34d39926" />
                      <path
                        d="M8 12.5l2.5 2.5L16 9.5"
                        stroke="#34d399"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  ) : isActive ? (
                    <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5 animate-spin text-[#38bdf8]">
                      <path
                        d="M12 2a10 10 0 010 20"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />
                    </svg>
                  ) : (
                    <span className="block h-2 w-2 rounded-full bg-[#3a4568]" />
                  )}
                </span>
                <span className="text-sm font-medium text-[#e7ecf5]">{item}</span>
              </div>
            );
          })}
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#232d45]">
          <div
            className="h-full rounded-full bg-[#2563eb] transition-all duration-500"
            style={{ width: `${progress}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-[#8b97b0]">{progress}%</p>
      </div>
    </div>
  );
}

export default function OnboardingPage() {
  const router = useRouter();
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<string[]>([]);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [showDemoStep, setShowDemoStep] = useState(false);

  // Le sign-up a maintenant lieu AVANT l'onboarding (voir app/login/page.tsx
  // et app/page.tsx) : cette page suppose un compte déjà créé. Si quelqu'un
  // y arrive sans session (lien direct, retour arrière...), on le renvoie
  // créer son compte d'abord plutôt que de dérouler un onboarding orphelin.
  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) {
        router.replace("/login?mode=signup");
        return;
      }
      setCheckingAuth(false);
    });
  }, [router]);

  const isDone = !showDemoStep && step >= QUESTIONS.length;
  const goal = answers[GOAL_INDEX];
  const subject = answers[SUBJECT_INDEX];

  const stepNumber = showDemoStep ? QUESTIONS.length + 1 : step + 1;

  useEffect(() => {
    window.posthog?.capture("onboarding_started");
  }, []);

  const lastTrackedStepRef = useRef(0);
  useEffect(() => {
    if (checkingAuth) return;
    if (stepNumber === lastTrackedStepRef.current) return;
    lastTrackedStepRef.current = stepNumber;
    window.posthog?.capture("onboarding_step_reached", { step: stepNumber, total: TOTAL_STEPS });
  }, [stepNumber, checkingAuth]);

  const selectOption = (option: string) => {
    // Un court flash visuel (case cochée) avant de passer à la question
    // suivante, pour que le clic se sente confirmé plutôt qu'instantané.
    setSelectedOption(option);
    const wasGoalStep = step === GOAL_INDEX;
    setTimeout(() => {
      setAnswers((prev) => {
        const next = [...prev];
        next[step] = option;
        return next;
      });
      setStep((current) => current + 1);
      setSelectedOption(null);
      if (wasGoalStep) setShowDemoStep(true);
    }, 220);
  };

  if (checkingAuth) return null;

  return (
    <div className="relative isolate min-h-screen overflow-hidden bg-[#070a12]">
      <div
        aria-hidden
        className="pointer-events-none fixed -right-32 -bottom-32 -z-10 h-[46rem] w-[46rem] rounded-full bg-[#2563eb]/35 blur-[150px]"
      />
      <div
        aria-hidden
        className="pointer-events-none fixed -top-32 -left-32 -z-10 h-[24rem] w-[24rem] rounded-full bg-[#38bdf8]/10 blur-[130px]"
      />

      <div className="relative border-b border-[#232d45]">
        <header className="flex w-full items-center justify-between px-4 py-4 sm:px-10 lg:px-[16%]">
          <div className="flex items-baseline">
            <span className="text-lg font-bold tracking-tight text-[#e7ecf5]">Memo</span>
            <span className="text-lg font-bold tracking-tight text-[#38bdf8]">flash</span>
          </div>
          <div className="flex items-center gap-4">
            {!isDone && (
              <span className="text-xs text-[#8b97b0]">
                {stepNumber} / {TOTAL_STEPS}
              </span>
            )}
            <Link
              href="/app"
              className="flex items-center gap-1.5 text-sm font-medium text-[#8b97b0] transition-colors duration-150 hover:text-[#e7ecf5]"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Passer pour l&apos;instant
            </Link>
          </div>
        </header>
      </div>

      <div className="flex flex-col items-start px-4 py-12 sm:px-10 lg:px-[16%]">
        {!isDone && (
          <div className="mb-8 h-1.5 w-full overflow-hidden rounded-full bg-[#232d45]">
            <div
              className="h-full rounded-full bg-[#2563eb] transition-all duration-300"
              style={{
                width: `${((stepNumber - 1) / TOTAL_STEPS) * 100}%`,
              }}
            />
          </div>
        )}

        {showDemoStep ? (
          <DemoStep
            subject={subject}
            onBack={() => {
              setShowDemoStep(false);
              setStep(GOAL_INDEX);
            }}
            onContinue={() => setShowDemoStep(false)}
          />
        ) : !isDone ? (
          <div key={step} className="fiche-enter w-full max-w-4xl">
            {step > 0 && (
              <button
                onClick={() => setStep((current) => current - 1)}
                className="mb-6 flex items-center gap-1.5 text-sm text-[#8b97b0] transition-colors duration-150 hover:text-[#e7ecf5]"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                  <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Question précédente
              </button>
            )}
            <h1 className="mb-6 text-balance text-2xl font-bold text-[#e7ecf5]">
              {QUESTIONS[step].question}
            </h1>
            <div className="flex flex-col gap-3">
              {QUESTIONS[step].options.map((option) => {
                const isSelected = selectedOption === option;
                return (
                  <button
                    key={option}
                    onClick={() => selectOption(option)}
                    disabled={selectedOption !== null}
                    className={`flex items-center gap-4 rounded-xl border px-6 py-5 text-left text-base font-semibold text-[#e7ecf5] transition-colors transition-transform duration-150 active:scale-[0.98] disabled:cursor-default ${
                      isSelected
                        ? "border-[#2563eb] bg-[#1b2440]"
                        : "border-[#232d45] bg-[#141b2e] hover:border-[#2563eb] hover:bg-[#1b2440]"
                    }`}
                  >
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 transition-colors duration-150 ${
                        isSelected ? "border-[#2563eb] bg-[#2563eb]" : "border-[#3a4568]"
                      }`}
                    >
                      {isSelected && (
                        <svg viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" className="h-3.5 w-3.5">
                          <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      )}
                    </span>
                    <span>{option}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <LoadingStep
            items={[
              "Analyse de tes réponses...",
              `Objectif repéré : ${GOAL_PHRASES[goal] ?? "gagner du temps sur tes études"}...`,
              "Préparation de ton espace Memoflash...",
            ]}
            onDone={() => {
              window.posthog?.capture("onboarding_completed", { goal });
              router.push("/app");
            }}
          />
        )}
      </div>
    </div>
  );
}
