import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import "./battleship.css";

const FLEET = [
  { id: "carrier", name: "Portaerei", short: "Portaerei", size: 5 },
  { id: "battleship", name: "Corazzata", short: "Corazzata", size: 4 },
  { id: "cruiser", name: "Incrociatore", short: "Incrociatore", size: 3 },
  { id: "submarine", name: "Sottomarino", short: "Sottomarino", size: 3 },
  { id: "destroyer", name: "Cacciatorpediniere", short: "Cacciatorpediniere", size: 2 }
];
const LETTERS = "ABCDEFGHIJ";
const emptyLobby = { open_games: [], recent_games: [], current_game_id: null, wallet_balance: 0 };

const aura = (value) => Number(value || 0).toLocaleString("it-IT");
const cellName = (cell) => LETTERS[cell % 10] + (Math.floor(cell / 10) + 1);

function shipCellsAt(start, size, orientation) {
  const row = Math.floor(start / 10);
  const col = start % 10;
  if (orientation === "horizontal" && col + size > 10) return null;
  if (orientation === "vertical" && row + size > 10) return null;
  return Array.from({ length: size }, (_, index) =>
    orientation === "horizontal" ? start + index : start + index * 10
  );
}

function Board({ title, subtitle, fleet = [], shots = [], target = false, disabled = true, busy = false, onFire }) {
  const ships = new Map();
  for (const ship of fleet || []) {
    for (const cell of ship.cells || []) ships.set(Number(cell), ship.id);
  }
  const shotMap = new Map((shots || []).map((shot) => [Number(shot.cell), shot.result]));
  return (
    <section className={"battleship-board-panel" + (target ? " target" : "")}>
      <div className="battleship-board-title">
        <div><strong>{title}</strong><small>{subtitle}</small></div>
        <span>{target ? "BERSAGLIO" : "FLOTTA"}</span>
      </div>
      <div className="battleship-grid-wrap">
        <div className="battleship-axis-top"><span />{LETTERS.split("").map((letter) => <span key={letter}>{letter}</span>)}</div>
        <div className="battleship-grid-body">
          {Array.from({ length: 10 }, (_, row) => (
            <div className="battleship-grid-row" key={row}>
              <span className="battleship-axis-side">{row + 1}</span>
              {Array.from({ length: 10 }, (_, col) => {
                const cell = row * 10 + col;
                const shot = shotMap.get(cell);
                const ship = ships.has(cell);
                const canFire = target && !shot && !disabled;
                const className = [
                  "battleship-cell",
                  ship && !target ? "ship" : "",
                  shot === "hit" ? "hit" : "",
                  shot === "miss" ? "miss" : "",
                  canFire ? "aimable" : "",
                  busy ? "waiting" : ""
                ].filter(Boolean).join(" ");
                return (
                  <button
                    key={cell}
                    type="button"
                    className={className}
                    disabled={!canFire || busy}
                    onClick={() => canFire && onFire?.(cell)}
                    aria-label={`${cellName(cell)}${shot === "hit" ? ", colpito" : shot === "miss" ? ", acqua" : ship && !target ? ", nave" : ""}`}
                    title={`${cellName(cell)}${shot === "hit" ? " · Colpito" : shot === "miss" ? " · Acqua" : ship && !target ? " · Nave" : ""}`}
                  >
                    {shot === "hit" ? <i>✕</i> : shot === "miss" ? <i>•</i> : ship && !target ? <i>▰</i> : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="battleship-board-legend">
        {!target && <span><i className="legend-ship" /> Nave</span>}
        <span><i className="legend-hit">✕</i> Colpito</span>
        <span><i className="legend-miss">•</i> Acqua</span>
      </div>
    </section>
  );
}

export default function BattleshipMode({ session, onWalletUpdate }) {
  const myId = session?.user?.id;
  const [lobby, setLobby] = useState(emptyLobby);
  const [currentGame, setCurrentGame] = useState(null);
  const [selectedMode, setSelectedMode] = useState("multiplayer");
  const [stake, setStake] = useState("5");
  const [orientation, setOrientation] = useState("horizontal");
  const [selectedShip, setSelectedShip] = useState("carrier");
  const [placedFleet, setPlacedFleet] = useState([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const activeGameIdRef = useRef(null);
  const currentGameRef = useRef(null);
  const pollInFlightRef = useRef(false);
  const walletRefreshForGameRef = useRef(null);

  const setGameSnapshot = useCallback((game) => {
    currentGameRef.current = game;
    setCurrentGame(game);
  }, []);

  const lobbySnapshotRef = useRef(emptyLobby);
  const lobbyHashRef = useRef(null);
  const gameHashRef = useRef(null);
  const snapshotUserIdRef = useRef(myId);

  const refreshLobby = useCallback(async () => {
    if (!myId) return null;

    // Drop the previous account's snapshots before sending hashes for this user.
    if (snapshotUserIdRef.current !== myId) {
      snapshotUserIdRef.current = myId;
      lobbySnapshotRef.current = emptyLobby;
      lobbyHashRef.current = null;
      gameHashRef.current = null;
      activeGameIdRef.current = null;
      walletRefreshForGameRef.current = null;
      setLobby(emptyLobby);
      setGameSnapshot(null);
    }

    // One RPC returns both data sets. Hashes let the server omit unchanged JSON,
    // so four-second polls transfer only a small status response between moves.
    const fallbackGameId = activeGameIdRef.current;
    const { data, error } = await supabase.rpc("get_battleship_lobby_bundle", {
      p_fallback_game_id: fallbackGameId,
      p_last_lobby_hash: lobbyHashRef.current,
      p_last_game_hash: gameHashRef.current
    });
    if (error) throw error;

    if (data?.lobby_hash !== undefined) lobbyHashRef.current = data.lobby_hash;
    let nextLobby = lobbySnapshotRef.current;
    if (data?.lobby_changed) {
      nextLobby = { ...emptyLobby, ...(data?.lobby || {}) };
      lobbySnapshotRef.current = nextLobby;
      setLobby(nextLobby);
    }

    const targetGameId = nextLobby.current_game_id || fallbackGameId;
    if (data?.game_hash !== undefined) gameHashRef.current = data.game_hash;
    if (targetGameId) {
      if (data?.game_changed) {
        const game = data?.game || null;
        setGameSnapshot(game);
        if (game && ["open", "setup", "active"].includes(game.status)) {
          activeGameIdRef.current = game.id;
        } else {
          activeGameIdRef.current = null;
          if (game && walletRefreshForGameRef.current === game.id) {
            walletRefreshForGameRef.current = null;
            await onWalletUpdate?.();
          }
        }
      }
    } else {
      activeGameIdRef.current = null;
      if (!currentGameRef.current || !["completed", "cancelled"].includes(currentGameRef.current.status)) {
        setGameSnapshot(null);
      }
    }
    return nextLobby;
  }, [myId, onWalletUpdate, setGameSnapshot]);

  useEffect(() => {
    let cancelled = false;
    let timer = null;

    const scheduleNextPoll = (delay) => {
      if (cancelled || document.visibilityState !== "visible") return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(poll, delay);
    };

    const poll = async () => {
      if (cancelled || document.visibilityState !== "visible") return;
      if (pollInFlightRef.current) {
        scheduleNextPoll(1000);
        return;
      }

      pollInFlightRef.current = true;
      try {
        await refreshLobby();
      } catch (error) {
        if (!cancelled) setNotice(error.message || "Non è stato possibile aggiornare la lobby Battaglia Navale.");
      } finally {
        pollInFlightRef.current = false;
        if (!cancelled) setLoading(false);
      }

      const status = currentGameRef.current?.status;
      const gameInProgress = ["open", "setup", "active"].includes(status);
      scheduleNextPoll(gameInProgress ? 4000 : 12000);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (timer !== null) window.clearTimeout(timer);
        timer = null;
        poll();
      } else if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    poll();

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refreshLobby]);

  useEffect(() => {
    if (!currentGame) {
      setPlacedFleet([]);
      setSelectedShip("carrier");
      return;
    }
    if (currentGame.my_fleet?.length) setPlacedFleet(currentGame.my_fleet);
    if (currentGame.status === "completed" || currentGame.status === "cancelled") {
      setOrientation("horizontal");
    }
  }, [currentGame?.id, currentGame?.status, currentGame?.my_fleet?.length]);

  const wallet = Number(lobby.wallet_balance || 0);
  const amountValue = Math.max(0, Math.floor(Number(stake) || 0));
  const previewPot = amountValue * 2;
  const isCreator = currentGame?.creator_user_id === myId;
  const players = currentGame?.players || [];
  const myPlayer = players.find((player) => player.user_id === myId) || null;
  const myReady = Boolean(myPlayer?.is_ready);
  const isMyTurn = Boolean(currentGame?.is_my_turn);
  const isRoomFull = players.length === 2;
  const missingShips = FLEET.filter((ship) => !placedFleet.some((placed) => placed.id === ship.id));
  const nextShip = FLEET.find((ship) => ship.id === selectedShip && missingShips.some((item) => item.id === ship.id))
    || missingShips[0]
    || null;

  async function performAction(rpcName, args = {}, options = {}) {
    if (busy) return null;
    setBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc(rpcName, args);
      if (error) throw error;
      if (data?.id) {
        setGameSnapshot(data);
        if (["open", "setup", "active"].includes(data.status)) {
          activeGameIdRef.current = data.id;
          if (!walletRefreshForGameRef.current) walletRefreshForGameRef.current = data.id;
        }
      }
      if (options.refreshWallet) await onWalletUpdate?.();
      await refreshLobby();
      if (data?.last_message) setNotice(data.last_message);
      if (data?.status === "completed" || data?.status === "cancelled") {
        setGameSnapshot(data);
        activeGameIdRef.current = null;
      }
      return data;
    } catch (error) {
      setNotice(error.message || "Non è stato possibile completare l'azione Battaglia Navale.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function createGame(event) {
    event.preventDefault();
    const amount = Math.floor(Number(stake));
    if (!Number.isFinite(amount) || amount < 1) {
      setNotice("La puntata minima è 1 Aura.");
      return;
    }
    if (amount > wallet) {
      setNotice("Non hai Aura sufficienti per questa puntata.");
      return;
    }
    const game = await performAction("create_battleship_game", {
      p_stake: amount,
      p_mode: selectedMode
    }, { refreshWallet: true });
    if (game?.id) {
      activeGameIdRef.current = game.id;
      walletRefreshForGameRef.current = game.id;
      setPlacedFleet([]);
      setSelectedShip("carrier");
      setNotice(selectedMode === "computer"
        ? "La CPU ha schierato la flotta. Ora posiziona le tue cinque navi."
        : "Sala creata: attendi un avversario.");
    }
  }

  async function joinRoom(gameId) {
    const game = await performAction("join_battleship_game", { p_game_id: gameId }, { refreshWallet: true });
    if (game?.id) {
      activeGameIdRef.current = game.id;
      walletRefreshForGameRef.current = game.id;
      setPlacedFleet([]);
    }
  }

  async function runGameAction(rpcName, extra = {}, options = {}) {
    if (!currentGame?.id) return null;
    return performAction(rpcName, { p_game_id: currentGame.id, ...extra }, options);
  }

  function placeShipAt(cell) {
    if (currentGame?.status !== "setup" || myReady || !nextShip) return;
    const occupied = new Set(placedFleet.flatMap((ship) => ship.cells.map(Number)));
    const cells = shipCellsAt(cell, nextShip.size, orientation);
    if (!cells) {
      setNotice("La nave uscirebbe dalla griglia: scegli un'altra casella o cambia orientamento.");
      return;
    }
    if (cells.some((item) => occupied.has(item))) {
      setNotice("Le navi non possono sovrapporsi.");
      return;
    }
    const nextFleet = [...placedFleet, { id: nextShip.id, cells }];
    setPlacedFleet(nextFleet);
    setNotice("");
    const nextMissing = FLEET.find((ship) => !nextFleet.some((placed) => placed.id === ship.id));
    if (nextMissing) setSelectedShip(nextMissing.id);
  }

  function removeShip(shipId) {
    if (currentGame?.status !== "setup" || myReady) return;
    setPlacedFleet((current) => current.filter((ship) => ship.id !== shipId));
    setSelectedShip(shipId);
    setNotice("Nave rimossa: puoi riposizionarla.");
  }

  async function submitFleet() {
    if (!currentGame?.id || placedFleet.length !== FLEET.length || myReady) return;
    const fleet = FLEET.map((ship) => placedFleet.find((item) => item.id === ship.id));
    if (fleet.some((ship) => !ship)) {
      setNotice("Devi posizionare tutte e cinque le navi.");
      return;
    }
    const game = await runGameAction("battleship_place_fleet", { p_fleet: fleet });
    if (game?.status === "active") setNotice("Flotta schierata. La battaglia ha inizio!");
    else if (game?.players?.find((player) => player.user_id === myId)?.is_ready) {
      setNotice("Flotta schierata. In attesa che l'avversario completi il proprio schieramento.");
    }
  }

  async function fire(cell) {
    if (!isMyTurn || busy || currentGame?.status !== "active") return;
    await runGameAction("battleship_fire", { p_cell: cell });
  }

  const ownBoardShots = currentGame?.incoming_shots || [];
  const targetBoardShots = currentGame?.my_shots || [];
  const showBoards = Boolean(currentGame && ["active", "completed"].includes(currentGame.status));
  const ownFleet = currentGame?.my_fleet || placedFleet;

  return (
    <div className="battleship-shell">
      <div className="battleship-wallet-strip">
        <div><small>IL TUO PORTAFOGLIO</small><strong>{aura(wallet)} Aura</strong></div>
        <div><small>SALA APERTE</small><strong>{lobby.open_games.length}</strong></div>
        <div><small>FLOTTA</small><strong>5 navi · 17 caselle</strong></div>
      </div>

      {notice && <div className="battleship-notice" role="status">{notice}</div>}

      {loading && !currentGame ? (
        <div className="battleship-empty">Preparazione delle flotte…</div>
      ) : currentGame ? (
        <section className="battleship-game-panel">
          <div className="battleship-game-heading">
            <div>
              <p className="section-kicker">{currentGame.mode === "computer" ? "SFIDA CONTRO IL COMPUTER" : "TAVOLO MULTIPLAYER"}</p>
              <h3>Battaglia Navale</h3>
              <p>Puntata {aura(currentGame.stake)} Aura · {players.length}/2 partecipanti</p>
            </div>
            <div className="battleship-pot"><small>PIATTO</small><strong>{aura(currentGame.pot)} Aura</strong></div>
          </div>

          {currentGame.mode === "computer" && (
            <p className="battleship-cpu-note">
              La tua puntata è reale. La quota della CPU è virtuale e completa il piatto da due quote.
              Se vinci, incassi il piatto; se vince la CPU, perdi soltanto la tua puntata.
            </p>
          )}

          {currentGame.status === "open" ? (
            <div className="battleship-phase-card">
              <p className="section-kicker">SALA IN ATTESA</p>
              <h4>Aspettiamo un altro Topolone</h4>
              <p>La sala è aperta. Chi si unisce versa {aura(currentGame.stake)} Aura e poi entrambi schierate le flotte.</p>
              <div className="battleship-roster">
                {players.map((player) => <div key={player.player_id}><strong>{player.username}{player.user_id === myId ? " · Tu" : ""}</strong><small>Posto {player.seat}</small></div>)}
              </div>
              {isCreator && (
                <button type="button" className="ghost" disabled={busy} onClick={() => runGameAction("battleship_cancel_game")}>
                  Annulla la sala e rimborsa tutti
                </button>
              )}
            </div>
          ) : currentGame.status === "setup" ? (
            <div className="battleship-setup">
              <div className="battleship-setup-copy">
                <div>
                  <p className="section-kicker">SCHIERAMENTO DELLA FLOTTA</p>
                  <h4>{myReady ? "Flotta pronta" : "Posiziona le tue cinque navi"}</h4>
                  <p>{myReady ? "Hai terminato lo schieramento. In attesa dell'avversario." : "Seleziona una nave, scegli l'orientamento e tocca la casella iniziale sulla griglia."}</p>
                </div>
                <div className="battleship-roster">
                  {players.map((player) => (
                    <div key={player.player_id} className={player.is_ready ? "ready" : ""}>
                      <strong>{player.username}{player.user_id === myId ? " · Tu" : ""}</strong>
                      <small>{player.is_ready ? "Flotta schierata" : "In schieramento"}</small>
                    </div>
                  ))}
                </div>
              </div>

              {!myReady && (
                <div className="battleship-placement-tools">
                  <div className="battleship-ship-list">
                    {FLEET.map((ship) => {
                      const placed = placedFleet.some((item) => item.id === ship.id);
                      return (
                        <button
                          key={ship.id}
                          type="button"
                          className={(selectedShip === ship.id && !placed ? "selected " : "") + (placed ? "placed" : "")}
                          disabled={placed || busy}
                          onClick={() => setSelectedShip(ship.id)}
                        >
                          <span>{ship.name}</span><small>{ship.size} caselle {placed ? "· pronto" : ""}</small>
                        </button>
                      );
                    })}
                  </div>
                  <button type="button" className="battleship-orientation" disabled={busy || !nextShip} onClick={() => setOrientation((value) => value === "horizontal" ? "vertical" : "horizontal")}>
                    {orientation === "horizontal" ? "↔ Orizzontale" : "↕ Verticale"}
                  </button>
                  <p className="battleship-placement-hint">
                    {nextShip ? `Piazza: ${nextShip.name} · ${nextShip.size} caselle. Le navi possono toccarsi, ma non sovrapporsi.` : "Tutte le navi sono posizionate. Conferma lo schieramento."}
                  </p>
                </div>
              )}

              <div className="battleship-setup-board">
                <div className="battleship-board-title">
                  <div><strong>La tua griglia</strong><small>Seleziona la casella iniziale di ogni nave</small></div>
                  <span>{placedFleet.length}/5 NAVI</span>
                </div>
                <div className="battleship-grid-wrap">
                  <div className="battleship-axis-top"><span />{LETTERS.split("").map((letter) => <span key={letter}>{letter}</span>)}</div>
                  <div className="battleship-grid-body">
                    {Array.from({ length: 10 }, (_, row) => (
                      <div className="battleship-grid-row" key={row}>
                        <span className="battleship-axis-side">{row + 1}</span>
                        {Array.from({ length: 10 }, (_, col) => {
                          const cell = row * 10 + col;
                          const ship = placedFleet.find((item) => item.cells.includes(cell));
                          return (
                            <button
                              key={cell}
                              type="button"
                              className={"battleship-cell" + (ship ? " ship" : "") + (!myReady && !ship ? " setup-cell" : "")}
                              disabled={busy || myReady}
                              onClick={() => ship ? removeShip(ship.id) : placeShipAt(cell)}
                              title={ship ? `${cellName(cell)} · ${FLEET.find((item) => item.id === ship.id)?.name || "Nave"} (tocca per rimuovere)` : `Posiziona da ${cellName(cell)}`}
                            >
                              {ship ? <i>▰</i> : null}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
                {!myReady && (
                  <div className="battleship-setup-actions">
                    <span>{placedFleet.length} di 5 navi posizionate</span>
                    <button type="button" className="primary" disabled={busy || placedFleet.length !== 5} onClick={submitFleet}>
                      {busy ? "Conferma…" : "Schiera la flotta"}
                    </button>
                  </div>
                )}
              </div>
              <div className="battleship-active-footer">
                <span>Fase di schieramento</span>
                <button
                  type="button"
                  className="ghost danger"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm("Vuoi terminare la partita? L'avversario vincerà a tavolino e riceverà il piatto.")) {
                      runGameAction("battleship_resign");
                    }
                  }}
                >Termina la partita</button>
              </div>
            </div>
          ) : null}

          {showBoards && (
            <>
              {currentGame.status === "active" ? (
                <div className={"battleship-turn-banner" + (isMyTurn ? " mine" : "")}>
                  <span>{isMyTurn ? "È IL TUO TURNO" : "TURNO AVVERSARIO"}</span>
                  <strong>{isMyTurn ? "Scegli una casella sulla griglia nemica." : `Tocca a ${currentGame.current_turn_name || "l'avversario"}.`}</strong>
                  <small>{currentGame.last_message}</small>
                </div>
              ) : (
                <div className={"battleship-result-banner" + (currentGame.winner_user_id === myId ? " won" : " lost")}>
                  <p className="section-kicker">PARTITA CONCLUSA</p>
                  <h4>{currentGame.winner_user_id === myId ? "Hai vinto la battaglia!" : currentGame.winner_name === "CPU · Ammiraglio" ? "La CPU ha vinto" : "La battaglia è persa"}</h4>
                  <p>{currentGame.winner_name} · {currentGame.last_message}</p>
                  {currentGame.winner_user_id === myId && <strong>Hai incassato {aura(currentGame.pot)} Aura.</strong>}
                </div>
              )}

              <div className="battleship-boards">
                <Board
                  title="La tua flotta"
                  subtitle="Le navi sono visibili soltanto a te"
                  fleet={ownFleet}
                  shots={ownBoardShots}
                />
                <Board
                  title="Griglia avversaria"
                  subtitle={isMyTurn && currentGame.status === "active" ? "Tocca una casella non ancora esplorata" : "Le caselle colpite restano visibili"}
                  shots={targetBoardShots}
                  target
                  disabled={!isMyTurn || currentGame.status !== "active" || busy}
                  busy={busy}
                  onFire={fire}
                />
              </div>
              {currentGame.status === "active" && (
                <div className="battleship-active-footer">
                  <span>Turno {currentGame.turn_number}</span>
                  <button
                    type="button"
                    className="ghost"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm("Vuoi abbandonare la Battaglia Navale? L'avversario vincerà subito la partita e riceverà il piatto.")) {
                        runGameAction("battleship_resign");
                      }
                    }}
                  >Abbandona la partita</button>
                </div>
              )}
            </>
          )}

          {currentGame.status === "cancelled" && (
            <div className="battleship-result-banner">
              <p className="section-kicker">SALA ANNULLATA</p>
              <h4>Puntate restituite</h4>
              <p>{currentGame.last_message}</p>
            </div>
          )}

          {["completed", "cancelled"].includes(currentGame.status) && (
            <button type="button" className="primary battleship-back-button" onClick={() => {
              activeGameIdRef.current = null;
              walletRefreshForGameRef.current = null;
              setGameSnapshot(null);
              setPlacedFleet([]);
              setNotice("");
            }}>Torna alla lobby</button>
          )}
        </section>
      ) : (
        <>
          <form className="battleship-create-panel" onSubmit={createGame}>
            <div className="battleship-panel-heading">
              <div><p className="section-kicker">NUOVA PARTITA</p><h3>Schiera le navi e apri il fuoco</h3></div>
              <span className="battleship-seat-count">2 GIOCATORI</span>
            </div>
            <div className="battleship-mode-toggle">
              <button type="button" className={selectedMode === "computer" ? "selected" : ""} onClick={() => setSelectedMode("computer")} disabled={busy}>Contro CPU</button>
              <button type="button" className={selectedMode === "multiplayer" ? "selected" : ""} onClick={() => setSelectedMode("multiplayer")} disabled={busy}>Multiplayer</button>
            </div>
            <label className="battleship-stake-field">
              <span>Puntata per giocatore</span>
              <div><input type="number" min="1" max={Math.max(1,wallet)} step="1" value={stake} onChange={(event) => setStake(event.target.value)} disabled={busy} /><strong>Aura</strong></div>
            </label>
            <div className="battleship-pot-preview"><span>Piatto in palio</span><strong>{aura(previewPot)} Aura</strong><small>{selectedMode === "computer" ? "La quota CPU è virtuale" : "Due quote reali da " + aura(amountValue) + " Aura"}</small></div>
            <button type="submit" className="primary battleship-create-button" disabled={busy || amountValue < 1 || amountValue > wallet}>
              {busy ? "Preparazione…" : selectedMode === "computer" ? "Crea sfida contro CPU" : "Crea sala multiplayer"}
            </button>
          </form>

          <section className="battleship-lobby-section">
            <div className="battleship-lobby-heading"><div><p className="section-kicker">SALE MULTIPLAYER</p><h3>Unisciti a un altro Topolone</h3></div><span>{lobby.open_games.length}</span></div>
            {lobby.open_games.length ? lobby.open_games.map((room) => (
              <article className="battleship-room-card" key={room.id}>
                <div><strong>{room.creator_name}</strong><p>Puntata {aura(room.stake)} Aura · Piatto previsto {aura(Number(room.stake)*2)} Aura</p></div>
                <button type="button" className="primary" disabled={busy || wallet < Number(room.stake)} onClick={() => joinRoom(room.id)}>Unisciti</button>
              </article>
            )) : <div className="battleship-empty">Nessuna sala aperta. Crea la tua partita e aspetta una sfida!</div>}
          </section>

          {lobby.recent_games.length > 0 && (
            <details className="battleship-history">
              <summary>Le tue ultime battaglie <b>{lobby.recent_games.length}</b></summary>
              <div>
                {lobby.recent_games.map((game) => (
                  <article key={game.id}>
                    <span>{game.mode === "computer" ? "Contro CPU" : "Multiplayer"}</span>
                    <strong>{game.status === "cancelled" ? "Annullata" : game.winner_name === "CPU · Ammiraglio" ? "Vittoria CPU" : game.winner_user_id === myId ? "Vittoria" : "Sconfitta"}</strong>
                    <small>{new Date(game.created_at).toLocaleString("it-IT")}</small>
                  </article>
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}
