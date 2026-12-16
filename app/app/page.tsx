"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { marked } from "marked";
import { createClient } from "@/lib/supabase/client";
import FicheContent from "@/components/FicheContent";
import LogosMarquee from "@/components/LogosMarquee";
import { downloadFichePdf } from "@/lib/downloadFichePdf";
import { hasImportAccess } from "@/lib/plans";

// L'API de reconnaissance vocale du navigateur n'est pas encore standardisée
// dans les types TypeScript officiels, donc on la déclare nous-mêmes ici.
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

interface SpeechGrammarListInstance {
  addFromString: (grammar: string, weight?: number) => void;
}

interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  grammars?: SpeechGrammarListInstance;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    SpeechGrammarList?: new () => SpeechGrammarListInstance;
    webkitSpeechGrammarList?: new () => SpeechGrammarListInstance;
  }
}

type Status = "idle" | "recording" | "generating" | "done" | "error";

const BACKUP_STORAGE_KEY = "memoflash_recording_backup";
const BACKUP_SAVE_INTERVAL_MS = 15000;
const BACKUP_MAX_AGE_MS = 12 * 60 * 60 * 1000;

interface RecordingBackup {
  transcript: string;
  startedAt: number;
  savedAt: number;
}

function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.round((totalSeconds % 3600) / 60);
  if (hours === 0) return `${minutes}min`;
  return minutes === 0 ? `${hours}h` : `${hours}h${minutes.toString().padStart(2, "0")}`;
}

// Petit menu "Fichier / Photo" (ou "Fichier / Galerie") qui s'ouvre au clic
// sur un bouton d'import, au lieu d'ouvrir directement un sélecteur unique.
function ImportMenu({
  icon,
  label,
  badge,
  isOpen,
  onToggle,
  onClose,
  options,
}: {
  icon: React.ReactNode;
  label: string;
  badge?: React.ReactNode;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  options: { label: string; onClick: () => void }[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen, onClose]);

  return (
    <div ref={containerRef} className="flex flex-col items-center">
      <button
        onClick={onToggle}
        className="flex items-center gap-1.5 text-base font-medium text-[#e7ecf5] transition-colors duration-150 hover:text-white"
      >
        {icon}
        {label}
        {badge}
      </button>
      {isOpen && (
        // En flux normal (pas "absolute") : pousse naturellement vers le bas
        // tout ce qui suit (ex : le bouton d'import voisin, sur mobile où les
        // deux boutons passent à la ligne) au lieu de le recouvrir.
        <div className="mt-2 w-40 rounded-lg border border-[#232d45] bg-[#141b2e] p-1.5 shadow-lg">
          {options.map((option) => (
            <button
              key={option.label}
              onClick={option.onClick}
              className="flex w-full items-center justify-center rounded-md px-3 py-2 text-sm font-medium text-[#e7ecf5] transition-colors duration-150 hover:bg-[#1b2440]"
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Home() {
  const router = useRouter();
  const [status, setStatus] = useState<Status>("idle");
  const [liveTranscript, setLiveTranscript] = useState("");
  const [notes, setNotes] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isQuotaError, setIsQuotaError] = useState(false);
  const [isSupported, setIsSupported] = useState(true);
  const [copied, setCopied] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [highlightMode, setHighlightMode] = useState(true);
  const [chunkProgress, setChunkProgress] = useState("");
  const [usage, setUsage] = useState<{
    usedSeconds: number;
    quotaSeconds: number | null;
    plan: string;
    email: string;
    demoAvailable: boolean;
  } | null>(null);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const finalTranscriptRef = useRef("");
  const latestTranscriptRef = useRef("");
  const pendingInterimRef = useRef("");
  const recognitionStoppedResolveRef = useRef<(() => void) | null>(null);
  const sessionDurationRef = useRef(0);
  const isRecordingRef = useRef(false);
  const restartIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Initialisé à 0 (pas Date.now(), impur pendant le rendu) : toujours
  // réaffecté à une vraie valeur par startRecording() avant d'être lu par le
  // minuteur de détection de silence (voir plus bas), donc la valeur de
  // départ ici n'a aucune incidence fonctionnelle.
  const lastActivityRef = useRef<number>(0);
  const [micSilent, setMicSilent] = useState(false);
  const [showStartTip, setShowStartTip] = useState(false);
  const [showChromeModal, setShowChromeModal] = useState(false);
  const [needsChromeHint, setNeedsChromeHint] = useState(false);
  const [showAltBrowserTip, setShowAltBrowserTip] = useState(false);
  const isIPadRef = useRef(false);
  const chromeTipTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const networkErrorTimestampsRef = useRef<number[]>([]);
  const [networkUnstable, setNetworkUnstable] = useState(false);
  const recordingStartTimeRef = useRef<number | null>(null);
  const backupIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [recoveredSession, setRecoveredSession] = useState<RecordingBackup | null>(
    null,
  );
  // Permet de passer outre l'invite vers la démo (voir plus bas) pour
  // revenir à l'écran normal d'enregistrement, sans attendre d'avoir
  // vraiment utilisé la démo. Purement local : un rechargement de page
  // réaffiche l'invite tant que la démo n'a pas été faite pour de vrai.
  const [skipDemo, setSkipDemo] = useState(false);
  // Si la démo live a déjà été vue pendant l'onboarding (pas sautée via
  // "Pas maintenant"), on ne réaffiche pas l'invite /app/demo ici — ce
  // serait répéter la même démonstration deux fois de suite. Posé une
  // seule fois par app/onboarding/page.tsx, jamais réécrit ensuite.
  const [onboardingDemoCompleted, setOnboardingDemoCompleted] = useState(false);
  // Tant que /api/usage n'a pas répondu, on ne sait pas encore si ce compte
  // doit voir l'invite démo ou l'écran d'enregistrement classique : on
  // affiche un squelette plutôt que l'un des deux à l'aveugle, pour éviter
  // le flash "mauvais écran puis bon écran" au chargement/rechargement.
  const [usageLoaded, setUsageLoaded] = useState(false);

  const barRefs = useRef<Array<HTMLDivElement | null>>([]);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const [openImportMenu, setOpenImportMenu] = useState<"pdf" | "audio" | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const waveformRafRef = useRef<number | null>(null);
  const keepAliveOscillatorRef = useRef<OscillatorNode | null>(null);

  const BAR_COUNT = 5;

  // Les barres sont animées de façon simulée plutôt qu'à partir d'une
  // vraie analyse du micro : demander l'accès au micro une deuxième fois
  // (en plus de celui déjà utilisé par la reconnaissance vocale) perturbait
  // la transcription sur certains navigateurs mobiles stricts (Safari iOS),
  // qui gèrent mal deux accès micro simultanés — le texte qui s'affiche en
  // direct est déjà la vraie preuve que ça marche, les barres ne sont qu'un
  // décor.
  const startWaveform = () => {
    try {
      const AudioContextCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const audioContext = new AudioContextCtor();
      audioContextRef.current = audioContext;

      // Un son quasi inaudible joué en continu signale au navigateur que cet
      // onglet est "actif" au niveau audio, ce qui réduit le risque qu'il le
      // décharge de la mémoire en arrière-plan (perte totale de la session).
      // Ceci n'a besoin d'aucun accès au micro (son généré, pas capté).
      const oscillator = audioContext.createOscillator();
      const silentGain = audioContext.createGain();
      silentGain.gain.value = 0.0001;
      oscillator.connect(silentGain);
      silentGain.connect(audioContext.destination);
      oscillator.start();
      keepAliveOscillatorRef.current = oscillator;

      let frame = 0;
      const tick = () => {
        frame += 1;
        for (let i = 0; i < BAR_COUNT; i++) {
          const phase = frame / 12 + i * 1.3;
          const heightPercent = 35 + Math.sin(phase) * 25 + Math.random() * 15;
          const bar = barRefs.current[i];
          if (bar) bar.style.height = `${Math.max(15, Math.min(100, heightPercent))}%`;
        }
        waveformRafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Si l'initialisation échoue, pas grave : purement décoratif, la
      // transcription (qui gère son propre accès micro) continue.
    }
  };

  const stopWaveform = () => {
    if (waveformRafRef.current) cancelAnimationFrame(waveformRafRef.current);
    waveformRafRef.current = null;
    try {
      keepAliveOscillatorRef.current?.stop();
    } catch {
      // Déjà arrêté ou contexte fermé : rien à faire.
    }
    keepAliveOscillatorRef.current = null;
    audioContextRef.current?.close();
    audioContextRef.current = null;
    barRefs.current.forEach((bar) => {
      if (bar) bar.style.height = "15%";
    });
  };

  useEffect(() => {
    // Sur iPhone, Apple oblige tous les navigateurs (même l'appli "Chrome")
    // à utiliser en coulisses le même moteur que Safari : y recommander
    // Chrome ne changerait rien, donc on exclut l'iPhone de l'astuce.
    const ua = navigator.userAgent;
    const isIPhone = /iPhone|iPod/.test(ua);
    const isChrome = /Chrome/.test(ua) && !/Edg|OPR/.test(ua);
    // Sur Chrome (déjà le navigateur recommandé), un rappel discret plutôt
    // qu'une pop-up bloquante : utile seulement si jamais ça pose problème,
    // pas besoin d'ajouter de friction à tout le monde pour un cas rare.
    queueMicrotask(() => {
      setNeedsChromeHint(!isIPhone && !isChrome);
      setShowAltBrowserTip(!isIPhone && isChrome);
    });
    // iPadOS se fait souvent passer pour un Mac dans le user-agent (depuis
    // iPadOS 13) : on le détecte aussi via le tactile, absent sur un vrai Mac.
    isIPadRef.current =
      /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  }, []);

  useEffect(() => {
    const SpeechRecognitionCtor =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) {
      queueMicrotask(() => setIsSupported(false));
      return;
    }

    const recognition = new SpeechRecognitionCtor();
    // Bug connu de WebKit (Safari, Mac et iPhone) : avec continuous=true,
    // onresult ne se déclenche parfois jamais (le micro a l'air d'écouter,
    // mais rien n'est jamais transcrit). Sur Chrome, continuous=true
    // fonctionne bien et reste inchangé. Sur Safari (et les autres
    // navigateurs non-Chrome), on utilise continuous=false — comme on
    // relance déjà automatiquement l'écoute à chaque "onend" (voir plus
    // bas), l'expérience reste continue pour l'utilisateur, juste sans ce
    // bug.
    const ua = navigator.userAgent;
    const isChromeEngine = /Chrome/.test(ua) && !/Edg|OPR/.test(ua);
    recognition.continuous = isChromeEngine;
    recognition.interimResults = true;
    recognition.lang = "fr-FR";

    // Essai léger pour réduire les confusions sur des termes courts et
    // ambigus signalées par un utilisateur (ex: "UV" transcrit "SUV",
    // "franc" transcrit "France") : SpeechGrammarList fait pencher la
    // reconnaissance vers ces mots sans la restreindre à eux (le reste du
    // discours continue d'être transcrit normalement). Support très inégal
    // selon les navigateurs — ignoré silencieusement si absent, et reste une
    // amélioration "best-effort" plutôt qu'une vraie garantie (contrairement
    // à une API de transcription dédiée avec un vrai prompt de contexte).
    const SpeechGrammarListCtor =
      window.SpeechGrammarList || window.webkitSpeechGrammarList;
    if (SpeechGrammarListCtor) {
      const grammarList = new SpeechGrammarListCtor();
      const grammar =
        "#JSGF V1.0; grammar termes; public <terme> = UV | UE | ECTS | CM | TD | TP | amphi | franc | francs ;";
      grammarList.addFromString(grammar, 1);
      recognition.grammars = grammarList;
    }

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0].transcript;
        if (result.isFinal) {
          finalTranscriptRef.current += text + " ";
        } else {
          interim += text;
        }
      }
      // On garde aussi le texte "en cours" (pas encore confirmé) : si on
      // arrête l'enregistrement juste après avoir parlé, le tout dernier
      // passage n'est parfois pas encore finalisé, et on ne veut pas le perdre.
      pendingInterimRef.current = interim;
      latestTranscriptRef.current = finalTranscriptRef.current + interim;
      setLiveTranscript(latestTranscriptRef.current);
      lastActivityRef.current = Date.now();
      setMicSilent(false);
    };

    recognition.onerror = (event) => {
      // Ces erreurs sont temporaires (silence, coupure wifi passagère...) :
      // pas la peine d'afficher une erreur, onend va relancer l'écoute tout seul.
      if (
        event.error === "no-speech" ||
        event.error === "aborted" ||
        event.error === "network"
      ) {
        if (event.error === "network") {
          // Une erreur réseau isolée est normale, mais si ça se répète en
          // peu de temps, c'est le signe d'un wifi instable — utile à dire
          // au client pour qu'il ne pense pas que le site est en cause.
          const now = Date.now();
          const WINDOW_MS = 2 * 60 * 1000;
          const recent = networkErrorTimestampsRef.current.filter(
            (t) => now - t < WINDOW_MS,
          );
          recent.push(now);
          networkErrorTimestampsRef.current = recent;
          setNetworkUnstable(recent.length >= 3);
        }
        return;
      }

      isRecordingRef.current = false;
      stopWaveform();
      setStatus("error");
      setErrorMessage(
        "Erreur pendant la capture audio. Vérifie que le micro est autorisé.",
      );
    };

    recognition.onend = () => {
      // Quand le navigateur arrête l'écoute (redémarrage interne, limite de
      // session...), tout résultat "en cours" non encore confirmé disparaît
      // avec l'ancienne session. Sur Chrome, ces redémarrages sont fréquents
      // (environ toutes les 60s) : sans ça, un bout de phrase capté juste
      // avant le redémarrage s'effaçait au lieu d'être gardé.
      if (pendingInterimRef.current) {
        finalTranscriptRef.current += pendingInterimRef.current + " ";
        pendingInterimRef.current = "";
        latestTranscriptRef.current = finalTranscriptRef.current;
        setLiveTranscript(latestTranscriptRef.current);
      }

      // Si stopRecording() attend que ce arrêt soit bien terminé (pour être
      // sûr d'avoir le texte final ci-dessus avant de lancer la génération),
      // on le débloque maintenant.
      if (recognitionStoppedResolveRef.current) {
        recognitionStoppedResolveRef.current();
        recognitionStoppedResolveRef.current = null;
      }

      // Le navigateur peut arrêter l'écoute tout seul (silence, limite interne,
      // redémarrage forcé pour rafraîchir la connexion...). Tant qu'on est censé
      // être en train d'enregistrer, on relance automatiquement.
      if (!isRecordingRef.current) return;
      try {
        recognition.start();
      } catch {
        // Le navigateur n'a parfois pas fini de libérer l'instance précédente :
        // on retente une fois après un court délai plutôt que d'abandonner la
        // transcription en silence (c'est ce qui causait le blocage après
        // de longues sessions d'enregistrement).
        setTimeout(() => {
          if (!isRecordingRef.current) return;
          try {
            recognition.start();
          } catch {
            // Toujours bloqué après deux essais rapprochés : un dernier essai
            // avec un délai plus long, au cas où le navigateur ait juste
            // besoin de plus de temps pour libérer l'instance précédente.
            setTimeout(() => {
              if (!isRecordingRef.current) return;
              try {
                recognition.start();
              } catch {
                // Vraiment bloqué cette fois : le rafraîchissement périodique
                // (toutes les 100s) ou un retour sur l'onglet retentera.
              }
            }, 1500);
          }
        }, 300);
      }
    };

    recognitionRef.current = recognition;
  }, []);

  const fetchUsage = async () => {
    try {
      const response = await fetch("/api/usage");
      if (!response.ok) return;
      const data = await response.json();
      setUsage(data);
    } catch {
      // Pas grave si ça échoue : c'est juste un indicateur, pas bloquant.
    } finally {
      setUsageLoaded(true);
    }
  };

  useEffect(() => {
    queueMicrotask(() => fetchUsage());
    if (window.localStorage.getItem("onboardingDemoCompleted") === "1") {
      setOnboardingDemoCompleted(true);
    }
  }, []);

  useEffect(() => {
    // Si une session d'enregistrement a été sauvegardée automatiquement mais
    // n'a jamais été finalisée (onglet fermé, crash, coupure de courant...),
    // on propose de la récupérer plutôt que de perdre tout le cours.
    let foundLocal = false;
    try {
      const raw = window.localStorage.getItem(BACKUP_STORAGE_KEY);
      if (raw) {
        const backup = JSON.parse(raw) as RecordingBackup;
        const isFresh =
          backup?.transcript?.trim() &&
          Date.now() - backup.savedAt < BACKUP_MAX_AGE_MS;
        if (isFresh) {
          foundLocal = true;
          queueMicrotask(() => setRecoveredSession(backup));
        } else {
          window.localStorage.removeItem(BACKUP_STORAGE_KEY);
        }
      }
    } catch {
      window.localStorage.removeItem(BACKUP_STORAGE_KEY);
    }

    // Filet de sécurité serveur (voir api/recording/pending-transcript) : ne
    // concerne que les tentatives de génération ayant déjà échoué une fois
    // après paiement — contrairement à la sauvegarde locale, elle ne périme
    // jamais et marche depuis n'importe quel appareil.
    if (!foundLocal) {
      fetch("/api/recording/pending-transcript")
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          const pending = data?.pending;
          if (pending?.transcript?.trim()) {
            const savedAt = Date.now();
            queueMicrotask(() =>
              setRecoveredSession({
                transcript: pending.transcript,
                startedAt: savedAt - (pending.duration_seconds ?? 0) * 1000,
                savedAt,
              }),
            );
          }
        })
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    // On avertit aussi pendant "generating"/"error" : la fiche n'est pas
    // encore générée avec succès, même si le texte est maintenant sauvegardé
    // et récupérable au prochain chargement.
    if (status !== "recording" && status !== "generating" && status !== "error") return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (status === "recording" && isRecordingRef.current) {
        // Une vraie fermeture d'onglet (pas une navigation interne à l'app,
        // déjà couverte par le nettoyage au démontage ci-dessous) ne laisse
        // pas le temps à un fetch classique de se terminer — sendBeacon est
        // fait spécifiquement pour ça : il part en arrière-plan sans bloquer
        // ni attendre de réponse. Sans ça, le verrou anti-partage de compte
        // restait posé jusqu'à expiration (voir recording/start/route.ts).
        navigator.sendBeacon("/api/recording/stop");
      }
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [status]);

  useEffect(() => {
    if (status !== "generating") {
      queueMicrotask(() => setElapsedSeconds(0));
      return;
    }
    const interval = setInterval(() => {
      setElapsedSeconds((seconds) => seconds + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [status]);

  useEffect(() => {
    if (status !== "recording") {
      queueMicrotask(() => setRecordingSeconds(0));
      return;
    }
    const interval = setInterval(() => {
      setRecordingSeconds((seconds) => seconds + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [status]);

  useEffect(() => {
    if (status !== "recording") return;
    // Filet de sécurité pour le verrou anti-partage de compte
    // (voir recording/start/route.ts) : signalé deux fois par des clients
    // réels (bloqués sur "enregistrement en cours sur un autre appareil"
    // alors qu'ils n'avaient qu'un seul appareil) — ni la fermeture d'onglet
    // (beforeunload/sendBeacon) ni le démontage React ne se déclenchent de
    // façon fiable sur mobile (appli mise en arrière-plan puis tuée par
    // l'OS, sans aucun évènement JS). Un battement de cœur régulier pendant
    // l'enregistrement permet de considérer le verrou obsolète après
    // quelques minutes SANS heartbeat reçu, peu importe la cause de l'arrêt.
    const HEARTBEAT_INTERVAL_MS = 60 * 1000;
    const sendHeartbeat = () => {
      fetch("/api/recording/heartbeat", { method: "POST" }).catch(() => {});
    };
    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [status]);

  useEffect(() => {
    if (status !== "recording") {
      queueMicrotask(() => setMicSilent(false));
      return;
    }
    // Si la reconnaissance vocale ne détecte plus aucune parole pendant un
    // long moment, le micro est probablement mal configuré (mauvaise entrée
    // sélectionnée, coupé...) — mieux vaut prévenir pendant le cours qu'à la
    // fin avec une fiche vide.
    const SILENCE_WARNING_MS = 45000;
    const interval = setInterval(() => {
      setMicSilent(Date.now() - lastActivityRef.current > SILENCE_WARNING_MS);
    }, 5000);
    return () => clearInterval(interval);
  }, [status]);

  useEffect(() => {
    return () => {
      // Si on quitte la page (navigation vers une autre page du site) pendant
      // un enregistrement, il faut bien tout arrêter et libérer le verrou
      // anti-partage de compte — sinon le compte reste "bloqué en
      // enregistrement" jusqu'à 6h alors que la personne n'enregistre plus.
      if (isRecordingRef.current) {
        isRecordingRef.current = false;
        try {
          recognitionRef.current?.stop();
        } catch {
          // Rien à faire si ça échoue, on quitte la page de toute façon.
        }
        fetch("/api/recording/stop", { method: "POST" }).catch(() => {});
      }
      stopWaveform();
      if (restartIntervalRef.current) clearInterval(restartIntervalRef.current);
      if (backupIntervalRef.current) clearInterval(backupIntervalRef.current);
    };
  }, []);

  useEffect(() => {
    // Quand l'onglet redevient actif après avoir été mis en arrière-plan
    // (changement d'onglet, d'application...), le navigateur a pu dégrader
    // la reconnaissance vocale pendant ce temps. On force un redémarrage
    // propre de la connexion pour repartir sur de bonnes bases.
    const handleVisibilityChange = () => {
      if (!document.hidden && isRecordingRef.current) {
        recognitionRef.current?.stop();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  // Appelé depuis la pop-up d'avertissement navigateur une fois confirmée :
  // relance exactement le même comportement qu'un clic direct sur Démarrer.
  const confirmChromeWarningAndStart = () => {
    setShowChromeModal(false);
    setShowStartTip(true);
    // Sur iPad, l'astuce se masque après 3 min pour ne pas gêner un long
    // cours ; sur Mac/Windows/Android elle reste affichée sans limite,
    // jusqu'à l'arrêt.
    if (isIPadRef.current) {
      chromeTipTimeoutRef.current = setTimeout(() => {
        setShowStartTip(false);
      }, 3 * 60 * 1000);
    }
    startRecording();
  };

  const startRecording = async () => {
    if (!recognitionRef.current) return;
    window.posthog?.capture("recording_started");
    setErrorMessage("");
    setIsQuotaError(false);

    // Empêche deux enregistrements simultanés sur le même compte (partage de
    // compte entre plusieurs personnes en même temps).
    try {
      const response = await fetch("/api/recording/start", { method: "POST" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setErrorMessage(
          data.error ?? "Impossible de démarrer l'enregistrement pour le moment.",
        );
        setStatus("error");
        return;
      }
    } catch {
      // Si la vérification échoue (souci réseau...), on laisse démarrer plutôt
      // que de bloquer l'utilisateur pour un problème indépendant.
    }

    finalTranscriptRef.current = "";
    latestTranscriptRef.current = "";
    pendingInterimRef.current = "";
    setLiveTranscript("");
    setNotes("");
    setCopied(false);
    lastActivityRef.current = Date.now();
    setMicSilent(false);
    networkErrorTimestampsRef.current = [];
    setNetworkUnstable(false);
    setRecoveredSession(null);
    window.localStorage.removeItem(BACKUP_STORAGE_KEY);
    recordingStartTimeRef.current = Date.now();
    isRecordingRef.current = true;
    setStatus("recording");
    try {
      recognitionRef.current.start();
    } catch {
      // Ignoré : si une instance précédente tourne encore, onend la relancera.
    }
    startWaveform();

    // Sur les très longues sessions, la reconnaissance vocale du navigateur a
    // tendance à se dégrader (moins précise, voire silencieuse) après environ
    // une heure. On force donc un redémarrage périodique de la connexion, ce
    // qui la garde fraîche sans perdre le texte déjà transcrit (accumulé à
    // part dans latestTranscriptRef).
    if (restartIntervalRef.current) clearInterval(restartIntervalRef.current);
    restartIntervalRef.current = setInterval(() => {
      if (isRecordingRef.current) recognitionRef.current?.stop();
    }, 100000);

    // Sauvegarde régulière du texte déjà transcrit dans le navigateur, pour
    // pouvoir le récupérer si l'onglet crashe ou se ferme avant la fin.
    if (backupIntervalRef.current) clearInterval(backupIntervalRef.current);
    backupIntervalRef.current = setInterval(() => {
      if (!isRecordingRef.current || !latestTranscriptRef.current.trim()) return;
      const backup: RecordingBackup = {
        transcript: latestTranscriptRef.current,
        startedAt: recordingStartTimeRef.current ?? Date.now(),
        savedAt: Date.now(),
      };
      try {
        window.localStorage.setItem(BACKUP_STORAGE_KEY, JSON.stringify(backup));
      } catch {
        // Stockage plein ou indisponible : pas grave, on retentera au prochain tick.
      }
    }, BACKUP_SAVE_INTERVAL_MS);
  };

  // Doit correspondre à DELAY_BETWEEN_CALLS_MS dans lib/fiche-generation.ts
  // (pause nécessaire entre deux appels Groq pour respecter sa limite de
  // débit par minute).
  const CHUNK_DELAY_MS = 60000;

  // Pilote la génération morceau par morceau depuis le navigateur quand le
  // serveur a répondu "needsChunking" (texte trop long pour un seul appel
  // Groq) : une fonction Vercel du plan gratuit est limitée à 60s, bien en
  // dessous des minutes nécessaires pour condenser plusieurs morceaux avec
  // une pause d'une minute entre chaque. Le navigateur n'a pas cette limite,
  // donc chaque étape est une requête HTTP séparée qu'il enchaîne lui-même.
  const runChunkedGeneration = async (
    chunks: string[],
    source: "transcript" | "document",
    requiresImportPlan: boolean,
    durationSeconds?: number,
  ): Promise<string> => {
    const condensedChunks: string[] = [];

    for (let i = 0; i < chunks.length; i++) {
      if (i > 0) {
        setChunkProgress(`Pause anti-surcharge avant la suite du cours (${i}/${chunks.length})...`);
        await new Promise((resolve) => setTimeout(resolve, CHUNK_DELAY_MS));
      }
      setChunkProgress(`Traitement du cours en cours (${i + 1}/${chunks.length})...`);

      const response = await fetch("/api/generate-notes/chunk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chunk: chunks[i], source }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "La génération a échoué.");
      }
      const data = await response.json();
      condensedChunks.push(data.condensed ?? "");
    }

    setChunkProgress("Dernière étape : assemblage de la fiche...");
    await new Promise((resolve) => setTimeout(resolve, CHUNK_DELAY_MS));

    const finalResponse = await fetch("/api/generate-notes/finalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ condensedChunks, source, requiresImportPlan, durationSeconds }),
    });

    setChunkProgress("");

    if (!finalResponse.ok) {
      const data = await finalResponse.json().catch(() => ({}));
      if (data.code === "quota_exceeded" || data.code === "plan_required") {
        setIsQuotaError(true);
      }
      throw new Error(data.error || "La génération a échoué.");
    }

    const finalData = await finalResponse.json();
    return finalData.notes;
  };

  const generateFiche = async (transcript: string, durationSeconds: number) => {
    setStatus("generating");
    setChunkProgress("");
    setIsQuotaError(false);

    // Filet de sécurité : sauvegarde côté serveur avant même de tenter la
    // génération, pour survivre à un échec Groq + fermeture d'onglet
    // au-delà des 12h de la sauvegarde locale au navigateur. Best-effort :
    // une erreur ici ne doit jamais empêcher la génération elle-même.
    fetch("/api/recording/pending-transcript", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transcript, durationSeconds }),
    }).catch(() => {});

    try {
      const response = await fetch("/api/generate-notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript, durationSeconds }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (data.code === "quota_exceeded") setIsQuotaError(true);
        throw new Error(data.error || "La génération a échoué.");
      }

      const data = await response.json();
      const finalNotes = data.needsChunking
        ? await runChunkedGeneration(
            data.chunks,
            data.source,
            data.requiresImportPlan,
            data.durationSeconds,
          )
        : data.notes;

      setNotes(finalNotes);
      setStatus("done");
      window.posthog?.capture("fiche_generated", { source: "transcription" });
      window.localStorage.removeItem(BACKUP_STORAGE_KEY);
      fetch("/api/recording/pending-transcript", { method: "DELETE" }).catch(() => {});
      fetchUsage();
    } catch (error) {
      setStatus("error");
      setErrorMessage(
        error instanceof Error ? error.message : "Une erreur est survenue.",
      );
    }
  };

  // Mur de paiement commun à tous les points d'entrée qui génèrent une
  // fiche à partir d'une transcription déjà enregistrée (arrêt normal,
  // récupération après crash/fermeture) : un compte gratuit est envoyé
  // directement vers les tarifs (aucun appel IA, donc aucun coût), plutôt
  // que d'atteindre l'API et se heurter au quota serveur (qui donnerait un
  // message de quota technique, pas un vrai mur de paiement).
  const generateFicheOrPaywall = (transcript: string, durationSeconds: number) => {
    if (usage?.plan === "free") {
      // Court passage par "generating" avant la redirection, pour garder le
      // petit effet d'espoir/suspense plutôt qu'un renvoi instantané.
      setStatus("generating");
      window.posthog?.capture("free_paywall_redirect", { source: "transcription" });
      setTimeout(() => {
        router.push("/pricing?from=transcription");
      }, 1500);
      return;
    }
    generateFiche(transcript, durationSeconds);
  };

  const importAudio = async (file: File) => {
    const source = file.type.startsWith("video/") ? "video" : "audio";
    window.posthog?.capture("import_attempted", { source });
    setStatus("generating");
    setChunkProgress("");
    setIsQuotaError(false);
    setNotes("");
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        router.push("/login");
        return;
      }

      const extension = file.name.includes(".") ? file.name.split(".").pop() : "audio";
      const path = `${user.id}/${crypto.randomUUID()}.${extension}`;

      const { error: uploadError } = await supabase.storage
        .from("audio-imports")
        .upload(path, file, { contentType: file.type || undefined });
      if (uploadError) {
        throw new Error("L'envoi du fichier audio a échoué.");
      }

      const response = await fetch("/api/import-audio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (data.code === "plan_required") setIsQuotaError(true);
        throw new Error(data.error || "L'import a échoué.");
      }

      const data = await response.json();
      const finalNotes = data.needsChunking
        ? await runChunkedGeneration(
            data.chunks,
            data.source,
            data.requiresImportPlan,
          )
        : data.notes;

      setNotes(finalNotes);
      setStatus("done");
      window.posthog?.capture("fiche_generated", { source });
      fetchUsage();
    } catch (error) {
      setStatus("error");
      setErrorMessage(
        error instanceof Error ? error.message : "Une erreur est survenue.",
      );
    }
  };

  const retryGeneration = () => {
    const transcript = latestTranscriptRef.current.trim();
    if (!transcript) {
      setErrorMessage("Aucune transcription à récupérer, relance un enregistrement.");
      return;
    }
    generateFiche(transcript, sessionDurationRef.current);
  };

  const importPdf = async (file: File) => {
    window.posthog?.capture("import_attempted", { source: "pdf" });
    setStatus("generating");
    setChunkProgress("");
    setIsQuotaError(false);
    setNotes("");
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        router.push("/login");
        return;
      }

      // Passe par le stockage plutôt que par le corps de la requête : les
      // fonctions Vercel limitent une requête directe à ~4,5 Mo, ce qui
      // plafonnait trop bas les PDF scannés (plusieurs pages photographiées
      // dépassent vite cette taille). Même technique que l'import audio.
      const path = `${user.id}/${crypto.randomUUID()}.pdf`;
      const { error: uploadError } = await supabase.storage
        .from("audio-imports")
        .upload(path, file, { contentType: "application/pdf" });
      if (uploadError) {
        throw new Error("L'envoi du PDF a échoué.");
      }

      const response = await fetch("/api/import-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (data.code === "plan_required") setIsQuotaError(true);
        throw new Error(data.error || "L'import a échoué.");
      }

      const data = await response.json();
      const finalNotes = data.needsChunking
        ? await runChunkedGeneration(
            data.chunks,
            data.source,
            data.requiresImportPlan,
          )
        : data.notes;

      setNotes(finalNotes);
      setStatus("done");
      window.posthog?.capture("fiche_generated", { source: "pdf" });
      fetchUsage();
    } catch (error) {
      setStatus("error");
      setErrorMessage(
        error instanceof Error ? error.message : "Une erreur est survenue.",
      );
    }
  };

  const importPhoto = async (file: File) => {
    window.posthog?.capture("import_attempted", { source: "photo" });
    setStatus("generating");
    setChunkProgress("");
    setIsQuotaError(false);
    setNotes("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch("/api/import-photo", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (data.code === "plan_required") setIsQuotaError(true);
        throw new Error(data.error || "L'import a échoué.");
      }

      const data = await response.json();
      const finalNotes = data.needsChunking
        ? await runChunkedGeneration(
            data.chunks,
            data.source,
            data.requiresImportPlan,
          )
        : data.notes;

      setNotes(finalNotes);
      setStatus("done");
      window.posthog?.capture("fiche_generated", { source: "photo" });
      fetchUsage();
    } catch (error) {
      setStatus("error");
      setErrorMessage(
        error instanceof Error ? error.message : "Une erreur est survenue.",
      );
    }
  };

  const stopRecording = async () => {
    if (!recognitionRef.current) return;
    window.posthog?.capture("recording_stopped");
    isRecordingRef.current = false;
    // Change l'état tout de suite (avant même d'attendre la finalisation
    // ci-dessous) : ça désactive le bouton immédiatement et évite un double
    // clic pendant le court instant où on attend la toute dernière phrase.
    setStatus("generating");
    setShowStartTip(false);
    if (chromeTipTimeoutRef.current) {
      clearTimeout(chromeTipTimeoutRef.current);
      chromeTipTimeoutRef.current = null;
    }
    if (restartIntervalRef.current) {
      clearInterval(restartIntervalRef.current);
      restartIntervalRef.current = null;
    }
    if (backupIntervalRef.current) {
      clearInterval(backupIntervalRef.current);
      backupIntervalRef.current = null;
    }
    // recognition.stop() est asynchrone : le navigateur finalise encore
    // quelques instants la toute dernière phrase en cours (le bout de
    // parole juste avant d'appuyer sur Stop) avant de déclencher "onend",
    // qui est le moment où ce texte est vraiment ajouté à la transcription
    // (voir plus haut). Lire latestTranscriptRef juste après stop(), sans
    // attendre, coupait systématiquement les derniers mots prononcés — on
    // attend donc ce signal (avec un filet de sécurité en cas de souci
    // navigateur) avant de considérer la transcription comme complète.
    recognitionRef.current.stop();
    await new Promise<void>((resolve) => {
      const fallback = setTimeout(resolve, 2000);
      recognitionStoppedResolveRef.current = () => {
        clearTimeout(fallback);
        resolve();
      };
    });
    stopWaveform();
    sessionDurationRef.current = recordingSeconds;
    fetch("/api/recording/stop", { method: "POST" }).catch(() => {});

    const transcript = latestTranscriptRef.current.trim();
    if (!transcript) {
      setStatus("error");
      setErrorMessage("Aucune parole n'a été détectée.");
      window.posthog?.capture("transcription_empty_result");
      window.localStorage.removeItem(BACKUP_STORAGE_KEY);
      return;
    }

    // Sauvegarde finale avec le texte complet (l'intervalle de sauvegarde
    // vient d'être arrêté, il peut donc manquer les toutes dernières
    // secondes) : si la génération échoue et que l'onglet est fermé avant
    // de réessayer, ce texte reste récupérable au prochain chargement.
    try {
      window.localStorage.setItem(
        BACKUP_STORAGE_KEY,
        JSON.stringify({
          transcript,
          startedAt: recordingStartTimeRef.current ?? Date.now(),
          savedAt: Date.now(),
        } satisfies RecordingBackup),
      );
    } catch {
      // Stockage plein ou indisponible : la fiche peut quand même être
      // générée tout de suite, seule la récupération après fermeture
      // d'onglet ne sera pas possible dans ce cas.
    }

    // Le mur de paiement n'arrive qu'ici, au moment de générer la fiche
    // (pas avant, pour laisser essayer la transcription gratuitement) : la
    // transcription reste sauvegardée (voir plus haut), donc rien n'est
    // perdu, et le bandeau de récupération sur /app la proposera après
    // qu'il ait choisi un forfait.
    generateFicheOrPaywall(transcript, sessionDurationRef.current);
  };

  // On génère un PDF via une page toute neuve, indépendante, déjà stylée en
  // clair dès sa création — plutôt que de faire basculer la page actuelle en
  // clair puis d'imprimer (ce qui dépend du support de "@media print" du
  // navigateur, peu fiable sur Safari iOS : le fond sombre restait visible).
  // Ici il n'y a rien à attendre ni à synchroniser, donc ça marche partout.
  const downloadPdf = () => {
    downloadFichePdf(notes, highlightMode, (message) => {
      setErrorMessage(message);
      setStatus("error");
    });
  };

  return (
    <div className="relative isolate flex min-h-screen flex-col items-center overflow-hidden bg-[#070a12] px-4 py-16">
      <div
        aria-hidden
        className="pointer-events-none fixed -right-32 -bottom-32 -z-10 h-[46rem] w-[46rem] rounded-full bg-[#2563eb]/35 blur-[150px]"
      />
      <div
        aria-hidden
        className="pointer-events-none fixed -top-32 -left-32 -z-10 h-[24rem] w-[24rem] rounded-full bg-[#38bdf8]/10 blur-[130px]"
      />

      <main className="mt-8 flex w-full max-w-4xl flex-col items-center gap-8">
        <div className="flex flex-col items-center gap-3 text-center">
          <h1 className="text-balance text-4xl font-bold tracking-tight text-[#e7ecf5] sm:text-5xl">
            Transforme tes
            <br />
            cours en{" "}
            <span className="relative inline-block">
              fiches de révision
              <svg
                viewBox="0 0 200 12"
                preserveAspectRatio="none"
                className="absolute -bottom-1 left-0 h-2.5 w-full text-[#38bdf8]"
              >
                <path
                  d="M2 8c40-6 120-6 196 0"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4"
                  strokeLinecap="round"
                  className="draw-underline"
                  pathLength={100}
                />
              </svg>
            </span>
          </h1>
          <p className="max-w-md text-xl text-[#8b97b0]">
            Démarre l&apos;enregistrement pendant le cours,
            <br />
            arrête-le à la fin : ta fiche est générée automatiquement.
          </p>

          {usage && usage.quotaSeconds === null && (
            <p className="mt-2 text-lg text-[#8b97b0]">
              Usage illimité — {formatDuration(usage.usedSeconds)} enregistrées ce mois-ci
            </p>
          )}

          {usage && typeof usage.quotaSeconds === "number" && usage.quotaSeconds > 0 && (
            <div className="mt-2 flex w-full max-w-xs flex-col gap-1.5">
              <div className="flex items-center justify-between text-sm text-[#8b97b0]">
                <span>
                  {formatDuration(usage.usedSeconds)} / {formatDuration(usage.quotaSeconds)}{" "}
                  ce mois-ci
                </span>
                {usage.usedSeconds / usage.quotaSeconds > 0.6 && (
                  <Link
                    href="/pricing"
                    className="font-medium text-[#38bdf8] transition-transform duration-150 hover:underline active:scale-95"
                  >
                    Passer au payant
                  </Link>
                )}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#232d45]">
                <div
                  className={`h-full rounded-full transition-all ${
                    usage.usedSeconds / usage.quotaSeconds > 0.85
                      ? "bg-red-500"
                      : usage.usedSeconds / usage.quotaSeconds > 0.6
                        ? "bg-amber-400"
                        : "bg-[#38bdf8]"
                  }`}
                  style={{
                    width: `${Math.min(100, (usage.usedSeconds / usage.quotaSeconds) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {!usageLoaded && status === "idle" && (
          <div className="flex w-full max-w-xl flex-col items-center gap-4 rounded-xl border border-[#232d45]/60 bg-[#0d1424]/30 px-8 py-14">
            <div className="h-14 w-14 animate-pulse rounded-full bg-[#1b2440]" />
            <div className="h-6 w-56 animate-pulse rounded bg-[#1b2440]" />
            <div className="h-4 w-72 animate-pulse rounded bg-[#1b2440]" />
          </div>
        )}

        {usageLoaded &&
          usage?.demoAvailable &&
          !onboardingDemoCompleted &&
          status === "idle" &&
          !skipDemo && (
          <>
            <Link
              href="/app/demo"
              className="flex w-full max-w-xl flex-col items-center gap-4 rounded-xl border border-[#2563eb]/40 bg-[#2563eb]/10 px-8 py-14 text-center transition-colors duration-150 hover:bg-[#2563eb]/15"
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#2563eb]/15 text-[#38bdf8]">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-7 w-7">
                  <path d="M13 2L4 14h6l-1 8 10-13h-6l0-7z" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <span className="text-2xl font-bold text-[#38bdf8]">
                Pas de cours sous la main pour l&apos;instant ?
              </span>
              <span className="max-w-sm text-base text-[#8b97b0]">
                Vois en 30 secondes ce que Memoflash fait, avec un exemple de cours →
              </span>
            </Link>
            <button
              onClick={() => setSkipDemo(true)}
              className="text-xl font-bold text-[#38bdf8] transition-colors hover:text-[#7dd3fc] hover:underline"
            >
              Ou commencer avec mon propre cours →
            </button>
          </>
        )}

        {recoveredSession && status === "idle" && (
          <div className="flex w-full flex-col items-center gap-3 rounded-lg border border-[#2563eb]/40 bg-[#2563eb]/10 p-4 text-center">
            <p className="text-sm text-[#e7ecf5]">
              Une session d&apos;enregistrement interrompue a été retrouvée
              (non terminée la dernière fois). Veux-tu récupérer ce texte et
              générer la fiche ?
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => {
                  const backup = recoveredSession;
                  const durationSeconds = Math.max(
                    0,
                    Math.round((backup.savedAt - backup.startedAt) / 1000),
                  );
                  sessionDurationRef.current = durationSeconds;
                  setRecoveredSession(null);
                  // On garde la sauvegarde : si cette tentative échoue aussi
                  // (pic de trafic) et que l'onglet est fermé, le texte reste
                  // récupérable. generateFiche l'efface lui-même en cas de succès.
                  generateFicheOrPaywall(backup.transcript, durationSeconds);
                }}
                className="rounded-full bg-[#2563eb] px-4 py-1.5 text-sm font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
              >
                Récupérer et générer la fiche
              </button>
              <button
                onClick={() => {
                  setRecoveredSession(null);
                  window.localStorage.removeItem(BACKUP_STORAGE_KEY);
                  fetch("/api/recording/pending-transcript", { method: "DELETE" }).catch(() => {});
                }}
                className="rounded-full border border-[#2a3552] px-4 py-1.5 text-sm font-medium text-[#c3cbdc] transition-colors transition-transform duration-150 hover:bg-[#1b2440] active:scale-95"
              >
                Ignorer
              </button>
            </div>
          </div>
        )}

        {usageLoaded &&
          !isSupported &&
          (!usage?.demoAvailable || onboardingDemoCompleted || skipDemo) && (
          <p className="rounded-lg border border-amber-900/50 bg-amber-950/50 px-4 py-3 text-sm text-amber-200 print:hidden">
            Ton navigateur ne supporte pas la reconnaissance vocale. Utilise
            Safari (Mac/iPhone) ou Google Chrome.
          </p>
        )}

        {usageLoaded &&
          isSupported &&
          (!usage?.demoAvailable || onboardingDemoCompleted || skipDemo) && (
          <div className="flex flex-col items-center gap-3">
            <button
              onClick={() => {
                if (status === "recording") {
                  stopRecording();
                } else if (needsChromeHint) {
                  // Bloque le démarrage tant que l'avertissement navigateur
                  // n'est pas confirmé (voir la pop-up plus bas).
                  setShowChromeModal(true);
                } else {
                  // Tout le monde peut transcrire gratuitement, même sans
                  // forfait : le mur de paiement n'arrive qu'au moment de
                  // générer la fiche (voir stopRecording), pas avant.
                  startRecording();
                }
              }}
              disabled={status === "generating"}
              className={`flex h-14 w-44 items-center justify-center gap-2 rounded-full text-base font-semibold text-white shadow-sm transition-transform transition-colors duration-150 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 ${
                status === "recording"
                  ? "bg-red-600 hover:bg-red-700"
                  : "bg-[#2563eb] hover:bg-[#1d4ed8]"
              }`}
            >
              {status === "recording" ? (
                <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5">
                  <rect x="6" y="6" width="12" height="12" rx="2" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4">
                  <path d="M12 14a3 3 0 003-3V6a3 3 0 10-6 0v5a3 3 0 003 3z" />
                  <path d="M19 11a1 1 0 10-2 0 5 5 0 01-10 0 1 1 0 10-2 0 7 7 0 006 6.93V20H9a1 1 0 100 2h6a1 1 0 100-2h-2v-2.07A7 7 0 0019 11z" />
                </svg>
              )}
              {status === "recording"
                ? "Arrêter"
                : status === "generating"
                  ? "Génération..."
                  : "Démarrer"}
            </button>
            {status === "idle" && needsChromeHint && (
              <p className="tip-pulse flex items-center gap-1.5 rounded-md border border-amber-900/50 bg-amber-950/50 px-3 py-2 text-sm font-medium text-amber-200">
                <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="currentColor">
                  <circle cx="12" cy="12" r="4" />
                  <path
                    fillRule="evenodd"
                    clipRule="evenodd"
                    d="M12 2a10 10 0 100 20 10 10 0 000-20zm0 2a8 8 0 016.93 4H12a4 4 0 00-3.46 2L5.07 6.34A7.96 7.96 0 0112 4zM4 12c0-1.17.28-2.27.78-3.25l3.47 6.01A4 4 0 0012 16l-3.46 5.98A8 8 0 014 12zm8 8a7.96 7.96 0 01-2.78-.5l3.47-6.01A4 4 0 0016 10h4.22A8 8 0 0112 20z"
                  />
                </svg>
                Nous te conseillons Google Chrome pour une meilleure
                transcription
              </p>
            )}
            {status === "idle" && showAltBrowserTip && (
              <p className="text-xs text-[#6b7690]">
                Si la transcription rencontre des problèmes, essaie{" "}
                <span className="text-[#38bdf8]">
                  un autre navigateur
                </span>
                .
              </p>
            )}
            {(status === "idle" || status === "done") && (
              <div className="flex flex-wrap items-start justify-center gap-4">
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept="application/pdf"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    if (file.size > 20 * 1024 * 1024) {
                      setStatus("error");
                      setErrorMessage("Ce PDF est trop lourd (20 Mo maximum).");
                      return;
                    }
                    if (usage && hasImportAccess(usage.plan)) {
                      importPdf(file);
                      return;
                    }
                    // Par défaut (accès non confirmé, y compris le temps que
                    // /api/usage réponde) : comme pour la transcription,
                    // aucun appel serveur/IA, redirection directe vers les
                    // tarifs.
                    window.posthog?.capture("free_paywall_redirect", { source: "pdf" });
                    setStatus("generating");
                    setTimeout(() => {
                      router.push("/pricing?from=pdf");
                    }, 1500);
                  }}
                />
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    if (file.size > 4 * 1024 * 1024) {
                      setStatus("error");
                      setErrorMessage("Cette photo est trop lourde (4 Mo maximum).");
                      return;
                    }
                    if (usage && hasImportAccess(usage.plan)) {
                      importPhoto(file);
                      return;
                    }
                    window.posthog?.capture("free_paywall_redirect", { source: "photo" });
                    setStatus("generating");
                    setTimeout(() => {
                      router.push("/pricing?from=photo");
                    }, 1500);
                  }}
                />
                <ImportMenu
                  icon={
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
                      <path d="M14 3v4a1 1 0 001 1h4" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M6 21h12a1 1 0 001-1V7l-5-5H6a1 1 0 00-1 1v17a1 1 0 001 1z" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  }
                  label="Importer un PDF"
                  badge={
                    usage && !hasImportAccess(usage.plan) ? (
                      <span className="rounded-full bg-[#2a3552] px-2 py-0.5 text-xs font-semibold text-[#8b97b0]">
                        Pro / À vie
                      </span>
                    ) : undefined
                  }
                  isOpen={openImportMenu === "pdf"}
                  onToggle={() => setOpenImportMenu((menu) => (menu === "pdf" ? null : "pdf"))}
                  onClose={() => setOpenImportMenu(null)}
                  options={[
                    {
                      label: "Fichier",
                      onClick: () => {
                        setOpenImportMenu(null);
                        pdfInputRef.current?.click();
                      },
                    },
                    {
                      label: "Photo",
                      onClick: () => {
                        setOpenImportMenu(null);
                        photoInputRef.current?.click();
                      },
                    },
                  ]}
                />

                <input
                  ref={audioInputRef}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    if (file.size > 25 * 1024 * 1024) {
                      setStatus("error");
                      setErrorMessage("Ce fichier audio est trop lourd (25 Mo maximum).");
                      return;
                    }
                    if (usage && hasImportAccess(usage.plan)) {
                      importAudio(file);
                      return;
                    }
                    // Par défaut (accès non confirmé, y compris le temps que
                    // /api/usage réponde) : comme pour la transcription,
                    // aucun appel serveur/IA, redirection directe vers les
                    // tarifs.
                    window.posthog?.capture("free_paywall_redirect", { source: "audio" });
                    setStatus("generating");
                    setTimeout(() => {
                      router.push("/pricing?from=audio");
                    }, 1500);
                  }}
                />
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/mp4"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    if (file.type !== "video/mp4") {
                      setStatus("error");
                      setErrorMessage(
                        "Seules les vidéos au format MP4 sont acceptées pour le moment (le format .mov de l'iPhone n'est pas encore pris en charge).",
                      );
                      return;
                    }
                    if (file.size > 25 * 1024 * 1024) {
                      setStatus("error");
                      setErrorMessage("Cette vidéo est trop lourde (25 Mo maximum).");
                      return;
                    }
                    if (usage && hasImportAccess(usage.plan)) {
                      // Même pipeline que l'audio : Groq Whisper accepte un
                      // fichier vidéo .mp4 directement, aucune extraction
                      // audio séparée n'est nécessaire côté serveur.
                      importAudio(file);
                      return;
                    }
                    window.posthog?.capture("free_paywall_redirect", { source: "video" });
                    setStatus("generating");
                    setTimeout(() => {
                      router.push("/pricing?from=video");
                    }, 1500);
                  }}
                />
                <ImportMenu
                  icon={
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
                      <path d="M12 14a3 3 0 003-3V6a3 3 0 10-6 0v5a3 3 0 003 3z" />
                      <path d="M19 11a1 1 0 10-2 0 5 5 0 01-10 0 1 1 0 10-2 0 7 7 0 006 6.93V20H9a1 1 0 100 2h6a1 1 0 100-2h-2v-2.07A7 7 0 0019 11z" />
                    </svg>
                  }
                  label="Importer un audio"
                  badge={
                    usage && !hasImportAccess(usage.plan) ? (
                      <span className="rounded-full bg-[#2a3552] px-2 py-0.5 text-xs font-semibold text-[#8b97b0]">
                        Pro / À vie
                      </span>
                    ) : undefined
                  }
                  isOpen={openImportMenu === "audio"}
                  onToggle={() => setOpenImportMenu((menu) => (menu === "audio" ? null : "audio"))}
                  onClose={() => setOpenImportMenu(null)}
                  options={[
                    {
                      label: "Fichier",
                      onClick: () => {
                        setOpenImportMenu(null);
                        audioInputRef.current?.click();
                      },
                    },
                    {
                      label: "Galerie",
                      onClick: () => {
                        setOpenImportMenu(null);
                        videoInputRef.current?.click();
                      },
                    },
                  ]}
                />
              </div>
            )}
            {status === "generating" && (
              <div className="flex flex-col items-center gap-1.5">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[#38bdf8]" />
                  <span className="font-mono text-sm text-[#8b97b0]">
                    {Math.floor(elapsedSeconds / 60)
                      .toString()
                      .padStart(2, "0")}
                    :{(elapsedSeconds % 60).toString().padStart(2, "0")}
                  </span>
                </div>
                <p className="max-w-xs text-center text-xs text-[#8b97b0]">
                  {chunkProgress ||
                    "Pour un cours long, ça peut prendre plusieurs minutes (limite du service gratuit) — ne ferme pas cette page, même si ça semble ne rien faire."}
                </p>
              </div>
            )}
            {status === "recording" && (
              <div className="flex flex-col items-center gap-1.5">
                <div className="flex h-8 items-end gap-1">
                  {Array.from({ length: BAR_COUNT }).map((_, i) => (
                    <div
                      key={i}
                      ref={(el) => {
                        barRefs.current[i] = el;
                      }}
                      className="w-1.5 rounded-full bg-[#38bdf8] transition-[height] duration-75"
                      style={{ height: "15%" }}
                    />
                  ))}
                </div>
                <span className="font-mono text-sm text-[#8b97b0]">
                  {Math.floor(recordingSeconds / 60)
                    .toString()
                    .padStart(2, "0")}
                  :{(recordingSeconds % 60).toString().padStart(2, "0")}
                </span>
                <p className="max-w-xs text-center text-xs text-amber-300/80">
                  Reste sur cet onglet pendant l&apos;enregistrement (ne
                  change pas d&apos;onglet ni d&apos;application), sinon le
                  navigateur peut perdre des mots.
                </p>
                {showStartTip && (
                  <p className="tip-pulse max-w-xs rounded-md border border-amber-900/50 bg-amber-950/50 px-3 py-2 text-center text-sm font-medium text-amber-200">
                    Nous te conseillons{" "}
                    <strong className="font-bold">Google Chrome</strong> pour
                    une meilleure transcription.
                  </p>
                )}
                {micSilent && (
                  <p className="max-w-xs rounded-md border border-red-900/50 bg-red-950/50 px-3 py-2 text-center text-xs text-red-200">
                    Aucune voix détectée depuis un moment — vérifie que le
                    micro est bien autorisé et qu&apos;il capte le bon son.
                  </p>
                )}
                {networkUnstable && (
                  <p className="max-w-xs rounded-md border border-red-900/50 bg-red-950/50 px-3 py-2 text-center text-xs text-red-200">
                    Connexion internet instable détectée — passe en 4G/5G si
                    possible, la transcription peut perdre des mots.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        <div className="w-full max-w-2xl print:hidden">
          <LogosMarquee size="compact" />
        </div>

        {status === "recording" && (
          <div className="w-full border-t border-[#232d45] pt-4 print:hidden">
            <p className="mb-2 text-sm font-medium text-[#8b97b0]">
              Transcription en direct
            </p>
            <p className="text-[#e7ecf5]">{liveTranscript || "En écoute..."}</p>
          </div>
        )}

        {status === "error" && (
          <div className="flex w-full flex-col items-center gap-3 rounded-lg border border-red-900/50 bg-red-950/50 px-4 py-3 text-sm text-red-200 print:hidden">
            <p>{errorMessage}</p>
            {isQuotaError ? (
              <Link
                href="/pricing"
                className="rounded-full bg-red-600 px-4 py-1.5 text-sm font-medium text-white transition-colors transition-transform duration-150 hover:bg-red-500 active:scale-95"
              >
                Voir les tarifs
              </Link>
            ) : (
              // latestTranscriptRef est lu volontairement pendant le rendu, pas
              // par oubli : sa valeur est déjà à jour de façon synchrone au
              // moment où ce bloc s'affiche (après un arrêt d'enregistrement ou
              // un clic sur "Réessayer", tous deux avant le prochain rendu), donc
              // aucun décalage possible. Le refléter via un state introduirait un
              // vrai risque de retard d'un rendu sur le chemin le plus sensible
              // de l'app (régénérer ce state à chaque onresult, plusieurs fois
              // par seconde pendant tout l'enregistrement, pour un bouton qui ne
              // s'affiche qu'en cas d'erreur) sans bénéfice réel.
              // eslint-disable-next-line react-hooks/refs
              latestTranscriptRef.current.trim() && (
                <button
                  onClick={retryGeneration}
                  className="rounded-full bg-red-600 px-4 py-1.5 text-sm font-medium text-white transition-colors transition-transform duration-150 hover:bg-red-500 active:scale-95"
                >
                  Réessayer la génération
                </button>
              )
            )}
          </div>
        )}

        {status === "done" && (
          <div className="fiche-enter w-full rounded-lg border border-[#232d45] bg-[#0d1424]/60 p-5 shadow-sm backdrop-blur-sm">
            <div className="mb-5 flex flex-col gap-3 border-b border-[#232d45] px-2 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[#8b97b0] uppercase">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-3.5 w-3.5 shrink-0 text-[#38bdf8]">
                  <path d="M12 20h9" strokeLinecap="round" />
                  <path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Ta fiche de cours
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-full border border-[#2a3552] p-0.5 text-xs font-medium">
                  <button
                    onClick={() => setHighlightMode(false)}
                    className={`rounded-full px-3 py-1 transition-colors transition-transform duration-150 active:scale-95 ${
                      !highlightMode
                        ? "bg-[#2563eb] text-white"
                        : "text-[#8b97b0] hover:text-[#e7ecf5]"
                    }`}
                  >
                    Sobre
                  </button>
                  <button
                    onClick={() => setHighlightMode(true)}
                    className={`rounded-full px-3 py-1 transition-colors transition-transform duration-150 active:scale-95 ${
                      highlightMode
                        ? "bg-[#2563eb] text-white"
                        : "text-[#8b97b0] hover:text-[#e7ecf5]"
                    }`}
                  >
                    Surligné
                  </button>
                </div>
                <button
                  onClick={async () => {
                    const html = await marked.parse(notes);
                    await navigator.clipboard.write([
                      new ClipboardItem({
                        "text/html": new Blob([html], { type: "text/html" }),
                        "text/plain": new Blob([notes], { type: "text/plain" }),
                      }),
                    ]);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }}
                  className="rounded-full border border-[#2a3552] px-3 py-1.5 text-xs font-medium text-[#c3cbdc] transition-colors transition-transform duration-150 hover:bg-[#1b2440] active:scale-95 sm:px-4 sm:text-sm"
                >
                  {copied ? "Copié !" : "Copier la fiche"}
                </button>
                <button
                  onClick={downloadPdf}
                  className="rounded-full border border-[#2a3552] px-3 py-1.5 text-xs font-medium text-[#c3cbdc] transition-colors transition-transform duration-150 hover:bg-[#1b2440] active:scale-95 sm:px-4 sm:text-sm"
                >
                  Télécharger en PDF
                </button>
              </div>
            </div>
            <div className="px-2">
              <FicheContent notes={notes} highlightMode={highlightMode} />
            </div>
          </div>
        )}
      </main>

      {showChromeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b1120]/70 px-4">
          <div className="w-full max-w-md rounded-lg border border-amber-900/50 bg-[#141b2e] p-8 text-center shadow-lg">
            <p className="mb-4 text-xl font-extrabold tracking-wide text-red-500 uppercase">
              Attention
            </p>
            <p className="mb-6 text-base font-medium text-amber-200">
              Si la transcription rencontre des problèmes, nous te conseillons
              Google Chrome pour une meilleure transcription.
            </p>
            <button
              onClick={confirmChromeWarningAndStart}
              className="rounded-full bg-[#2563eb] px-6 py-3 text-base font-semibold text-white transition-colors transition-transform duration-150 hover:bg-[#1d4ed8] active:scale-95"
            >
              Continuer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
