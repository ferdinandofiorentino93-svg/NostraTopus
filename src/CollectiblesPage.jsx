import { useEffect, useState } from "react";
import "./collectibles.css";

const RARITIES = [
  { id: "non-dignitosa", name: "Non dignitosa", rate: 70, color: "#a7adb9", description: "La rarità più frequente del Pacchetto Base." },
  { id: "dignitosa", name: "Dignitosa", rate: 27, color: "#60b6e8", description: "Una carta meno comune, con una cornice più luminosa." },
  { id: "cmp", name: "CMP", rate: 2.5, color: "#b28aff", description: "Una presenza molto rara nel pacchetto." },
  { id: "profetica", name: "Profetica", rate: 0.5, color: "#f1c873", description: "La rarità più difficile da trovare." }
];

function rollRarity() {
  const roll = Math.random() * 100;
  if (roll < 70) return RARITIES[0];
  if (roll < 97) return RARITIES[1];
  if (roll < 99.5) return RARITIES[2];
  return RARITIES[3];
}

function createDemoCards() {
  return [
    { rarity: RARITIES[0] },
    { rarity: RARITIES[0] },
    { rarity: rollRarity() },
    { rarity: rollRarity() },
    { rarity: rollRarity() }
  ];
}

export default function CollectiblesPage() {
  const [demoCards, setDemoCards] = useState([]);
  const [revealed, setRevealed] = useState(0);
  const [opening, setOpening] = useState(false);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    if (!opening) return undefined;
    if (revealed >= demoCards.length) {
      const finishTimer = window.setTimeout(() => { setOpening(false); setOpened(true); }, 520);
      return () => window.clearTimeout(finishTimer);
    }
    const timer = window.setTimeout(() => setRevealed((value) => value + 1), 720);
    return () => window.clearTimeout(timer);
  }, [opening, revealed, demoCards.length]);

  function startDemoOpening() {
    setDemoCards(createDemoCards());
    setRevealed(0);
    setOpened(false);
    setOpening(true);
  }

  return (
    <section className="dashboard-section collectible-page">
      <div className="section-title-row collectible-title-row">
        <div>
          <p className="section-kicker">LA COLLEZIONE DEI TOPOLONI</p>
          <h2>Before The K.O.</h2>
          <p className="section-hint">La prima espansione di carte collezionabili di NostraTopus.</p>
        </div>
        <span className="section-symbol collectible-title-symbol">✦</span>
      </div>

      <div className="collectible-hero">
        <div className="collectible-pack-frame">
          <div className="collectible-pack-glow" />
          <img className="collectible-pack-image" src={import.meta.env.BASE_URL + "before-the-ko-pack.jpg"} alt="Busta della prima espansione Before The K.O. con Mary Holmes" />
          <span className="collectible-pack-edition">ESPANSIONE I</span>
        </div>
        <div className="collectible-hero-copy">
          <p className="collectible-overline">NOSTRATOPUS PRESENTA</p>
          <h3>Before <em>The</em> K.O.</h3>
          <p className="collectible-lead">Personaggi originali, atmosfere investigative e un tocco di follia. Una collezione da scoprire carta dopo carta.</p>
          <div className="collectible-pack-facts">
            <div><strong>5</strong><span>CARTE PER BUSTA</span></div>
            <div><strong>4</strong><span>LIVELLI DI RARITÀ</span></div>
            <div><strong>1–90</strong><span>NUMERI PER IL BINGO</span></div>
          </div>
          <div className="collectible-actions">
            <button type="button" className="primary collectible-open-button" onClick={startDemoOpening} disabled={opening}>
              {opening ? "Sbusto in corso…" : opened ? "Apri un'altra anteprima" : "Prova lo sbusto"} <span aria-hidden="true">✦</span>
            </button>
            <span className="collectible-demo-note">Anteprima animata · nessuna carta viene salvata</span>
          </div>
          <div className="collectible-buy-status">
            <span className="collectible-lock">◇</span>
            <div>
              <strong>Acquisti con Punti Aura non ancora attivi</strong>
              <p>Il negozio si aprirà quando il catalogo completo sarà stato caricato e verificato.</p>
            </div>
            <span className="collectible-coming-soon">IN PREPARAZIONE</span>
          </div>
        </div>
      </div>

      {(opening || opened) && (
        <section className={"collectible-opening-panel " + (opening ? "is-opening" : "is-opened")} aria-live="polite">
          <div className="collectible-opening-heading">
            <div>
              <p className="section-kicker">IL MOMENTO DELLO SBUSTO</p>
              <h3>{opening ? "Le carte stanno emergendo…" : "Pacchetto aperto"}</h3>
            </div>
            <span className="collectible-opening-counter">{Math.min(revealed, 5)} / 5</span>
          </div>
          <div className="collectible-opening-stage">
            <div className={"collectible-opening-pack " + (opening ? "collectible-pack-shake" : "collectible-pack-faded")}>
              <img src={import.meta.env.BASE_URL + "before-the-ko-pack.jpg"} alt="" />
              <span>BEFORE THE K.O.</span>
            </div>
            <div className="collectible-demo-cards">
              {Array.from({ length: 5 }, (_, index) => {
                const card = demoCards[index];
                const isRevealed = index < revealed;
                return (
                  <article
                    className={"collectible-demo-card " + (isRevealed ? "revealed" : "waiting") + (card ? " rarity-" + card.rarity.id : "")}
                    key={"demo-card-" + index}
                    style={card ? { "--rarity-color": card.rarity.color } : undefined}
                  >
                    {isRevealed && card ? (
                      <div className="collectible-card-face">
                        <span className="collectible-card-number">NUMERO DA ASSEGNARE</span>
                        <strong className="collectible-card-question">?</strong>
                        <span className="collectible-card-demo-label">CARTA DEMO</span>
                        <span className="collectible-card-rarity">{card.rarity.name}</span>
                        <small>Illustrazione e numero in arrivo</small>
                      </div>
                    ) : (
                      <div className="collectible-card-back">
                        <span className="collectible-card-back-mark">N</span>
                        <small>SIGILLO DEL CIRCOLO</small>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
          <p className="collectible-opening-footnote">
            Questa è una simulazione visiva: le rarità vengono mostrate secondo i pull rate previsti,
            ma non esistono ancora carte reali da assegnare alla collezione.
          </p>
        </section>
      )}

      <section className="collectible-rarity-section">
        <div className="collectible-section-heading">
          <div><p className="section-kicker">LE QUATTRO RARITÀ</p><h3>Quanto è dignitosa la tua pescata?</h3></div>
          <span className="collectible-section-index">01 / 03</span>
        </div>
        <p className="collectible-section-intro">
          Il Pacchetto Base contiene sempre cinque carte. Le prime due sono garantite
          <strong> Non dignitose</strong>; le altre tre vengono determinate casualmente con i pull rate qui sotto.
        </p>
        <div className="collectible-rarity-grid">
          {RARITIES.map((rarity, index) => (
            <article className={"collectible-rarity-card rarity-" + rarity.id} key={rarity.id} style={{ "--rarity-color": rarity.color }}>
              <span className="collectible-rarity-index">0{index + 1}</span>
              <span className="collectible-rarity-glyph" aria-hidden="true">{["◇", "✧", "✷", "♛"][index]}</span>
              <h4>{rarity.name}</h4>
              <strong className="collectible-rarity-rate">{String(rarity.rate).replace(".", ",")}%</strong>
              <p>{rarity.description}</p>
              <span className="collectible-rarity-meter"><i style={{ width: rarity.rate + "%" }} /></span>
              <small>PULL RATE DELLO SLOT LIBERO</small>
            </article>
          ))}
        </div>
        <div className="collectible-rules-strip">
          <div><strong>2 carte</strong><span>Non dignitose garantite</span></div>
          <div><strong>3 carte</strong><span>Estratte con i pull rate</span></div>
          <div><strong>Doppioni</strong><span>Ammessi anche nella stessa busta</span></div>
        </div>
        <p className="collectible-rarity-clarifier">
          Le percentuali si applicano a ciascuna delle tre estrazioni libere, non a tutte e cinque le carte.
          CMP e Profetica sono quindi molto rare.
        </p>
      </section>

      <section className="collectible-bingo-section">
        <div className="collectible-section-heading">
          <div><p className="section-kicker">IL PROGETTO SUCCESSIVO</p><h3>Le carte preparano il Bingo</h3></div>
          <span className="collectible-section-index">02 / 03</span>
        </div>
        <div className="collectible-bingo-layout">
          <div className="collectible-bingo-number">
            <span>IL CATALOGO</span><strong>1—90</strong><small>90 numeri · 90 carte uniche</small>
          </div>
          <div className="collectible-bingo-copy">
            <p>Ogni carta del catalogo avrà un numero identificativo fisso, da 1 a 90. Lo stesso personaggio conserverà sempre lo stesso numero per tutti i giocatori e per ogni sua copia.</p>
            <ul>
              <li>Le copie doppie aumentano il numero di esemplari posseduti, non i numeri distinti.</li>
              <li>La futura estrazione del Bingo userà i numeri da 1 a 90.</li>
              <li>La collezione permetterà di verificare quali numeri sono in possesso di ciascun giocatore.</li>
            </ul>
            <p className="collectible-bingo-note">Il Bingo non è ancora attivo: per ora prepariamo il catalogo e il collegamento tra carte, numeri e collezioni.</p>
          </div>
        </div>
      </section>

      <section className="collectible-roadmap-section">
        <div className="collectible-section-heading">
          <div><p className="section-kicker">PRIMA DI APRIRE IL NEGOZIO</p><h3>La collezione prende forma</h3></div>
          <span className="collectible-section-index">03 / 03</span>
        </div>
        <div className="collectible-roadmap">
          <div className="collectible-roadmap-step complete"><span>✓</span><div><strong>Identità grafica della busta</strong><small>Before The K.O. · Mary Holmes · stile acquerellato</small></div></div>
          <div className="collectible-roadmap-step complete"><span>✓</span><div><strong>Regole del Pacchetto Base</strong><small>5 carte · pull rate · doppioni ammessi</small></div></div>
          <div className="collectible-roadmap-step pending"><span>03</span><div><strong>Caricamento delle 90 carte</strong><small>Illustrazioni, nomi, rarità e numeri del catalogo</small></div></div>
          <div className="collectible-roadmap-step pending"><span>04</span><div><strong>Attivazione degli acquisti</strong><small>Negozio e pagamento con Punti Aura</small></div></div>
          <div className="collectible-roadmap-step pending"><span>05</span><div><strong>Collezione personale e Bingo</strong><small>Copie possedute, numeri raccolti e futura estrazione</small></div></div>
        </div>
      </section>
    </section>
  );
}
