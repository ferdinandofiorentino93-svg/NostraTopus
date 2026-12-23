import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import { getSignedImageUrls, getGameImagePath } from "./lib/storageImages";
import "./bingo.css";

const PRIZE_TIERS = [
  { matches: 2, key: "ambo", label: "Ambo", share: 2 },
  { matches: 3, key: "terna", label: "Terna", share: 3 },
  { matches: 4, key: "quaterna", label: "Quaterna", share: 5 },
  { matches: 5, key: "cinquina", label: "Cinquina", share: 0, rewardLabel: "Set Outnumbered EXTRA" },
  { matches: 6, key: "tombola", label: "Tombola", share: 80 }
];

const RARITY_LABELS = {
  omega: "Omega",
  profetica: "Profetica",
  cmp: "CMP",
  dignitosa: "Dignitosa",
  "non-dignitosa": "Non Dignitosa"
};

const RARITY_WEIGHTS = [
  { key: "omega", label: "Omega", weight: 39.00 },
  { key: "profetica", label: "Profetica", weight: 30.43906 },
  { key: "cmp", label: "CMP", weight: 18.26344 },
  { key: "dignitosa", label: "Dignitosa", weight: 12.17562 },
  { key: "non-dignitosa", label: "Non Dignitosa", weight: 0.12188 }
];

const DRAW_REVEAL_INTERVAL_MS = 10_000;
const DRAW_REVEAL_DURATION_MS = DRAW_REVEAL_INTERVAL_MS * 6;

function BingoDrawCardImage({ imageUrl, number, name }) {
  return imageUrl ? (
    <img
      src={imageUrl}
      alt={`Carta ${number}: ${name || `Carta n. ${number}`}`}
      loading="lazy"
      decoding="async"
    />
  ) : (
    <div className="bingo-drawn-card-placeholder">
      <strong>{number}</strong>
      <span>NOSTRATOPUS</span>
    </div>
  );
}

function BingoDrawCards({
  round,
  isLive,
  revealedCount,
  secondsToNextCard,
  revealElapsedMs
}) {
  const cards = Array.isArray(round?.drawn_cards) && round.drawn_cards.length > 0
    ? round.drawn_cards
    : (round?.drawn_numbers || []).map((number) => ({ number, name: `Carta n. ${number}` }));
  const totalCards = isLive ? 6 : cards.length;
  const visibleCards = cards.slice(0, isLive ? revealedCount : cards.length);
  const imagePathKey = [...new Set(
    visibleCards
      .map((card) => getGameImagePath(card.storage_path, "q4"))
      .filter(Boolean)
  )].join("\n");
  const [imageUrls, setImageUrls] = useState({});
  const progress = Math.min(100, (revealElapsedMs / DRAW_REVEAL_DURATION_MS) * 100);

  // Sign all currently revealed Q4 cards in one batch, not one Edge/Storage
  // request per card. Cached URLs are reused when the next number is revealed.
  useEffect(() => {
    let active = true;
    const paths = imagePathKey ? imagePathKey.split("\n") : [];
    if (!paths.length) {
      setImageUrls({});
      return () => { active = false; };
    }

    getSignedImageUrls(paths, { accessScope: "private" })
      .then((urls) => {
        if (active) setImageUrls(urls || {});
      })
      .catch((error) => {
        console.warn("Immagini Q4 del Bingo non disponibili:", error?.message || error);
      });

    return () => { active = false; };
  }, [imagePathKey]);

  if (totalCards === 0) return null;

  return (
    <div className="bingo-card-reveal-area">
      {isLive && (
        <div className="bingo-live-countdown" aria-live="polite">
          <div className="bingo-live-countdown-copy">
            <span className="bingo-live-kicker"><i /> ESTRAZIONE LIVE</span>
            <strong>{revealedCount} / {totalCards} CARTE ESTRATTE</strong>
            <small>
              {revealedCount === 0
                ? `La prima carta esce tra ${secondsToNextCard} secondi`
                : `La prossima carta esce tra ${secondsToNextCard} secondi`}
            </small>
          </div>
          <div className="bingo-live-countdown-clock" aria-label={`Prossima carta tra ${secondsToNextCard} secondi`}>
            00:{String(secondsToNextCard).padStart(2, "0")}
          </div>
          <div className="bingo-live-progress" aria-hidden="true">
            <span style={{ width: `${progress}%` }} />
          </div>
        </div>
      )}

      <div className="bingo-drawn-card-grid">
        {visibleCards.map((card, index) => {
          const number = Number(card.number);
          const imagePath = card.storage_path ? getGameImagePath(card.storage_path, "q4") : "";
          return (
            <article
              className="bingo-drawn-card"
              key={`${round.id}-${number}`}
              style={{ "--reveal-delay": `${Math.min(index, 5) * 45}ms` }}
            >
              <BingoDrawCardImage imageUrl={imagePath ? imageUrls[imagePath] || "" : ""} number={number} name={card.name} />
              <div className="bingo-drawn-card-info">
                <small>NUMERO {number}</small>
                <strong>{card.name || `Carta n. ${number}`}</strong>
                <span>{RARITY_LABELS[card.rarity_key] || card.rarity_key || "Carta estratta"}</span>
              </div>
            </article>
          );
        })}

        {isLive && Array.from(
          { length: Math.max(0, totalCards - revealedCount) },
          (_, index) => (
            <div className="bingo-drawn-card-pending" key={`${round.id}-pending-${index}`}>
              <strong>?</strong>
              <span>IN ARRIVO</span>
            </div>
          )
        )}
      </div>
    </div>
  );
}

function formatDate(value) {
  if (!value) return "—";
  return new Date(value).toLocaleString("it-IT", {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

function toLocalDateTimeValue(value) {
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function rarityClass(rarity) {
  return `bingo-rarity-${String(rarity || "").toLowerCase()}`;
}

function getEffectiveRarityWeights(numberPool = []) {
  const totals = {};
  numberPool.forEach((item) => {
    totals[item.rarity_key] = (totals[item.rarity_key] || 0) + Number(item.weight || 0);
  });
  const sum = Object.values(totals).reduce((total, value) => total + value, 0);
  return RARITY_WEIGHTS.map((rarity) => ({
    ...rarity,
    available: Number(totals[rarity.key] || 0) > 0,
    effective: sum > 0 ? (Number(totals[rarity.key] || 0) / sum) * 100 : 0
  }));
}

export default function BingoPage({ session, profile, onWalletUpdate }) {
  const [state, setState] = useState(null);
  const [selectedNumbers, setSelectedNumbers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [roundTitle, setRoundTitle] = useState("Bingo NostraTopus");
  const [drawAt, setDrawAt] = useState(() => toLocalDateTimeValue(Date.now() + 2 * 60 * 60 * 1000));
  const [ticketCost, setTicketCost] = useState("5");
  const [clockNow, setClockNow] = useState(() => Date.now());
  const activeRoundIdRef = useRef(null);
  const bingoLoadInFlightRef = useRef(false);
  const [retryIntervalMs, setRetryIntervalMs] = useState(20_000);

  const isAdmin = profile?.role === "admin";
  const currentRound = state?.current_round || null;
  const numberPool = currentRound?.number_pool || [];
  const ownedNumberSet = useMemo(
    () => new Set((currentRound?.my_available_numbers || []).map(Number)),
    [currentRound?.my_available_numbers]
  );
  const selectableNumberPool = useMemo(
    () => numberPool.filter((item) => ownedNumberSet.has(Number(item.number))),
    [numberPool, ownedNumberSet]
  );
  const selectableNumberPoolKey = useMemo(
    () => selectableNumberPool.map((item) => Number(item.number)).sort((a, b) => a - b).join(","),
    [selectableNumberPool]
  );
  const myEntry = currentRound?.my_entry || null;
  const drawAtMs = currentRound?.draw_at ? new Date(currentRound.draw_at).getTime() : 0;
  const registrationClosed = Boolean(currentRound && drawAtMs <= clockNow);
  const selectedSorted = useMemo(
    () => [...selectedNumbers].map(Number).sort((a, b) => a - b),
    [selectedNumbers]
  );
  const raritySummary = useMemo(
    () => getEffectiveRarityWeights(numberPool),
    [numberPool]
  );
  const numberPoolMap = useMemo(
    () => new Map(selectableNumberPool.map((item) => [Number(item.number), item])),
    [selectableNumberPool]
  );
  const activeDrawCards = Array.isArray(currentRound?.drawn_cards)
    ? currentRound.drawn_cards
    : [];
  const activeDrawCardCount = activeDrawCards.length;
  const activeDrawStartedAtMs = currentRound?.draw_started_at
    ? new Date(currentRound.draw_started_at).getTime()
    : 0;
  const activeDrawElapsedMs = activeDrawStartedAtMs
    ? Math.max(0, clockNow - activeDrawStartedAtMs)
    : 0;
  const activeDrawSecondsToNextCard = activeDrawStartedAtMs && activeDrawCardCount < 6
    ? Math.max(
      0,
      Math.ceil((
        activeDrawStartedAtMs +
        (activeDrawCardCount + 1) * DRAW_REVEAL_INTERVAL_MS -
        clockNow
      ) / 1000)
    )
    : 0;
  const awaitingScheduledDraw = Boolean(
    currentRound &&
    registrationClosed &&
    clockNow - drawAtMs < 180_000
  );
  const needsFastBingoUpdates = awaitingScheduledDraw || Boolean(activeDrawStartedAtMs);

  const loadBingoState = useCallback(async (silent = false) => {
    if (!supabase || !session?.user?.id) {
      setLoading(false);
      return;
    }
    // Never stack polling requests while the database is struggling.
    if (bingoLoadInFlightRef.current) return;
    bingoLoadInFlightRef.current = true;
    if (!silent) setLoading(true);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const { data, error: stateError } = await supabase
        .rpc("get_bingo_state")
        .abortSignal(controller.signal);
      if (stateError) throw stateError;
      setState(data || null);
      setError("");
      setRetryIntervalMs(20_000);
    } catch (loadError) {
      setError(loadError.message || "Non è stato possibile caricare il Bingo.");
      setRetryIntervalMs((current) => Math.min(60_000, Math.max(20_000, current * 2)));
    } finally {
      window.clearTimeout(timeoutId);
      bingoLoadInFlightRef.current = false;
      setLoading(false);
    }
  }, [session?.user?.id]);

  useEffect(() => {
    const clockInterval = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(clockInterval);
  }, []);

  useEffect(() => {
    loadBingoState(false);
  }, [loadBingoState]);

  useEffect(() => {
    // The local clock updates the countdown every second; the server only needs
    // to be polled every five seconds during a live reveal, and backs off after errors.
    const pollingIntervalMs = needsFastBingoUpdates && retryIntervalMs === 20_000
      ? 5_000
      : retryIntervalMs;
    const interval = window.setInterval(() => loadBingoState(true), pollingIntervalMs);
    return () => window.clearInterval(interval);
  }, [loadBingoState, needsFastBingoUpdates, retryIntervalMs]);

  useEffect(() => {
    const nextRoundId = currentRound?.id || null;
    const roundChanged = activeRoundIdRef.current !== nextRoundId;
    const eligibleNumbers = new Set(
      selectableNumberPool.map((item) => Number(item.number))
    );

    if (roundChanged) {
      activeRoundIdRef.current = nextRoundId;
      setSelectedNumbers(
        Array.isArray(myEntry?.selected_numbers)
          ? myEntry.selected_numbers.map(Number).filter((number) => eligibleNumbers.has(number))
          : []
      );
      return;
    }

    setSelectedNumbers((current) =>
      current.filter((number) => eligibleNumbers.has(Number(number)))
    );
  }, [currentRound?.id, myEntry?.id, selectableNumberPoolKey]);

  function toggleNumber(number) {
    if (registrationClosed || busy || !numberPoolMap.has(Number(number))) return;
    setError("");
    setSelectedNumbers((current) => {
      const value = Number(number);
      if (current.includes(value)) return current.filter((item) => item !== value);
      if (current.length >= 6) return current;
      return [...current, value];
    });
  }

  async function saveParticipation() {
    if (!currentRound || selectedSorted.length !== 6 || busy || registrationClosed) return;
    if (selectedSorted.some((number) => !numberPoolMap.has(number))) {
      setError("Scegli sei numeri corrispondenti a carte numerate che possiedi.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data, error: joinError } = await supabase.rpc("join_bingo_round", {
        p_round_id: currentRound.id,
        p_numbers: selectedSorted
      });
      if (joinError) throw joinError;
      setNotice(data?.updated_selection
        ? "I tuoi sei numeri sono stati aggiornati. Non hai pagato una seconda quota."
        : "Partecipazione registrata! La quota è entrata nel montepremi.");
      await loadBingoState(true);
      await onWalletUpdate?.();
    } catch (joinError) {
      setError(joinError.message || "Non è stato possibile registrare la partecipazione.");
      await loadBingoState(true);
    } finally {
      setBusy(false);
    }
  }

  async function createRound(event) {
    event.preventDefault();
    if (busy) return;
    const parsedCost = Number(ticketCost);
    const drawDate = new Date(drawAt);
    if (!Number.isFinite(drawDate.getTime()) || drawDate.getTime() <= Date.now() + 120000) {
      setError("Scegli una data e un orario almeno due minuti nel futuro.");
      return;
    }
    if (!Number.isInteger(parsedCost) || parsedCost < 1) {
      setError("La quota deve essere un numero intero positivo.");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data, error: createError } = await supabase.rpc("admin_create_bingo_round", {
        p_title: roundTitle,
        p_draw_at: drawDate.toISOString(),
        p_ticket_cost: parsedCost
      });
      if (createError) throw createError;
      setNotice(`Bingo aperto! Estrazione programmata per ${formatDate(data?.draw_at)}.`);
      await loadBingoState(true);
    } catch (createError) {
      setError(createError.message || "Non è stato possibile aprire il Bingo.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelRound() {
    if (!currentRound || busy) return;
    const confirmed = window.confirm(
      "Annullare questo Bingo? Tutte le quote già versate saranno restituite ai partecipanti."
    );
    if (!confirmed) return;

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data, error: cancelError } = await supabase.rpc("admin_cancel_bingo_round", {
        p_round_id: currentRound.id
      });
      if (cancelError) throw cancelError;
      setNotice(`Bingo annullato. Rimborsati ${Number(data?.refunded_points || 0)} punti complessivi.`);
      await loadBingoState(true);
      await onWalletUpdate?.();
    } catch (cancelError) {
      setError(cancelError.message || "Non è stato possibile annullare il Bingo.");
    } finally {
      setBusy(false);
    }
  }

  const winners = (round) => round?.awards || [];

  return (
    <section className="dashboard-section bingo-page">
      <header className="bingo-hero">
        <div>
          <p className="section-kicker">IL GRANDE GIOCO DEI NUMERI</p>
          <h2>Bingo NostraTopus</h2>
          <p className="section-hint">
            Scegli sei numeri, attendi l'estrazione e prova a fare tombola.
          </p>
        </div>
        <div className="bingo-hero-mark" aria-hidden="true">🎱</div>
      </header>

      {notice && <div className="notice banner bingo-notice" role="status">{notice}</div>}
      {error && <div className="notice banner bingo-error" role="alert">{error}</div>}

      {loading ? (
        <div className="loading-panel"><span className="loading-spinner" /> Caricamento del Bingo…</div>
      ) : (
        <>
          <div className="bingo-wallet-strip">
            <div><small>IL TUO PORTAFOGLIO</small><strong>{Number(state?.wallet_balance || 0)} pt</strong></div>
            <div><small>MONTEPREMI RIPORTATO</small><strong>{Number(state?.carryover_balance || 0)} pt</strong></div>
            <div><small>NUMERI IN ESTRAZIONE</small><strong>{numberPool.length || 0} / 90</strong></div>
          </div>

          {currentRound ? (
            <>
              <section className="bingo-round-card">
                <div className="bingo-round-heading">
                  <div>
                    <p className="section-kicker">
                      {currentRound.draw_started_at
                        ? "ESTRAZIONE IN DIRETTA"
                        : registrationClosed
                          ? "ISCRIZIONI CHIUSE"
                          : "ISCRIZIONI APERTE"}
                    </p>
                    <h3>{currentRound.title}</h3>
                    <p>Estrazione programmata: <strong>{formatDate(currentRound.draw_at)}</strong></p>
                  </div>
                  <span className={`bingo-open-pill ${currentRound.draw_started_at ? "bingo-live-pill" : ""}`}>
                    {currentRound.draw_started_at ? "ESTRAZIONE LIVE" : registrationClosed ? "ESTRAZIONE IN PARTENZA" : "IN CORSO"}
                  </span>
                </div>

                <div className="bingo-round-stats">
                  <div><small>MONTEPREMI PREVISTO</small><strong>{Number(currentRound.pool_total_estimate || 0)} pt</strong></div>
                  <div><small>PARTECIPANTI</small><strong>{Number(currentRound.entry_count || 0)}</strong></div>
                  <div><small>QUOTA</small><strong>{Number(currentRound.ticket_cost || 0)} pt</strong></div>
                </div>

                <div className="bingo-weight-explainer">
                  <div>
                    <strong>Premio speciale · Cinquina</strong>
                    <span>Con cinque numeri indovinati vinci l’intero set Profetiche Outnumbered: tutte e 10 le carte EXTRA. È un premio bonus che non consuma le copie disponibili della tiratura.</span>
                  </div>
                </div>

                <div className="bingo-weight-explainer">
                  <div>
                    <strong>Estrazione pesata per rarità</strong>
                    <span>Vengono estratti esattamente sei numeri, uno alla volta in ordine pesato per rarità e senza reinserimento. Al sesto numero l'estrazione termina sempre: ambo, terna, quaterna e cinquina vengono premiati anche se nessuno completa la Tombola.</span>
                  </div>
                  <div className="bingo-weight-list">
                    {raritySummary.map((rarity) => (
                      <span key={rarity.key} className={rarityClass(rarity.key)}>
                        {rarity.label} <b>{rarity.available ? `${rarity.effective.toFixed(2)}%` : "non presenti"}</b>
                      </span>
                    ))}
                  </div>
                </div>

                {currentRound.draw_started_at ? (
                  <BingoDrawCards
                    round={currentRound}
                    isLive={activeDrawCardCount < 6}
                    revealedCount={activeDrawCardCount}
                    secondsToNextCard={activeDrawSecondsToNextCard}
                    revealElapsedMs={activeDrawElapsedMs}
                  />
                ) : registrationClosed ? (
                  <div className="bingo-live-countdown bingo-live-countdown-starting" role="status">
                    <div className="bingo-live-countdown-copy">
                      <span className="bingo-live-kicker"><i /> ESTRAZIONE IN PARTENZA</span>
                      <strong>Il sorteggio live sta per iniziare</strong>
                      <small>La prima carta sarà rivelata tra pochi secondi.</small>
                    </div>
                    <div className="bingo-live-countdown-clock">•••</div>
                  </div>
                ) : null}

                <div className="bingo-ticket-heading">
                  <div>
                    <p className="section-kicker">LA TUA SCHEDINA</p>
                    <h3>{myEntry ? "I tuoi numeri" : "Scegli i tuoi sei numeri"}</h3>
                    <p>Selezionati: <strong>{selectedNumbers.length} / 6</strong></p>
                    <p className="bingo-owned-number-note">
                      Puoi selezionare soltanto i numeri delle carte numerate che possiedi. Tutti i 90 numeri restano comunque estraibili. <strong>{selectableNumberPool.length} numeri disponibili nel tuo catalogo.</strong>
                    </p>
                  </div>
                  {myEntry && <span className="bingo-paid-chip">Quota versata · {Number(myEntry.ticket_cost)} pt</span>}
                </div>

                {selectableNumberPool.length === 0 ? (
                  <p className="bingo-deadline-note">
                    Non possiedi ancora carte numerate disponibili per questa partita.
                  </p>
                ) : (
                <div className="bingo-number-grid">
                  {selectableNumberPool.map((item) => {
                    const number = Number(item.number);
                    const selected = selectedNumbers.includes(number);
                    return (
                      <button
                        key={number}
                        type="button"
                        className={`bingo-number-tile ${selected ? "selected" : ""} ${rarityClass(item.rarity_key)}`}
                        aria-pressed={selected}
                        disabled={registrationClosed || busy || (!selected && selectedNumbers.length >= 6)}
                        onClick={() => toggleNumber(number)}
                      >
                        <strong>{number}</strong>
                        <small>{RARITY_LABELS[item.rarity_key] || item.rarity_key}</small>
                      </button>
                    );
                  })}
                </div>
                )}

                <div className="bingo-ticket-footer">
                  <div className="bingo-selected-list">
                    {selectedSorted.length > 0
                      ? selectedSorted.map((number) => <span key={number}>{number}</span>)
                      : <small>Nessun numero selezionato</small>}
                  </div>
                  <button
                    className="primary bingo-submit-button"
                    type="button"
                    disabled={
                      busy ||
                      registrationClosed ||
                      selectedSorted.length !== 6 ||
                      (!myEntry && Number(state?.wallet_balance || 0) < Number(currentRound.ticket_cost || 0))
                    }
                    onClick={saveParticipation}
                  >
                    {busy
                      ? "Salvataggio…"
                      : registrationClosed
                        ? "ISCRIZIONI CHIUSE"
                        : myEntry
                          ? "AGGIORNA I SEI NUMERI"
                          : `PARTECIPA · ${Number(currentRound.ticket_cost)} PT`}
                  </button>
                </div>

                {registrationClosed && (
                  <p className="bingo-deadline-note">
                    {currentRound.draw_started_at
                      ? "Estrazione in corso: una nuova carta viene rivelata ogni 10 secondi."
                      : "Il termine è scaduto. Il sistema sta avviando l'estrazione live."}
                  </p>
                )}

                {isAdmin && (
                  <details className="bingo-admin-fold admin-fold" open>
                    <summary className="admin-fold-summary">
                      <span className="admin-fold-heading">
                        <span className="eyebrow">PANNELLO AMMINISTRATORE · {Number(currentRound.entry_count || 0)} PARTECIPANTI</span>
                        <strong>Partecipazioni e gestione del Bingo</strong>
                      </span>
                      <span className="admin-fold-indicator" aria-hidden="true" />
                    </summary>
                    <div className="admin-fold-content">
                      <p className="muted">
                        Il montepremi aumenta con ogni quota versata. L'annullamento restituisce automaticamente tutte le quote.
                      </p>
                      <div className="bingo-admin-entries">
                        {(currentRound.admin_entries || []).map((entry) => (
                          <div key={entry.user_id}>
                            <strong>{entry.username}</strong>
                            <span>{(entry.selected_numbers || []).map(Number).sort((a, b) => a - b).join(" · ")}</span>
                            <small>{Number(entry.ticket_cost)} pt</small>
                          </div>
                        ))}
                        {(!currentRound.admin_entries || currentRound.admin_entries.length === 0) && (
                          <p className="muted">Ancora nessuna partecipazione.</p>
                        )}
                      </div>
                      <button type="button" className="danger bingo-cancel-button" disabled={busy} onClick={cancelRound}>
                        Annulla Bingo e rimborsa tutti
                      </button>
                    </div>
                  </details>
                )}
              </section>
            </>
          ) : (
            <section className="bingo-empty-card">
              <div className="bingo-empty-icon" aria-hidden="true">🎱</div>
              <p className="section-kicker">NESSUNA ESTRAZIONE ATTIVA</p>
              <h3>Il prossimo Bingo deve ancora essere programmato.</h3>
              <p>Quando l'amministratore aprirà una nuova partita, potrai scegliere i tuoi sei numeri e partecipare al montepremi.</p>
              {Number(state?.carryover_balance || 0) > 0 && (
                <strong className="bingo-rollover-pill">Montepremi riportato: {Number(state.carryover_balance)} pt</strong>
              )}
            </section>
          )}

          {isAdmin && !currentRound && (
            <details className="panel admin-fold bingo-admin-fold" open>
              <summary className="admin-fold-summary">
                <span className="admin-fold-heading">
                  <span className="eyebrow">PANNELLO AMMINISTRATORE</span>
                  <strong>Programma una nuova estrazione</strong>
                </span>
                <span className="admin-fold-indicator" aria-hidden="true" />
              </summary>
              <div className="admin-fold-content">
                <form className="bingo-admin-form" onSubmit={createRound}>
                  <label>
                    Nome del Bingo
                    <input value={roundTitle} onChange={(event) => setRoundTitle(event.target.value)} maxLength={70} />
                  </label>
                  <div className="bingo-admin-form-row">
                    <label>
                      Data e ora dell'estrazione
                      <input type="datetime-local" value={drawAt} onChange={(event) => setDrawAt(event.target.value)} required />
                    </label>
                    <label>
                      Quota per partecipare
                      <input type="number" min="1" max="10000" step="1" value={ticketCost} onChange={(event) => setTicketCost(event.target.value)} required />
                      <small>La quota viene addebitata una sola volta per account.</small>
                    </label>
                  </div>

                  <div className="bingo-admin-rules-grid">
                    <div>
                      <strong>Probabilità per rarità</strong>
                      {RARITY_WEIGHTS.map((rarity) => (
                        <span key={rarity.key}>{rarity.label}<b>{rarity.weight.toFixed(2)}%</b></span>
                      ))}
                      <small>Se una rarità non ha numeri nel catalogo, il suo peso viene redistribuito.</small>
                    </div>
                    <div>
                      <strong>Ripartizione montepremi</strong>
                      {PRIZE_TIERS.map((tier) => (
                        <span key={tier.key}>{tier.label}<b>{tier.rewardLabel || `${tier.share}%`}</b></span>
                      ))}
                      <small>Le quote dei premi senza vincitori passano alla categoria più alta raggiunta.</small>
                    </div>
                  </div>

                  <button className="primary full" type="submit" disabled={busy}>
                    {busy ? "Programmazione…" : "APRI ISCRIZIONI E PROGRAMMA L'ESTRAZIONE"}
                  </button>
                </form>
              </div>
            </details>
          )}

          <section className="bingo-history-section">
            <div className="section-title-row">
              <div>
                <p className="section-kicker">RISULTATI UFFICIALI</p>
                <h3>Le ultime estrazioni</h3>
              </div>
            </div>

            {(state?.history || []).length === 0 ? (
              <div className="bingo-history-empty">Non ci sono ancora estrazioni concluse.</div>
            ) : (
              <div className="bingo-history-list">
                {(state.history || []).map((round) => (
                  <article className="bingo-history-card" key={round.id}>
                    <div className="bingo-history-heading">
                      <div>
                        <strong>{round.title}</strong>
                        <small>{round.drawn_at ? formatDate(round.drawn_at) : "Annullato"}</small>
                      </div>
                      <b>{Number(round.pool_total || 0)} pt</b>
                    </div>
                    {Array.isArray(round.drawn_numbers) && round.drawn_numbers.length > 0 ? (
                      <>
                        <div className="bingo-drawn-numbers">
                          {round.drawn_numbers.map((number) => (
                            <span key={number}>{number}</span>
                          ))}
                        </div>
                        <BingoDrawCards
                          round={round}
                          isLive={false}
                          revealedCount={(round.drawn_cards || []).length}
                          secondsToNextCard={0}
                          revealElapsedMs={DRAW_REVEAL_DURATION_MS}
                        />
                      </>
                    ) : (
                      <p className="muted">Round annullato.</p>
                    )}
                    <div className="bingo-history-summary">
                      {Number(round.distributed_points || 0) > 0
                        ? `Distribuiti ${Number(round.distributed_points)} punti`
                        : Number(round.rollover_out || 0) > 0
                          ? `Nessun ambo · ${Number(round.rollover_out)} punti riportati`
                          : "Nessun premio distribuito"}
                    </div>
                    {(round.awards || []).length > 0 && (
                      <div className="bingo-winners-list">
                        {winners(round).map((award, index) => (
                          <div key={`${round.id}-${index}`}>
                            <strong>{award.username}</strong>
                            <span>{award.prize_tier} · {Number(award.match_count)} numeri</span>
                            {award.prize_reward_key === "profetica_outnumbered_set"
                              ? <b>Set Profetiche Outnumbered · 10 carte EXTRA</b>
                              : <b>+{Number(award.prize_points)} pt</b>}
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
