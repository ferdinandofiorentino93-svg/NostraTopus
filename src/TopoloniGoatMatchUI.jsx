import { useEffect, useMemo, useState } from "react";

const PHASE_LABELS = {
  setup: "Preparazione",
  turn_start: "Inizio turno",
  resource: "Fase Aura",
  draw: "Fase di pescata",
  main: "Fase principale",
  battle_response: "Finestra di risposta",
  combat: "Combattimento",
  resolution: "Risoluzione",
  turn_end: "Fine turno",
  result: "Esito della partita",
  effect: "Risoluzione effetto"
};

function cardDescription(card) {
  return String(card?.description ?? card?.goat_effect_description ?? card?.effect_description ?? card?.effect_text ?? card?.ability_description ?? card?.rules_text ?? card?.oracle_text ?? "").trim();
}

function cardTypeLabel(card) {
  const type = String(card?.gameType ?? card?.game_type ?? card?.type ?? "").toLowerCase();
  if (type === "troop" || type === "truppa") return "Truppa";
  if (type === "spell") return "Spell";
  if (type === "event" || type === "evento") return "Evento";
  if (card?.rarity_key === "omega") return "Spell";
  return "Carta";
}

function cardNumber(card) {
  const number = card?.publicNumber ?? card?.public_number;
  return number == null ? "Outnumbered" : "#" + String(number).padStart(2, "0");
}

function cardImage(card, imageUrls) {
  if (!card) return "";
  if (card.imageUrl || card.image_url || card.artUrl) return card.imageUrl || card.image_url || card.artUrl;
  return card.storagePath || card.storage_path ? imageUrls?.[card.storagePath || card.storage_path] || "" : "";
}

function CardDetailDialog({ card, imageUrls, onClose }) {
  useEffect(() => {
    if (!card) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = event => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [card, onClose]);
  if (!card) return null;
  const description = cardDescription(card);
  const src = cardImage(card, imageUrls);
  const aura = card.auraCost ?? card.aura_cost;
  const omega = card.omega;
  const rarity = card.rarityLabel || card.rarity_key || card.rarity || "";
  return (
    <div className="topoloni-goat-card-dialog" role="dialog" aria-modal="true" aria-label={"Dettaglio carta " + (card.name || "Topoloni Goat")} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="topoloni-goat-card-dialog-shell">
        <header className="topoloni-goat-card-dialog-header">
          <div><span>TOPOLONI GOAT · DETTAGLIO CARTA</span><strong>{card.name || "Carta senza nome"}</strong></div>
          <button type="button" aria-label="Chiudi dettaglio carta" onClick={onClose}>×</button>
        </header>
        <div className="topoloni-goat-card-dialog-content">
          <div className="topoloni-goat-card-dialog-art">
            {src ? <img src={src} alt={card.name || "Illustrazione della carta"} /> : <div className="topoloni-goat-card-art-fallback">🃏<small>Illustrazione non disponibile</small></div>}
          </div>
          <aside className="topoloni-goat-card-dialog-info">
            <p className="topoloni-goat-card-dialog-kicker">SCHEDA DELLA CARTA</p>
            <h2>{card.name || "Carta senza nome"}</h2>
            <div className="topoloni-goat-card-dialog-meta"><span>{cardTypeLabel(card)}</span><span>{cardNumber(card)}</span>{rarity ? <span>{rarity}</span> : null}</div>
            <div className="topoloni-goat-card-stats">
              {aura != null ? <div><small>COSTO AURA</small><strong>{aura}</strong></div> : null}
              {omega != null ? <div><small>OMEGA</small><strong>{omega}</strong></div> : null}
            </div>
            <section className="topoloni-goat-card-effect">
              <h3>Effetto della carta</h3>
              <p>{description || "La descrizione dell’effetto non è ancora stata inserita nel catalogo Topoloni Goat. La carta è consultabile, ma il suo effetto non viene inventato né dedotto automaticamente."}</p>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}

export default function TopoloniGoatMatchUI({ gameState = null, playerId = null, imageUrls = {} }) {
  const [selectedCard, setSelectedCard] = useState(null);
  const player = useMemo(() => gameState?.players?.find(item => item.id === playerId) || null, [gameState, playerId]);
  const hand = player?.hand || [];
  const log = gameState?.log || [];
  const turns = useMemo(() => {
    const grouped = new Map();
    log.forEach((entry, index) => {
      const turn = Number(entry.turn) || 1;
      if (!grouped.has(turn)) grouped.set(turn, []);
      grouped.get(turn).push({ ...entry, _key: entry.id || String(index) });
    });
    return Array.from(grouped.entries()).sort((a, b) => a[0] - b[0]).map(([turn, entries]) => ({
      turn,
      phases: Array.from(entries.reduce((map, entry) => {
        const phase = entry.phase || (entry.type === "combat" ? "combat" : "main");
        if (!map.has(phase)) map.set(phase, []);
        map.get(phase).push(entry);
        return map;
      }, new Map()).entries()).map(([phase, events]) => ({ phase, label: events[0]?.phaseLabel || PHASE_LABELS[phase] || phase, events }))
    }));
  }, [log]);
  return (
    <section className="topoloni-goat-match-tools">
      <section className="topoloni-goat-match-hand">
        <div className="topoloni-goat-match-section-heading"><div><p className="topoloni-goat-eyebrow">CARTE PESCATE</p><h3>La tua mano</h3></div><span>{gameState ? hand.length + " carte" : "In attesa della partita"}</span></div>
        {gameState ? (hand.length ? <div className="topoloni-goat-hand-icons">{hand.map((card, index) => { const src = cardImage(card, imageUrls); return <button type="button" className="topoloni-goat-hand-card" key={card.instanceId || card.cardId || card.id || index} onClick={() => setSelectedCard(card)} aria-label={"Apri " + (card.name || "carta")} title={card.name || "Apri carta"}>{src ? <img src={src} alt="" /> : <span>🃏</span>}</button>; })}</div> : <p className="topoloni-goat-match-empty">Non hai carte in mano in questo momento.</p>) : <p className="topoloni-goat-match-empty">Qui compariranno soltanto le icone delle carte pescate durante la partita. Selezionando un’icona si aprirà la scheda completa.</p>}
      </section>
      <section className="topoloni-goat-match-chronicle">
        <div className="topoloni-goat-match-section-heading"><div><p className="topoloni-goat-eyebrow">REGISTRO DELLA PARTITA</p><h3>Cronaca turno per turno</h3></div><span>{gameState ? log.length + " eventi" : "Pronta per la partita"}</span></div>
        {gameState ? (turns.length ? <div className="topoloni-goat-chronicle-turns">{turns.map(turn => <article className="topoloni-goat-chronicle-turn" key={turn.turn}><h4>Turno {turn.turn}</h4>{turn.phases.map(group => <section className="topoloni-goat-chronicle-phase" key={group.phase}><h5>{group.label}</h5>{group.events.map(event => <div className={"topoloni-goat-chronicle-event type-" + (event.type || "info")} key={event._key}><p>{event.message}</p>{event.card ? <><button type="button" onClick={() => setSelectedCard(event.card)}>Dettagli carta: {event.card.name || "Apri carta"} ↗</button><small>{cardDescription(event.card) || "Descrizione dell’effetto non ancora presente nel catalogo."}</small></> : null}{event.cards?.length ? <div className="topoloni-goat-chronicle-card-list">{event.cards.map((card, cardIndex) => <button type="button" key={card.instanceId || card.id || cardIndex} onClick={() => setSelectedCard(card)}>{card.name || "Carta iniziale"}</button>)}</div> : null}{event.sourceCard ? <small>Effetto originato da: {event.sourceCard.name || "carta"}. {cardDescription(event.sourceCard)}</small> : null}</div>)}</section>)}</article>)}</div> : <p className="topoloni-goat-match-empty">La cronaca inizierà con la preparazione e il primo turno.</p>) : <p className="topoloni-goat-match-empty">La cronaca registrerà ogni fase, le pescate, le carte attivate, gli scontri e gli effetti risolti. Ogni carta citata potrà essere riaperta direttamente dal resoconto.</p>}
      </section>
      <CardDetailDialog card={selectedCard} imageUrls={imageUrls} onClose={() => setSelectedCard(null)} />
    </section>
  );
}