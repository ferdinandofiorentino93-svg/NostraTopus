// Preview branch: dedicated comic character assets are assembled before Vite builds.
import React from "react";

const PAGE_CONTEXT = {
  play: ["Gioca", "Gioca"], "card-hub": ["Carte", "Carte"], more: ["Altro", "Altro"],
  bets: ["Gioca", "Scommesse"], challenges: ["Gioca", "La Sfida"], wheel: ["Gioca", "La Ruota"],
  bingo: ["Gioca", "Bingo"], jumanji: ["Gioca", "JumanJi"], crosswords: ["Gioca", "Parole crociate"], predictions: ["Altro", "Topo Previsione"],
  bacheca: ["Altro", "Bacheca"], circolo: ["Altro", "Il Circolo"], store: ["Altro", "Strumentopoli"],
  lab: ["Altro", "Laboratorio"], archive: ["Altro", "Archivio"], watch: ["Altro", "Cosa guardo stasera?"],
  topoloni: ["Altro", "Topoloni K.O."], admin: ["Altro", "Amministrazione"], cards: ["Carte", "Carte collezionabili"],
  collection: ["Carte", "Catalogo personale"], preview: ["Carte", "Preview TCG"],
  "topoloni-goat": ["Carte", "Topoloni Goat"], special: ["Carte", "Caccia alle Special"],
  ranking: ["Classifica", "Classifica generale"]
};

const PAGE_SWITCHERS = {
  cards: {
    ariaLabel: "Navigazione delle carte",
    items: [{ id: "cards", label: "Carte collezionabili" }, { id: "collection", label: "Catalogo personale" }]
  },
  collection: {
    ariaLabel: "Navigazione delle carte",
    items: [{ id: "cards", label: "Carte collezionabili" }, { id: "collection", label: "Catalogo personale" }]
  },
  store: {
    ariaLabel: "Navigazione degli strumenti",
    items: [{ id: "store", label: "Strumentopoli" }, { id: "lab", label: "Laboratorio" }]
  },
  lab: {
    ariaLabel: "Navigazione degli strumenti",
    items: [{ id: "store", label: "Strumentopoli" }, { id: "lab", label: "Laboratorio" }]
  }
};

export function NavigationPageHeader({ tab, onHome, onNavigate }) {
  if (tab === "home" || ["play", "card-hub", "more"].includes(tab)) return null;
  const [group, title] = PAGE_CONTEXT[tab] || ["NostraTopus", "Sezione"];
  const switcher = PAGE_SWITCHERS[tab];
  return (
    <div className={switcher ? "nt-page-context has-switcher" : "nt-page-context"}>
      <div className="nt-page-context-main">
        <button type="button" className="nt-back-home" onClick={onHome} aria-label="Torna alla Home">⌂</button>
        <div className="nt-page-context-copy">
          <div className="nt-breadcrumb"><span>Home</span><span aria-hidden="true">›</span><span>{group}</span><span aria-hidden="true">›</span><strong>{title}</strong></div>
        </div>
      </div>
      {switcher && (
        <nav className="nt-context-switcher" aria-label={switcher.ariaLabel}>
          {switcher.items.map((item) => (
            <button key={item.id} type="button" aria-current={tab === item.id ? "page" : undefined} onClick={() => onNavigate(item.id)}>
              {item.label}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}

const destinations = [
  { id: "home", label: "Home", icon: "⌂", tone: "cyan", matches: ["home"] },
  { id: "play", label: "Gioca", icon: "⚔", tone: "red", matches: ["play", "bets", "challenges", "wheel", "bingo", "jumanji", "crosswords"] },
  { id: "card-hub", label: "Carte", icon: "▣", tone: "gold", matches: ["card-hub", "cards", "collection", "preview", "topoloni-goat", "special"] },
  { id: "ranking", label: "Classifica", icon: "♛", tone: "blue", matches: ["ranking"] },
  { id: "more", label: "Altro", icon: "•••", tone: "violet", matches: ["more", "predictions", "archive", "bacheca", "circolo", "store", "lab", "watch", "topoloni", "admin"] }
];

export function BottomNavigation({ tab, onNavigate }) {
  return (
    <nav className="nt-bottom-nav" aria-label="Navigazione principale">
      <div className="nt-nav-cabinet">
        <span className="nt-nav-side nt-nav-side--left" aria-hidden="true" />
        <span className="nt-nav-side nt-nav-side--right" aria-hidden="true" />
        <span className="nt-nav-top-rail" aria-hidden="true" />
        <span className="nt-nav-front-fascia" aria-hidden="true" />
        <span className="nt-nav-fastener nt-nav-fastener--tl" aria-hidden="true" />
        <span className="nt-nav-fastener nt-nav-fastener--tr" aria-hidden="true" />
        <span className="nt-nav-fastener nt-nav-fastener--bl" aria-hidden="true" />
        <span className="nt-nav-fastener nt-nav-fastener--br" aria-hidden="true" />
        <div className="nt-nav-deck">
          {destinations.map((item) => {
            const active = item.matches.includes(tab);
            return (
              <button key={item.id} type="button" className={`nt-nav-item nav-${item.tone}${active ? " is-active" : ""}`}
                aria-current={active ? "page" : undefined} onClick={() => onNavigate(item.id)}>
                <span className="nt-nav-control">
                  <span className="nt-nav-face">
                    <span className="nt-nav-icon" aria-hidden="true">{item.icon}</span>
                    <span className="nt-nav-label">{item.label}</span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}

function HubCard({ icon, title, description, onClick, locked = false }) {
  return (
    <button type="button" className={locked ? "nt-hub-link is-restricted" : "nt-hub-link"} onClick={onClick}>
      <span className="nt-hub-icon" aria-hidden="true">{icon}</span>
      <span className="nt-hub-copy"><strong>{title}</strong><small>{description}</small></span>
      {locked ? <span className="nt-restricted">RISERVATO</span> : <span className="nt-hub-chevron" aria-hidden="true">›</span>}
    </button>
  );
}

function HubGroup({ icon, title, children, tone = "violet" }) {
  return <section className={`nt-hub-group tone-${tone}`}><h2><span aria-hidden="true">{icon}</span>{title}</h2><div className="nt-hub-items">{children}</div></section>;
}

export function MoreHub({ onNavigate, isAdmin }) {
  return (
    <section className="nt-hub-page nt-more-page">
      <header className="nt-hub-intro"><div className="nt-breadcrumb"><span>Home</span><span aria-hidden="true">›</span><span>Altro</span></div><span className="nt-eyebrow">IL PORTALE DEI TOPOLONI</span><h2>Altro</h2><p>Tutti gli ambienti di NostraTopus, ordinati per destinazione.</p></header>
      <HubGroup icon="🔮" title="Previsioni e risultati" tone="violet">
        <HubCard icon="◉" title="Topo Previsione" description="Pronostici, sondaggi e Top Oscar" onClick={() => onNavigate("predictions")} />
        <HubCard icon="▤" title="Archivio" description="Rivedi le previsioni concluse" onClick={() => onNavigate("archive")} />
      </HubGroup>
      <HubGroup icon="✧" title="Comunità" tone="blue">
        <HubCard icon="☏" title="Il Circolo" description="Chat e discussioni in diretta" onClick={() => onNavigate("circolo")} />
        <HubCard icon="⚖" title="Bacheca" description="Scambi, avvisi e comunicazioni" onClick={() => onNavigate("bacheca")} />
      </HubGroup>
      <HubGroup icon="⚙" title="Strumenti" tone="cyan">
        <HubCard icon="✦" title="Strumentopoli" description="Negozio delle abilità" onClick={() => onNavigate("store")} />
        <HubCard icon="⚗" title="Laboratorio" description="Le tue abilità e i tuoi strumenti" onClick={() => onNavigate("lab")} />
      </HubGroup>
      <HubGroup icon="▣" title="Tempo libero" tone="violet">
        <HubCard icon="🎬" title="Cosa guardo stasera?" description="Film, serie e recensioni" onClick={() => onNavigate("watch")} />
        <HubCard icon="📖" title="Topoloni K.O." description="Tutti i capitoli del fumetto" onClick={() => onNavigate("topoloni")} />
      </HubGroup>
      {isAdmin && <HubGroup icon="♛" title="Amministrazione" tone="gold">
        <HubCard icon="⚙" title="Pannello Admin" description="Gestione di NostraTopus" locked onClick={() => onNavigate("admin")} />
      </HubGroup>}
    </section>
  );
}

export function PlayHub({ onNavigate }) {
  const modes = [
    { id: "bets", title: "Scommesse", description: "Pronostici e puntate in Aura", icon: "🪙", tone: "gold" },
    { id: "challenges", title: "La Sfida", description: "Giochi e duelli tra Topoloni", icon: "⚔", tone: "red" },
    { id: "wheel", title: "La Ruota", description: "Gira e conquista premi", icon: "🎡", tone: "violet" },
    { id: "bingo", title: "Bingo", description: "Partecipa alle estrazioni", icon: "🎱", tone: "blue" },
    { id: "jumanji", title: "Jumanji", description: "Il gioco dell'oca dei Topoloni", icon: "🎲", tone: "green" },
    { id: "crosswords", title: "Parole crociate", description: "300 griglie: 5 Aura d'ingresso, 100 in premio", icon: "🧩", tone: "pink" }
  ];

  return (
    <section className="nt-play-arcade">
      <header className="nt-play-hero">
        <div className="nt-play-hero-copy">
          <div className="nt-breadcrumb"><span>Home</span><span aria-hidden="true">›</span><strong>Gioca</strong></div>
          <span className="nt-comic-kicker">LE SFIDE DEL CIRCOLO</span>
          <h2>GIOCA</h2>
          <p className="nt-comic-speech">Scegli una sfida<br />e mettiti alla prova.</p>
        </div>
        <div className="nt-play-character-wrap">
          <img className="nt-play-character" src={import.meta.env.BASE_URL + "arcade-furiosa.webp"} alt="Lady Furiosa, la regina delle sfide del Circolo" loading="eager" />
          <span className="nt-play-burst" aria-hidden="true">?!</span>
        </div>
      </header>

      <section className="nt-game-board" aria-label="Modalità di gioco">
        <div className="nt-game-board-heading">
          <span className="nt-game-board-bolt" aria-hidden="true">⚡</span>
          <h3>SELEZIONA LA TUA SFIDA</h3>
          <span className="nt-game-board-subtitle">6 MODALITÀ</span>
        </div>
        <div className="nt-game-mode-grid">
          {modes.map((mode, index) => (
            <button
              type="button"
              key={mode.id}
              className={`nt-game-mode nt-game-mode-${mode.tone}`}
              onClick={() => onNavigate(mode.id)}
            >
              <span className="nt-game-mode-icon" aria-hidden="true">{mode.icon}</span>
              <span className="nt-game-mode-copy">
                <strong>{mode.title}</strong>
                <small>{mode.description}</small>
              </span>
              <span className="nt-game-mode-arrow" aria-hidden="true">›</span>
              <span className="nt-game-mode-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
            </button>
          ))}
        </div>
        <div className="nt-game-board-footer"><span>PLAYER 1</span><span>INSERISCI LA TUA PROSSIMA MOSSA</span><span>READY!</span></div>
      </section>
    </section>
  );
}

export function CardsHub({ onNavigate, isAdmin, canUseGoat }) {
  return (
    <section className="nt-hub-page nt-cards-page">
      <header className="nt-hub-intro"><div className="nt-breadcrumb"><span>Home</span><span aria-hidden="true">›</span><span>Carte</span></div><span className="nt-eyebrow">IL TUO ALBUM</span><h2>Carte</h2><p>Esplora, raccogli e gioca con le carte del Circolo.</p></header>
      <HubGroup icon="▣" title="La collezione" tone="violet">
        <HubCard icon="▤" title="Carte collezionabili" description="Esplora l'espansione Before The K.O." onClick={() => onNavigate("cards")} />
        <HubCard icon="▣" title="Catalogo personale" description="Le carte che hai raccolto" onClick={() => onNavigate("collection")} />
        <HubCard icon="✦" title="Caccia alle Special" description="Ultimi ritrovamenti e classifica Special" onClick={() => onNavigate("special")} />
        {isAdmin && <HubCard icon="▧" title="Preview TCG" description="Strumenti di anteprima del catalogo" onClick={() => onNavigate("preview")} />}
      </HubGroup>
      {canUseGoat && <HubGroup icon="♛" title="Gioco di carte" tone="gold">
        <HubCard icon="🃏" title="Topoloni Goat" description="Il TCG dei Topoloni" locked onClick={() => onNavigate("topoloni-goat")} />
      </HubGroup>}
    </section>
  );
}

export function SpecialFindHub({ latestSpecialFind, specialFindLeaderboard }) {
  return (
    <section className="dashboard-section special-find-dashboard" aria-label="Classifica e ultime Special">
      <div className="section-title-row"><div><p className="section-kicker">CACCIA ALLE SPECIAL</p><h2>Le Special del Circolo</h2><p className="section-hint">Gli ultimi ritrovamenti e la classifica storica delle Special sbustate.</p></div><span className="section-symbol ranking-symbol" aria-hidden="true">✦</span></div>
      <div className="special-find-home-grid">
        <article className="special-find-latest-card"><div className="special-find-card-heading"><span>ULTIMA SPECIAL SBUSTATA</span></div>
          {latestSpecialFind ? <div className="special-find-latest-content">
            {latestSpecialFind.storage_path && <img className="special-find-latest-image" src={latestSpecialFind.imageUrl || ""} alt={latestSpecialFind.card_name || "Carta Special"} loading="lazy" />}
            <div className="special-find-latest-copy"><p className="section-kicker">RITROVAMENTO PIÙ RECENTE</p><h3>{latestSpecialFind.card_name}</h3><p>Sbustata da <strong>{latestSpecialFind.username}</strong></p><time dateTime={latestSpecialFind.found_at}>{new Date(latestSpecialFind.found_at).toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" })}</time></div>
          </div> : <div className="special-find-empty"><span aria-hidden="true">✦</span><strong>Nessuna Special ancora trovata</strong><p>Il prossimo ritrovamento apparirà qui.</p></div>}
        </article>
        <article className="special-find-ranking-card"><div className="special-find-card-heading"><span>CLASSIFICA STORICA</span><strong>{specialFindLeaderboard.reduce((sum, player) => sum + Number(player.total_found || 0), 0)} Special trovate</strong></div>
          {specialFindLeaderboard.length > 0 ? <ol className="special-find-ranking-list">{specialFindLeaderboard.map((player, index) => <li className="special-find-ranking-row" key={player.username}><span className="special-find-rank-number">{index + 1}</span><div className="special-find-ranking-player"><strong>{player.username}</strong><small>{player.last_found_at ? "Ultima: " + new Date(player.last_found_at).toLocaleDateString("it-IT") : "Ancora nessun ritrovamento"}</small></div><strong className="special-find-count">{player.total_found} ✦</strong></li>)}</ol> : <div className="special-find-empty"><strong>Classifica in caricamento</strong><p>I ritrovamenti registrati compariranno qui.</p></div>}
        </article>
      </div>
    </section>
  );
}
