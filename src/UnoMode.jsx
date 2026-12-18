import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import "./uno.css";

const UNO_COLORS = [
  { id: "red", label: "Rosso", symbol: "R" },
  { id: "yellow", label: "Giallo", symbol: "G" },
  { id: "green", label: "Verde", symbol: "V" },
  { id: "blue", label: "Blu", symbol: "B" }
];

const emptyLobby = {
  open_games: [],
  recent_games: [],
  current_game_id: null,
  wallet_balance: 0
};

function cardLabel(card) {
  if (!card) return "?";
  if (card.type === "number") return card.value;
  if (card.type === "skip") return "⊘";
  if (card.type === "reverse") return "⇄";
  if (card.type === "draw2") return "+2";
  if (card.type === "wild") return "JOLLY";
  if (card.type === "wild_draw4") return "+4";
  return "?";
}

function cardName(card) {
  if (!card) return "Carta";
  const color = UNO_COLORS.find((item) => item.id === card.color)?.label;
  const type = ({
    skip: "Salta turno",
    reverse: "Inverti giro",
    draw2: "Pesca due",
    wild: "Jolly",
    wild_draw4: "Jolly pesca quattro"
  })[card.type] || card.value;
  return color ? color + " " + type : type;
}

function isPlayable(card, game, hand) {
  if (!card || !game) return false;
  if (game.phase === "drawn") return card.id === game.drawn_card_id;
  if (game.phase !== "play") return false;
  if (card.type === "wild") return true;
  if (card.type === "wild_draw4") {
    return !(hand || []).some((item) => item.id !== card.id && item.color === game.current_color);
  }
  return card.color === game.current_color
    || (card.type === game.top_card?.type && card.value === game.top_card?.value);
}

export default function UnoMode({ session, onWalletUpdate }) {
  const myId = session?.user?.id;
  const [lobby, setLobby] = useState(emptyLobby);
  const [currentGame, setCurrentGame] = useState(null);
  const [selectedMode, setSelectedMode] = useState("multiplayer");
  const [stake, setStake] = useState("5");
  const [targetPlayers, setTargetPlayers] = useState("4");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pendingWildCard, setPendingWildCard] = useState(null);
  const [callUno, setCallUno] = useState(false);
  const activeGameIdRef = useRef(null);
  const pollInFlightRef = useRef(false);

  const refreshLobby = useCallback(async () => {
    if (!myId) return null;
    const { data, error } = await supabase.rpc("get_uno_lobby");
    if (error) throw error;
    const nextLobby = { ...emptyLobby, ...(data || {}) };
    setLobby(nextLobby);

    if (nextLobby.current_game_id) {
      const { data: game, error: gameError } = await supabase.rpc("get_uno_game_state", {
        p_game_id: nextLobby.current_game_id
      });
      if (gameError) throw gameError;
      activeGameIdRef.current = nextLobby.current_game_id;
      setCurrentGame(game);
    } else {
      const hadActiveGame = Boolean(activeGameIdRef.current);
      activeGameIdRef.current = null;
      setCurrentGame(null);
      setPendingWildCard(null);
      if (hadActiveGame) await onWalletUpdate?.();
    }
    return nextLobby;
  }, [myId, onWalletUpdate]);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      if (pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      try {
        await refreshLobby();
      } catch (error) {
        if (!cancelled) setNotice(error.message || "Non è stato possibile aggiornare i tavoli UNO.");
      } finally {
        pollInFlightRef.current = false;
        if (!cancelled) setLoading(false);
      }
    };
    poll();
    const timer = window.setInterval(poll, 2800);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [refreshLobby]);

  async function performAction(rpcName, args, options = {}) {
    if (busy) return null;
    setBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc(rpcName, args);
      if (error) throw error;
      if (data?.last_message && ["completed", "cancelled"].includes(data.status)) {
        setNotice(data.last_message);
      }
      await refreshLobby();
      if (options.refreshWallet) await onWalletUpdate?.();
      if (data?.last_message && ["completed", "cancelled"].includes(data.status)) {
        setNotice(data.last_message);
      }
      return data;
    } catch (error) {
      setNotice(error.message || "Non è stato possibile completare l'azione UNO.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function createGame(event) {
    event.preventDefault();
    const amount = Math.floor(Number(stake));
    const seats = selectedMode === "computer" ? 4 : Math.floor(Number(targetPlayers));
    if (!Number.isFinite(amount) || amount < 1) {
      setNotice("La puntata minima è 1 Aura.");
      return;
    }
    if (amount > Number(lobby.wallet_balance || 0)) {
      setNotice("Non hai Aura sufficienti per questa puntata.");
      return;
    }
    if (selectedMode === "multiplayer" && (!Number.isFinite(seats) || seats < 2 || seats > 10)) {
      setNotice("Scegli un tavolo da 2 a 10 Topoloni.");
      return;
    }
    await performAction("create_uno_game", {
      p_stake: amount,
      p_target_players: seats,
      p_mode: selectedMode
    }, { refreshWallet: true });
  }

  async function joinRoom(gameId) {
    await performAction("join_uno_game", { p_game_id: gameId }, { refreshWallet: true });
  }

  async function resignGame() {
    if (!currentGame?.id || currentGame.status !== "active") return;
    const detail = currentGame.mode === "computer"
      ? "La puntata verrà persa e la CPU vincerà il piatto."
      : "La puntata verrà persa e gli avversari rimasti si divideranno il piatto.";
    const confirmed = window.confirm(`Abbandonare la partita? ${detail} Quota persa: ${currentGame.stake} Aura.`);
    if (!confirmed) return;
    await runGameAction("uno_resign", {}, { refreshWallet: true });
  }

  async function runGameAction(rpcName, extra = {}, options = {}) {
    if (!currentGame?.id) return;
    return performAction(rpcName, { p_game_id: currentGame.id, ...extra }, options);
  }

  async function playCard(card, chosenColor = null) {
    const result = await runGameAction("uno_play_card", {
      p_card_id: card.id,
      p_chosen_color: chosenColor,
      p_call_uno: myHand.length === 2 && callUno
    });
    if (result) {
      setPendingWildCard(null);
      setCallUno(false);
    }
  }

  function chooseCard(card) {
    if (!isMyTurn || busy || !isPlayable(card, currentGame, myHand)) return;
    if (card.type === "wild" || card.type === "wild_draw4") {
      setPendingWildCard(card);
      return;
    }
    playCard(card);
  }

  const myHand = currentGame?.my_hand || [];
  const isMyTurn = Boolean(currentGame?.is_my_turn);
  const isCreator = currentGame?.creator_user_id === myId;
  const isRoomFull = currentGame
    && Number(currentGame.player_count) === Number(currentGame.target_players);
  const amountValue = Math.max(0, Math.floor(Number(stake) || 0));
  const previewPot = amountValue * (selectedMode === "computer" ? 4 : Math.max(2, Number(targetPlayers) || 2));
  const wallet = Number(lobby.wallet_balance || 0);
  const playableCount = useMemo(
    () => myHand.filter((card) => isPlayable(card, currentGame, myHand)).length,
    [myHand, currentGame]
  );

  const turnOrder = useMemo(() => {
    const players = [...(currentGame?.players || [])].sort((a, b) => Number(a.seat) - Number(b.seat));
    if (!players.length) return [];
    const currentIndex = Math.max(0, players.findIndex((player) => Number(player.seat) === Number(currentGame?.current_seat)));
    const direction = Number(currentGame?.direction) === -1 ? -1 : 1;
    return players.map((_, offset) => players[(currentIndex + direction * offset + players.length) % players.length]);
  }, [currentGame?.players, currentGame?.current_seat, currentGame?.direction]);

  return (
    <div className="uno-shell">
      <div className="uno-wallet-strip">
        <div><small>IL TUO PORTAFOGLIO</small><strong>{wallet.toLocaleString("it-IT")} Aura</strong></div>
        <div><small>TAVOLI APERTI</small><strong>{lobby.open_games.length}</strong></div>
        <div><small>GIOCATORI</small><strong>2–10</strong></div>
      </div>

      {notice && <div className="uno-notice" role="status">{notice}</div>}

      {loading && !currentGame ? (
        <div className="uno-empty">Caricamento dei tavoli UNO…</div>
      ) : currentGame ? (
        <section className="uno-game-panel">
          <div className="uno-game-heading">
            <div>
              <p className="section-kicker">{currentGame.mode === "computer" ? "SFIDA CONTRO IL COMPUTER" : "TAVOLO MULTIPLAYER"}</p>
              <h3>UNO · La partita</h3>
              <p>Puntata {currentGame.stake} Aura a testa · {currentGame.player_count} partecipanti</p>
            </div>
            <div className="uno-pot">
              <small>PIATTO</small>
              <strong>{Number(currentGame.pot || 0).toLocaleString("it-IT")} Aura</strong>
            </div>
          </div>

          {currentGame.mode === "computer" && (
            <p className="uno-cpu-note">
              La tua puntata è reale. Le tre quote dei CPU sono virtuali e completano il piatto da quattro quote.
            </p>
          )}

          {currentGame.status === "open" ? (
            <div className="uno-phase-card">
              <p className="section-kicker">SALA IN ATTESA</p>
              <h4>{isRoomFull ? "Tavolo completo" : "Aspettiamo gli altri Topoloni"}</h4>
              <p>{currentGame.player_count}/{currentGame.target_players} partecipanti. Tutti versano {currentGame.stake} Aura prima dell'inizio.</p>
              <div className="uno-roster compact">
                {currentGame.players.map((player) => (
                  <div className="uno-player" key={player.player_id}>
                    <strong>{player.username}{player.user_id === myId ? " · Tu" : ""}</strong>
                    <span>Posto {player.seat}</span>
                  </div>
                ))}
              </div>
              {isCreator && (
                <div className="uno-actions">
                  <button type="button" className="primary" disabled={busy || !isRoomFull} onClick={() => runGameAction("start_uno_game")}>
                    {busy ? "Avvio…" : "Avvia la partita"}
                  </button>
                  <button type="button" className="ghost" disabled={busy} onClick={() => runGameAction("cancel_uno_game")}>
                    Annulla e rimborsa tutti
                  </button>
                </div>
              )}
            </div>
          ) : currentGame.status === "active" ? (
            <>
              {currentGame.status === "active" && (
                <div className="uno-cpu-note">
                  <strong>Vuoi terminare prima?</strong>
                  <button type="button" className="ghost" disabled={busy} onClick={resignGame}>Abbandona e perdi la puntata ({currentGame.stake} Aura)</button>
                </div>
              )}
              <section className="uno-tabletop" aria-label="Tavolo della partita UNO">
                <div className="uno-turn-order-panel">
                  <div className="uno-tabletop-heading">
                    <div>
                      <p className="section-kicker">GIRO DEI TURNI</p>
                      <strong>{currentGame.direction === 1 ? "Senso orario" : "Senso antiorario"} <span aria-hidden="true">{currentGame.direction === 1 ? "↻" : "↺"}</span></strong>
                    </div>
                    <span className="uno-round-number">TURNO {currentGame.turn_number}</span>
                  </div>
                  <div className="uno-turn-order-track" aria-label="Ordine dei turni, a partire dal giocatore attuale">
                    {turnOrder.map((player, index) => (
                      <div className="uno-turn-step" key={player.player_id}>
                        <div className={"uno-turn-player" + (index === 0 ? " current" : "") + (player.user_id === myId ? " mine" : "")}>
                          <span className="uno-turn-index">{index + 1}</span>
                          <span className="uno-turn-avatar">{player.is_bot ? "CPU" : (player.username || "T").slice(0, 1).toUpperCase()}</span>
                          <span className="uno-turn-player-copy">
                            <strong>{player.username}{player.user_id === myId ? " · Tu" : ""}</strong>
                            <small>{player.card_count} carte</small>
                          </span>
                          {index < 2 && <span className={"uno-turn-status" + (index === 0 ? " now" : "")}>{index === 0 ? "ORA" : "DOPO"}</span>}
                          {player.uno_called && player.card_count === 1 && <span className="uno-turn-uno">UNO!</span>}
                        </div>
                        {index < turnOrder.length - 1 && <span className="uno-turn-arrow" aria-hidden="true">→</span>}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="uno-board-felt">
                  <div className="uno-board-felt-heading">
                    <span>AREA DI GIOCO</span>
                    <span>{currentGame.draw_pile_count} carte nel mazzo</span>
                  </div>
                  <div className="uno-center">
                    <div className="uno-pile-slot">
                      <span className="uno-pile-label">PESCA</span>
                      <div className="uno-draw-pile" aria-label="Mazzo da cui pescare">
                        <span>UNO</span>
                        <small>MAZZO</small>
                      </div>
                      <small className="uno-pile-count">{currentGame.draw_pile_count} carte</small>
                    </div>
                    <div className="uno-pile-slot uno-discard-slot">
                      <span className="uno-pile-label">SCARTO</span>
                      <div className={"uno-card uno-card-top uno-" + (currentGame.top_card?.color || "wild")}>
                        <small>{currentGame.top_card?.color ? currentGame.top_card.color.toUpperCase() : "JOLLY"}</small>
                        <strong>{cardLabel(currentGame.top_card)}</strong>
                        <small>{cardLabel(currentGame.top_card)}</small>
                      </div>
                      <small className="uno-pile-count">Carta in gioco</small>
                    </div>
                  </div>
                  <div className="uno-board-footer">
                    <div className="uno-active-color">
                      <span className={"uno-color-dot " + currentGame.current_color} />
                      Colore attivo: <strong>{UNO_COLORS.find((color) => color.id === currentGame.current_color)?.label || currentGame.current_color}</strong>
                    </div>
                    <span className="uno-board-direction">{currentGame.direction === 1 ? "↻ Giro orario" : "↺ Giro antiorario"}</span>
                  </div>
                </div>

                <div className={"uno-turn-banner" + (isMyTurn ? " is-mine" : "")}>
                  <small>{isMyTurn ? "È IL TUO TURNO" : "TURNO IN CORSO"}</small>
                  <strong>{isMyTurn
                    ? currentGame.phase === "drawn" ? "Hai pescato una carta" : "Tocca a te giocare"
                    : "Tocca a " + currentGame.current_turn_name}</strong>
                  <span>{isMyTurn
                    ? currentGame.phase === "drawn" ? "Gioca la carta appena pescata oppure passa il turno." : "Scegli una carta valida dalla tua mano oppure pesca."
                    : "Puoi seguire il giro qui sopra. Le tue carte restano visibili, ma inattive fino al tuo turno."}</span>
                </div>

                <section className={"uno-hand-zone" + (isMyTurn ? " active" : " waiting")}>
                  <div className="uno-hand-heading">
                    <div>
                      <p className="section-kicker">LA TUA MANO</p>
                      <h4>{myHand.length} carte <span>·</span> {playableCount} giocabili</h4>
                    </div>
                    <div className="uno-hand-side-info">
                      <span className={"uno-hand-turn-state" + (isMyTurn ? " active" : "")}>{isMyTurn ? "IL TUO TURNO" : "IN ATTESA"}</span>
                      {myHand.length === 2 && isMyTurn && (
                        <label className="uno-call-label">
                          <input type="checkbox" checked={callUno} onChange={(event) => setCallUno(event.target.checked)} disabled={busy} />
                          <span>Dichiaro UNO!</span>
                        </label>
                      )}
                    </div>
                  </div>

                  {myHand.length > 0 ? (
                    <div className="uno-hand">
                      {myHand.map((card) => {
                        const playable = isPlayable(card, currentGame, myHand);
                        const isDrawn = card.id === currentGame.drawn_card_id;
                        return (
                          <button
                            type="button"
                            key={card.id}
                            className={"uno-card uno-hand-card uno-" + (card.color || "wild") + (playable ? " playable" : " unplayable") + (isDrawn ? " just-drawn" : "")}
                            disabled={busy || !isMyTurn || !playable}
                            onClick={() => chooseCard(card)}
                            aria-label={cardName(card)}
                            title={cardName(card)}
                          >
                            <small>{card.color ? card.color.toUpperCase() : "JOLLY"}</small>
                            <strong>{cardLabel(card)}</strong>
                            <small>{cardLabel(card)}</small>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="uno-no-hand">La tua mano è vuota.</p>
                  )}

                  {isMyTurn && pendingWildCard && (
                    <div className="uno-color-picker">
                      <strong>Scegli il colore da giocare</strong>
                      <div>
                        {UNO_COLORS.map((color) => (
                          <button
                            key={color.id}
                            type="button"
                            className={"uno-color-choice " + color.id}
                            disabled={busy}
                            onClick={() => playCard(pendingWildCard, color.id)}
                          >
                            {color.label}
                          </button>
                        ))}
                      </div>
                      <button type="button" className="ghost" disabled={busy} onClick={() => setPendingWildCard(null)}>Annulla scelta</button>
                    </div>
                  )}

                  <div className="uno-hand-controls">
                    {isMyTurn && !pendingWildCard && currentGame.phase === "play" && (
                      <button type="button" className="primary" disabled={busy} onClick={() => runGameAction("uno_draw_card")}>
                        {busy ? "Pesca…" : "Pesca una carta"}
                      </button>
                    )}
                    {isMyTurn && !pendingWildCard && currentGame.phase === "drawn" && (
                      <button type="button" className="primary" disabled={busy} onClick={() => runGameAction("uno_pass_turn")}>
                        {busy ? "Passaggio…" : "Passa il turno"}
                      </button>
                    )}
                    {!isMyTurn && <small>Il tavolo si aggiorna automaticamente: il tuo turno arriverà seguendo l'ordine indicato sopra.</small>}
                  </div>
                </section>

                {currentGame.last_message && <p className="uno-last-message">{currentGame.last_message}</p>}
              </section>
            </>
          ) : (
            <div className="uno-phase-card">
              <p className="section-kicker">PARTITA CONCLUSA</p>
              <h4>{currentGame.winner_name ? "Vince " + currentGame.winner_name : "Partita terminata"}</h4>
              <p>{currentGame.last_message}</p>
            </div>
          )}

          <button type="button" className="uno-back-button" disabled={busy} onClick={() => refreshLobby()}>
            Aggiorna partita
          </button>
        </section>
      ) : (
        <>
          <div className="uno-mode-grid">
            <button type="button" className={"uno-mode-card" + (selectedMode === "multiplayer" ? " selected" : "")} onClick={() => setSelectedMode("multiplayer")}>
              <span>♣</span>
              <strong>Gioca con i Topoloni</strong>
              <small>Apri un tavolo privato o unisciti a una partita. Da 2 a 10 partecipanti, tutti versano la puntata.</small>
            </button>
            <button type="button" className={"uno-mode-card" + (selectedMode === "computer" ? " selected" : "")} onClick={() => setSelectedMode("computer")}>
              <span>🤖</span>
              <strong>Sfida il Computer</strong>
              <small>Tu contro tre CPU con strategie diverse. La partita parte subito e il piatto vale quattro quote.</small>
            </button>
          </div>

          <form className="uno-create-panel" onSubmit={createGame}>
            <div>
              <p className="section-kicker">{selectedMode === "computer" ? "NUOVA SFIDA CPU" : "NUOVO TAVOLO MULTIPLAYER"}</p>
              <h3>{selectedMode === "computer" ? "Affronta i tre computer" : "Crea un tavolo UNO"}</h3>
              <p>
                {selectedMode === "computer"
                  ? "I tre avversari CPU giocano automaticamente: devi liberarti delle carte prima di loro."
                  : "Scegli quanti partecipanti vuoi al tavolo. Gli altri Topoloni potranno unirsi dalla lobby e versare la stessa puntata."}
              </p>
            </div>

            <div className="uno-create-fields">
              <label>Puntata per giocatore · Aura
                <input type="number" min="1" max={Math.max(1, wallet)} step="1" value={stake} onChange={(event) => setStake(event.target.value)} disabled={busy} required />
              </label>
              {selectedMode === "multiplayer" ? (
                <label>Numero totale di partecipanti
                  <select value={targetPlayers} onChange={(event) => setTargetPlayers(event.target.value)} disabled={busy}>
                    {Array.from({ length: 9 }, (_, index) => index + 2).map((count) => (
                      <option key={count} value={count}>{count} giocatori</option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>Partecipanti
                  <input value="4 · Tu + 3 CPU" readOnly disabled />
                </label>
              )}
            </div>

            <p className="uno-stake-preview">Piatto: {previewPot.toLocaleString("it-IT")} Aura</p>
            {selectedMode === "computer" && (
              <small className="uno-cpu-note">
                La tua Aura addebitata è {amountValue}. Le tre quote CPU sono virtuali: se vinci, il sistema accredita l'intero piatto da quattro quote; se vince il computer, perdi la tua puntata.
              </small>
            )}
            <button type="submit" className="primary" disabled={busy || amountValue < 1 || amountValue > wallet}>
              {busy ? "Preparazione…" : selectedMode === "computer" ? "Punta e inizia contro il Computer" : "Crea il tavolo e versa la puntata"}
            </button>
            {amountValue > wallet && <small className="uno-warning">Non hai Aura sufficienti per questa puntata.</small>}
          </form>

          <section className="uno-open-section">
            <div className="uno-section-heading">
              <div><p className="section-kicker">LOBBY MULTIPLAYER</p><h3>Tavoli aperti</h3></div>
              <span>{lobby.open_games.length}</span>
            </div>
            {lobby.open_games.length === 0 ? (
              <p className="uno-empty">Non ci sono tavoli aperti. Crea il primo e invita gli altri Topoloni!</p>
            ) : (
              <div className="uno-room-list">
                {lobby.open_games.map((room) => {
                  const isFull = Number(room.player_count) >= Number(room.target_players);
                  return (
                    <article className="uno-room-card" key={room.id}>
                      <div>
                        <strong>{room.creator_name} · UNO</strong>
                        <p>{room.player_count}/{room.target_players} giocatori · {room.stake} Aura a testa · Piatto {room.pot} Aura</p>
                        <small>{(room.players || []).join(" · ")}</small>
                      </div>
                      <button type="button" className="primary" disabled={busy || isFull || room.creator_user_id === myId || wallet < Number(room.stake)} onClick={() => joinRoom(room.id)}>
                        {room.creator_user_id === myId ? "Tuo tavolo" : isFull ? "Completo" : wallet < Number(room.stake) ? "Aura insufficienti" : "Entra e versa"}
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {lobby.recent_games.length > 0 && (
        <section className="uno-open-section">
          <div className="uno-section-heading">
            <div><p className="section-kicker">ARCHIVIO UNO</p><h3>Le tue ultime partite</h3></div>
          </div>
          <div className="uno-room-list">
            {lobby.recent_games.slice(0, 8).map((game) => (
              <article className="uno-room-card" key={game.id}>
                <div>
                  <strong>{game.status === "completed" ? "Vince " + (game.winner_name || "un Topolone") : "Sala annullata"}</strong>
                  <p>{game.mode === "computer" ? "Contro il Computer" : game.target_players + " giocatori"} · Puntata {game.stake} Aura · Piatto {game.pot} Aura</p>
                  <small>{game.last_message}</small>
                </div>
                <span className={"uno-status " + game.status}>{game.status === "completed" ? "Conclusa" : "Rimborsata"}</span>
              </article>
            ))}
          </div>
        </section>
      )}

      <details className="uno-rules">
        <summary>Regole rapide di UNO</summary>
        <ol>
          <li>Ogni partecipante riceve sette carte. Puoi giocare una carta dello stesso colore, numero o simbolo della carta scoperta, oppure un Jolly.</li>
          <li>Salta turno, Inverti giro e +2 modificano il turno. Il Jolly sceglie il colore; il Jolly +4 fa pescare quattro carte e saltare il turno successivo.</li>
          <li>Quando peschi, puoi giocare soltanto la carta appena pescata oppure passare. Non è consentito accumulare i +2 o i +4.</li>
          <li>Quando resti con una carta devi dichiarare UNO durante la giocata: dimenticandolo, peschi due carte di penalità.</li>
          <li>Vince chi resta senza carte per primo e incassa l'intero piatto. Le carte degli avversari sono sempre private.</li>
        </ol>
      </details>
    </div>
  );
}
