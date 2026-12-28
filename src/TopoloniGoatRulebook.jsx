import { GAME_RULES } from "./topoloni-goat-engine.js";

const sections = [
  {
    number: "01",
    title: "Preparare la partita",
    body: [
      `Il mazzo contiene esattamente ${GAME_RULES.maxDeckSize} carte: ${GAME_RULES.requiredDeckTroops} Truppe, ${GAME_RULES.requiredDeckSpells} Spell e ${GAME_RULES.requiredDeckEvents} Eventi. Ogni Spell e ogni Evento può comparire una sola volta.`,
      "Scegli anche 1 Commander Profetica Outnumbered: è aggiuntivo e non occupa uno dei 20 posti.",
      `Ogni giocatore parte con ${GAME_RULES.startingShields} scudi e ${GAME_RULES.startingHand} carte. La moneta decide chi inizia. Prima della partita puoi fare fino a 2 Mulligan, sostituendo al massimo 2 carte per volta.`
    ]
  },
  {
    number: "02",
    title: "Turno e Aura",
    body: [
      "Il turno segue quest'ordine: prima fase principale → battaglia (facoltativa) → seconda fase principale → fine turno.",
      `All'inizio del tuo turno stappi l'Aura spesa, guadagni ${GAME_RULES.auraPerTurn} Aura e peschi 1 carta. Nel primo turno del secondo giocatore il guadagno è di ${GAME_RULES.secondPlayerFirstTurnAura} Aura. Il limite è ${GAME_RULES.maxAura} Aura totali.`,
      "L'Aura spesa si tappa e torna disponibile all'inizio del tuo turno successivo. Il costo di ogni carta è indicato sulla carta stessa."
    ]
  },
  {
    number: "03",
    title: "Carte e campo",
    body: [
      `Puoi avere fino a ${GAME_RULES.maxTroops} Truppe sul campo. Le Truppe e le Spell si pagano in Aura; gli Eventi costano 0 Aura.`,
      "Gli Eventi entrano nella Zona Evento condivisa: quando ne giochi uno, sostituisce quello precedente.",
      "Il Commander ha un'abilità passiva e un effetto quando entra in campo. Per schierarlo paghi il suo costo Aura e occupa uno slot Truppa. La passiva resta attiva finché non viene distrutto."
    ]
  },
  {
    number: "04",
    title: "Evocare le Truppe",
    body: [
      "Dignitosa: rivela un'altra Truppa della stessa famiglia dalla tua mano, dal campo o dal cimitero. La carta rivelata resta dov'è.",
      "CMP: rivela una Truppa Dignitosa o Non Dignitosa della stessa famiglia.",
      "Profetica: rimischia nel tuo mazzo 2 Truppe della stessa famiglia, scelte tra mano, campo e cimitero."
    ]
  },
  {
    number: "05",
    title: "Attacchi e combattimenti",
    body: [
      "Nel primo turno non si attacca. In seguito ogni Truppa (anche il Commander schierato) può attaccare una volta per turno, salvo effetti che concedono attacchi extra.",
      "Tra due Truppe si confronta l'Omega effettiva: quella più alta distrugge quella più bassa; in caso di parità vengono distrutte entrambe. Non esistono danni parziali.",
      "Puoi attaccare direttamente gli scudi solo se l'avversario non ha Truppe o Commander sul campo, salvo abilità che permettono di ignorare questa protezione."
    ]
  },
  {
    number: "06",
    title: "Spell, Eventi e risposte",
    body: [
      "Le Spell si giocano nella propria fase principale oppure, se previsto dal loro effetto, durante la risposta a un attacco. Gli Eventi si giocano nella propria fase principale.",
      "Quando dichiari un attacco, il difensore ha per primo la possibilità di rispondere con una Spell; poi la priorità passa all'attaccante. I giocatori si alternano.",
      "Quando entrambi passano di seguito, le Spell si risolvono dall'ultima giocata alla prima. Leggi sempre il testo della carta: alcuni effetti modificano o annullano il combattimento."
    ]
  },
  {
    number: "07",
    title: "Come si vince",
    body: [
      "Vinci quando gli scudi avversari arrivano a zero. Un attacco diretto toglie 1 scudo.",
      "Se entrambi i mazzi finiscono, vince chi ha più scudi; se sono pari, la partita termina in pareggio.",
      "In Single Player scegli il tuo mazzo: il computer prepara un avversario cercando sinergie tra carte e Commander. La Ranked, quando attiva, parte da 0 punti; a parità di punti Goat decide la classifica generale NostraTopus."
    ]
  }
];

export default function TopoloniGoatRulebook() {
  return (
    <section className="topoloni-goat-rulebook">
      <header className="topoloni-goat-rulebook-hero">
        <p className="topoloni-goat-eyebrow">TOPOLONI GOAT · REGOLAMENTO</p>
        <h2>Le regole in breve</h2>
        <p>Le informazioni essenziali per iniziare a giocare. Per le abilità particolari, segui sempre il testo della carta.</p>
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
        <strong>Ricorda:</strong> l'Omega può cambiare per effetto di Truppe, Spell, Eventi o Commander. Per il combattimento conta sempre il valore mostrato sul campo al momento dell'attacco.
      </p>
    </section>
  );
}
