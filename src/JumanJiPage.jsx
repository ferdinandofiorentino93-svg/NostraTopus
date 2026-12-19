import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import "./jumanji.css";

const SPACE_META = {
  start: { icon: "🏁", label: "Partenza" },
  degree: { icon: "🎓", label: "Laurea" },
  aura_gain: { icon: "✨", label: "Aura +" },
  aura_loss: { icon: "🪙", label: "Aura −" },
  tool_gain: { icon: "🎁", label: "Strumento +" },
  tool_loss: { icon: "🧰", label: "Strumento −" },
  pack_price: { icon: "📈", label: "Bustine" },
  riddle: { icon: "❓", label: "Enigma" },
  sbugbata: { icon: "💥", label: "Sbugbata" },
  smarmellata: { icon: "🍇", label: "Smarmellata" },
  shield: { icon: "🛡️", label: "Rifugio" },
  advance: { icon: "🪢", label: "Avanti" },
  retreat: { icon: "🕳️", label: "Indietro" },
  mystery: { icon: "🎲", label: "Imprevisto" }
};

const STATUS_LABELS = {
  lobby: "In attesa",
  active: "In corso",
  completed: "Conclusa",
  cancelled: "Annullata"
};

function shortName(name = "") {
  return String(name).trim().slice(0, 1).toUpperCase() || "•";
}

function formatDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleString("it-IT", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function getSpaceIcon(type) {
  return SPACE_META[type]?.icon || "•";
}

export default function JumanJiPage({ session, onWalletUpdate }) {
  const userId = session?.user?.id;
  const [openGames, setOpenGames] = useState([]);
  const [myGames, setMyGames] = useState([]);
  const [gameState, setGameState] = useState(null);
  const [activeGameId, setActiveGameId] = useState("");
  const [maxPlayers, setMaxPlayers] = useState(4);
  const [selectedAnswer, setSelectedAnswer] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [lastEvent, setLastEvent] = useState(null);
  const [diceValue, setDiceValue] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [timeLeft, setTimeLeft] = useState(8);
  const timeoutSubmittedRef = useRef(null);

  const callRpc = useCallback(async (name, args = {}) => {
    if (!supabase) throw new Error("Il collegamento a NostraTopus non è disponibile.");
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw error;
    return data;
  }, []);

  const refreshLists = useCallback(async (quiet = true) => {
    if (!userId) return;
    if (!quiet) setLoading(true);
    try {
      const [lobby, mine] = await Promise.all([
        callRpc("jumanji_get_lobby"),
        callRpc("jumanji_get_my_games")
      ]);
      setOpenGames(Array.isArray(lobby) ? lobby : []);
      setMyGames(Array.isArray(mine) ? mine : []);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile aggiornare le partite di JumanJi.");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [callRpc, userId]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoading(true);
      try {
        const [lobby, mine] = await Promise.all([
          callRpc("jumanji_get_lobby"),
          callRpc("jumanji_get_my_games")
        ]);
        if (cancelled) return;
        const open = Array.isArray(lobby) ? lobby : [];
        const own = Array.isArray(mine) ? mine : [];
        setOpenGames(open);
        setMyGames(own);

        const resumable = own.find((item) => item.status === "active" && item.my_player_status !== "resigned")
          || own.find((item) => item.status === "active")
          || own.find((item) => item.status === "lobby");
        if (resumable?.id) {
          const state = await callRpc("jumanji_get_state", { p_game_id: resumable.id });
          if (!cancelled) {
            setActiveGameId(resumable.id);
            setGameState(state);
          }
        }
      } catch (error) {
        if (!cancelled) setNotice(error.message || "Non è stato possibile caricare JumanJi.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    if (userId) init();
    else setLoading(false);
    return () => { cancelled = true; };
  }, [callRpc, userId]);

  const players = gameState?.players || [];
  const board = gameState?.board || [];
  const game = gameState?.game || null;
  const pending = gameState?.pending || null;
  const me = players.find((player) => player.user_id === userId) || null;
  const currentPlayer = players.find((player) => player.user_id === game?.current_turn_user_id) || null;
  const isMyTurn = Boolean(game?.status === "active" && game.current_turn_user_id === userId && me?.status === "active");
  const isCreator = Boolean(game?.created_by === userId);
  const isWinner = Boolean(game?.status === "completed" && game?.winner_user_id === userId);
  const winner = players.find((player) => player.user_id === game?.winner_user_id);
  const joinedGameIds = useMemo(() => new Set(myGames.map((item) => item.id)), [myGames]);
  const joinableGames = openGames.filter((item) => !joinedGameIds.has(item.id));
  const pendingOptions = Array.isArray(pending?.options) ? pending.options : [];

  useEffect(() => {
    if (!pending?.turn_id || !pending.created_at || !isMyTurn) {
      setTimeLeft(8);
      return undefined;
    }

    const deadline = new Date(pending.created_at).getTime() + 8000;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setTimeLeft(remaining);
      if (remaining <= 0 && timeoutSubmittedRef.current !== pending.turn_id) {
        timeoutSubmittedRef.current = pending.turn_id;
        submitAnswer(-1);
      }
    };

    tick();
    const timerId = window.setInterval(tick, 100);
    return () => window.clearInterval(timerId);
  }, [pending?.turn_id, pending?.created_at, isMyTurn]);

  async function createGame() {
    setBusy(true);
    setNotice("");
    try {
      const gameId = await callRpc("jumanji_create_game", { p_max_players: Number(maxPlayers) });
      const state = await callRpc("jumanji_get_state", { p_game_id: gameId });
      setActiveGameId(gameId);
      setGameState(state);
      setFeedback(null);
      setLastEvent(null);
      setDiceValue(null);
      await refreshLists(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile creare la partita.");
    } finally {
      setBusy(false);
    }
  }

  async function joinGame(gameId) {
    setBusy(true);
    setNotice("");
    try {
      const state = await callRpc("jumanji_join_game", { p_game_id: gameId });
      setActiveGameId(gameId);
      setGameState(state);
      setFeedback(null);
      setLastEvent(null);
      setDiceValue(null);
      await refreshLists(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile entrare nella partita.");
    } finally {
      setBusy(false);
    }
  }

  async function openGame(gameId) {
    setBusy(true);
    setNotice("");
    try {
      const state = await callRpc("jumanji_get_state", { p_game_id: gameId });
      setActiveGameId(gameId);
      setGameState(state);
      setFeedback(null);
      setLastEvent(null);
      setDiceValue(null);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile riaprire la partita.");
      await refreshLists(true);
    } finally {
      setBusy(false);
    }
  }

  async function startGame() {
    if (!activeGameId) return;
    setBusy(true);
    setNotice("");
    try {
      const state = await callRpc("jumanji_start_game", { p_game_id: activeGameId });
      setGameState(state);
      setFeedback(null);
      setLastEvent({ type: "start", message: "Il tabellone si è risvegliato. Che abbia inizio JumanJi!" });
      await refreshLists(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile avviare la partita.");
    } finally {
      setBusy(false);
    }
  }

  async function rollDice() {
    if (!activeGameId || !isMyTurn || pending || busy) return;
    setBusy(true);
    setNotice("");
    setFeedback(null);
    try {
      const response = await callRpc("jumanji_roll_dice", { p_game_id: activeGameId });
      setDiceValue(response?.dice ?? null);
      setLastEvent(response?.event || null);
      if (response?.state) setGameState(response.state);
      await onWalletUpdate?.();
      await refreshLists(true);
    } catch (error) {
      setNotice(error.message || "Il dado non è riuscito a rotolare.");
    } finally {
      setBusy(false);
    }
  }

  async function submitAnswer(answerOverride = null) {
    // React passes a click event to handlers used directly as onClick callbacks.
    // Only the explicit -1 timeout sentinel may override the selected answer.
    const answerIndex = answerOverride === -1 ? -1 : selectedAnswer;
    if (!activeGameId || !pending || busy) return;
    if (!Number.isInteger(answerIndex) || (answerIndex !== -1 && (answerIndex < 0 || answerIndex > 3))) {
      setNotice("Seleziona una risposta prima di confermare.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const response = await callRpc("jumanji_answer", {
        p_game_id: activeGameId,
        p_selected_index: answerIndex
      });
      setFeedback(response?.feedback || null);
      if (response?.state) setGameState(response.state);
      setSelectedAnswer(null);
      await onWalletUpdate?.();
      await refreshLists(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile registrare la risposta.");
    } finally {
      setBusy(false);
    }
  }

  async function refreshCurrentGame() {
    if (!activeGameId) return;
    setBusy(true);
    try {
      const state = await callRpc("jumanji_get_state", { p_game_id: activeGameId });
      setGameState(state);
      await refreshLists(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile aggiornare la partita.");
    } finally {
      setBusy(false);
    }
  }

  async function resignGame() {
    if (!activeGameId || game?.status !== "active" || me?.status !== "active" || busy) return;
    if (!window.confirm("Vuoi abbandonare la spedizione JumanJi? Il tuo personaggio sarà escluso dai turni. Gli altri continueranno; se resta un solo partecipante attivo, vincerà per ritiro degli avversari.")) return;
    setBusy(true);
    setNotice("");
    setFeedback(null);
    setSelectedAnswer(null);
    try {
      const response = await callRpc("jumanji_resign", { p_game_id: activeGameId });
      if (response?.state) setGameState(response.state);
      setNotice(response?.message || "Ti sei ritirato dalla spedizione JumanJi.");
      await refreshLists(true);
    } catch (error) {
      setNotice(error.message || "Non è stato possibile abbandonare la spedizione.");
    } finally {
      setBusy(false);
    }
  }

  function leaveBoard() {
    setActiveGameId("");
    setGameState(null);
    setSelectedAnswer(null);
    setFeedback(null);
    setLastEvent(null);
    setDiceValue(null);
    refreshLists(true);
  }

  const questionTitle = pending?.space_type === "riddle"
    ? "Indovinello JumanJi"
    : pending?.topic_title || "Esame della giungla";

  return (
    <section className="dashboard-section jumanji-page">
      <header className="jumanji-hero">
        <div className="jumanji-hero-copy">
          <p className="section-kicker">TEMPO LIBERO · GIOCO DA TAVOLO</p>
          <h2>JumanJi</h2>
          <p>Il tabellone ti osserva. Conquista 6 lauree e fuggi dal circuito.</p>
          <div className="jumanji-hero-tags">
            <span>🎲 48 caselle</span>
            <span>🎓 6 lauree</span>
            <span>🌿 Imprevisti reali</span>
          </div>
        </div>
        <div className="jumanji-emblem" aria-hidden="true">
          <span>J</span>
          <small>THE BOARD IS ALIVE</small>
        </div>
      </header>

      {notice && <div className="jumanji-notice" role="status">{notice}</div>}

      {loading ? (
        <div className="loading-panel"><span className="loading-spinner" /> La giungla si sta preparando…</div>
      ) : !activeGameId || !gameState ? (
        <div className="jumanji-lobby">
          <section className="jumanji-create-panel">
            <div>
              <p className="section-kicker">NUOVA SPEDIZIONE</p>
              <h3>Apri il tabellone</h3>
              <p>Scegli quanti Topoloni possono prendere parte alla spedizione. Puoi creare anche una partita in solitaria.</p>
            </div>
            <div className="jumanji-create-controls">
              <label htmlFor="jumanji-player-count">Partecipanti</label>
              <select id="jumanji-player-count" value={maxPlayers} onChange={(event) => setMaxPlayers(Number(event.target.value))} disabled={busy}>
                {[1,2,3,4,5,6,7,8].map((number) => <option key={number} value={number}>{number === 1 ? "1 · Solitaria" : number + " giocatori"}</option>)}
              </select>
              <button type="button" className="jumanji-primary-button" onClick={createGame} disabled={busy}>
                {busy ? "Preparazione…" : "Crea partita"}
              </button>
            </div>
          </section>

          {myGames.length > 0 && (
            <section className="jumanji-lobby-section">
              <div className="jumanji-section-heading">
                <div><p className="section-kicker">LE TUE SPEDIZIONI</p><h3>Partite personali</h3></div>
                <button type="button" className="jumanji-quiet-button" onClick={() => refreshLists(false)} disabled={busy}>Aggiorna</button>
              </div>
              <div className="jumanji-game-list">
                {myGames.map((item) => (
                  <article className="jumanji-game-card" key={item.id}>
                    <div className="jumanji-game-card-status">
                      <span className={`jumanji-status-dot ${item.my_player_status === "resigned" ? "cancelled" : item.status}`} />
                      <strong>{item.my_player_status === "resigned" && item.status === "active" ? "Ritirata" : STATUS_LABELS[item.status] || item.status}</strong>
                    </div>
                    <div className="jumanji-game-card-main">
                      <strong>{item.my_player_status === "resigned" && item.status === "active" ? "Hai abbandonato la spedizione" : item.status === "completed" ? (item.winner_user_id === userId ? "Vittoria conquistata" : "Spedizione conclusa") : "JumanJi · " + (item.is_creator ? "La tua partita" : "Partita condivisa")}</strong>
                      <small>{item.player_count}/{item.max_players} partecipanti attivi · avviata {formatDate(item.created_at)}</small>
                    </div>
                    <button type="button" className="jumanji-secondary-button" onClick={() => openGame(item.id)} disabled={busy}>
                      {item.my_player_status === "resigned" && item.status === "active" ? "Osserva" : ["completed", "cancelled"].includes(item.status) ? "Rivedi" : "Rientra"}
                    </button>
                  </article>
                ))}
              </div>
            </section>
          )}

          <section className="jumanji-lobby-section">
            <div className="jumanji-section-heading">
              <div><p className="section-kicker">CERCA COMPAGNIA</p><h3>Partite aperte</h3></div>
              <button type="button" className="jumanji-quiet-button" onClick={() => refreshLists(false)} disabled={busy}>Aggiorna</button>
            </div>
            {joinableGames.length === 0 ? (
              <div className="jumanji-empty">Nessun tabellone aperto al momento. Puoi crearne uno e invitare gli altri Topoloni.</div>
            ) : (
              <div className="jumanji-game-list">
                {joinableGames.map((item) => (
                  <article className="jumanji-game-card" key={item.id}>
                    <div className="jumanji-game-card-status"><span className="jumanji-status-dot lobby" /><strong>In attesa</strong></div>
                    <div className="jumanji-game-card-main">
                      <strong>Partita di {item.creator_name}</strong>
                      <small>{item.player_count}/{item.max_players} partecipanti · creata {formatDate(item.created_at)}</small>
                    </div>
                    <button type="button" className="jumanji-primary-button compact" onClick={() => joinGame(item.id)} disabled={busy || item.player_count >= item.max_players}>Unisciti</button>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="jumanji-match">
          <div className="jumanji-match-top">
            <div>
              <p className="section-kicker">SPEDIZIONE IN CORSO</p>
              <h3>{game?.status === "completed" ? "La giungla ha scelto" : "Il tuo destino è sul tabellone"}</h3>
            </div>
            <div className="jumanji-match-actions">
              <button type="button" className="jumanji-quiet-button" onClick={refreshCurrentGame} disabled={busy}>↻ Aggiorna</button>
              <button type="button" className="jumanji-quiet-button" onClick={leaveBoard}>Esci dal tabellone</button>
            </div>
          </div>

          <div className="jumanji-progress-panel">
            <div>
              <span>Le tue lauree</span>
              <strong>{me?.degree_count || 0}<small> / 6</small></strong>
            </div>
            <div className="jumanji-degree-track">
              <span style={{ width: `${Math.min(100, (Number(me?.degree_count || 0) / 6) * 100)}%` }} />
            </div>
            <p>{me?.degree_count >= 6 ? "Hai conquistato il titolo supremo." : `Te ne mancano ${Math.max(0, 6 - Number(me?.degree_count || 0))} per vincere.`}</p>
          </div>

          <div className="jumanji-board-layout">
            <div className="jumanji-board-wrap">
              <div className="jumanji-board" aria-label="Tabellone circolare JumanJi con 48 caselle">
                <div className="jumanji-board-ring" />
                {board.map((space) => {
                  const angle = (Number(space.index) / Math.max(1, board.length)) * Math.PI * 2 - Math.PI / 2;
                  const x = 50 + 43 * Math.cos(angle);
                  const y = 50 + 43 * Math.sin(angle);
                  const occupants = players.filter((player) => Number(player.position) === Number(space.index));
                  const isLast = lastEvent && Number(lastEvent.space_index) === Number(space.index);
                  return (
                    <div
                      key={space.index}
                      className={`jumanji-space ${space.type} ${isLast ? "last" : ""} ${occupants.some((player) => player.user_id === userId) ? "mine" : ""}`}
                      style={{ left: `${x}%`, top: `${y}%` }}
                      title={`Casella ${Number(space.index) + 1}: ${space.title}`}
                      aria-label={`Casella ${Number(space.index) + 1}: ${space.title}`}
                    >
                      <span>{getSpaceIcon(space.type)}</span>
                      {occupants.length > 0 && (
                        <span className="jumanji-pawns" aria-hidden="true">
                          {occupants.slice(0, 4).map((player) => (
                            <i key={player.user_id} className={player.user_id === userId ? "mine" : ""} title={player.username}>
                              {shortName(player.username)}
                            </i>
                          ))}
                        </span>
                      )}
                    </div>
                  );
                })}
                <div className="jumanji-board-center">
                  <div className="jumanji-board-mark">J</div>
                  <strong>JumanJi</strong>
                  <small>48 CASelle · 6 LAUREE</small>
                  <div className={`jumanji-die ${busy ? "rolling" : ""}`}>{diceValue ?? "🎲"}</div>
                  <span>{game?.status === "completed" ? "PARTITA CONCLUSA" : isMyTurn ? "TOCCA A TE" : `Tocca a ${currentPlayer?.username || "un Topolone"}`}</span>
                </div>
              </div>
              <div className="jumanji-board-legend">
                <span>🎓 Laurea</span><span>✦ Aura</span><span>🎁 Strumento</span><span>❓ Enigma</span><span>💥 Attacco</span>
              </div>
            </div>

            <aside className="jumanji-player-panel">
              <p className="section-kicker">LA SPEDIZIONE</p>
              <h3>Partecipanti</h3>
              {players.map((player) => (
                <div key={player.user_id} className={`jumanji-player-row ${player.user_id === game?.current_turn_user_id ? "turn" : ""}`}>
                  <span className="jumanji-player-avatar">{shortName(player.username)}</span>
                  <div className="jumanji-player-info">
                    <strong>{player.username}{player.user_id === userId ? " · tu" : ""}{player.status === "resigned" ? " · ritirato" : ""}</strong>
                    <small>Casella {Number(player.position) + 1} · {player.degree_count || 0}/6 lauree{player.status === "resigned" ? " · fuori dalla spedizione" : ""}</small>
                    <div className="jumanji-degree-pills">
                      {(player.degrees || []).slice(0, 6).map((degree) => <span key={degree.id} title={degree.title}>{shortName(degree.title)}</span>)}
                    </div>
                  </div>
                  {player.user_id === game?.current_turn_user_id && <span className="jumanji-turn-marker">◀</span>}
                </div>
              ))}
            </aside>
          </div>

          {game?.status === "lobby" && (
            <div className="jumanji-action-panel">
              <div><p className="section-kicker">IL TABELLONE È PRONTO</p><strong>In attesa dei partecipanti</strong><p>Puoi avviare la partita quando siete pronti.</p></div>
              {isCreator ? (
                <button type="button" className="jumanji-primary-button" onClick={startGame} disabled={busy}>Inizia JumanJi</button>
              ) : <span>Il creatore avvierà la spedizione.</span>}
            </div>
          )}

          {game?.status === "active" && me?.status === "active" && !pending && !feedback && (
            <div className="jumanji-action-panel">
              <div>
                <p className="section-kicker">{isMyTurn ? "IL DADO TI ASPETTA" : "ATTENDI IL TUO TURNO"}</p>
                <strong>{isMyTurn ? "Lancia il dado e affronta la casella." : `È il turno di ${currentPlayer?.username || "un altro Topolone"}.`}</strong>
                <p>{isMyTurn ? "Ogni passo può avvicinarti alla sesta laurea… o metterti nei guai." : "Puoi aggiornare la partita per seguire l'avanzamento."}</p>
              </div>
              {isMyTurn && <button type="button" className="jumanji-primary-button roll-button" onClick={rollDice} disabled={busy}>🎲 Lancia il dado</button>}
            </div>
          )}

          {game?.status === "active" && me?.status === "resigned" && (
            <div className="jumanji-action-panel" role="status">
              <div><p className="section-kicker">SPEDIZIONE ABBANDONATA</p><strong>Ti sei ritirato dalla partita.</strong><p>Gli altri partecipanti possono continuare. Puoi restare qui per osservarne l'esito.</p></div>
              <button type="button" className="jumanji-quiet-button" onClick={refreshCurrentGame} disabled={busy}>Aggiorna</button>
            </div>
          )}

          {game?.status === "active" && me?.status === "active" && (
            <div className="jumanji-forfeit-row">
              <button type="button" className="jumanji-quiet-button" onClick={resignGame} disabled={busy}>
                {busy ? "Uscita in corso…" : "Abbandona la spedizione"}
              </button>
              <small>Il tuo ritiro non blocca gli altri giocatori.</small>
            </div>
          )}

          {pending && isMyTurn && (
            <div className="jumanji-question-panel">
              <div className="jumanji-question-heading">
                <div><p className="section-kicker">{pending.space_type === "riddle" ? "INDOVINELLO DELLA GIUNGLA" : "PROVA PER LA LAUREA"}</p><h3>{questionTitle}</h3></div>
                <span className="jumanji-question-badge">{pending.difficulty === "molto difficile" ? "MOLTO DIFFICILE" : "DIFFICILE"}</span>
              </div>
              <div className={`jumanji-answer-timer ${timeLeft <= 3 ? "urgent" : ""}`} role="timer" aria-live="off">
                <div className="jumanji-answer-timer-top"><span>⏱ TEMPO PER RISPONDERE</span><strong>{timeLeft}s</strong></div>
                <div className="jumanji-answer-timer-track"><div className="jumanji-answer-timer-fill" style={{ width: `${(timeLeft / 8) * 100}%` }} /></div>
              </div>
              <p className="jumanji-question-text">{pending.prompt}</p>
              <div className="jumanji-answer-options">
                {pendingOptions.map((option, index) => (
                  <button
                    key={index}
                    type="button"
                    className={selectedAnswer === index ? "selected" : ""}
                    onClick={() => setSelectedAnswer(index)}
                    disabled={busy}
                  >
                    <span>{String.fromCharCode(65 + index)}</span>{option}
                  </button>
                ))}
              </div>
              <button type="button" className="jumanji-primary-button" onClick={() => submitAnswer()} disabled={busy || selectedAnswer === null || timeLeft <= 0}>
                {busy ? "La giungla sta decidendo…" : timeLeft <= 0 ? "Tempo scaduto…" : "Conferma risposta"}
              </button>
            </div>
          )}

          {feedback && (
            <div className={`jumanji-feedback ${feedback.is_correct ? "correct" : "wrong"}`}>
              <strong>{feedback.message || (feedback.is_correct ? "Risposta corretta!" : "Risposta errata.")}</strong>
              {Number.isInteger(feedback.correct_index) && (
                <p>Risposta corretta: {String.fromCharCode(65 + feedback.correct_index)}</p>
              )}
              {feedback.explanation && <p>{feedback.explanation}</p>}
              {feedback.topic_title && <small>Argomento: {feedback.topic_title}</small>}
              {feedback.degree_awarded && <div className="jumanji-degree-award">🎓 LAUREA CONQUISTATA</div>}
              <button type="button" className="jumanji-quiet-button" onClick={() => setFeedback(null)}>Continua</button>
            </div>
          )}

          {lastEvent?.message && (
            <div className="jumanji-event-card">
              <span>{getSpaceIcon(lastEvent.type)}</span>
              <div><p className="section-kicker">IL TABELLONE HA DECISO</p><strong>{lastEvent.message}</strong></div>
            </div>
          )}

          {game?.status === "cancelled" && (
            <div className="jumanji-victory-panel">
              <span>🌿</span>
              <div>
                <p className="section-kicker">SPEDIZIONE INTERROTTA</p>
                <h3>La giungla si è richiusa.</h3>
                <p>Non restano partecipanti attivi nella spedizione.</p>
              </div>
              <button type="button" className="jumanji-primary-button" onClick={leaveBoard}>Torna alla lobby</button>
            </div>
          )}

          {game?.status === "completed" && (
            <div className="jumanji-victory-panel">
              <span>🏆</span>
              <div>
                <p className="section-kicker">LA GIUNGLA HA SCELTO</p>
                <h3>{winner?.user_id === userId ? "Hai conquistato JumanJi!" : `${winner?.username || "Un Topolone"} ha conquistato JumanJi!`}</h3>
                <p>La partita termina appena un partecipante ottiene 6 lauree in 6 argomenti distinti.</p>
              </div>
              <button type="button" className="jumanji-primary-button" onClick={leaveBoard}>Torna alla lobby</button>
            </div>
          )}
        </div>
      )}

      <footer className="jumanji-footer-note">
        Le domande arrivano dagli argomenti della Sfida già caricati. Aura, strumenti, bustine e penalità vengono registrati sul tuo account NostraTopus.
      </footer>
    </section>
  );
}
