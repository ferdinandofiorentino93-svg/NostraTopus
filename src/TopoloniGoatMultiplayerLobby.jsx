import { useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase";

export default function TopoloniGoatMultiplayerLobby({
  decks = [],
  match = null,
  onMatchChange,
  onStartMatch,
  onOpenBoard,
  onLeaveMatch,
  starting = false,
  dailyUsage = null
}) {
  const [selectedDeckId, setSelectedDeckId] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [localError, setLocalError] = useState("");
  const [coinChoice, setCoinChoice] = useState("heads");
  const [coinDialogOpen, setCoinDialogOpen] = useState(false);

  useEffect(() => {
    if (!selectedDeckId && decks.length) setSelectedDeckId(decks[0].id);
    if (selectedDeckId && !decks.some(deck => deck.id === selectedDeckId)) {
      setSelectedDeckId(decks[0]?.id || "");
    }
  }, [decks, selectedDeckId]);

  const selectedDeck = useMemo(
    () => decks.find(deck => deck.id === selectedDeckId) || null,
    [decks, selectedDeckId]
  );

  async function createRoom() {
    if (!selectedDeck) return;
    setBusy(true);
    setLocalError("");
    setMessage("");
    try {
      const { data, error } = await supabase.rpc("create_topoloni_goat_multiplayer_match", {
        p_deck_id: selectedDeck.id
      });
      if (error) throw error;
      onMatchChange?.(data);
      setMessage("Stanza creata. Condividi il codice con l'altro giocatore.");
    } catch (error) {
      setLocalError(error?.message || "Non è stato possibile creare la stanza.");
    } finally {
      setBusy(false);
    }
  }

  async function joinRoom() {
    if (!selectedDeck || inviteCode.trim().length !== 8) return;
    setBusy(true);
    setLocalError("");
    setMessage("");
    try {
      const { data, error } = await supabase.rpc("join_topoloni_goat_multiplayer_match", {
        p_invite_code: inviteCode.trim().toUpperCase(),
        p_deck_id: selectedDeck.id
      });
      if (error) throw error;
      onMatchChange?.(data);
      setMessage("Sei entrato nella stanza. Il creatore sceglierà testa o croce per avviare la partita.");
    } catch (error) {
      setLocalError(error?.message || "Non è stato possibile entrare nella stanza.");
    } finally {
      setBusy(false);
    }
  }

  async function leaveRoom() {
    if (!match?.id) return;
    setBusy(true);
    setLocalError("");
    try {
      // The parent owns the server RPC and clears local state only after the
      // database confirms the room has been closed for the participants.
      await onLeaveMatch?.();
      setMessage("Sei uscito dalla stanza.");
    } catch (error) {
      setLocalError(error?.message || "Non è stato possibile uscire dalla stanza.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="topoloni-goat-multiplayer">
      <header className="topoloni-goat-multiplayer-heading">
        <p className="topoloni-goat-eyebrow">TOPOLONI GOAT · MULTIPLAYER</p>
        <h2>Multiplayer</h2>
        <p>Partite online tra tutti i giocatori. Ogni partecipante usa un mazzo salvato nel proprio account.</p>
      </header>

      {localError ? <div className="topoloni-goat-error" role="alert">{localError}</div> : null}
      {message ? <div className="topoloni-goat-notice" role="status">{message}</div> : null}

      {!match || match.status === "cancelled" ? (
        <div className="topoloni-goat-multiplayer-grid">
          <label className="topoloni-goat-field">
            Il tuo mazzo
            <select value={selectedDeckId} onChange={event => setSelectedDeckId(event.target.value)} disabled={busy || !decks.length}>
              <option value="">Seleziona un mazzo…</option>
              {decks.map(deck => <option key={deck.id} value={deck.id}>{deck.name}</option>)}
            </select>
          </label>
          <div className="topoloni-goat-multiplayer-actions">
            <button type="button" className="topoloni-goat-primary" disabled={busy || !selectedDeck} onClick={createRoom}>
              {busy ? "Attendi…" : "Crea stanza"}
            </button>
          </div>
          <div className="topoloni-goat-multiplayer-divider"><span>oppure entra con un invito</span></div>
          <label className="topoloni-goat-field">
            Codice stanza
            <input value={inviteCode} onChange={event => setInviteCode(event.target.value.toUpperCase().replace(/[^A-F0-9]/g, "").slice(0, 8))} maxLength={8} placeholder="ES. 4A8F2C19" autoCapitalize="characters" />
          </label>
          <button type="button" className="topoloni-goat-secondary" disabled={busy || !selectedDeck || inviteCode.length !== 8} onClick={joinRoom}>
            Entra nella stanza
          </button>
          {!decks.length ? <p className="topoloni-goat-help">Prima di giocare online devi salvare almeno un mazzo valido.</p> : null}
        </div>
      ) : (
        <div className="topoloni-goat-multiplayer-room">
          <div className="topoloni-goat-multiplayer-code">
            <span>CODICE INVITO</span>
            <strong>{match.invite_code}</strong>
            <small>Condividilo con il tuo avversario.</small>
          </div>
          <div className="topoloni-goat-multiplayer-players">
            <div><small>GIOCATORE 1 · HOST</small><strong>{match.host_username || "Giocatore"}</strong><span>{match.host_deck_id === selectedDeckId ? selectedDeck?.name : "Mazzo selezionato"}</span></div>
            <div><small>GIOCATORE 2</small><strong>{match.guest_username || (match.guest_user_id ? "Giocatore collegato" : "In attesa…")}</strong><span>{match.guest_user_id ? "Mazzo personale collegato" : "Condividi il codice per farlo entrare"}</span></div>
          </div>
          <div className="topoloni-goat-multiplayer-status">
            {match.status === "lobby" ? (match.guest_user_id ? "STANZA COMPLETA · PRONTA PER INIZIARE" : "IN ATTESA DEL SECONDO GIOCATORE") : match.status === "active" ? "PARTITA ONLINE IN CORSO" : "PARTITA CONCLUSA"}
          </div>
          <div className="topoloni-goat-multiplayer-actions">
            {match.status === "lobby" && match.viewer_role === "host" ? (
              <div>
                <button type="button" className="topoloni-goat-primary" disabled={busy || starting || !match.guest_user_id || (dailyUsage?.multiplayer_remaining ?? 5) <= 0} onClick={()=>setCoinDialogOpen(true)}>
                  {starting ? "Preparazione partita…" : (dailyUsage?.multiplayer_remaining ?? 5) <= 0 ? "Limite giornaliero raggiunto" : "Avvia partita online"}
                </button>
                {(dailyUsage?.multiplayer_remaining ?? 5) <= 0
                  ? <p className="topoloni-goat-help">Hai già giocato cinque partite Multiplayer oggi. Il limite si azzera a mezzanotte, ora italiana.</p>
                  : <p className="topoloni-goat-help">Entrambi i giocatori devono avere almeno una partita giornaliera disponibile. Il server verifica il limite prima dell'avvio.</p>}
              </div>
            ) : null}
            {match.status === "lobby" && match.viewer_role !== "host" ? <p className="topoloni-goat-help">Attendi che il creatore scelga testa o croce e avvii la partita.</p> : null}
            {coinDialogOpen ? <div className="topoloni-goat-coin-dialog-backdrop">
              <section className="topoloni-goat-coin-dialog" role="dialog" aria-modal="true" aria-labelledby="topoloni-goat-coin-title">
                <p className="topoloni-goat-eyebrow">PRIMA DELLA PARTITA</p>
                <h3 id="topoloni-goat-coin-title">Testa o croce?</h3>
                <p>Scegli il lato della moneta. Il server effettuerà il lancio: chi indovina inizierà la partita.</p>
                <div className="topoloni-goat-coin-options">
                  <button type="button" className={coinChoice === "heads" ? "is-selected" : ""} aria-pressed={coinChoice === "heads"} onClick={()=>setCoinChoice("heads")}><span>🪙</span><strong>TESTA</strong></button>
                  <button type="button" className={coinChoice === "tails" ? "is-selected" : ""} aria-pressed={coinChoice === "tails"} onClick={()=>setCoinChoice("tails")}><span>🪙</span><strong>CROCE</strong></button>
                </div>
                <div className="topoloni-goat-coin-dialog-actions">
                  <button type="button" className="topoloni-goat-secondary" disabled={starting} onClick={()=>setCoinDialogOpen(false)}>Annulla</button>
                  <button type="button" className="topoloni-goat-primary" disabled={starting} onClick={()=>{setCoinDialogOpen(false);onStartMatch?.(coinChoice);}}>Conferma e lancia</button>
                </div>
              </section>
            </div> : null}
            {match.status === "active" || match.status === "finished" ? (
              <button type="button" className="topoloni-goat-primary" onClick={onOpenBoard}>Apri plancia online</button>
            ) : null}
            {["lobby", "active", "finished"].includes(match.status) ? (
              <button type="button" className="topoloni-goat-secondary" disabled={busy} onClick={leaveRoom}>
                {busy ? "Uscita…" : match.status === "active" ? "Abbandona partita" : match.status === "finished" ? "Chiudi sessione" : "Esci dalla stanza"}
              </button>
            ) : null}
          </div>
          {match.status === "active" ? <p className="topoloni-goat-help">La plancia si aggiorna automaticamente quando l'avversario gioca. Ogni azione viene sincronizzata con controllo di turno e versione.</p> : null}
        </div>
      )}
    </section>
  );
}
