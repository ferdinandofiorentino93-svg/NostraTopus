import { GAME_RULES } from "./topoloni-goat-engine.js";

const sections = [
  {
    number: "01",
    title: "Mazzo e partenza",
    body: [
      `Prepara un mazzo di ${GAME_RULES.maxDeckSize} carte: ${GAME_RULES.requiredDeckTroops} Truppe, ${GAME_RULES.requiredDeckSpells} Spell e ${GAME_RULES.requiredDeckEvents} Eventi. Puoi inserire una sola copia di ogni Spell e di ogni Evento.`,
      "Scegli 1 Commander Profetica Outnumbered: è aggiuntivo e non conta nelle 20 carte.",
      `Ogni giocatore inizia con ${GAME_RULES.startingHand} carte e ${GAME_RULES.startingShields} scudi. Il lancio della moneta decide chi inizia. Prima di cominciare puoi fare fino a ${GAME_RULES.mulliganAttempts} Mulligan, cambiando al massimo ${GAME_RULES.mulliganMaxCards} carte per volta.`
    ]
  },
  {
    number: "02",
    title: "Turno e Aura",
    body: [
      "Il turno è: prima fase principale → battaglia facoltativa → seconda fase principale → fine turno.",
      `All'inizio del turno peschi 1 carta e guadagni Aura: ${GAME_RULES.auraPerTurn} normalmente, ${GAME_RULES.secondPlayerFirstTurnAura} per il secondo giocatore al suo primo turno. Puoi avere al massimo ${GAME_RULES.maxAura} Aura.`,
      "L'Aura spesa torna disponibile all'inizio del tuo turno successivo. Il costo è indicato su ogni carta."
    ]
  },
  {
    number: "03",
    title: "Carte e campo",
    body: [
      `Puoi avere fino a ${GAME_RULES.maxTroops} personaggi sul campo, Commander compreso. Truppe, Spell e Commander si pagano in Aura; gli Eventi costano 0 e sostituiscono l'Evento precedente nella Zona Evento condivisa.`,
      "Il Commander parte nella propria zona: puoi schierarlo pagando il costo indicato. Quando è sul campo occupa uno slot e può essere attaccato.",
      "Per evocare: Dignitosa rivela una Truppa della stessa famiglia; CMP rivela una Dignitosa o Non Dignitosa della stessa famiglia; Profetica rimischia nel mazzo 2 Truppe della stessa famiglia prese da mano, campo o cimitero."
    ]
  },
  {
    number: "04",
    title: "Attacchi e combattimenti",
    body: [
      "Non si attacca nel primo turno della partita. Dal secondo, ogni Truppa e Commander sul campo può attaccare una volta per turno, salvo abilità che concedono attacchi extra.",
      "Quando due personaggi combattono, si confronta la loro Omega effettiva: chi ha il valore più alto distrugge l'altro; in caso di parità vengono distrutti entrambi. Alcune abilità possono modificare l'Omega o distruggere direttamente il bersaglio: conta sempre il testo della carta.",
      "Puoi attaccare gli scudi solo se l'avversario non ha personaggi sul campo, salvo abilità che permettono di ignorare questa protezione. Un attacco diretto toglie 1 scudo."
    ]
  },
  {
    number: "05",
    title: "Spell e risposte",
    body: [
      "Le Spell si giocano nella tua fase principale oppure, se previsto, durante un attacco. Gli Eventi si giocano nella tua fase principale.",
      "Quando dichiari un attacco, il difensore può rispondere per primo con una Spell; poi la priorità passa all'attaccante. Se entrambi passano, le Spell si risolvono dall'ultima giocata alla prima."
    ]
  },
  {
    number: "06",
    title: "Come si vince",
    body: [
      "Vinci quando gli scudi avversari arrivano a zero.",
      "Se entrambi i mazzi finiscono, vince chi ha più scudi; se sono pari, la partita finisce in pareggio."
    ]
  }
];

export default function TopoloniGoatRulebook() {
  return (
    <section className="topoloni-goat-rulebook">
      <header className="topoloni-goat-rulebook-hero">
        <p className="topoloni-goat-eyebrow">TOPOLONI GOAT · REGOLAMENTO</p>
        <h2>Le regole in breve</h2>
        <p>Le regole essenziali per giocare. Per i casi particolari e gli effetti speciali, fa sempre fede il testo della carta.</p>
      </header>

      <div className="topoloni-goat-rules-grid">
        {sections.map((section) => (
          <article className="topoloni-goat-rule-card" key={section.number}>
            <div className="topoloni-goat-rule-card-heading">
              <span>{section.number}</span>
              <h3>{section.title}</h3>
            </div>
            {section.body.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </article>
        ))}
      </div>

      <p className="topoloni-goat-rulebook-note">
        <strong>Modalità:</strong> puoi giocare in Single Player contro il computer, che costruisce un mazzo cercando sinergie, oppure in Multiplayer. In Ranked, quando attiva, si parte da 0 punti; a pari punti Goat decide il punteggio globale NostraTopus.
      </p>
    </section>
  );
}
