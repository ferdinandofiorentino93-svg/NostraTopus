import { useEffect, useMemo, useState } from "react";
import { isSupabaseConfigured, supabase } from "./lib/supabase";
import CollectiblesPage from "./CollectiblesPage.jsx";
import CardCatalogAdmin from "./CardCatalogAdmin.jsx";
import PersonalCardCatalog from "./PersonalCardCatalog.jsx";
import Bacheca from "./Bacheca.jsx";
import ChallengePage from "./ChallengePage.jsx";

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

function getAbilityNameFromNotification(body = "") {
  return ["Sbugbata finale", "Smarmellata", "Macumba", "Stalking"]
    .find((name) => body.includes(name)) || "EFFETTO MISTERIOSO";
}

function getWheelSegments(slices = []) {
  if (!slices.length) return [];
  const sweep = 360 / slices.length;
  const point = (radius, angle) => ({
    x: 200 + radius * Math.cos(angle * Math.PI / 180),
    y: 200 + radius * Math.sin(angle * Math.PI / 180)
  });
  const wheelLabels = {
    plus_5: ["+5 PT"],
    minus_3: ["-3 PT"],
    plus_2: ["+2 PT"],
    gift_tool_to_player: ["REGALA", "STRUMENTO"],
    plus_10: ["+10 PT"],
    minus_5: ["-5 PT"],
    plus_3: ["+3 PT"],
    minus_2: ["-2 PT"],
    rare_tool: ["STRUMENTO", "RARO"],
    minus_1: ["-1 PT"]
  };
  return slices.map((slice, index) => {
    const startAngle = -90 + index * sweep;
    const endAngle = startAngle + sweep;
    const start = point(185, startAngle);
    const end = point(185, endAngle);
    const middle = point(128, startAngle + sweep / 2);
    const path = `M 200 200 L ${start.x} ${start.y} A 185 185 0 0 1 ${end.x} ${end.y} Z`;
    return {
      ...slice,
      index,
      path,
      middle,
      sweep,
      startOffset: index * sweep + sweep / 2,
      displayLines: wheelLabels[slice.key] || [slice.label]
    };
  });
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

function App() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [tab, setTab] = useState("home");
  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState([]);
  const [archiveEntries, setArchiveEntries] = useState([]);
  const [adminAnswers, setAdminAnswers] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [solutions, setSolutions] = useState({});
  const [solutionDrafts, setSolutionDrafts] = useState({});
  const [drafts, setDrafts] = useState({});
  const [authMode, setAuthMode] = useState("login");
  const [auth, setAuth] = useState({ username: "", email: "", password: "" });
  const [questionForm, setQuestionForm] = useState(emptyQuestion);
  const [bonusForm, setBonusForm] = useState({ user_id: "", points: 1, note: "" });
  const [gradeDrafts, setGradeDrafts] = useState({});
  const [bettingQuestions, setBettingQuestions] = useState([]);
  const [betEntries, setBetEntries] = useState([]);
  const [betWalletBalance, setBetWalletBalance] = useState(0);
  const [betTransactions, setBetTransactions] = useState([]);
  const [adminBetEntries, setAdminBetEntries] = useState([]);
  const [betDrafts, setBetDrafts] = useState({});
  const [bettingForm, setBettingForm] = useState({
    title: "", description: "", question_type: "choice", options: "", closes_at: ""
  });
  const [betWinnerDrafts, setBetWinnerDrafts] = useState({});
  const [betResultDrafts, setBetResultDrafts] = useState({});
  const [abilityCatalog, setAbilityCatalog] = useState([]);
  const [abilityEconomy, setAbilityEconomy] = useState(null);
  const [userAbilities, setUserAbilities] = useState([]);
  const [smarmellataTargets, setSmarmellataTargets] = useState([]);
  const [abilityTargets, setAbilityTargets] = useState({});
  const [stalkingResults, setStalkingResults] = useState(null);
  const [wheelEvent, setWheelEvent] = useState(null);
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
  const [notice, setNotice] = useState("");
  const [notifications, setNotifications] = useState([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState("");
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const requestedTab = new URLSearchParams(window.location.search).get("tab");
    if (["home", "bets", "challenges", "store", "lab", "ranking", "archive", "wheel", "cards", "collection", "bacheca", "admin"].includes(requestedTab)) {
      setTab(requestedTab);
    }
  }, []);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register(import.meta.env.BASE_URL + "sw.js?v=20261212-foil-redesign", {
        scope: import.meta.env.BASE_URL,
        updateViaCache: "none"
      }).catch((error) => console.error("Service worker NostraTopus non registrato:", error));
    }
  }, []);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session?.user?.id || !supabase) {
      setProfile(null);
      setQuestions([]);
      setAnswers([]);
      setArchiveEntries([]);
      setAdminAnswers([]);
      setLeaderboard([]);
      setProfiles([]);
      setBettingQuestions([]);
      setBetEntries([]);
      setBetWalletBalance(0);
      setBetTransactions([]);
      setAdminBetEntries([]);
      setAbilityCatalog([]);
      setAbilityEconomy(null);
      setUserAbilities([]);
      setSmarmellataTargets([]);
      setStalkingResults(null);
      setWheelEvent(null);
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
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id]);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || !supabase) return undefined;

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
        setNotice(item.title + ": " + item.body);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [session?.user?.id]);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || !supabase || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      setPushSubscribed(false);
      return undefined;
    }

    let cancelled = false;
    (async () => {
      try {
        const registration = await navigator.serviceWorker.register(
          import.meta.env.BASE_URL + "sw.js?v=20261212-foil-redesign",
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
  }, [session?.user?.id]);

  async function loadData(quiet = false) {
    if (!quiet) setLoading(true);
    const userId = session?.user?.id;
    try {
      const { data: userProfile, error: profileError } = await supabase
        .from("profiles").select("*").eq("id", userId).maybeSingle();
      if (profileError) throw profileError;
      setProfile(userProfile);

      const [qRes, aRes, boardRes, betsRes, myBetEntriesRes, walletRes, transactionsRes, catalogRes, abilitiesRes, smarmellataTargetsRes, notificationsRes, pushConfigRes, archiveRes, wheelEventRes, wheelPlayersRes, wheelStatusRes] = await Promise.all([
        supabase.from("questions").select("*").order("created_at", { ascending: false }),
        supabase.from("answers").select("*").eq("user_id", userId),
        supabase.from("leaderboard").select("*").order("total_points", { ascending: false }),
        supabase.from("betting_questions").select("*").order("created_at", { ascending: false }),
        supabase.from("betting_entries").select("*").eq("user_id", userId).order("submitted_at", { ascending: false }),
        supabase.from("bet_wallets").select("balance").eq("user_id", userId).maybeSingle(),
        supabase.from("bet_transactions").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(30),
        supabase.rpc("get_ability_store"),
        supabase.from("user_abilities").select("*").eq("user_id", userId).order("purchased_at", { ascending: false }),
        supabase.rpc("get_smarmellata_targets"),
        supabase.from("user_notifications").select("*").order("created_at", { ascending: false }).limit(40),
        supabase.from("notification_settings").select("vapid_public_key").eq("id", 1).maybeSingle(),
        supabase.from("completed_prediction_archive").select("*").order("context").order("question_title").order("username"),
        supabase.from("wheel_events").select("*").eq("status", "active").maybeSingle(),
        supabase.from("profiles").select("id,username").order("username"),
        supabase.rpc("get_wheel_daily_status")
      ]);
      if (qRes.error) throw qRes.error;
      if (aRes.error) throw aRes.error;
      if (boardRes.error) throw boardRes.error;
      if (betsRes.error) throw betsRes.error;
      if (myBetEntriesRes.error) throw myBetEntriesRes.error;
      if (walletRes.error) throw walletRes.error;
      if (transactionsRes.error) throw transactionsRes.error;
      if (catalogRes.error) throw catalogRes.error;
      if (abilitiesRes.error) throw abilitiesRes.error;
      if (smarmellataTargetsRes.error) throw smarmellataTargetsRes.error;
      if (notificationsRes.error) throw notificationsRes.error;
      if (pushConfigRes.error) throw pushConfigRes.error;
      if (archiveRes.error) throw archiveRes.error;
      if (wheelEventRes.error) throw wheelEventRes.error;
      if (wheelPlayersRes.error) throw wheelPlayersRes.error;
      if (wheelStatusRes.error) throw wheelStatusRes.error;
      setNotifications(notificationsRes.data || []);
      setVapidPublicKey(pushConfigRes.data?.vapid_public_key || "");
      setQuestions(qRes.data || []);
      setAnswers(aRes.data || []);
      setArchiveEntries(archiveRes.data || []);
      setLeaderboard(boardRes.data || []);
      setBettingQuestions(betsRes.data || []);
      setBetEntries(myBetEntriesRes.data || []);
      setBetWalletBalance(walletRes.data?.balance ?? 0);
      setBetTransactions(transactionsRes.data || []);
      setAbilityCatalog(catalogRes.data?.items || []);
      setAbilityEconomy(catalogRes.data || null);
      setUserAbilities(abilitiesRes.data || []);
      setSmarmellataTargets(smarmellataTargetsRes.data || []);
      setWheelEvent(wheelEventRes.data || null);
      setWheelPlayers(wheelPlayersRes.data || []);
      setWheelDailyStatus(wheelStatusRes.data || null);

      if (wheelEventRes.data?.id) {
        const { data: spinRows, error: spinError } = await supabase
          .from("wheel_spins").select("*")
          .eq("event_id", wheelEventRes.data.id)
          .order("created_at", { ascending: true });
        if (spinError) throw spinError;
        setWheelSpins(spinRows || []);
        const ownLatest = (spinRows || [])
          .filter((spin) => spin.user_id === userId)
          .slice(-1)[0] || null;
        setWheelLastSpin(ownLatest);
      } else {
        setWheelSpins([]);
        setWheelLastSpin(null);
      }

      if (userProfile?.role === "admin") {
        const [reviewRes, peopleRes, questionRes, solutionRes, allBetEntriesRes] = await Promise.all([
          supabase.from("answers")
            .select("*")
            .order("submitted_at", { ascending: false }),
          supabase.from("profiles").select("id,username").order("username"),
          supabase.from("questions").select("id,title,question_type,options"),
          supabase.from("question_solutions").select("question_id,correct_answer"),
          supabase.from("betting_entries").select("*").order("submitted_at", { ascending: false })
        ]);
        if (reviewRes.error) throw reviewRes.error;
        if (peopleRes.error) throw peopleRes.error;
        if (questionRes.error) throw questionRes.error;
        if (solutionRes.error) throw solutionRes.error;
        if (allBetEntriesRes.error) throw allBetEntriesRes.error;

        // answers.user_id references auth.users, not profiles, so resolve labels separately.
        const peopleById = new Map((peopleRes.data || []).map((person) => [person.id, person]));
        const questionsById = new Map((questionRes.data || []).map((question) => [question.id, question]));
        setAdminAnswers((reviewRes.data || []).map((answer) => ({
          ...answer,
          profiles: { username: peopleById.get(answer.user_id)?.username || "Giocatore" },
          questions: questionsById.get(answer.question_id) || null
        })));
        const solutionMap = Object.fromEntries((solutionRes.data || []).map((item) => [
          item.question_id,
          typeof item.correct_answer === "string" ? item.correct_answer : JSON.stringify(item.correct_answer)
        ]));
        setSolutions(solutionMap);
        setSolutionDrafts((current) => ({ ...solutionMap, ...current }));
        setProfiles(peopleRes.data || []);
        const betQuestionsById = new Map((betsRes.data || []).map((bet) => [bet.id, bet]));
        setAdminBetEntries((allBetEntriesRes.data || []).map((entry) => ({
          ...entry,
          username: peopleById.get(entry.user_id)?.username || "Giocatore",
          bet_title: betQuestionsById.get(entry.bet_id)?.title || "Scommessa"
        })));
      } else {
        setAdminBetEntries([]);
      }
    } catch (error) {
      setNotice(error.message || "Errore durante il caricamento dei dati.");
    } finally {
      if (!quiet) setLoading(false);
    }
  }

  useEffect(() => {
    if (tab !== "store" || !session?.user?.id) return undefined;

    let cancelled = false;
    const refreshStorePrices = async () => {
      const { data, error } = await supabase.rpc("get_ability_store");
      if (!cancelled && !error && data) {
        setAbilityCatalog(data.items || []);
        setAbilityEconomy(data);
      }
    };

    refreshStorePrices();
    const intervalId = window.setInterval(refreshStorePrices, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [tab, session?.user?.id]);

  async function handleAuth(event) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      if (authMode === "signup") {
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
      setNotice(error.message || "Accesso non riuscito.");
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
      if (notification.reference_type === "bet") setTab("bets");
      else if (notification.reference_type === "wheel") setTab("wheel");
      else if (notification.reference_type === "challenge") setTab("challenges");
      else if (notification.notification_type !== "ability_attack") setTab("home");
      setNotificationsOpen(false);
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
      setNotice("Questo browser non supporta le notifiche push web.");
      return;
    }
    setPushBusy(true);
    setNotice("");
    try {
      const publicKey = vapidPublicKey;
      if (!publicKey) {
        throw new Error("L’amministratore ha configurato le push? Ricarica NostraTopus per aggiornare la chiave e riprova.");
      }

      const permission = await window.Notification.requestPermission();
      if (permission !== "granted") {
        throw new Error("Permesso notifiche non concesso. Puoi abilitarlo dalle impostazioni del browser.");
      }

      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToUint8Array(publicKey)
        });
      }

      const { data, error } = await supabase.functions.invoke("nostratopus-push", {
        body: { action: "subscribe", subscription: subscription.toJSON() }
      });
      if (error) throw error;
      if (!data?.subscribed) throw new Error(data?.error || "Il dispositivo non è stato registrato.");
      setPushSubscribed(true);
      setNotice("Notifiche push attivate su questo dispositivo.");
    } catch (error) {
      setNotice(error.message || "Non è stato possibile attivare le notifiche push.");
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
      await loadData();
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

  async function removeQuestion(questionId) {
    if (!window.confirm("Vuoi eliminare questa domanda e tutte le risposte associate?")) return;
    const { error } = await supabase.from("questions").delete().eq("id", questionId);
    if (error) setNotice(error.message);
    else {
      setNotice("Domanda eliminata.");
      await loadData();
    }
  }

  async function saveSolutionAndGrade(question) {
    const correctAnswer = solutionDrafts[question.id];
    if (!correctAnswer || !(question.options || []).includes(correctAnswer)) {
      setNotice("Seleziona prima l'esito corretto tra le opzioni.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const { error: solutionError } = await supabase.from("question_solutions").upsert({
        question_id: question.id,
        correct_answer: correctAnswer
      }, { onConflict: "question_id" });
      if (solutionError) throw solutionError;
      const { error: gradeError } = await supabase.rpc("grade_question", {
        p_question_id: question.id
      });
      if (gradeError) throw gradeError;
      setNotice("Esito salvato: punteggi aggiornati.");
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile salvare l'esito.");
    } finally {
      setBusy(false);
    }
  }

  async function gradeOpenAnswer(answerId) {
    const value = Number(gradeDrafts[answerId]);
    if (!Number.isInteger(value)) {
      setNotice("Inserisci un punteggio intero.");
      return;
    }
    const { error } = await supabase.rpc("grade_open_answer", {
      p_answer_id: answerId,
      p_points: value
    });
    if (error) setNotice(error.message);
    else {
      setNotice("Punteggio assegnato.");
      await loadData();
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
      setNotice("Bonus/penalità registrato.");
      await loadData();
    }
  }

  async function placeWager(bet) {
    const draft = betDrafts[bet.id] || {};
    const stake = Number(draft.stake);
    const answerChoice = bet.question_type === "choice" ? (draft.choice || null) : null;
    const answerText = bet.question_type === "open" ? (draft.text || "").trim() : null;
    if (!Number.isInteger(stake) || stake < 1) {
      setNotice("Inserisci una puntata di almeno 1 punto.");
      return;
    }
    if (stake > betWalletBalance) {
      setNotice("Non hai abbastanza punti nel portafoglio.");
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
      setNotice("Puntata registrata. I punti sono stati scalati dal tuo portafoglio.");
      setBetDrafts({ ...betDrafts, [bet.id]: { stake: "", choice: "", text: "" } });
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile registrare la puntata.");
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

  async function resolveChoiceBet(bet) {
    const winningOption = betResultDrafts[bet.id];
    if (!winningOption) {
      setNotice("Seleziona l'esito vincente.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.rpc("resolve_closed_bet", {
        p_bet_id: bet.id,
        p_winning_option: winningOption
      });
      if (error) throw error;
      setNotice("Scommessa risolta: il premio personale è stato calcolato con il coefficiente di attesa maturato da ciascun vincitore (da x2,0 a x8,0), più la quota del montepremi.");
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile risolvere la scommessa.");
    } finally {
      setBusy(false);
    }
  }

  async function resolveOpenBet(bet) {
    const winnerIds = betWinnerDrafts[bet.id] || [];
    if (winnerIds.length === 0) {
      setNotice("Seleziona almeno una risposta vincente.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.rpc("resolve_open_bet", {
        p_bet_id: bet.id,
        p_winning_entry_ids: winnerIds
      });
      if (error) throw error;
      setNotice("Scommessa aperta risolta: il premio personale è stato calcolato con il coefficiente di attesa maturato da ciascun vincitore (da x2,0 a x8,0), più la quota del montepremi.");
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile risolvere la scommessa.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelBet(bet) {
    if (!window.confirm("Annullare questa scommessa e restituire tutte le puntate ai partecipanti?")) return;
    setBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.rpc("cancel_bet", { p_bet_id: bet.id });
      if (error) throw error;
      setNotice("Scommessa annullata: tutte le puntate sono state rimborsate.");
      await loadData();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile annullare la scommessa.");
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

  async function activateAbility(item, targetUserId = null, targetEntryId = null) {
    if (item.ability_code === "sbugbata_finale" &&
        !window.confirm("Attivare Sbugbata finale? Tutti gli altri utenti non protetti perderanno metà dei loro punti.")) {
      return;
    }
    if (["macumba", "stalking"].includes(item.ability_code) && !targetUserId) {
      setNotice("Seleziona prima il Topolone da bersagliare.");
      return;
    }
    if (item.ability_code === "smarmellata" && !targetEntryId) {
      setNotice("Seleziona prima la puntata da annullare.");
      return;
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
      setNotice("Nuova edizione attivata: 5 giri gratuiti al giorno per ogni Topolone.");
      setTab("wheel");
      await loadData(true);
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
      await loadData(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile chiudere la ruota.");
    } finally {
      setWheelBusy(false);
    }
  }

  async function spinWheel() {
    if (!wheelEvent || wheelSpinning || wheelBusy) return;
    const pending = wheelSpins.find((spin) =>
      spin.user_id === session.user.id &&
      spin.prize_key === "gift_tool_to_player" &&
      !spin.gift_completed_at
    );
    if (pending) {
      setNotice("Prima scegli a chi consegnare lo strumentopolo uscito dalla ruota.");
      return;
    }
    setWheelBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc("spin_wheel", { p_event_id: wheelEvent.id });
      if (error) throw error;
      setWheelLastSpin(data);
      setWheelGiftRecipient("");
      const segments = getWheelSegments(wheelEvent.prize_slices || []);
      setWheelRotation((current) => getWheelRotationTarget(current, segments, data.slice_index));
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      setWheelSpinning(!reducedMotion);
      await loadData(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile girare la ruota.");
    } finally {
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
      setNotice(data?.message || "Punto donato: un giro extra è stato aggiunto.");
      setWheelGiftRecipient("");
      await loadData(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile donare il punto.");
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
      await loadData(true);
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

  if (!session) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <div className="brand-mark auth-sigil"><img src={import.meta.env.BASE_URL + "nostratopus-icon-v2-192.png?v=3"} alt="" /></div>
          <p className="eyebrow">IL LIBRO DELLE PREVISIONI</p>
          <h1>NostraTopus</h1>
          <p className="muted">Misura la tua aura, sfida i topoloni. Le stelle sono il campo da gioco.</p>
          <div className="auth-tabs">
            <button className={authMode === "login" ? "active" : ""} onClick={() => setAuthMode("login")}>Accedi</button>
            <button className={authMode === "signup" ? "active" : ""} onClick={() => setAuthMode("signup")}>Registrati</button>
          </div>
          <form onSubmit={handleAuth} className="stack">
            {authMode === "signup" && (
              <label>Nome visualizzato
                <input required value={auth.username} onChange={(e) => setAuth({ ...auth, username: e.target.value })} placeholder="Come ti vedranno gli amici" />
              </label>
            )}
            <label>Email
              <input required type="email" value={auth.email} onChange={(e) => setAuth({ ...auth, email: e.target.value })} placeholder="nome@email.com" />
            </label>
            <label>Password
              <input required type="password" minLength="6" value={auth.password} onChange={(e) => setAuth({ ...auth, password: e.target.value })} placeholder="Almeno 6 caratteri" />
            </label>
            <button className="primary full" disabled={busy}>{busy ? "Attendi..." : authMode === "login" ? "Entra nel gioco" : "Crea account"}</button>
          </form>
          {notice && <p className="notice">{notice}</p>}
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
  const wheelFreeRemaining = Number(wheelDailyStatus?.free_spins_remaining ?? 5);
  const wheelExtraRemaining = Number(wheelDailyStatus?.extra_spins_available || 0);
  const wheelSpinsRemaining = wheelFreeRemaining + wheelExtraRemaining;
  const pendingWheelGift = ownWheelSpins.find((spin) =>
    spin.prize_key === "gift_tool_to_player" && !spin.gift_completed_at
  );
  const displayedWheelSpin = wheelLastSpin || ownWheelSpins[ownWheelSpins.length - 1] || null;
  const activeAbilityAlert = notifications.find((item) =>
    item.notification_type === "ability_attack" && !item.read_at
  );

  function renderLeaderboard() {
    return (
      <div className="leaderboard-table-wrap">
        <table className="leaderboard-table">
          <thead>
            <tr><th>#</th><th>Topolone</th><th>Punti totali</th><th>Valutazioni</th></tr>
          </thead>
          <tbody>
            {leaderboard.map((row, index) => (
              <tr key={row.user_id} className={row.user_id === session.user.id ? "is-me" : ""}>
                <td>
                  <span className={index < 3 ? `rank-medal rank-${index + 1}` : "rank-number"}>
                    {index === 0 ? "👑" : index === 1 ? "🥈" : index === 2 ? "🥉" : index + 1}
                  </span>
                </td>
                <td>
                  <div className="leader-name">
                    <span className="leader-avatar">{(row.username || "?").trim().charAt(0).toUpperCase()}</span>
                    <span>{row.username}{row.user_id === session.user.id ? <small>Sei tu</small> : null}</span>
                  </div>
                </td>
                <td className="aura-points">{row.total_points ?? 0} <small>pt</small></td>
                <td>{row.graded_answers ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {leaderboard.length === 0 && (
          <div className="empty-state compact-empty">
            <span className="empty-icon">✦</span>
            <strong>Il podio è ancora vuoto</strong>
            <p>La prima aura arriverà con le prime risposte valutate.</p>
          </div>
        )}
      </div>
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
                      <span className="notification-item-icon">{item.notification_type === "ability_attack" ? "☠" : item.reference_type === "wheel" ? "🎡" : item.reference_type === "bet" ? "♙" : item.reference_type === "challenge" ? "⚔" : "✧"}</span>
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
                      {pushBusy ? "Attivazione..." : "Attiva notifiche push"}
                    </button>
                  )}
                  <small>Le notifiche interne funzionano sempre. Dopo la configurazione iniziale dell’admin, ricarica la pagina e attiva le push su questo dispositivo.</small>
                </div>
              </div>
            )}
          </div>
          <span className="user-pill">{profile?.username || session.user.email} {profile?.role === "admin" && <b>ADMIN</b>}</span>
          <button className="ghost small-btn" onClick={signOut}>Esci</button>
        </div>
      </header>

      <main className="content dashboard-content" onClick={(event) => { if (!event.target.closest(".dashboard-tabs")) { event.currentTarget.querySelectorAll(".dashboard-tabs details.nav-group[open]").forEach((group) => group.removeAttribute("open")); } }}>
        <section className="dashboard-hero">
          <img className="hero-art" src={import.meta.env.BASE_URL + "before-the-ko-pack-hd.svg"} alt="" aria-hidden="true" />
          <div className="hero-glow hero-glow-one" />
          <div className="hero-glow hero-glow-two" />
          <div className="hero-copy">
            <p className="hero-kicker"><span className="live-dot" /> IL PORTALE È APERTO</p>
            <h1>Nostra<span>Topus</span></h1>
            <p className="hero-subtitle">Misura la tua aura, sfida i topoloni.</p>
            <p className="hero-description">Decifra gli astri. Lancia il tuo pronostico. Conquista il tuo destino.</p>
          </div>
          <div className="hero-stamp" aria-hidden="true">
            <span className="stamp-orbit">✧</span>
            <strong>☾</strong>
            <small>IL SIGILLO</small>
          </div>
          <div className="hero-bottom-line">
            <span>ARCANI • PRONOSTICI • AURA</span>
            <span>LE STELLE OSSERVANO</span>
          </div>
        </section>

        <section className="dashboard-stats">
          <div className="stat-tile">
            <span className="stat-icon">♛</span>
            <div><small>La tua posizione</small><strong>{myRank >= 0 ? `#${myRank + 1}` : "—"}</strong></div>
          </div>
          <div className="stat-tile">
            <span className="stat-icon">✧</span>
            <div><small>Il tuo totale</small><strong>{myStanding?.total_points ?? 0} <em>pt</em></strong></div>
          </div>
          <div className="stat-tile">
            <span className="stat-icon">◎</span>
            <div><small>Da pronosticare</small><strong>{unansweredQuestions.filter((question) => !question.closes_at || new Date(question.closes_at) > new Date()).length}</strong></div>
          </div>
          <div className="stat-tile">
            <span className="stat-icon">✓</span>
            <div><small>Previsioni inviate</small><strong>{allAnsweredQuestions.length}</strong></div>
          </div>
          <div className="stat-tile betting-wallet-stat">
            <span className="stat-icon">♙</span>
            <div><small>Punti scommessa</small><strong>{betWalletBalance} <em>pt</em></strong></div>
          </div>
        </section>

        <nav className="tabs dashboard-tabs" aria-label="Navigazione principale">
          <button type="button" className={tab === "home" ? "selected" : ""} aria-current={tab === "home" ? "page" : undefined} onClick={() => setTab("home")}>
            <span className="nav-icon" aria-hidden="true">⌂</span><span>Area</span>
          </button>
          <button type="button" className={tab === "bets" ? "selected" : ""} aria-current={tab === "bets" ? "page" : undefined} onClick={() => setTab("bets")}>
            <span className="nav-icon" aria-hidden="true">♙</span><span>Scommesse</span>
          </button>
          <button type="button" className={tab === "challenges" ? "selected" : ""} aria-current={tab === "challenges" ? "page" : undefined} onClick={() => setTab("challenges")}>
            <span className="nav-icon" aria-hidden="true">⚔</span><span>Sfida</span>
          </button>
          <button type="button" className={tab === "wheel" ? "selected" : ""} aria-current={tab === "wheel" ? "page" : undefined} onClick={() => setTab("wheel")}>
            <span className="nav-icon" aria-hidden="true">◉</span><span>Ruota</span>
          </button>

          <details className={tab === "cards" || tab === "collection" ? "nav-group has-active" : "nav-group"}>
            <summary onClick={(event) => { const current = event.currentTarget.parentElement; const nav = current?.closest(".dashboard-tabs"); nav?.querySelectorAll("details.nav-group[open]").forEach((group) => { if (group !== current) group.removeAttribute("open"); }); }}><span className="nav-icon" aria-hidden="true">▣</span><span>Collezione</span><span className="nav-caret" aria-hidden="true">⌄</span></summary>
            <div className="nav-group-menu">
              <button type="button" className={tab === "cards" ? "selected" : ""} aria-current={tab === "cards" ? "page" : undefined} onClick={(event) => { setTab("cards"); event.currentTarget.closest("details")?.removeAttribute("open"); }}>
                <span>Carte collezionabili</span><small>Before The K.O.</small>
              </button>
              <button type="button" className={tab === "collection" ? "selected" : ""} aria-current={tab === "collection" ? "page" : undefined} onClick={(event) => { setTab("collection"); event.currentTarget.closest("details")?.removeAttribute("open"); }}>
                <span>Catalogo personale</span><small>Le tue 90 posizioni</small>
              </button>
            </div>
          </details>

          <button type="button" className={tab === "bacheca" ? "selected" : ""} aria-current={tab === "bacheca" ? "page" : undefined} onClick={() => setTab("bacheca")}>
            <span className="nav-icon" aria-hidden="true">⚖</span><span>Bacheca</span>
          </button>

          <details className={tab === "store" || tab === "lab" ? "nav-group has-active" : "nav-group"}>
            <summary onClick={(event) => { const current = event.currentTarget.parentElement; const nav = current?.closest(".dashboard-tabs"); nav?.querySelectorAll("details.nav-group[open]").forEach((group) => { if (group !== current) group.removeAttribute("open"); }); }}><span className="nav-icon" aria-hidden="true">✦</span><span>Strumenti</span><span className="nav-caret" aria-hidden="true">⌄</span></summary>
            <div className="nav-group-menu">
              <button type="button" className={tab === "store" ? "selected" : ""} aria-current={tab === "store" ? "page" : undefined} onClick={(event) => { setTab("store"); refreshAbilityStore(); event.currentTarget.closest("details")?.removeAttribute("open"); }}>
                <span>Strumentopoli</span><small>Negozio e prezzi</small>
              </button>
              <button type="button" className={tab === "lab" ? "selected" : ""} aria-current={tab === "lab" ? "page" : undefined} onClick={(event) => { setTab("lab"); event.currentTarget.closest("details")?.removeAttribute("open"); }}>
                <span>Laboratorio dei Topoloni</span><small>Strumenti posseduti</small>
              </button>
            </div>
          </details>

          <details className={tab === "ranking" || tab === "archive" ? "nav-group has-active" : "nav-group"}>
            <summary onClick={(event) => { const current = event.currentTarget.parentElement; const nav = current?.closest(".dashboard-tabs"); nav?.querySelectorAll("details.nav-group[open]").forEach((group) => { if (group !== current) group.removeAttribute("open"); }); }}><span className="nav-icon" aria-hidden="true">⌁</span><span>Dati</span><span className="nav-caret" aria-hidden="true">⌄</span></summary>
            <div className="nav-group-menu">
              <button type="button" className={tab === "ranking" ? "selected" : ""} aria-current={tab === "ranking" ? "page" : undefined} onClick={(event) => { setTab("ranking"); event.currentTarget.closest("details")?.removeAttribute("open"); }}>
                <span>Classifica</span><small>Posizioni e punteggi</small>
              </button>
              <button type="button" className={tab === "archive" ? "selected" : ""} aria-current={tab === "archive" ? "page" : undefined} onClick={(event) => { setTab("archive"); event.currentTarget.closest("details")?.removeAttribute("open"); }}>
                <span>Archivio</span><small>Previsioni concluse</small>
              </button>
            </div>
          </details>

          {profile?.role === "admin" && (
            <button type="button" className={tab === "admin" ? "selected admin-nav-button" : "admin-nav-button"} aria-current={tab === "admin" ? "page" : undefined} onClick={() => setTab("admin")}>
              <span className="nav-icon" aria-hidden="true">⚙</span><span>Admin</span>
            </button>
          )}
        </nav>

        {notice && <div className="notice banner"><span>{notice}</span><button onClick={() => setNotice("")}>×</button></div>}
        {loading && <div className="loading-panel"><span className="loading-spinner" /> Sto caricando la tua aura…</div>}

        {!loading && tab === "bacheca" && <Bacheca session={session} onWalletUpdate={() => loadData(true)} />}
        {!loading && tab === "cards" && <CollectiblesPage />}
        {!loading && tab === "collection" && <PersonalCardCatalog onWalletUpdate={() => loadData(true)} />}
        {!loading && tab === "challenges" && (
          <ChallengePage session={session} profile={profile} onWalletUpdate={() => loadData(true)} />
        )}

        {!loading && tab === "home" && (
          <>
            <section className="dashboard-section">
              <div className="section-title-row">
                <div>
                  <p className="section-kicker">LA PROSSIMA MOSSA</p>
                  <h2>Da pronosticare <span className="section-count">{unansweredQuestions.length}</span></h2>
                  <p className="section-hint">Le sfide ancora aperte aspettano il tuo intuito.</p>
                </div>
                <span className="section-symbol pending-symbol">◎</span>
              </div>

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
            </section>

            <details className="dashboard-section answered-section home-fold">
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

            <details className="dashboard-section leaderboard-section home-fold">
              <summary className="section-title-row home-fold-summary">
                <div>
                  <p className="section-kicker">IL PODIO DEL CIRCOLO</p>
                  <h2>Classifica generale</h2>
                  <p className="section-hint">Totale = punti delle previsioni + portafoglio + bonus. I premi già conteggiati nelle previsioni non vengono sommati una seconda volta; le puntate ancora aperte restano conteggiate.</p>
                </div>
                <span className="section-symbol ranking-symbol" aria-hidden="true">⌄</span>
              </summary>
              {renderLeaderboard()}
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

            {archiveGroups.length > 0 ? archiveGroups.map((group) => (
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
                <p className="section-hint">Cinque giri gratuiti ogni giorno. E la generosità degli altri Topoloni può regalarti qualche tentativo in più.</p>
              </div>
              <div className="wheel-hero-stamp" aria-hidden="true">🎡<strong>5</strong><small>AL GIORNO</small></div>
            </div>

            {wheelEvent ? (
              <>
                <div className="wheel-status-strip">
                  <div><small>EDIZIONE ATTIVA</small><strong>{wheelEvent.title}</strong></div>
                  <div><small>GRATUITI OGGI</small><strong>{wheelFreeUsed} / 5</strong></div>
                  <div><small>GIRI EXTRA</small><strong>{wheelExtraRemaining}</strong></div>
                </div>

                <div className="christmas-wheel-layout">
                  <div className="christmas-wheel-machine">
                    <div className="wheel-machine-lights" aria-hidden="true">✦　✧　✦　✧　✦</div>
                    <div className="christmas-wheel-pointer" aria-hidden="true">▼</div>
                    <div className="christmas-wheel" style={{ transform: `rotate(${wheelRotation}deg)` }}
                      onTransitionEnd={() => {
                        if (wheelSpinning) {
                          setWheelSpinning(false);
                          loadData(true);
                        }
                      }}>
                      <svg viewBox="0 0 400 400" role="img" aria-label="Ruota della fortuna natalizia con spicchi positivi e negativi">
                        <circle cx="200" cy="200" r="196" fill="#192b2a" stroke="#d3b47e" strokeWidth="7" />
                        {wheelSegments.map((segment) => (
                          <g key={segment.key}>
                            <title>{segment.label} · probabilità {segment.weight}%</title>
                            <path d={segment.path}
                              fill={segment.tone === "negative" ? "#8f4646" : segment.tone === "rare" ? "#f0d48b" : "#28635b"}
                              stroke="#e9d8b5" strokeWidth="2.5" />
                            <text x={segment.middle.x}
                              y={segment.middle.y - ((segment.displayLines.length - 1) * 6)}
                              textAnchor="middle" dominantBaseline="middle"
                              fill={segment.tone === "rare" ? "#3a291d" : "#fff3d8"}
                              fontSize={segment.key === "gift_tool_to_player" || segment.key === "rare_tool" ? "10" : "13"}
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
                      ? "Ogni giorno hai 5 giri gratuiti. Se ne hai ricevuti in dono, puoi usarli dopo aver consumato quelli gratuiti."
                      : "Hai usato i 5 giri gratuiti e tutti gli eventuali giri extra. Domani i 5 gratuiti si ricaricheranno."}</p>
                    <div className="wheel-attempts" aria-label={`${wheelFreeUsed} giri gratuiti utilizzati su 5`}>
                      {Array.from({ length: 5 }).map((_, index) => (
                        <span className={index < wheelFreeUsed ? "wheel-attempt used" : "wheel-attempt"} key={index}>
                          {index < wheelFreeUsed ? "★" : "☆"}
                        </span>
                      ))}
                    </div>
                    <p className="wheel-daily-extra">Punti disponibili: <b>{Number(wheelDailyStatus?.points_balance ?? betWalletBalance)}</b> · Donati oggi: <b>{Number(wheelDailyStatus?.points_given_today || 0)}</b></p>
                    <button className="primary christmas-spin-button"
                      disabled={wheelBusy || wheelSpinning || wheelSpinsRemaining <= 0 || Boolean(pendingWheelGift)}
                      onClick={spinWheel}>
                      {wheelSpinning ? "La ruota sta girando…" : wheelBusy ? "Un momento…" : wheelSpinsRemaining <= 0 ? "GIRI DI OGGI TERMINATI" : "GIRA LA RUOTA ✦"}
                    </button>
                    <div className="wheel-gift-choice">
                      <p className="section-kicker">REGALA UN GIRO</p>
                      <h4>Un punto, un giro in più</h4>
                      <p>Puoi donare 1 punto a un altro Topolone: riceverà un giro extra. Puoi donare al massimo 10 punti allo stesso utente al giorno; ogni Topolone può riceverne al massimo 20 in totale al giorno.</p>
                      <select value={wheelGiftRecipient} onChange={(event) => setWheelGiftRecipient(event.target.value)} disabled={wheelGiftBusy || wheelBusy}>
                        <option value="">Scegli a chi donare 1 punto…</option>
                        {wheelPlayers.filter((player) => player.id !== session.user.id).map((player) => (
                          <option value={player.id} key={player.id}>{player.username}</option>
                        ))}
                      </select>
                      <button className="primary full" disabled={wheelBusy || wheelGiftBusy || !wheelGiftRecipient || Number(wheelDailyStatus?.points_balance ?? betWalletBalance) < 1} onClick={giftWheelPoint}>
                        {wheelGiftBusy ? "Invio in corso…" : "Dona 1 punto · regala un giro"}
                      </button>
                      <small>Donazioni totali effettuate oggi: {Number(wheelDailyStatus?.points_given_today || 0)} punti.</small>
                    </div>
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
                    {displayedWheelSpin && (
                      <div className="wheel-result-card">
                        <small>ULTIMO RISULTATO · GIRO {displayedWheelSpin.spin_number}</small>
                        <strong>{displayedWheelSpin.prize_label}</strong>
                        {displayedWheelSpin.prize_type === "points" && (
                          <p>{Number(displayedWheelSpin.points_delta || 0) > 0
                            ? `Hai guadagnato ${displayedWheelSpin.points_delta} punti nel portafoglio.`
                            : Number(displayedWheelSpin.points_delta || 0) < 0
                              ? `Hai perso ${Math.abs(displayedWheelSpin.points_delta)} punti dal portafoglio.`
                              : "Il tuo portafoglio era già a zero: nessun punto è stato sottratto."}</p>
                        )}
                        {displayedWheelSpin.prize_type === "tool" && (
                          <p>Strumentopolo estratto: <b>{abilityCatalog.find((item) => item.code === displayedWheelSpin.gifted_ability_code)?.name || displayedWheelSpin.gifted_ability_code || "Premio assegnato"}</b>. Lo trovi nel Laboratorio dei Topoloni.</p>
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
                  <p className="wheel-rare-note">Gli spicchi hanno dimensioni uniformi per rendere leggibili tutti i premi e i malus; le probabilità reali sono indicate qui sopra. “Vinci uno strumentopolo” resta il premio più raro: 1% per giro. Lo strumento viene estratto casualmente dal catalogo.</p>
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
                          : spin.gift_completed_at ? "REGALO CONSEGNATO" : spin.prize_type === "tool" ? "STRUMENTO VINTO" : "DA CONSEGNARE"}</b>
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
                <p>Le ruote vengono attivate periodicamente dall’Admin. Quando una nuova edizione sarà aperta, qui troverai i tuoi 5 giri gratuiti giornalieri e gli eventuali giri extra ricevuti in dono.</p>
              </div>
            )}
          </section>
        )}

        {!loading && tab === "bets" && (
          <section className="dashboard-section betting-page">
            <div className="betting-heading">
              <div>
                <p className="section-kicker">IL TAVOLO DEL DESTINO</p>
                <h2>Scommesse</h2>
                <p className="section-hint">Metti in gioco i tuoi punti. La sorte premia chi ci vede lungo.</p>
              </div>
              <div className="bet-wallet-card">
                <span>IL TUO PORTAFOGLIO</span>
                <strong>{betWalletBalance} <small>pt</small></strong>
                <em>punti disponibili</em>
              </div>
            </div>

            <div className="betting-rules">
              <strong>Come funziona</strong>
              <span>Ogni iscritto parte con 20 punti scommessa. I punti puntati restano investiti fino all'esito. Il premio personale parte da x2,0 e cresce di x0,5 ogni 30 giorni completi dalla tua puntata, fino a un massimo di x8,0 dopo 360 giorni. In aggiunta ricevi la tua quota del montepremi, diviso tra i vincitori in proporzione alla puntata.</span>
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
                          <p>Hai puntato <strong>{existing.stake} pt</strong> su:</p>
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
                            <label>Punti da puntare
                              <input
                                type="number"
                                min="1"
                                max={betWalletBalance}
                                step="1"
                                value={draft.stake}
                                disabled={busy || betWalletBalance < 1}
                                onChange={(event) => setBetDrafts({ ...betDrafts, [bet.id]: { ...draft, stake: event.target.value } })}
                              />
                            </label>
                            <div className="stake-available"><small>Disponibili</small><strong>{betWalletBalance} pt</strong></div>
                          </div>
                          <button
                            className="primary prediction-submit"
                            disabled={busy || betWalletBalance < 1}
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
                        <small>Hai puntato {entry.stake} punti</small>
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
                  <h2>Movimenti dei punti</h2>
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
                <p className="section-hint">Acquista strumenti speciali con la tua Aura spendibile. Il listino cresce automaticamente insieme all’Aura generata da tutta la community.</p>
              </div>
              <span className="section-symbol betting-symbol">⚒</span>
            </div>
            <div className="ability-wallet">
              <span>AURA SPENDIBILE</span>
              <strong>{betWalletBalance} Aura</strong>
            </div>
            <div className="ability-inflation-panel">
              <div className="ability-inflation-heading">
                <div>
                  <span>INFLAZIONE DI STRUMENTOPOLI</span>
                  <small>Aura complessiva generata: {Number(abilityEconomy?.community_aura_generated || 0).toLocaleString("it-IT")}</small>
                </div>
                <strong>+{Number(abilityEconomy?.inflation_percent || 0).toFixed(2)}%</strong>
              </div>
              <p>
                Ogni {Number(abilityEconomy?.inflation_step_aura || 250).toLocaleString("it-IT")} Aura aggiuntive generate dalla community aumenta tutti i prezzi del {Number(abilityEconomy?.inflation_rate_per_step_percent || 5).toLocaleString("it-IT")}%.
                L’aumento è cumulativo e non diminuisce quando gli utenti spendono o perdono Aura.
              </p>
              <small>
                Prossimo aumento a {Number(abilityEconomy?.next_threshold_aura || 0).toLocaleString("it-IT")} Aura totali · ne mancano {Number(abilityEconomy?.aura_to_next_inflation || 0).toLocaleString("it-IT")}.
              </small>
            </div>
            <div className="ability-grid">
              {abilityCatalog.map((item) => {
                const owned = userAbilities.filter((ability) => ability.ability_code === item.code && ability.status === "purchased").length;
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
                    <button className="primary prediction-submit" disabled={busy || betWalletBalance < item.price} onClick={() => buyAbility(item)}>
                      {betWalletBalance < item.price ? "Aura insufficiente" : `Compra per ${item.price} Aura`} <span>✦</span>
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
              {userAbilities.map((ability) => {
                const item = abilityCatalog.find((catalogItem) => catalogItem.code === ability.ability_code);
                const targetId = abilityTargets[ability.id] || "";
                const targetPlayer = leaderboard.find((player) => player.user_id === ability.target_user_id);
                const expired = ability.status === "active" && ability.expires_at && new Date(ability.expires_at) <= new Date();
                return (
                  <article className="ability-card lab-ability-card" key={ability.id}>
                    <div className="ability-card-top">
                      <span className={ability.status === "active" && !expired ? "status-chip open-chip" : ability.status === "used" ? "status-chip closed-chip" : expired ? "status-chip closed-chip" : "status-chip waiting-chip"}>
                        {ability.status === "purchased" ? "DISPONIBILE" : ability.status === "used" ? "UTILIZZATA" : expired ? "SCADUTA" : "ATTIVA"}
                      </span>

                    </div>
                    <h3>{item?.name || ability.ability_code}</h3>
                    <p>{item?.description || "Strumento speciale."}</p>

                    {ability.status === "active" && !expired && ability.ability_code === "macumba" && (
                      <div className="ability-active-note">
                        Bersaglio: <strong>{targetPlayer?.username || "Topolone selezionato"}</strong>
                        <small>Termina il {formatDate(ability.expires_at)}.</small>
                      </div>
                    )}
                    {ability.status === "active" && !expired && ability.ability_code === "dignita" && (
                      <div className="ability-active-note">Dignità è attiva: la prossima puntata persa verrà rimborsata automaticamente.</div>
                    )}
                    {ability.status === "active" && !expired && ability.ability_code === "non_e_dignitoso" && (
                      <div className="ability-active-note">Protezione pronta: il prossimo effetto di un'abilità diretto contro di te verrà annullato.</div>
                    )}

                    {ability.status === "purchased" && ["macumba", "stalking"].includes(ability.ability_code) && (
                      <label className="ability-target-select">Scegli il Topolone
                        <select value={targetId} disabled={busy || leaderboard.filter((player) => player.user_id !== session.user.id).length === 0} onChange={(event) => setAbilityTargets({ ...abilityTargets, [ability.id]: event.target.value })}>
                          <option value="">Seleziona un giocatore</option>
                          {leaderboard.filter((player) => player.user_id !== session.user.id).map((player) => (
                            <option key={player.user_id} value={player.user_id}>{player.username}</option>
                          ))}
                        </select>
                      </label>
                    )}

                    {ability.status === "purchased" && ability.ability_code === "smarmellata" && (
                      <label className="ability-target-select">Scegli la puntata da annullare
                        <select
                          value={abilityTargets[ability.id] || ""}
                          disabled={busy || smarmellataTargets.length === 0}
                          onChange={(event) => setAbilityTargets({ ...abilityTargets, [ability.id]: event.target.value })}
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
                    {ability.status === "purchased" && ability.ability_code === "smarmellata" && smarmellataTargets.length === 0 && (
                      <small className="muted">Non ci sono puntate attive di altri utenti da annullare.</small>
                    )}

                    {ability.status === "purchased" && (
                      <button
                        className="primary prediction-submit"
                        disabled={busy ||
                          (["macumba", "stalking"].includes(ability.ability_code) && !targetId) ||
                          (ability.ability_code === "smarmellata" && !(abilityTargets[ability.id] || ""))}
                        onClick={() => activateAbility(
                          ability,
                          ["macumba", "stalking"].includes(ability.ability_code) ? targetId || null : null,
                          ability.ability_code === "smarmellata" ? abilityTargets[ability.id] || null : null
                        )}
                      >
                        {ability.ability_code === "stalking" ? "Attiva e visualizza le risposte"
                          : ability.ability_code === "macumba" ? "Attiva Macumba"
                          : ability.ability_code === "dignita" ? "Attiva Dignità"
                          : ability.ability_code === "non_e_dignitoso" ? "Attiva protezione"
                          : ability.ability_code === "dentro_il_prepuzio" ? "Recupera i punti persi"
                          : ability.ability_code === "sbugbata_finale" ? "Attiva Sbugbata finale"
                          : ability.ability_code === "smarmellata" ? "Annulla la puntata selezionata"
                          : "Attiva strumento"} <span>✦</span>
                      </button>
                    )}
                  </article>
                );
              })}
              {userAbilities.length === 0 && (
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
          </section>
        )}

        {!loading && tab === "ranking" && (
          <section className="dashboard-section leaderboard-section ranking-page">
            <div className="section-title-row">
              <div>
                <p className="section-kicker">IL PODIO DEI TOPOLONI</p>
                <h2>Classifica generale</h2>
                <p className="section-hint">La classifica considera punti delle previsioni, portafoglio e bonus; i premi già conteggiati nelle previsioni vengono esclusi dal secondo conteggio.</p>
              </div>
              <button className="ghost refresh-button" onClick={loadData}>↻ Aggiorna</button>
            </div>
            {renderLeaderboard()}
          </section>
        )}

        {!loading && tab === "admin" && profile?.role === "admin" && (
          <section className="admin-layout">
            <CardCatalogAdmin />
            <div className="panel wheel-admin-panel">
              <p className="eyebrow">EVENTI SPECIALI</p>
              <h2>Gestione Ruota della fortuna</h2>
              {wheelEvent ? (
                <>
                  <div className="wheel-admin-active">
                    <span className="wheel-admin-icon">🎄</span>
                    <div>
                      <strong>{wheelEvent.title}</strong>
                      <small>{wheelEvent.theme} · {wheelEvent.spins_per_user} giri per giocatore · attiva dal {formatDate(wheelEvent.activated_at)}</small>
                    </div>
                    <span className="status-chip open-chip">ATTIVA</span>
                  </div>
                  <div className="wheel-admin-stats">
                    <div><small>Giri effettuati</small><strong>{wheelSpins.length}</strong></div>
                    <div><small>Giocatori coinvolti</small><strong>{new Set(wheelSpins.map((spin) => spin.user_id)).size} / {wheelPlayers.length}</strong></div>
                    <div><small>Premi rari vinti</small><strong>{wheelSpins.filter((spin) => spin.prize_key === "rare_tool").length}</strong></div>
                  </div>
                  <p className="muted">Ogni giocatore riceve 5 giri gratuiti al giorno. I giri extra arrivano dalle donazioni: 1 punto donato equivale a 1 giro, con un tetto di 10 punti allo stesso destinatario e 20 punti ricevuti al giorno.</p>
                  <button className="danger ghost" disabled={wheelBusy} onClick={closeWheelEvent}>Chiudi questa edizione</button>
                </>
              ) : (
                <>
                  <p className="muted">Attiva una nuova edizione a tema. Tutti gli utenti avranno 5 giri gratuiti al giorno, indipendentemente dall’edizione; gli esiti e i limiti sono gestiti dal database.</p>
                  <form className="stack" onSubmit={startWheelEvent}>
                    <label>Nome dell’edizione
                      <input required value={wheelTitleDraft} onChange={(event) => setWheelTitleDraft(event.target.value)} placeholder="Es. Ruota di Carnevale" />
                    </label>
                    <label>Tema
                      <input required value={wheelThemeDraft} onChange={(event) => setWheelThemeDraft(event.target.value)} placeholder="Es. Carnevale" />
                    </label>
                    <div className="wheel-admin-rules"><strong>Regole fisse</strong><span>5 giri gratuiti al giorno · 1 punto donato = 1 giro extra · massimo 10 punti donati allo stesso utente al giorno · massimo 20 punti ricevuti al giorno.</span></div>
                    <button className="primary" disabled={wheelBusy}>Attiva una nuova edizione</button>
                  </form>
                </>
              )}
            </div>

            <div className="panel">
              <p className="eyebrow">NUOVA SFIDA</p><h2>Crea una domanda</h2>
              <form className="stack" onSubmit={createQuestion}>
                <label>Domanda<input required value={questionForm.title} onChange={(e) => setQuestionForm({ ...questionForm, title: e.target.value })} placeholder="Es. Chi vincerà le prossime elezioni…?" /></label>
                <label>Dettagli (facoltativi)<textarea rows="2" value={questionForm.description} onChange={(e) => setQuestionForm({ ...questionForm, description: e.target.value })} /></label>
                <label>Tipo di risposta<select value={questionForm.question_type} onChange={(e) => setQuestionForm({ ...questionForm, question_type: e.target.value })}><option value="choice">Chiusa – scelta multipla</option><option value="open">Aperta – testo libero</option></select></label>
                {questionForm.question_type === "choice" && <>
                  <label>Opzioni (una per riga)<textarea required rows="4" value={questionForm.options} onChange={(e) => setQuestionForm({ ...questionForm, options: e.target.value })} placeholder={"Opzione A\nOpzione B\nOpzione C"} /></label>
                  <p className="muted">Non devi indicare subito la risposta corretta: potrai registrare l'esito quando sarà noto.</p>
                </>}
                <div className="two-cols">
                  <label>Punti risposta corretta<input type="number" step="1" value={questionForm.points_correct} onChange={(e) => setQuestionForm({ ...questionForm, points_correct: e.target.value })} /></label>
                  <label>Scadenza<input type="datetime-local" value={questionForm.closes_at} onChange={(e) => setQuestionForm({ ...questionForm, closes_at: e.target.value })} /></label>
                </div>
                <label className="check"><input type="checkbox" checked={questionForm.published} onChange={(e) => setQuestionForm({ ...questionForm, published: e.target.checked })} /> Pubblica subito</label>
                <button className="primary" disabled={busy}>Crea domanda</button>
              </form>
            </div>

            <div className="panel">
              <p className="eyebrow">DOMANDE INSERITE</p><h2>Gestisci le sfide</h2>
              <div className="admin-question-list">
                {questions.map((q) => <div className="admin-row" key={q.id}>
                  <div><strong>{q.title}</strong><small>{q.published ? "Pubblicata" : "Bozza"} · {q.question_type === "choice" ? "Chiusa" : "Aperta"}</small></div>
                  <div className="row-actions">
                    {q.question_type === "choice" && (
                      <div className="solution-editor">
                        <label>Esito corretto
                          <select value={solutionDrafts[q.id] || ""} onChange={(e) => setSolutionDrafts({ ...solutionDrafts, [q.id]: e.target.value })}>
                            <option value="">Da definire</option>
                            {(q.options || []).map((option) => <option key={option} value={option}>{option}</option>)}
                          </select>
                        </label>
                        <button className="primary" disabled={busy || !solutionDrafts[q.id]} onClick={() => saveSolutionAndGrade(q)}>
                          {solutions[q.id] ? "Aggiorna esito e punti" : "Conferma esito e assegna punti"}
                        </button>
                        <small>{solutions[q.id] ? "Esito già registrato" : "In attesa dell'esito"}</small>
                      </div>
                    )}
                    <button className="danger ghost" onClick={() => removeQuestion(q.id)}>Elimina</button>
                  </div>
                </div>)}
                {questions.length === 0 && <p className="muted">Non hai ancora creato domande.</p>}
              </div>
            </div>

            <div className="panel">
              <p className="eyebrow">VALUTAZIONE</p><h2>Risposte aperte</h2>
              <div className="review-list">
                {adminAnswers.filter((a) => a.answer_text).map((a) => <div className="review-card" key={a.id}>
                  <div className="review-meta"><strong>{a.profiles?.username || "Giocatore"}</strong><span>{a.questions?.title || "Domanda"}</span></div>
                  <p>{a.answer_text}</p>
                  <div className="row-actions">
                    <input className="score-input" type="number" step="1" placeholder="Punti" value={gradeDrafts[a.id] ?? a.awarded_points ?? ""} onChange={(e) => setGradeDrafts({ ...gradeDrafts, [a.id]: e.target.value })} />
                    <button className="primary" onClick={() => gradeOpenAnswer(a.id)}>Assegna punti</button>
                  </div>
                </div>)}
                {adminAnswers.filter((a) => a.answer_text).length === 0 && <p className="muted">Non ci sono ancora risposte aperte.</p>}
              </div>
            </div>

            <div className="panel">
              <p className="eyebrow">PUNTEGGI MANUALI</p><h2>Bonus e penalità</h2>
              <form className="bonus-form" onSubmit={addBonus}>
                <label>Giocatore<select required value={bonusForm.user_id} onChange={(e) => setBonusForm({ ...bonusForm, user_id: e.target.value })}><option value="">Seleziona giocatore</option>{profiles.map((p) => <option key={p.id} value={p.id}>{p.username}</option>)}</select></label>
                <label>Punti (anche negativi)<input required type="number" step="1" value={bonusForm.points} onChange={(e) => setBonusForm({ ...bonusForm, points: e.target.value })} /></label>
                <label>Motivazione<input required value={bonusForm.note} onChange={(e) => setBonusForm({ ...bonusForm, note: e.target.value })} placeholder="Es. Bonus previsione speciale" /></label>
                <button className="primary">Registra</button>
              </form>
            </div>
            <div className="panel admin-betting-panel">
              <p className="eyebrow">IL BANCO DEI TOPOLONI</p>
              <h2>Crea una scommessa</h2>
              <p className="muted">Ogni iscritto riceve 20 punti iniziali. Scegli se proporre una domanda a opzioni o una previsione libera.</p>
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

            <div className="panel admin-betting-panel">
              <p className="eyebrow">CHIUSURA E PAGAMENTI</p>
              <h2>Gestisci le scommesse</h2>
              <div className="bet-admin-list">
                {bettingQuestions.map((bet) => {
                  const entries = adminBetEntries.filter((entry) => entry.bet_id === bet.id);
                  const totalPool = entries.filter((entry) => !entry.voided).reduce((sum, entry) => sum + Number(entry.stake || 0), 0);
                  const chosenWinners = betWinnerDrafts[bet.id] || [];
                  const closeReached = new Date(bet.closes_at) <= new Date();
                  return (
                    <article className="bet-admin-card" key={bet.id}>
                      <div className="bet-admin-title">
                        <div>
                          <span className="prediction-type">{bet.question_type === "choice" ? "SCELTA MULTIPLA" : "RISPOSTA APERTA"}</span>
                          <h3>{bet.title}</h3>
                          <small>{bet.status === "resolved" ? "Risolta" : bet.status === "cancelled" ? "Annullata e rimborsata" : closeReached ? "Chiusa · pronta per l'esito" : "In corso"} · {entries.length} puntate · montepremi {totalPool} pt</small>
                        </div>
                        <span className={`status-chip ${bet.status === "resolved" ? "graded-chip" : bet.status === "cancelled" ? "closed-chip" : closeReached ? "waiting-chip" : "open-chip"}`}>
                          {bet.status === "resolved" ? "RISOLTA" : bet.status === "cancelled" ? "ANNULLATA" : closeReached ? "CHIUSA" : "APERTA"}
                        </span>
                      </div>
                      {bet.status === "open" && (
                        <>
                          {bet.question_type === "choice" ? (
                            <div className="bet-admin-resolution">
                              <label>Esito corretto
                                <select value={betResultDrafts[bet.id] || ""} onChange={(event) => setBetResultDrafts({ ...betResultDrafts, [bet.id]: event.target.value })}>
                                  <option value="">Seleziona il risultato</option>
                                  {(bet.options || []).map((option) => <option key={option} value={option}>{option}</option>)}
                                </select>
                              </label>
                              <button className="primary" disabled={busy || !closeReached || !betResultDrafts[bet.id]} onClick={() => resolveChoiceBet(bet)}>Conferma esito e paga i vincitori</button>
                            </div>
                          ) : (
                            <div className="bet-admin-resolution">
                              <p className="muted">Seleziona tutte le risposte che ritieni vincenti. Il montepremi sarà ripartito in proporzione alle puntate.</p>
                              <div className="bet-entry-review-list">
                                {entries.filter((entry) => !entry.voided).map((entry) => (
                                  <label className="bet-entry-review" key={entry.id}>
                                    <input
                                      type="checkbox"
                                      checked={chosenWinners.includes(entry.id)}
                                      disabled={!closeReached || busy}
                                      onChange={(event) => setBetWinnerDrafts({
                                        ...betWinnerDrafts,
                                        [bet.id]: event.target.checked
                                          ? [...chosenWinners, entry.id]
                                          : chosenWinners.filter((id) => id !== entry.id)
                                      })}
                                    />
                                    <span><strong>{entry.username}</strong><small>{entry.answer_text}</small></span>
                                    <b>{entry.stake} pt</b>
                                  </label>
                                ))}
                                {entries.length === 0 && <p className="muted">Nessuna puntata ricevuta.</p>}
                              </div>
                              <button className="primary" disabled={busy || !closeReached || chosenWinners.length === 0} onClick={() => resolveOpenBet(bet)}>Conferma vincitori e paga il montepremi</button>
                            </div>
                          )}
                          <button className="danger ghost bet-cancel-button" disabled={busy} onClick={() => cancelBet(bet)}>Annulla e rimborsa tutti</button>
                        </>
                      )}
                      {bet.status === "resolved" && (
                        <div className="bet-settled-note">
                          Esito: <strong>{bet.winning_option || "Valutazione manuale delle risposte"}</strong>
                        </div>
                      )}
                      {entries.length > 0 && (
                        <details className="bet-admin-entries">
                          <summary>Mostra tutte le puntate</summary>
                          {entries.map((entry) => (
                            <div className="bet-admin-entry" key={entry.id}>
                              <span>{entry.username} · {entry.answer_choice || entry.answer_text}</span>
                              <strong>{entry.stake} pt</strong>
                              <small>{entry.voided
                                ? "Annullata da Smarmellata · rimborso effettuato"
                                : entry.is_winner === true
                                  ? `Vincita ${entry.payout} pt · coefficiente x${Number(entry.reward_multiplier ?? 2).toFixed(1)}`
                                  : entry.is_winner === false
                                    ? `Non vincente · coefficiente maturato x${Number(entry.reward_multiplier ?? getBetRewardMultiplier(entry.submitted_at)).toFixed(1)}`
                                    : `In attesa · coefficiente attuale x${getBetRewardMultiplier(entry.submitted_at).toFixed(1)}`}</small>
                            </div>
                          ))}
                        </details>
                      )}
                    </article>
                  );
                })}
                {bettingQuestions.length === 0 && <p className="muted">Non hai ancora creato scommesse.</p>}
              </div>
            </div>
          </section>
        )}
      </main>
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
