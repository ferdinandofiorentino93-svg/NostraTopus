import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import TokyoMode from "./TokyoMode.jsx";
import UnoMode from "./UnoMode.jsx";
import RiskMode from "./RiskMode.jsx";
import TexasHoldemMode from "./TexasHoldemMode.jsx";
import "./challenge.css";

const formatScore = (value) => (Number(value) > 0 ? "+" : "") + Number(value || 0);

function slugify(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function statusLabel(status) {
  return ({
    challenger_playing: "Manche del creatore in corso",
    waiting: "In attesa della risposta",
    opponent_playing: "L'avversario sta giocando",
    completed: "Conclusa",
    tie: "Parità",
    declined: "Rifiutata"
  })[status] || status;
}

export default function ChallengePage({ session, profile, onWalletUpdate, initialMode = "solo", initialRoomId = "", onTokyoInviteHandled }) {
  const [lobby, setLobby] = useState({ topics: [], duels: [] });
  const [players, setPlayers] = useState([]);
  const [botChallenges, setBotChallenges] = useState([]);
  const [selectedTopic, setSelectedTopic] = useState("");
  const [selectedOpponent, setSelectedOpponent] = useState("");
  const [mode, setMode] = useState(initialRoomId ? "tokyo" : (["tokyo", "uno", "risk", "poker"].includes(initialMode) ? initialMode : "solo"));
  const [game, setGame] = useState(null);
  const [timeLeft, setTimeLeft] = useState(90);
  const [feedback, setFeedback] = useState(null);
  const [result, setResult] = useState(null);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [answerBusy, setAnswerBusy] = useState(false);
  const [adminTitle, setAdminTitle] = useState("");
  const [adminDescription, setAdminDescription] = useState("");
  const [adminJson, setAdminJson] = useState("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const finishingRef = useRef(false);
  const finishRef = useRef(null);

  const myId = session?.user?.id;

  useEffect(() => {
    if (initialRoomId) setMode("tokyo");
    else if (["tokyo", "uno", "risk", "poker"].includes(initialMode)) setMode(initialMode);
  }, [initialMode, initialRoomId]);

  useEffect(() => {
    if (initialRoomId || initialMode === "tokyo") setMode("tokyo");
  }, [initialMode, initialRoomId]);

  const refreshLobby = useCallback(async (restoreRun = false) => {
    if (!myId) return;
    const [lobbyRes, peopleRes, activeRunRes, botChallengesRes] = await Promise.all([
      supabase.rpc("get_challenge_lobby"),
      supabase.from("profiles").select("id,username").neq("id", myId).order("username"),
      restoreRun ? supabase.rpc("get_active_challenge_run") : Promise.resolve({ data: null, error: null }),
      supabase.rpc("get_enemy_bot_challenges_for_me")
    ]);
    if (lobbyRes.error) throw lobbyRes.error;
    if (peopleRes.error) throw peopleRes.error;
    if (activeRunRes.error) throw activeRunRes.error;
    if (botChallengesRes.error) throw botChallengesRes.error;
    const nextLobby = lobbyRes.data || { topics: [], duels: [] };
    const nextBotChallenges = botChallengesRes.data || [];
    setLobby(nextLobby);
    setPlayers(peopleRes.data || []);
    setBotChallenges(nextBotChallenges);
    if (nextLobby.topics?.length) {
      setSelectedTopic((current) =>
        current && nextLobby.topics.some((topic) => topic.id === current)
          ? current
          : nextLobby.topics[0].id
      );
    }
    if (activeRunRes.data?.run_id) {
      const active = activeRunRes.data;
      finishingRef.current = false;
      const linkedBotChallenge = nextBotChallenges.find((challenge) => challenge.game_session_id === active.run_id);
      setGame({
        ...active,
        ...(linkedBotChallenge ? {
          run_mode: "enemy_bot",
          enemy_bot_challenge_id: linkedBotChallenge.id,
          enemy_bot_name: linkedBotChallenge.bot_name,
          enemy_bot_score: linkedBotChallenge.bot_score,
          enemy_bot_difficulty: linkedBotChallenge.difficulty
        } : {}),
        currentIndex: Number(active.answered_count || 0)
      });
      setTimeLeft(Math.max(0, Math.ceil((new Date(active.ends_at).getTime() - Date.now()) / 1000)));
      setFeedback(null);
    }
  }, [myId]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoading(true);
      try {
        await refreshLobby(true);
      } catch (error) {
        if (!cancelled) setNotice(error.message || "Non è stato possibile caricare la modalità Sfida.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    init();
    return () => { cancelled = true; };
  }, [refreshLobby]);

  const finishGame = useCallback(async () => {
    if (!game?.run_id || finishingRef.current) return;
    finishingRef.current = true;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("finish_challenge_run", { p_run_id: game.run_id });
      if (error) throw error;
      let botOutcome = null;
      if (game.enemy_bot_challenge_id) {
        const { data: outcomeData, error: outcomeError } = await supabase.rpc("submit_enemy_bot_challenge_score", {
          p_challenge_id: game.enemy_bot_challenge_id
        });
        if (outcomeError) {
          console.warn("Esito della sfida bot già affidato al trigger del database:", outcomeError);
        } else {
          botOutcome = outcomeData;
        }
      }
      await refreshLobby(false);
      setGame(null);
      setFeedback(null);
      setResult(data ? {
        ...data,
        scoring_mode: game.scoring_mode || "standard",
        macumba_applied: Boolean(game.macumba_applied),
        enemy_bot_challenge_id: game.enemy_bot_challenge_id || null,
        enemy_bot_name: game.enemy_bot_name || null,
        enemy_bot_status: botOutcome?.status || null,
        enemy_bot_score: botOutcome?.bot_score ?? game.enemy_bot_score ?? null,
        enemy_bot_user_score: botOutcome?.user_score ?? data.score
      } : null);
      if (game.run_mode === "solo" || game.mode === "solo" || Number(data?.prize_points || 0) > 0) {
        await onWalletUpdate?.();
      }
    } catch (error) {
      finishingRef.current = false;
      setNotice(error.message || "Non è stato possibile concludere la partita.");
    } finally {
      setBusy(false);
    }
  }, [game, onWalletUpdate, refreshLobby]);

  finishRef.current = finishGame;

  useEffect(() => {
    if (!game?.run_id) return undefined;
    finishingRef.current = false;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((new Date(game.ends_at).getTime() - Date.now()) / 1000));
      setTimeLeft(seconds);
      if (seconds <= 0) finishRef.current?.();
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [game?.run_id, game?.ends_at]);

  const chosenTopic = useMemo(
    () => lobby.topics.find((topic) => topic.id === selectedTopic) || null,
    [lobby.topics, selectedTopic]
  );
  const currentQuestion = game && !feedback
    ? game.questions?.[Number(game.answered_count || 0)] || null
    : null;
  const progress = game
    ? Math.min(100, (Number(game.answered_count || 0) / (game.questions?.length || 100)) * 100)
    : 0;
  const isTriviaTopic = chosenTopic?.slug === "trivia";
  const topicExtraRunsUsed = Number(chosenTopic?.post_40_solo_runs_used || 0);
  const topicExtraRunsRemaining = chosenTopic?.over_40_unlocked
    ? Number(chosenTopic?.post_40_solo_runs_remaining || 0)
    : null;
  const topicSoloLocked = !isTriviaTopic && Boolean(chosenTopic?.post_40_solo_runs_exhausted);

  async function startGame() {
    if (!selectedTopic || busy || game) return;
    if (mode === "solo" && chosenTopic?.slug !== "trivia" && chosenTopic?.post_40_solo_runs_exhausted) {
      setNotice("Hai superato i 40 punti in questo argomento e hai già utilizzato le 3 prove individuali aggiuntive disponibili.");
      return;
    }
    if (mode === "solo" && chosenTopic?.slug !== "trivia" && Number(lobby.daily_solo_runs || 0) >= Number(lobby.daily_solo_limit || 3)) {
      setNotice("Hai già utilizzato le 3 prove personali disponibili per oggi. Torna domani per giocare ancora.");
      return;
    }
    if (mode === "duel" && !selectedOpponent) {
      setNotice("Scegli il Topolone a cui lanciare la Sfida.");
      return;
    }
    setBusy(true);
    setNotice("");
    setResult(null);
    try {
      const { data, error } = await supabase.rpc("start_challenge_run", {
        p_topic_id: selectedTopic,
        p_mode: mode,
        p_opponent_user_id: mode === "duel" ? selectedOpponent : null
      });
      if (error) throw error;
      finishingRef.current = false;
      if (mode === "solo" && chosenTopic?.slug !== "trivia") {
        setLobby((current) => ({ ...current, daily_solo_runs: Number(current.daily_solo_runs || 0) + 1 }));
      }
      setGame({ ...data, run_mode: mode === "solo" ? "solo" : "duel_challenger", answered_count: 0, score: 0, correct_count: 0, wrong_count: 0 });
      setTimeLeft(90);
      setFeedback(null);
      setResult(null);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile avviare la Sfida.");
    } finally {
      setBusy(false);
    }
  }

  async function startBotChallenge(challenge) {
    if (busy || game || challenge.status !== "pending" || challenge.game_session_id) return;
    if (new Date(challenge.expires_at).getTime() <= Date.now()) {
      setNotice("Il tempo per accettare questa sfida è scaduto.");
      await refreshLobby(false);
      return;
    }
    setBusy(true);
    setNotice("");
    setResult(null);
    try {
      const { data, error } = await supabase.rpc("start_enemy_bot_challenge", {
        p_challenge_id: challenge.id
      });
      if (error) throw error;
      finishingRef.current = false;
      setMode("solo");
      const triviaTopic = lobby.topics.find((topic) => topic.slug === "trivia");
      if (triviaTopic) setSelectedTopic(triviaTopic.id);
      setGame({
        ...data,
        run_mode: "enemy_bot",
        enemy_bot_challenge_id: challenge.id,
        enemy_bot_name: challenge.bot_name,
        enemy_bot_score: challenge.bot_score,
        enemy_bot_difficulty: challenge.difficulty,
        answered_count: 0,
        score: 0,
        correct_count: 0,
        wrong_count: 0
      });
      setTimeLeft(90);
      setFeedback(null);
      setNotice(`Hai accettato la sfida di ${challenge.bot_name}. Devi superare ${challenge.bot_score} punti.`);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile avviare la sfida della fazione nemica.");
      await refreshLobby(false);
    } finally {
      setBusy(false);
    }
  }

  async function answerQuestion(selectedIndex) {
    if (!game || !currentQuestion || answerBusy || feedback) return;
    setAnswerBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc("answer_challenge_question", {
        p_run_id: game.run_id,
        p_question_id: currentQuestion.id,
        p_selected_index: selectedIndex
      });
      if (error) throw error;
      setGame((current) => current ? {
        ...current,
        score: data.score,
        correct_count: data.correct_count,
        wrong_count: data.wrong_count,
        answered_count: data.answered_count
      } : current);
      setFeedback({
        ...data,
        prompt: currentQuestion.prompt,
        options: currentQuestion.options,
        selectedIndex
      });
    } catch (error) {
      setNotice(error.message || "Non è stato possibile registrare la risposta.");
      if (/Tempo scaduto/i.test(error.message || "")) finishRef.current?.();
    } finally {
      setAnswerBusy(false);
    }
  }

  function continueGame() {
    if (!game || !feedback) return;
    setFeedback(null);
    if (Number(game.answered_count) >= game.questions.length) {
      finishRef.current?.();
    }
  }

  async function acceptDuel(duelId) {
    if (busy || game) return;
    setBusy(true);
    setNotice("");
    setResult(null);
    try {
      const { data, error } = await supabase.rpc("accept_challenge", { p_duel_id: duelId });
      if (error) throw error;
      finishingRef.current = false;
      setGame({ ...data, run_mode: "duel_opponent", answered_count: 0, score: 0, correct_count: 0, wrong_count: 0 });
      setTimeLeft(90);
      setFeedback(null);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile accettare la Sfida.");
      await refreshLobby(false);
    } finally {
      setBusy(false);
    }
  }

  async function declineDuel(duelId) {
    setBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.rpc("decline_challenge", { p_duel_id: duelId });
      if (error) throw error;
      await refreshLobby(false);
      setNotice("Hai rifiutato la Sfida.");
    } catch (error) {
      setNotice(error.message || "Non è stato possibile rifiutare la Sfida.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadTopic(event) {
    event.preventDefault();
    if (uploadBusy) return;
    let questions;
    try {
      questions = JSON.parse(adminJson);
    } catch {
      setNotice("Il contenuto delle domande non è un JSON valido.");
      return;
    }
    if (!Array.isArray(questions) || questions.length !== 100) {
      setNotice("Il pacchetto deve contenere esattamente 100 domande.");
      return;
    }
    const slug = slugify(adminTitle);
    if (!slug) {
      setNotice("Inserisci il nome dell'argomento.");
      return;
    }
    setUploadBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc("admin_upload_challenge_topic", {
        p_slug: slug,
        p_title: adminTitle.trim(),
        p_description: adminDescription.trim(),
        p_questions: questions
      });
      if (error) throw error;
      setAdminTitle("");
      setAdminDescription("");
      setAdminJson("");
      await refreshLobby(false);
      setNotice(`Argomento “${data.title}” caricato: ${data.questions_loaded} domande disponibili.`);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile caricare l'argomento.");
    } finally {
      setUploadBusy(false);
    }
  }

  async function loadJsonFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      JSON.parse(text);
      setAdminJson(text);
      setNotice("File JSON caricato. Controlla il contenuto e conferma l'argomento.");
    } catch {
      setNotice("Il file selezionato non contiene JSON valido.");
    } finally {
      event.target.value = "";
    }
  }

  const soloRunsToday = Number(lobby.daily_solo_runs || 0);
  const soloRunsLimit = Number(lobby.daily_solo_limit || 3);
  const soloRunsRemaining = Math.max(0, soloRunsLimit - soloRunsToday);
  const paidDuelOpponentIdsToday = lobby.paid_duel_opponent_ids_today || [];
  const selectedOpponentAlreadyRewarded = paidDuelOpponentIdsToday.includes(selectedOpponent);
  const incomingDuels = lobby.duels.filter((duel) => duel.is_incoming && duel.status === "waiting");
  const sentDuels = lobby.duels.filter((duel) => !(duel.is_incoming && duel.status === "waiting"));
  const incomingCount = incomingDuels.length;

  return (
    <section className="dashboard-section challenge-page">
      <div className="challenge-hero">
        <div>
          <p className="section-kicker">{mode === "tokyo" ? "NUOVA MODALITÀ · DADI E BLUFF" : mode === "uno" ? "NUOVA MODALITÀ · CARTE E STRATEGIA" : mode === "risk" ? "NUOVA MODALITÀ · CONQUISTA TERRITORIALE" : mode === "poker" ? "NUOVA MODALITÀ · TEXAS HOLD’EM" : "NUOVA MODALITÀ · 90 SECONDI"}</p>
          <h2>{mode === "tokyo" ? "La Sfida · Tokyo" : mode === "uno" ? "La Sfida · UNO" : mode === "risk" ? "La Sfida · Risiko" : mode === "poker" ? "La Sfida · Poker" : "La Sfida"}</h2>
          <p>{mode === "tokyo" ? "Inganna gli avversari, smaschera i bluff e resta l'ultimo Topolone in gara." : mode === "uno" ? "Gioca le tue carte, cambia il colore e libera la mano prima degli avversari." : mode === "risk" ? "Conquista territori, rinforza le frontiere e affronta gli altri Topoloni a colpi di dadi." : mode === "poker" ? "Siediti al tavolo, leggi le puntate e gioca la tua mano di Texas Hold’em contro CPU o Topoloni." : "Metti alla prova la tua conoscenza. Rispondi a più domande possibili prima che il tempo finisca."}</p>
        </div>
        <div className="challenge-hero-stamp"><strong>{mode === "tokyo" ? "21" : mode === "uno" ? "UNO" : mode === "risk" ? "24" : mode === "poker" ? "♠" : "90"}</strong><small>{mode === "tokyo" ? "TOKYO" : mode === "uno" ? "CARTE" : mode === "risk" ? "TERRITORI" : mode === "poker" ? "CARTE" : "SECONDI"}</small></div>
      </div>

      {notice && <div className="challenge-notice" role="status">{notice}</div>}
      {loading ? (
        <div className="loading-panel"><span className="loading-spinner" /> Preparazione delle sfide…</div>
      ) : (
        <>
          {!game && (
            <>
              {mode !== "tokyo" && mode !== "uno" && mode !== "risk" && mode !== "poker" && (
                <details className="challenge-rules">
                  <summary>Regole dei punteggi e dei premi</summary>
                  <div className="challenge-rules-grid">
                    <div><strong>+2</strong><span>Risposta corretta</span></div>
                    <div><strong>−1</strong><span>Risposta errata</span></div>
                    <div><strong>30 pt</strong><span>Premio per il duello giornaliero</span></div>
                    <div><strong>40+</strong><span>Sblocca 3 prove extra con +1/−2</span></div>
                  </div>
                </details>
              )}

              <nav className="challenge-mode-grid" aria-label="Seleziona una modalità di gioco">
                <button type="button" aria-pressed={mode === "solo"} aria-label="Sfida personale" title="Sfida personale" className={mode === "solo" ? "challenge-mode-card selected" : "challenge-mode-card"} onClick={() => setMode("solo")}>
                  <span className="challenge-mode-icon">◈</span><strong>Personale</strong>
                </button>
                <button type="button" aria-pressed={mode === "duel"} aria-label="Sfida un altro Topolone" title="Sfida un altro Topolone" className={mode === "duel" ? "challenge-mode-card selected" : "challenge-mode-card"} onClick={() => setMode("duel")}>
                  <span className="challenge-mode-icon">⚔</span><strong>Duello</strong>
                </button>
                <button type="button" aria-pressed={mode === "tokyo"} aria-label="Tokyo" title="Tokyo" className={mode === "tokyo" ? "challenge-mode-card selected" : "challenge-mode-card"} onClick={() => setMode("tokyo")}>
                  <span className="challenge-mode-icon">🎲</span><strong>Tokyo</strong>
                </button>
                <button type="button" aria-pressed={mode === "uno"} aria-label="UNO" title="UNO" className={mode === "uno" ? "challenge-mode-card selected" : "challenge-mode-card"} onClick={() => setMode("uno")}>
                  <span className="challenge-mode-icon">🃏</span><strong>UNO</strong>
                </button>
                <button type="button" aria-pressed={mode === "risk"} aria-label="Risiko" title="Risiko" className={mode === "risk" ? "challenge-mode-card selected" : "challenge-mode-card"} onClick={() => setMode("risk")}>
                  <span className="challenge-mode-icon">⚔️</span><strong>Risiko</strong>
                </button>
                <button type="button" aria-pressed={mode === "poker"} aria-label="Poker Texas Hold'em" title="Poker Texas Hold'em" className={mode === "poker" ? "challenge-mode-card selected" : "challenge-mode-card"} onClick={() => setMode("poker")}>
                  <span className="challenge-mode-icon">♠</span><strong>Poker</strong>
                </button>
              </nav>
              {!game && botChallenges.length > 0 && (
                <section className="challenge-duel-section challenge-bot-challenges">
                  <div>
                    <p className="section-kicker">TRASMISSIONI DEL GENERALE</p>
                    <h3>Sfide della fazione nemica</h3>
                  </div>
                  <div className="challenge-duel-list">
                    {botChallenges.slice(0, 10).map((challenge) => {
                      const expired = new Date(challenge.expires_at).getTime() <= Date.now();
                      const statusText = challenge.status === "user_won"
                        ? "Hai sconfitto il bot"
                        : challenge.status === "bot_won"
                          ? "Vittoria del bot"
                          : challenge.status === "no_participation"
                            ? "Scaduta senza partecipazione"
                            : expired ? "In attesa di risoluzione" : "In attesa della tua risposta";
                      return (
                        <article className="challenge-duel-card" key={challenge.id}>
                          <div>
                            <strong>{challenge.bot_name} · {challenge.topic_title || "Trivia"}</strong>
                            <p>Difficoltà {challenge.difficulty} · Punteggio da battere: <b>{challenge.bot_score}</b></p>
                            <small>Scadenza: {new Date(challenge.expires_at).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })}</small>
                            {challenge.status !== "pending" && <small>{statusText}{challenge.user_score !== null ? ` · tuo punteggio: ${challenge.user_score}` : ""}</small>}
                          </div>
                          {challenge.status === "pending" && !challenge.game_session_id && !expired ? (
                            <div className="challenge-duel-actions">
                              <button type="button" className="primary" disabled={busy || Boolean(game)} onClick={() => startBotChallenge(challenge)}>Accetta e gioca</button>
                            </div>
                          ) : challenge.status === "pending" && challenge.game_session_id ? (
                            <span className="challenge-duel-status">Partita avviata</span>
                          ) : (
                            <span className={"challenge-duel-status " + challenge.status}>{statusText}</span>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}
              {mode === "solo" && (
                <p className="challenge-meta-line">
                  {isTriviaTopic ? (
                    <>Partite Trivia <strong>illimitate</strong><span>Nessun limite giornaliero</span></>
                  ) : (
                    <>Prove personali oggi <strong>{soloRunsToday}/{soloRunsLimit}</strong>
                      <span>{soloRunsRemaining > 0 ? soloRunsRemaining + " disponibili" : "limite giornaliero raggiunto"}</span>
                    </>
                  )}
                </p>
              )}

              {mode === "tokyo" ? (
                <TokyoMode session={session} onWalletUpdate={onWalletUpdate} targetGameId={initialRoomId} onInviteHandled={onTokyoInviteHandled} />
              ) : mode === "uno" ? (
                <UnoMode session={session} onWalletUpdate={onWalletUpdate} />
              ) : mode === "risk" ? (
                <RiskMode session={session} onWalletUpdate={onWalletUpdate} />
              ) : mode === "poker" ? (
                <TexasHoldemMode session={session} onWalletUpdate={onWalletUpdate} />
              ) : (
              <div className="challenge-start-panel">
                <div>
                  <p className="section-kicker">SCEGLI L'ARGOMENTO</p>
                  <select value={selectedTopic} onChange={(event) => setSelectedTopic(event.target.value)} disabled={busy || lobby.topics.length === 0}>
                    {lobby.topics.length === 0 && <option value="">Nessun argomento disponibile</option>}
                    {lobby.topics.map((topic) => (
                      <option key={topic.id} value={topic.id}>{topic.title} · {topic.question_count} {topic.slug === "trivia" ? "domande nel mix" : "domande"}</option>
                    ))}
                  </select>
                  {chosenTopic && <p className="challenge-topic-description">{chosenTopic.description}</p>}
                  {chosenTopic && (
                    <p className="challenge-topic-description">
                      {isTriviaTopic
                        ? "Trivia non ha limiti di partite: puoi giocare tutte le volte che vuoi. Le regole standard dei punteggi restano attive."
                        : chosenTopic.over_40_unlocked
                          ? topicSoloLocked
                            ? "Hai superato i 40 punti in questo argomento e hai esaurito le 3 prove individuali aggiuntive: non puoi più giocare in solitaria su questo argomento."
                            : `Hai superato i 40 punti: ti restano ${topicExtraRunsRemaining} prove individuali su questo argomento (usate ${topicExtraRunsUsed}/3). In queste prove ottieni +1 per risposta corretta e perdi 2 punti per risposta errata.`
                          : "Quando concludi una prova individuale con più di 40 punti, sblocchi altre 3 prove su questo argomento. In quelle prove ottieni +1 per risposta corretta e perdi 2 punti per risposta errata."}
                    </p>
                  )}
                </div>
                {mode === "duel" && (
                  <div>
                    <p className="section-kicker">SCEGLI IL TOPOLONE</p>
                    <select value={selectedOpponent} onChange={(event) => setSelectedOpponent(event.target.value)} disabled={busy}>
                      <option value="">Scegli un avversario…</option>
                      {players.map((player) => <option key={player.id} value={player.id}>{player.username}</option>)}
                    </select>
                    {selectedOpponent && (
                      <p className="challenge-topic-description">
                        {selectedOpponentAlreadyRewarded
                          ? "Avete già disputato la sfida premiata di oggi: questa partita sarà solo per divertimento, senza punti premio."
                          : "Questa è la vostra sfida giornaliera per il premio di 30 punti. Le eventuali sfide successive saranno solo per divertimento."}
                      </p>
                    )}
                  </div>
                )}
                <button type="button" className="primary challenge-start-button" onClick={startGame} disabled={busy || !selectedTopic || (mode === "solo" && !isTriviaTopic && (soloRunsToday >= soloRunsLimit || topicSoloLocked)) || (mode === "duel" && !selectedOpponent)}>
                  {busy
                    ? "Preparazione…"
                    : mode === "solo" && topicSoloLocked
                      ? "Prove individuali esaurite"
                      : mode === "solo"
                        ? "Inizia la prova"
                        : "Inizia e lancia la Sfida"}
                </button>
              </div>
              )}
            </>
          )}

          {game && (
            <div className="challenge-game">
              <div className="challenge-game-top">
                <div>
                  <p className="section-kicker">{game.run_mode === "enemy_bot" ? "SFIDA DELLA FAZIONE NEMICA" : game.mode === "solo" ? "SFIDA PERSONALE" : game.run_mode === "duel_opponent" ? "SFIDA RICEVUTA" : "LA TUA SFIDA"}</p>
                  <h3>{game.topic_title}</h3>
                  {game.run_mode === "enemy_bot" && (
                    <p className="challenge-topic-description">
                      {game.enemy_bot_name} · PUNTEGGIO DA BATTERE: <strong>{game.enemy_bot_score}</strong> · DIFFICOLTÀ {game.enemy_bot_difficulty}
                    </p>
                  )}
                  {game.mode === "solo" && game.scoring_mode === "post_40" && (
                    <p className="challenge-topic-description">
                      PROVA DOPO I 40 PUNTI · +1 RISPOSTA CORRETTA · −2 RISPOSTA ERRATA
                    </p>
                  )}
                  {game.mode !== "solo" && (
                    <p className="challenge-topic-description">
                      {Number(game.prize_points || 0) > 0
                        ? "SFIDA CON PREMIO · 30 PUNTI"
                        : "SFIDA PER DIVERTIMENTO · NESSUN PREMIO"}
                    </p>
                  )}
                </div>
                <div className={timeLeft <= 15 ? "challenge-timer urgent" : "challenge-timer"}>
                  <strong>{timeLeft}</strong><span>SEC</span>
                </div>
              </div>
              <div className="challenge-score-row">
                <div><small>PUNTEGGIO</small><strong>{formatScore(game.score)}</strong></div>
                <div><small>CORRETTE</small><strong>{game.correct_count}</strong></div>
                <div><small>ERRATE</small><strong>{game.wrong_count}</strong></div>
                <div><small>RISPOSTE</small><strong>{game.answered_count}/100</strong></div>
              </div>
              <div className="challenge-progress"><span style={{ width: progress + "%" }} /></div>
              {game.macumba_applied && (
                <p className="challenge-topic-description" role="status">
                  Macumba attiva: {game.scoring_mode === "post_40"
                    ? "ogni risposta corretta vale 0 punti e ogni risposta errata costa 3 punti."
                    : "ogni risposta corretta vale 1 punto e ogni risposta errata costa 2 punti."} Ogni punto sottratto viene accreditato al mittente come punto classifica.
                </p>
              )}

              {feedback ? (
                <div className={feedback.is_correct ? "challenge-feedback correct" : "challenge-feedback wrong"}>
                  <p className="section-kicker">{feedback.is_correct ? "RISPOSTA CORRETTA" : "RISPOSTA ERRATA"}</p>
                  <h3>{formatScore(feedback.points_delta)} {Math.abs(Number(feedback.points_delta)) === 1 ? "punto" : "punti"}</h3>
                  <p className="challenge-feedback-question">{feedback.prompt}</p>
                  <p>Risposta corretta: <strong>{feedback.options[feedback.correct_index]}</strong></p>
                  {feedback.explanation && <p className="challenge-explanation">{feedback.explanation}</p>}
                  <button type="button" className="primary" onClick={continueGame}>
                    {Number(game.answered_count) >= game.questions.length ? "Vedi il risultato" : "Prossima domanda"}
                  </button>
                </div>
              ) : currentQuestion ? (
                <div className="challenge-question-card">
                  <div className="challenge-question-meta">
                    <span>DOMANDA {Number(game.answered_count) + 1} / 100</span>
                    <span>{currentQuestion.difficulty}</span>
                    {game.topic_title === "Trivia" && currentQuestion.category_title && (
                      <span>{currentQuestion.category_title}</span>
                    )}
                  </div>
                  <h3>{currentQuestion.prompt}</h3>
                  <div className="challenge-options">
                    {currentQuestion.options.map((option, index) => (
                      <button key={index} type="button" disabled={answerBusy || timeLeft <= 0} onClick={() => answerQuestion(index)}>
                        <span>{String.fromCharCode(65 + index)}</span>{option}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="challenge-question-card">
                  <h3>Hai completato tutte le domande disponibili.</h3>
                  <button type="button" className="primary" onClick={() => finishRef.current?.()}>Concludi e invia il risultato</button>
                </div>
              )}
              <button type="button" className="challenge-end-button" onClick={() => {
                if (window.confirm("Vuoi concludere subito la partita? Il punteggio attuale sarà registrato.")) finishRef.current?.();
              }} disabled={busy}>
                Termina la partita
              </button>
            </div>
          )}

          {result && !game && (
            <div className="challenge-result">
              <p className="section-kicker">RISULTATO DELLA PROVA</p>
              <h3>{result.status === "waiting" ? "Sfida inviata!" : result.status === "tie" ? "È un pareggio" : result.winner_user_id === myId ? "Hai vinto!" : result.winner_user_id ? "La sfida è persa" : "Prova conclusa"}</h3>
              <div className="challenge-result-score">{formatScore(result.score)}</div>
              <p>{result.correct_count || 0} risposte corrette · {result.wrong_count || 0} errate · {result.answered_count || 0} risposte date</p>
              {result.enemy_bot_status && (
                <p className="challenge-result-reward">
                  {result.enemy_bot_status === "user_won"
                    ? `Hai superato ${result.enemy_bot_name}: il bot perde 50 punti.`
                    : result.enemy_bot_status === "bot_won"
                      ? `${result.enemy_bot_name} ha vinto: guadagna 150 punti.`
                      : `La sfida è scaduta: ${result.enemy_bot_name} guadagna 150 punti.`}
                  {" "}Punteggio tuo: <strong>{formatScore(result.enemy_bot_user_score)} · Bot: {result.enemy_bot_score}</strong>
                </p>
              )}
              {result.macumba_applied && (
                <p>Macumba era attiva: {result.scoring_mode === "post_40"
                  ? "0 punti per una risposta corretta e −3 per una errata."
                  : "+1 punto per una risposta corretta e −2 per una errata."}</p>
              )}
              {result.mode === "solo" && result.scoring_mode === "post_40" && !result.macumba_applied && (
                <p>Hai giocato con la regola successiva ai 40 punti: +1 per ogni risposta corretta e −2 per ogni risposta errata.</p>
              )}
              {result.mode === "solo" && (
                <p className="challenge-result-reward">
                  Variazione del portafoglio: <strong>{formatScore(result.wallet_delta)} punti</strong>
                  {result.wallet_delta !== result.score && result.score < 0 && <small> La perdita è stata limitata ai punti presenti nel portafoglio.</small>}
                </p>
              )}
              {result.status === "waiting" && (
                <p>
                  Il tuo avversario è stato avvisato. Ora ha 90 secondi per superare il tuo punteggio di {result.score} punti.
                  {Number(result.prize_points || 0) > 0 ? " Questa è la sfida premiata da 30 punti." : " Questa partita è solo per divertimento, senza premio."}
                </p>
              )}
              {result.status === "completed" && (
                <p>
                  {Number(result.prize_points || 0) > 0
                    ? result.winner_user_id === myId
                      ? "Hai vinto e hai ricevuto 30 punti nel portafoglio."
                      : "L'avversario ha vinto e ha ricevuto 30 punti."
                    : result.winner_user_id === myId
                      ? "Hai vinto! Questa sfida era solo per divertimento: nessun punto premio."
                      : "Hai perso, ma questa sfida era solo per divertimento: nessun punto premio."}
                </p>
              )}
              {result.status === "tie" && <p>Avete ottenuto lo stesso punteggio: nessuno riceve i 30 punti.</p>}
              <button type="button" className="primary" onClick={() => setResult(null)}>Torna alla modalità Sfida</button>
            </div>
          )}

          {!game && mode !== "tokyo" && mode !== "uno" && mode !== "risk" && incomingCount > 0 && (
            <section className="challenge-duel-section">
              <div className="section-title-row">
                <div><p className="section-kicker">INVITI RICEVUTI</p><h3>Ti hanno sfidato</h3></div>
                <span className="section-count">{incomingCount}</span>
              </div>
              {incomingDuels.map((duel) => (
                <article className="challenge-duel-card incoming" key={duel.id}>
                  <div>
                    <strong>{duel.challenger_name} ti sfida su {duel.topic_title}</strong>
                    <p>
                      Devi superare il punteggio di <b>{duel.challenger_score}</b> punti in 90 secondi
                      {Number(duel.prize_points || 0) > 0 ? " per vincere 30 punti." : " per divertimento: questa sfida non assegna punti premio."}
                    </p>
                  </div>
                  <div className="challenge-duel-actions">
                    <button type="button" className="primary" disabled={busy} onClick={() => acceptDuel(duel.id)}>Accetta e gioca</button>
                    <button type="button" className="ghost" disabled={busy} onClick={() => declineDuel(duel.id)}>Rifiuta</button>
                  </div>
                </article>
              ))}
            </section>
          )}

          {!game && mode !== "tokyo" && mode !== "uno" && mode !== "risk" && sentDuels.length > 0 && (
            <details className="challenge-duel-section challenge-history">
              <summary>
                <span><small>LE TUE SFIDE</small><strong>Duelli inviati e risultati</strong></span>
                <b>{sentDuels.length}</b>
              </summary>
              <div className="challenge-duel-list">
                {sentDuels.slice(0, 12).map((duel) => (
                  <article className="challenge-duel-card" key={duel.id}>
                    <div>
                      <strong>Contro {duel.is_incoming ? duel.challenger_name : duel.opponent_name} · {duel.topic_title}</strong>
                      <p>
                        {duel.is_incoming
                          ? (duel.opponent_score !== null ? "Il tuo punteggio: " + duel.opponent_score : "La tua manche non è ancora conclusa")
                          : (duel.challenger_score !== null ? "Il tuo punteggio: " + duel.challenger_score : "La tua manche non è ancora conclusa")}
                        {duel.challenger_score !== null && duel.opponent_score !== null
                          ? " · " + (duel.is_incoming ? "Avversario: " + duel.challenger_score : "Avversario: " + duel.opponent_score)
                          : ""}
                      </p>
                      {duel.status === "completed" && (
                        <small>
                          {Number(duel.prize_points || 0) > 0
                            ? duel.winner_user_id === myId ? "Vittoria · 30 punti assegnati" : "Sconfitta · 30 punti all'avversario"
                            : duel.winner_user_id === myId ? "Vittoria · solo divertimento" : "Sconfitta · solo divertimento"}
                        </small>
                      )}
                      {duel.status === "tie" && <small>Pareggio · nessun premio assegnato</small>}
                    </div>
                    <span className={"challenge-duel-status " + duel.status}>{statusLabel(duel.status)}</span>
                  </article>
                ))}
              </div>
            </details>
          )}

          {!game && mode !== "uno" && mode !== "tokyo" && mode !== "risk" && profile?.role === "admin" && (
            <section className="challenge-admin">
              <div className="section-title-row">
                <div><p className="section-kicker">PANNELLO AMMINISTRATORE</p><h3>Carica un nuovo argomento</h3></div>
                <span className="section-symbol">✎</span>
              </div>
              <p>Ogni argomento deve contenere esattamente 100 domande, ciascuna con quattro opzioni, indice della risposta corretta e difficoltà. Il caricamento viene validato dal database.</p>
              <form onSubmit={uploadTopic}>
                <label>Nome dell'argomento
                  <input value={adminTitle} onChange={(event) => setAdminTitle(event.target.value)} placeholder="Es. Spider-Man" required />
                </label>
                <label>Descrizione
                  <input value={adminDescription} onChange={(event) => setAdminDescription(event.target.value)} placeholder="100 domande di difficoltà media e alta" />
                </label>
                <label>File JSON delle 100 domande
                  <input type="file" accept=".json,application/json" onChange={loadJsonFile} />
                </label>
                <label>Oppure incolla il JSON
                  <textarea rows={7} value={adminJson} onChange={(event) => setAdminJson(event.target.value)} placeholder={`[\n  {\n    "prompt": "La domanda?",\n    "options": ["A", "B", "C", "D"],\n    "answer_index": 0,\n    "difficulty": "medio",\n    "explanation": "Spiegazione breve",\n    "source_url": "https://..."\n  }\n]`} />
                </label>
                <button type="submit" className="primary full" disabled={uploadBusy || !adminTitle.trim() || !adminJson.trim()}>
                  {uploadBusy ? "Caricamento in corso…" : "Carica argomento · 100 domande"}
                </button>
              </form>
              <small>Identificativo: verrà generato automaticamente dal nome dell'argomento. Per evitare sostituzioni accidentali, ogni identificativo può essere caricato una sola volta.</small>
            </section>
          )}
        </>
      )}
    </section>
  );
}
