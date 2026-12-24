import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import "./crossword.css";

function errorMessage(error, fallback) {
  return error?.message || fallback;
}

function cleanCell(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(-1);
}

function buildGrid(puzzle, answers = {}) {
  const mask = Array.isArray(puzzle?.mask) ? puzzle.mask : [];
  const grid = mask.map(row => String(row).split(""));
  for (const clue of puzzle?.clues || []) {
    const saved = String(answers?.[clue.id] || "")
      .toUpperCase()
      .replace(/[^A-Z_]/g, "");
    for (let index = 0; index < Number(clue.length || 0); index += 1) {
      const row = Number(clue.row) + (clue.direction === "down" ? index : 0);
      const col = Number(clue.col) + (clue.direction === "across" ? index : 0);
      const value = saved[index] || "_";
      if (grid[row]?.[col] !== undefined && grid[row][col] !== "#") {
        grid[row][col] = /^[A-Z]$/.test(value) ? value : ".";
      }
    }
  }
  return grid.map(row => row.join(""));
}

function buildAnswers(puzzle, rows) {
  const answers = {};
  for (const clue of puzzle?.clues || []) {
    let answer = "";
    for (let index = 0; index < Number(clue.length || 0); index += 1) {
      const row = Number(clue.row) + (clue.direction === "down" ? index : 0);
      const col = Number(clue.col) + (clue.direction === "across" ? index : 0);
      const value = rows?.[row]?.[col] || ".";
      answer += /^[A-Z]$/.test(value) ? value : "_";
    }
    answers[clue.id] = answer;
  }
  return answers;
}

export default function CrosswordPage({ session, onWalletUpdate }) {
  const userId = session?.user?.id;
  const [status, setStatus] = useState(null);
  const [game, setGame] = useState(null);
  const [grid, setGrid] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [noticeTone, setNoticeTone] = useState("info");
  const cellRefs = useRef(new Map());

  const callRpc = useCallback(async (name, args = {}) => {
    if (!supabase) throw new Error("Il collegamento a NostraTopus non è disponibile.");
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw error;
    return data;
  }, []);

  const loadStatus = useCallback(async () => {
    const next = await callRpc("crossword_get_my_status");
    setStatus(next);
    return next;
  }, [callRpc]);

  const openGame = useCallback(async (gameId, quiet = false) => {
    if (!quiet) setBusy(true);
    try {
      const next = await callRpc("crossword_get_game", { p_game_id: gameId });
      setGame(next);
      setGrid(buildGrid(next.puzzle, next.game?.answers || {}));
      return next;
    } catch (error) {
      setNotice(errorMessage(error, "Non è stato possibile riaprire il cruciverba."));
      setNoticeTone("error");
      return null;
    } finally {
      if (!quiet) setBusy(false);
    }
  }, [callRpc]);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    const init = async () => {
      try {
        const nextStatus = await callRpc("crossword_get_my_status");
        if (cancelled) return;
        setStatus(nextStatus);
        if (nextStatus?.active_game_id) {
          const nextGame = await callRpc("crossword_get_game", { p_game_id: nextStatus.active_game_id });
          if (!cancelled) {
            setGame(nextGame);
            setGrid(buildGrid(nextGame.puzzle, nextGame.game?.answers || {}));
          }
        }
      } catch (error) {
        if (!cancelled) {
          setNotice(errorMessage(error, "Non è stato possibile caricare le parole crociate."));
          setNoticeTone("error");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void init();
    return () => { cancelled = true; };
  }, [callRpc, userId]);

  const puzzle = game?.puzzle || null;
  const clues = useMemo(() => Array.isArray(puzzle?.clues) ? puzzle.clues : [], [puzzle?.clues]);
  const acrossClues = clues.filter(item => item.direction === "across");
  const downClues = clues.filter(item => item.direction === "down");
  const clueNumbers = useMemo(() => {
    const numbers = new Map();
    for (const clue of clues) numbers.set(Number(clue.row) + ":" + Number(clue.col), clue.number);
    return numbers;
  }, [clues]);

  const isCompleted = game?.game?.status === "completed";
  const remaining = Number(status?.games_remaining ?? 5);
  const used = Number(status?.games_used ?? 0);
  const balance = Number(status?.balance ?? 0);
  const activeGameId = status?.active_game_id || null;
  const rowCount = Number(puzzle?.rows || 15);
  const colCount = Number(puzzle?.cols || 9);

  function focusNextCell(rowIndex, colIndex) {
    const total = rowCount * colCount;
    const currentIndex = rowIndex * colCount + colIndex;
    for (let step = 1; step < total; step += 1) {
      const nextIndex = (currentIndex + step) % total;
      const nextRow = Math.floor(nextIndex / colCount);
      const nextCol = nextIndex % colCount;
      if (grid[nextRow]?.[nextCol] && grid[nextRow][nextCol] !== "#") {
        const input = cellRefs.current.get(nextRow + ":" + nextCol);
        if (input) {
          input.focus();
          return;
        }
      }
    }
  }

  function updateCell(rowIndex, colIndex, value) {
    const letter = cleanCell(value);
    setGrid(current => {
      if (!current?.[rowIndex]) return current;
      const rows = [...current];
      const chars = rows[rowIndex].split("");
      chars[colIndex] = letter || ".";
      rows[rowIndex] = chars.join("");
      return rows;
    });
    setNotice("");
    if (letter) focusNextCell(rowIndex, colIndex);
  }

  async function refreshStatus() {
    try {
      const next = await loadStatus();
      return next;
    } catch (error) {
      setNotice(errorMessage(error, "Non è stato possibile aggiornare le partite."));
      setNoticeTone("error");
      return null;
    }
  }

  async function startGame() {
    setBusy(true);
    setNotice("");
    try {
      const next = await callRpc("crossword_start_game");
      setGame(next);
      setGrid(buildGrid(next.puzzle, next.game?.answers || {}));
      setNotice("Nuovo cruciverba assegnato. Buon divertimento!");
      setNoticeTone("success");
      await refreshStatus();
      await onWalletUpdate?.();
    } catch (error) {
      setNotice(errorMessage(error, "Non è stato possibile iniziare la partita."));
      setNoticeTone("error");
    } finally {
      setBusy(false);
    }
  }

  async function submitGrid() {
    if (!game?.game?.id || isCompleted) return;
    setBusy(true);
    setNotice("");
    try {
      const answers = buildAnswers(puzzle, grid);
      const result = await callRpc("crossword_submit_answers", {
        p_game_id: game.game.id,
        p_answers: answers
      });
      setGame(current => ({
        ...current,
        game: { ...current.game, answers, status: result?.completed ? "completed" : current.game.status, reward_amount: result?.completed ? 100 : current.game.reward_amount }
      }));
      if (result?.completed) {
        setNotice(result?.message || "Cruciverba completato! Hai conquistato 100 Aura.");
        setNoticeTone("success");
        await onWalletUpdate?.();
        await refreshStatus();
      } else {
        const incorrect = Array.isArray(result?.incorrect_ids) ? result.incorrect_ids.length : 0;
        setNotice(result?.message || ("Ci sono ancora " + incorrect + " definizioni da correggere. I progressi sono stati salvati."));
        setNoticeTone("info");
      }
    } catch (error) {
      setNotice(errorMessage(error, "Non è stato possibile verificare le risposte."));
      setNoticeTone("error");
    } finally {
      setBusy(false);
    }
  }

  async function saveProgress() {
    if (!game?.game?.id || isCompleted) return;
    setBusy(true);
    setNotice("");
    try {
      const answers = buildAnswers(puzzle, grid);
      const result = await callRpc("crossword_submit_answers", {
        p_game_id: game.game.id,
        p_answers: answers
      });
      setGame(current => ({
        ...current,
        game: {
          ...current.game,
          answers,
          status: result?.completed ? "completed" : current.game.status,
          reward_amount: result?.completed ? 100 : current.game.reward_amount
        }
      }));
      if (result?.completed) {
        setNotice(result?.message || "Cruciverba completato! Hai conquistato 100 Aura.");
        setNoticeTone("success");
        await onWalletUpdate?.();
        await refreshStatus();
      } else {
        setNotice("Progressi salvati: potrai riprendere questa griglia in seguito.");
        setNoticeTone("success");
      }
    } catch (error) {
      setNotice(errorMessage(error, "Non è stato possibile salvare i progressi."));
      setNoticeTone("error");
    } finally {
      setBusy(false);
    }
  }

  function closeBoard() {
    setGame(null);
    setGrid([]);
    void refreshStatus();
  }

  return (
    <section className="dashboard-section crossword-page">
      <header className="crossword-hero">
        <div className="crossword-hero-copy">
          <p className="section-kicker">GIOCHI DI LOGICA · SFIDA IL TUO VOCABOLARIO</p>
          <h2>Parole crociate</h2>
          <p>300 schemi classici, definizioni da risolvere e 100 Aura in palio.</p>
          <div className="crossword-hero-tags">
            <span>▦ 300 griglie diverse</span>
            <span>✦ 5 Aura per partita</span>
            <span>🏆 +100 Aura se completi</span>
          </div>
        </div>
        <div className="crossword-emblem" aria-hidden="true">
          <span>CR</span>
          <small>WORD MASTER</small>
        </div>
      </header>

      {notice && <div className={"crossword-notice " + noticeTone} role="status">{notice}</div>}

      {loading ? (
        <div className="loading-panel"><span className="loading-spinner" /> Sto preparando il cruciverba…</div>
      ) : (
        <>
          <section className="crossword-economy">
            <div className="crossword-economy-stat"><span>Aura disponibile</span><strong>✦ {balance}</strong></div>
            <div className="crossword-economy-stat"><span>Partite utilizzate</span><strong>{used} / 5</strong></div>
            <div className="crossword-economy-stat"><span>Ancora disponibili</span><strong>{remaining}</strong></div>
          </section>

          {!game ? (
            <section className="crossword-start-panel">
              <div className="crossword-panel-copy">
                <p className="section-kicker">IL TUO PROSSIMO SCHEMA</p>
                <h3>{activeGameId ? "Hai una griglia in sospeso" : "Pronto a mettere alla prova la mente?"}</h3>
                <p>
                  Ogni partita assegna una griglia casuale che non hai ancora ricevuto.
                  Il costo viene scalato all'avvio; il premio arriva soltanto quando tutte le definizioni sono corrette.
                </p>
              </div>
              {activeGameId ? (
                <button type="button" className="crossword-primary" onClick={() => openGame(activeGameId)} disabled={busy}>
                  {busy ? "Apertura…" : "Riprendi la partita"}
                </button>
              ) : (
                <button type="button" className="crossword-primary" onClick={startGame} disabled={busy || remaining <= 0 || balance < 5}>
                  {busy ? "Preparazione…" : remaining <= 0 ? "Partite esaurite" : balance < 5 ? "Aura insufficiente" : "Inizia · 5 Aura"}
                </button>
              )}
              <div className="crossword-rules-strip">
                <span><b>300</b> griglie nel catalogo</span>
                <span><b>5</b> partite per account</span>
                <span><b>100</b> Aura per ogni soluzione</span>
              </div>
            </section>
          ) : (
            <section className="crossword-game-panel">
              <div className="crossword-game-heading">
                <div>
                  <p className="section-kicker">{puzzle?.title || "CRUCIVERBA"} · GRIGLIA N. {puzzle?.id}</p>
                  <h3>{isCompleted ? "Cruciverba completato" : "Completa tutte le definizioni"}</h3>
                  <p>{isCompleted ? "La soluzione è stata verificata dal server." : "Inserisci una lettera per casella: le parole orizzontali e verticali si incrociano."}</p>
                </div>
                <button type="button" className="crossword-quiet" onClick={closeBoard}>Esci dalla griglia</button>
              </div>

              <div className="crossword-layout">
                <div className="crossword-grid-column">
                  <div className="crossword-grid-scroll">
                    <div
                      className="crossword-grid"
                      role="group"
                      aria-label={"Griglia di parole crociate " + rowCount + " per " + colCount}
                      style={{
                        gridTemplateColumns: "repeat(" + colCount + ", 34px)",
                        gridTemplateRows: "repeat(" + rowCount + ", 34px)"
                      }}
                    >
                      {grid.map((row, rowIndex) => row.split("").map((cell, colIndex) => {
                        const blocked = cell === "#";
                        const number = clueNumbers.get(rowIndex + ":" + colIndex);
                        return (
                          <div key={rowIndex + "-" + colIndex} className={"crossword-cell " + (blocked ? "blocked" : "")}>
                            {!blocked && (
                              <>
                                {number && <span className="crossword-cell-number">{number}</span>}
                                <input
                                  type="text"
                                  aria-label={"Riga " + (rowIndex + 1) + ", colonna " + (colIndex + 1)}
                                  autoComplete="off"
                                  autoCapitalize="characters"
                                  maxLength={1}
                                  value={cell === "." ? "" : cell}
                                  disabled={isCompleted || busy}
                                  ref={node => {
                                    const key = rowIndex + ":" + colIndex;
                                    if (node) cellRefs.current.set(key, node);
                                    else cellRefs.current.delete(key);
                                  }}
                                  onChange={event => updateCell(rowIndex, colIndex, event.target.value)}
                                />
                              </>
                            )}
                          </div>
                        );
                      }))}
                    </div>
                  </div>
                  <div className="crossword-grid-caption">{rowCount} × {colCount} · {clues.length} definizioni</div>
                  {isCompleted ? (
                    <div className="crossword-win-card">
                      <span>✦</span>
                      <strong>+100 Aura</strong>
                      <small>Premio accreditato per la soluzione corretta.</small>
                    </div>
                  ) : (
                    <div className="crossword-actions">
                      <button type="button" className="crossword-secondary" onClick={saveProgress} disabled={busy}>
                        {busy ? "Salvataggio…" : "Salva progressi"}
                      </button>
                      <button type="button" className="crossword-primary" onClick={submitGrid} disabled={busy}>
                        {busy ? "Verifica…" : "Controlla soluzione"}
                      </button>
                    </div>
                  )}
                </div>

                <div className="crossword-clues">
                  <section className="crossword-clue-group">
                    <div className="crossword-clue-heading"><span>→</span><h4>ORIZZONTALI</h4></div>
                    <ol>
                      {acrossClues.map(clue => (
                        <li key={"a-" + clue.id}><b>{clue.number}.</b><span>{clue.clue} <small>({clue.length})</small></span></li>
                      ))}
                    </ol>
                  </section>
                  <section className="crossword-clue-group">
                    <div className="crossword-clue-heading"><span>↓</span><h4>VERTICALI</h4></div>
                    <ol>
                      {downClues.map(clue => (
                        <li key={"d-" + clue.id}><b>{clue.number}.</b><span>{clue.clue} <small>({clue.length})</small></span></li>
                      ))}
                    </ol>
                  </section>
                </div>
              </div>
            </section>
          )}

          {Array.isArray(status?.recent_games) && status.recent_games.length > 0 && (
            <section className="crossword-history">
              <div className="crossword-history-heading">
                <div><p className="section-kicker">IL TUO PERCORSO</p><h3>Partite giocate</h3></div>
                <span>{status.recent_games.filter(item => item.status === "completed").length} completate</span>
              </div>
              <div className="crossword-history-list">
                {status.recent_games.map((item, index) => (
                  <div className="crossword-history-row" key={item.id}>
                    <span className="crossword-history-index">{String(index + 1).padStart(2, "0")}</span>
                    <div><strong>Griglia n. {item.puzzle_number}</strong><small>{new Date(item.started_at).toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" })}</small></div>
                    <span className={"crossword-history-status " + item.status}>{item.status === "completed" ? "Completata" : "In corso"}</span>
                    {item.status === "active" && <button type="button" className="crossword-history-open" onClick={() => openGame(item.id)} disabled={busy}>Apri</button>}
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </section>
  );
}
