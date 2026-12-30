import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isSupabaseConfigured, supabase } from "./lib/supabase";
import { getSignedImageUrl, getGameImagePath } from "./lib/storageImages";
import "./card-beauty-tournament.css";
import { BottomNavigation, NavigationPageHeader, MoreHub, PlayHub, CardsHub, SpecialFindHub } from "./MainNavigation.jsx";
const GeneralTeaser = lazy(() => import("./GeneralTeaser.jsx"));

const MAINTENANCE_BYPASS_USER_ID = "f4c47a5b-349e-4940-bbcd-46be89a89a27";
const DASHBOARD_REQUEST_TIMEOUT_MS = 12_000;

function withDashboardRequestTimeout(request) {
  if (
    typeof AbortSignal === "undefined"
    || typeof AbortSignal.timeout !== "function"
  ) {
    return request;
  }

  return request.abortSignal(AbortSignal.timeout(DASHBOARD_REQUEST_TIMEOUT_MS));
}

const CollectiblesPage = lazy(() => import("./CollectiblesPage.jsx"));
const CardCatalogAdmin = lazy(() => import("./CardCatalogAdmin.jsx"));
const PersonalCardCatalog = lazy(() => import("./PersonalCardCatalog.jsx"));
const CardPreviewCatalog = lazy(() => import("./CardPreviewCatalog.jsx"));
const CardBeautyTournament = lazy(() => import("./CardBeautyTournament.jsx"));
const Bacheca = lazy(() => import("./Bacheca.jsx"));
const ChallengePage = lazy(() => import("./ChallengePage.jsx"));
const BingoPage = lazy(() => import("./BingoPage.jsx"));
const MovieCorner = lazy(() => import("./MovieCorner.jsx"));
const TopoloniLibrary = lazy(() => import("./TopoloniLibrary.jsx"));
function lazyWithChunkRecovery(importer, pageKey) {
  const retryKey = "nostratopus:chunk-retry:" + pageKey;
  return lazy(() => importer()
    .then(module => {
      try { window.sessionStorage.removeItem(retryKey); } catch {}
      const currentUrl = new URL(window.location.href);
      if (currentUrl.searchParams.has("nt_refresh")) {
        currentUrl.searchParams.delete("nt_refresh");
        window.history.replaceState(window.history.state, "", currentUrl.toString());
      }
      return module;
    })
    .catch(error => {
      const message = String(error?.message || error || "");
      const isChunkLoadFailure = /failed to fetch dynamically imported module|importing a module script failed|loading chunk [\w-]+ failed|unable to preload css/i.test(message);
      if (!isChunkLoadFailure || typeof window === "undefined") throw error;

      const refreshUrl = new URL(window.location.href);
      let alreadyRetried = refreshUrl.searchParams.has("nt_refresh");
      try { alreadyRetried = alreadyRetried || window.sessionStorage.getItem(retryKey) === "1"; } catch {}
      if (alreadyRetried) {
        try { window.sessionStorage.removeItem(retryKey); } catch {}
        throw error;
      }

      try { window.sessionStorage.setItem(retryKey, "1"); } catch {}
      refreshUrl.searchParams.set("tab", pageKey);
      refreshUrl.searchParams.set("nt_refresh", String(Date.now()));
      window.location.replace(refreshUrl.toString());
      return new Promise(() => {});
    }));
}

const TopoloniGoatPage = lazyWithChunkRecovery(() => import("./TopoloniGoatPage.jsx"), "topoloni-goat");
const LoungeChat = lazy(() => import("./LoungeChat.jsx"));
const JumanJiPage = lazy(() => import("./JumanJiPage.jsx"));
const CrosswordPage = lazy(() => import("./CrosswordPage.jsx"));
const SupabaseUsageMonitor = lazy(() => import("./SupabaseUsageMonitor.jsx"));

const GENERAL_IS_COMING_AT = new Date("2027-01-06T00:00:00+01:00").getTime();

const canAccessTopoloniGoat = profile => Boolean(
  profile && (
    profile.role === "admin"
    || profile.username?.trim().toLowerCase() === "vullex"
    || profile.id === "364ae128-f579-4f35-a247-8f41942b54db"
    || profile.id === "915dc47e-7137-46ba-9b61-a0fed20802cc"
  )
);

function GeneralsComingPage() {
  const [remainingMs, setRemainingMs] = useState(() => Math.max(0, GENERAL_IS_COMING_AT - Date.now()));

  useEffect(() => {
    const updateCountdown = () => setRemainingMs(Math.max(0, GENERAL_IS_COMING_AT - Date.now()));
    updateCountdown();
    const intervalId = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  const totalSeconds = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const seconds = totalSeconds % 60;

  return (
    <section className="nt-generals-page" aria-label="THE GENERAL IS COMING">
      <div className="nt-generals-grain" aria-hidden="true" />
      <div className="nt-generals-scanlines" aria-hidden="true" />
      <div className="nt-generals-content">
        <p className="nt-generals-overline"><span /> TRASMISSIONE INTERCETTATA <span /></p>
        <div className="nt-generals-sigil" aria-hidden="true">☠</div>
        <p className="nt-generals-warning">IL GENERALE STA ARRIVANDO.</p>
        <h1><span className="nt-generals-the-general">THE GENERAL</span><span>IS COMING</span></h1>
        <p className="nt-generals-copy">Il conto alla rovescia è iniziato. Non ci sarà un secondo avvertimento.</p>
        <div className="nt-generals-countdown" role="timer" aria-live="off" aria-label={days + " giorni, " + hours + " ore, " + seconds + " secondi"}>
          <div className="nt-generals-unit nt-generals-days"><strong>{String(days).padStart(2, "0")}</strong><span>GIORNI</span></div>
          <div className="nt-generals-separator" aria-hidden="true">:</div>
          <div className="nt-generals-unit"><strong>{String(hours).padStart(2, "0")}</strong><span>ORE</span></div>
          <div className="nt-generals-separator" aria-hidden="true">:</div>
          <div className="nt-generals-unit"><strong>{String(seconds).padStart(2, "0")}</strong><span>SECONDI</span></div>
        </div>
        <p className="nt-generals-date">06 · 01 · 2027 — 00:00</p>
        {remainingMs === 0 && <p className="nt-generals-reached">IL MOMENTO È ARRIVATO.</p>}
        <div className="nt-generals-footer"><span>SEGNALE N° 0006</span><span>NON DISTOGLIERE LO SGUARDO</span></div>
      </div>
    </section>
  );
}

function PageLoadingFallback() {
  return (
    <div className="loading-panel" role="status">
      <span className="loading-spinner" />
      Sto aprendo la schermata…
    </div>
  );
}

const emptyQuestion = {
  title: "",
  description: "",
  question_type: "choice",
  options: "",
  points_correct: 1,
  closes_at: "",
  published: true
};

function formatDate(value) {
  if (!value) return "Nessuna scadenza";
  return new Date(value).toLocaleString("it-IT", {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

function getBetRewardMultiplier(submittedAt, referenceTime = Date.now()) {
  const submittedTime = new Date(submittedAt).getTime();
  if (!Number.isFinite(submittedTime)) return 2;
  const elapsedDays = Math.max(0, Math.floor((referenceTime - submittedTime) / 86400000));
  const completePeriods = Math.min(12, Math.floor(elapsedDays / 30));
  return 2 + completePeriods * 0.5;
}

function isTokyoRoomNotification(notification) {
  return notification?.reference_type === "challenge"
    && String(notification?.title || "").toUpperCase().startsWith("TOKYO:")
    && Boolean(notification?.reference_id);
}

function getAbilityNameFromNotification(body = "") {
  return ["Sbugbata Tecnofolle", "Sbugbata finale", "Smarmellata", "Macumba", "Stalking", "Trollata", "Cacca ad orologeria", "Scaccolata"]
    .find((name) => body.includes(name)) || "EFFETTO MISTERIOSO";
}

function getWheelSegments(slices = []) {
  if (!slices.length) return [];
  const point = (radius, angle) => ({
    x: 200 + radius * Math.cos(angle * Math.PI / 180),
    y: 200 + radius * Math.sin(angle * Math.PI / 180)
  });
  const totalWeight = slices.reduce((sum, slice) => sum + Math.max(0, Number(slice.weight) || 0), 0);
  const fallbackSweep = 360 / slices.length;
  const wheelLabels = {
    plus_10: ["+10 PT"],
    plus_20: ["+20 PT"],
    plus_30: ["+30 PT"],
    plus_40: ["+40 PT"],
    plus_50: ["+50 PT"],
    minus_5: ["-5 PT"],
    minus_10: ["-10 PT"],
    minus_15: ["-15 PT"],
    gift_tool_to_player: ["REGALA", "STRUMENTO"],
    rare_tool: ["STRUMENTO", "RARO"],
    free_pack: ["BUSTINA", "GRATIS"],
    soffocotto: ["SOFFOCOTTO"],
    omega_card: ["CARTA", "OMEGA"]
  };
  let accumulatedSweep = 0;
  return slices.map((slice, index) => {
    const weight = Math.max(0, Number(slice.weight) || 0);
    const sweep = totalWeight > 0 ? (weight / totalWeight) * 360 : fallbackSweep;
    const startAngle = -90 + accumulatedSweep;
    const endAngle = startAngle + sweep;
    const start = point(185, startAngle);
    const end = point(185, endAngle);
    const middle = point(128, startAngle + sweep / 2);
    const largeArc = sweep > 180 ? 1 : 0;
    const path = `M 200 200 L ${start.x} ${start.y} A 185 185 0 ${largeArc} 1 ${end.x} ${end.y} Z`;
    const startOffset = accumulatedSweep + sweep / 2;
    accumulatedSweep += sweep;
    return {
      ...slice,
      index,
      path,
      middle,
      sweep,
      startOffset,
      probabilityPercent: totalWeight > 0 ? (weight / totalWeight) * 100 : 0,
      displayLines: sweep >= 11 ? (wheelLabels[slice.key] || [slice.label]) : []
    };
  });
}

function formatWheelProbability(value) {
  return `${Number(value || 0).toLocaleString("it-IT", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3
  })}%`;
}

function getWheelRotationTarget(currentRotation, segments, selectedIndex) {
  const selected = segments[selectedIndex];
  if (!selected) return currentRotation + 360 * 6;
  const offset = selected.startOffset ?? segments
    .slice(0, selectedIndex)
    .reduce((sum, item) => sum + item.sweep, 0) + selected.sweep / 2;
  const currentModulo = ((currentRotation % 360) + 360) % 360;
  const delta = (360 - ((currentModulo + offset) % 360)) % 360;
  return currentRotation + 360 * 6 + delta;
}

function base64UrlToUint8Array(value) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index);
  return output;
}

async function getSupabaseFunctionErrorMessage(error, fallback) {
  const context = error?.context;
  if (context && typeof context.json === "function") {
    try {
      const response = typeof context.clone === "function" ? context.clone() : context;
      const payload = await response.json();
      if (typeof payload?.error === "string" && payload.error.trim()) return payload.error;
      if (typeof payload?.message === "string" && payload.message.trim()) return payload.message;
    } catch { /* use the SDK error below */ }
  }
  return error?.message || fallback;
}

function App() {
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [maintenanceEnded, setMaintenanceEnded] = useState(false);
  const [profile, setProfile] = useState(null);
  const [tab, setTab] = useState("home");

  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState([]);
  const [pendingActivities, setPendingActivities] = useState({
    pending_predictions_count: 0,
    pending_bets_count: 0,
    pending_prediction_reviews_count: 0
  });
  const [pendingActivitiesLoaded, setPendingActivitiesLoaded] = useState(false);
  const [predictionDataLoaded, setPredictionDataLoaded] = useState(false);
  const [predictionDataLoading, setPredictionDataLoading] = useState(false);
  const [bettingDataLoaded, setBettingDataLoaded] = useState(false);
  const [bettingDataLoading, setBettingDataLoading] = useState(false);
  const pendingActivitiesRequestRef = useRef(null);
  const predictionDataRequestRef = useRef(null);
  const bettingDataRequestRef = useRef(null);
  const [archiveEntries, setArchiveEntries] = useState([]);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [leaderboard, setLeaderboard] = useState([]);
  const [enemyBotProfiles, setEnemyBotProfiles] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [specialFindLeaderboard, setSpecialFindLeaderboard] = useState([]);
  const [latestSpecialFind, setLatestSpecialFind] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [authMode, setAuthMode] = useState("login");
  const [auth, setAuth] = useState({ username: "", email: "", password: "" });
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const [passwordRecoveryComplete, setPasswordRecoveryComplete] = useState(false);
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryPasswordConfirm, setRecoveryPasswordConfirm] = useState("");
  const [questionForm, setQuestionForm] = useState(emptyQuestion);
  const [bonusForm, setBonusForm] = useState({ user_id: "", points: 1, note: "" });
  const [bettingQuestions, setBettingQuestions] = useState([]);
  const [betEntries, setBetEntries] = useState([]);
  const [adminReviewData, setAdminReviewData] = useState({
    questions: [], answers: [], solutions: [], bets: [], entries: []
  });
  const [adminReviewLoading, setAdminReviewLoading] = useState(false);
  const [adminReviewBusy, setAdminReviewBusy] = useState(false);
  const [adminPredictionResults, setAdminPredictionResults] = useState({});
  const [adminPredictionPoints, setAdminPredictionPoints] = useState({});
  const [adminBetDrafts, setAdminBetDrafts] = useState({});
  const [auraBalance, setAuraBalance] = useState(0);
  const [betTransactions, setBetTransactions] = useState([]);
  const [betDrafts, setBetDrafts] = useState({});
  const [bettingForm, setBettingForm] = useState({
    title: "", description: "", question_type: "choice", options: "", closes_at: ""
  });
  const [abilityCatalog, setAbilityCatalog] = useState([]);
  const [abilityEconomy, setAbilityEconomy] = useState(null);
  const [userAbilities, setUserAbilities] = useState([]);
  const [smarmellataTargets, setSmarmellataTargets] = useState([]);
  const [abilityTargets, setAbilityTargets] = useState({});
  const [stalkingResults, setStalkingResults] = useState(null);
  const [prepTimeResults, setPrepTimeResults] = useState(null);
  const [massimoBoldiResults, setMassimoBoldiResults] = useState(null);
  const [scooterResults, setScooterResults] = useState(null);
  const [wheelEvent, setWheelEvent] = useState(null);
  const [wheelDataLoading, setWheelDataLoading] = useState(false);
  const [wheelSpins, setWheelSpins] = useState([]);
  const [wheelDailyStatus, setWheelDailyStatus] = useState(null);
  const [wheelGiftRecipient, setWheelGiftRecipient] = useState("");
  const [wheelGiftBusy, setWheelGiftBusy] = useState(false);
  const [wheelPlayers, setWheelPlayers] = useState([]);
  const [wheelTitleDraft, setWheelTitleDraft] = useState("Ruota a tema");
  const [wheelThemeDraft, setWheelThemeDraft] = useState("Natale");
  const [wheelRotation, setWheelRotation] = useState(0);
  const [wheelSpinning, setWheelSpinning] = useState(false);
  const [wheelLastSpin, setWheelLastSpin] = useState(null);
  const [wheelBusy, setWheelBusy] = useState(false);
  const wheelSpinBusyRef = useRef(false);
  const [notice, setNotice] = useState("");
  const [notifications, setNotifications] = useState([]);
  const [notificationToast, setNotificationToast] = useState(null);
  const [challengeInitialMode, setChallengeInitialMode] = useState("solo");
  const [tokyoTargetGameId, setTokyoTargetGameId] = useState("");
  const clearTokyoInvite = useCallback(() => {
    setTokyoTargetGameId("");
    setChallengeInitialMode("solo");
  }, []);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState("");
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const pushPermissionState = typeof window !== "undefined" && "Notification" in window
    ? window.Notification.permission
    : "unsupported";
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [generalTeaserOpen, setGeneralTeaserOpen] = useState(false);
  const [generalTeaserPreview, setGeneralTeaserPreview] = useState(false);
  const [generalTeaserAdminStatus, setGeneralTeaserAdminStatus] = useState({ enabled: false, viewer_count: 0, updated_at: null });
  const [generalTeaserAdminLoading, setGeneralTeaserAdminLoading] = useState(false);
  const [generalTeaserAdminBusy, setGeneralTeaserAdminBusy] = useState(false);
  const [generalTeaserAdminError, setGeneralTeaserAdminError] = useState("");
  const [encryptedPackDownloadRows, setEncryptedPackDownloadRows] = useState([]);
  const [encryptedPackGrantUserId, setEncryptedPackGrantUserId] = useState("");
  const [encryptedPackAdminLoading, setEncryptedPackAdminLoading] = useState(false);
  const [encryptedPackGrantBusy, setEncryptedPackGrantBusy] = useState(false);
  const [encryptedPackAdminError, setEncryptedPackAdminError] = useState("");
  const generalTeaserClaimAttemptedRef = useRef(new Set());


  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedTab = params.get("tab");
    if (["home", "predictions", "bets", "challenges", "store", "lab", "ranking", "archive", "wheel", "bingo", "cards", "collection", "beauty-tournament", "bacheca", "watch", "topoloni", "jumanji", "crosswords", "topoloni-goat", "admin", "preview", "play", "card-hub", "more", "circolo", "special"].includes(requestedTab)) {
      setTab(requestedTab);
    }

    const requestedMode = params.get("mode");
    const requestedRoom = params.get("room") || "";
    if (requestedRoom) setChallengeInitialMode("tokyo");
    else if (["tokyo", "uno", "risk"].includes(requestedMode)) setChallengeInitialMode(requestedMode);
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedRoom)) {
      setTokyoTargetGameId(requestedRoom);
    }
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [tab]);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register(import.meta.env.BASE_URL + "sw.js?v=20261229-pwa-fast-v2", {
        scope: import.meta.env.BASE_URL,
        updateViaCache: "none"
      }).catch((error) => console.error("Service worker NostraTopus non registrato:", error));
    }
  }, []);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      setAuthReady(true);
      return;
    }
    let active = true;
    supabase.auth.getSession()
      .then(({ data, error }) => {
        if (error) console.warn("Sessione non disponibile durante l'avvio:", error);
        if (!active) return;
        setSession(data?.session || null);
        setAuthReady(true);
      })
      .catch((error) => {
        console.warn("Impossibile verificare la sessione:", error);
        if (active) {
          setSession(null);
          setAuthReady(true);
        }
      });
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === "PASSWORD_RECOVERY") {
        setPasswordRecoveryMode(true);
        setPasswordRecoveryComplete(false);
        setRecoveryPassword("");
        setRecoveryPasswordConfirm("");
        setNotice("");
      }
      setSession(nextSession);
      setAuthReady(true);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!supabase) {
      setMaintenanceEnded(true);
      return undefined;
    }

    let active = true;
    const checkMaintenanceAccess = async () => {
      try {
        const { data, error } = await supabase.rpc("nostratopus_access_allowed");
        if (error) throw error;
        if (active) setMaintenanceEnded(data === true);
      } catch (error) {
        console.warn("Impossibile verificare lo stato della manutenzione:", error);
        // Fail closed: during a maintenance-check outage, non-admin users stay blocked.
        if (active) setMaintenanceEnded(false);
      }
    };

    void checkMaintenanceAccess();
    const intervalId = window.setInterval(checkMaintenanceAccess, 30_000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    const maintenanceBlocked = !maintenanceEnded
      && session?.user?.id !== MAINTENANCE_BYPASS_USER_ID;
    if (!session?.user?.id || !supabase || maintenanceBlocked) {
      setProfile(null);
      setQuestions([]);
      setAnswers([]);
      setPendingActivities({ pending_predictions_count: 0, pending_bets_count: 0, pending_prediction_reviews_count: 0 });
      setPendingActivitiesLoaded(false);
      setPredictionDataLoaded(false);
      setPredictionDataLoading(false);
      setBettingDataLoaded(false);
      setBettingDataLoading(false);
      pendingActivitiesRequestRef.current = null;
      predictionDataRequestRef.current = null;
      bettingDataRequestRef.current = null;
      setArchiveEntries([]);
      setArchiveLoading(false);
      setLeaderboard([]);
      setEnemyBotProfiles([]);
      setProfiles([]);
      setSpecialFindLeaderboard([]);
      setLatestSpecialFind(null);
      setBettingQuestions([]);
      setBetEntries([]);
      setAuraBalance(0);
      setBetTransactions([]);
      setAbilityCatalog([]);
      setAbilityEconomy(null);
      setUserAbilities([]);
      setSmarmellataTargets([]);
      setStalkingResults(null);
      setPrepTimeResults(null);
      setMassimoBoldiResults(null);
      setScooterResults(null);
      setWheelEvent(null);
      setWheelDataLoading(false);
      setWheelSpins([]);
      setWheelDailyStatus(null);
      setWheelGiftRecipient("");
      setWheelPlayers([]);
      setWheelLastSpin(null);
      setNotifications([]);
      setNotificationsOpen(false);
      setVapidPublicKey("");
      setPushSubscribed(false);
      setLoading(false);
      return;
    }
    loadData(false, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id, maintenanceEnded]);


  // Claim the one-time launch film only after the server confirms maintenance has ended.
  // The database insert is idempotent and is the source of truth across devices.
  useEffect(() => {
    const userId = session?.user?.id;
    if (
      !maintenanceEnded
      || !userId
      || !supabase
      || profile?.id !== userId
      || profile?.role === "admin"
      || generalTeaserClaimAttemptedRef.current.has(userId)
    ) return;

    generalTeaserClaimAttemptedRef.current.add(userId);
    supabase.rpc("nostratopus_claim_launch_teaser")
      .then(({ data, error }) => {
        if (error) {
          console.warn("Impossibile verificare il teaser del Generale:", error);
          return;
        }
        if (data?.show === true) setGeneralTeaserOpen(true);
      })
      .catch((error) => console.warn("Errore nel claim del teaser:", error));
  }, [maintenanceEnded, session?.user?.id, profile?.id, profile?.role]);

  // The admin preview and campaign switch are backed by admin-only RPCs.
  useEffect(() => {
    if (tab !== "admin" || profile?.role !== "admin" || !supabase) return undefined;
    let active = true;
    setEncryptedPackAdminLoading(true);
    setEncryptedPackAdminError("");
    supabase.rpc("nostratopus_admin_get_encrypted_card_pack_downloads")
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setEncryptedPackAdminError(error.message || "Impossibile leggere i download del pacchetto cifrato.");
          return;
        }
        const rows = Array.isArray(data) ? data : [];
        setEncryptedPackDownloadRows(rows);
        setEncryptedPackGrantUserId((current) => current || rows[0]?.user_id || "");
      })
      .catch((error) => {
        if (active) setEncryptedPackAdminError(error?.message || "Errore durante il caricamento dei download.");
      })
      .finally(() => {
        if (active) setEncryptedPackAdminLoading(false);
      });
    return () => { active = false; };
  }, [tab, profile?.role]);

  useEffect(() => {
    if (tab !== "admin" || profile?.role !== "admin" || !supabase) return undefined;
    let active = true;
    setGeneralTeaserAdminLoading(true);
    setGeneralTeaserAdminError("");
    supabase.rpc("nostratopus_admin_get_launch_teaser_status")
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setGeneralTeaserAdminError(error.message || "Impossibile leggere lo stato della campagna.");
          return;
        }
        setGeneralTeaserAdminStatus(data || { enabled: false, viewer_count: 0, updated_at: null });
      })
      .catch((error) => {
        if (active) setGeneralTeaserAdminError(error?.message || "Errore durante il caricamento della campagna.");
      })
      .finally(() => {
        if (active) setGeneralTeaserAdminLoading(false);
      });
    return () => { active = false; };
  }, [tab, profile?.role]);

  useEffect(() => {
    // Do not interpret the temporary null profile as a denial while auth,
    // the maintenance gate, or the user's profile lookup is still resolving.
    const profileReady = authReady
      && Boolean(session?.user?.id)
      && maintenanceEnded
      && !loading
      && profile?.id === session?.user?.id;

    if (profileReady && tab === "topoloni-goat" && !canAccessTopoloniGoat(profile)) {
      setTab("home");
    }
  }, [
    authReady,
    session?.user?.id,
    maintenanceEnded,
    loading,
    profile?.id,
    profile?.username,
    tab
  ]);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || !supabase || (!maintenanceEnded && userId !== MAINTENANCE_BYPASS_USER_ID) || tab !== "special") return undefined;

    let cancelled = false;
    const loadSpecialFindData = async () => {
      const [leaderboardRes, latestRes] = await Promise.all([
        supabase
          .from("special_find_leaderboard")
          .select("username,total_found,last_found_at")
          .order("total_found", { ascending: false })
          .order("last_found_at", { ascending: false, nullsFirst: false }),
        supabase
          .from("latest_special_find")
          .select("username,card_name,storage_path,found_at")
          .eq("singleton", true)
          .maybeSingle()
      ]);

      if (cancelled) return;
      if (leaderboardRes.error || latestRes.error) {
        console.warn(
          "Classifica Special non disponibile:",
          leaderboardRes.error || latestRes.error
        );
        return;
      }

      const latestFind = latestRes.data || null;
      let latestImageUrl = "";
      if (latestFind?.storage_path) {
        try {
          const q4Path = getGameImagePath(latestFind.storage_path, "q4");
          latestImageUrl = await getSignedImageUrl(q4Path, { accessScope: "private" });
        } catch (error) {
          console.warn("Immagine dell'ultima Special non disponibile:", error);
        }
      }

      if (cancelled) return;
      setSpecialFindLeaderboard(leaderboardRes.data || []);
      setLatestSpecialFind(latestFind ? { ...latestFind, imageUrl: latestImageUrl } : null);
    };

    loadSpecialFindData();
    return () => {
      cancelled = true;
    };
  }, [session?.user?.id, tab, maintenanceEnded]);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || !supabase || (!maintenanceEnded && userId !== MAINTENANCE_BYPASS_USER_ID)) return undefined;

    const channel = supabase
      .channel("user-notifications-" + userId)
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "user_notifications",
        filter: "user_id=eq." + userId
      }, (payload) => {
        const item = payload.new;
        setNotifications((current) =>
          current.some((notification) => notification.id === item.id)
            ? current
            : [item, ...current].slice(0, 40)
        );
        if (isTokyoRoomNotification(item)) {
          setNotificationToast(item);
        } else {
          setNotice(item.title + ": " + item.body);
        }
      })
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "user_notifications",
        filter: "user_id=eq." + userId
      }, (payload) => {
        const item = payload.new;
        setNotifications((current) => current.map((notification) =>
          notification.id === item.id ? { ...notification, ...item } : notification
        ));
        setNotificationToast((current) =>
          current?.id === item.id ? { ...current, ...item } : current
        );
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [session?.user?.id, maintenanceEnded]);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || !supabase || (!maintenanceEnded && userId !== MAINTENANCE_BYPASS_USER_ID) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      setPushSubscribed(false);
      return undefined;
    }

    let cancelled = false;
    (async () => {
      try {
        const registration = await navigator.serviceWorker.register(
          import.meta.env.BASE_URL + "sw.js?v=20261229-pwa-fast-v2",
          { scope: import.meta.env.BASE_URL, updateViaCache: "none" }
        );
        const subscription = await registration.pushManager.getSubscription();
        if (!subscription) {
          if (!cancelled) setPushSubscribed(false);
          return;
        }
        const { data, error } = await supabase.functions.invoke("nostratopus-push", {
          body: { action: "status", endpoint: subscription.endpoint }
        });
        if (error) throw error;
        if (!cancelled) setPushSubscribed(Boolean(data?.subscribed));
      } catch (error) {
        console.warn("Stato delle notifiche push non disponibile:", error);
        if (!cancelled) setPushSubscribed(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [session?.user?.id, maintenanceEnded]);

  async function loadData(quiet = false, includeExtended = true) {
    if (!quiet) {
      setLoading(true);
      setNotice("");
    }
    const userId = session?.user?.id;
    if (!userId || !supabase) {
      if (!quiet) setLoading(false);
      return;
    }

    try {
      // Identity is the only prerequisite for showing the signed-in app shell.
      let userProfile = profile?.id === userId ? profile : null;
      if (!userProfile) {
        const profileRes = await withDashboardRequestTimeout(
          supabase.from("profiles").select("*").eq("id", userId).maybeSingle()
        );
        if (profileRes.error) throw profileRes.error;
        userProfile = profileRes.data;
        setProfile(userProfile);
      }

      // Release the UI before loading dashboard data. The first batch contains
      // only values used immediately on Home; all other sections are deferred.
      if (!quiet) setLoading(false);

      const loadParticipationData = includeExtended && tab === "predictions";
      const loadBettingData = includeExtended && tab === "bets";

      const coreRequests = [
        withDashboardRequestTimeout(
          supabase.from("leaderboard").select("*")
            .order("total_points", { ascending: false })
            .order("username", { ascending: true })
            .order("user_id", { ascending: true })
        ),
        withDashboardRequestTimeout(
          supabase.from("bet_wallets").select("balance").eq("user_id", userId).maybeSingle()
        ),
        withDashboardRequestTimeout(supabase.rpc("get_my_pending_activities"))
      ];
      const coreResults = await Promise.allSettled(coreRequests);
      const readCore = (index, label) => {
        const result = coreResults[index];
        if (result.status !== "fulfilled" || result.value?.error) {
          console.warn(
            "Dato iniziale dashboard non disponibile:",
            label,
            result.status === "rejected" ? result.reason : result.value?.error
          );
          return undefined;
        }
        return result.value?.data;
      };

      const leaderboardData = readCore(0, "classifica");
      const walletData = readCore(1, "portafoglio");
      const pendingActivitiesData = readCore(2, "attività disponibili");
      if (leaderboardData !== undefined) setLeaderboard(leaderboardData || []);
      if (walletData !== undefined) setAuraBalance(walletData?.balance ?? 0);
      if (pendingActivitiesData !== undefined && pendingActivitiesData) {
        setPendingActivities({
          pending_predictions_count: Number(pendingActivitiesData.pending_predictions_count || 0),
          pending_bets_count: Number(pendingActivitiesData.pending_bets_count || 0),
          pending_prediction_reviews_count: Number(pendingActivitiesData.pending_prediction_reviews_count || 0)
        });
        setPendingActivitiesLoaded(true);
      } else {
        setPendingActivitiesLoaded(false);
      }

      // Give the browser a paint/interaction window before issuing secondary
      // reads (notifications, bot ranking, admin data and optional sections).
      await new Promise((resolve) => {
        if (typeof window.requestIdleCallback === "function") {
          window.requestIdleCallback(() => resolve(), { timeout: 1500 });
        } else {
          window.setTimeout(resolve, 300);
        }
      });
      if (session?.user?.id !== userId) return;

      const secondaryRequests = [
        loadParticipationData
          ? withDashboardRequestTimeout(
              supabase.from("questions").select("*").order("created_at", { ascending: false })
            )
          : Promise.resolve({ data: [], error: null }),
        loadParticipationData
          ? withDashboardRequestTimeout(
              supabase.from("answers").select("*").eq("user_id", userId)
            )
          : Promise.resolve({ data: [], error: null }),
        loadBettingData
          ? withDashboardRequestTimeout(
              supabase.from("betting_questions").select("*").order("created_at", { ascending: false })
            )
          : Promise.resolve({ data: [], error: null }),
        loadBettingData
          ? withDashboardRequestTimeout(
              supabase.from("betting_entries").select("*").eq("user_id", userId)
                .order("submitted_at", { ascending: false })
            )
          : Promise.resolve({ data: [], error: null }),
        loadBettingData
          ? withDashboardRequestTimeout(
              supabase.from("bet_transactions").select("*").eq("user_id", userId)
                .order("created_at", { ascending: false }).limit(30)
            )
          : Promise.resolve({ data: [], error: null }),
        includeExtended
          ? withDashboardRequestTimeout(
              supabase.from("user_abilities").select("*").eq("user_id", userId)
                .neq("status", "used").order("purchased_at", { ascending: false })
            )
          : Promise.resolve({ data: [], error: null }),
        withDashboardRequestTimeout(
          supabase.from("user_notifications").select("*").eq("user_id", userId)
            .order("created_at", { ascending: false }).limit(40)
        ),
        withDashboardRequestTimeout(
          supabase.from("notification_settings").select("vapid_public_key").eq("id", 1).maybeSingle()
        ),
        userProfile?.role === "admin"
          ? withDashboardRequestTimeout(
              supabase.from("profiles").select("id,username").order("username")
            )
          : Promise.resolve({ data: [], error: null }),
        withDashboardRequestTimeout(
          supabase.from("enemy_bot_profiles")
            .select("id,bot_code,display_name,total_points,status,personality,avatar_key,initial_points")
            .eq("status", "active")
            .order("total_points", { ascending: false })
            .order("display_name", { ascending: true })
        )
      ];

      const results = await Promise.allSettled(secondaryRequests);
      const failedSections = [];
      const readData = (index, label) => {
        const result = results[index];
        if (result.status !== "fulfilled" || result.value?.error) {
          failedSections.push(label);
          console.warn(
            "Sezione dashboard non disponibile:",
            label,
            result.status === "rejected" ? result.reason : result.value?.error
          );
          return undefined;
        }
        return result.value?.data;
      };

      const questionsData = readData(0, "pronostici");
      const answersData = readData(1, "risposte");
      const betsData = readData(2, "scommesse");
      const betEntriesData = readData(3, "schedine");
      const transactionsData = readData(4, "movimenti Aura");
      const abilitiesData = readData(5, "abilità");
      const notificationsData = readData(6, "notifiche");
      const pushConfigData = readData(7, "notifiche push");
      const peopleData = readData(8, "utenti amministrabili");
      const enemyBotProfilesData = readData(9, "classifica bot");

      if (questionsData !== undefined) setQuestions(questionsData || []);
      if (answersData !== undefined) setAnswers(answersData || []);
      setPredictionDataLoaded(loadParticipationData);
      setPredictionDataLoading(false);
      setBettingDataLoaded(loadBettingData);
      setBettingDataLoading(false);
      if (betsData !== undefined) setBettingQuestions(betsData || []);
      if (betEntriesData !== undefined) setBetEntries(betEntriesData || []);
      if (transactionsData !== undefined) setBetTransactions(transactionsData || []);
      if (abilitiesData !== undefined) setUserAbilities(abilitiesData || []);
      if (notificationsData !== undefined) setNotifications(notificationsData || []);
      if (pushConfigData !== undefined) setVapidPublicKey(pushConfigData?.vapid_public_key || "");
      if (enemyBotProfilesData !== undefined) setEnemyBotProfiles(enemyBotProfilesData || []);
      if (userProfile?.role === "admin" && peopleData !== undefined) {
        setProfiles(peopleData || []);
      } else if (userProfile?.role !== "admin") {
        setProfiles([]);
      }

      if (failedSections.length && !quiet) {
        setNotice("Connessione lenta: alcune sezioni non sono disponibili al momento. Il profilo e i permessi restano attivi.");
      }
    } catch (error) {
      console.warn("Caricamento del profilo NostraTopus non riuscito:", error);
      const message = error?.name === "TimeoutError"
        ? "Connessione lenta: non è stato possibile recuperare il profilo. Riprova tra poco."
        : (error.message || "Errore durante il caricamento del profilo.");
      setNotice(message);
    } finally {
      if (!quiet) setLoading(false);
    }
  }

  async function refreshPendingActivities() {
    const userId = session?.user?.id;
    if (!userId || !supabase) return null;
    if (pendingActivitiesRequestRef.current) return pendingActivitiesRequestRef.current;
    let request;
    request = (async () => {
      const { data, error } = await withDashboardRequestTimeout(supabase.rpc("get_my_pending_activities"));
      if (error) throw error;
      const next = {
        pending_predictions_count: Number(data?.pending_predictions_count || 0),
        pending_bets_count: Number(data?.pending_bets_count || 0),
        pending_prediction_reviews_count: Number(data?.pending_prediction_reviews_count || 0)
      };
      setPendingActivities(next);
      setPendingActivitiesLoaded(true);
      return next;
    })();
    pendingActivitiesRequestRef.current = request;
    try {
      return await request;
    } catch (error) {
      setPendingActivitiesLoaded(false);
      throw error;
    } finally {
      if (pendingActivitiesRequestRef.current === request) pendingActivitiesRequestRef.current = null;
    }
  }

  async function loadPredictionData(force = false) {
    if (!session?.user?.id || !supabase) return;
    if (!force && predictionDataLoaded) return;
    if (predictionDataRequestRef.current) return predictionDataRequestRef.current;
    setPredictionDataLoading(true);
    let request;
    request = (async () => {
      const [questionsRes, answersRes] = await Promise.all([
        withDashboardRequestTimeout(supabase.from("questions").select("*").order("created_at", { ascending: false })),
        withDashboardRequestTimeout(supabase.from("answers").select("*").eq("user_id", session.user.id))
      ]);
      if (questionsRes.error) throw questionsRes.error;
      if (answersRes.error) throw answersRes.error;
      setQuestions(questionsRes.data || []);
      setAnswers(answersRes.data || []);
      setPredictionDataLoaded(true);
      return true;
    })();
    predictionDataRequestRef.current = request;
    try {
      return await request;
    } catch (error) {
      setNotice(error.message || "Non è stato possibile caricare i pronostici.");
      throw error;
    } finally {
      setPredictionDataLoading(false);
      if (predictionDataRequestRef.current === request) predictionDataRequestRef.current = null;
    }
  }

  async function loadBettingData(force = false) {
    if (!session?.user?.id || !supabase) return;
    if (!force && bettingDataLoaded) return;
    if (bettingDataRequestRef.current) return bettingDataRequestRef.current;
    setBettingDataLoading(true);
    let request;
    request = (async () => {
      const userId = session.user.id;
      const [betsRes, entriesRes, transactionsRes, walletRes] = await Promise.all([
        withDashboardRequestTimeout(supabase.from("betting_questions").select("*").order("created_at", { ascending: false })),
        withDashboardRequestTimeout(supabase.from("betting_entries").select("*").eq("user_id", userId).order("submitted_at", { ascending: false })),
        withDashboardRequestTimeout(supabase.from("bet_transactions").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(30)),
        withDashboardRequestTimeout(supabase.from("bet_wallets").select("balance").eq("user_id", userId).maybeSingle())
      ]);
      if (betsRes.error) throw betsRes.error;
      if (entriesRes.error) throw entriesRes.error;
      if (transactionsRes.error) throw transactionsRes.error;
      if (walletRes.error) throw walletRes.error;
      setBettingQuestions(betsRes.data || []);
      setBetEntries(entriesRes.data || []);
      setBetTransactions(transactionsRes.data || []);
      setAuraBalance(walletRes.data?.balance ?? 0);
      setBettingDataLoaded(true);
      return true;
    })();
    bettingDataRequestRef.current = request;
    try {
      return await request;
    } catch (error) {
      setNotice(error.message || "Non è stato possibile caricare le scommesse.");
      throw error;
    } finally {
      setBettingDataLoading(false);
      if (bettingDataRequestRef.current === request) bettingDataRequestRef.current = null;
    }
  }

  useEffect(() => {
    if (!session?.user?.id || profile?.id !== session.user.id || !supabase) return undefined;
    if (["more", "play"].includes(tab)) {
      refreshPendingActivities().catch((error) => console.warn("Attività disponibili non aggiornate:", error));
      return undefined;
    }
    if (!["predictions", "bets"].includes(tab)) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const activity = await refreshPendingActivities();
        if (cancelled) return;
        const isAdmin = profile?.role === "admin";
        if (tab === "predictions") {
          if (!isAdmin && Number(activity?.pending_predictions_count || 0) <= 0) {
            setTab("home");
            setNotice("Non ci sono pronostici disponibili da completare. La sezione si riattiverà quando arriveranno nuove previsioni.");
            return;
          }
          await loadPredictionData();
        } else {
          if (!isAdmin && Number(activity?.pending_bets_count || 0) <= 0) {
            setTab("home");
            setNotice("Al momento non hai scommesse aperte su cui puntare. La sezione si riattiverà con una nuova proposta.");
            return;
          }
          await loadBettingData();
        }
      } catch (error) {
        if (!cancelled) {
          setTab("home");
          setNotice(error.message || "Non è stato possibile verificare le attività disponibili.");
        }
      }
    })();
    return () => { cancelled = true; };
  }, [tab, session?.user?.id, profile?.id, profile?.role]);

  useEffect(() => {
    if (!session?.user?.id || !supabase) return undefined;
    const refreshOnFocus = () => {
      if (document.visibilityState === "visible") {
        refreshPendingActivities().catch((error) => console.warn("Attività disponibili non aggiornate:", error));
      }
    };
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [session?.user?.id]);

  const refreshDashboardData = useCallback(async () => {
    const userId = session?.user?.id;
    if (!userId || !supabase) return;

    try {
      const { data, error } = await withDashboardRequestTimeout(
        supabase.from("bet_wallets").select("balance").eq("user_id", userId).maybeSingle()
      );
      if (error) throw error;
      setAuraBalance(data?.balance ?? 0);
    } catch (error) {
      console.warn("Saldo Aura non aggiornato:", error);
    }
  }, [session?.user?.id]);
  const handleCollectiblesWalletUpdate = useCallback((walletBalance) => {
    const nextBalance = Number(walletBalance);
    if (Number.isFinite(nextBalance)) setAuraBalance(nextBalance);
  }, []);

  async function loadArchiveData() {
    setArchiveLoading(true);
    try {
      const { data, error } = await supabase
        .from("completed_prediction_archive")
        .select("*")
        .order("context")
        .order("question_title")
        .order("username");
      if (error) throw error;
      setArchiveEntries(data || []);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile caricare l'archivio.");
    } finally {
      setArchiveLoading(false);
    }
  }

  async function loadWheelData(quiet = false) {
    if (!session?.user?.id) return;
    if (!quiet) setWheelDataLoading(true);
    try {
      const [eventRes, playersRes, statusRes] = await Promise.all([
        supabase.from("wheel_events").select("*").eq("status", "active").maybeSingle(),
        supabase.from("profiles").select("id,username").order("username"),
        supabase.rpc("get_wheel_daily_status")
      ]);
      for (const result of [eventRes, playersRes, statusRes]) {
        if (result.error) throw result.error;
      }
      setWheelEvent(eventRes.data || null);
      setWheelPlayers(playersRes.data || []);
      setWheelDailyStatus(statusRes.data || null);
      if (statusRes.data?.points_balance != null) {
        setAuraBalance(Number(statusRes.data.points_balance));
      }

      if (eventRes.data?.id) {
        const spinRows = [];
        const spinPageSize = 900;
        for (let offset = 0; ; offset += spinPageSize) {
          const { data: spinPage, error: spinError } = await supabase
            .from("wheel_spins")
            .select("*")
            .eq("event_id", eventRes.data.id)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(offset, offset + spinPageSize - 1);
          if (spinError) throw spinError;
          spinRows.push(...(spinPage || []));
          if (!spinPage || spinPage.length < spinPageSize) break;
        }
        setWheelSpins(spinRows);
        setWheelLastSpin(spinRows
          .filter((spin) => spin.user_id === session.user.id)
          .slice(-1)[0] || null);
      } else {
        setWheelSpins([]);
        setWheelLastSpin(null);
      }
    } catch (error) {
      setNotice(error.message || "Non è stato possibile caricare la Ruota.");
    } finally {
      if (!quiet) setWheelDataLoading(false);
    }
  }

  async function loadLabData() {
    try {
      const [storeRes, targetsRes] = await Promise.all([
        supabase.rpc("get_ability_store"),
        supabase.rpc("get_smarmellata_targets")
      ]);
      if (storeRes.error) throw storeRes.error;
      if (targetsRes.error) throw targetsRes.error;
      setAbilityCatalog(storeRes.data?.items || []);
      setAbilityEconomy(storeRes.data || null);
      const walletBalance = Number(storeRes.data?.wallet_balance);
      if (Number.isFinite(walletBalance)) setAuraBalance(walletBalance);
      setSmarmellataTargets(targetsRes.data || []);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile caricare il Laboratorio.");
    }
  }

  async function loadAdminSettlementData(quiet = false) {
    if (profile?.role !== "admin" || !session?.user?.id) return;
    if (!quiet) setAdminReviewLoading(true);
    try {
      const [questionsRes, answersRes, solutionsRes, betsRes, entriesRes] = await Promise.all([
        supabase.from("questions")
          .select("id,title,description,question_type,options,points_correct,published,closes_at,created_at")
          .eq("published", true)
          .order("created_at", { ascending: false }),
        supabase.from("answers")
          .select("id,question_id,user_id,answer_choice,answer_text,awarded_points,graded_at,submitted_at")
          .is("graded_at", null)
          .order("submitted_at", { ascending: true }),
        supabase.from("question_solutions").select("question_id,correct_answer"),
        supabase.from("betting_questions")
          .select("id,title,description,question_type,options,closes_at,status,created_at")
          .eq("status", "open")
          .order("created_at", { ascending: false }),
        supabase.from("betting_entries")
          .select("id,bet_id,user_id,answer_choice,answer_text,stake,is_winner,voided,payout,submitted_at,reward_multiplier")
          .order("submitted_at", { ascending: true })
      ]);

      for (const result of [questionsRes, answersRes, solutionsRes, betsRes, entriesRes]) {
        if (result.error) throw result.error;
      }

      setAdminReviewData({
        questions: questionsRes.data || [],
        answers: answersRes.data || [],
        solutions: solutionsRes.data || [],
        bets: betsRes.data || [],
        entries: entriesRes.data || []
      });
    } catch (error) {
      setNotice(error.message || "Non è stato possibile caricare le previsioni e le scommesse da chiudere.");
    } finally {
      if (!quiet) setAdminReviewLoading(false);
    }
  }

  useEffect(() => {
    if (tab !== "admin" || profile?.role !== "admin" || (!maintenanceEnded && session?.user?.id !== MAINTENANCE_BYPASS_USER_ID)) return;
    loadAdminSettlementData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, profile?.role, session?.user?.id, maintenanceEnded]);

  useEffect(() => {
    if (tab !== "store" || !session?.user?.id || (!maintenanceEnded && session.user.id !== MAINTENANCE_BYPASS_USER_ID)) return undefined;

    let cancelled = false;
    const refreshStorePrices = async () => {
      const { data, error } = await supabase.rpc("get_ability_store");
      if (!cancelled && !error && data) {
        setAbilityCatalog(data.items || []);
        setAbilityEconomy(data);
        const walletBalance = Number(data.wallet_balance);
        if (Number.isFinite(walletBalance)) setAuraBalance(walletBalance);
      }
    };

    refreshStorePrices();
    const intervalId = window.setInterval(refreshStorePrices, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [tab, session?.user?.id, maintenanceEnded]);

  useEffect(() => {
    if (tab !== "wheel" || !session?.user?.id || (!maintenanceEnded && session.user.id !== MAINTENANCE_BYPASS_USER_ID)) return;
    loadWheelData();
    refreshAbilityStore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, session?.user?.id, maintenanceEnded]);

  useEffect(() => {
    if (tab !== "lab" || !session?.user?.id || (!maintenanceEnded && session.user.id !== MAINTENANCE_BYPASS_USER_ID)) return;
    loadLabData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, session?.user?.id, maintenanceEnded]);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || !supabase || (!maintenanceEnded && userId !== MAINTENANCE_BYPASS_USER_ID) || tab !== "bets") return undefined;

    let cancelled = false;
    (async () => {
      const [betsRes, entriesRes, transactionsRes] = await Promise.all([
        withDashboardRequestTimeout(supabase.from("betting_questions").select("*").order("created_at", { ascending: false })),
        withDashboardRequestTimeout(supabase.from("betting_entries").select("*").eq("user_id", userId).order("submitted_at", { ascending: false })),
        withDashboardRequestTimeout(supabase.from("bet_transactions").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(30))
      ]);
      for (const result of [betsRes, entriesRes, transactionsRes]) {
        if (result.error) throw result.error;
      }
      if (cancelled) return;
      setBettingQuestions(betsRes.data || []);
      setBetEntries(entriesRes.data || []);
      setBetTransactions(transactionsRes.data || []);
    })().catch((error) => {
      if (!cancelled) setNotice(error.message || "Non è stato possibile caricare le scommesse.");
    });

    return () => {
      cancelled = true;
    };
  }, [tab, session?.user?.id, maintenanceEnded]);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || !supabase || (!maintenanceEnded && userId !== MAINTENANCE_BYPASS_USER_ID) || (tab !== "store" && tab !== "lab")) return undefined;

    let cancelled = false;
    (async () => {
      const { data, error } = await withDashboardRequestTimeout(
        supabase.from("user_abilities").select("*").eq("user_id", userId).neq("status", "used").order("purchased_at", { ascending: false })
      );
      if (error) throw error;
      if (!cancelled) setUserAbilities(data || []);
    })().catch((error) => {
      if (!cancelled) setNotice(error.message || "Non è stato possibile caricare il Laboratorio.");
    });

    return () => {
      cancelled = true;
    };
  }, [tab, session?.user?.id, maintenanceEnded]);

  useEffect(() => {
    if (tab !== "archive" || !session?.user?.id || (!maintenanceEnded && session.user.id !== MAINTENANCE_BYPASS_USER_ID)) return;
    loadArchiveData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, session?.user?.id, maintenanceEnded]);

  async function handleAuth(event) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      if (authMode === "recover") {
        const redirectTo = window.location.origin + window.location.pathname;
        const { error } = await supabase.auth.resetPasswordForEmail(auth.email.trim(), {
          redirectTo
        });
        if (error) throw error;
        setNotice("Se l'indirizzo è associato a un account NostraTopus, riceverai un'email con il link per reimpostare la password. Controlla anche la cartella spam.");
      } else if (authMode === "signup") {
        const { error } = await supabase.auth.signUp({
          email: auth.email,
          password: auth.password,
          options: {
            data: { username: auth.username.trim() },
            emailRedirectTo: window.location.origin + window.location.pathname
          }
        });
        if (error) throw error;
        setNotice("Registrazione completata. Controlla la tua email per confermare l'account, se richiesto, poi accedi.");
        setAuthMode("login");
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: auth.email,
          password: auth.password
        });
        if (error) throw error;
      }
    } catch (error) {
      setNotice(error.message || (authMode === "recover"
        ? "Non è stato possibile inviare l'email di recupero."
        : "Accesso non riuscito."));
    } finally {
      setBusy(false);
    }
  }

  async function handlePasswordRecovery(event) {
    event.preventDefault();
    setNotice("");

    if (recoveryPassword.length < 6) {
      setNotice("La nuova password deve contenere almeno 6 caratteri.");
      return;
    }
    if (recoveryPassword !== recoveryPasswordConfirm) {
      setNotice("Le due password non coincidono.");
      return;
    }

    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: recoveryPassword });
      if (error) throw error;
      setRecoveryPassword("");
      setRecoveryPasswordConfirm("");
      setPasswordRecoveryComplete(true);
      setNotice("");
    } catch (error) {
      setNotice(error.message || "Non è stato possibile aggiornare la password. Richiedi un nuovo link di recupero.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    await supabase.auth.signOut();
    setTab("home");
  }

  async function markNotificationRead(notification) {
    try {
      if (!notification.read_at) {
        const readAt = new Date().toISOString();
        const { error } = await supabase
          .from("user_notifications")
          .update({ read_at: readAt })
          .eq("id", notification.id);
        if (error) throw error;
        setNotifications((current) => current.map((item) =>
          item.id === notification.id ? { ...item, read_at: readAt } : item
        ));
      }

      if (isTokyoRoomNotification(notification)) {
        setChallengeInitialMode("tokyo");
        setTokyoTargetGameId(notification.reference_id);
        setTab("challenges");
      } else if (notification.reference_type === "bet") setTab("bets");
      else if (notification.reference_type === "wheel") setTab("wheel");
      else if (notification.reference_type === "bingo") setTab("bingo");
      else if (notification.reference_type === "challenge") setTab("challenges");
      else if (notification.notification_type !== "ability_attack") setTab("home");

      setNotificationsOpen(false);
      setNotificationToast(null);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile aggiornare la notifica.");
    }
  }

  async function markAllNotificationsRead() {
    try {
      const readAt = new Date().toISOString();
      const { error } = await supabase
        .from("user_notifications")
        .update({ read_at: readAt })
        .eq("user_id", session.user.id)
        .is("read_at", null);
      if (error) throw error;
      setNotifications((current) => current.map((item) =>
        item.read_at ? item : { ...item, read_at: readAt }
      ));
    } catch (error) {
      setNotice(error.message || "Non è stato possibile segnare le notifiche come lette.");
    }
  }

  async function setupPushNotifications() {
    setPushBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.functions.invoke("nostratopus-push", {
        body: { action: "setup" }
      });
      if (error) throw error;
      if (!data?.publicKey) {
        const stage = data?.stage ? " (fase: " + data.stage + ")" : "";
        const code = data?.code ? " · codice " + data.code : "";
        throw new Error((data?.error || "Il server non ha restituito la chiave pubblica.") + stage + code);
      }
      setVapidPublicKey(data.publicKey);
      setNotice("Notifiche push configurate. Ora ogni utente può attivarle sul proprio dispositivo.");
    } catch (error) {
      setNotice(error.message || "Configurazione delle notifiche push non riuscita.");
    } finally {
      setPushBusy(false);
    }
  }

  async function enablePushNotifications() {
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      setNotice("Questo browser non supporta le notifiche push web. Apri NostraTopus con una versione aggiornata di Chrome.");
      return;
    }
    if (!session?.user?.id || !supabase) {
      setNotice("Accedi a NostraTopus prima di attivare le notifiche.");
      return;
    }
    if (!maintenanceEnded && session.user.id !== MAINTENANCE_BYPASS_USER_ID) {
      setNotice("Le notifiche push sono disponibili quando l'accesso a NostraTopus è attivo.");
      return;
    }

    setPushBusy(true);
    setNotice("");
    try {
      // Request permission immediately in the user click handler. Chrome may
      // discard the transient user gesture if unrelated network work happens first.
      let permission = window.Notification.permission;
      if (permission === "denied") {
        throw new Error("Chrome ha già bloccato le notifiche per NostraTopus. Su Android apri Impostazioni → App → NostraTopus → Notifiche e abilita le notifiche. In alternativa, in Chrome apri Impostazioni sito → Notifiche e scegli Consenti, poi riprova.");
      }
      if (permission !== "granted") {
        permission = await window.Notification.requestPermission();
      }
      if (permission !== "granted") {
        throw new Error("Non hai ancora autorizzato le notifiche. Quando Chrome mostra la richiesta, scegli Consenti.");
      }

      // Read the public VAPID key directly at activation time. The dashboard's
      // secondary data load can be slow on mobile and must not leave this state stale.
      let publicKey = vapidPublicKey;
      const { data: pushConfig, error: pushConfigError } = await supabase
        .from("notification_settings")
        .select("vapid_public_key")
        .eq("id", 1)
        .maybeSingle();
      if (pushConfigError) throw pushConfigError;
      if (pushConfig?.vapid_public_key) {
        publicKey = pushConfig.vapid_public_key;
        setVapidPublicKey(publicKey);
      }
      if (!publicKey) {
        throw new Error("La chiave push non è configurata sul server. L'amministratore deve completare la configurazione delle notifiche.");
      }

      const serviceWorkerUrl = import.meta.env.BASE_URL + "sw.js?v=20261229-pwa-fast-v2";
      const registration = await navigator.serviceWorker.register(serviceWorkerUrl, {
        scope: import.meta.env.BASE_URL,
        updateViaCache: "none"
      });
      const activeRegistration = registration.active
        ? registration
        : await Promise.race([
            navigator.serviceWorker.ready,
            new Promise((_, reject) => window.setTimeout(
              () => reject(new Error("Il servizio notifiche non è ancora pronto. Chiudi e riapri NostraTopus, poi riprova.")),
              12000
            ))
          ]);
      if (!activeRegistration?.active) {
        throw new Error("Il servizio notifiche non è attivo. Chiudi e riapri NostraTopus per aggiornare Chrome, poi riprova.");
      }

      const applicationServerKey = base64UrlToUint8Array(publicKey);
      let subscription = await activeRegistration.pushManager.getSubscription();
      if (subscription?.options?.applicationServerKey) {
        const existingKey = new Uint8Array(subscription.options.applicationServerKey);
        const nextKey = applicationServerKey;
        const sameKey = existingKey.length === nextKey.length
          && existingKey.every((value, index) => value === nextKey[index]);
        if (!sameKey) {
          await subscription.unsubscribe();
          subscription = null;
        }
      }
      if (!subscription) {
        subscription = await activeRegistration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey
        });
      }

      const { data, error } = await supabase.functions.invoke("nostratopus-push", {
        body: { action: "subscribe", subscription: subscription.toJSON() }
      });
      if (error) {
        throw new Error(await getSupabaseFunctionErrorMessage(error, "Il server non ha accettato la registrazione del dispositivo."));
      }
      if (!data?.subscribed) throw new Error(data?.error || "Il dispositivo non è stato registrato.");

      setPushSubscribed(true);
      setNotice("Notifiche push attivate su questo dispositivo. Puoi chiudere l'app: continueranno ad arrivare.");
    } catch (error) {
      let message = error?.message || "Non è stato possibile attivare le notifiche push.";
      if (error?.name === "NotAllowedError") {
        message = "Chrome o Android ha negato l'autorizzazione. Apri Impostazioni Android → App → NostraTopus → Notifiche, abilita le notifiche e riprova.";
      } else if (error?.name === "AbortError" || error?.name === "InvalidStateError") {
        message = "Chrome non è riuscito ad attivare il servizio notifiche. Chiudi completamente NostraTopus, riaprila e riprova.";
      }
      console.warn("Attivazione push NostraTopus non riuscita:", error);
      setNotice(message);
    } finally {
      setPushBusy(false);
    }
  }
  async function disablePushNotifications() {
    setPushBusy(true);
    setNotice("");
    try {
      const registration = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        const { error } = await supabase.functions.invoke("nostratopus-push", {
          body: { action: "unsubscribe", endpoint: subscription.endpoint }
        });
        if (error) throw error;
        await subscription.unsubscribe();
      }
      setPushSubscribed(false);
      setNotice("Notifiche push disattivate su questo dispositivo.");
    } catch (error) {
      setNotice(error.message || "Non è stato possibile disattivare le notifiche push.");
    } finally {
      setPushBusy(false);
    }
  }

  async function submitAnswer(question) {
    const draft = drafts[question.id] || {};
    const payload = {
      question_id: question.id,
      user_id: session.user.id,
      answer_choice: question.question_type === "choice" ? (draft.choice || null) : null,
      answer_text: question.question_type === "open" ? (draft.text || "").trim() : null
    };
    if (question.question_type === "choice" && !payload.answer_choice) {
      setNotice("Seleziona una risposta prima di inviare.");
      return;
    }
    if (question.question_type === "open" && !payload.answer_text) {
      setNotice("Scrivi una risposta prima di inviare.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.from("answers")
        .upsert(payload, { onConflict: "question_id,user_id" });
      if (error) throw error;
      setNotice("Risposta salvata!");
      await loadPredictionData(true).catch((error) => {
        console.warn("Pronostico salvato, ma l'aggiornamento della schermata non è riuscito:", error);
      });
      const activity = await refreshPendingActivities().catch((error) => {
        console.warn("Pronostico salvato, ma il conteggio delle attività non è aggiornato:", error);
        return null;
      });
      if (activity && Number(activity.pending_predictions_count || 0) <= 0) setTab("home");
    } catch (error) {
      setNotice(error.message || "Non è stato possibile salvare la risposta.");
    } finally {
      setBusy(false);
    }
  }

  async function createQuestion(event) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    const options = questionForm.question_type === "choice"
      ? questionForm.options.split("\n").map((item) => item.trim()).filter(Boolean)
      : [];
    if (!questionForm.title.trim()) {
      setNotice("Inserisci il testo della domanda.");
      setBusy(false);
      return;
    }
    if (questionForm.question_type === "choice" && options.length < 2) {
      setNotice("Inserisci almeno due opzioni.");
      setBusy(false);
      return;
    }
    try {
      const { data: createdQuestion, error } = await supabase.from("questions").insert({
        title: questionForm.title.trim(),
        description: questionForm.description.trim() || null,
        question_type: questionForm.question_type,
        options,
        points_correct: Number(questionForm.points_correct),
        closes_at: questionForm.closes_at ? new Date(questionForm.closes_at).toISOString() : null,
        published: false,
        created_by: session.user.id
      }).select("id").single();
      if (error) throw error;
      const { error: publishError } = await supabase.from("questions")
        .update({ published: questionForm.published })
        .eq("id", createdQuestion.id);
      if (publishError) throw publishError;
      setQuestionForm(emptyQuestion);
      setNotice("Domanda creata.");
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile creare la domanda.");
    } finally {
      setBusy(false);
    }
  }

  async function closeAdminPrediction(question) {
    const correctAnswer = String(adminPredictionResults[question.id] || "").trim();
    if (!correctAnswer) {
      setNotice("Inserisci o seleziona il risultato corretto prima di chiudere la previsione.");
      return;
    }

    const pendingAnswers = adminReviewData.answers.filter((answer) => answer.question_id === question.id);
    let awards = [];
    if (question.question_type === "open") {
      const invalidScore = pendingAnswers.find((answer) => {
        const rawValue = adminPredictionPoints[answer.id];
        // An untouched or cleared score means zero points, so admins only need
        // to enter values for players who actually earned points.
        if (rawValue == null || String(rawValue).trim() === "") return false;
        return !Number.isInteger(Number(rawValue));
      });
      if (invalidScore) {
        setNotice("Inserisci un punteggio intero per ogni risposta.");
        return;
      }
      awards = pendingAnswers.map((answer) => {
        const rawValue = adminPredictionPoints[answer.id];
        return {
          answer_id: answer.id,
          points: rawValue == null || String(rawValue).trim() === "" ? 0 : Number(rawValue)
        };
      });
    }

    const confirmation = question.question_type === "choice"
      ? `Confermare l'esito "${correctAnswer}"? I punti previsti saranno assegnati automaticamente a tutte le risposte.`
      : "Chiudere questa previsione e assegnare i punteggi manuali a tutte le risposte?";
    if (!window.confirm(confirmation)) return;

    setAdminReviewBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc("admin_close_prediction", {
        p_question_id: question.id,
        p_correct_answer: correctAnswer,
        p_awards: awards
      });
      if (error) throw error;

      setNotice("Previsione chiusa. Corrette " + Number(data?.graded_answers || 0) + " risposte; classifica e archivio aggiornati.");
      setAdminPredictionResults((current) => {
        const next = { ...current };
        delete next[question.id];
        return next;
      });
      setAdminPredictionPoints((current) => {
        const next = { ...current };
        pendingAnswers.forEach((answer) => delete next[answer.id]);
        return next;
      });
      await loadData(true);
      await loadAdminSettlementData(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile chiudere la previsione.");
    } finally {
      setAdminReviewBusy(false);
    }
  }

  async function settleAdminBet(bet) {
    const draft = adminBetDrafts[bet.id] || {};
    const entries = adminReviewData.entries.filter((entry) => entry.bet_id === bet.id && !entry.voided);
    let winningOption = null;
    let winningEntryIds = null;

    if (bet.question_type === "choice") {
      winningOption = String(draft.option || "");
      if (!winningOption) {
        setNotice("Seleziona l'esito vincente della scommessa.");
        return;
      }
      const matchingEntries = entries.filter((entry) => entry.answer_choice === winningOption);
      if (matchingEntries.length === 0) {
        setNotice("Nessuna puntata attiva ha scelto questo esito. Se non esistono vincitori, annulla e rimborsa.");
        return;
      }
    } else {
      winningEntryIds = Array.isArray(draft.winnerIds) ? draft.winnerIds.filter((id) =>
        entries.some((entry) => entry.id === id)
      ) : [];
      if (winningEntryIds.length === 0) {
        setNotice("Seleziona almeno una puntata vincente.");
        return;
      }
    }

    const winnerCount = bet.question_type === "choice"
      ? entries.filter((entry) => entry.answer_choice === winningOption).length
      : winningEntryIds.length;
    if (!window.confirm(
      `Chiudere "${bet.title}" con ${winnerCount} puntate vincenti? Il sistema calcolerà automaticamente vincite, montepremi e moltiplicatore di attesa.`
    )) return;

    setAdminReviewBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.rpc("admin_resolve_bet", {
        p_bet_id: bet.id,
        p_winning_option: winningOption,
        p_winning_entry_ids: winningEntryIds
      });
      if (error) throw error;

      setNotice("Scommessa chiusa e vincite accreditate. Portafogli e classifica sono stati aggiornati.");
      setAdminBetDrafts((current) => {
        const next = { ...current };
        delete next[bet.id];
        return next;
      });
      await loadData(true);
      await loadAdminSettlementData(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile chiudere la scommessa.");
    } finally {
      setAdminReviewBusy(false);
    }
  }

  async function cancelAdminBet(bet) {
    if (!window.confirm(
      `Annullare "${bet.title}"? Tutte le puntate ancora attive saranno rimborsate ai rispettivi giocatori.`
    )) return;

    setAdminReviewBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.rpc("cancel_bet", { p_bet_id: bet.id });
      if (error) throw error;

      setNotice("Scommessa annullata: le puntate attive sono state rimborsate.");
      setAdminBetDrafts((current) => {
        const next = { ...current };
        delete next[bet.id];
        return next;
      });
      await loadData(true);
      await loadAdminSettlementData(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile annullare la scommessa.");
    } finally {
      setAdminReviewBusy(false);
    }
  }

  async function grantEncryptedCardPackDownload(event) {
    event.preventDefault();
    const selected = encryptedPackDownloadRows.find((row) => row.user_id === encryptedPackGrantUserId);
    if (!selected) {
      setEncryptedPackAdminError("Seleziona un utente.");
      return;
    }
    if (!window.confirm("Concedere a " + selected.username + " un ulteriore tentativo di download del pacchetto cifrato?")) return;

    setEncryptedPackGrantBusy(true);
    setEncryptedPackAdminError("");
    try {
      const { data, error } = await supabase.rpc(
        "nostratopus_admin_grant_encrypted_card_pack_download",
        { p_user_id: encryptedPackGrantUserId }
      );
      if (error) throw error;
      const { data: rows, error: refreshError } = await supabase.rpc("nostratopus_admin_get_encrypted_card_pack_downloads");
      if (refreshError) throw refreshError;
      setEncryptedPackDownloadRows(Array.isArray(rows) ? rows : []);
      setNotice("Autorizzazione aggiuntiva concessa a " + (data?.username || selected.username) + ".");
    } catch (error) {
      setEncryptedPackAdminError(error?.message || "Non è stato possibile autorizzare il nuovo download.");
    } finally {
      setEncryptedPackGrantBusy(false);
    }
  }

  async function addBonus(event) {
    event.preventDefault();
    if (!bonusForm.user_id || !bonusForm.note.trim() || !Number.isInteger(Number(bonusForm.points))) {
      setNotice("Seleziona un giocatore, inserisci un valore intero e aggiungi una motivazione.");
      return;
    }
    const { error } = await supabase.from("bonus_adjustments").insert({
      user_id: bonusForm.user_id,
      points: Number(bonusForm.points),
      note: bonusForm.note.trim(),
      created_by: session.user.id
    });
    if (error) setNotice(error.message);
    else {
      setBonusForm({ user_id: "", points: 1, note: "" });
      setNotice("Variazione Aura applicata al saldo unico.");
      await loadData();
    }
  }

  async function placeWager(bet) {
    const draft = betDrafts[bet.id] || {};
    const stake = Number(draft.stake);
    const answerChoice = bet.question_type === "choice" ? (draft.choice || null) : null;
    const answerText = bet.question_type === "open" ? (draft.text || "").trim() : null;
    if (!Number.isInteger(stake) || stake < 1) {
      setNotice("Inserisci una puntata di almeno 1 Aura.");
      return;
    }
    if (stake > auraBalance) {
      setNotice("Non hai abbastanza Aura nel portafoglio.");
      return;
    }
    if (bet.question_type === "choice" && !answerChoice) {
      setNotice("Seleziona l'esito su cui vuoi puntare.");
      return;
    }
    if (bet.question_type === "open" && !answerText) {
      setNotice("Scrivi la tua previsione prima di puntare.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.rpc("place_bet", {
        p_bet_id: bet.id,
        p_stake: stake,
        p_answer_choice: answerChoice,
        p_answer_text: answerText
      });
      if (error) throw error;
      setNotice("Puntata registrata. Le Aura sono state scalate dal tuo portafoglio.");
      setBetDrafts({ ...betDrafts, [bet.id]: { stake: "", choice: "", text: "" } });
      await loadBettingData(true).catch((error) => {
        console.warn("Puntata registrata, ma l'aggiornamento della schermata non è riuscito:", error);
      });
      const activity = await refreshPendingActivities().catch((error) => {
        console.warn("Puntata registrata, ma il conteggio delle attività non è aggiornato:", error);
        return null;
      });
      if (activity && Number(activity.pending_bets_count || 0) <= 0) setTab("home");
    } catch (error) {
      const errorMessage = error.message || "Non è stato possibile registrare la puntata.";
      setNotice(errorMessage.startsWith("Punti insufficienti:")
        ? errorMessage.replace("Punti insufficienti:", "Aura insufficienti:")
        : errorMessage);
    } finally {
      setBusy(false);
    }
  }

  async function createBet(event) {
    event.preventDefault();
    const options = bettingForm.question_type === "choice"
      ? bettingForm.options.split("\n").map((item) => item.trim()).filter(Boolean)
      : [];
    if (!bettingForm.title.trim()) {
      setNotice("Inserisci il testo della scommessa.");
      return;
    }
    if (bettingForm.question_type === "choice" && options.length < 2) {
      setNotice("Inserisci almeno due opzioni.");
      return;
    }
    if (!bettingForm.closes_at || new Date(bettingForm.closes_at) <= new Date()) {
      setNotice("Imposta una data di chiusura futura.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.from("betting_questions").insert({
        created_by: session.user.id,
        title: bettingForm.title.trim(),
        description: bettingForm.description.trim() || null,
        question_type: bettingForm.question_type,
        options,
        closes_at: new Date(bettingForm.closes_at).toISOString(),
        status: "open"
      });
      if (error) throw error;
      setBettingForm({ title: "", description: "", question_type: "choice", options: "", closes_at: "" });
      setNotice("Nuova scommessa pubblicata!");
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile creare la scommessa.");
    } finally {
      setBusy(false);
    }
  }

  async function refreshAbilityStore() {
    try {
      const { data, error } = await supabase.rpc("get_ability_store");
      if (error) throw error;
      setAbilityCatalog(data?.items || []);
      setAbilityEconomy(data || null);
      const walletBalance = Number(data?.wallet_balance);
      if (Number.isFinite(walletBalance)) setAuraBalance(walletBalance);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile aggiornare i prezzi di Strumentopoli.");
    }
  }

  async function buyAbility(item) {
    setBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.rpc("buy_ability", {
        p_ability_code: item.code
      });
      if (error) throw error;
      setNotice(`Hai acquistato ${item.name}. Ora lo trovi nel Laboratorio dei Topoloni.`);
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile acquistare lo strumento.");
    } finally {
      setBusy(false);
    }
  }

  async function craftSbugbataTecnofolle() {
    setBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.rpc("craft_sbugbata_tecnofolle");
      if (error) throw error;
      setNotice("Fusione riuscita: 3 Sbugbate Finali sono state trasformate in una Sbugbata Tecnofolle.");
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile forgiare la Sbugbata Tecnofolle.");
    } finally {
      setBusy(false);
    }
  }

  async function activateAbility(item, targetUserId = null, targetEntryId = null) {
    if (item.ability_code === "sbugbata_finale" &&
        !window.confirm("Attivare Sbugbata finale? Tutti gli altri utenti non protetti perderanno metà dei loro punti.")) {
      return;
    }
    if (item.ability_code === "sbugbata_tecnofolle") {
      if (!targetUserId) {
        setNotice("Seleziona prima il Topolone da colpire.");
        return;
      }
      const targetName = leaderboard.find((player) => player.user_id === targetUserId)?.username || "il Topolone selezionato";
      if (!window.confirm(`Attivare Sbugbata Tecnofolle su ${targetName}? La potenza è pari a tre Sbugbate Finali e può azzerare tutta l'Aura disponibile. Lo scudo Sbugbata la respinge.`)) {
        return;
      }
    }
    if (["macumba", "stalking", "pioggia_di_tunori", "sbugbata_tecnofolle", "trollata", "cacca_ad_orologia", "scaccolata"].includes(item.ability_code) && !targetUserId) {
      setNotice("Seleziona prima il Topolone da bersagliare.");
      return;
    }
    if (item.ability_code === "smarmellata" && !targetEntryId) {
      setNotice("Seleziona prima la puntata da annullare.");
      return;
    }
    if (item.ability_code === "pioggia_di_tunori") {
      const targetName = leaderboard.find((player) => player.user_id === targetUserId)?.username || "il Topolone selezionato";
      if (!window.confirm(`Attivare Pioggia di tunori su ${targetName}? Tutti i suoi scudi attivi, compresi quelli di JumanJi e i nuovi scudi Strumentopoli, verranno disattivati.`)) {
        return;
      }
    }
    setBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc("activate_ability", {
        p_inventory_id: item.id,
        p_target_user_id: targetUserId,
        p_target_entry_id: targetEntryId
      });
      if (error) throw error;
      if (data?.ability === "stalking" && !data?.blocked) setStalkingResults(data);
      if (data?.ability === "prep_time" && !data?.blocked && Array.isArray(data?.players)) {
        setPrepTimeResults(data);
        setStalkingResults(null);
        setMassimoBoldiResults(null);
        setScooterResults(null);
      }
      if (data?.ability === "massimo_boldi" && !data?.blocked && Array.isArray(data?.players)) {
        setMassimoBoldiResults(data);
        setPrepTimeResults(null);
        setStalkingResults(null);
        setScooterResults(null);
      }
      if (data?.ability === "scooter" && !data?.blocked && Array.isArray(data?.players)) {
        setScooterResults(data);
        setStalkingResults(null);
        setPrepTimeResults(null);
        setMassimoBoldiResults(null);
      }
      setNotice(data?.message || "Strumento attivato.");
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile attivare lo strumento.");
    } finally {
      setBusy(false);
    }
  }

  async function startWheelEvent(event) {
    event.preventDefault();
    setWheelBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc("start_wheel_event", {
        p_title: wheelTitleDraft.trim(),
        p_theme: wheelThemeDraft.trim() || "Speciale"
      });
      if (error) throw error;
      setNotice("Nuova edizione attivata: 5 giri gratuiti base, 10 per chi ha meno di 60 Aura.");
      setTab("wheel");
    } catch (error) {
      setNotice(error.message || "Non è stato possibile attivare la ruota.");
    } finally {
      setWheelBusy(false);
    }
  }

  async function closeWheelEvent() {
    if (!wheelEvent || !window.confirm("Chiudere questa edizione della Ruota? I giri non ancora effettuati non saranno più disponibili.")) return;
    setWheelBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.rpc("close_wheel_event", { p_event_id: wheelEvent.id });
      if (error) throw error;
      setNotice("Edizione della Ruota chiusa.");
      await loadWheelData(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile chiudere la ruota.");
    } finally {
      setWheelBusy(false);
    }
  }

  async function spinWheel() {
    if (!wheelEvent || wheelSpinning || wheelBusy || wheelSpinBusyRef.current) return;
    const pending = wheelSpins.find((spin) =>
      spin.user_id === session.user.id &&
      spin.prize_key === "gift_tool_to_player" &&
      !spin.gift_completed_at
    );
    if (pending) {
      setNotice("Prima scegli a chi consegnare lo strumentopolo uscito dalla ruota.");
      return;
    }
    wheelSpinBusyRef.current = true;
    setWheelBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc("spin_wheel", { p_event_id: wheelEvent.id });
      if (error) throw error;

      const recordedSpin = {
        id: data.spin_id,
        event_id: data.event_id,
        user_id: session.user.id,
        spin_number: data.spin_number,
        slice_index: data.slice_index,
        prize_key: data.prize_key,
        prize_label: data.prize_label,
        prize_type: data.prize_type,
        prize_value: data.prize_value,
        points_delta: data.points_delta,
        gifted_to: null,
        gifted_ability_code: data.gifted_ability_code || null,
        gift_completed_at: null,
        awarded_card_id: data.awarded_card_id || null,
        created_at: new Date().toISOString()
      };
      setWheelLastSpin(recordedSpin);
      setWheelSpins((current) => [
        ...current.filter((spin) => spin.id !== recordedSpin.id),
        recordedSpin
      ]);
      setWheelGiftRecipient("");

      const segments = getWheelSegments(wheelEvent.prize_slices || []);
      setWheelRotation((current) => getWheelRotationTarget(current, segments, data.slice_index));
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      setWheelSpinning(!reducedMotion);

      // Refresh only the current player's quota and balance. Reloading the entire
      // history here used to replace the just-returned result with stale rows.
      const { data: statusData, error: statusError } = await supabase.rpc("get_wheel_daily_status");
      if (statusError) {
        setNotice("Il giro è stato registrato, ma non è stato possibile aggiornare il riepilogo. Ricarica la pagina per sincronizzarlo.");
      } else {
        setWheelDailyStatus(statusData || null);
        if (statusData?.points_balance != null) {
          setAuraBalance(Number(statusData.points_balance));
        }
      }
    } catch (error) {
      setNotice(error.message || "Non è stato possibile girare la ruota.");
    } finally {
      wheelSpinBusyRef.current = false;
      setWheelBusy(false);
    }
  }

  async function giftWheelPoint() {
    if (!wheelGiftRecipient || wheelGiftBusy || wheelBusy) return;
    setWheelGiftBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc("gift_wheel_point", { p_recipient_user_id: wheelGiftRecipient });
      if (error) throw error;
      setNotice(data?.message || "Aura donata: un giro extra è stato aggiunto.");
      setWheelGiftRecipient("");
      await loadWheelData(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile donare l'Aura.");
    } finally {
      setWheelGiftBusy(false);
    }
  }

  async function completeWheelGift(spin) {
    if (!wheelGiftRecipient) {
      setNotice("Scegli il Topolone a cui regalare lo strumentopolo.");
      return;
    }
    setWheelBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc("complete_wheel_tool_gift", {
        p_spin_id: spin.id,
        p_recipient_user_id: wheelGiftRecipient
      });
      if (error) throw error;
      setNotice(data?.message || "Il regalo è stato consegnato.");
      setWheelGiftRecipient("");
      await loadWheelData(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile consegnare il regalo.");
    } finally {
      setWheelBusy(false);
    }
  }

  const sortedQuestions = useMemo(() => questions.filter((q) =>
    profile?.role === "admin" || q.published
  ), [questions, profile]);

  if (!isSupabaseConfigured) {
    return <SetupScreen />;
  }

  if (passwordRecoveryMode) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <div className="brand-mark auth-sigil"><img src={import.meta.env.BASE_URL + "nostratopus-icon-v2-192.png?v=3"} alt="" /></div>
          <p className="eyebrow">RECUPERO ACCOUNT</p>
          <h1>{passwordRecoveryComplete ? "Password aggiornata" : "Crea una nuova password"}</h1>
          <p className="muted">
            {passwordRecoveryComplete
              ? "La password del tuo account NostraTopus è stata modificata correttamente."
              : "Scegli una nuova password per tornare a giocare su NostraTopus."}
          </p>
          {passwordRecoveryComplete ? (
            <button type="button" className="primary full" onClick={() => {
              setPasswordRecoveryMode(false);
              setPasswordRecoveryComplete(false);
              setNotice("");
            }}>
              Continua su NostraTopus
            </button>
          ) : (
            <form onSubmit={handlePasswordRecovery} className="stack">
              <label>Nuova password
                <input
                  required
                  type="password"
                  minLength="6"
                  autoComplete="new-password"
                  value={recoveryPassword}
                  onChange={(e) => setRecoveryPassword(e.target.value)}
                  placeholder="Almeno 6 caratteri"
                />
              </label>
              <label>Conferma nuova password
                <input
                  required
                  type="password"
                  minLength="6"
                  autoComplete="new-password"
                  value={recoveryPasswordConfirm}
                  onChange={(e) => setRecoveryPasswordConfirm(e.target.value)}
                  placeholder="Ripeti la nuova password"
                />
              </label>
              <button className="primary full" disabled={busy}>
                {busy ? "Aggiornamento..." : "Salva nuova password"}
              </button>
            </form>
          )}
          {notice && <p className="notice" role="alert">{notice}</p>}
        </div>
      </main>
    );
  }

  if (!session) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <div className="brand-mark auth-sigil"><img src={import.meta.env.BASE_URL + "nostratopus-icon-v2-192.png?v=3"} alt="" /></div>
          <p className="eyebrow">IL LIBRO DELLE PREVISIONI</p>
          <h1>NostraTopus</h1>
          <p className="muted">Misura la tua aura, sfida i topoloni. Le stelle sono il campo da gioco.</p>
          <div className="auth-tabs">
            <button className={authMode === "login" || authMode === "recover" ? "active" : ""} type="button" onClick={() => { setAuthMode("login"); setNotice(""); }}>Accedi</button>
            <button className={authMode === "signup" ? "active" : ""} type="button" onClick={() => { setAuthMode("signup"); setNotice(""); }}>Registrati</button>
          </div>
          {authMode === "recover" && (
            <p className="auth-recovery-help">Inserisci l'indirizzo email usato per registrarti. Ti invieremo un link per creare una nuova password.</p>
          )}
          <form onSubmit={handleAuth} className="stack">
            {authMode === "signup" && (
              <label>Nome visualizzato
                <input required value={auth.username} onChange={(e) => setAuth({ ...auth, username: e.target.value })} placeholder="Come ti vedranno gli amici" />
              </label>
            )}
            <label>Email
              <input required type="email" autoComplete="email" value={auth.email} onChange={(e) => setAuth({ ...auth, email: e.target.value })} placeholder="nome@email.com" />
            </label>
            {authMode !== "recover" && (
              <label>Password
                <input required type="password" minLength="6" autoComplete={authMode === "signup" ? "new-password" : "current-password"} value={auth.password} onChange={(e) => setAuth({ ...auth, password: e.target.value })} placeholder="Almeno 6 caratteri" />
              </label>
            )}
            <button className="primary full" disabled={busy}>
              {busy ? "Attendi..." : authMode === "recover" ? "Invia link di recupero" : authMode === "login" ? "Entra nel gioco" : "Crea account"}
            </button>
          </form>
          {authMode === "login" && (
            <button type="button" className="auth-link" disabled={busy} onClick={() => { setAuthMode("recover"); setNotice(""); }}>
              Password dimenticata?
            </button>
          )}
          {authMode === "recover" && (
            <button type="button" className="auth-link" disabled={busy} onClick={() => { setAuthMode("login"); setNotice(""); }}>
              Torna all'accesso
            </button>
          )}
          {notice && <p className="notice" role="status">{notice}</p>}
        </div>
      </main>
    );
  }

  const myAnswers = Object.fromEntries(answers.map((answer) => [answer.question_id, answer]));
  const dashboardQuestions = sortedQuestions.filter((question) =>
    profile?.role === "admin" ? question.published : true
  );
  // La Home mostra solo le domande ancora aperte a nuovi pronostici.
  const openDashboardQuestions = dashboardQuestions.filter((question) =>
    !question.closes_at || new Date(question.closes_at).getTime() > Date.now()
  );
  const unansweredQuestions = openDashboardQuestions.filter((question) => !myAnswers[question.id]);
  // I pronostici corretti restano nel conteggio storico, ma non nella Home:
  // compaiono nell'Archivio tramite completed_prediction_archive.
  const allAnsweredQuestions = dashboardQuestions.filter((question) => Boolean(myAnswers[question.id]));
  const answeredQuestions = allAnsweredQuestions.filter((question) => {
    const answer = myAnswers[question.id];
    const graded = answer.graded_at != null || answer.awarded_points != null;
    return !graded;
  });
  const archiveGroups = archiveEntries.reduce((groups, entry) => {
    let group = groups.find((item) => item.context === entry.context);
    if (!group) {
      group = { context: entry.context, questions: [] };
      groups.push(group);
    }
    let question = group.questions.find((item) => item.question_id === entry.question_id);
    if (!question) {
      question = {
        question_id: entry.question_id,
        question_title: entry.question_title,
        exact_result: entry.exact_result,
        entries: []
      };
      group.questions.push(question);
    }
    question.entries.push(entry);
    return groups;
  }, []);
  const myRank = leaderboard.findIndex((row) => row.user_id === session.user.id);
  const myStanding = myRank >= 0 ? leaderboard[myRank] : null;
  const wheelSegments = getWheelSegments(wheelEvent?.prize_slices || []);
  const ownWheelSpins = wheelSpins.filter((spin) => spin.user_id === session.user.id);
  const wheelSpinsUsed = ownWheelSpins.length;
  const wheelFreeUsed = Number(wheelDailyStatus?.free_spins_used || 0);
  const wheelFreeLimit = Number(wheelDailyStatus?.free_spins_limit ?? 5);
  const wheelLowAuraBonus = Boolean(wheelDailyStatus?.low_balance_bonus_active);
  const wheelFreeRemaining = Number(wheelDailyStatus?.free_spins_remaining ?? wheelFreeLimit);
  const wheelExtraRemaining = Number(wheelDailyStatus?.extra_spins_available || 0);
  const wheelSpinsRemaining = wheelFreeRemaining + wheelExtraRemaining;
  const pendingWheelGift = ownWheelSpins.find((spin) =>
    spin.prize_key === "gift_tool_to_player" && !spin.gift_completed_at
  );
  const displayedWheelSpin = wheelLastSpin || ownWheelSpins[ownWheelSpins.length - 1] || null;
  const activeAbilityAlert = notifications.find((item) =>
    item.notification_type === "ability_attack" && !item.read_at
  );
  const groupedUserAbilities = Object.values(userAbilities.reduce((groups, ability) => {
    if (!groups[ability.ability_code]) {
      groups[ability.ability_code] = { ability_code: ability.ability_code, items: [] };
    }
    groups[ability.ability_code].items.push(ability);
    return groups;
  }, {})).sort((a, b) => {
    const orderA = abilityCatalog.find((item) => item.code === a.ability_code)?.sort_order ?? 999;
    const orderB = abilityCatalog.find((item) => item.code === b.ability_code)?.sort_order ?? 999;
    return orderA - orderB;
  });
  const solvedPredictionIds = new Set(adminReviewData.solutions.map((item) => item.question_id));
  const adminPendingPredictions = adminReviewData.questions
    .filter((question) => question.published && !solvedPredictionIds.has(question.id))
    .map((question) => ({
      ...question,
      pendingAnswers: adminReviewData.answers.filter((answer) => answer.question_id === question.id)
    }));
  const adminPendingAnswerCount = adminPendingPredictions.reduce(
    (total, question) => total + question.pendingAnswers.length, 0
  );

  function renderLeaderboard() {
    const rankedRows = [
      ...leaderboard.map((row) => ({ ...row, is_bot: false })),
      ...enemyBotProfiles
        .filter((bot) => bot.status === "active" && Number(bot.total_points) > 0)
        .map((bot) => ({
          user_id: `enemy-bot:${bot.id}`,
          username: bot.display_name,
          total_points: bot.total_points,
          is_bot: true,
          bot_code: bot.bot_code
        }))
    ].sort((a, b) => {
      const pointsDifference = Number(b.total_points || 0) - Number(a.total_points || 0);
      if (pointsDifference !== 0) return pointsDifference;
      if (a.is_bot !== b.is_bot) return a.is_bot ? 1 : -1;
      return String(a.username || "").localeCompare(String(b.username || ""), "it");
    });

    return (
      <div className="leaderboard-table-wrap">
        <table className="leaderboard-table">
          <thead>
            <tr><th>Posizione</th><th>Topolone</th></tr>
          </thead>
          <tbody>
            {rankedRows.map((row, index) => (
              <tr
                key={row.user_id}
                className={row.is_bot ? "is-enemy-bot" : row.user_id === session.user.id ? "is-me" : ""}
              >
                <td>
                  <span className={index < 3 ? `rank-medal rank-${index + 1}` : "rank-number"}>
                    {index === 0 ? "👑" : index === 1 ? "🥈" : index === 2 ? "🥉" : index + 1}
                  </span>
                </td>
                <td>
                  <div className="leader-name">
                    <span className={row.is_bot ? "leader-avatar leader-avatar-bot" : "leader-avatar"}>
                      {(row.username || "?").trim().charAt(0).toUpperCase()}
                    </span>
                    <span>
                      {row.username}
                      {row.is_bot ? <small>Fazione nemica</small> : row.user_id === session.user.id ? <small>Sei tu</small> : null}
                    </span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rankedRows.length === 0 && (
          <div className="empty-state compact-empty">
            <span className="empty-icon">✦</span>
            <strong>Il podio è ancora vuoto</strong>
            <p>Le prime posizioni arriveranno con le attività valutate.</p>
          </div>
        )}
      </div>
    );
  }

  if (authReady && !maintenanceEnded && session?.user?.id !== MAINTENANCE_BYPASS_USER_ID) {
    return (
      <main className="auth-page" role="status">
        <section className="auth-card">
          <div className="brand-mark auth-sigil">
            <img src={import.meta.env.BASE_URL + "nostratopus-icon-v2-192.png?v=3"} alt="" />
          </div>
          <p className="eyebrow">MANUTENZIONE STRAORDINARIA</p>
          <h1>NostraTopus</h1>
          <p className="muted">Stiamo ottimizzando il catalogo delle carte e alleggerendo il caricamento del sito.</p>
          <p className="muted"><strong>Accesso temporaneamente sospeso.</strong></p>
          <p className="muted">L’accesso è temporaneamente riservato all’amministratore. La manutenzione programmata è attiva ogni notte dalle 01:00 alle 08:00 (ora italiana); il sito riapre automaticamente alle 08:00.</p>
        </section>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar dashboard-topbar">
        <a className="brand dashboard-brand" href="#home" onClick={() => setTab("home")}>
          <span className="brand-mark dashboard-mark"><img src={import.meta.env.BASE_URL + "nostratopus-icon-v2-192.png?v=3"} alt="" /></span>
          <span><strong>NostraTopus</strong><small>Il Circolo delle previsioni</small></span>
        </a>
        <div className="user-area">
          <div className="notification-tools">
            <button
              type="button"
              className={notificationsOpen ? "notification-bell active" : "notification-bell"}
              aria-label="Apri notifiche"
              aria-expanded={notificationsOpen}
              onClick={() => setNotificationsOpen((open) => !open)}
            >
              <span aria-hidden="true">🔔</span>
              {notifications.filter((item) => !item.read_at).length > 0 && (
                <span className="notification-count">
                  {notifications.filter((item) => !item.read_at).length > 99 ? "99+" : notifications.filter((item) => !item.read_at).length}
                </span>
              )}
            </button>
            {notificationsOpen && (
              <div className="notification-panel">
                <div className="notification-panel-heading">
                  <div>
                    <strong>Le tue notifiche</strong>
                    <small>{notifications.filter((item) => !item.read_at).length} da leggere</small>
                  </div>
                  <button type="button" className="notification-close" onClick={() => setNotificationsOpen(false)} aria-label="Chiudi">×</button>
                </div>
                {notifications.some((item) => !item.read_at) && (
                  <button type="button" className="notification-mark-all" onClick={markAllNotificationsRead}>
                    Segna tutte come lette
                  </button>
                )}
                <div className="notification-list">
                  {notifications.map((item) => (
                    <button
                      type="button"
                      className={item.read_at ? "notification-item" : "notification-item unread"}
                      key={item.id}
                      onClick={() => markNotificationRead(item)}
                    >
                      <span className="notification-item-icon">{item.notification_type === "ability_attack" ? "☠" : item.notification_type === "profetica_outnumbered_find" ? "🔮" : item.notification_type === "weekly_leaderboard_reward" ? "🏆" : item.reference_type === "wheel" ? "🎡" : item.reference_type === "bet" ? "♙" : item.reference_type === "bingo" ? "🎱" : item.reference_type === "challenge" ? "⚔" : "✧"}</span>
                      <span className="notification-item-copy">
                        <strong>{item.title}</strong>
                        <span>{item.body}</span>
                        <small>{formatDate(item.created_at)}</small>
                      </span>
                      {!item.read_at && <span className="notification-unread-dot" />}
                    </button>
                  ))}
                  {notifications.length === 0 && (
                    <div className="notification-empty">
                      <span>✧</span>
                      <strong>Nessuna notifica</strong>
                      <small>Qui appariranno le nuove sfide e gli avvertimenti delle ombre.</small>
                    </div>
                  )}
                </div>
                <div className="notification-push-settings">
                  <strong>Notifiche sul dispositivo</strong>
                  {profile?.role === "admin" && !vapidPublicKey && (
                    <button type="button" className="primary full" disabled={pushBusy} onClick={setupPushNotifications}>
                      {pushBusy ? "Configurazione..." : "Configura notifiche push"}
                    </button>
                  )}
                  {pushSubscribed ? (
                    <button type="button" className="ghost full" disabled={pushBusy} onClick={disablePushNotifications}>
                      {pushBusy ? "Aggiornamento..." : "Disattiva push su questo dispositivo"}
                    </button>
                  ) : (
                    <button type="button" className="primary full" disabled={pushBusy} onClick={enablePushNotifications}>
                      {pushBusy ? "Attivazione..." : pushPermissionState === "denied" ? "Come abilitare le notifiche" : "Attiva notifiche push"}
                    </button>
                  )}
                  <small>{pushPermissionState === "denied"
                    ? "Permesso bloccato da Chrome/Android: apri Impostazioni Android → App → NostraTopus → Notifiche e abilita le notifiche. Poi torna qui e riprova."
                    : pushPermissionState === "unsupported"
                      ? "Questo browser non espone le notifiche push. Usa Chrome aggiornato e installa NostraTopus dalla voce Aggiungi a schermata Home."
                      : "Le notifiche interne funzionano sempre. Le push richiedono il permesso di Chrome e la registrazione di questo dispositivo."}</small>
                </div>
              </div>
            )}
          </div>
          <span className="user-pill">{profile?.username || session.user.email} {profile?.role === "admin" && <b>ADMIN</b>}</span>
          <button className="ghost small-btn" onClick={signOut}>Esci</button>
        </div>
      </header>

      <main className="content dashboard-content">
        <NavigationPageHeader tab={tab} onHome={() => setTab("home")} onNavigate={setTab} />
        {notificationToast && (
          <div className="notice banner tokyo-notification-banner" role="status">
            <span className="tokyo-notification-copy">
              <strong>{notificationToast.title}</strong>
              {notificationToast.body}
            </span>
            <div className="tokyo-notification-actions">
              <button
                type="button"
                className="tokyo-notification-open"
                onClick={() => markNotificationRead(notificationToast)}
              >
                {notificationToast.title.includes("ANNULLATA") ? "Vedi Tokyo" : "Entra e versa"}
              </button>
              <button type="button" className="tokyo-notification-dismiss" onClick={() => setNotificationToast(null)} aria-label="Chiudi notifica">×</button>
            </div>
          </div>
        )}
        {notice && <div className="notice banner"><span>{notice}</span><button onClick={() => setNotice("")}>×</button></div>}
        {loading && <div className="loading-panel"><span className="loading-spinner" /> Sto caricando la tua aura…</div>}

        {!loading && tab === "bacheca" && (
          <Suspense fallback={<PageLoadingFallback />}>
            <Bacheca session={session} onWalletUpdate={refreshDashboardData} />
          </Suspense>
        )}
        {!loading && tab === "watch" && (
          <Suspense fallback={<PageLoadingFallback />}>
            <MovieCorner session={session} onWalletUpdate={refreshDashboardData} />
          </Suspense>
        )}
        {!loading && tab === "topoloni" && (
          <Suspense fallback={<PageLoadingFallback />}>
            <TopoloniLibrary />
          </Suspense>
        )}
        {!loading && tab === "jumanji" && (
          <Suspense fallback={<PageLoadingFallback />}>
            <JumanJiPage session={session} onWalletUpdate={refreshDashboardData} />
          </Suspense>
        )}
        {!loading && tab === "crosswords" && (
          <Suspense fallback={<PageLoadingFallback />}>
            <CrosswordPage session={session} onWalletUpdate={refreshDashboardData} />
          </Suspense>
        )}
        {!loading && tab === "topoloni-goat" && canAccessTopoloniGoat(profile) && (
          <Suspense fallback={<PageLoadingFallback />}>
            <TopoloniGoatPage />
          </Suspense>
        )}
        {!loading && tab === "beauty-tournament" && (
          <Suspense fallback={<PageLoadingFallback />}>
            <CardBeautyTournament profile={profile} />
          </Suspense>
        )}
        {!loading && tab === "cards" && (
          <Suspense fallback={<PageLoadingFallback />}>
            <CollectiblesPage onWalletUpdate={handleCollectiblesWalletUpdate} />
          </Suspense>
        )}
        {!loading && tab === "collection" && (
          <Suspense fallback={<PageLoadingFallback />}>
            <PersonalCardCatalog onWalletUpdate={refreshDashboardData} />
          </Suspense>
        )}
        {!loading && tab === "preview" && (
          <Suspense fallback={<PageLoadingFallback />}>
            <CardPreviewCatalog profile={profile} />
          </Suspense>
        )}
        {!loading && tab === "challenges" && (
          <Suspense fallback={<PageLoadingFallback />}>
            <ChallengePage session={session} profile={profile} onWalletUpdate={refreshDashboardData} initialMode={challengeInitialMode} initialRoomId={tokyoTargetGameId} onTokyoInviteHandled={clearTokyoInvite} />
          </Suspense>
        )}

        {!loading && tab === "home" && (
          <section className="nt-home">
            <section className="nt-home-hero">
              <div className="nt-home-copy">
                <span className="nt-eyebrow">CENTRO DI COMANDO</span>
                <h1>Bentornato, {profile?.username || "Topolone"}</h1>
                <p>Il tuo regno ti aspetta. Scegli la prossima mossa.</p>
              </div>
              <img className="nt-home-mascot" src={import.meta.env.BASE_URL + "mary-holmes.webp"} alt="Mary Holmes, mascotte di NostraTopus" loading="eager" />
            </section>
            <section className="nt-home-stats" aria-label="Riepilogo personale">
              <div className="nt-home-stat"><small>Posizione</small><strong>{myRank >= 0 ? `#${myRank + 1}` : "—"}</strong></div>
              <div className="nt-home-stat aura"><small>Aura disponibile</small><strong>{auraBalance}</strong></div>
              <div className="nt-home-stat"><small>Da pronosticare</small><strong>{pendingActivitiesLoaded ? pendingActivities.pending_predictions_count : "—"}</strong></div>
            </section>
            <section>
              <h2 className="nt-home-section-title">ACCESSO RAPIDO <span>✦</span></h2>
              <div className="nt-home-shortcuts">
                <button type="button" className="nt-home-shortcut" onClick={() => setTab("play")}><span className="nt-home-shortcut-icon">⚔</span><span className="nt-home-shortcut-copy"><strong>Gioca</strong><small>Sfide, Ruota, Bingo e JumanJi</small></span></button>
                <button type="button" className="nt-home-shortcut" onClick={() => setTab("card-hub")}><span className="nt-home-shortcut-icon">▣</span><span className="nt-home-shortcut-copy"><strong>Carte</strong><small>La tua collezione e il TCG</small></span></button>
                <button type="button" className="nt-home-shortcut" onClick={() => setTab("ranking")}><span className="nt-home-shortcut-icon">♛</span><span className="nt-home-shortcut-copy"><strong>Classifica</strong><small>Le posizioni del Circolo</small></span></button>
                <button type="button" className="nt-home-shortcut" onClick={() => setTab("store")}><span className="nt-home-shortcut-icon">⚙</span><span className="nt-home-shortcut-copy"><strong>Strumenti</strong><small>Strumentopoli e Laboratorio</small></span></button>
              </div>
            </section>
            <button type="button" className="nt-home-wide-link" onClick={() => setTab("circolo")}>
              <span className="nt-home-shortcut-icon">☏</span>
              <span className="nt-home-wide-link-copy"><strong>Il Circolo</strong><small>Apri la chat e parla con gli altri Topoloni</small></span>
              <span className="nt-live-indicator">● LIVE</span><span aria-hidden="true">›</span>
            </button>
            <button type="button" className="nt-home-wide-link nt-home-generals-link" onClick={() => setTab("generals-coming")}>
              <span className="nt-home-shortcut-icon">☠</span>
              <span className="nt-home-wide-link-copy"><strong>THE GENERAL IS COMING</strong><small>Il Generale sta arrivando.</small></span>
              <span className="nt-general-home-status" aria-hidden="true">COMING</span>
              <span aria-hidden="true">›</span>
            </button>
          </section>
        )}

        {!loading && tab === "more" && <MoreHub
          onNavigate={setTab}
          isAdmin={profile?.role === "admin"}
          canAccessPredictions={Number(pendingActivities.pending_predictions_count || 0) > 0}
        />}
        {!loading && tab === "play" && <PlayHub
          onNavigate={setTab}
          isAdmin={profile?.role === "admin"}
          canAccessBets={Number(pendingActivities.pending_bets_count || 0) > 0}
        />}
        {!loading && tab === "card-hub" && <CardsHub onNavigate={setTab} isAdmin={profile?.username?.trim().toLowerCase() === "vullex"} canUseGoat={canAccessTopoloniGoat(profile)} />}
        {!loading && tab === "circolo" && (
          <Suspense fallback={<PageLoadingFallback />}>
            <LoungeChat session={session} profile={profile} />
          </Suspense>
        )}
        {!loading && tab === "generals-coming" && <GeneralsComingPage />}
        {!loading && tab === "predictions" && !predictionDataLoaded && (
          <PageLoadingFallback />
        )}
        {!loading && tab === "predictions" && predictionDataLoaded && (
          <>
            <section className="dashboard-section topo-previsione-page">
              <div className="section-title-row">
                <div>
                  <p className="section-kicker">PRONOSTICI E SONDAGGI DEL CIRCOLO</p>
                  <h2>Topo Previsione <span className="section-count">{unansweredQuestions.length}</span></h2>
                  <p className="section-hint">Partecipa alle previsioni, segui i tuoi pronostici e conquista Aura. I voti Top Oscar sono raccolti qui.</p>
                </div>
                <span className="section-symbol pending-symbol" aria-hidden="true">🔮</span>
              </div>
              <div className="section-title-actions">
                <button type="button" className="ghost small-btn" onClick={() => setTab("archive")}>Apri archivio previsioni ↗</button>
              </div>
            </section>

                        <details open className="dashboard-section home-fold home-predictions-fold">
                          <summary className="section-title-row home-fold-summary">
                            <div>
                              <p className="section-kicker">PRONTI DA GIOCARE</p>
                              <h2>Da pronosticare <span className="section-count">{unansweredQuestions.length}</span></h2>
                              <p className="section-hint">Le sfide ancora aperte aspettano il tuo intuito.</p>
                            </div>
                            <span className="section-symbol pending-symbol">◎</span>
                          </summary>
            
                          {unansweredQuestions.length > 0 ? (
                            <div className="prediction-grid">
                              {unansweredQuestions.map((question) => {
                                const closed = Boolean(question.closes_at && new Date(question.closes_at) <= new Date());
                                const currentDraft = drafts[question.id] || {};
                                return (
                                  <article className="prediction-card pending-card" key={question.id}>
                                    <div className="prediction-meta">
                                      <span className="prediction-type">{question.question_type === "choice" ? "SCELTA MULTIPLA" : "RISPOSTA APERTA"}</span>
                                      <span className={closed ? "status-chip closed-chip" : "status-chip open-chip"}>{closed ? "SCADUTA" : "DA GIOCARE"}</span>
                                    </div>
                                    <h3>{question.title}</h3>
                                    {question.description && <p className="prediction-description">{question.description}</p>}
                                    {question.question_type === "choice" ? (
                                      <div className="prediction-options">
                                        {(question.options || []).map((option, index) => (
                                          <label className={`prediction-option ${currentDraft.choice === option ? "chosen" : ""}`} key={option}>
                                            <input
                                              type="radio"
                                              name={question.id}
                                              value={option}
                                              checked={(currentDraft.choice || "") === option}
                                              disabled={closed || busy}
                                              onChange={() => setDrafts({ ...drafts, [question.id]: { ...currentDraft, choice: option } })}
                                            />
                                            <span className="option-letter">{String.fromCharCode(65 + index)}</span>
                                            <span>{option}</span>
                                          </label>
                                        ))}
                                      </div>
                                    ) : (
                                      <textarea
                                        className="prediction-textarea"
                                        rows="3"
                                        placeholder="Scrivi la tua previsione…"
                                        disabled={closed || busy}
                                        value={currentDraft.text || ""}
                                        onChange={(event) => setDrafts({ ...drafts, [question.id]: { ...currentDraft, text: event.target.value } })}
                                      />
                                    )}
                                    <div className="prediction-footer">
                                      <span className="reward-label">✦ {question.points_correct > 0 ? "+" : ""}{question.points_correct} aura</span>
                                      <span className="deadline-label">{closed ? "Tempo scaduto" : formatDate(question.closes_at)}</span>
                                    </div>
                                    <button className="primary prediction-submit" disabled={busy || closed} onClick={() => submitAnswer(question)}>
                                      {closed ? "Sfida terminata" : "Blocca il pronostico"} <span>↗</span>
                                    </button>
                                  </article>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="empty-state">
                              <span className="empty-icon">✦</span>
                              <strong>Sei in pari con le previsioni!</strong>
                              <p>Quando arriveranno nuove sfide, le troverai qui.</p>
                            </div>
                          )}
                        </details>
            
                        <details open className="dashboard-section answered-section home-fold">
                          <summary className="section-title-row home-fold-summary">
                            <div>
                              <p className="section-kicker">IL TUO REGISTRO</p>
                              <h2>In attesa di correzione <span className="section-count">{answeredQuestions.length}</span></h2>
                              <p className="section-hint">Qui restano soltanto i pronostici non ancora valutati. Quelli corretti sono nell’Archivio.</p>
                            </div>
                            <span className="section-symbol answered-symbol" aria-hidden="true">⌄</span>
                          </summary>
            
                          {answeredQuestions.length > 0 ? (
                            <div className="answered-list">
                              {answeredQuestions.map((question) => {
                                const answer = myAnswers[question.id];
                                const graded = answer.awarded_points !== null && answer.awarded_points !== undefined;
                                const answerValue = question.question_type === "choice" ? answer.answer_choice : answer.answer_text;
                                return (
                                  <article className="answered-card" key={question.id}>
                                    <div className="answered-main">
                                      <div className="answered-labels">
                                        <span className="prediction-type">{question.question_type === "choice" ? "SCELTA MULTIPLA" : "RISPOSTA APERTA"}</span>
                                        <span className={graded ? "status-chip graded-chip" : "status-chip waiting-chip"}>{graded ? "VALUTATA" : "IN ATTESA"}</span>
                                      </div>
                                      <h3>{question.title}</h3>
                                      <div className="my-answer">
                                        <span>LA TUA RISPOSTA</span>
                                        <strong>{answerValue || "Risposta non disponibile"}</strong>
                                      </div>
                                    </div>
                                    <div className={`answer-score ${graded ? "score-ready" : "score-waiting"}`}>
                                      <small>{graded ? "PUNTEGGIO" : "ESITO NON ANCORA NOTO"}</small>
                                      <strong>{graded ? `${answer.awarded_points > 0 ? "+" : ""}${answer.awarded_points} pt` : "—"}</strong>
                                    </div>
                                  </article>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="empty-state">
                              <span className="empty-icon">◌</span>
                              <strong>Nessun pronostico in attesa di correzione</strong>
                              <p>Le previsioni già valutate sono consultabili nell’Archivio.</p>
                            </div>
                          )}
                      </details>
          </>
        )}

        {!loading && tab === "archive" && (
          <section className="dashboard-section archive-page">
            <div className="section-title-row">
              <div>
                <p className="section-kicker">MEMORIA DEL CIRCOLO</p>
                <h2>Archivio delle previsioni concluse <span className="section-count">{archiveGroups.reduce((total, group) => total + group.questions.length, 0)}</span></h2>
                <p className="section-hint">Ogni previsione, le risposte dei Topoloni e il risultato ufficiale, raccolti per contesto.</p>
              </div>
              <span className="section-symbol answered-symbol">▤</span>
            </div>

            {archiveLoading ? (
              <p className="muted">Sto caricando l’archivio…</p>
            ) : archiveGroups.length > 0 ? archiveGroups.map((group) => (
              <section className="archive-context" key={group.context}>
                <div className="archive-context-heading">
                  <div>
                    <p className="section-kicker">CONTESTO</p>
                    <h3>{group.context}</h3>
                  </div>
                  <span>{group.questions.length} {group.questions.length === 1 ? "previsione" : "previsioni"}</span>
                </div>

                <div className="archive-question-list">
                  {group.questions.map((question) => (
                    <article className="archive-question" key={question.question_id}>
                      <div className="archive-question-heading">
                        <div className="archive-question-name">
                          <p className="section-kicker">PREVISIONE CONCLUSA</p>
                          <h4>{question.question_title}</h4>
                        </div>
                        <div className="archive-exact-result">
                          <small>RISULTATO ESATTO</small>
                          <strong>{question.exact_result}</strong>
                        </div>
                      </div>

                      <div className="archive-table-wrap">
                        <table className="archive-table">
                          <thead>
                            <tr><th>Utente</th><th>Previsione</th><th>Risultato esatto</th><th>Esito</th></tr>
                          </thead>
                          <tbody>
                            {question.entries.map((entry) => (
                              <tr key={entry.question_id + "-" + entry.username}>
                                <td><strong>{entry.username}</strong></td>
                                <td>{entry.user_prediction}</td>
                                <td>{entry.exact_result}</td>
                                <td>
                                  <span className={entry.is_correct ? "archive-outcome archive-correct" : "archive-outcome archive-incorrect"}>
                                    {entry.is_correct ? "Indovinata" : "Non indovinata"}
                                  </span>
                                  <small className="archive-points">{entry.awarded_points > 0 ? "+" : ""}{entry.awarded_points} pt</small>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )) : (
              <div className="empty-state archive-empty">
                <span className="empty-icon">▤</span>
                <strong>Nessuna previsione conclusa archiviata</strong>
                <p>Le previsioni compariranno qui quando saranno chiuse e valutate.</p>
              </div>
            )}
          </section>
        )}

        {!loading && tab === "wheel" && (
          <section className="dashboard-section christmas-wheel-page">
            <div className="wheel-hero">
              <div>
                <p className="section-kicker">EDIZIONE SPECIALE · LA FORTUNA DEI TOPOLONI</p>
                <h2>La Ruota dei Topoloni</h2>
                <p className="section-hint">{wheelLowAuraBonus
                  ? "Bonus attivo: con meno di 60 Aura hai 10 giri gratuiti al giorno. A 60 Aura o più torni a 5."
                  : "Hai 5 giri gratuiti al giorno. Se il saldo scende sotto 60 Aura, diventano 10; i giri extra ricevuti in dono restano disponibili."}</p>
              </div>
              <div className="wheel-hero-stamp" aria-hidden="true">🎡<strong>{wheelFreeLimit}</strong><small>AL GIORNO</small></div>
            </div>

            {wheelDataLoading ? (
              <p className="muted">Sto caricando la Ruota e i tuoi giri…</p>
            ) : wheelEvent ? (
              <>
                <div className="wheel-status-strip">
                  <div><small>EDIZIONE ATTIVA</small><strong>{wheelEvent.title}</strong></div>
                  <div><small>GRATUITI OGGI</small><strong>{wheelFreeUsed} / {wheelFreeLimit}</strong></div>
                  <div><small>GIRI EXTRA</small><strong>{wheelExtraRemaining}</strong></div>
                </div>

                <div className="christmas-wheel-layout">
                  <div className="christmas-wheel-machine">
                    <div className="wheel-machine-lights" aria-hidden="true">✦　✧　✦　✧　✦</div>
                    <div className="christmas-wheel-pointer" aria-hidden="true">▼</div>
                    <div className="christmas-wheel" style={{ transform: `rotate(${wheelRotation}deg)` }}
                      onTransitionEnd={() => {
                        if (wheelSpinning) setWheelSpinning(false);
                      }}>
                      <svg viewBox="0 0 400 400" role="img" aria-label="Ruota della fortuna natalizia con spicchi positivi e negativi">
                        <circle cx="200" cy="200" r="196" fill="#192b2a" stroke="#d3b47e" strokeWidth="7" />
                        {wheelSegments.map((segment) => (
                          <g key={segment.key}>
                            <title>{segment.label} · probabilità {formatWheelProbability(segment.probabilityPercent)}</title>
                            <path d={segment.path}
                              fill={segment.tone === "negative" ? "#8f4646" : segment.tone === "rare" ? "#f0d48b" : segment.tone === "omega" ? "#bca2df" : "#28635b"}
                              stroke="#e9d8b5" strokeWidth="2.5" />
                            <text x={segment.middle.x}
                              y={segment.middle.y - ((segment.displayLines.length - 1) * 6)}
                              textAnchor="middle" dominantBaseline="middle"
                              fill={segment.tone === "rare" ? "#3a291d" : segment.tone === "omega" ? "#241833" : "#fff3d8"}
                              fontSize={["gift_tool_to_player", "rare_tool", "free_pack", "omega_card"].includes(segment.key) ? "10" : "13"}
                              fontWeight="900" letterSpacing=".3">
                              {segment.displayLines.map((line, lineIndex) => (
                                <tspan key={lineIndex} x={segment.middle.x} dy={lineIndex === 0 ? 0 : 13}>{line}</tspan>
                              ))}
                            </text>
                          </g>
                        ))}
                        <circle cx="200" cy="200" r="55" fill="#172323" stroke="#e0bf7d" strokeWidth="7" />
                        <circle cx="200" cy="200" r="44" fill="#253b36" stroke="#9e7a49" strokeWidth="2" />
                        <text x="200" y="194" textAnchor="middle" fill="#f3dfb2" fontSize="18" fontFamily="Georgia,serif" fontWeight="700">TOPO</text>
                        <text x="200" y="216" textAnchor="middle" fill="#e1c18a" fontSize="10" letterSpacing="2">NATALE</text>
                      </svg>
                    </div>
                    <div className="wheel-machine-base"><span>✦ IL DESTINO DEI TOPOLONI ✦</span></div>
                  </div>

                  <div className="wheel-play-panel">
                    <p className="section-kicker">IL TUO TURNO</p>
                    <h3>{wheelSpinsRemaining > 0 ? "La ruota ti aspetta" : "Hai esaurito i giri di oggi"}</h3>
                    <p>{wheelSpinsRemaining > 0
                      ? `Oggi hai ${wheelFreeLimit} giri gratuiti. Sotto i 60 Aura il limite sale a 10; a 60 o più torna a 5. Gli eventuali giri ricevuti in dono si usano dopo quelli gratuiti.`
                      : `Hai usato i ${wheelFreeLimit} giri gratuiti e tutti gli eventuali giri extra. Domani la quota si ricarica in base al tuo saldo Aura.`}</p>
                    <div className="wheel-attempts" aria-label={`${wheelFreeUsed} giri gratuiti utilizzati su ${wheelFreeLimit}`}>
                      {Array.from({ length: wheelFreeLimit }).map((_, index) => (
                        <span className={index < wheelFreeUsed ? "wheel-attempt used" : "wheel-attempt"} key={index}>
                          {index < wheelFreeUsed ? "★" : "☆"}
                        </span>
                      ))}
                    </div>
                    <p className="wheel-daily-extra">Aura disponibili: <b>{Number(wheelDailyStatus?.points_balance ?? auraBalance)}</b> · Donati oggi: <b>{Number(wheelDailyStatus?.points_given_today || 0)}</b></p>
                    <button className="primary christmas-spin-button"
                      disabled={wheelBusy || wheelSpinning || wheelSpinsRemaining <= 0 || Boolean(pendingWheelGift)}
                      onClick={spinWheel}>
                      {wheelSpinning ? "La ruota sta girando…" : wheelBusy ? "Un momento…" : wheelSpinsRemaining <= 0 ? "GIRI DI OGGI TERMINATI" : "GIRA LA RUOTA ✦"}
                    </button>
                    {displayedWheelSpin && (
                      <div className="wheel-result-card">
                        <small>ULTIMO RISULTATO · GIRO {displayedWheelSpin.spin_number}</small>
                        <strong>{displayedWheelSpin.prize_label}</strong>
                        {displayedWheelSpin.prize_type === "points" && (
                          <p>{Number(displayedWheelSpin.points_delta || 0) > 0
                            ? `Hai guadagnato ${displayedWheelSpin.points_delta} Aura nel portafoglio.`
                            : Number(displayedWheelSpin.points_delta || 0) < 0
                              ? `Hai perso ${Math.abs(displayedWheelSpin.points_delta)} Aura dal portafoglio.`
                              : "Il tuo portafoglio era già a zero: nessuna Aura è stata sottratta."}</p>
                        )}
                        {displayedWheelSpin.prize_type === "tool" && (
                          <p>Strumentopolo estratto: <b>{abilityCatalog.find((item) => item.code === displayedWheelSpin.gifted_ability_code)?.name || displayedWheelSpin.gifted_ability_code || "Premio assegnato"}</b>. Lo trovi nel Laboratorio dei Topoloni.</p>
                        )}
                        {displayedWheelSpin.prize_type === "free_pack" && (
                          <p>Hai vinto una bustina gratuita: è stata aperta automaticamente e 5 carte sono state aggiunte al tuo album.</p>
                        )}
                        {displayedWheelSpin.prize_type === "omega_card" && (
                          <p>La carta Omega estratta casualmente è stata aggiunta alla tua collezione.</p>
                        )}
                        {displayedWheelSpin.prize_key === "gift_tool_to_player" && displayedWheelSpin.gift_completed_at && (
                          <p>Regalo consegnato a {wheelPlayers.find((player) => player.id === displayedWheelSpin.gifted_to)?.username || "un Topolone"}: <b>{abilityCatalog.find((item) => item.code === displayedWheelSpin.gifted_ability_code)?.name || displayedWheelSpin.gifted_ability_code}</b>.</p>
                        )}
                        {displayedWheelSpin.prize_key === "gift_tool_to_player" && !displayedWheelSpin.gift_completed_at && (
                          <p>Prima di girare ancora, scegli a chi regalare lo strumentopolo casuale.</p>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="wheel-extras">
                  <details className="wheel-gift-details">
                    <summary>
                      <span><strong>Regala un giro</strong><small>1 Aura · un giro extra</small></span>
                      <span className="wheel-gift-chevron" aria-hidden="true">⌄</span>
                    </summary>
                    <div className="wheel-gift-choice">
                      <p className="section-kicker">REGALA UN GIRO</p>
                      <h4>Un'Aura, un giro in più</h4>
                      <p>Puoi donare 1 Aura a un altro Topolone: riceverà un giro extra. Puoi donare al massimo 10 Aura allo stesso utente al giorno; ogni Topolone può riceverne al massimo 20 in totale al giorno.</p>
                      <select value={wheelGiftRecipient} onChange={(event) => setWheelGiftRecipient(event.target.value)} disabled={wheelGiftBusy || wheelBusy}>
                        <option value="">Scegli a chi donare 1 Aura…</option>
                        {wheelPlayers.filter((player) => player.id !== session.user.id).map((player) => (
                          <option value={player.id} key={player.id}>{player.username}</option>
                        ))}
                      </select>
                      <button className="primary full" disabled={wheelBusy || wheelGiftBusy || !wheelGiftRecipient || Number(wheelDailyStatus?.points_balance ?? auraBalance) < 1} onClick={giftWheelPoint}>
                        {wheelGiftBusy ? "Invio in corso…" : "Dona 1 Aura · regala un giro"}
                      </button>
                      <small>Aura donate oggi: {Number(wheelDailyStatus?.points_given_today || 0)}.</small>
                    </div>
                  </details>
                  {pendingWheelGift && (
                    <div className="wheel-gift-choice">
                      <p className="section-kicker">IL PACCO È TUO DA CONSEGNARE</p>
                      <h4>Scegli chi riceverà uno strumentopolo</h4>
                      <p>La ruota ha scelto il regalo: seleziona un altro Topolone. Il tipo di strumento sarà estratto casualmente.</p>
                      <select value={wheelGiftRecipient} onChange={(event) => setWheelGiftRecipient(event.target.value)} disabled={wheelBusy}>
                        <option value="">Scegli il destinatario…</option>
                        {wheelPlayers.filter((player) => player.id !== session.user.id).map((player) => (
                          <option value={player.id} key={player.id}>{player.username}</option>
                        ))}
                      </select>
                      <button className="primary full" disabled={wheelBusy || !wheelGiftRecipient}
                        onClick={() => completeWheelGift(pendingWheelGift)}>
                        Consegna il regalo
                      </button>
                    </div>
                  )}
                </div>

                <section className="wheel-prize-guide">
                  <div className="section-title-row">
                    <div><p className="section-kicker">GLI SPICCHI DEL DESTINO</p><h3>Premi e scherzi del Grinch</h3></div>
                    <span className="section-symbol">🎁</span>
                  </div>
                  <div className="wheel-prize-grid">
                    {wheelSegments.map((segment) => (
                      <div className={`wheel-prize-item ${segment.tone}`} key={segment.key}>
                        <span className="wheel-prize-number">{segment.index + 1}</span>
                        <span className="wheel-prize-emoji">{segment.emoji}</span>
                        <div><strong>{segment.label}</strong><small>{segment.weight}% di probabilità</small></div>
                      </div>
                    ))}
                  </div>
                  <p className="wheel-rare-note">Le dimensioni degli spicchi rispecchiano le probabilità effettive: i premi più rari possono essere sottilissimi e non riportare l'etichetta sulla ruota. Le percentuali sono indicate qui sopra. Il Soffocotto ha lo 0,05% di probabilità, mentre la carta Omega è il premio più raro: 0,005% per giro. La carta Omega viene scelta casualmente tra quelle disponibili nel catalogo.</p>
                </section>

                <section className="wheel-history-section">
                  <div className="section-title-row">
                    <div><p className="section-kicker">IL TUO ALBUM NATALIZIO</p><h3>I tuoi giri</h3></div>
                  </div>
                  <div className="wheel-spin-history">
                    {ownWheelSpins.map((spin) => (
                      <article className="wheel-spin-history-item" key={spin.id}>
                        <span>#{spin.spin_number}</span>
                        <div><strong>{spin.prize_label}</strong><small>{formatDate(spin.created_at)}</small></div>
                        <b>{spin.prize_type === "points"
                          ? `${Number(spin.points_delta) > 0 ? "+" : ""}${spin.points_delta} pt`
                          : spin.prize_type === "free_pack" ? "BUSTINA APERTA"
                            : spin.prize_type === "omega_card" ? "OMEGA AGGIUNTA"
                              : spin.prize_type === "tool" ? "STRUMENTO VINTO"
                                : spin.gift_completed_at ? "REGALO CONSEGNATO" : "DA CONSEGNARE"}</b>
                      </article>
                    ))}
                    {ownWheelSpins.length === 0 && <p className="muted">Non hai ancora girato la ruota. Il primo giro ti aspetta!</p>}
                  </div>
                </section>
              </>
            ) : (
              <div className="wheel-closed-state">
                <div className="wheel-closed-icon">🎡</div>
                <h3>La ruota è a riposo</h3>
                <p>Le ruote vengono attivate periodicamente dall’Admin. Quando una nuova edizione sarà aperta avrai 5 giri gratuiti al giorno, che diventano 10 se il tuo saldo Aura è inferiore a 60; restano disponibili anche gli eventuali giri extra ricevuti in dono.</p>
              </div>
            )}
          </section>
        )}

        {!loading && tab === "bingo" && (
          <Suspense fallback={<PageLoadingFallback />}>
            <BingoPage
              session={session}
              profile={profile}
              onWalletUpdate={refreshDashboardData}
            />
          </Suspense>
        )}

        {!loading && tab === "bets" && !bettingDataLoaded && (
          <PageLoadingFallback />
        )}
        {!loading && tab === "bets" && bettingDataLoaded && (
          <section className="dashboard-section betting-page">
            <div className="betting-heading">
              <div>
                <p className="section-kicker">IL TAVOLO DEL DESTINO</p>
                <h2>Scommesse</h2>
                <p className="section-hint">Metti in gioco le tue Aura. La sorte premia chi ci vede lungo.</p>
              </div>
              <div className="bet-wallet-card">
                <span>IL TUO PORTAFOGLIO</span>
                <strong>{auraBalance} <small>Aura</small></strong>
                <em>Aura disponibili</em>
              </div>
            </div>

            <div className="betting-rules">
              <strong>Come funziona</strong>
              <span>Ogni iscritto parte con 20 Aura. Le Aura puntate restano impegnate fino all'esito. Il premio personale parte da x2,0 e cresce di x0,5 ogni 30 giorni completi dalla tua puntata, fino a un massimo di x8,0 dopo 360 giorni. In aggiunta ricevi la tua quota del montepremi, diviso tra i vincitori in proporzione alla puntata.</span>
            </div>

            <section className="dashboard-section">
              <div className="section-title-row">
                <div>
                  <p className="section-kicker">IL BANCO È APERTO</p>
                  <h2>Scommesse disponibili <span className="section-count">{bettingQuestions.filter((bet) => bet.status === "open" && new Date(bet.closes_at) > new Date()).length}</span></h2>
                  <p className="section-hint">Una sola puntata per persona su ogni proposta.</p>
                </div>
                <span className="section-symbol betting-symbol">♙</span>
              </div>
              <div className="betting-grid">
                {bettingQuestions.filter((bet) => bet.status === "open" && new Date(bet.closes_at) > new Date()).map((bet) => {
                  const existing = betEntries.find((entry) => entry.bet_id === bet.id);
                  const draft = betDrafts[bet.id] || { stake: "1", choice: "", text: "" };
                  return (
                    <article className="bet-card" key={bet.id}>
                      <div className="bet-card-top">
                        <span className="prediction-type">{bet.question_type === "choice" ? "SCOMMESSA A SCELTA" : "SCOMMESSA APERTA"}</span>
                        <span className="status-chip open-chip">APERTA</span>
                      </div>
                      <h3>{bet.title}</h3>
                      {bet.description && <p className="prediction-description">{bet.description}</p>}
                      {existing ? (
                        <div className="bet-already-placed">
                          <span className={existing.voided ? "status-chip closed-chip" : "status-chip waiting-chip"}>
                            {existing.voided ? "ANNULLATA DA SMARMELLATA" : "PUNTATA BLOCCATA"}
                          </span>
                          <p>Hai puntato <strong>{existing.stake} Aura</strong> su:</p>
                          <strong>{existing.answer_choice || existing.answer_text}</strong>
                          <small>{existing.voided ? "La puntata è stata restituita al tuo portafoglio." : "Attendi la chiusura e la decisione dell'Admin."}</small>
                          {!existing.voided && (
                            <small>Coefficiente maturato: x{getBetRewardMultiplier(existing.submitted_at).toFixed(1)} · aumenta di x0,5 ogni 30 giorni, fino a x8,0.</small>
                          )}
                        </div>
                      ) : (
                        <>
                          {bet.question_type === "choice" ? (
                            <div className="prediction-options">
                              {(bet.options || []).map((option, index) => (
                                <label className={`prediction-option ${draft.choice === option ? "chosen" : ""}`} key={option}>
                                  <input
                                    type="radio"
                                    name={`bet-${bet.id}`}
                                    checked={draft.choice === option}
                                    disabled={busy}
                                    onChange={() => setBetDrafts({ ...betDrafts, [bet.id]: { ...draft, choice: option } })}
                                  />
                                  <span className="option-letter">{String.fromCharCode(65 + index)}</span>
                                  <span>{option}</span>
                                </label>
                              ))}
                            </div>
                          ) : (
                            <label className="bet-answer-label">La tua previsione
                              <textarea
                                className="prediction-textarea"
                                rows="3"
                                value={draft.text}
                                disabled={busy}
                                placeholder="Scrivi la tua risposta…"
                                onChange={(event) => setBetDrafts({ ...betDrafts, [bet.id]: { ...draft, text: event.target.value } })}
                              />
                            </label>
                          )}
                          <div className="bet-stake-row">
                            <label>Aura da puntare
                              <input
                                type="number"
                                min="1"
                                max={auraBalance}
                                step="1"
                                value={draft.stake}
                                disabled={busy || auraBalance < 1}
                                onChange={(event) => setBetDrafts({ ...betDrafts, [bet.id]: { ...draft, stake: event.target.value } })}
                              />
                            </label>
                            <div className="stake-available"><small>Disponibili</small><strong>{auraBalance} Aura</strong></div>
                          </div>
                          <button
                            className="primary prediction-submit"
                            disabled={busy || auraBalance < 1}
                            onClick={() => placeWager(bet)}
                          >
                            Conferma la puntata <span>✦</span>
                          </button>
                        </>
                      )}
                      <div className="prediction-footer">
                        <span className="reward-label">MONTEPREMI COMUNE</span>
                        <span className="deadline-label">Chiude: {formatDate(bet.closes_at)}</span>
                      </div>
                    </article>
                  );
                })}
                {bettingQuestions.filter((bet) => bet.status === "open" && new Date(bet.closes_at) > new Date()).length === 0 && (
                  <div className="empty-state betting-empty">
                    <span className="empty-icon">☾</span>
                    <strong>Nessuna scommessa aperta</strong>
                    <p>Quando l'Admin proporrà una nuova sfida, la troverai qui.</p>
                  </div>
                )}
              </div>
            </section>

            <section className="dashboard-section">
              <div className="section-title-row">
                <div>
                  <p className="section-kicker">IL TUO REGISTRO</p>
                  <h2>Le tue scommesse <span className="section-count">{betEntries.length}</span></h2>
                  <p className="section-hint">Puntate, esiti e ricompense ottenute.</p>
                </div>
                <span className="section-symbol answered-symbol">✧</span>
              </div>
              <div className="bet-history-list">
                {betEntries.map((entry) => {
                  const bet = bettingQuestions.find((item) => item.id === entry.bet_id);
                  const resolved = bet?.status === "resolved";
                  const cancelled = bet?.status === "cancelled";
                  return (
                    <article className="bet-history-card" key={entry.id}>
                      <div className="bet-history-main">
                        <span className={`status-chip ${cancelled || entry.voided ? "closed-chip" : resolved ? (entry.is_winner ? "graded-chip" : "closed-chip") : "waiting-chip"}`}>
                          {entry.voided ? "ANNULLATA DA SMARMELLATA" : cancelled ? "RIMBORSATA" : resolved ? (entry.is_winner ? "VINCENTE" : "NON VINCENTE") : (bet && new Date(bet.closes_at) <= new Date() ? "IN ATTESA DI ESITO" : "PUNTATA ATTIVA")}
                        </span>
                        <h3>{bet?.title || "Scommessa"}</h3>
                        <p>La tua previsione: <strong>{entry.answer_choice || entry.answer_text}</strong></p>
                        <small>Hai puntato {entry.stake} Aura</small>
                        {!cancelled && !entry.voided && (
                          <small>
                            Coefficiente premio: x{(resolved
                              ? Number(entry.reward_multiplier ?? 2)
                              : getBetRewardMultiplier(entry.submitted_at)
                            ).toFixed(1)}
                            {resolved
                              ? ` · attesa effettiva: ${entry.reward_wait_days ?? 0} giorni`
                              : " · in crescita di x0,5 ogni 30 giorni completi, fino a x8,0"}
                          </small>
                        )}
                      </div>
                      <div className="bet-history-payout">
                        <span>{cancelled ? "RIMBORSO" : resolved ? (entry.is_winner ? "VINCITA" : "PUNTATA PERSA") : "POTENZIALE"}</span>
                        <strong className={resolved && !entry.is_winner && !cancelled && !entry.voided ? "transaction-negative" : "transaction-positive"}>
                          {entry.voided ? `+${entry.payout} pt` : cancelled ? `+${entry.payout} pt` : resolved ? (entry.is_winner ? `+${entry.payout} pt` : `-${entry.stake} pt`) : "—"}
                        </strong>
                      </div>
                    </article>
                  );
                })}
                {betEntries.length === 0 && (
                  <div className="empty-state">
                    <span className="empty-icon">◇</span>
                    <strong>Non hai ancora scommesso</strong>
                    <p>Le tue prime puntate appariranno qui.</p>
                  </div>
                )}
              </div>
            </section>

            <section className="dashboard-section bet-ledger-section">
              <div className="section-title-row">
                <div>
                  <p className="section-kicker">TRACCE DEL PORTAFOGLIO</p>
                  <h2>Movimenti Aura</h2>
                  <p className="section-hint">Ogni credito e ogni puntata restano registrati.</p>
                </div>
              </div>
              <div className="bet-transactions">
                {betTransactions.map((transaction) => (
                  <div className="bet-transaction" key={transaction.id}>
                    <span className="transaction-icon">{transaction.amount > 0 ? "✦" : "↘"}</span>
                    <div className="transaction-copy">
                      <strong>{transaction.note}</strong>
                      <small>{formatDate(transaction.created_at)}</small>
                    </div>
                    <b className={transaction.amount > 0 ? "transaction-positive" : "transaction-negative"}>
                      {transaction.amount > 0 ? "+" : ""}{transaction.amount} pt
                    </b>
                  </div>
                ))}
                {betTransactions.length === 0 && <p className="muted">Nessun movimento registrato.</p>}
              </div>
            </section>
          </section>
        )}


        {!loading && tab === "store" && (
          <section className="dashboard-section ability-page">
            <div className="section-title-row">
              <div>
                <p className="section-kicker">IL MERCATO DEGLI ARCANI</p>
                <h2>Strumentopoli da comprare</h2>
                <p className="section-hint">Con un saldo fino a 90 Aura (inclusi), gli strumenti costano il loro prezzo base: nessuna inflazione. Da 91 Aura si attivano l’inflazione comunitaria e quella personale; se resti inattivo, l’inflazione si riduce gradualmente.</p>
              </div>
              <span className="section-symbol betting-symbol">⚒</span>
            </div>
            <div className="ability-wallet">
              <span>AURA SPENDIBILE</span>
              <strong>{auraBalance} Aura</strong>
            </div>
            <div className="ability-inflation-panel">
              <div className="ability-inflation-heading">
                <div>
                  <span>INFLAZIONE APPLICATA AL TUO LISTINO</span>
                  <small>
                    Aura community generate: {Number(abilityEconomy?.community_aura_generated || 0).toLocaleString("it-IT")}
                    · Aura personali guadagnate: {Number(abilityEconomy?.personal_aura_generated || 0).toLocaleString("it-IT")}
                  </small>
                </div>
                <strong>+{Number(abilityEconomy?.inflation_percent || 0).toFixed(2)}%</strong>
              </div>
              <p className="ability-inflation-threshold">
                {abilityEconomy?.inflation_active
                  ? `Saldo di ${Number(abilityEconomy?.wallet_balance ?? auraBalance).toLocaleString("it-IT")} Aura: inflazione attiva. Scendendo a 90 Aura o meno, i rincari vengono sospesi.`
                  : `Inflazione sospesa: con un saldo fino a 90 Aura paghi il prezzo base degli strumenti. Il rincaro si attiva quando raggiungi 91 Aura.`}
              </p>
              <div className="ability-inflation-breakdown">
                <div>
                  <small>COMPONENTE COMUNITARIA</small>
                  <strong>+{Number(abilityEconomy?.community_inflation_percent || 0).toFixed(2)}%</strong>
                  <span>{Number(abilityEconomy?.community_inflation_steps || 0)} gradini attivi</span>
                </div>
                <div>
                  <small>COMPONENTE PERSONALE</small>
                  <strong>+{Number(abilityEconomy?.personal_inflation_percent || 0).toFixed(2)}%</strong>
                  <span>{Number(abilityEconomy?.personal_inflation_steps || 0)} gradini attivi</span>
                </div>
                <div>
                  <small>LA TUA INATTIVITÀ</small>
                  <strong>{Number(abilityEconomy?.inactivity_hours || 0)}h {Number(abilityEconomy?.inactivity_minutes || 0)}m</strong>
                  <span>Prossimo calo tra {Number(abilityEconomy?.hours_until_next_decay || 0)}h {Number(abilityEconomy?.minutes_until_next_decay || 0)}m</span>
                  <span>Gradini già rimossi: {Number(abilityEconomy?.persisted_inflation_decay_steps || 0)}</span>
                </div>
              </div>
              <p>
                La componente comunitaria cresce dell’{Number(abilityEconomy?.inflation_rate_per_step_percent || 1).toLocaleString("it-IT")}% al primo traguardo di {Number(abilityEconomy?.inflation_step_aura || 250).toLocaleString("it-IT")} Aura generate. Ogni gradino successivo richiede 250 Aura in più: 500, 750, 1.000 e così via. La componente personale segue la stessa progressione sui tuoi guadagni individuali.
              </p>
              <p>
                Per ogni periodo completo di {Number(abilityEconomy?.inflation_decay_hours || 12)} ore consecutive senza guadagni né spese, viene rimosso un gradino da entrambe le componenti. Il timer è mostrato in ore e minuti. I gradini già rimossi restano acquisiti anche quando torni attivo: un nuovo incasso o una spesa riavvia soltanto il timer.
              </p>
              <small>
                Prossimo aumento comunitario: tra {Number(abilityEconomy?.aura_to_next_inflation || 0).toLocaleString("it-IT")} Aura generate.
                · Prossimo aumento personale: tra {Number(abilityEconomy?.personal_aura_to_next_inflation || 0).toLocaleString("it-IT")} Aura guadagnate.
              </small>
            </div>
            <div className="ability-grid">
              {abilityCatalog.map((item) => {
                const owned = userAbilities.filter((ability) =>
                  ability.ability_code === item.code &&
                  (ability.status === "purchased" ||
                    (ability.status === "active" &&
                      (!ability.expires_at || new Date(ability.expires_at) > new Date())))
                ).length;
                return (
                  <article className="ability-card" key={item.code}>
                    <div className="ability-card-top">
                      <span className="prediction-type">ABILITÀ SPECIALE</span>
                      <strong className="ability-price">{item.price} Aura</strong>
                    </div>
                    <h3>{item.name}</h3>
                    <p>{item.description}</p>
                    {Number(item.base_price) !== Number(item.price) && (
                      <small className="ability-base-price">Prezzo base: {item.base_price} Aura</small>
                    )}
                    {owned > 0 && <span className="ability-owned">Nel tuo inventario: {owned}</span>}
                    <button className="primary prediction-submit" disabled={busy || auraBalance < item.price} onClick={() => buyAbility(item)}>
                      {auraBalance < item.price ? "Aura insufficiente" : `Compra per ${item.price} Aura`} <span>✦</span>
                    </button>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {!loading && tab === "lab" && (
          <section className="dashboard-section ability-page">
            <div className="section-title-row">
              <div>
                <p className="section-kicker">OFFICINA DEL DESTINO</p>
                <h2>Laboratorio dei Topoloni</h2>
                <p className="section-hint">Qui puoi attivare gli strumenti acquistati e controllare quelli già in funzione.</p>
              </div>
              <span className="section-symbol answered-symbol">⚗</span>
            </div>

            <div className="ability-lab-list">
              {groupedUserAbilities.map((group) => {
                const item = abilityCatalog.find((catalogItem) => catalogItem.code === group.ability_code);
                const copies = group.items;
                const purchasedCopies = copies.filter((copy) => copy.status === "purchased");
                const activeCopies = copies.filter((copy) =>
                  copy.status === "active" &&
                  (!copy.expires_at || new Date(copy.expires_at) > new Date())
                );
                const expiredCopies = copies.filter((copy) =>
                  copy.status === "active" &&
                  copy.expires_at &&
                  new Date(copy.expires_at) <= new Date()
                );
                const activationAbility = purchasedCopies[0] || null;
                const activeMacumba = userAbilities.find((ownedAbility) =>
                  ownedAbility.ability_code === "macumba" &&
                  ownedAbility.status === "active" &&
                  ownedAbility.expires_at &&
                  new Date(ownedAbility.expires_at) > new Date()
                );
                const macumbaWaitingForExpiration = group.ability_code === "macumba" &&
                  Boolean(activationAbility) &&
                  Boolean(activeMacumba);
                const targetId = activationAbility ? (abilityTargets[activationAbility.id] || "") : "";

                return (
                  <article className="ability-card lab-ability-card" key={group.ability_code}>
                    <div className="ability-card-top">
                      <span className="status-chip waiting-chip">
                        {copies.length} {copies.length === 1 ? "UNITÀ" : "UNITÀ TOTALI"}
                      </span>
                      <div className="ability-lab-counts">
                        {purchasedCopies.length > 0 && (
                          <span className="status-chip waiting-chip">
                            {purchasedCopies.length} disponibili
                          </span>
                        )}
                        {activeCopies.length > 0 && (
                          <span className="status-chip open-chip">
                            {activeCopies.length} attive
                          </span>
                        )}
                        {expiredCopies.length > 0 && (
                          <span className="status-chip closed-chip">
                            {expiredCopies.length} scadute
                          </span>
                        )}
                      </div>
                    </div>
                    <h3>{group.ability_code === "sbugbata_tecnofolle" ? "Sbugbata Tecnofolle" : item?.name || group.ability_code}</h3>
                    <p>{group.ability_code === "sbugbata_tecnofolle"
                      ? "Trasformazione di 3 Sbugbate Finali: colpisce un solo Topolone con potenza tripla, fino ad azzerarne l'Aura disponibile. Lo scudo automatico Sbugbata di 72 ore la respinge."
                      : item?.description || "Strumento speciale."}</p>
                    <small className="ability-owned">
                      Nel tuo inventario: {copies.length} {copies.length === 1 ? "copia" : "copie"}
                    </small>

                    {macumbaWaitingForExpiration && (
                      <div className="ability-active-note">
                        <small>Hai già una Macumba attiva. Le altre {purchasedCopies.length === 1 ? "copie acquistate restano" : "copie acquistate restano"} in attesa della scadenza ({formatDate(activeMacumba.expires_at)}).</small>
                      </div>
                    )}

                    {activeCopies.map((activeAbility) => {
                      const activeTarget = leaderboard.find((player) => player.user_id === activeAbility.target_user_id);
                      if (group.ability_code === "macumba") {
                        return (
                          <div className="ability-active-note" key={activeAbility.id}>
                            Bersaglio: <strong>{activeTarget?.username || "Topolone selezionato"}</strong>
                            <small>Per un mese: nelle Sfide da 90 secondi il bersaglio perde un punto per risposta; a Tokyo parte con 4 vite, in UNO inizia con una carta in più e a Risiko riceve un rinforzo in meno al primo turno.</small>
                            <small>Ogni penalità effettiva ti accredita +1 Aura nel portafoglio.</small>
                            <small>Termina il {formatDate(activeAbility.expires_at)}.</small>
                          </div>
                        );
                      }
                      if (group.ability_code === "dignita") {
                        return <div className="ability-active-note" key={activeAbility.id}>Dignità è attiva: la prossima puntata persa verrà rimborsata automaticamente.</div>;
                      }
                      if (group.ability_code === "non_e_dignitoso") {
                        return <div className="ability-active-note" key={activeAbility.id}>Protezione pronta: il prossimo effetto di un'abilità diretto contro di te verrà annullato.</div>;
                      }
                      if (group.ability_code === "sono_batman") {
                        return <div className="ability-active-note" key={activeAbility.id}>Sei invisibile ai radar Prep Time e Massimo Boldi. Il primo radar che ti intercetta consuma una copia di questa protezione; poi torni visibile.</div>;
                      }
                      return <div className="ability-active-note" key={activeAbility.id}>Unità attiva.</div>;
                    })}

                    {activationAbility && ["macumba", "stalking", "pioggia_di_tunori", "sbugbata_tecnofolle", "trollata", "cacca_ad_orologia", "scaccolata"].includes(group.ability_code) && (
                      <label className="ability-target-select">Scegli il Topolone
                        <select
                          value={targetId}
                          disabled={busy || macumbaWaitingForExpiration || leaderboard.filter((player) => player.user_id !== session.user.id).length === 0}
                          onChange={(event) => setAbilityTargets({ ...abilityTargets, [activationAbility.id]: event.target.value })}
                        >
                          <option value="">Seleziona un giocatore</option>
                          {leaderboard.filter((player) => player.user_id !== session.user.id).map((player) => (
                            <option key={player.user_id} value={player.user_id}>{player.username}</option>
                          ))}
                        </select>
                      </label>
                    )}

                    {activationAbility && group.ability_code === "smarmellata" && (
                      <label className="ability-target-select">Scegli la puntata da annullare
                        <select
                          value={abilityTargets[activationAbility.id] || ""}
                          disabled={busy || smarmellataTargets.length === 0}
                          onChange={(event) => setAbilityTargets({ ...abilityTargets, [activationAbility.id]: event.target.value })}
                        >
                          <option value="">Seleziona una puntata</option>
                          {smarmellataTargets.map((target) => (
                            <option key={target.entry_id} value={target.entry_id}>
                              {target.username} · {target.bet_title} · {target.stake} pt
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {activationAbility && group.ability_code === "smarmellata" && smarmellataTargets.length === 0 && (
                      <small className="muted">Non ci sono puntate attive di altri utenti da annullare.</small>
                    )}

                    {group.ability_code === "sbugbata_finale" && purchasedCopies.length >= 3 && (
                      <div className="ability-active-note">
                        <small>Puoi forgiare {Math.floor(purchasedCopies.length / 3)} {Math.floor(purchasedCopies.length / 3) === 1 ? "unità" : "unità"} di Sbugbata Tecnofolle usando 3 copie disponibili per ciascuna.</small>
                        <button
                          className="primary prediction-submit"
                          disabled={busy}
                          onClick={craftSbugbataTecnofolle}
                        >
                          Trasforma 3 Sbugbate Finali <span>✦</span>
                        </button>
                      </div>
                    )}

                    {activationAbility && (
                      <button
                        className="primary prediction-submit"
                        disabled={busy ||
                          macumbaWaitingForExpiration ||
                          (["macumba", "stalking", "pioggia_di_tunori", "sbugbata_tecnofolle", "trollata", "cacca_ad_orologia", "scaccolata"].includes(group.ability_code) && !targetId) ||
                          (group.ability_code === "smarmellata" && !(abilityTargets[activationAbility.id] || ""))}
                        onClick={() => activateAbility(
                          activationAbility,
                          ["macumba", "stalking", "pioggia_di_tunori", "sbugbata_tecnofolle", "trollata", "cacca_ad_orologia", "scaccolata"].includes(group.ability_code) ? targetId || null : null,
                          group.ability_code === "smarmellata" ? abilityTargets[activationAbility.id] || null : null
                        )}
                      >
                        {macumbaWaitingForExpiration ? "In attesa della scadenza"
                          : group.ability_code === "stalking" ? "Attiva una copia e visualizza le risposte"
                          : group.ability_code === "macumba" ? "Attiva una copia di Macumba"
                          : group.ability_code === "dignita" ? "Attiva una copia di Dignità"
                          : group.ability_code === "non_e_dignitoso" ? "Attiva una copia di protezione"
                          : group.ability_code === "massimo_boldi" ? "Scansiona gli scudi"
                          : group.ability_code === "trollata" ? "Attiva Trollata su un Topolone"
                          : group.ability_code === "cacca_ad_orologia" ? "Attiva Cacca ad orologeria su un Topolone"
                          : group.ability_code === "scaccolata" ? "Attiva Scaccolata su un Topolone"
                          : group.ability_code === "pioggia_di_tunori" ? "Disattiva tutti gli scudi"
                          : group.ability_code === "prep_time" ? "Attiva Prep Time"
                          : group.ability_code === "sono_batman" ? "Attiva una copia di invisibilità"
                          : group.ability_code === "scooter" ? "Mostra la classifica Aura"
                          : group.ability_code === "dentro_il_prepuzio" ? "Recupera l'Aura persa"
                          : group.ability_code === "sbugbata_finale" ? "Attiva Sbugbata finale"
                          : group.ability_code === "sbugbata_tecnofolle" ? "Colpisci un solo Topolone"
                          : group.ability_code === "smarmellata" ? "Annulla la puntata selezionata"
                          : "Attiva una copia"} <span>✦</span>
                      </button>
                    )}
                  </article>
                );
              })}
              {groupedUserAbilities.length === 0 && (
                <div className="empty-state">
                  <span className="empty-icon">⚗</span>
                  <strong>Il laboratorio è vuoto</strong>
                  <p>Acquista uno strumento in Strumentopoli per poterlo attivare qui.</p>
                </div>
              )}
            </div>

            {stalkingResults && (
              <section className="dashboard-section stalking-results">
                <div className="section-title-row">
                  <div>
                    <p className="section-kicker">FASCICOLO RISERVATO</p>
                    <h2>Risposte di {stalkingResults.target_username}</h2>
                    <p className="section-hint">Questo fascicolo è il risultato dell'unico utilizzo di Stalking.</p>
                  </div>
                </div>
                <div className="stalking-answer-list">
                  {(stalkingResults.answers || []).map((answer, index) => (
                    <article className="stalking-answer-card" key={`${answer.question_title}-${index}`}>
                      <strong>{answer.question_title}</strong>
                      <p>{answer.answer || "Risposta non disponibile"}</p>
                      <small>
                        {answer.is_correct === true ? "Corretta" : answer.is_correct === false ? "Sbagliata" : answer.points !== null ? `Valutata: ${answer.points} pt` : "In attesa di valutazione"}
                        {" · "}{formatDate(answer.submitted_at)}
                      </small>
                    </article>
                  ))}
                  {(stalkingResults.answers || []).length === 0 && <p className="muted">Questo Topolone non ha ancora inviato risposte.</p>}
                </div>
              </section>
            )}

            {scooterResults && (
              <section className="dashboard-section stalking-results scooter-results">
                <div className="section-title-row">
                  <div>
                    <p className="section-kicker">STRUMENTO CONSUMATO · REPORT RISERVATO</p>
                    <h2>Scooter · Classifica Aura</h2>
                    <p className="section-hint">
                      Fotografia privata dei saldi Aura al momento dell'attivazione. I valori sono visibili soltanto a chi ha utilizzato Scooter.
                    </p>
                  </div>
                </div>
                <div className="prep-time-summary">
                  <div><strong>{(scooterResults.players || []).length}</strong><span>Topoloni in classifica</span></div>
                  <div><strong>{scooterResults.scanned_at ? formatDate(scooterResults.scanned_at) : "—"}</strong><span>Rilevazione</span></div>
                </div>
                <div className="leaderboard-table-wrap">
                  <table className="leaderboard-table">
                    <thead>
                      <tr><th>Posizione</th><th>Topolone</th><th>Aura disponibile</th></tr>
                    </thead>
                    <tbody>
                      {(scooterResults.players || []).map((player) => (
                        <tr key={player.position}>
                          <td>
                            <span className={player.position <= 3 ? `rank-medal rank-${player.position}` : "rank-number"}>
                              {player.position === 1 ? "👑" : player.position === 2 ? "🥈" : player.position === 3 ? "🥉" : player.position}
                            </span>
                          </td>
                          <td><strong>{player.username || "Topolone"}</strong></td>
                          <td className="aura-points">{Number(player.aura || 0).toLocaleString("it-IT")} <small>Aura</small></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {(scooterResults.players || []).length === 0 && (
                    <div className="empty-state compact-empty"><strong>Classifica vuota</strong></div>
                  )}
                </div>
              </section>
            )}

            {prepTimeResults && (
              <section className="dashboard-section stalking-results prep-time-results">
                <div className="section-title-row">
                  <div>
                    <p className="section-kicker">STRUMENTO CONSUMATO · REPORT RISERVATO</p>
                    <h2>Prep Time · Inventario globale</h2>
                    <p className="section-hint">
                      Fotografia degli strumenti disponibili al momento dell'attivazione. Gli strumenti consumati e quelli scaduti sono esclusi.
                    </p>
                  </div>
                </div>
                <div className="prep-time-summary">
                  <div><strong>{prepTimeResults.players?.length || 0}</strong><span>Topoloni</span></div>
                  <div><strong>{(prepTimeResults.players || []).filter((player) => Number(player.total_tools) > 0).length}</strong><span>con strumenti</span></div>
                  <div><strong>{(prepTimeResults.players || []).reduce((sum, player) => sum + (Number(player.total_tools) || 0), 0)}</strong><span>strumenti totali</span></div>
                </div>
                <div className="prep-time-player-list">
                  {(prepTimeResults.players || []).map((player) => (
                    <article className="prep-time-player-card" key={player.username}>
                      <div className="prep-time-player-heading">
                        <strong>{player.username || "Topolone"}</strong>
                        <span>{Number(player.total_tools) || 0} {Number(player.total_tools) === 1 ? "strumento" : "strumenti"}</span>
                      </div>
                      {(player.tools || []).length > 0 ? (
                        <div className="prep-time-tool-list">
                          {player.tools.map((tool) => (
                            <div className="prep-time-tool-row" key={tool.code}>
                              <strong>{tool.name || tool.code}</strong>
                              <span>{Number(tool.count) || 0} {Number(tool.count) === 1 ? "copia" : "copie"}</span>
                              <small>
                                {Number(tool.available) || 0} disponibili · {Number(tool.active) || 0} attivi
                              </small>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="prep-time-no-tools">Nessuno strumento disponibile o attivo.</p>
                      )}
                    </article>
                  ))}
                  {(prepTimeResults.players || []).length === 0 && (
                    <p className="muted">Non risultano Topoloni nell'inventario.</p>
                  )}
                </div>
              </section>
            )}
          </section>
        )}

        {!loading && tab === "lab" && massimoBoldiResults && (
          <section className="dashboard-section stalking-results prep-time-results massimo-boldi-results">
            <div className="section-title-row">
              <div>
                <p className="section-kicker">STRUMENTO CONSUMATO · REPORT RISERVATO</p>
                <h2>Massimo Boldi · Radar degli scudi</h2>
                <p className="section-hint">
                  Fotografia di tutte le protezioni globali, degli scudi temporanei di JumanJi e degli scudi Strumentopoli ancora attivi al momento dell'attivazione.
                  {massimoBoldiResults.scanned_at ? ` Rilevazione: ${formatDate(massimoBoldiResults.scanned_at)}.` : ""}
                </p>
              </div>
            </div>
            <div className="prep-time-summary">
              <div>
                <strong>{(massimoBoldiResults.players || []).length}</strong>
                <span>Topoloni individuati</span>
              </div>
              <div>
                <strong>{(massimoBoldiResults.players || []).filter((player) => player.sbugbata_shield_active).length}</strong>
                <span>con scudo Sbugbata</span>
              </div>
              <div>
                <strong>{(massimoBoldiResults.players || []).filter((player) => player.smarmellata_shield_active).length}</strong>
                <span>con scudo Smarmellata</span>
              </div>
              <div>
                <strong>{(massimoBoldiResults.players || []).filter((player) => player.trollata_shield_active).length}</strong>
                <span>con scudo Trollata</span>
              </div>
              <div>
                <strong>{(massimoBoldiResults.players || []).filter((player) => player.cacca_ad_orologia_shield_active).length}</strong>
                <span>con scudo Cacca ad orologeria</span>
              </div>
              <div>
                <strong>{(massimoBoldiResults.players || []).filter((player) => player.scaccolata_shield_active).length}</strong>
                <span>con scudo Scaccolata</span>
              </div>
              <div>
                <strong>{(massimoBoldiResults.players || []).filter((player) => player.non_e_dignitoso_active).length}</strong>
                <span>con Non è dignitoso</span>
              </div>
              <div>
                <strong>{(massimoBoldiResults.players || []).filter((player) => player.jumanji_sbugbata_shield_active).length}</strong>
                <span>con scudo JumanJi Sbugbata</span>
              </div>
              <div>
                <strong>{(massimoBoldiResults.players || []).filter((player) => player.jumanji_smarmellata_shield_active).length}</strong>
                <span>con scudo JumanJi Smarmellata</span>
              </div>
            </div>
            <div className="prep-time-player-list">
              {(massimoBoldiResults.players || []).map((player) => (
                <article className="prep-time-player-card" key={player.username}>
                  <div className="prep-time-player-heading">
                    <strong>{player.username || "Topolone"}</strong>
                    <span>{Number(player.shield_count) || 0} {Number(player.shield_count) === 1 ? "protezione" : "protezioni"}</span>
                  </div>
                  <div className="prep-time-tool-list">
                    {player.sbugbata_shield_active && (
                      <div className="prep-time-tool-row">
                        <strong>Scudo Sbugbata finale</strong>
                        <span>ATTIVO</span>
                        <small>Valido fino al {formatDate(player.sbugbata_shield_expires_at)}</small>
                      </div>
                    )}
                    {player.smarmellata_shield_active && (
                      <div className="prep-time-tool-row">
                        <strong>Scudo Smarmellata</strong>
                        <span>ATTIVO</span>
                        <small>Valido fino al {formatDate(player.smarmellata_shield_expires_at)}</small>
                      </div>
                    )}
                    {player.trollata_shield_active && (
                      <div className="prep-time-tool-row">
                        <strong>Scudo Trollata</strong>
                        <span>ATTIVO</span>
                        <small>Valido fino al {formatDate(player.trollata_shield_expires_at)}</small>
                      </div>
                    )}
                    {player.cacca_ad_orologia_shield_active && (
                      <div className="prep-time-tool-row">
                        <strong>Scudo Cacca ad orologeria</strong>
                        <span>ATTIVO</span>
                        <small>Valido fino al {formatDate(player.cacca_ad_orologia_shield_expires_at)}</small>
                      </div>
                    )}
                    {player.scaccolata_shield_active && (
                      <div className="prep-time-tool-row">
                        <strong>Scudo Scaccolata</strong>
                        <span>ATTIVO</span>
                        <small>Valido fino al {formatDate(player.scaccolata_shield_expires_at)}</small>
                      </div>
                    )}
                    {player.non_e_dignitoso_active && (
                      <div className="prep-time-tool-row">
                        <strong>Non è dignitoso</strong>
                        <span>ATTIVO</span>
                        <small>Protezione monouso disponibile</small>
                      </div>
                    )}
                    {player.jumanji_sbugbata_shield_active && (
                      <div className="prep-time-tool-row">
                        <strong>Scudo JumanJi · Sbugbata</strong>
                        <span>ATTIVO</span>
                        <small>Valido fino al {formatDate(player.jumanji_sbugbata_shield_expires_at)}</small>
                      </div>
                    )}
                    {player.jumanji_smarmellata_shield_active && (
                      <div className="prep-time-tool-row">
                        <strong>Scudo JumanJi · Smarmellata</strong>
                        <span>ATTIVO</span>
                        <small>Valido fino al {formatDate(player.jumanji_smarmellata_shield_expires_at)}</small>
                      </div>
                    )}
                  </div>
                </article>
              ))}
              {(massimoBoldiResults.players || []).length === 0 && (
                <p className="muted">Nessun altro Topolone ha uno scudo attivo in questo momento.</p>
              )}
            </div>
          </section>
        )}

        {!loading && tab === "ranking" && (
          <section className="dashboard-section leaderboard-section ranking-page">
            <div className="section-title-row">
              <div>
                <p className="section-kicker">IL PODIO DEI TOPOLONI</p>
                <h2>Classifica generale</h2>
                <p className="section-hint">La graduatoria è ordinata in base al saldo Aura disponibile. Sono visibili soltanto le posizioni, non i saldi individuali.</p>
              </div>
              <button className="ghost refresh-button" onClick={loadData}>↻ Aggiorna</button>
            </div>
            {renderLeaderboard()}
          </section>
        )}

        {!loading && tab === "admin" && profile?.role === "admin" && (
          <section className="admin-layout">
            <details className="panel admin-fold admin-fold-wide">
              <summary className="admin-fold-summary">
                <span className="admin-fold-heading">
                  <span className="eyebrow">GESTIONE PACCHETTO CIFRATO</span>
                  <strong>Autorizza un nuovo download</strong>
                </span>
                <span className="admin-fold-indicator" aria-hidden="true" />
              </summary>
              <div className="admin-fold-content">
                <p className="muted">Ogni utente può scaricare il pacchetto una sola volta. Se ha perso la copia locale, selezionalo qui per concedergli un ulteriore tentativo. L'autorizzazione viene consumata dal server.</p>
                {encryptedPackAdminError && <p className="notice" role="alert">{encryptedPackAdminError}</p>}
                {encryptedPackAdminLoading ? (
                  <div className="loading-panel">Caricamento dello stato dei download…</div>
                ) : (
                  <form className="stack" onSubmit={grantEncryptedCardPackDownload}>
                    <label>Utente
                      <select required value={encryptedPackGrantUserId} onChange={(event) => setEncryptedPackGrantUserId(event.target.value)}>
                        <option value="">Seleziona utente</option>
                        {encryptedPackDownloadRows.map((row) => (
                          <option key={row.user_id} value={row.user_id}>
                            {row.username} · {row.downloaded_at ? "già scaricato" : "non ancora scaricato"} · autorizzazioni extra: {Number(row.additional_downloads || 0)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {(() => {
                      const selected = encryptedPackDownloadRows.find((row) => row.user_id === encryptedPackGrantUserId);
                      if (!selected) return null;
                      return (
                        <p className="muted">
                          {selected.downloaded_at
                            ? "Primo download registrato: " + formatDate(selected.downloaded_at)
                            : "Nessun download completato registrato."}
                          {selected.pending_expires_at
                            ? " Tentativo in corso fino alle " + formatDate(selected.pending_expires_at) + "."
                            : ""}
                          {" Autorizzazioni aggiuntive disponibili: " + Number(selected.additional_downloads || 0) + "."}
                        </p>
                      );
                    })()}
                    <button className="primary" type="submit" disabled={encryptedPackGrantBusy || !encryptedPackGrantUserId}>
                      {encryptedPackGrantBusy ? "Autorizzazione…" : "Concedi un download aggiuntivo"}
                    </button>
                  </form>
                )}
              </div>
            </details>
            <details className="panel admin-fold admin-fold-wide nt-general-admin-fold" open>
              <summary className="admin-fold-summary">
                <span className="admin-fold-heading">
                  <span className="eyebrow">EVENTO POST-MANUTENZIONE</span>
                  <strong>Il ritorno del Generale</strong>
                </span>
                <span className="admin-fold-indicator" aria-hidden="true" />
              </summary>
              <div className="admin-fold-content nt-general-admin-content">
                <p className="muted">Trailer cinematografico in due sequenze: camminata con passi e primo tonfo, poi luce e titolo. Ogni account idoneo lo vedrà una sola volta quando la manutenzione sarà terminata.</p>
                <div className="nt-general-admin-status">
                  <span className={generalTeaserAdminStatus.enabled ? "nt-general-status-enabled" : "nt-general-status-disabled"}>
                    {generalTeaserAdminLoading ? "Verifica stato…" : generalTeaserAdminStatus.enabled ? "CAMPAGNA ATTIVA" : "CAMPAGNA DISATTIVATA"}
                  </span>
                  <span>{Number(generalTeaserAdminStatus.viewer_count || 0).toLocaleString("it-IT")} utenti l'hanno già visto</span>
                </div>
                {generalTeaserAdminError && <p className="notice" role="alert">{generalTeaserAdminError}</p>}
                <div className="nt-general-admin-actions">
                  <button type="button" className="primary" onClick={() => setGeneralTeaserPreview(true)}>▶ Anteprima completa</button>
                  <button
                    type="button"
                    className={generalTeaserAdminStatus.enabled ? "ghost nt-general-disable-button" : "primary"}
                    disabled={generalTeaserAdminBusy || generalTeaserAdminLoading}
                    onClick={async () => {
                      const nextEnabled = !generalTeaserAdminStatus.enabled;
                      setGeneralTeaserAdminBusy(true);
                      setGeneralTeaserAdminError("");
                      try {
                        const { data, error } = await supabase.rpc("nostratopus_admin_set_launch_teaser_enabled", { p_enabled: nextEnabled });
                        if (error) throw error;
                        setGeneralTeaserAdminStatus(data || { ...generalTeaserAdminStatus, enabled: nextEnabled });
                      } catch (error) {
                        setGeneralTeaserAdminError(error?.message || "Non è stato possibile aggiornare la campagna.");
                      } finally {
                        setGeneralTeaserAdminBusy(false);
                      }
                    }}
                  >
                    {generalTeaserAdminBusy ? "Salvataggio…" : generalTeaserAdminStatus.enabled ? "Disattiva campagna" : "Attiva per gli utenti"}
                  </button>
                </div>
                <p className="nt-general-admin-note">Consiglio: attivala mentre NostraTopus è ancora in manutenzione, poi riapri il sito. Il teaser pubblico resterà spento fino all'attivazione esplicita.</p>
              </div>
            </details>

            <Suspense fallback={<PageLoadingFallback />}>
              <SupabaseUsageMonitor supabase={supabase} />
            </Suspense>
            <details className="panel admin-fold admin-fold-wide">
              <summary className="admin-fold-summary">
                <span className="admin-fold-heading">
                  <span className="eyebrow">CORREZIONE PREVISIONI · {adminPendingPredictions.length}</span>
                  <strong>Assegna i punti e chiudi le previsioni</strong>
                </span>
                <span className="admin-fold-indicator" aria-hidden="true" />
              </summary>
              <div className="admin-fold-content">
                <p className="muted">
                  Le risposte a scelta multipla vengono corrette automaticamente usando i punti previsti dalla domanda.
                  Per le risposte libere puoi assegnare un punteggio intero, anche negativo, a ogni partecipante.
                  La chiusura registra il risultato e aggiorna classifica e archivio.
                </p>
                {adminReviewLoading ? (
                  <div className="loading-panel">Caricamento delle previsioni da correggere…</div>
                ) : adminPendingPredictions.length === 0 ? (
                  <div className="empty-state"><strong>Nessuna previsione da correggere.</strong><p>Tutte le previsioni pubblicate risultano già chiuse.</p></div>
                ) : (
                  <div className="admin-settlement-list">
                    {adminPendingPredictions.map((question) => (
                      <article className="review-card admin-settlement-card" key={question.id}>
                        <div className="review-meta admin-settlement-meta">
                          <strong>{question.title}</strong>
                          <span>{question.question_type === "choice" ? "Scelta multipla" : "Risposta libera"} · {question.pendingAnswers.length} risposte da correggere</span>
                          <span>{question.closes_at ? "Scadenza: " + formatDate(question.closes_at) : "Senza scadenza programmata"}</span>
                        </div>

                        {question.question_type === "choice" ? (
                          <>
                            <div className="admin-settlement-field">
                              <label>Risultato corretto
                                <select
                                  value={adminPredictionResults[question.id] || ""}
                                  disabled={adminReviewBusy}
                                  onChange={(event) => setAdminPredictionResults((current) => ({
                                    ...current,
                                    [question.id]: event.target.value
                                  }))}
                                >
                                  <option value="">Seleziona l'opzione vincente…</option>
                                  {(question.options || []).map((option) => (
                                    <option key={option} value={option}>{option}</option>
                                  ))}
                                </select>
                              </label>
                              <p className="muted">Ogni risposta esatta riceverà {question.points_correct} punti; le altre riceveranno 0.</p>
                            </div>
                            <div className="admin-settlement-answers">
                              {question.pendingAnswers.length > 0 ? question.pendingAnswers.map((answer) => (
                                <div className="admin-settlement-answer" key={answer.id}>
                                  <strong>{profiles.find((person) => person.id === answer.user_id)?.username || "Topolone"}</strong>
                                  <span>{answer.answer_choice || "Nessuna risposta"}</span>
                                </div>
                              )) : <p className="muted">Nessun giocatore ha ancora risposto.</p>}
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="admin-settlement-field">
                              <label>Risultato ufficiale / risposta corretta
                                <input
                                  value={adminPredictionResults[question.id] || ""}
                                  disabled={adminReviewBusy}
                                  onChange={(event) => setAdminPredictionResults((current) => ({
                                    ...current,
                                    [question.id]: event.target.value
                                  }))}
                                  placeholder="Es. 2 a 1 per la Roma"
                                />
                              </label>
                              <p className="muted">Assegna i punti manualmente: puoi compilare solo chi ha ottenuto punti. I campi lasciati vuoti valgono automaticamente 0; sono ammessi anche punteggi negativi.</p>
                            </div>
                            {question.pendingAnswers.length > 0 ? (
                              <div className="admin-settlement-answers">
                                {question.pendingAnswers.map((answer) => (
                                  <div className="admin-settlement-answer admin-open-answer" key={answer.id}>
                                    <div className="admin-open-answer-copy">
                                      <strong>{profiles.find((person) => person.id === answer.user_id)?.username || "Topolone"}</strong>
                                      <span>{answer.answer_text || "Risposta vuota"}</span>
                                    </div>
                                    <label className="admin-answer-score">
                                      <span>Punti</span>
                                      <input
                                        type="number"
                                        step="1"
                                        value={adminPredictionPoints[answer.id] ?? "0"}
                                        disabled={adminReviewBusy}
                                        onChange={(event) => setAdminPredictionPoints((current) => ({
                                          ...current,
                                          [answer.id]: event.target.value
                                        }))}
                                      />
                                    </label>
                                  </div>
                                ))}
                              </div>
                            ) : <p className="muted">Nessun giocatore ha ancora risposto: puoi comunque registrare il risultato ufficiale e chiudere la previsione.</p>}
                          </>
                        )}

                        <button
                          type="button"
                          className="primary admin-settlement-submit"
                          disabled={adminReviewBusy || !String(adminPredictionResults[question.id] || "").trim()}
                          onClick={() => closeAdminPrediction(question)}
                        >
                          {adminReviewBusy ? "Salvataggio…" : "Assegna i punti e chiudi la previsione"}
                        </button>
                      </article>
                    ))}
                  </div>
                )}
                <button type="button" className="ghost refresh-button" disabled={adminReviewLoading || adminReviewBusy} onClick={() => loadAdminSettlementData()}>
                  ↻ Aggiorna previsioni
                </button>
              </div>
            </details>

            <details className="panel admin-fold admin-fold-wide">
              <summary className="admin-fold-summary">
                <span className="admin-fold-heading">
                  <span className="eyebrow">LIQUIDAZIONE SCOMMESSE · {adminReviewData.bets.length}</span>
                  <strong>Chiudi le scommesse e accredita le vincite</strong>
                </span>
                <span className="admin-fold-indicator" aria-hidden="true" />
              </summary>
              <div className="admin-fold-content">
                <p className="muted">
                  Puoi liquidare anche prima della scadenza impostata. Scegli l'esito vincente; il database calcola automaticamente
                  il montepremi, la quota di vincita e il moltiplicatore legato al tempo di attesa. Per le scommesse a risposta libera
                  seleziona una o più puntate vincenti. Se non c'è un vincitore, annulla e rimborsa.
                </p>
                {adminReviewLoading ? (
                  <div className="loading-panel">Caricamento delle scommesse aperte…</div>
                ) : adminReviewData.bets.length === 0 ? (
                  <div className="empty-state"><strong>Nessuna scommessa aperta.</strong><p>Non ci sono scommesse da liquidare.</p></div>
                ) : (
                  <div className="admin-settlement-list">
                    {adminReviewData.bets.map((bet) => {
                      const entries = adminReviewData.entries.filter((entry) => entry.bet_id === bet.id);
                      const activeEntries = entries.filter((entry) => !entry.voided);
                      const draft = adminBetDrafts[bet.id] || {};
                      const selectedWinners = Array.isArray(draft.winnerIds) ? draft.winnerIds : [];
                      const chosenOptionCount = activeEntries.filter((entry) => entry.answer_choice === draft.option).length;
                      const canResolve = bet.question_type === "choice"
                        ? Boolean(draft.option) && chosenOptionCount > 0
                        : selectedWinners.some((id) => activeEntries.some((entry) => entry.id === id));

                      return (
                        <article className="review-card admin-settlement-card" key={bet.id}>
                          <div className="review-meta admin-settlement-meta">
                            <strong>{bet.title}</strong>
                            <span>{bet.question_type === "choice" ? "Scommessa a opzioni" : "Scommessa a risposta libera"} · {activeEntries.length} puntate attive</span>
                            <span>Termine programmato: {formatDate(bet.closes_at)}</span>
                          </div>
                          {bet.description && <p>{bet.description}</p>}

                          {bet.question_type === "choice" ? (
                            <>
                              <label className="admin-settlement-field">Esito vincente
                                <select
                                  value={draft.option || ""}
                                  disabled={adminReviewBusy}
                                  onChange={(event) => setAdminBetDrafts((current) => ({
                                    ...current,
                                    [bet.id]: { ...current[bet.id], option: event.target.value }
                                  }))}
                                >
                                  <option value="">Seleziona l'esito vincente…</option>
                                  {(bet.options || []).map((option) => {
                                    const count = activeEntries.filter((entry) => entry.answer_choice === option).length;
                                    return <option key={option} value={option}>{option} · {count} puntate</option>;
                                  })}
                                </select>
                              </label>
                              <div className="admin-settlement-answers">
                                {entries.length > 0 ? entries.map((entry) => (
                                  <div className={"admin-settlement-answer" + (entry.voided ? " is-voided" : "")} key={entry.id}>
                                    <strong>{profiles.find((person) => person.id === entry.user_id)?.username || "Topolone"}</strong>
                                    <span>{entry.answer_choice || "Nessun esito"}</span>
                                    <small>{entry.stake} pt{entry.voided ? " · Annullata" : ""}</small>
                                  </div>
                                )) : <p className="muted">Nessuna puntata registrata.</p>}
                              </div>
                            </>
                          ) : (
                            <div className="admin-settlement-answers">
                              {entries.length > 0 ? entries.map((entry) => {
                                const selected = selectedWinners.includes(entry.id);
                                return (
                                  <label className={"admin-settlement-answer admin-bet-winner" + (entry.voided ? " is-voided" : "")} key={entry.id}>
                                    <input
                                      type="checkbox"
                                      checked={selected}
                                      disabled={adminReviewBusy || entry.voided}
                                      onChange={(event) => setAdminBetDrafts((current) => {
                                        const previous = current[bet.id] || {};
                                        const previousIds = Array.isArray(previous.winnerIds) ? previous.winnerIds : [];
                                        const winnerIds = event.target.checked
                                          ? [...previousIds, entry.id]
                                          : previousIds.filter((id) => id !== entry.id);
                                        return { ...current, [bet.id]: { ...previous, winnerIds } };
                                      })}
                                    />
                                    <span className="admin-bet-winner-copy">
                                      <strong>{profiles.find((person) => person.id === entry.user_id)?.username || "Topolone"}</strong>
                                      <span>{entry.answer_text || "Risposta vuota"}</span>
                                      <small>{entry.stake} pt{entry.voided ? " · Annullata" : ""}</small>
                                    </span>
                                  </label>
                                );
                              }) : <p className="muted">Nessuna puntata registrata.</p>}
                            </div>
                          )}

                          <div className="admin-settlement-actions">
                            <button
                              type="button"
                              className="primary"
                              disabled={adminReviewBusy || !canResolve}
                              onClick={() => settleAdminBet(bet)}
                            >
                              {adminReviewBusy ? "Elaborazione…" : "Chiudi e liquida"}
                            </button>
                            <button
                              type="button"
                              className="ghost danger"
                              disabled={adminReviewBusy}
                              onClick={() => cancelAdminBet(bet)}
                            >
                              Annulla e rimborsa
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
                <button type="button" className="ghost refresh-button" disabled={adminReviewLoading || adminReviewBusy} onClick={() => loadAdminSettlementData()}>
                  ↻ Aggiorna scommesse
                </button>
              </div>
            </details>

            <details className="admin-fold admin-fold-wide">
              <summary className="admin-fold-summary">
                <span className="admin-fold-heading">
                  <span className="eyebrow">COLLEZIONE</span>
                  <strong>Gestione catalogo carte</strong>
                </span>
                <span className="admin-fold-indicator" aria-hidden="true" />
              </summary>
              <div className="admin-fold-content">
                <Suspense fallback={<PageLoadingFallback />}>
                  <CardCatalogAdmin />
                </Suspense>
              </div>
            </details>

            <details className="panel admin-fold wheel-admin-panel">
              <summary className="admin-fold-summary">
                <span className="admin-fold-heading">
                  <span className="eyebrow">EVENTI SPECIALI</span>
                  <strong>Gestione Ruota della fortuna</strong>
                </span>
                <span className="admin-fold-indicator" aria-hidden="true" />
              </summary>
              <div className="admin-fold-content">
                {wheelEvent ? (
                  <>
                    <div className="wheel-admin-active">
                      <span className="wheel-admin-icon">🎄</span>
                      <div>
                        <strong>{wheelEvent.title}</strong>
                        <small>{wheelEvent.theme} · 5 giri base (10 sotto 60 Aura) · attiva dal {formatDate(wheelEvent.activated_at)}</small>
                      </div>
                      <span className="status-chip open-chip">ATTIVA</span>
                    </div>
                    <div className="wheel-admin-stats">
                      <div><small>Giri effettuati</small><strong>{wheelSpins.length}</strong></div>
                      <div><small>Giocatori coinvolti</small><strong>{new Set(wheelSpins.map((spin) => spin.user_id)).size} / {wheelPlayers.length}</strong></div>
                      <div><small>Premi rari vinti</small><strong>{wheelSpins.filter((spin) => spin.prize_key === "rare_tool").length}</strong></div>
                    </div>
                    <p className="muted">Ogni giocatore riceve 5 giri gratuiti al giorno, che diventano 10 se il saldo Aura è inferiore a 60. I giri extra arrivano dalle donazioni: 1 Aura donata equivale a 1 giro, con un tetto di 10 Aura allo stesso destinatario e 20 Aura ricevute al giorno.</p>
                    <button className="danger ghost" disabled={wheelBusy} onClick={closeWheelEvent}>Chiudi questa edizione</button>
                  </>
                ) : (
                  <>
                    <p className="muted">Attiva una nuova edizione a tema. La quota è di 5 giri gratuiti al giorno, estesa a 10 per chi ha meno di 60 Aura; gli esiti e i limiti sono gestiti dal database.</p>
                    <form className="stack" onSubmit={startWheelEvent}>
                      <label>Nome dell’edizione
                        <input required value={wheelTitleDraft} onChange={(event) => setWheelTitleDraft(event.target.value)} placeholder="Es. Ruota di Carnevale" />
                      </label>
                      <label>Tema
                        <input required value={wheelThemeDraft} onChange={(event) => setWheelThemeDraft(event.target.value)} placeholder="Es. Carnevale" />
                      </label>
                      <div className="wheel-admin-rules"><strong>Regole fisse</strong><span>5 giri gratuiti base · 10 sotto 60 Aura · 1 Aura donata = 1 giro extra · massimo 10 Aura donate allo stesso utente al giorno · massimo 20 Aura ricevute al giorno.</span></div>
                      <button className="primary" disabled={wheelBusy}>Attiva una nuova edizione</button>
                    </form>
                  </>
                )}
              </div>
            </details>

            <details className="panel admin-fold">
              <summary className="admin-fold-summary">
                <span className="admin-fold-heading">
                  <span className="eyebrow">NUOVA SFIDA</span>
                  <strong>Crea una domanda</strong>
                </span>
                <span className="admin-fold-indicator" aria-hidden="true" />
              </summary>
              <div className="admin-fold-content">
                <form className="stack" onSubmit={createQuestion}>
                  <label>Domanda<input required value={questionForm.title} onChange={(e) => setQuestionForm({ ...questionForm, title: e.target.value })} placeholder="Es. Chi vincerà le prossime elezioni…?" /></label>
                  <label>Dettagli (facoltativi)<textarea rows="2" value={questionForm.description} onChange={(e) => setQuestionForm({ ...questionForm, description: e.target.value })} /></label>
                  <label>Tipo di risposta<select value={questionForm.question_type} onChange={(e) => setQuestionForm({ ...questionForm, question_type: e.target.value })}><option value="choice">Chiusa – scelta multipla</option><option value="open">Aperta – testo libero</option></select></label>
                  {questionForm.question_type === "choice" && (
                    <>
                      <label>Opzioni (una per riga)<textarea required rows="4" value={questionForm.options} onChange={(e) => setQuestionForm({ ...questionForm, options: e.target.value })} placeholder={"Opzione A\nOpzione B\nOpzione C"} /></label>
                      <p className="muted">Non devi indicare subito la risposta corretta: potrai registrare l'esito quando sarà noto.</p>
                    </>
                  )}
                  <div className="two-cols">
                    <label>Punti risposta corretta<input type="number" step="1" value={questionForm.points_correct} onChange={(e) => setQuestionForm({ ...questionForm, points_correct: e.target.value })} /></label>
                    <label>Scadenza<input type="datetime-local" value={questionForm.closes_at} onChange={(e) => setQuestionForm({ ...questionForm, closes_at: e.target.value })} /></label>
                  </div>
                  <label className="check"><input type="checkbox" checked={questionForm.published} onChange={(e) => setQuestionForm({ ...questionForm, published: e.target.checked })} /> Pubblica subito</label>
                  <button className="primary" disabled={busy}>Crea domanda</button>
                </form>
              </div>
            </details>

            <details className="panel admin-fold">
              <summary className="admin-fold-summary">
                <span className="admin-fold-heading">
                  <span className="eyebrow">GESTIONE AURA</span>
                  <strong>Aggiungi o sottrai Aura</strong>
                </span>
                <span className="admin-fold-indicator" aria-hidden="true" />
              </summary>
              <div className="admin-fold-content">
                <form className="bonus-form" onSubmit={addBonus}>
                  <label>Giocatore<select required value={bonusForm.user_id} onChange={(e) => setBonusForm({ ...bonusForm, user_id: e.target.value })}><option value="">Seleziona giocatore</option>{profiles.map((p) => <option key={p.id} value={p.id}>{p.username}</option>)}</select></label>
                  <label>Variazione Aura (+ o −)<input required type="number" step="1" value={bonusForm.points} onChange={(e) => setBonusForm({ ...bonusForm, points: e.target.value })} /></label>
                  <label>Motivazione<input required value={bonusForm.note} onChange={(e) => setBonusForm({ ...bonusForm, note: e.target.value })} placeholder="Es. Bonus previsione speciale" /></label>
                  <button className="primary">Registra</button>
                </form>
              </div>
            </details>

            <details className="panel admin-fold">
              <summary className="admin-fold-summary">
                <span className="admin-fold-heading">
                  <span className="eyebrow">IL BANCO DEI TOPOLONI</span>
                  <strong>Crea una scommessa</strong>
                </span>
                <span className="admin-fold-indicator" aria-hidden="true" />
              </summary>
              <div className="admin-fold-content">
                <p className="muted">Ogni iscritto riceve 20 Aura iniziali. Scegli se proporre una domanda a opzioni o una previsione libera.</p>
                <form className="stack" onSubmit={createBet}>
                  <label>Domanda<input required value={bettingForm.title} onChange={(event) => setBettingForm({ ...bettingForm, title: event.target.value })} placeholder="Es. Chi vincerà il prossimo derby?" /></label>
                  <label>Descrizione (facoltativa)<textarea rows="2" value={bettingForm.description} onChange={(event) => setBettingForm({ ...bettingForm, description: event.target.value })} /></label>
                  <label>Tipo di scommessa
                    <select value={bettingForm.question_type} onChange={(event) => setBettingForm({ ...bettingForm, question_type: event.target.value, options: "" })}>
                      <option value="choice">Chiusa – scegli tra opzioni</option>
                      <option value="open">Aperta – risposta libera</option>
                    </select>
                  </label>
                  {bettingForm.question_type === "choice" && (
                    <label>Opzioni possibili (una per riga)
                      <textarea required rows="4" value={bettingForm.options} onChange={(event) => setBettingForm({ ...bettingForm, options: event.target.value })} placeholder={"Squadra A\nPareggio\nSquadra B"} />
                    </label>
                  )}
                  <label>Termine ultimo per puntare
                    <input required type="datetime-local" value={bettingForm.closes_at} onChange={(event) => setBettingForm({ ...bettingForm, closes_at: event.target.value })} />
                  </label>
                  <button className="primary" disabled={busy}>Pubblica scommessa</button>
                </form>
              </div>
            </details>
          </section>
        )}
      </main>
      <BottomNavigation tab={tab} onNavigate={setTab} />

      {(generalTeaserOpen || generalTeaserPreview) && (
        <Suspense fallback={null}>
          <GeneralTeaser
            preview={generalTeaserPreview}
            onClose={() => {
              setGeneralTeaserOpen(false);
              setGeneralTeaserPreview(false);
            }}
          />
        </Suspense>
      )}
      {activeAbilityAlert && (
        <div className="ability-attack-overlay" role="presentation">
          <section className="ability-attack-modal" role="dialog" aria-modal="true" aria-labelledby="ability-attack-title">
            <div className="ability-attack-topline">
              <span>✦ SEGNALE ANONIMO RICEVUTO ✦</span>
              <span className="ability-attack-mark">NO. 0{notifications.filter((item) => item.notification_type === "ability_attack").length}</span>
            </div>
            <div className="ability-attack-art">
              <img src={import.meta.env.BASE_URL + "ability-rat-mascot.svg"} alt="Un topo incappucciato sogghigna nell'ombra" />
            </div>
            <div className="ability-attack-copy">
              <p className="ability-attack-kicker">IL CIRCOLO DELLE OMBRE</p>
              <h2 id="ability-attack-title">{activeAbilityAlert.title}</h2>
              <p>{activeAbilityAlert.body}</p>
              <div className="ability-attack-seal">
                <span>STRUMENTO RILEVATO</span>
                <strong>{getAbilityNameFromNotification(activeAbilityAlert.body)}</strong>
              </div>
              <small className="ability-attack-anonymity">NESSUNA FIRMA. NESSUNA TRACCIA.</small>
            </div>
            <button type="button" className="ability-attack-dismiss" onClick={() => markNotificationRead(activeAbilityAlert)}>
              Ho capito. Per ora.
            </button>
          </section>
        </div>
      )}
      <footer className="dashboard-footer">NOSTRATOPUS <span>☽</span> MISURA LA TUA AURA</footer>
    </div>
  );
}

function SetupScreen() {
  return (
    <main className="auth-page">
      <section className="auth-card setup-card">
        <div className="brand-mark setup-brand-mark"><img src={import.meta.env.BASE_URL + "nostratopus-icon-v2-192.png?v=3"} alt="" /></div>
        <p className="eyebrow">PROGETTO PRONTO PER LA CONFIGURAZIONE</p>
        <h1>NostraTopus</h1>
        <p className="muted">L'interfaccia è stata pubblicata nel repository. Per attivare account, domande e classifica, collega un progetto Supabase.</p>
        <ol>
          <li>Crea un progetto su Supabase.</li>
          <li>Esegui il file <code>supabase/schema.sql</code> nel SQL Editor.</li>
          <li>Inserisci URL e chiave anonima nei Secrets/Variables di GitHub Actions e nel file <code>.env</code> per lo sviluppo locale.</li>
          <li>Registra il tuo utente, poi promuovilo ad admin con l'istruzione SQL nel README.</li>
        </ol>
        <p className="muted">Le chiavi vanno inserite come variabili d'ambiente, mai direttamente nel codice.</p>
      </section>
    </main>
  );
}

export default App;
