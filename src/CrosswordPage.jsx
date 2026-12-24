import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import "./crossword.css";

const GAME_LIMIT = 5;

function makeGridFromRows(rows = []) {
  return rows.map((row) => [...String(row || "")].map((cell) => cell === "#" ? "#" : cell === "." ? "" : cell));
}

function makeAnswerMap(grid = [], clues = []) {
  const answers = {};
  clues.forEach((clue) => {
    let answer = "";
    for (let index = 0; index < Number(clue.length); index += 1) {
      const row = Number(clue.row) + (clue.direction === "down" ? index : 0);
      const col = Number(clue.col) + (clue.direction === "across" ? index : 0);
      answer += String(grid[row]?.[col] || ".").toUpperCase();
    }
    answers[String(clue.id)] = answer;
  });
  return answers;
}

function makeGridFromPuzzle(mask = [], clues = [], answers = {}) {
  const grid = makeGridFromRows(mask);
  clues.forEach((clue) => {
    const answer = String(answers?.[String(clue.id)] || "").toUpperCase();
    for (let index = 0; index < Number(clue.length); index += 1) {
      const row = Number(clue.row) + (clue.direction === "down" ? index : 0);
      const col = Number(clue.col) + (clue.direction === "across" ? index : 0);
      const letter = answer[index];
      if (letter && letter !== ".") grid[row][col] = letter;
    }
  });
  return grid;
}

function getClueKey(clue) {
  return clue ? `${clue.number}-${clue.direction}` : "";
}

export default function CrosswordPage({ session, onWalletUpdate }) {
  const userId = session?.user?.id;
  const [summary, setSummary] = useState({ used_count: 0, remaining: GAME_LIMIT, games: [] });
  const [game, setGame] = useState(null);
  const [puzzle, setPuzzle] = useState(null);
  const [grid, setGrid] = useState([]);
  const [selectedClueKey, setSelectedClueKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [reward, setReward] = useState(0);
  const inputRefs = useRef({});
  const pendingFocusClueRef = useRef("");

  const callRpc = useCallback(async (name, args = {}) => {
    if (!supabase) throw new Error("Il collegamento a NostraTopus non è disponibile.");
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw error;
    return data;
  }, []);

  const loadGame = useCallback(async (gameId) => {
    const state = await callRpc("crossword_get_game", { p_game_id: gameId });
    const gameData = state?.game || {};
    const puzzleData = state?.puzzle || {};
    const nextPuzzle = {
      number: puzzleData.id,
      grid_mask: Array.isArray(puzzleData.mask) ? puzzleData.mask : [],
      clues: Array.isArray(puzzleData.clues) ? puzzleData.clues : []
    };
    const gameNumberIndex = summary.games.findIndex((item) => item.id === gameId);
    const gameNumber = gameNumberIndex >= 0
      ? Math.max(1, summary.used_count - gameNumberIndex)
      : summary.used_count + 1;
    setGame({ ...gameData, game_number: gameNumber || 1, puzzle_number: puzzleData.id });
    setPuzzle(nextPuzzle);
    setGrid(makeGridFromPuzzle(nextPuzzle.grid_mask, nextPuzzle.clues, gameData.answers));
    setSelectedClueKey(getClueKey((nextPuzzle.clues || []).find((clue) => clue.direction === "across") || nextPuzzle.clues?.[0]));
    setReward(0);
  }, [callRpc, summary.games, summary.used_count]);

  const refreshSummary = useCallback(async (resumeActive = true) => {
    if (!userId) return;
    const data = await callRpc("crossword_get_status");
    const nextSummary = {
      used_count: Number(data?.games_used || 0),
      remaining: Number(data?.games_remaining ?? Math.max(0, GAME_LIMIT - Number(data?.games_used || 0))),
      games: Array.isArray(data?.recent_games) ? data.recent_games : []
    };
    setSummary(nextSummary);
    if (resumeActive) {
      const active = nextSummary.games.find((item) => item.status === "active");
      if (active) await loadGame(active.id);
    }
    return nextSummary;
  }, [callRpc, loadGame, userId]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoading(true);
      setNotice("");
      try {
        if (!userId) throw new Error("Devi accedere per giocare.");
        const data = await callRpc("crossword_get_status");
        if (cancelled) return;
        const nextSummary = {
          used_count: Number(data?.games_used || 0),
          remaining: Number(data?.games_remaining ?? Math.max(0, GAME_LIMIT - Number(data?.games_used || 0))),
          games: Array.isArray(data?.recent_games) ? data.recent_games : []
        };
        setSummary(nextSummary);
        const active = nextSummary.games.find((item) => item.status === "active");
        if (active) {
          const state = await callRpc("crossword_get_game", { p_game_id: active.id });
          if (cancelled) return;
          const gameData = state?.game || {};
          const puzzleData = state?.puzzle || {};
          const nextPuzzle = {
            number: puzzleData.id,
            grid_mask: Array.isArray(puzzleData.mask) ? puzzleData.mask : [],
            clues: Array.isArray(puzzleData.clues) ? puzzleData.clues : []
          };
          setGame({ ...gameData, puzzle_number: puzzleData.id, game_number: nextSummary.used_count });
          setPuzzle(nextPuzzle);
          setGrid(makeGridFromPuzzle(nextPuzzle.grid_mask, nextPuzzle.clues, gameData.answers));
          setSelectedClueKey(getClueKey((nextPuzzle.clues || []).find((clue) => clue.direction === "across") || nextPuzzle.clues?.[0]));
        }
      } catch (error) {
        if (!cancelled) setNotice(error?.message || "Non è stato possibile caricare le parole crociate.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => { cancelled = true; };
  }, [callRpc, userId]);

  const clues = useMemo(() => Array.isArray(puzzle?.clues) ? puzzle.clues : [], [puzzle]);
  const selectedClue = clues.find((clue) => getClueKey(clue) === selectedClueKey) || null;
  const numberByCell = useMemo(() => {
    const map = new Map();
    clues.forEach((clue) => {
      const key = `${clue.row},${clue.col}`;
      const old = map.get(key);
      map.set(key, old ? Math.min(Number(old), Number(clue.number)) : Number(clue.number));
    });
    return map;
  }, [clues]);
  const selectedCells = useMemo(() => {
    if (!selectedClue) return new Set();
    const cells = new Set();
    for (let index = 0; index < Number(selectedClue.length); index += 1) {
      const row = Number(selectedClue.row) + (selectedClue.direction === "down" ? index : 0);
      const col = Number(selectedClue.col) + (selectedClue.direction === "across" ? index : 0);
      cells.add(`${row},${col}`);
    }
    return cells;
  }, [selectedClue]);
  const filledCells = grid.reduce((total, row) => total + row.filter((cell) => cell !== "#" && Boolean(cell)).length, 0);
  const totalCells = puzzle?.grid_mask?.reduce((total, row) => total + [...row].filter((cell) => cell !== "#").length, 0) || 0;
  const completed = game?.status === "completed";

  function focusCell(row, col) {
    inputRefs.current[`${row},${col}`]?.focus();
  }

  function chooseClue(clue) {
    const key = getClueKey(clue);
    pendingFocusClueRef.current = key;
    setSelectedClueKey(key);
    focusCell(Number(clue.row), Number(clue.col));
  }

  function handleCellFocus(row, col) {
    const pendingKey = pendingFocusClueRef.current;
    if (pendingKey) {
      pendingFocusClueRef.current = "";
      const pendingClue = clues.find((clue) => getClueKey(clue) === pendingKey);
      if (pendingClue) {
        setSelectedClueKey(pendingKey);
        return;
      }
    }
    const currentClue = clues.find((clue) => getClueKey(clue) === selectedClueKey);
    if (currentClue) {
      const currentCells = [];
      for (let index = 0; index < Number(currentClue.length); index += 1) {
        currentCells.push([
          Number(currentClue.row) + (currentClue.direction === "down" ? index : 0),
          Number(currentClue.col) + (currentClue.direction === "across" ? index : 0)
        ]);
      }
      if (currentCells.some(([currentRow, currentCol]) => currentRow === row && currentCol === col)) return;
    }
    const candidates = clues.filter((clue) => {
      const startRow = Number(clue.row);
      const startCol = Number(clue.col);
      const offset = clue.direction === "across" ? row === startRow && col >= startCol && col < startCol + Number(clue.length)
        : col === startCol && row >= startRow && row < startRow + Number(clue.length);
      return offset;
    });
    const selected = candidates.find((clue) => clue.direction === "across") || candidates[0];
    if (selected) setSelectedClueKey(getClueKey(selected));
  }

  function handleCellChange(row, col, rawValue) {
    const nextValue = String(rawValue || "").toUpperCase().replace(/[^A-Z]/g, "").slice(-1);
    setGrid((current) => current.map((cells, rowIndex) => rowIndex !== row ? cells : cells.map((cell, colIndex) => colIndex === col ? nextValue : cell)));
    if (!nextValue || !selectedClue) return;
    const offset = selectedClue.direction === "across" ? col - Number(selectedClue.col) : row - Number(selectedClue.row);
    const nextOffset = offset + 1;
    if (nextOffset < Number(selectedClue.length)) {
      const nextRow = Number(selectedClue.row) + (selectedClue.direction === "down" ? nextOffset : 0);
      const nextCol = Number(selectedClue.col) + (selectedClue.direction === "across" ? nextOffset : 0);
      focusCell(nextRow, nextCol);
    }
  }

  function handleCellKeyDown(event, row, col) {
    if (event.key !== "Backspace" || grid[row]?.[col]) return;
    if (!selectedClue) return;
    const offset = selectedClue.direction === "across" ? col - Number(selectedClue.col) : row - Number(selectedClue.row);
    if (offset <= 0) return;
    event.preventDefault();
    const prevOffset = offset - 1;
    const prevRow = Number(selectedClue.row) + (selectedClue.direction === "down" ? prevOffset : 0);
    const prevCol = Number(selectedClue.col) + (selectedClue.direction === "across" ? prevOffset : 0);
    focusCell(prevRow, prevCol);
  }

  async function startGame() {
    if (busy || game?.status === "active" || summary.used_count >= GAME_LIMIT) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await callRpc("crossword_start_game");
      const gameId = response?.game?.id;
      if (!gameId) throw new Error("Il database non ha restituito la nuova partita.");
      await loadGame(gameId);
      await refreshSummary(false);
      setNotice("Nuova partita avviata: sono state scalate 5 Aura.");
    } catch (error) {
      setNotice(error?.message || "Non è stato possibile avviare la partita.");
      await refreshSummary(false).catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  async function resumeGame(gameId) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      await loadGame(gameId);
    } catch (error) {
      setNotice(error?.message || "Non è stato possibile riaprire la partita.");
    } finally {
      setBusy(false);
    }
  }

  async function submitGrid() {
    if (!game?.id || !puzzle || busy || completed) return;
    setBusy(true);
    setNotice("");
    try {
      const answers = makeAnswerMap(grid, clues);
      const result = await callRpc("crossword_submit_answers", { p_game_id: game.id, p_answers: answers });
      if (result?.ok && result?.completed) {
        setGame((current) => current ? { ...current, status: "completed" } : current);
        setReward(Number(result?.reward || 0));
        setNotice(result?.message || "Schema completato! Hai conquistato 100 Aura.");
        await onWalletUpdate?.();
        await refreshSummary(false);
      } else {
        setNotice(result?.message || "Non è ancora corretta: controlla le caselle e riprova.");
        if (Number.isFinite(Number(result?.attempts))) {
          setGame((current) => current ? { ...current, attempts: Number(result.attempts) } : current);
        }
      }
    } catch (error) {
      setNotice(error?.message || "Non è stato possibile verificare lo schema.");
    } finally {
      setBusy(false);
    }
  }

  async function saveProgress() {
    if (!game?.id || !puzzle || busy || completed) return;
    setBusy(true);
    setNotice("");
    try {
      await callRpc("crossword_save_answers", { p_game_id: game.id, p_answers: makeAnswerMap(grid, clues) });
      setNotice("Progressi salvati: potrai riprendere questa griglia in seguito.");
      await refreshSummary(false);
    } catch (error) {
      setNotice(error?.message || "Non è stato possibile salvare i progressi.");
    } finally {
      setBusy(false);
    }
  }

  async function refreshPage() {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      await refreshSummary(false);
      if (game?.id) await loadGame(game.id);
    } catch (error) {
      setNotice(error?.message || "Aggiornamento non riuscito.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="dashboard-section crossword-page">
      <header className="crossword-hero">
        <div className="crossword-hero-copy">
          <p className="section-kicker">GIOCHI DEL CIRCOLO · LOGICA E PAROLE</p>
          <h2>Parole crociate</h2>
          <p>Risolvi lo schema, incrocia gli indizi e conquista la tua ricompensa.</p>
          <div className="crossword-rules">
            <span>▦ 300 griglie diverse</span>
            <span>◈ 5 Aura a partita</span>
            <span>✦ +100 Aura se completi</span>
          </div>
        </div>
        <div className="crossword-emblem" aria-hidden="true"><span>CR</span><small>INCROCIA LE IDEE</small></div>
      </header>

      {notice && <div className="crossword-notice" role="status">{notice}</div>}

      {loading ? (
        <div className="loading-panel"><span className="loading-spinner" /> Preparazione dello schema…</div>
      ) : !game || !puzzle ? (
        <div className="crossword-lobby">
          <section className="crossword-start-panel">
            <div className="crossword-start-copy">
              <p className="section-kicker">LA TUA SFIDA</p>
              <h3>Un nuovo schema ti aspetta</h3>
              <p>Ogni partita assegna una griglia casuale tra 300 schemi. Puoi avviare al massimo 5 partite in totale.</p>
            </div>
            <div className="crossword-start-action">
              <div className="crossword-economy">
                <span><small>Costo</small><strong>5 Aura</strong></span>
                <span><small>Premio</small><strong>100 Aura</strong></span>
              </div>
              <div className="crossword-quota"><strong>{summary.remaining}</strong><span>partite disponibili su {GAME_LIMIT}</span></div>
              <button type="button" className="crossword-primary" onClick={startGame} disabled={busy || summary.used_count >= GAME_LIMIT}>
                {busy ? "Preparazione…" : summary.used_count >= GAME_LIMIT ? "Partite esaurite" : "Inizia una partita · 5 Aura"}
              </button>
            </div>
          </section>

          {summary.games.length > 0 && (
            <section className="crossword-history">
              <div className="crossword-section-heading"><div><p className="section-kicker">IL TUO PERCORSO</p><h3>Partite giocate</h3></div><span>{summary.used_count}/{GAME_LIMIT}</span></div>
              <div className="crossword-game-list">
                {summary.games.map((item, index) => (
                  <article className="crossword-game-card" key={item.id}>
                    <div className="crossword-game-index">#{Math.max(1, summary.used_count - index)}</div>
                    <div className="crossword-game-copy"><strong>Schema {item.puzzle_number}</strong><small>{item.status === "completed" ? "Completato · premio già assegnato" : "In corso · riprendi da dove eri rimasto"}</small></div>
                    <button type="button" className="crossword-secondary" onClick={() => resumeGame(item.id)} disabled={busy}>
                      {item.status === "active" ? "Riprendi" : "Rivedi"}
                    </button>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="crossword-match">
          <div className="crossword-match-top">
            <div><p className="section-kicker">SCHEMA {game.puzzle_number} · PARTITA {game.game_number} DI {GAME_LIMIT}</p><h3>{completed ? "Schema completato" : "Completa tutte le caselle"}</h3></div>
            <div className="crossword-match-top-actions">
              <button type="button" className="crossword-quiet" onClick={saveProgress} disabled={busy || completed}>Salva</button>
              <button type="button" className="crossword-quiet" onClick={refreshPage} disabled={busy}>↻ Aggiorna</button>
            </div>
          </div>

          <div className="crossword-progress">
            <div><span>Caselle compilate</span><strong>{filledCells}<small> / {totalCells}</small></strong></div>
            <div className="crossword-progress-track"><span style={{ width: `${totalCells ? Math.min(100, filledCells / totalCells * 100) : 0}%` }} /></div>
            <p>{completed ? "Hai completato la griglia e ricevuto il premio." : "Il controllo viene eseguito sul server: la soluzione non è inviata al dispositivo."}</p>
          </div>

          {completed && (
            <div className="crossword-win">
              <span>✦</span><div><strong>Complimenti, schema risolto!</strong><small>{reward > 0 ? `+ ${reward} Aura accreditate` : "Premio già registrato nel portafoglio Aura"}</small></div>
            </div>
          )}

          <div className="crossword-workspace">
            <div className="crossword-board-panel">
              <div className="crossword-board-heading"><strong>GRIGLIA</strong><small>Tocca una casella per selezionare un indizio</small></div>
              <div className="crossword-board-scroll">
                <div className="crossword-grid" style={{ "--crossword-cols": puzzle.grid_mask[0]?.length || 1 }}>
                  {puzzle.grid_mask.map((row, rowIndex) => [...row].map((cell, colIndex) => {
                    if (cell === "#") return <div key={`${rowIndex}-${colIndex}`} className="crossword-cell crossword-black" />;
                    const key = `${rowIndex},${colIndex}`;
                    const number = numberByCell.get(key);
                    const selected = selectedCells.has(key);
                    return (
                      <div key={key} className={`crossword-cell ${selected ? "is-selected" : ""}`}>
                        {number && <span className="crossword-cell-number">{number}</span>}
                        <input
                          ref={(node) => { inputRefs.current[key] = node; }}
                          id={`crossword-cell-${rowIndex}-${colIndex}`}
                          aria-label={`Riga ${rowIndex + 1}, colonna ${colIndex + 1}`}
                          type="text"
                          inputMode="text"
                          autoCapitalize="characters"
                          autoComplete="off"
                          maxLength={1}
                          value={grid[rowIndex]?.[colIndex] || ""}
                          disabled={completed || busy}
                          onFocus={() => handleCellFocus(rowIndex, colIndex)}
                          onChange={(event) => handleCellChange(rowIndex, colIndex, event.target.value)}
                          onKeyDown={(event) => handleCellKeyDown(event, rowIndex, colIndex)}
                        />
                      </div>
                    );
                  }))}
                </div>
              </div>
              {selectedClue && <div className="crossword-selected-clue"><small>INDIZIO SELEZIONATO · {selectedClue.direction === "across" ? "ORIZZONTALE" : "VERTICALE"} {selectedClue.number}</small><strong>{selectedClue.clue}</strong></div>}
              <button type="button" className="crossword-primary crossword-submit" onClick={submitGrid} disabled={busy || completed}>
                {busy ? "Verifica in corso…" : completed ? "Schema completato" : "Verifica schema"}
              </button>
            </div>

            <div className="crossword-clues-panel">
              <section className="crossword-clue-group">
                <h4>Orizzontali</h4>
                {clues.filter((clue) => clue.direction === "across").map((clue) => (
                  <button type="button" key={getClueKey(clue)} className={getClueKey(clue) === selectedClueKey ? "crossword-clue is-active" : "crossword-clue"} onClick={() => chooseClue(clue)} disabled={completed}>
                    <strong>{clue.number}.</strong><span>{clue.clue}</span><small>{clue.length}</small>
                  </button>
                ))}
              </section>
              <section className="crossword-clue-group">
                <h4>Verticali</h4>
                {clues.filter((clue) => clue.direction === "down").map((clue) => (
                  <button type="button" key={getClueKey(clue)} className={getClueKey(clue) === selectedClueKey ? "crossword-clue is-active" : "crossword-clue"} onClick={() => chooseClue(clue)} disabled={completed}>
                    <strong>{clue.number}.</strong><span>{clue.clue}</span><small>{clue.length}</small>
                  </button>
                ))}
              </section>
            </div>
          </div>

          <div className="crossword-match-footer">
            <button type="button" className="crossword-quiet" onClick={async () => { if (!completed) await saveProgress(); setGame(null); setPuzzle(null); setGrid([]); void refreshSummary(false); }} disabled={busy}>Torna alle partite</button>
            <span>{completed ? "Premio registrato nel portafoglio Aura" : "Puoi salvare i progressi e riprendere in seguito"}</span>
          </div>
        </div>
      )}
    </section>
  );
}
