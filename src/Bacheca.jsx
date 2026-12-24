import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import { getSignedImageUrl, getGameImagePath } from "./lib/storageImages";
import "./marketplace.css";

const RARITY_LABELS = {
  "indegna": "Indegna",
  "non-dignitosa": "Non Dignitosa",
  dignitosa: "Dignitosa",
  cmp: "CMP",
  profetica: "Profetica",
  omega: "Omega",
  forbidden: "Forbidden"
};
const DURATIONS = [
  { value: 1, label: "1 ora" },
  { value: 6, label: "6 ore" },
  { value: 12, label: "12 ore" },
  { value: 24, label: "24 ore" },
  { value: 72, label: "3 giorni" },
  { value: 168, label: "7 giorni" }
];



function formatAura(value) {
  return Number(value || 0).toLocaleString("it-IT");
}

function formatDate(value) {
  if (!value) return "—";
  return new Date(value).toLocaleString("it-IT", {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

function timeRemaining(value, now, remainingSeconds = null) {
  const ms = remainingSeconds !== null && remainingSeconds !== undefined
    ? Number(remainingSeconds) * 1000
    : new Date(value).getTime() - now;
  if (!Number.isFinite(ms) || ms <= 0) return "Scaduta";
  const hours = Math.floor(ms / 3600000);
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  const minutes = Math.floor((ms % 3600000) / 60000);
  if (days) return `${days}g ${restHours}h rimanenti`;
  if (hours) return `${hours}h ${minutes}m rimanenti`;
  return `${Math.max(1, minutes)}m rimanenti`;
}

function Rarity({ value }) {
  return <span className={`market-rarity rarity-${value || "unknown"}`}>
    {RARITY_LABELS[value] || value || "Rarità"}
  </span>;
}

function CardThumb({ path, name, onClick }) {
  return (
    <button type="button" className="market-card-thumb" onClick={onClick}
      disabled={!path || !onClick} aria-label={`Visualizza la carta ${name || ""}`}>
      <span aria-hidden="true">✧</span>
      <small>Visualizza carta</small>
    </button>
  );
}

export default function Bacheca({ session, onWalletUpdate }) {
  const userId = session?.user?.id;
  const [board, setBoard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [view, setView] = useState("auctions");
  const [showAuctionForm, setShowAuctionForm] = useState(false);
  const [showTradeForm, setShowTradeForm] = useState(false);
  const [auctionForm, setAuctionForm] = useState({
    card_id: "",
    starting_price: "1",
    duration_hours: "24"
  });
  const [tradeForm, setTradeForm] = useState({ card_id: "", note: "", rarity_key: "all" });
  const [tradeMode, setTradeMode] = useState("standard");
  const [tradeRarityFilter, setTradeRarityFilter] = useState("all");
  const [offerRarityFilters, setOfferRarityFilters] = useState({});
  const [bidDrafts, setBidDrafts] = useState({});
  const [offerSelections, setOfferSelections] = useState({});
  const [offerRarityFilters, setOfferRarityFilters] = useState({});
  const [offerNotes, setOfferNotes] = useState({});
  const [now, setNow] = useState(Date.now());
  const [previewCard, setPreviewCard] = useState(null);
  const [previewImageUrls, setPreviewImageUrls] = useState({});
  const [previewLoading, setPreviewLoading] = useState(false);
  const walletUpdateRef = useRef(onWalletUpdate);
  const previousBalanceRef = useRef(null);
  // Synchronous guard: React state alone does not stop two taps in the same frame.
  const actionLockRef = useRef(false);
  const previewImageUrl = previewCard?.path ? previewImageUrls[previewCard.path] || "" : "";

  useEffect(() => {
    const path = previewCard?.path;
    if (!path || previewImageUrls[path]) { setPreviewLoading(false); return undefined; }
    let active = true;
    setPreviewLoading(true);
    const loadPreview = async () => {
      try {
        const imageUrl = await getSignedImageUrl(getGameImagePath(path, "q4"), { accessScope: "market" });
        if (active && imageUrl) setPreviewImageUrls(current => ({ ...current, [path]: imageUrl }));
      } catch (imageError) { console.warn("Immagine della carta non disponibile:", imageError?.message || imageError); }
      finally { if (active) setPreviewLoading(false); }
    };
    loadPreview();
    return () => { active = false; };
  }, [previewCard?.path, previewImageUrls]);

  useEffect(() => {
    if (!previewCard) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = event => { if (event.key === "Escape") setPreviewCard(null); };
    window.addEventListener("keydown", onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener("keydown", onKeyDown); };
  }, [previewCard?.path]);

  useEffect(() => {
    walletUpdateRef.current = onWalletUpdate;
  }, [onWalletUpdate]);

  const loadBoard = useCallback(async (silent = false) => {
    if (!userId || !supabase) {
      setError("Accedi per utilizzare la Bacheca.");
      setLoading(false);
      return;
    }
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const { data, error: rpcError } = await supabase.rpc("get_collectible_marketplace");
      if (rpcError) throw rpcError;
      setBoard(data || {});
      // Image URLs are requested only after the player opens a listed card.
      const nextBalance = Number(data?.wallet_balance || 0);
      if (Number(data?.settled_auctions || 0) > 0) {
        walletUpdateRef.current?.();
        setNotice("Una o più aste sono state chiuse: carte e Aura sono state trasferite automaticamente.");
      } else if (previousBalanceRef.current !== null && previousBalanceRef.current !== nextBalance) {
        walletUpdateRef.current?.();
      }
      previousBalanceRef.current = nextBalance;
      setError("");
    } catch (loadError) {
      setError(loadError.message || "Non è stato possibile caricare la Bacheca.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => {
    loadBoard(false);
    const refreshTimer = window.setInterval(() => loadBoard(true), 30000);
    const clockTimer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => {
      window.clearInterval(refreshTimer);
      window.clearInterval(clockTimer);
    };
  }, [loadBoard]);

  const inventory = board?.my_inventory || [];
  const availableInventory = useMemo(
    () => inventory.filter((card) => Number(card.available_duplicates) > 0),
    [inventory]
  );
  const outnumberedInventory = useMemo(
    () => inventory.filter((card) => card.rarity_key === "profetica" && card.public_number == null && Number(card.quantity) > 0),
    [inventory]
  );
  const outnumberedInventory = useMemo(
    () => inventory.filter((card) => card.rarity_key === "profetica" && card.public_number == null && Number(card.quantity) > 0),
    [inventory]
  );
  const auctions = board?.auctions || [];
  const activeAuctions = auctions.filter((auction) =>
    auction.status === "active" && (
      auction.paused_remaining_seconds !== null
      && auction.paused_remaining_seconds !== undefined
      || new Date(auction.ends_at).getTime() > now
    )
  );
  const finishedAuctions = auctions.filter((auction) => auction.status !== "active"
    || (
      auction.paused_remaining_seconds === null
      || auction.paused_remaining_seconds === undefined
    ) && new Date(auction.ends_at).getTime() <= now
  );
  const tradeListings = board?.trade_listings || [];
  const tradeOffers = board?.trade_offers || [];
  const incomingOffers = tradeOffers.filter((offer) =>
    offer.owner_id === userId && offer.status === "pending"
  );
  const sentOffers = tradeOffers.filter((offer) => offer.offerer_id === userId);

  async function runAction(key, rpcName, args, successMessage, refreshWallet = false) {
    if (actionLockRef.current || busyAction) return;
    actionLockRef.current = true;
    setBusyAction(key);
    setError("");
    setNotice("");
    try {
      const { data, error: rpcError } = await supabase.rpc(rpcName, args);
      if (rpcError) throw rpcError;
      setNotice(successMessage);
      await loadBoard(true);
      if (refreshWallet) walletUpdateRef.current?.();
      return data;
    } catch (actionError) {
      setError(actionError.message || "Operazione non riuscita.");
      return null;
    } finally {
      actionLockRef.current = false;
      setBusyAction("");
    }
  }

  async function createAuction(event) {
    event.preventDefault();
    if (!auctionForm.card_id) {
      setError("Seleziona un doppione da mettere all'asta.");
      return;
    }
    const result = await runAction(
      "create-auction",
      "create_collectible_auction",
      {
        p_card_id: auctionForm.card_id,
        p_starting_price: Number(auctionForm.starting_price),
        p_duration_hours: Number(auctionForm.duration_hours)
      },
      "Asta pubblicata nella Bacheca."
    );
    if (result) {
      setShowAuctionForm(false);
      setAuctionForm({ card_id: "", starting_price: "1", duration_hours: "24" });
      setView("auctions");
    }
  }

  async function placeBid(event, auction) {
    event.preventDefault();
    const amount = Number(bidDrafts[auction.id] ?? Math.max(
      Number(auction.starting_price),
      Number(auction.current_bid || 0) + 1
    ));
    const minAmount = Math.max(Number(auction.starting_price), Number(auction.current_bid || 0) + 1);
    if (!Number.isInteger(amount) || amount < minAmount) {
      setError(`Il rilancio minimo per questa asta è ${formatAura(minAmount)} Aura.`);
      return;
    }
    const result = await runAction(
      `bid-${auction.id}`,
      "place_collectible_auction_bid",
      { p_auction_id: auction.id, p_amount: amount },
      "Rilancio registrato. L'Aura è stata impegnata fino a quando sarai superato o vincerai l'asta.",
      true
    );
    if (result) setBidDrafts((old) => ({ ...old, [auction.id]: "" }));
  }

  async function cancelAuction(auction) {
    const hasLeadingBid = Boolean(auction.current_bidder_id && Number(auction.current_bid) > 0);
    await runAction(
      `cancel-auction-${auction.id}`,
      "cancel_collectible_auction",
      { p_auction_id: auction.id },
      hasLeadingBid
        ? "Asta annullata. L'offerta più alta è stata rimborsata automaticamente e la carta è di nuovo disponibile."
        : "Asta ritirata. La copia è di nuovo disponibile."
    );
  }

  async function createTradeListing(event) {
    event.preventDefault();
    if (!tradeForm.card_id) {
      setError(tradeMode === "outnumbered" ? "Seleziona una Profetica Outnumbered presente nel tuo album." : "Seleziona un doppione da proporre per lo scambio.");
      return;
    }
    const result = tradeMode === "outnumbered"
      ? await runAction(
          "create-outnumbered-trade-listing",
          "create_collectible_outnumbered_trade_listing",
          { p_card_id: tradeForm.card_id, p_note: tradeForm.note.trim() },
          "Annuncio Profetica Outnumbered pubblicato."
        )
      : await runAction(
          "create-trade-listing",
          "create_collectible_trade_listing",
          { p_card_id: tradeForm.card_id, p_note: tradeForm.note.trim() },
          "Annuncio di scambio pubblicato."
        );
    if (result) {
      setShowTradeForm(false);
      setTradeForm({ card_id: "", note: "", rarity_key: "all" });
    }
  }

  async function proposeTrade(listing) {
    const isOutnumbered = listing.trade_type === "outnumbered";
    const selectedRarity = offerRarityFilters[listing.id] || "all";
    const eligibleInventory = isOutnumbered ? outnumberedInventory : availableInventory.filter(card => selectedRarity === "all" || card.rarity_key === selectedRarity);
    const cardId = offerSelections[listing.id]
      || eligibleInventory.find((card) =>
        (isOutnumbered ? card.public_number == null && card.rarity_key === "profetica" : card.rarity_key === listing.rarity_key) && card.card_id !== listing.card_id
      )?.card_id;
    if (!cardId) {
      setError(isOutnumbered ? "Non hai una Profetica Outnumbered disponibile da offrire." : "Non hai un doppione libero della stessa rarità da proporre.");
      return;
    }
    await runAction(
      `offer-${listing.id}`,
      isOutnumbered ? "propose_collectible_outnumbered_trade" : "propose_collectible_trade",
      {
        p_listing_id: listing.id,
        p_card_id: cardId,
        p_note: (offerNotes[listing.id] || "").trim()
      },
      isOutnumbered
        ? "Proposta Outnumbered inviata. La carta resta riservata fino alla risposta del proprietario."
        : "Proposta inviata. La copia offerta resta riservata fino alla risposta del proprietario."
    );
  }

  async function respondToOffer(offer, accept) {
    await runAction(
      `respond-${offer.id}`,
      offer.requested_trade_type === "outnumbered" ? "respond_collectible_outnumbered_trade_offer" : "respond_collectible_trade_offer",
      { p_offer_id: offer.id, p_accept: accept },
      accept
        ? "Scambio completato: entrambe le carte sono state trasferite."
        : "Proposta rifiutata. La carta offerta è di nuovo disponibile.",
      false
    );
    if (accept) walletUpdateRef.current?.();
  }

  async function cancelTradeListing(listing) {
    await runAction(
      `cancel-trade-${listing.id}`,
      "cancel_collectible_trade_listing",
      { p_listing_id: listing.id },
      "Annuncio ritirato. Le copie riservate sono nuovamente disponibili."
    );
  }

  async function withdrawOffer(offer) {
    await runAction(
      `withdraw-offer-${offer.id}`,
      "withdraw_collectible_trade_offer",
      { p_offer_id: offer.id },
      "Proposta ritirata. La carta è nuovamente disponibile."
    );
  }

  const unlocked = Boolean(board?.collection_unlocked);

  return (
    <section className="dashboard-section collectible-marketplace">
      <div className="section-title-row market-heading">
        <div>
          <p className="section-kicker">BEFORE THE K.O. · MERCATO DEI TOPOLONI</p>
          <h2>La Bacheca</h2>
          <p className="section-hint">Metti all'asta i doppioni, scambia carte per rarità o proponi uno scambio speciale tra Profetiche Outnumbered.</p>
        </div>
        <div className="market-wallet">
          <span>AURA DISPONIBILE</span>
          <strong>{formatAura(board?.wallet_balance)} <small>✦</small></strong>
        </div>
      </div>

      <div className="market-toolbar">
        <div className="market-view-switch" role="tablist" aria-label="Sezione Bacheca">
          <button type="button" className={view === "auctions" ? "selected" : ""} onClick={() => setView("auctions")}>
            Aste <span>{activeAuctions.length}</span>
          </button>
          <button type="button" className={view === "trades" ? "selected" : ""} onClick={() => setView("trades")}>
            Scambi <span>{tradeListings.length}</span>
          </button>
        </div>
        <button type="button" className="market-refresh" onClick={() => loadBoard(true)} disabled={refreshing || loading}>
          {refreshing ? "Aggiornamento…" : "↻ Aggiorna"}
        </button>
      </div>

      {error && <div className="market-alert market-alert-error" role="alert">{error}</div>}
      {notice && <div className="market-alert market-alert-success" role="status">{notice}</div>}

      {!unlocked && !loading && (
        <div className="market-locked">
          <span className="market-locked-symbol">▣</span>
          <div>
            <strong>La Bacheca è aperta a tutti i Topoloni.</strong>
            <p>Puoi mettere all’asta o scambiare i doppioni già ottenuti, anche mentre il catalogo è in costruzione.</p>
          </div>
          <span className="market-progress-count">{Math.min(90, Number(board?.catalog_numbered_cards || 0))}/90</span>
        </div>
      )}

      {loading ? (
        <div className="loading-panel"><span className="loading-spinner" /> Caricamento Bacheca…</div>
      ) : (
        <>
          {view === "auctions" && (
            <div className="market-section-content">
              <div className="market-section-title">
                <div>
                  <p className="section-kicker">OFFERTE PUBBLICHE</p>
                  <h3>Aste in corso</h3>
                </div>
                <button
                  type="button"
                  className="primary market-create-button"
                  onClick={() => setShowAuctionForm((value) => !value)}
                  disabled={!unlocked || availableInventory.length === 0 || busyAction !== ""}
                >
                  {showAuctionForm ? "Chiudi" : "+ Metti una carta all'asta"}
                </button>
              </div>

              {showAuctionForm && (
                <form className="market-form" onSubmit={createAuction}>
                  <div className="market-form-heading">
                    <strong>Nuova asta</strong>
                    <span>Puoi mettere in vendita soltanto una copia in eccesso.</span>
                  </div>
                  <label>
                    Carta da vendere
                    <select value={auctionForm.card_id} onChange={(event) => setAuctionForm((old) => ({ ...old, card_id: event.target.value }))} required>
                      <option value="">Seleziona un doppione libero</option>
                      {availableInventory.map((card) => (
                        <option key={card.card_id} value={card.card_id}>
                          {card.name} · {RARITY_LABELS[card.rarity_key]} · disponibili {card.available_duplicates}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="market-form-row">
                    <label>
                      Prezzo minimo (Aura)
                      <input type="number" min="1" step="1" required value={auctionForm.starting_price} onChange={(event) => setAuctionForm((old) => ({ ...old, starting_price: event.target.value }))} />
                    </label>
                    <label>
                      Durata dell'asta
                      <select value={auctionForm.duration_hours} onChange={(event) => setAuctionForm((old) => ({ ...old, duration_hours: event.target.value }))}>
                        {DURATIONS.map((duration) => <option key={duration.value} value={duration.value}>{duration.label}</option>)}
                      </select>
                    </label>
                  </div>
                  <p className="market-form-note">L'Aura dell'offerta più alta viene bloccata al momento del rilancio. Se un altro Topolone supera la tua offerta, ricevi il rimborso automatico.</p>
                  <button type="submit" className="primary" disabled={busyAction !== ""}>Pubblica asta</button>
                </form>
              )}

              {!unlocked && <p className="market-empty">Le aste saranno disponibili dopo lo sblocco dell'album personale.</p>}
              {unlocked && activeAuctions.length === 0 && <p className="market-empty">Non ci sono aste in corso. Puoi essere il primo a mettere in vendita un doppione!</p>}

              <div className="market-auction-grid">
                {activeAuctions.map((auction) => {
                  const mine = auction.seller_id === userId;
                  const minimum = Math.max(Number(auction.starting_price), Number(auction.current_bid || 0) + 1);
                  const bids = auction.bids || [];
                  return (
                    <article className="market-auction-card" key={auction.id}>
                      <div className="market-auction-card-top">
                        <CardThumb path={auction.storage_path} name={auction.card_name} onClick={() => setPreviewCard({ path: auction.storage_path, name: auction.card_name, public_number: auction.public_number, rarity_key: auction.rarity_key })} />
                        <div className="market-card-headline">
                          <Rarity value={auction.rarity_key} />
                          <h4>{auction.card_name}</h4>
                          <small>{auction.public_number ? `#${String(auction.public_number).padStart(2, "0")}/${auction.rarity_key === "forbidden" ? "91" : "90"}` : "Carta speciale"}</small>
                        </div>
                      </div>
                      <div className="market-auction-meta">
                        <span>Venditore</span><strong>{auction.seller_name}{mine ? " · tu" : ""}</strong>
                        <span>Scadenza</span><strong>{auction.paused_remaining_seconds !== null && auction.paused_remaining_seconds !== undefined ? "Alla riapertura" : formatDate(auction.ends_at)}</strong>
                        <span>Tempo</span><strong className="market-time-left">{auction.paused_remaining_seconds !== null && auction.paused_remaining_seconds !== undefined
                          ? `In pausa · ${timeRemaining(null, now, auction.paused_remaining_seconds)}`
                          : timeRemaining(auction.ends_at, now)}</strong>
                      </div>
                      <div className="market-auction-price">
                        <div>
                          <small>{auction.current_bidder_id ? "OFFERTA PIÙ ALTA" : "PREZZO MINIMO"}</small>
                          <strong>{formatAura(auction.current_bidder_id ? auction.current_bid : auction.starting_price)} <small>Aura</small></strong>
                        </div>
                        <div>
                          <small>RILANCIO MINIMO</small>
                          <strong>{formatAura(minimum)} <small>Aura</small></strong>
                        </div>
                      </div>
                      <div className="market-auction-leader">
                        {auction.current_bidder_name
                          ? <>In testa: <strong>{auction.current_bidder_name}{auction.current_bidder_id === userId ? " · tu" : ""}</strong></>
                          : "Ancora nessuna offerta"}
                      </div>
                      {!mine && unlocked && (
                        <form className="market-bid-form" onSubmit={(event) => placeBid(event, auction)}>
                          <label>
                            Il tuo rilancio (Aura)
                            <input
                              type="number"
                              min={minimum}
                              step="1"
                              value={bidDrafts[auction.id] ?? ""}
                              placeholder={String(minimum)}
                              onChange={(event) => setBidDrafts((old) => ({ ...old, [auction.id]: event.target.value }))}
                              required
                            />
                          </label>
                          <button type="submit" className="primary small-btn" disabled={busyAction !== "" || Number(board?.wallet_balance) < Math.max(0, Number(bidDrafts[auction.id] || minimum) - (auction.current_bidder_id === userId ? Number(auction.current_bid || 0) : 0))}>
                            {busyAction === `bid-${auction.id}` ? "Invio…" : "Rilancia"}
                          </button>
                        </form>
                      )}
                      {mine && (
                        <div className="market-auction-cancel-wrap">
                          <button type="button" className="ghost market-cancel-button" disabled={busyAction !== ""} onClick={() => cancelAuction(auction)}>
                            Annulla asta
                          </button>
                          {auction.current_bidder_id && (
                            <small className="market-cancel-refund-note">
                              L'offerta attualmente in testa verrà rimborsata automaticamente.
                            </small>
                          )}
                        </div>
                      )}
                      <details className="market-bid-history">
                        <summary>Rilanci visibili a tutti · {bids.length}</summary>
                        {bids.length ? (
                          <ol>
                            {bids.map((bid) => (
                              <li key={bid.id}>
                                <span><strong>{bid.bidder_name}</strong>{bid.bidder_id === userId ? " · tu" : ""}<small>{formatDate(bid.created_at)}</small></span>
                                <b>{formatAura(bid.amount)} Aura</b>
                              </li>
                            ))}
                          </ol>
                        ) : <p>Nessun rilancio ancora.</p>}
                      </details>
                    </article>
                  );
                })}
              </div>

              {finishedAuctions.length > 0 && (
                <details className="market-history">
                  <summary>Ultime aste concluse · {finishedAuctions.length}</summary>
                  <div className="market-history-list">
                    {finishedAuctions.slice(0, 20).map((auction) => (
                      <div className="market-history-row" key={auction.id}>
                        <span>{auction.card_name} <Rarity value={auction.rarity_key} /></span>
                        <strong>{auction.status === "sold"
                          ? `Aggiudicata a ${auction.current_bidder_name || "un Topolone"} · ${formatAura(auction.current_bid)} Aura`
                          : auction.status === "expired" ? "Scaduta senza offerte" : "Ritirata"}</strong>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}

          {view === "trades" && (
            <div className="market-section-content">
              <div className="market-section-title">
                <div>
                  <p className="section-kicker">SCAMBI TRA TOPOLONI</p>
                  <h3>Carte in cerca di un nuovo proprietario</h3>
                </div>
                <button
                  type="button"
                  className="primary market-create-button"
                  onClick={() => setShowTradeForm((value) => !value)}
                  disabled={!unlocked || (availableInventory.length === 0 && outnumberedInventory.length === 0) || busyAction !== ""}
                >
                  {showTradeForm ? "Chiudi" : "+ Proponi uno scambio"}
                </button>
              </div>

              {showTradeForm && (
                <form className="market-form" onSubmit={createTradeListing}>
                  <div className="market-form-heading">
                    <strong>Nuovo annuncio di scambio</strong>
                    <span>Puoi pubblicare uno scambio normale oppure uno dedicato alle Profetiche Outnumbered.</span>
                  </div>
                  <label>
                    Tipo di scambio
                    <select value={tradeMode} onChange={(event) => { setTradeMode(event.target.value); setTradeForm((old) => ({ ...old, card_id: "" })); }}>
                      <option value="standard">Scambio normale · solo doppioni</option>
                      <option value="outnumbered">Profetiche Outnumbered · anche copia singola</option>
                    </select>
                  </label>
                  {tradeMode === "standard" && <label>
                    Filtra le carte per rarità
                    <select value={tradeRarityFilter} onChange={(event) => { setTradeRarityFilter(event.target.value); setTradeForm((old) => ({ ...old, card_id: "" })); }}>
                      <option value="all">Tutte le rarità</option>
                      {Object.entries(RARITY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                  </label>}
                  <label>
                    Carta che vuoi scambiare
                    <select value={tradeForm.card_id} onChange={(event) => setTradeForm((old) => ({ ...old, card_id: event.target.value }))} required>
                      <option value="">{tradeMode === "outnumbered" ? "Seleziona una Profetica Outnumbered" : "Seleziona un doppione libero"}</option>
                      {(tradeMode === "outnumbered" ? outnumberedInventory : availableInventory.filter(card => tradeRarityFilter === "all" || card.rarity_key === tradeRarityFilter)).map((card) => (
                        <option key={card.card_id} value={card.card_id}>
                          {card.name} · {RARITY_LABELS[card.rarity_key]} · {tradeMode === "outnumbered" ? `copie possedute ${card.quantity}` : `copie libere ${card.available_duplicates}`}
                        </option>
                      ))}
                    </select>
                  </label>
                  {tradeMode === "outnumbered" && <p className="market-form-note">Attenzione: se accetti una proposta, la tua Profetica Outnumbered viene trasferita anche quando è la tua unica copia. La carta sparirà dal tuo catalogo personale.</p>}
                  <label>
                    Nota (facoltativa)
                    <input type="text" maxLength="240" value={tradeForm.note} placeholder="Es. Cerco un personaggio della stessa rarità…" onChange={(event) => setTradeForm((old) => ({ ...old, note: event.target.value }))} />
                  </label>
                  <p className="market-form-note">La carta resta riservata finché l'annuncio è attivo. Gli scambi vengono completati soltanto dopo la tua accettazione.</p>
                  <button type="submit" className="primary" disabled={busyAction !== ""}>Pubblica richiesta</button>
                </form>
              )}

              {incomingOffers.length > 0 && (
                <section className="market-offers-panel">
                  <div className="market-subheading">
                    <p className="section-kicker">DECIDI TU</p>
                    <h4>Proposte ricevute · {incomingOffers.length}</h4>
                  </div>
                  {incomingOffers.map((offer) => (
                    <article className="market-offer-row" key={offer.id}>
                      <CardThumb path={offer.offered_storage_path} name={offer.offered_card_name} onClick={() => setPreviewCard({ path: offer.offered_storage_path, name: offer.offered_card_name, public_number: offer.offered_public_number, rarity_key: offer.offered_rarity_key })} />
                      <div className="market-offer-description">
                        <strong>{offer.offerer_name} ti offre {offer.offered_card_name}</strong>
                        <span><Rarity value={offer.offered_rarity_key} /> in cambio di {offer.requested_card_name}</span>
                        {offer.note && <small>Nota: {offer.note}</small>}
                        <small>{formatDate(offer.created_at)}</small>
                      </div>
                      <div className="market-offer-actions">
                        <button type="button" className="primary small-btn" disabled={busyAction !== ""} onClick={() => respondToOffer(offer, true)}>
                          {busyAction === `respond-${offer.id}` ? "…" : "Accetta"}
                        </button>
                        <button type="button" className="ghost small-btn" disabled={busyAction !== ""} onClick={() => respondToOffer(offer, false)}>Rifiuta</button>
                      </div>
                    </article>
                  ))}
                </section>
              )}

              {!unlocked && <p className="market-empty">Gli scambi saranno disponibili dopo lo sblocco dell'album personale.</p>}
              {unlocked && tradeListings.length === 0 && <p className="market-empty">Nessun annuncio di scambio. Pubblica una carta doppia e cerca un accordo!</p>}

              <div className="market-trade-grid">
                {tradeListings.map((listing) => {
                  const mine = listing.owner_id === userId;
                  const isOutnumberedListing = listing.trade_type === "outnumbered";
                  const rarityFilter = offerRarityFilters[listing.id] || "all";
                  const matchingCards = (isOutnumberedListing ? outnumberedInventory : availableInventory).filter((card) =>
                    (isOutnumberedListing ? card.rarity_key === "profetica" && card.public_number == null : card.rarity_key === listing.rarity_key && (rarityFilter === "all" || card.rarity_key === rarityFilter)) && card.card_id !== listing.card_id
                  );
                  const selectedCard = offerSelections[listing.id] || matchingCards[0]?.card_id || "";
                  const ownPendingOffers = incomingOffers.filter((offer) => offer.listing_id === listing.id);
                  return (
                    <article className="market-trade-card" key={listing.id}>
                      <div className="market-trade-card-main">
                        <CardThumb path={listing.storage_path} name={listing.card_name} onClick={() => setPreviewCard({ path: listing.storage_path, name: listing.card_name, public_number: listing.public_number, rarity_key: listing.rarity_key })} />
                        <div className="market-card-headline">
                          <Rarity value={listing.rarity_key} />
                          {isOutnumberedListing && <span className="market-outnumbered-tag">SCAMBIO OUTNUMBERED · COPIA SINGOLA</span>}
                          <h4>{listing.card_name}</h4>
                          <small>Proprietario: {listing.owner_name}{mine ? " · tu" : ""}</small>
                        </div>
                      </div>
                      {listing.note && <p className="market-trade-note">“{listing.note}”</p>}
                      <div className="market-trade-footer">
                        <span>{listing.offers_count} proposte in attesa</span>
                        {mine ? (
                          <button type="button" className="ghost small-btn" disabled={busyAction !== ""} onClick={() => cancelTradeListing(listing)}>
                            Ritira annuncio
                          </button>
                        ) : matchingCards.length ? (
                          <details className="market-proposal-details">
                            <summary>Proponi la tua carta</summary>
                            <div>
                              {!isOutnumberedListing && <label>Filtra la tua collezione per rarità
                                <select value={rarityFilter} onChange={(event) => setOfferRarityFilters(old => ({ ...old, [listing.id]: event.target.value }))}>
                                  <option value="all">Tutte le rarità</option>
                                  {Object.entries(RARITY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                                </select>
                              </label>}
                              <label>
                                {isOutnumberedListing ? "La tua Profetica Outnumbered (anche copia singola)" : "Il tuo doppione della stessa rarità"}
                                <select value={selectedCard} onChange={(event) => setOfferSelections((old) => ({ ...old, [listing.id]: event.target.value }))}>
                                  {matchingCards.map((card) => (
                                    <option key={card.card_id} value={card.card_id}>
                                      {card.name} · {isOutnumberedListing ? `copie possedute ${card.quantity}` : `copie libere ${card.available_duplicates}`}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label>
                                Nota (facoltativa)
                                <input type="text" maxLength="240" value={offerNotes[listing.id] || ""} onChange={(event) => setOfferNotes((old) => ({ ...old, [listing.id]: event.target.value }))} placeholder="Aggiungi un messaggio…" />
                              </label>
                              <button type="button" className="primary small-btn" disabled={busyAction !== ""} onClick={() => proposeTrade(listing)}>
                                Invia proposta
                              </button>
                            </div>
                          </details>
                        ) : <small>{isOutnumberedListing ? "Non possiedi altre Profetiche Outnumbered da offrire." : "Non hai un doppione libero di questa rarità."}</small>}
                      </div>
                      {ownPendingOffers.length > 0 && <small className="market-own-offer-count">{ownPendingOffers.length} proposte da valutare qui sopra.</small>}
                    </article>
                  );
                })}
              </div>

              {sentOffers.length > 0 && (
                <details className="market-history">
                  <summary>Le mie proposte inviate · {sentOffers.length}</summary>
                  <div className="market-history-list">
                    {sentOffers.map((offer) => (
                      <div className="market-history-row market-sent-offer" key={offer.id}>
                        <span>{offer.offered_card_name} → {offer.requested_card_name} <small>con {offer.owner_name}</small></span>
                        <strong>{offer.status === "pending" ? "In attesa" : offer.status === "accepted" ? "Accettata" : offer.status === "rejected" ? "Rifiutata" : "Ritirata"}</strong>
                        {offer.status === "pending" && <button type="button" className="ghost small-btn" disabled={busyAction !== ""} onClick={() => withdrawOffer(offer)}>Ritira</button>}
                      </div>
                    ))}
                  </div>
                </details>
              )}

              {tradeOffers.some((offer) => offer.status === "accepted" && (offer.owner_id === userId || offer.offerer_id === userId)) && (
                <p className="market-form-note">Gli scambi accettati trasferiscono immediatamente entrambe le carte e mantengono le copie residue nei rispettivi album.</p>
              )}
            </div>
          )}
        </>
      )}
      {previewCard && (
        <div className="market-card-viewer" role="dialog" aria-modal="true"
          aria-label={`Visualizzazione carta ${previewCard.name}`}
          onClick={event => { if (event.target === event.currentTarget) setPreviewCard(null); }}>
          <div className="market-card-viewer-shell">
            <header className="market-card-viewer-header">
              <div><span className="section-kicker">BEFORE THE K.O. · LA BACHECA</span><strong>Visualizzazione carta</strong></div>
              <button type="button" aria-label="Chiudi visualizzazione" onClick={() => setPreviewCard(null)}>×</button>
            </header>
            <div className={`market-card-viewer-art rarity-${previewCard.rarity_key || "unknown"}`}>
              {previewLoading ? <span>Caricamento illustrazione…</span> : previewImageUrl ? <img src={previewImageUrl} alt={previewCard.name} decoding="async" /> : <span>Illustrazione non disponibile</span>}
            </div>
            <footer className="market-card-viewer-details">
              <Rarity value={previewCard.rarity_key} /><h3>{previewCard.name}</h3>
              <small>{previewCard.public_number ? `#${String(previewCard.public_number).padStart(2, "0")}` : "Carta fuori numerazione"}</small>
            </footer>
          </div>
        </div>
      )}
    </section>
  );
}
