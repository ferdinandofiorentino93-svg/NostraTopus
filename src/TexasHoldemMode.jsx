import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import "./texas-holdem.css";

const emptyLobby = {
  open_games: [],
  recent_games: [],
  current_game_id: null,
  wallet_balance: 0
};

const formatAura = (value) => Number(value || 0).toLocaleString("it-IT");
const streetLabel = (street) => ({
  preflop: "Pre-flop",
  flop: "Flop",
  turn: "Turn",
  river: "River",
  showdown: "Showdown"
})[street] || "Tavolo in attesa";

const actionLabel = (action) => ({
  small_blind: "Piccolo buio",
  big_blind: "Grande buio",
  fold: "Passa",
  check: "Check",
  call: "Call",
  raise: "Rilancio",
  all_in: "All-in"
})[action] || action;

function PlayingCard({ card, hidden = false, compact = false }) {
  if (hidden || !card) {
    return <span className={"poker-card poker-card-back" + (compact ? " compact" : "")} aria-label="Carta coperta"><i>♠</i></span>;
  }
  const red = card.suit === "hearts" || card.suit === "diamonds";
  const suit = ({ hearts: "♥", diamonds: "♦", clubs: "♣", spades: "♠" })[card.suit] || "◆";
  return (
    <span className={"poker-card" + (red ? " red" : "") + (compact ? " compact" : "")} aria-label={card.label}>
      <strong>{card.code?.slice(0, -1) || card.rank}</strong>
      <b>{suit}</b>
      <small>{suit}</small>
    </span>
  );
}

export default function TexasHoldemMode({ session, onWalletUpdate }) {
  const myId = session?.user?.id;
  const [lobby, setLobby] = useState(emptyLobby);
  const [currentGame, setCurrentGame] = useState(null);
  const [selectedMode, setSelectedMode] = useState("multiplayer");
  const [stake, setStake] = useState("50");
  const [targetPlayers, setTargetPlayers] = useState("4");
  const [raiseTo, setRaiseTo] = useState("4");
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

  const refreshLobby = useCallback(async (allowAutomation = false) => {
    if (!myId) return null;
    const { data, error } = await supabase.rpc("get_poker_lobby");
    if (error) throw error;
    const nextLobby = { ...emptyLobby, ...(data || {}) };
    setLobby(nextLobby);

    const targetGameId = nextLobby.current_game_id || activeGameIdRef.current;
    if (targetGameId) {
      const { data: fetchedGame, error: gameError } = await supabase.rpc("get_poker_game_state", {
        p_game_id: targetGameId
      });
      if (gameError) throw gameError;

      let game = fetchedGame;
      if (allowAutomation && game.status === "active" && (game.current_player_is_bot || game.runout_pending)) {
        const { data: advancedGame, error: advanceError } = await supabase.rpc("poker_advance_round", {
          p_game_id: game.id
        });
        if (advanceError) throw advanceError;
        if (advancedGame) game = advancedGame;
      }

      setGameSnapshot(game);
      if (["open", "active"].includes(game.status)) {
        activeGameIdRef.current = game.id;
        walletRefreshForGameRef.current = game.id;
      } else {
        activeGameIdRef.current = null;
        if (walletRefreshForGameRef.current === game.id) {
          walletRefreshForGameRef.current = null;
          await onWalletUpdate?.();
        }
      }
    } else if (!currentGameRef.current || !["completed", "cancelled"].includes(currentGameRef.current.status)) {
      setGameSnapshot(null);
    }
    return nextLobby;
  }, [myId, onWalletUpdate, setGameSnapshot]);

  useEffect(() => {
    let cancelled = false;
    let timer = null;
    const poll = async () => {
      if (pollInFlightRef.current) {
        if (!cancelled) {
          timer = window.setTimeout(poll, currentGameRef.current?.status === "active" ? 1200 : 2800);
        }
        return;
      }
      pollInFlightRef.current = true;
      try {
        await refreshLobby(true);
      } catch (error) {
        if (!cancelled) setNotice(error.message || "Non è stato possibile aggiornare i tavoli di Poker.");
      } finally {
        pollInFlightRef.current = false;
        if (!cancelled) {
          setLoading(false);
          timer = window.setTimeout(poll, currentGameRef.current?.status === "active" ? 1200 : 2800);
        }
      }
    };
    poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [refreshLobby]);

  useEffect(() => {
    if (!currentGame || currentGame.status !== "active") return;
    const minTarget = Number(currentGame.current_bet || 0) + Number(currentGame.min_raise || 1);
    const maxTarget = Number(currentGame.my_street_commitment || 0) + Number(currentGame.my_stack || 0);
    setRaiseTo(String(Math.max(minTarget, Math.min(maxTarget, minTarget))));
  }, [
    currentGame?.id,
    currentGame?.street,
    currentGame?.current_bet,
    currentGame?.min_raise,
    currentGame?.my_street_commitment,
    currentGame?.my_stack
  ]);

  async function performAction(rpcName, args = {}, options = {}) {
    if (busy) return null;
    setBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc(rpcName, args);
      if (error) throw error;
      if (data?.id) setGameSnapshot(data);
      if (options.refreshWallet) await onWalletUpdate?.();
      await refreshLobby();
      if (data?.last_message && ["completed", "cancelled"].includes(data.status)) {
        setNotice(data.last_message);
      }
      return data;
    } catch (error) {
      setNotice(error.message || "Non è stato possibile completare l'azione al tavolo.");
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
      setNotice("Il buy-in minimo è 1 Aura.");
      return;
    }
    if (amount > Number(lobby.wallet_balance || 0)) {
      setNotice("Non hai Aura sufficienti per questo buy-in.");
      return;
    }
    if (selectedMode === "multiplayer" && (!Number.isFinite(seats) || seats < 2 || seats > 6)) {
      setNotice("Scegli un tavolo da 2 a 6 giocatori.");
      return;
    }
    const game = await performAction("create_poker_game", {
      p_stake: amount,
      p_target_players: seats,
      p_mode: selectedMode
    }, { refreshWallet: true });
    if (game?.id) {
      activeGameIdRef.current = game.id;
      walletRefreshForGameRef.current = game.id;
      setNotice(game.status === "active"
        ? "Carte distribuite. Il tavolo è pronto: buon gioco!"
        : "Tavolo creato. Gli altri Topoloni possono unirsi dalla lobby.");
    }
  }

  async function joinRoom(gameId) {
    const game = await performAction("join_poker_game", { p_game_id: gameId }, { refreshWallet: true });
    if (game?.id) {
      activeGameIdRef.current = game.id;
      walletRefreshForGameRef.current = game.id;
    }
  }

  async function startGame() {
    if (!currentGame?.id) return;
    const game = await performAction("start_poker_game", { p_game_id: currentGame.id });
    if (game?.id) activeGameIdRef.current = game.id;
  }

  async function cancelGame() {
    if (!currentGame?.id) return;
    if (currentGame.status === "active") {
      const detail = currentGame.mode === "computer"
        ? "La CPU vincerà il piatto."
        : "Gli avversari ancora in gara si divideranno il piatto.";
      const confirmed = window.confirm(
        `Abbandonare la sfida? Perderai definitivamente il buy-in di ${formatAura(currentGame.stake)} Aura. ${detail}`
      );
      if (!confirmed) return;
      const game = await performAction("poker_resign", { p_game_id: currentGame.id });
      if (game?.id) {
        setGameSnapshot(game);
        activeGameIdRef.current = null;
      }
      await onWalletUpdate?.();
      return;
    }
    const game = await performAction("cancel_poker_game", { p_game_id: currentGame.id });
    if (game?.id) {
      setGameSnapshot(game);
      activeGameIdRef.current = null;
    }
  }

  async function playerAction(action, amount = null) {
    if (!currentGame?.id) return;
    await performAction("poker_player_action", {
      p_game_id: currentGame.id,
      p_action: action,
      p_amount: amount
    });
  }

  const wallet = Number(lobby.wallet_balance || 0);
  const amountValue = Math.max(0, Math.floor(Number(stake) || 0));
  const seats = selectedMode === "computer" ? 4 : Math.max(2, Number(targetPlayers) || 2);
  const previewPot = amountValue * seats;
  const isCreator = currentGame?.creator_user_id === myId;
  const isMyTurn = Boolean(currentGame?.is_my_turn);
  const isRoomFull = currentGame && Number(currentGame.player_count) === Number(currentGame.target_players);
  const myStack = Number(currentGame?.my_stack || 0);
  const callAmount = Number(currentGame?.call_amount || 0);
  const streetCommitment = Number(currentGame?.my_street_commitment || 0);
  const minRaiseTo = Number(currentGame?.current_bet || 0) + Number(currentGame?.min_raise || 1);
  const maxRaiseTo = streetCommitment + myStack;
  const parsedRaiseTo = Math.floor(Number(raiseTo) || 0);
  const canRaiseTo = Boolean(currentGame?.my_can_raise)
    && maxRaiseTo >= minRaiseTo
    && parsedRaiseTo >= minRaiseTo
    && parsedRaiseTo <= maxRaiseTo;
  const myPlayer = currentGame?.players?.find((player) => player.user_id === myId) || null;

  const tablePlayers = useMemo(() => {
    const players = [...(currentGame?.players || [])].sort((a, b) => Number(a.seat) - Number(b.seat));
    if (!players.length) return [];
    const myIndex = players.findIndex((player) => player.user_id === myId);
    const rotated = myIndex > 0
      ? [...players.slice(myIndex), ...players.slice(0, myIndex)]
      : players;
    return rotated.map((player, index) => {
      const angle = (90 + (index * 360) / rotated.length) * Math.PI / 180;
      return {
        ...player,
        seatStyle: {
          left: `${50 + Math.cos(angle) * 36}%`,
          top: `${50 + Math.sin(angle) * 34}%`
        }
      };
    });
  }, [currentGame?.players, myId]);

  const recentActions = useMemo(
    () => [...(currentGame?.action_log || [])].slice(-8).reverse(),
    [currentGame?.action_log]
  );

  const handHistory = Array.isArray(currentGame?.hand_history) ? currentGame.hand_history : [];
  const recentHands = [...handHistory].slice(-6).reverse();
  const latestHand = recentHands[0] || null;
  const showTable = Boolean(currentGame && ["open", "active", "completed", "cancelled"].includes(currentGame.status));

  return (
    <div className="poker-shell">
      <div className="poker-wallet-strip">
        <div><small>IL TUO PORTAFOGLIO</small><strong>{formatAura(wallet)} Aura</strong></div>
        <div><small>TAVOLI APERTI</small><strong>{lobby.open_games.length}</strong></div>
        <div><small>POSTI PER TAVOLO</small><strong>2–6</strong></div>
      </div>

      {notice && <div className="poker-notice" role="status">{notice}</div>}

      {loading && !currentGame ? (
        <div className="poker-empty">Preparazione dei tavoli Texas Hold’em…</div>
      ) : showTable ? (
        <section className="poker-game-panel">
          <div className="poker-game-heading">
            <div>
              <p className="section-kicker">{currentGame.mode === "computer" ? "SFIDA CONTRO IL COMPUTER" : "TAVOLO MULTIPLAYER"}</p>
              <h3>Texas Hold’em</h3>
              <p>{currentGame.player_count}/{currentGame.target_players} partecipanti · Buy-in {formatAura(currentGame.stake)} Aura a testa · {currentGame.status === "active" ? "Torneo in corso" : "Tavolo in attesa"}</p>
            </div>
            <div className="poker-pot-box">
              <small>PIATTO ATTUALE</small>
              <strong>{formatAura(currentGame.pot)} <small>Aura</small></strong>
            </div>
          </div>

          <div className="poker-game-status-row">
            <span className={"poker-street-badge " + currentGame.street}>{streetLabel(currentGame.street)}</span>
            {currentGame.status === "open" ? (
              <span className="poker-waiting-status">In attesa dei giocatori</span>
            ) : (
              <>
                <span className="poker-hand-counter">MANO #{currentGame.hand_number || 1}</span>
                <span>Bui: <strong>{formatAura(currentGame.small_blind)} / {formatAura(currentGame.big_blind)} Aura</strong></span>
                {currentGame.mode === "computer" && (
                  <span className="poker-blind-progression">Bui in aumento ogni 4 mani</span>
                )}
                <span>Puntata del giro: <strong>{formatAura(currentGame.current_bet)} Aura</strong></span>
                <span>Da pareggiare per te: <strong>{formatAura(callAmount)} Aura</strong></span>
                <span>In gara: <strong>{currentGame.remaining_players ?? currentGame.player_count}</strong></span>
              </>
            )}
          </div>
          {currentGame.status === "active" && !currentGame.my_eliminated && (
            <div className="poker-quit-banner">
              <div>
                <strong>Vuoi interrompere la sfida?</strong>
                <p>Puoi abbandonare in qualsiasi momento: perderai il buy-in originale di {formatAura(currentGame.stake)} Aura. {currentGame.mode === "computer" ? "La CPU vincerà il piatto." : "Gli avversari ancora in gara si divideranno il piatto."}</p>
              </div>
              <button type="button" disabled={busy} onClick={cancelGame}>
                {busy ? "Chiusura…" : "Abbandona e perdi il buy-in"}
              </button>
            </div>
          )}
          {currentGame.status === "active" && (
            <div className="poker-round-track" aria-label="Fasi della mano">
              {[
                { id: "preflop", label: "Pre-flop", detail: "2 carte" },
                { id: "flop", label: "Flop", detail: "3 carte" },
                { id: "turn", label: "Turn", detail: "4 carte" },
                { id: "river", label: "River", detail: "5 carte" }
              ].map((stage, index) => {
                const stageIndex = ({ preflop: 0, flop: 1, turn: 2, river: 3, showdown: 4 })[currentGame.street] ?? 0;
                return (
                  <div key={stage.id} className={"poker-round-step" + (index === stageIndex ? " current" : index < stageIndex ? " complete" : "")}>
                    <span>{index < stageIndex ? "✓" : index + 1}</span>
                    <strong>{stage.label}</strong>
                    <small>{stage.detail}</small>
                  </div>
                );
              })}
            </div>
          )}

          {latestHand && (
            <section className="poker-hand-result">
              <div className="poker-hand-result-heading">
                <div>
                  <p className="section-kicker">ULTIMA MANO COMPLETATA</p>
                  <h4>Mano #{latestHand.hand_number}</h4>
                </div>
                <strong>Piatto: {formatAura(latestHand.pot_total)} Aura</strong>
              </div>
              <div className="poker-hand-layers">
                {(latestHand.layers || []).map((layer, index) => (
                  <div className="poker-hand-layer" key={index}>
                    <span>{layer.kind}</span>
                    <strong>{layer.summary} · {formatAura(layer.amount)} Aura</strong>
                  </div>
                ))}
              </div>
              <details className="poker-hand-stacks" open>
                <summary>Esito e fiches di ogni giocatore</summary>
                <div className="poker-hand-player-list">
                  {(latestHand.players || []).map((player) => (
                    <article className={"poker-hand-player" + (player.eliminated ? " eliminated" : "")} key={player.seat}>
                      <div>
                        <strong>{player.username}</strong>
                        <small>{player.folded ? "Ha passato" : player.best_hand || (player.eliminated ? "Eliminato" : "Mano non vincente")}</small>
                      </div>
                      <span>Stack {formatAura(player.starting_stack)} → {formatAura(player.ending_stack)}</span>
                      <span>Puntato {formatAura(player.contribution)}</span>
                      <b>{Number(player.payout || 0) > 0
                        ? `Incassato / restituito: ${formatAura(player.payout)}`
                        : player.eliminated ? "Eliminato · 0 fiches" : "Nessun incasso"}</b>
                    </article>
                  ))}
                </div>
              </details>
              {recentHands.length > 1 && (
                <details className="poker-previous-hands">
                  <summary>Storico delle ultime {recentHands.length} mani</summary>
                  <div>
                    {recentHands.slice(1).map((hand) => (
                      <article key={hand.hand_number}>
                        <strong>Mano #{hand.hand_number}</strong>
                        <span>{(hand.layers || []).map((layer) => `${layer.kind}: ${layer.summary} (${formatAura(layer.amount)})`).join(" · ")}</span>
                      </article>
                    ))}
                  </div>
                </details>
              )}
            </section>
          )}

          <div className={"poker-table-stage" + (currentGame.status === "open" ? " waiting" : "")}>
            <div className="poker-felt-table">
              <div className="poker-table-center">
                {currentGame.status === "open" ? (
                  <>
                    <span className="poker-center-kicker">TAVOLO IN ATTESA</span>
                    <strong>{currentGame.player_count}/{currentGame.target_players}</strong>
                    <span className="poker-center-caption">giocatori seduti</span>
                    <span className="poker-center-pot">Buy-in {formatAura(currentGame.stake)} Aura</span>
                  </>
                ) : (
                  <>
                    <span className="poker-center-kicker">{streetLabel(currentGame.street).toUpperCase()}</span>
                    <div className="poker-community-cards" aria-label="Carte comuni">
                      {Array.from({ length: 5 }, (_, index) => (
                        <PlayingCard key={index} card={currentGame.board?.[index]} compact />
                      ))}
                    </div>
                    <div className="poker-center-pot"><small>PIATTO</small><strong>{formatAura(currentGame.pot)} Aura</strong></div>
                    <span className="poker-center-caption">
                      Puntata corrente: {formatAura(currentGame.current_bet)} Aura
                    </span>
                  </>
                )}
              </div>
            </div>

            {tablePlayers.map((player) => {
              const isMe = player.user_id === myId;
              const isCurrent = currentGame.status === "active" && Number(player.seat) === Number(currentGame.current_seat);
              const isDealer = Number(player.seat) === Number(currentGame.dealer_seat);
              const playerCards = Array.isArray(player.hole_cards) ? player.hole_cards : [];
              const status = Number(player.chips || 0) <= 0 ? "ELIMINATO" : player.folded ? "HA PASSATO" : player.all_in ? "ALL-IN" : isCurrent ? "STA GIOCANDO" : player.is_bot ? "CPU" : "AL TAVOLO";
              return (
                <article
                  className={"poker-seat" + (isMe ? " is-me" : "") + (isCurrent ? " is-current" : "") + (player.folded ? " is-folded" : "") + (player.all_in ? " is-all-in" : "")}
                  key={player.player_id}
                  style={player.seatStyle}
                >
                  <div className="poker-seat-head">
                    <span className="poker-seat-avatar">{player.is_bot ? "🤖" : (player.username || "?").slice(0, 1).toUpperCase()}</span>
                    <span className="poker-seat-name">{player.username}{isMe ? " · TU" : ""}</span>
                  </div>
                  <span className={"poker-seat-state" + (isCurrent ? " active" : "")}>{status}{isDealer ? " · DEALER" : ""}</span>
                  <div className="poker-seat-stats">
                    <span><small>STACK</small><strong>{formatAura(player.chips)}</strong></span>
                    <span><small>IN MANO</small><strong>{formatAura(player.hand_commitment)}</strong></span>
                    <span><small>IN QUESTO GIRO</small><strong>{formatAura(player.street_commitment)}</strong></span>
                  </div>
                  <div className="poker-seat-cards">
                    {playerCards.length > 0
                      ? playerCards.map((card, index) => <PlayingCard key={index} card={card} compact />)
                      : currentGame.status === "active" && !player.folded
                        ? <><PlayingCard hidden compact /><PlayingCard hidden compact /></>
                        : <small>{player.folded ? "Fuori dalla mano" : "Carte non distribuite"}</small>}
                  </div>
                </article>
              );
            })}
          </div>

          {currentGame.status === "active" && Array.isArray(myPlayer?.hole_cards) && myPlayer.hole_cards.length === 2 && (
            <div className="poker-my-hand-panel">
              <div>
                <p className="section-kicker">LE TUE CARTE PRIVATE</p>
                <strong>La tua mano</strong>
                <small>Gli avversari non possono vedere queste carte.</small>
              </div>
              <div className="poker-my-hand-cards">
                {myPlayer.hole_cards.map((card, index) => <PlayingCard key={index} card={card} />)}
              </div>
            </div>
          )}

          {currentGame.status === "open" && (
            <div className="poker-waiting-panel">
              <div>
                <strong>Posti occupati: {currentGame.player_count}/{currentGame.target_players}</strong>
                <p>{(currentGame.players || []).map((player) => player.username).join(" · ")}</p>
              </div>
              {isCreator && (
                <div className="poker-table-actions">
                  <button type="button" className="primary" onClick={startGame} disabled={busy || !isRoomFull}>
                    {busy ? "Avvio…" : isRoomFull ? "Distribuisci le carte" : "In attesa dei partecipanti"}
                  </button>
                  <button type="button" className="poker-secondary-button" onClick={cancelGame} disabled={busy}>Annulla tavolo e rimborsa</button>
                </div>
              )}
              {!isCreator && <small>Il tavolo partirà quando il creatore avrà avviato la partita.</small>}
            </div>
          )}

          {currentGame.status === "active" && currentGame.my_eliminated && (
            <div className="poker-eliminated-notice" role="status">
              <strong>SEI ELIMINATO · 0 FICHES</strong>
              <span>Non ricevi nuove fiches e non rientri nelle mani successive. Il torneo prosegue senza di te fino alla vittoria finale.</span>
            </div>
          )}

          {currentGame.status === "active" && (
            <>
              <div className="poker-key-stats">
                <div><small>IL TUO STACK</small><strong>{formatAura(myStack)} Aura</strong></div>
                <div><small>GIÀ MESSO NELLA MANO</small><strong>{formatAura(myPlayer?.hand_commitment)} Aura</strong></div>
                <div><small>DA PAREGGIARE</small><strong>{formatAura(callAmount)} Aura</strong></div>
              </div>

              <section className="poker-action-panel">
                <div className="poker-action-heading">
                  <div>
                    <p className="section-kicker">LE TUE MOSSE</p>
                    <h4>{isMyTurn ? "Tocca a te" : `Tocca a ${currentGame.current_player_name || "un altro giocatore"}`}</h4>
                  </div>
                  <span className={"poker-turn-indicator" + (isMyTurn ? " yours" : "")}>{isMyTurn ? "IL TUO TURNO" : "IN ATTESA"}</span>
                </div>
                {isMyTurn ? (
                  <>
                    <div className="poker-primary-actions">
                      <button type="button" className="poker-fold-button" disabled={busy} onClick={() => playerAction("fold")}>Passa</button>
                      {callAmount === 0 ? (
                        <button type="button" className="primary" disabled={busy} onClick={() => playerAction("check")}>Check</button>
                      ) : (
                        <button type="button" className="primary" disabled={busy || myStack <= 0} onClick={() => playerAction("call")}>
                          {myStack < callAmount ? `All-in · chiama ${formatAura(myStack)} Aura` : `Chiama ${formatAura(callAmount)} Aura`}
                        </button>
                      )}
                      {currentGame.my_can_raise && myStack > 0 && maxRaiseTo > currentGame.current_bet && (
                        <button type="button" className="poker-allin-button" disabled={busy} onClick={() => playerAction("all_in")}>
                          ALL-IN · {formatAura(myStack)} Aura
                        </button>
                      )}
                    </div>
                    <div className="poker-raise-row">
                      <label>
                        Rilancio · puntata totale nel giro
                        <input
                          type="number"
                          min={minRaiseTo}
                          max={maxRaiseTo}
                          step="1"
                          value={raiseTo}
                          onChange={(event) => setRaiseTo(event.target.value)}
                          disabled={busy || !currentGame.my_can_raise || maxRaiseTo < minRaiseTo}
                        />
                      </label>
                      <div className="poker-raise-explainer">
                        <small>MINIMO {formatAura(minRaiseTo)} · MASSIMO {formatAura(maxRaiseTo)} Aura</small>
                        <button type="button" className="poker-raise-button" disabled={busy || !canRaiseTo} onClick={() => playerAction("raise", parsedRaiseTo)}>
                          Rilancia a {formatAura(parsedRaiseTo)} Aura
                        </button>
                      </div>
                    </div>
                    {!currentGame.my_can_raise && <small className="poker-muted-note">Un all-in corto precedente non ha riaperto il rilancio: puoi chiamare o passare.</small>}
                  </>
                ) : (
                  <p className="poker-turn-wait">
                    {currentGame.my_eliminated
                      ? "Sei fuori dal torneo: il tuo stack è a zero e non verrà ricreato. Puoi seguire il risultato delle mani successive."
                      : currentGame.runout_pending
                      ? "Nessun altro rilancio possibile: il flop, il turn e il river vengono mostrati in sequenza."
                      : currentGame.current_player_is_bot
                        ? "La CPU sta valutando la propria mossa. Il tavolo avanzerà un'azione alla volta."
                        : "Il tavolo si aggiorna automaticamente. La tua mano e le tue puntate restano visibili."}
                  </p>
                )}
              </section>

              <section className="poker-action-log">
                <div className="poker-section-heading">
                  <div><p className="section-kicker">TRACCIA DELLA MANO</p><h4>Chi ha fatto cosa</h4></div>
                  <span>{currentGame.action_log?.length || 0}</span>
                </div>
                {recentActions.length === 0 ? (
                  <p className="poker-empty">Le azioni del tavolo appariranno qui.</p>
                ) : (
                  <div className="poker-action-list">
                    {recentActions.map((entry, index) => (
                      <div className="poker-action-entry" key={entry.created_at || index}>
                        <span>{entry.username}</span>
                        <strong>{actionLabel(entry.action)}</strong>
                        <b>{formatAura(entry.amount)} Aura</b>
                        <small>{entry.message}</small>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}

          {currentGame.status === "cancelled" && (
            <div className="poker-result-panel">
              <p className="section-kicker">TAVOLO ANNULLATO</p>
              <h4>Buy-in restituiti</h4>
              <p>{currentGame.last_message}</p>
              <button type="button" className="primary" onClick={() => setGameSnapshot(null)}>Torna alla lobby</button>
            </div>
          )}

          {currentGame.status === "completed" && (
            <div className="poker-result-panel">
              <p className="section-kicker">TORNEO CONCLUSO</p>
              <h4>{currentGame.winner_name ? "Vince " + currentGame.winner_name : "Partita conclusa"}</h4>
              {currentGame.winner_hand && <strong>{currentGame.winner_hand}</strong>}
              <p>{currentGame.last_message}</p>
              {Number(currentGame.cashout_amount || 0) > 0 && currentGame.cashout_user_id === myId ? (
                <p className="poker-cashout-note">Incasso unico dello stack finale: <strong>{formatAura(currentGame.cashout_amount)} Aura</strong>, già accreditati al tuo portafoglio.</p>
              ) : currentGame.my_eliminated ? (
                <p className="poker-eliminated-note">Il tuo stack è arrivato a zero: sei stato eliminato e non è stato effettuato alcun riaccredito del buy-in.</p>
              ) : null}
              <button type="button" className="primary" onClick={() => { setGameSnapshot(null); setNotice("Puoi aprire un nuovo tavolo Texas Hold’em."); }}>
                Torna alla lobby
              </button>
            </div>
          )}

          <button type="button" className="poker-back-button" disabled={busy} onClick={() => refreshLobby()}>
            Aggiorna tavolo
          </button>
        </section>
      ) : (
        <>
          <div className="poker-mode-grid">
            <button type="button" className={"poker-mode-card" + (selectedMode === "multiplayer" ? " selected" : "")} onClick={() => setSelectedMode("multiplayer")}>
              <span>♣</span>
              <strong>Gioca con i Topoloni</strong>
              <small>Crea un tavolo privato e attendi da 1 a 5 avversari. Tutti versano lo stesso buy-in.</small>
            </button>
            <button type="button" className={"poker-mode-card" + (selectedMode === "computer" ? " selected" : "")} onClick={() => setSelectedMode("computer")}>
              <span>🤖</span>
              <strong>Sfida il Computer</strong>
              <small>Tu contro tre CPU con stili diversi: prudente, audace e calcolatore.</small>
            </button>
          </div>

          <form className="poker-create-panel" onSubmit={createGame}>
            <div>
              <p className="section-kicker">{selectedMode === "computer" ? "NUOVA SFIDA CPU" : "NUOVO TAVOLO MULTIPLAYER"}</p>
              <h3>{selectedMode === "computer" ? "Siediti al tavolo con tre CPU" : "Crea un tavolo Texas Hold’em"}</h3>
              <p>Il buy-in viene convertito nel tuo stack di gioco. Le puntate successive usano soltanto le chips disponibili al tavolo.</p>
            </div>
            <div className="poker-create-fields">
              <label>Buy-in iniziale · Aura
                <input type="number" min="1" max={Math.max(1, wallet)} step="1" value={stake} onChange={(event) => setStake(event.target.value)} disabled={busy} required />
              </label>
              {selectedMode === "multiplayer" ? (
                <label>Numero totale di giocatori
                  <select value={targetPlayers} onChange={(event) => setTargetPlayers(event.target.value)} disabled={busy}>
                    {Array.from({ length: 5 }, (_, index) => index + 2).map((count) => (
                      <option key={count} value={count}>{count} giocatori</option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>Posti al tavolo
                  <input value="4 · Tu + 3 CPU" readOnly disabled />
                </label>
              )}
            </div>
            <div className="poker-buyin-summary">
              <span>Il tuo buy-in <strong>{formatAura(amountValue)} Aura</strong></span>
              <span>Più stack virtuali CPU <strong>{selectedMode === "computer" ? formatAura(amountValue * 3) : "—"}</strong></span>
              <span>Stack totale al tavolo <strong>{formatAura(previewPot)} Aura</strong></span>
            </div>
            {selectedMode === "computer" && (
              <small className="poker-cpu-note">Viene addebitato soltanto il tuo buy-in. Gli stack dei tre computer sono virtuali: se vinci, puoi incassare il piatto; se vince una CPU, perdi solo quanto hai messo nel piatto. L'eventuale stack non puntato ti viene restituito.</small>
            )}
            <button type="submit" className="primary" disabled={busy || amountValue < 1 || amountValue > wallet}>
              {busy ? "Preparazione…" : selectedMode === "computer" ? "Siediti e inizia la partita" : "Crea tavolo e versa il buy-in"}
            </button>
            {amountValue > wallet && <small className="poker-warning">Non hai Aura sufficienti per questo buy-in.</small>}
          </form>

          <section className="poker-open-section">
            <div className="poker-section-heading">
              <div><p className="section-kicker">LOBBY MULTIPLAYER</p><h3>Tavoli aperti</h3></div>
              <span>{lobby.open_games.length}</span>
            </div>
            {lobby.open_games.length === 0 ? (
              <p className="poker-empty">Non ci sono tavoli aperti. Crea il primo e invita gli altri Topoloni!</p>
            ) : (
              <div className="poker-room-list">
                {lobby.open_games.map((room) => {
                  const isFull = Number(room.player_count) >= Number(room.target_players);
                  return (
                    <article className="poker-room-card" key={room.id}>
                      <div>
                        <strong>{room.creator_name} · Texas Hold’em</strong>
                        <p>{room.player_count}/{room.target_players} giocatori · Buy-in {formatAura(room.stake)} Aura · Stack {formatAura(room.stake * room.target_players)} Aura</p>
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
        <section className="poker-open-section">
          <div className="poker-section-heading">
            <div><p className="section-kicker">ARCHIVIO POKER</p><h3>Le tue ultime partite</h3></div>
          </div>
          <div className="poker-room-list">
            {lobby.recent_games.slice(0, 8).map((game) => (
              <article className="poker-room-card" key={game.id}>
                <div>
                  <strong>{game.status === "completed" ? "Vince " + (game.winner_name || "un Topolone") : "Tavolo annullato"}</strong>
                  <p>{game.mode === "computer" ? "Contro il Computer" : game.target_players + " giocatori"} · Buy-in {formatAura(game.stake)} Aura · Piatto {formatAura(game.pot)} Aura</p>
                  <small>{game.last_message}</small>
                </div>
                <span className={"poker-status " + game.status}>{game.status === "completed" ? "Conclusa" : "Rimborsato"}</span>
              </article>
            ))}
          </div>
        </section>
      )}

      <details className="poker-rules">
        <summary>Regole rapide del Texas Hold’em</summary>
        <ol>
          <li>Ogni partecipante riceve due carte private. Sul tavolo vengono scoperte cinque carte comuni: flop (tre), turn (una) e river (una).</li>
          <li>La mano migliore di cinque carte, combinando le proprie due carte con le cinque comuni, vince il piatto.</li>
          <li>Il piccolo e il grande buio aprono le puntate. A ogni giro puoi passare, fare check, chiamare, rilanciare o andare all-in.</li>
          <li>Le puntate sono scalate dallo stack. Il valore nel riquadro “In mano” è quanto hai già investito in tutta la mano; “In questo giro” è la quota da pareggiare.</li>
          <li>Se tutti passano, il giocatore rimasto vince. Allo showdown un pareggio divide il piatto; gli stack non puntati vengono restituiti.</li>
        </ol>
      </details>
    </div>
  );
}
