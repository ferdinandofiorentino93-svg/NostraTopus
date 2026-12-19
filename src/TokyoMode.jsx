import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import "./tokyo.css";

const TOKYO_ORDER = [31, 32, 41, 42, 43, 51, 52, 53, 54, 61, 62, 63, 64, 65, 11, 22, 33, 44, 55, 66, 21];
const rankOf = (value) => TOKYO_ORDER.indexOf(Number(value));
const diceValue = (dice) => Array.isArray(dice) && dice.length === 2
  ? Math.max(Number(dice[0]), Number(dice[1])) * 10 + Math.min(Number(dice[0]), Number(dice[1]))
  : null;
const valueLabel = (value) => Number(value) === 21 ? "21 · TOKYO" : String(value);
const livesLabel = (lives) => "♥".repeat(Math.max(0, Number(lives) || 0));

const emptyLobby = {
  open_games: [], recent_games: [], current_game_id: null,
  wallet_balance: 0, available_opponents: 0
};

export default function TokyoMode({ session, onWalletUpdate, targetGameId = "", onInviteHandled }) {
  const myId = session?.user?.id;
  const [lobby, setLobby] = useState(emptyLobby);
  const [currentGame, setCurrentGame] = useState(null);
  const [stake, setStake] = useState("5");
  const [targetOpponents, setTargetOpponents] = useState("1");
  const [claim, setClaim] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [notificationRoom, setNotificationRoom] = useState(null);
  const [notificationRoomLoading, setNotificationRoomLoading] = useState(false);
  const invitationRef = useRef(null);
  const activeGameIdRef = useRef(null);
  const pollInFlightRef = useRef(false);

  const refreshLobby = useCallback(async () => {
    if (!myId) return null;
    const { data, error } = await supabase.rpc("get_tokyo_lobby");
    if (error) throw error;
    const nextLobby = { ...emptyLobby, ...(data || {}) };
    setLobby(nextLobby);

    if (nextLobby.current_game_id) {
      const { data: game, error: gameError } = await supabase.rpc("get_tokyo_game_state", {
        p_game_id: nextLobby.current_game_id
      });
      if (gameError) throw gameError;
      activeGameIdRef.current = nextLobby.current_game_id;
      setCurrentGame(game);
    } else {
      const hadActiveGame = Boolean(activeGameIdRef.current);
      activeGameIdRef.current = null;
      setCurrentGame((current) => current && ["completed", "cancelled"].includes(current.status) ? current : null);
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
        if (!cancelled) setNotice(error.message || "Non è stato possibile aggiornare le sale Tokyo.");
      } finally {
        pollInFlightRef.current = false;
        if (!cancelled) setLoading(false);
      }
    };
    poll();
    const timer = window.setInterval(poll, 3500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [refreshLobby]);

  useEffect(() => {
    if (!targetGameId || !myId) {
      setNotificationRoom(null);
      return undefined;
    }

    let cancelled = false;
    let invitationWasHandled = false;
    setNotificationRoomLoading(true);
    setNotificationRoom(null);

    const openAndJoinInvitedRoom = async () => {
      try {
        // Avoid charging twice when the player is already in this same room.
        const { data: lobbyData, error: lobbyError } = await supabase.rpc("get_tokyo_lobby");
        if (lobbyError) throw lobbyError;
        if (cancelled) return;

        if (lobbyData?.current_game_id === targetGameId) {
          const { data: existingGame, error: existingGameError } = await supabase.rpc("get_tokyo_game_state", {
            p_game_id: targetGameId
          });
          if (existingGameError) throw existingGameError;
          if (cancelled) return;
          setLobby({ ...emptyLobby, ...(lobbyData || {}) });
          activeGameIdRef.current = targetGameId;
          setCurrentGame(existingGame);
          setNotice("Sei già nella stanza Tokyo indicata dalla notifica.");
          invitationWasHandled = true;
          return;
        }

        if (lobbyData?.current_game_id) {
          setNotificationRoom({
            available: false,
            status: "already_in_game",
            last_message: "Hai già un'altra partita Tokyo aperta o in corso. Non è stata scalata alcuna Aura."
          });
          return;
        }

        const { data: preview, error: previewError } = await supabase.rpc("get_tokyo_room_preview", {
          p_game_id: targetGameId
        });
        if (previewError) throw previewError;
        if (cancelled) return;

        if (!preview?.available) {
          setNotificationRoom(preview || { available: false, status: "missing" });
          return;
        }

        setNotificationRoom(preview);
        const stakeAmount = Number(preview.room?.stake || 0);
        if (Number(lobbyData?.wallet_balance || 0) < stakeAmount) {
          setNotice("Non hai Aura sufficienti per entrare nella stanza Tokyo. La puntata non è stata addebitata.");
          return;
        }

        // Tapping the room invitation is an explicit request to enter:
        // the server checks the room again, charges the stake once and adds the player atomically.
        setBusy(true);
        setNotice("Ingresso nella stanza Tokyo…");
        const { data: joinedGame, error: joinError } = await supabase.rpc("join_tokyo_game", {
          p_game_id: targetGameId
        });
        if (joinError) throw joinError;
        if (cancelled) return;

        activeGameIdRef.current = targetGameId;
        setCurrentGame(joinedGame);
        setNotificationRoom(null);
        await refreshLobby();
        await onWalletUpdate?.();
        if (!cancelled) {
          setNotice("Sei entrato nella stanza Tokyo. La puntata di " + stakeAmount + " Aura è stata versata.");
          invitationWasHandled = true;
        }
      } catch (error) {
        if (!cancelled) {
          setNotice(error.message || "Non è stato possibile entrare nella stanza Tokyo.");
        }
      } finally {
        if (!cancelled) {
          setBusy(false);
          setNotificationRoomLoading(false);
          // Keep cancelled/full/insufficient-funds previews visible; clear only
          // after the invite led to the requested room.
          if (invitationWasHandled) onInviteHandled?.();
        }
      }
    };

    openAndJoinInvitedRoom();
    return () => { cancelled = true; };
  // Run once for each invited room/user. App passes refresh callbacks that
  // are recreated by parent renders; they are used from the render that opened
  // this invitation, not as a reason to retry a paid join.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetGameId, myId]);

  useEffect(() => {
    if (notificationRoom?.available && invitationRef.current) {
      invitationRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [notificationRoom]);

  const aliveCount = useMemo(
    () => (currentGame?.players || []).filter((player) => Number(player.lives) > 0).length,
    [currentGame?.players]
  );
  const isCreator = currentGame?.creator_user_id === myId;
  const isMyTurn = currentGame?.current_turn_user_id === myId;
  const availableClaims = useMemo(
    () => TOKYO_ORDER.filter((value) =>
      currentGame?.claimed_value == null || rankOf(value) > rankOf(currentGame.claimed_value)
    ),
    [currentGame?.claimed_value]
  );
  const diceKey = currentGame?.private_dice?.join("-") || "";
  const actualDiceValue = diceValue(currentGame?.private_dice);

  useEffect(() => {
    if (currentGame?.phase !== "announce" || !currentGame.private_dice) return;
    const preferred = availableClaims.includes(actualDiceValue) ? actualDiceValue : availableClaims[0];
    setClaim(preferred == null ? "" : String(preferred));
  }, [currentGame?.phase, currentGame?.claimed_value, diceKey, actualDiceValue, availableClaims]);

  async function performAction(rpcName, args, options = {}) {
    if (busy) return null;
    setBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc(rpcName, args);
      if (error) throw error;
      if (data?.id && data.status !== "completed" && data.status !== "cancelled") {
        activeGameIdRef.current = data.id;
        setCurrentGame(data);
      }
      await refreshLobby();
      if (options.refreshWallet) await onWalletUpdate?.();
      if (data?.last_message && (data.status === "completed" || data.status === "cancelled")) {
        setCurrentGame(data);
        activeGameIdRef.current = null;
        setNotice(data.last_message);
      }
      return data;
    } catch (error) {
      setNotice(error.message || "Non è stato possibile completare l'azione Tokyo.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function createRoom(event) {
    event.preventDefault();
    const stakeValue = Math.floor(Number(stake));
    const opponents = Math.floor(Number(targetOpponents));
    if (!Number.isFinite(stakeValue) || stakeValue < 1) {
      setNotice("La puntata minima è 1 Aura per giocatore.");
      return;
    }
    if (!Number.isFinite(opponents) || opponents < 1 || opponents > Number(lobby.available_opponents || 0)) {
      setNotice("Scegli un numero di avversari attualmente liberi.");
      return;
    }
    await performAction("create_tokyo_game", {
      p_stake: stakeValue, p_target_opponents: opponents
    }, { refreshWallet: true });
  }

  async function joinRoom(gameId) {
    const joined = await performAction("join_tokyo_game", { p_game_id: gameId }, { refreshWallet: true });
    if (joined) setNotificationRoom(null);
  }

  async function runDiceAction(rpcName, extra = {}, options = {}) {
    if (!currentGame?.id) return null;
    return performAction(rpcName, { p_game_id: currentGame.id, ...extra }, options);
  }

  const isMyRoomFull = currentGame
    && Number(currentGame.player_count) === Number(currentGame.target_players);

  return (
    <div className="tokyo-shell">
      <div className="tokyo-wallet-strip">
        <div><small>IL TUO PORTAFOGLIO</small><strong>{Number(lobby.wallet_balance || 0)} Aura</strong></div>
        <div><small>GIOCATORI LIBERI</small><strong>{Number(lobby.available_opponents || 0)}</strong></div>
        <div><small>VITE STANDARD</small><strong>5 ♥</strong></div>
      </div>

      {notice && <div className="tokyo-notice" role="status">{notice}</div>}
      {notificationRoomLoading && <div className="tokyo-notice" role="status">Apro la stanza indicata dalla notifica…</div>}
      {notificationRoom?.available && !currentGame && (
        <section className="tokyo-invitation-panel" ref={invitationRef}>
          <div>
            <p className="section-kicker">STANZA APERTA DALLA NOTIFICA</p>
            <h3>{notificationRoom.room.creator_name} · Tokyo</h3>
            <p>
              {notificationRoom.room.player_count}/{notificationRoom.room.target_players} giocatori ·
              {" "}{notificationRoom.room.stake} Aura a testa ·
              {" "}Piatto {notificationRoom.room.pot} Aura
            </p>
          </div>
          <button
            type="button"
            className="primary"
            disabled={busy
              || Number(notificationRoom.room.player_count) >= Number(notificationRoom.room.target_players)
              || Number(lobby.wallet_balance || 0) < Number(notificationRoom.room.stake)}
            onClick={() => joinRoom(notificationRoom.room.id)}
          >
            {Number(notificationRoom.room.player_count) >= Number(notificationRoom.room.target_players)
              ? "Sala completa"
              : Number(lobby.wallet_balance || 0) < Number(notificationRoom.room.stake)
                ? "Aura insufficienti"
                : "Entra e versa " + notificationRoom.room.stake + " Aura"}
          </button>
          <small>La puntata viene versata soltanto quando premi il pulsante. La notifica non effettua addebiti automatici.</small>
        </section>
      )}
      {notificationRoom && !notificationRoom.available && !notificationRoomLoading && !currentGame && (
        <div className="tokyo-invitation-unavailable" role="status">
          <strong>{
            notificationRoom.status === "cancelled" ? "Questa sala è stata annullata." :
            notificationRoom.status === "full" ? "Questa sala è già al completo." :
            notificationRoom.status === "active" ? "Questa partita è già iniziata." :
            notificationRoom.status === "completed" ? "Questa partita è terminata." :
            notificationRoom.status === "already_in_game" ? "Sei già in un'altra partita Tokyo." :
            notificationRoom.status === "error" ? "Non riesco ad aprire la stanza." :
            "Questa sala Tokyo non è più disponibile."
          }</strong>
          <span>{notificationRoom.last_message || "La sala potrebbe essere stata chiusa o aver già raggiunto il numero massimo di giocatori. Qui sotto puoi comunque vedere le altre sale aperte."}</span>
        </div>
      )}
      {loading && !currentGame ? (
        <div className="tokyo-empty">Caricamento delle sale Tokyo…</div>
      ) : currentGame ? (
        <section className="tokyo-game-panel">
          <div className="tokyo-game-heading">
            <div>
              <p className="section-kicker">PARTITA TOKYO</p>
              <h3>{currentGame.status === "open" ? "Sala in preparazione" : "La partita è iniziata"}</h3>
              <p>{currentGame.creator_name} · Puntata {currentGame.stake} Aura a testa</p>
            </div>
            <div className="tokyo-pot"><small>PIATTO</small><strong>{currentGame.pot} Aura</strong></div>
          </div>

          <div className="tokyo-game-stats">
            <span>{currentGame.player_count}/{currentGame.target_players} giocatori</span>
            <span>Mano {currentGame.round_number}</span>
            <span>{aliveCount} ancora in gara</span>
          </div>

          <div className="tokyo-roster">
            {(currentGame.players || []).map((player) => (
              <div
                className={"tokyo-player" + (player.user_id === currentGame.current_turn_user_id ? " turn" : "") + (player.eliminated ? " eliminated" : "")}
                key={player.user_id}
              >
                <div className="tokyo-player-name">
                  <strong>{player.username}{player.user_id === myId ? " · Tu" : ""}</strong>
                  <small>{player.user_id === currentGame.creator_user_id ? "Organizzatore" : "Giocatore " + player.seat}</small>
                </div>
                <div className="tokyo-player-lives">
                  <span>{livesLabel(player.lives) || "—"}</span>
                  <small>{player.lives}/5 vite{player.macumba_applied ? " · Macumba" : ""}</small>
                </div>
              </div>
            ))}
          </div>

          {currentGame.status === "open" && (
            <div className="tokyo-phase-card">
              <p className="section-kicker">SALA APERTA</p>
              <h4>{isMyRoomFull ? "Tutti i posti sono occupati" : "In attesa dei partecipanti"}</h4>
              <p>
                {isCreator
                  ? "Hai scelto " + currentGame.target_opponents + " avversari. La partita inizierà quando saranno entrati tutti."
                  : "Sei nella sala: attendi che l'organizzatore avvii la partita."}
              </p>
              {isCreator && (
                <div className="tokyo-actions">
                  <button type="button" className="primary" disabled={busy || !isMyRoomFull} onClick={() => runDiceAction("start_tokyo_game")}>
                    {busy ? "Attendi…" : "Avvia la partita"}
                  </button>
                  <button type="button" className="ghost" disabled={busy} onClick={() => runDiceAction("cancel_tokyo_game")}>
                    Annulla e rimborsa tutti
                  </button>
                </div>
              )}
            </div>
          )}

          {currentGame.status === "active" && (
            <>
              <div className="tokyo-phase-card">
                <p className="section-kicker">
                  {currentGame.phase === "roll" ? "LANCIO DEI DADI" : currentGame.phase === "announce" ? "DICHIARAZIONE" : "ACCETTA O CONTESTA"}
                </p>
                {currentGame.phase === "roll" && (
                  <>
                    <h4>{isMyTurn ? "Tocca a te lanciare" : "Tocca a " + currentGame.current_turn_name}</h4>
                    <p>{isMyTurn ? "Lancia due dadi. Il risultato sarà visibile solo a te: poi dovrai dichiarare un valore." : "Il giocatore di turno sta per lanciare i dadi."}</p>
                    {isMyTurn && <button type="button" className="primary" disabled={busy} onClick={() => runDiceAction("tokyo_roll_dice")}>🎲 Lancia i due dadi</button>}
                  </>
                )}

                {currentGame.phase === "announce" && (
                  <>
                    {isMyTurn && currentGame.private_dice ? (
                      <>
                        <h4>I tuoi dadi: {currentGame.private_dice[0]} e {currentGame.private_dice[1]}</h4>
                        <p>
                          Il valore reale è <strong>{valueLabel(actualDiceValue)}</strong>. Puoi dichiarare quel valore o bluffare, ma l'annuncio deve superare {currentGame.claimed_value == null ? "il primo lancio della partita" : valueLabel(currentGame.claimed_value)}.
                        </p>
                        {currentGame.claimed_value != null && rankOf(actualDiceValue) <= rankOf(currentGame.claimed_value) && (
                          <p className="tokyo-warning">Il tuo lancio non supera l'annuncio precedente: per continuare dovrai bluffare.</p>
                        )}
                        <label className="tokyo-select-label">Dichiara il valore
                          <select value={claim} onChange={(event) => setClaim(event.target.value)} disabled={busy}>
                            {availableClaims.map((value) => <option key={value} value={value}>{valueLabel(value)}</option>)}
                          </select>
                        </label>
                        <button type="button" className="primary" disabled={busy || !claim} onClick={() => runDiceAction("tokyo_announce", { p_claim: Number(claim) })}>
                          Conferma dichiarazione
                        </button>
                      </>
                    ) : (
                      <>
                        <h4>{isMyTurn ? "Caricamento del lancio…" : currentGame.current_turn_name + " sta dichiarando il risultato"}</h4>
                        <p>Il lancio è nascosto agli altri partecipanti. Attendi che venga dichiarato un valore.</p>
                      </>
                    )}
                  </>
                )}

                {currentGame.phase === "decision" && (
                  <>
                    <h4>{isMyTurn ? "Credi al lancio o contesti?" : currentGame.current_turn_name + " deve decidere"}</h4>
                    <div className="tokyo-claim-banner">
                      <small>ULTIMO ANNUNCIO</small>
                      <strong>{valueLabel(currentGame.claimed_value)}</strong>
                      <span>Dichiarato da {currentGame.claimed_by_name}</span>
                    </div>
                    {isMyTurn ? (
                      <>
                        <p>
                          Accettando un valore normale, lancerai tu e dovrai dichiararne uno superiore, anche se il precedente era un bluff. Se accetti Tokyo (21), perdi una vita.
                        </p>
                        <p className="tokyo-warning">Se contesti: chi ha mentito perde una vita; se l'annuncio era vero, la perdi tu. Se contesti un Tokyo autentico, perdi due vite.</p>
                        <div className="tokyo-actions">
                          <button type="button" className="primary" disabled={busy} onClick={() => runDiceAction("tokyo_accept")}>Accetto</button>
                          <button type="button" className="ghost" disabled={busy} onClick={() => runDiceAction("tokyo_challenge")}>Contesto e rivelo i dadi</button>
                        </div>
                      </>
                    ) : (
                      <p>Il turno è di {currentGame.current_turn_name}. Puoi vedere le vite e il piatto mentre aspetti la decisione.</p>
                    )}
                  </>
                )}
              </div>
              {currentGame.last_message && <p className="tokyo-last-message">{currentGame.last_message}</p>}
              <div className="tokyo-actions">
                <button
                  type="button"
                  className="ghost"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm("Vuoi abbandonare Tokyo? La partita terminerà subito e il piatto sarà diviso tra i giocatori rimasti; perderai la tua puntata.")) {
                      runDiceAction("tokyo_resign", {}, { refreshWallet: true });
                    }
                  }}
                >
                  Abbandona la partita
                </button>
              </div>
            </>
          )}

          {(currentGame.status === "completed" || currentGame.status === "cancelled") && (
            <div className="tokyo-phase-card">
              <h4>{currentGame.status === "completed" ? "Vince " + currentGame.winner_name : "Sala annullata"}</h4>
              <p>{currentGame.last_message}</p>
            </div>
          )}
        </section>
      ) : (
        <>
          <form className="tokyo-create-panel" onSubmit={createRoom}>
            <div>
              <p className="section-kicker">CREA UNA NUOVA SFIDA</p>
              <h3>Organizza un tavolo Tokyo</h3>
              <p>Decidi quanti avversari far entrare e quanto puntare. Tutti versano la stessa quota e il vincitore prende l'intero piatto.</p>
            </div>
            <div className="tokyo-create-fields">
              <label>Puntata per giocatore · Aura
                <input type="number" min="1" step="1" max={Math.max(1, Number(lobby.wallet_balance || 0))} value={stake} onChange={(event) => setStake(event.target.value)} disabled={busy} required />
              </label>
              <label>Numero di avversari
                <input type="number" min="1" max={Math.max(1, Number(lobby.available_opponents || 0))} step="1" value={targetOpponents} onChange={(event) => setTargetOpponents(event.target.value)} disabled={busy || !lobby.available_opponents} required />
                <small>Da 1 a {Number(lobby.available_opponents || 0)} avversari attualmente liberi.</small>
              </label>
            </div>
            <p className="tokyo-stake-preview">
              Totale potenziale: {Math.max(0, Math.floor(Number(stake) || 0)) * (Math.max(0, Math.floor(Number(targetOpponents) || 0)) + 1)} Aura
            </p>
            <button type="submit" className="primary" disabled={busy || !lobby.available_opponents || Number(stake) < 1 || Number(stake) > Number(lobby.wallet_balance || 0) || Number(targetOpponents) < 1 || Number(targetOpponents) > Number(lobby.available_opponents || 0)}>
              {busy ? "Creazione…" : "Crea la sala e versa la puntata"}
            </button>
            {Number(lobby.wallet_balance || 0) < Number(stake) && <small className="tokyo-warning">Non hai Aura sufficienti per la puntata selezionata.</small>}
          </form>

          <section className="tokyo-open-section">
            <div className="tokyo-section-heading">
              <div><p className="section-kicker">SALE APERTE</p><h3>Unisciti a una partita</h3></div>
              <span>{lobby.open_games.length}</span>
            </div>
            {lobby.open_games.filter((room) => room.id !== notificationRoom?.room?.id).length === 0 ? (
              <p className="tokyo-empty">
                {notificationRoom?.available
                  ? "La stanza aperta dalla notifica è mostrata sopra. Al momento non ci sono altre sale."
                  : "Non ci sono sale aperte. Crea la prima sfida Tokyo!"}
              </p>
            ) : (
              <div className="tokyo-room-list">
                {lobby.open_games.filter((room) => room.id !== notificationRoom?.room?.id).map((room) => {
                  const isFull = Number(room.player_count) >= Number(room.target_players);
                  return (
                    <article className="tokyo-room-card" key={room.id}>
                      <div>
                        <strong>{room.creator_name} · Tokyo</strong>
                        <p>{room.player_count}/{room.target_players} giocatori · {room.stake} Aura a testa · Piatto attuale {room.pot} Aura</p>
                      </div>
                      <button type="button" className="primary" disabled={busy || isFull || room.creator_user_id === myId || Number(lobby.wallet_balance || 0) < Number(room.stake)} onClick={() => joinRoom(room.id)}>
                        {room.creator_user_id === myId ? "La tua sala" : isFull ? "Sala completa" : Number(lobby.wallet_balance || 0) < Number(room.stake) ? "Aura insufficienti" : "Entra e versa"}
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
        <section className="tokyo-open-section">
          <div className="tokyo-section-heading">
            <div><p className="section-kicker">ARCHIVIO TOKYO</p><h3>Le tue ultime partite</h3></div>
          </div>
          <div className="tokyo-room-list">
            {lobby.recent_games.slice(0, 8).map((game) => (
              <article className="tokyo-room-card" key={game.id}>
                <div>
                  <strong>{game.status === "completed" ? "Vittoria di " + (game.winner_name || "un Topolone") : "Sala annullata"}</strong>
                  <p>{game.target_players} giocatori · Puntata {game.stake} Aura · Piatto {game.pot} Aura</p>
                  <small>{game.last_message}</small>
                </div>
                <span className={"tokyo-status " + game.status}>{game.status === "completed" ? "Conclusa" : "Rimborsata"}</span>
              </article>
            ))}
          </div>
        </section>
      )}

      <details className="tokyo-rules">
        <summary>Regole rapide di Tokyo</summary>
        <ol>
          <li>Il valore dei dadi va dal più basso al più alto: 31, 32, 41… fino alle coppie doppie; 21 (Tokyo) è il massimo.</li>
          <li>Il giocatore lancia in segreto e dichiara un valore superiore all'ultimo annunciato. Può dire la verità oppure bluffare.</li>
          <li>Chi accetta un annuncio normale deve rilanciare e dichiarare un valore superiore. Accettare Tokyo costa una vita.</li>
          <li>Chi contesta scopre i dadi: il bluff costa una vita al dichiarante; una contestazione sbagliata costa una vita a chi contesta. Un Tokyo autentico contestato costa due vite a chi contesta.</li>
          <li>Ogni partecipante parte con cinque vite. Vince l'ultimo rimasto e incassa tutte le puntate.</li>
        </ol>
      </details>
    </div>
  );
}
