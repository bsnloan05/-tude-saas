"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import EmbeddedCheckoutModal from "@/components/EmbeddedCheckoutModal";
import { FAQ } from "@/lib/pricing-faq";

type PlanKey = "standard" | "trimestriel" | "lifetime";

interface Feature {
  text: string;
  // Met en évidence ce qui est en plus par rapport au forfait juste en
  // dessous (Pro vs Standard, À vie vs Pro), plutôt que de re-souligner des
  // avantages déjà acquis à un palier inférieur.
  highlighted?: boolean;
  // Purement visuel : affiche une fonctionnalité d'un forfait supérieur,
  // barrée avec une croix rouge, pour montrer explicitement ce qu'on
  // n'a PAS avec ce forfait — ne change jamais l'accès réel donné par
  // chaque forfait (toujours défini ailleurs, côté Stripe/plans).
  missing?: boolean;
}

// Chaque forfait supérieur inclut toujours les fonctionnalités du précédent :
// on part de la base Standard et on ajoute les avantages propres à chaque palier.
const STANDARD_FEATURES: Feature[] = [
  { text: "Transcription vocale en direct" },
  { text: "Historique de tes fiches (Mes fiches)" },
  { text: "Téléchargement et copie en un clic" },
  { text: "Révision : flashcards, quiz et podcast IA" },
];

const PLANS: Array<{
  key: PlanKey;
  name: string;
  nameColor: string;
  price: string;
  // Ancien prix réellement pratiqué avant la baisse (jamais un prix inventé
  // pour l'occasion, ce serait illégal en France) : affiché barré à côté du
  // prix actuel pour montrer la baisse.
  oldPrice?: string;
  period: string;
  // Mis en avant visuellement (gros chiffre) : le prix ramené à la journée,
  // plus parlant qu'un prix mensuel/trimestriel pour donner une impression
  // d'accessibilité. Pour "à vie", pas de calcul (ça n'a pas de sens vu que
  // c'est un paiement unique) : on affiche "0€" tel quel, complété par
  // perDayNote pour rappeler que ça ne coûte plus jamais rien ensuite.
  perDay: string;
  // "/jour" par défaut ; "à vie" précise "ensuite" (comme chez trendsaas.ai)
  // pour bien faire comprendre que le 0€ vient après un paiement unique.
  perDayLabel?: string;
  perDayNote?: string;
  quota: string;
  features: Feature[];
  cta: string;
  popular?: boolean;
}> = [
  {
    key: "standard",
    name: "Standard",
    nameColor: "text-[#c3cbdc]",
    price: "11,99€",
    oldPrice: "16,99€",
    period: "/mois",
    perDay: "0,40€",
    quota: "Usage illimité",
    features: [
      ...STANDARD_FEATURES,
      { text: "Import de PDF", missing: true },
      { text: "Import de fichier audio", missing: true },
      { text: "Schémas générés par IA", missing: true },
    ],
    cta: "Passer à Standard",
  },
  {
    key: "trimestriel",
    name: "Pro",
    nameColor: "text-[#38bdf8]",
    price: "29,99€",
    period: "/3 mois",
    perDay: "0,33€",
    quota: "Usage illimité",
    features: [
      ...STANDARD_FEATURES,
      { text: "Import de PDF", highlighted: true },
      { text: "Import de fichier audio", highlighted: true },
      { text: "Schémas générés par IA", missing: true },
    ],
    cta: "Passer à Pro",
  },
  {
    key: "lifetime",
    name: "À vie",
    nameColor: "text-amber-400",
    price: "59,99€",
    period: "une fois",
    perDay: "0€",
    perDayLabel: "/jour, ensuite",
    perDayNote: "Pour toujours, après ton paiement unique.",
    quota: "Usage illimité, pour toujours",
    features: [
      ...STANDARD_FEATURES,
      { text: "Import de PDF" },
      { text: "Import de fichier audio" },
      { text: "Schémas générés par IA", highlighted: true },
    ],
    cta: "Accès à vie",
    popular: true,
  },
];

const TESTIMONIALS = [
  {
    name: "Eliot",
    quote:
      "Je comprends beaucoup mieux les cours : j'écoute le prof, et en rentrant, je relis directement ma fiche.",
  },
  {
    name: "Chloé",
    quote:
      "Mes cours sont bien mieux structurés grâce à l'option où j'ai accès à toutes mes fiches.",
  },
  {
    name: "Bilel",
    quote: "Je gagne beaucoup de temps dans mes révisions.",
  },
  {
    name: "Dounia",
    quote: "Je comprends beaucoup mieux mes cours.",
  },
  {
    name: "Clara",
    quote: "Mes cours sont beaucoup plus structurés.",
  },
];

export default function PricingPageClient() {
  const router = useRouter();
  const [loadingPlan, setLoadingPlan] = useState<PlanKey | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [fromTranscription, setFromTranscription] = useState(false);
  const [checkoutClientSecret, setCheckoutClientSecret] = useState<string | null>(null);

  useEffect(() => {
    // Lu via window.location plutôt que useSearchParams() pour ne pas avoir
    // besoin d'un Suspense boundary : purement cosmétique, pas critique au
    // premier rendu.
    queueMicrotask(() =>
      setFromTranscription(
        new URLSearchParams(window.location.search).get("from") === "transcription",
      ),
    );
  }, []);

  const handleUpgrade = async (plan: PlanKey) => {
    window.posthog?.capture("checkout_started", { plan });
    setErrorMessage("");
    setLoadingPlan(plan);
    try {
      const response = await fetch("/api/create-checkout-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });

      if (response.status === 401) {
        router.push("/login?mode=signup");
        return;
      }

      if (!response.ok) {
        throw new Error("La création du paiement a échoué.");
      }

      const data = await response.json();
      // Ouvre le paiement dans une fenêtre intégrée sur place plutôt que de
      // rediriger vers checkout.stripe.com : on ne quitte jamais memoflash.io.
      setCheckoutClientSecret(data.clientSecret);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Une erreur est survenue.",
      );
    } finally {
      setLoadingPlan(null);
    }
  };

  return (
    <div className="isolate relative flex min-h-screen flex-col items-center overflow-hidden bg-[#070a12] px-4 py-6 sm:py-16">
      <div
        aria-hidden
        className="pointer-events-none fixed -right-32 -bottom-32 -z-10 h-[46rem] w-[46rem] rounded-full bg-[#2563eb]/35 blur-[150px]"
      />
      <div
        aria-hidden
        className="pointer-events-none fixed -top-32 -left-32 -z-10 h-[24rem] w-[24rem] rounded-full bg-[#38bdf8]/10 blur-[130px]"
      />

      <div className="mb-4 flex w-full max-w-4xl items-center justify-between sm:mb-10">
        <Link
          href="/"
          className="text-sm font-medium text-[#8b97b0] transition-colors transition-transform duration-150 hover:text-[#e7ecf5] active:scale-95"
        >
          ← Retour
        </Link>
        <span className="text-sm font-semibold text-[#e7ecf5]">Memoflash</span>
      </div>

      <h1 className="mb-1 text-center text-xl font-bold text-[#e7ecf5] sm:mb-2 sm:text-3xl">
        Choisis ton forfait
      </h1>
      <p className="mb-4 text-center text-xs text-[#8b97b0] sm:mb-10 sm:text-base">
        Sans engagement, résiliable à tout moment.
      </p>

      {fromTranscription && (
        <p className="mb-4 rounded-md border border-[#2563eb]/40 bg-[#2563eb]/10 px-3 py-2 text-center text-sm text-[#7dd3fc] sm:mb-6">
          Ton cours est bien enregistré — choisis un forfait pour générer ta fiche, rien n&apos;est perdu.
        </p>
      )}

      {errorMessage && (
        <p className="mb-4 rounded-md border border-red-900/50 bg-red-950/50 px-3 py-2 text-sm text-red-200 sm:mb-6">
          {errorMessage}
        </p>
      )}

      <div className="mb-4 w-full max-w-4xl rounded-lg border border-emerald-500/70 bg-emerald-500/10 p-4 sm:mb-6">
        <p className="text-xl font-bold text-green-400 sm:text-2xl">
          Pas convaincu ? On te rembourse intégralement.
        </p>
        <div className="mt-2 flex items-center gap-1.5">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            className="h-4 w-4 shrink-0 text-emerald-300"
          >
            <path d="M9 12l2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="12" cy="12" r="9" />
          </svg>
          <span className="inline-flex items-center rounded-full border border-emerald-400/80 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-200">
            Garantie 24h
          </span>
        </div>
        <p className="mt-2 text-sm text-[#8b97b0]">
          Tu utilises Memoflash sur tes cours, le résultat ne te convient pas : écris-nous une
          raison valable dans les 24h suivant ton achat (forfaits Standard et Pro), on étudie ta
          demande et on te rembourse.{" "}
          <Link href="/remboursement" className="text-[10px] underline hover:text-[#c3cbdc]">
            Sous conditions — les voir
          </Link>
        </p>
      </div>

      <div className="grid w-full max-w-4xl gap-3 sm:grid-cols-3 sm:gap-6">
        {PLANS.map((plan) => (
          <div
            key={plan.key}
            className={`relative flex flex-col rounded-lg border p-3 backdrop-blur-sm sm:p-6 ${
              plan.popular
                ? "border-[#2563eb] bg-[#0d1424]/60 shadow-[0_0_0_1px_rgba(37,99,235,0.4)]"
                : "border-[#232d45] bg-[#0d1424]/60"
            }`}
          >
            {plan.popular && (
              <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-[#2563eb] px-3 py-1 text-xs font-semibold text-white">
                Le plus populaire
              </span>
            )}
            <h2 className="mb-1.5 text-xs font-semibold tracking-wide uppercase sm:mb-4 sm:text-sm">
              <span
                className={`name-glow inline-block rounded-full px-3 py-1 ${plan.nameColor}`}
              >
                {plan.name}
              </span>
            </h2>
            <div className="mb-0.5 flex items-center gap-1.5 text-xs font-semibold text-[#c3cbdc] sm:mb-1 sm:text-base">
              {plan.oldPrice && (
                <span className="text-xs font-normal text-[#6b7690] line-through">{plan.oldPrice}</span>
              )}
              <span>
                {plan.price} {plan.period}
              </span>
            </div>
            <div className="mb-0.5 flex items-baseline gap-2 sm:mb-1">
              <span className="text-2xl font-bold text-[#e7ecf5] sm:text-4xl">{plan.perDay}</span>
              <span className="text-xs text-[#8b97b0] sm:text-sm">{plan.perDayLabel ?? "/jour"}</span>
            </div>
            {plan.perDayNote && (
              <p className="mb-0.5 text-xs text-[#6b7690] sm:mb-1">{plan.perDayNote}</p>
            )}
            <p className="mb-1.5 text-xs text-[#8b97b0] sm:mb-3 sm:text-sm">{plan.quota}</p>
            {plan.features && (
              <ul className="mb-3 flex flex-col gap-0.5 sm:mb-6 sm:gap-1.5">
                {plan.features.map((feature) => (
                  <li
                    key={feature.text}
                    className={`flex items-center gap-1.5 rounded-md text-xs sm:text-sm ${
                      feature.missing
                        ? "text-red-400/80 line-through"
                        : feature.highlighted
                          ? "highlight-glow -mx-1.5 px-1.5 py-0.5 font-semibold text-[#7dd3fc]"
                          : "text-[#c3cbdc]"
                    }`}
                  >
                    {feature.missing ? (
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        className="h-3 w-3 shrink-0 text-red-500 sm:h-3.5 sm:w-3.5"
                      >
                        <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    ) : (
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        className={`h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5 ${
                          feature.highlighted ? "text-[#7dd3fc]" : "text-[#38bdf8]"
                        }`}
                      >
                        <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                    {feature.text === "Transcription vocale en direct" ? (
                      <strong className="font-black text-white underline decoration-2 underline-offset-2">
                        {feature.text}
                      </strong>
                    ) : (
                      feature.text
                    )}
                  </li>
                ))}
              </ul>
            )}

            <button
              onClick={() => handleUpgrade(plan.key)}
              disabled={loadingPlan !== null}
              className={`mt-auto rounded-full px-4 py-2 text-xs font-semibold text-white transition-colors transition-transform duration-150 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 sm:py-2.5 sm:text-sm ${
                plan.popular
                  ? "bg-[#2563eb] hover:bg-[#1d4ed8]"
                  : "bg-[#2a3552] hover:bg-[#33406b]"
              }`}
            >
              {loadingPlan === plan.key ? "Redirection..." : plan.cta}
            </button>
          </div>
        ))}
      </div>

      <div className="mt-6 flex flex-col items-center gap-2 text-xs text-[#6b7690] sm:mt-8 sm:flex-row sm:gap-5">
        <div className="flex items-center gap-2">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
            <rect x="3" y="11" width="18" height="10" rx="2" />
            <path d="M7 11V7a5 5 0 0110 0v4" />
          </svg>
          Paiement sécurisé par Stripe — aucune donnée bancaire stockée par Memoflash
        </div>
        <Link href="/remboursement" className="flex items-center gap-2 hover:text-[#c3cbdc]">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
            <path d="M9 12l2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="12" cy="12" r="9" />
          </svg>
          Remboursé sous conditions
        </Link>
        <Link href="/cgv" className="hover:text-[#c3cbdc]">
          CGV
        </Link>
        <Link href="/mentions-legales" className="hover:text-[#c3cbdc]">
          Mentions légales
        </Link>
      </div>

      <div className="mt-12 w-full max-w-4xl border-t border-[#232d45] pt-8 sm:mt-20 sm:pt-12">
        <h2 className="mb-5 text-center text-lg font-bold text-[#e7ecf5] sm:mb-8 sm:text-xl">
          Ce qu&apos;en disent nos étudiants
        </h2>
        <div className="overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_8%,black_92%,transparent)]">
          <div className="animate-marquee flex w-max gap-4">
            {[...TESTIMONIALS, ...TESTIMONIALS].map((t, i) => (
              <div
                key={i}
                className="w-72 shrink-0 rounded-lg border border-[#232d45] bg-[#0d1424]/60 p-5 backdrop-blur-sm"
              >
                <p className="text-sm text-[#c3cbdc]">
                  &laquo;&nbsp;{t.quote}&nbsp;&raquo;
                </p>
                <p className="mt-3 text-sm font-semibold text-[#38bdf8]">{t.name}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-12 w-full max-w-2xl border-t border-[#232d45] pt-8 sm:mt-20 sm:pt-12">
        <h2 className="mb-5 text-center text-lg font-bold text-[#e7ecf5] sm:mb-8 sm:text-xl">
          Questions fréquentes
        </h2>
        <div className="flex flex-col gap-4 sm:gap-6">
          {FAQ.map((item) => (
            <div key={item.question}>
              <h3 className="mb-1.5 text-sm font-semibold text-[#e7ecf5]">
                {item.question}
              </h3>
              <p className="text-sm text-[#8b97b0]">{item.answer}</p>
            </div>
          ))}
        </div>
      </div>

      {checkoutClientSecret && (
        <EmbeddedCheckoutModal
          clientSecret={checkoutClientSecret}
          onClose={() => setCheckoutClientSecret(null)}
        />
      )}
    </div>
  );
}
