import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase";
import "./crossword.css";

function errorMessage(error, fallback) {
  return error?.message || fallback;
}

function normalizeLetter(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(-1);
}

export default function CrosswordPage({ session, onWalletUpdate }) {
  const userId = session?.user?.id;
  const [status, setStatus] = useState(null);
  const [game, setGame] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [noticeTone, setNoticeTone] = useState("info");
  const [dirty, setDirty] = useState(false);

  const callRpc = useCallback(async (name, args = {}) => {
    if (!supabase) throw new Error("Il collegamento a NostraTopus non è disponibile.");
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw error;
    return data;
  }, []);

  const loadStatus = useCallback(async () => {
    const next = await callRpc("crossword_get_status");
    setStatus(next);
    return next;
  }, [callRpc]);

  const openGame = useCallback(async (gameId, quiet = false) => {
    if (!quiet) setBusy(true);
    try {
      const next = await callRpc("crossword_get_state", { p_game_id: gameId });
      setGame(next);
      setDirty(false);
      return next;
    } catch (error) {
      setNotice(errorMessage(error, "Non è stato possibile riaprire la griglia."));
      setNoticeTone("error");
      return null;
    } finally {
      if (!quiet) setBusy(false);
    }
  }, [callRpc]);

  const refresh = useCallback(async () => {
    try {
      const next = await loadStatus();
      if (next?.active_game_id) {
        await openGame(next.active_game_id, true);
      } else {
        setGame(current => current?.status === "active" ? null : current);
      }
    } catch (error) {
      setNotice(errorMessage(error, "Non è stato possibile caricare le parole crociate."));
      setNoticeTone("error");
    } finally {
      setLoading(false);
    }
  }, [loadStatus, openGame]);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    const init = async () => {
      try {
        const next = await callRpc("crossword_get_status");
        if (cancelled) return;
        setStatus(next);
        if (next?.active_game_id) {
          const state = await callRpc("crossword_get_state", { p_game_id: next.active_game_id });
          if (!cancelled) {
            setGame(state);
            setDirty(false);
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

  const clues = useMemo(() => Array.isArray(game?.clues) ? game.clues : [], [game?.clues]);
  const acrossClues = clues.filter(item => item.direction === "across");
  const downClues = clues.filter(item => item.direction === "down");
  const clueNumbers = useMemo(() => {
    const numbers = new Map();
    for (const clue of clues) numbers.set(Number(clue.row) + ":" + Number(clue.col), clue.number);
    return numbers;
  }, [clues]);

  function updateCell(rowIndex, colIndex, value) {
    const letter = normalizeLetter(value);
    setGame(current => {
      if (!current?.grid?.[rowIndex]) return current;
      const rows = [...current.grid];
      const chars = rows[rowIndex].split("");
      chars[colIndex] = letter || ".";
      rows[rowIndex] = chars.join("");
      return { ...current, grid: rows };
    });
    setDirty(true);
    setNotice("");
  }

  async function startGame() {
    setBusy(true);
    setNotice("");
    try {
      const next = await callRpc("crossword_start_game");
      setGame(next);
      setDirty(false);
      setNotice("Nuova griglia assegnata. Buon divertimento!");
      setNoticeTone("success");
      const nextStatus = await loadStatus();
      await onWalletUpdate?.();
      setStatus(nextStatus);
    } catch (error) {
      setNotice(errorMessage(error, "Non è stato possibile iniziare la partita."));
      setNoticeTone("error");
    } finally {
      setBusy(false);
    }
  }

  async function saveProgress() {
    if (!game?.id || game.status !== "active") return;
    setBusy(true);
    setNotice("");
    try {
      await callRpc("crossword_save_progress", { p_game_id: game.id, p_grid: game.grid });
      setDirty(false);
      setNotice("Progressi salvati. Potrai riprendere la stessa griglia.");
      setNoticeTone("success");
    } catch (error) {
      setNotice(errorMessage(error, "Non è stato possibile salvare i progressi."));
      setNoticeTone("error");
    } finally {
      setBusy(false);
    }
  }

  async function submitGrid() {
    if (!game?.id || game.status !== "active") return;
    setBusy(true);
    setNotice("");
    try {
      const result = await callRpc("crossword_submit_game", {
        p_game_id: game.id,
        p_grid: game.grid
      });
      setDirty(false);
      if (result?.ok) {
        setGame(current => ({ ...current, status: "completed" }));
        setNotice(result?.already_completed
          ? "Questa griglia risulta già completata."
          : "Griglia completata! Hai conquistato 100 Aura.");
        setNoticeTone("success");
        await onWalletUpdate?.();
        await loadStatus();
      } else {
        setNotice(result?.message || "Ci sono ancora lettere da correggere.");
        setNoticeTone("error");
      }
    } catch (error) {
      setNotice(errorMessage(error, "Non è stato possibile verificare la griglia."));
      setNoticeTone("error");
    } finally {
      setBusy(false);
    }
  }

  function closeBoard() {
    setGame(null);
    setDirty(false);
    void loadStatus().then(setStatus).catch(error => {
      setNotice(errorMessage(error, "Non è stato possibile aggiornare le partite."));
      setNoticeTone("error");
    });
  }

  const remaining = Number(status?.games_remaining ?? 5);
  const used = Number(status?.games_used ?? 0);
  const balance = Number(status?.balance ?? 0);
  const canStart = remaining > 0 && balance >= 5 && !status?.active_game_id;

  return (
    <section className="dashboard-section crossword-page">
      <header className="crossword-hero">
        <div className="crossword-hero-copy">
          <p className="section-kicker">GIOCHI DI LOGICA · SFIDA IL TUO VOCABOLARIO</p>
          <h2>Parole crociate</h2>
          <p>Quattro riquadri incrociati, definizioni da risolvere e 100 Aura in palio.</p>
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
        <div className="loading-panel"><span className="loading-spinner" /> Sto preparando la griglia…</div>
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
                <h3>{status?.active_game_id ? "Hai una griglia in sospeso" : "Pronto a mettere alla prova la mente?"}</h3>
                <p>
                  Ogni partita assegna una griglia casuale che non hai ancora ricevuto.
                  Il costo viene scalato all'avvio; il premio arriva soltanto quando tutte le lettere sono corrette.
                </p>
              </div>
              {status?.active_game_id ? (
                <button type="button" className="crossword-primary" onClick={() => openGame(status.active_game_id)} disabled={busy}>
                  {busy ? "Apertura…" : "Riprendi la partita"}
                </button>
              ) : (
                <button type="button" className="crossword-primary" onClick={startGame} disabled={busy || !canStart}>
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
                  <p className="section-kicker">GRIGLIA N. {game.puzzle_number}</p>
                  <h3>{game.status === "completed" ? "Cruciverba completato" : "Completa tutte le definizioni"}</h3>
                  <p>{game.status === "completed" ? "La soluzione è stata verificata dal server." : "Inserisci una lettera per casella. Le caselle scure separano i quattro riquadri."}</p>
                </div>
                <button type="button" className="crossword-quiet" onClick={closeBoard}>Esci dalla griglia</button>
              </div>

              <div className="crossword-layout">
                <div className="crossword-grid-column">
                  <div className="crossword-grid" role="group" aria-label="Griglia di parole crociate sette per sette">
                    {(game.grid || []).map((row, rowIndex) => (
                      row.split("").map((cell, colIndex) => {
                        const blocked = cell === "#";
                        const number = clueNumbers.get(rowIndex + ":" + colIndex);
                        return (
                          <div
                            key={rowIndex + "-" + colIndex}
                            className={"crossword-cell " + (blocked ? "blocked" : "")}
                          >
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
                                  disabled={game.status !== "active" || busy}
                                  onChange={event => updateCell(rowIndex, colIndex, event.target.value)}
                                />
                              </>
                            )}
                          </div>
                        );
                      })
                    ))}
                  </div>
                  <div className="crossword-grid-caption">7 × 7 · 36 caselle da completare · 24 definizioni</div>
                  {game.status === "completed" ? (
                    <div className="crossword-win-card">
                      <span>✦</span>
                      <strong>+100 Aura</strong>
                      <small>Premio accreditato per la soluzione corretta.</small>
                    </div>
                  ) : (
                    <div className="crossword-actions">
                      <button type="button" className="crossword-secondary" onClick={saveProgress} disabled={busy || !dirty}>
                        {busy ? "Salvataggio…" : "Salva progressi"}
                      </button>
                      <button type="button" className="crossword-primary" onClick={submitGrid} disabled={busy}>
                        {busy ? "Verifica…" : "Controlla soluzione"}
                      </button>
                    </div>
                  )}
                  {dirty && game.status === "active" && <small className="crossword-dirty-note">Hai modifiche non ancora salvate.</small>}
                </div>

                <div className="crossword-clues">
                  <section className="crossword-clue-group">
                    <div className="crossword-clue-heading"><span>→</span><h4>ORIZZONTALI</h4></div>
                    <ol>
                      {acrossClues.map(clue => (
                        <li key={"a-" + clue.number}><b>{clue.number}.</b><span>{clue.clue}</span></li>
                      ))}
                    </ol>
                  </section>
                  <section className="crossword-clue-group">
                    <div className="crossword-clue-heading"><span>↓</span><h4>VERTICALI</h4></div>
                    <ol>
                      {downClues.map(clue => (
                        <li key={"d-" + clue.number}><b>{clue.number}.</b><span>{clue.clue}</span></li>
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
                    <div><strong>Griglia n. {item.puzzle_number}</strong><small>{new Date(item.created_at).toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" })}</small></div>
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
