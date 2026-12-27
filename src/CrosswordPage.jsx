import { useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase";
import "./crossword.css";

function normalizeAnswer(value, maxLength) {
  return String(value || "")
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Z]/g, "")
    .slice(0, maxLength);
}

export default function CrosswordPage({ session, onWalletUpdate }) {
  const userId = session?.user?.id;
  const [status, setStatus] = useState(null);
  const [gameState, setGameState] = useState(null);
  const [answers, setAnswers] = useState({});
  const [incorrectIds, setIncorrectIds] = useState([]);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function rpc(name, args = {}) {
    if (!supabase) throw new Error("Il collegamento a NostraTopus non è disponibile.");
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw error;
    return data;
  }

  async function loadStatus() {
    const nextStatus = await rpc("crossword_get_my_status");
    setStatus(nextStatus);
    if (nextStatus?.active_game_id) {
      const current = await rpc("crossword_get_game", { p_game_id: nextStatus.active_game_id });
      setGameState(current);
      setAnswers(current?.game?.answers || {});
    } else {
      setGameState(null);
      setAnswers({});
      setIncorrectIds([]);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function init() {
      if (!userId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const nextStatus = await rpc("crossword_get_my_status");
        if (cancelled) return;
        setStatus(nextStatus);
        if (nextStatus?.active_game_id) {
          const current = await rpc("crossword_get_game", { p_game_id: nextStatus.active_game_id });
          if (cancelled) return;
          setGameState(current);
          setAnswers(current?.game?.answers || {});
        } else {
          setGameState(null);
          setAnswers({});
        }
      } catch (error) {
        if (!cancelled) setNotice(error.message || "Non è stato possibile caricare le parole crociate.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => { cancelled = true; };
  }, [userId]);

  const puzzle = gameState?.puzzle || null;
  const clues = puzzle?.clues || [];
  const acrossClues = clues.filter((clue) => clue.direction === "across");
  const downClues = clues.filter((clue) => clue.direction === "down");

  const cellData = useMemo(() => {
    if (!puzzle) return { letters: new Map(), numbers: new Map(), conflicts: new Set() };
    const letters = new Map();
    const numbers = new Map();
    const conflicts = new Set();

    for (const clue of puzzle.clues || []) {
      const startKey = clue.row + "," + clue.col;
      numbers.set(startKey, clue.number);
      const answer = normalizeAnswer(answers[clue.id], clue.length);
      for (let offset = 0; offset < answer.length; offset += 1) {
        const row = clue.row + (clue.direction === "down" ? offset : 0);
        const col = clue.col + (clue.direction === "across" ? offset : 0);
        const key = row + "," + col;
        const previous = letters.get(key);
        if (previous && previous !== answer[offset]) conflicts.add(key);
        else letters.set(key, answer[offset]);
      }
    }
    return { letters, numbers, conflicts };
  }, [puzzle, answers]);

  async function startGame() {
    setBusy(true);
    setNotice("");
    try {
      const current = await rpc("crossword_start_game");
      setGameState(current);
      setAnswers(current?.game?.answers || {});
      setIncorrectIds([]);
      await loadStatus();
      await onWalletUpdate?.();
    } catch (error) {
      setNotice(error.message || "Non è stato possibile iniziare la partita.");
    } finally {
      setBusy(false);
    }
  }

  async function checkAnswers() {
    if (!gameState?.game?.id || gameState.game.status !== "active" || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await rpc("crossword_submit_answers", {
        p_game_id: gameState.game.id,
        p_answers: answers
      });
      if (result?.completed) {
        setIncorrectIds([]);
        setGameState((current) => current ? {
          ...current,
          game: { ...current.game, status: "completed", reward_amount: 100 }
        } : current);
        setNotice(result.message || "Griglia completata: hai vinto 100 Aura!");
        const nextStatus = await rpc("crossword_get_my_status");
        setStatus(nextStatus);
        await onWalletUpdate?.();
      } else {
        setIncorrectIds(result?.incorrect_ids || []);
        setGameState((current) => current ? {
          ...current,
          game: { ...current.game, answers }
        } : current);
        setNotice(result?.message || "Controlla le definizioni evidenziate.");
      }
    } catch (error) {
      setNotice(error.message || "Non è stato possibile verificare le risposte.");
    } finally {
      setBusy(false);
    }
  }

  async function abandonGame() {
    const gameId = gameState?.game?.id;
    if (!gameId || gameState?.game?.status !== "active" || busy) return;

    const confirmed = window.confirm(
      "Vuoi davvero abbandonare questa partita?\n\nLa partita conterà nel limite delle 5 disponibili nel giorno in cui è stata avviata; i 5 Aura di ingresso non verranno rimborsati e non riceverai il premio. Questa azione non può essere annullata."
    );
    if (!confirmed) return;

    setBusy(true);
    setNotice("");
    try {
      const result = await rpc("crossword_abandon_game", { p_game_id: gameId });
      setGameState(null);
      setAnswers({});
      setIncorrectIds([]);
      const nextStatus = await rpc("crossword_get_my_status");
      setStatus(nextStatus);
      setNotice(result?.message || "Partita abbandonata. I 5 Aura di ingresso non vengono rimborsati.");
    } catch (error) {
      setNotice(error.message || "Non è stato possibile abbandonare la partita.");
    } finally {
      setBusy(false);
    }
  }

  function updateAnswer(clue, value) {
    setAnswers((current) => ({ ...current, [clue.id]: normalizeAnswer(value, clue.length) }));
    setIncorrectIds((current) => current.filter((id) => id !== clue.id));
    setNotice("");
  }

  function renderClueGroup(title, group) {
    return (
      <section className="crossword-clue-group">
        <h3>{title}</h3>
        <div className="crossword-clue-list">
          {group.map((clue) => (
            <label key={clue.id} className={incorrectIds.includes(clue.id) ? "crossword-clue is-wrong" : "crossword-clue"}>
              <span className="crossword-clue-prompt">
                <b>{clue.number}.</b>
                <span>{clue.clue}</span>
                <small>{clue.length} lettere</small>
              </span>
              <input
                type="text"
                value={answers[clue.id] || ""}
                onChange={(event) => updateAnswer(clue, event.target.value)}
                maxLength={clue.length}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck="false"
                disabled={gameState?.game?.status !== "active" || busy}
                aria-label={clue.number + ". " + clue.clue}
              />
            </label>
          ))}
        </div>
      </section>
    );
  }

  return (
    <section className="dashboard-section crossword-page">
      <header className="crossword-hero">
        <div>
          <p className="section-kicker">ENIGMI DEL CIRCOLO · GIOCO INDIVIDUALE</p>
          <h2>Parole crociate</h2>
          <p>Risolvi la griglia, incrocia le definizioni e conquista la ricompensa.</p>
        </div>
        <div className="crossword-hero-mark" aria-hidden="true">✣</div>
      </header>

      <div className="crossword-economy">
        <div><small>INGRESSO</small><strong>5 <span>Aura</span></strong></div>
        <div><small>PREMIO</small><strong>100 <span>Aura</span></strong></div>
        <div><small>PARTITE OGGI</small><strong>{status ? status.games_used + "/" + (status.games_limit ?? 5) : "—"}</strong></div>
      </div>

      {notice && <div className="crossword-notice" role="status">{notice}</div>}

      {loading ? (
        <div className="loading-panel"><span className="loading-spinner" /> Sto preparando la griglia…</div>
      ) : !gameState ? (
        <section className="crossword-start-panel">
          <div className="crossword-start-icon" aria-hidden="true">▦</div>
          <p className="section-kicker">UNA GRIGLIA CASUALE, OGNI VOLTA</p>
          <h3>{status?.games_remaining > 0 ? "Pronto a mettere alla prova la mente?" : "Hai esaurito le partite disponibili per oggi"}</h3>
          <p>
            {status?.games_remaining > 0
              ? "Ogni partita assegna una griglia diversa tra 300 schemi. La tua partita resta disponibile anche se chiudi la pagina."
              : "Hai già utilizzato tutte e cinque le partite di oggi. Il limite si azzera a mezzanotte (ora italiana). Le eventuali vincite restano nel tuo portafoglio."}
          </p>
          {status?.games_remaining > 0 && (
            <button type="button" className="crossword-primary" onClick={startGame} disabled={busy}>
              {busy ? "Preparo la griglia…" : "Inizia una partita · 5 Aura"}
            </button>
          )}
          <small className="crossword-limit-note">
            {status?.games_remaining ?? 0} {status?.games_remaining === 1 ? "partita disponibile oggi" : "partite disponibili oggi"} · prima vengono proposte griglie mai affrontate; esaurito il catalogo, si riutilizzano quelle dei giorni precedenti, mai nella stessa giornata.
          </small>
        </section>
      ) : (
        <>
          <div className="crossword-game-heading">
            <div>
              <p className="section-kicker">GRIGLIA {String(puzzle.id).padStart(3, "0")} · {gameState.game.status === "completed" ? "COMPLETATA" : gameState.game.status === "abandoned" ? "ABBANDONATA" : "IN CORSO"}</p>
              <h3>{puzzle.title}</h3>
            </div>
            <div className="crossword-game-heading-actions">
              {gameState.game.status === "active" && (
                <>
                  <span className="crossword-live-pill">IN GIOCO</span>
                  <button type="button" className="crossword-abandon-button" onClick={abandonGame} disabled={busy}>
                    {busy ? "Attendere…" : "Abbandona partita"}
                  </button>
                </>
              )}
              {gameState.game.status === "completed" && <span className="crossword-won-pill">+100 AURA</span>}
            </div>
          </div>

          <div className="crossword-board-shell">
            <div
              className="crossword-grid"
              style={{ "--crossword-cols": puzzle.cols }}
              role="img"
              aria-label="Griglia di parole crociate con lettere inserite"
            >
              {puzzle.mask.map((row, rowIndex) => [...row].map((cell, colIndex) => {
                if (cell === "#") return <div key={rowIndex + "-" + colIndex} className="crossword-cell is-blocked" />;
                const key = rowIndex + "," + colIndex;
                return (
                  <div key={key} className={"crossword-cell" + (cellData.conflicts.has(key) ? " has-conflict" : "")}>
                    {cellData.numbers.has(key) && <small>{cellData.numbers.get(key)}</small>}
                    <strong>{cellData.letters.get(key) || ""}</strong>
                  </div>
                );
              }))}
            </div>
          </div>

          <div className="crossword-clues">
            {renderClueGroup("Orizzontali", acrossClues)}
            {renderClueGroup("Verticali", downClues)}
          </div>

          {gameState.game.status === "active" ? (
            <div className="crossword-submit-area">
              <p>Compila le definizioni e controlla la griglia. Le risposte inviate vengono salvate, così potrai riprendere la partita da questo dispositivo o da un altro.</p>
              <button type="button" className="crossword-primary" onClick={checkAnswers} disabled={busy}>
                {busy ? "Controllo in corso…" : "Verifica le risposte"}
              </button>
            </div>
          ) : (
            <div className="crossword-complete-panel">
              <strong>Griglia completata!</strong>
              <span>Hai ricevuto 100 Aura. La ricompensa è già stata accreditata nel tuo portafoglio.</span>
            </div>
          )}
        </>
      )}
    </section>
  );
}
