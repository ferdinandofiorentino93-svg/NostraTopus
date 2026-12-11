import { useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase";
import "./personal-card-catalog.css";

const BUCKET = "collectible-cards";
const TOTAL_CARDS = 90;

const RARITY_LABELS = {
  "non-dignitosa": "Non Dignitosa",
  dignitosa: "Dignitosa",
  cmp: "CMP",
  profetica: "Profetica"
};

function hasCompleteCardSet(cards) {
  if (!Array.isArray(cards) || cards.length !== TOTAL_CARDS) return false;
  const numbers = new Set(cards.map((card) => Number(card.public_number)));
  if (numbers.size !== TOTAL_CARDS) return false;
  for (let number = 1; number <= TOTAL_CARDS; number += 1) {
    if (!numbers.has(number)) return false;
  }
  return cards.every((card) => typeof card.storage_path === "string" && card.storage_path.trim());
}

function getCardImageUrl(path) {
  if (!path || !supabase) return "";
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

export default function PersonalCardCatalog() {
  const [catalogCards, setCatalogCards] = useState([]);
  const [ownedCards, setOwnedCards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadCollection() {
    if (!supabase) {
      setError("Connessione al catalogo non disponibile.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const [catalogResult, collectionResult] = await Promise.all([
        supabase
          .from("collectible_cards")
          .select("id,name,public_number,rarity_key,storage_path")
          .order("public_number", { ascending: true }),
        supabase
          .from("user_collectible_cards")
          .select("card_id,quantity")
      ]);

      if (catalogResult.error) throw catalogResult.error;
      if (collectionResult.error) throw collectionResult.error;

      setCatalogCards(catalogResult.data || []);
      setOwnedCards(collectionResult.data || []);
    } catch (loadError) {
      setError(loadError.message || "Non è stato possibile caricare il tuo catalogo personale.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadCollection();
  }, []);

  const collectionUnlocked = hasCompleteCardSet(catalogCards);
  const cardsByNumber = useMemo(
    () => new Map(catalogCards.map((card) => [Number(card.public_number), card])),
    [catalogCards]
  );
  const ownedByCardId = useMemo(
    () => new Map((collectionUnlocked ? ownedCards : []).map((card) => [card.card_id, Number(card.quantity) || 0])),
    [ownedCards, collectionUnlocked]
  );

  const slots = Array.from({ length: TOTAL_CARDS }, (_, index) => {
    const publicNumber = index + 1;
    const card = cardsByNumber.get(publicNumber) || null;
    const quantity = card ? (ownedByCardId.get(card.id) || 0) : 0;
    return {
      publicNumber,
      card,
      quantity,
      status: !card ? "upcoming" : quantity > 0 ? "owned" : "missing"
    };
  });

  const registeredCount = catalogCards.length;
  const ownedCount = catalogCards.filter((card) => (ownedByCardId.get(card.id) || 0) > 0).length;
  const missingCount = Math.max(0, registeredCount - ownedCount);
  const notReleasedCount = Math.max(0, TOTAL_CARDS - registeredCount);
  const progress = registeredCount > 0 ? (ownedCount / registeredCount) * 100 : 0;
  const totalCopies = (collectionUnlocked ? ownedCards : []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);

  return (
    <section className="dashboard-section personal-card-catalog">
      <div className="section-title-row personal-card-catalog-heading">
        <div>
          <p className="section-kicker">BEFORE THE K.O. · ALBUM PERSONALE</p>
          <h2>Il mio catalogo</h2>
          <p className="section-hint">Novanta posizioni fisse: ogni carta occupa il posto del proprio numero, dal primo all’ultimo.</p>
        </div>
        <button type="button" className="personal-catalog-refresh" onClick={loadCollection} disabled={loading}>
          {loading ? "Aggiornamento…" : "Aggiorna catalogo"}
        </button>
      </div>

      {!collectionUnlocked && (
        <p className="personal-catalog-lock-note" role="status">
          ALBUM IN MODALITÀ DI PROVA · {catalogCards.filter((card) => card.storage_path).length}/90 carte complete.
          Le copie resteranno nascoste e non verranno assegnate finché tutti i 90 numeri non avranno la propria immagine.
        </p>
      )}

      <div className="personal-catalog-stats">
        <article className="personal-catalog-stat">
          <span>CARTE DISTINTE POSSEDUTE</span>
          <strong>{ownedCount}<small> / {registeredCount}</small></strong>
        </article>
        <article className="personal-catalog-stat">
          <span>CARTE MANCANTI</span>
          <strong>{missingCount}</strong>
        </article>
        <article className="personal-catalog-stat">
          <span>POSIZIONI DA CARICARE</span>
          <strong>{notReleasedCount}<small> / 90</small></strong>
        </article>
        <article className="personal-catalog-stat">
          <span>COPIE TOTALI</span>
          <strong>{totalCopies}</strong>
        </article>
      </div>

      <div className="personal-catalog-progress">
        <div className="personal-catalog-progress-copy">
          <strong>Completamento della collezione pubblicata</strong>
          <span>{ownedCount} di {registeredCount} carte</span>
        </div>
        <div className="personal-catalog-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax={registeredCount || 1} aria-valuenow={ownedCount}>
          <span style={{ width: progress + "%" }} />
        </div>
        <small>Il catalogo mantiene sempre tutte le 90 posizioni. Le carte non ancora inserite rimangono vuote, senza spostare quelle successive.</small>
      </div>

      <div className="personal-catalog-legend" aria-label="Legenda stati carte">
        <span><i className="owned" /> Posseduta</span>
        <span><i className="missing" /> Mancante</span>
        <span><i className="upcoming" /> Da caricare</span>
      </div>

      {error && <div className="personal-catalog-error" role="alert">{error}</div>}
      {loading && <div className="loading-panel"><span className="loading-spinner" /> Sto ordinando le novanta carte…</div>}

      {!loading && (
        <div className="personal-catalog-grid" aria-label="Catalogo delle 90 carte in ordine numerico">
          {slots.map((slot) => {
            const card = slot.card;
            const imageUrl = card?.storage_path && slot.status === "owned" ? getCardImageUrl(card.storage_path) : "";
            const stateLabel = slot.status === "owned"
              ? `Posseduta · ${slot.quantity} copie`
              : slot.status === "missing"
                ? "Mancante"
                : "Da caricare";

            return (
              <article
                key={slot.publicNumber}
                className={`personal-catalog-card-slot ${slot.status}`}
                aria-label={`Numero ${slot.publicNumber}: ${card?.name || "carta non ancora caricata"}, ${stateLabel}`}
              >
                <div className="personal-catalog-art">
                  {imageUrl ? (
                    <img src={imageUrl} alt={card.name} loading="lazy" />
                  ) : (
                    <div className="personal-catalog-empty-art" aria-hidden="true">
                      <span>{card ? "✧" : "＋"}</span>
                    </div>
                  )}
                  <span className="personal-catalog-number">{String(slot.publicNumber).padStart(2, "0")}</span>
                  {slot.status === "owned" && <span className="personal-catalog-owned-mark">✓</span>}
                  {slot.status === "missing" && <span className="personal-catalog-missing-mark">×</span>}
                </div>
                <div className="personal-catalog-card-info">
                  <strong title={card?.name || `Carta ${slot.publicNumber}`}>
                    {card?.name || "In arrivo"}
                  </strong>
                  {card && <small className={`personal-catalog-rarity rarity-${card.rarity_key}`}>{RARITY_LABELS[card.rarity_key] || card.rarity_key}</small>}
                  <span className={`personal-catalog-state state-${slot.status}`}>
                    {slot.status === "owned" ? `Posseduta ×${slot.quantity}` : slot.status === "missing" ? "Mancante" : "Da caricare"}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
