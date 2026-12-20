import { GAME_RULES } from "./topoloni-goat-engine.js";

const sections = [
  {
    number: "01",
    title: "Obiettivo e preparazione",
    body: [
      `Topoloni Goat si gioca in due. Ogni giocatore comincia con ${GAME_RULES.startingShields} scudi e una mano iniziale di ${GAME_RULES.startingHand} carte. Il motore applica anche la pesca all’apertura del primo turno: il giocatore che inizia pesca subito una carta aggiuntiva.`,
      "Per vincere bisogna portare gli scudi dell'avversario a zero. Un danno diretto riduce gli scudi di 1; quando un giocatore arriva a zero, la partita termina."
    ]
  },
  {
    number: "02",
    title: "Turno e Aura",
    body: [
      `All'inizio del proprio turno il giocatore pesca 1 carta e guadagna ${GAME_RULES.auraPerTurn} punto Aura.`,
      "L'Aura è la risorsa usata per giocare le carte: ogni carta indica il proprio costo e il giocatore deve avere Aura sufficiente. Quando gioca una carta, paga il relativo costo.",
      "Nel motore attuale l'Aura non spesa resta disponibile e non è previsto un tetto massimo. Questo comportamento è provvisorio finché non viene confermato."
    ]
  },
  {
    number: "03",
    title: "Valori delle carte",
    body: [
      "Aura indica il costo necessario per giocare una carta.",
      "Omega è il valore unico delle Truppe: rappresenta contemporaneamente attacco e costituzione/vita. Il valore viene confrontato durante gli scontri tra Truppe."
    ]
  },
  {
    number: "04",
    title: "Truppe",
    body: [
      `Le Truppe occupano uno dei ${GAME_RULES.maxTroops} slot disponibili sul campo. Servono ad attaccare le Truppe avversarie e a proteggere gli scudi.`,
      "Quando due Truppe si scontrano, si confrontano i loro valori Omega. La Truppa con Omega superiore distrugge quella con Omega inferiore.",
      "Non esistono danni cumulativi: non si sottraggono punti Omega e non si conserva un danno parziale. La Truppa che sopravvive mantiene il proprio Omega originale."
    ]
  },
  {
    number: "05",
    title: "Classificazione delle carte",
    body: [
      "Le Truppe ammesse sono le carte Non Dignitose, Dignitose CMP e Profetiche. Le Profetiche sono considerate Truppe in via generale, ma alcune verranno riclassificate come carte Evento quando saranno comunicati i rispettivi numeri.",
      "Tutte le carte Omega sono Spell/Eventi, sia quelle numerate sia le Omega Outnumbered. Non occupano uno slot Truppa e seguono le regole delle Spell.",
      "Le carte Forbidden restano escluse. La scelta del Commander resta separata: è ammessa esclusivamente una Profetica Outnumbered."
    ]
  },
  {
    number: "06",
    title: "Spell e catena di risposta",
    body: [
      "Le Spell non sono Truppe: consumano Aura e producono effetti specifici. Gli effetti delle singole carte verranno implementati quando saranno definiti.",
      "Durante il proprio turno, fuori dalla finestra di combattimento, il giocatore attivo può giocare le Spell quando vuole, purché abbia Aura sufficiente.",
      "Quando viene dichiarato un attacco si apre una finestra di risposta: ha priorità prima il difensore, poi l'attaccante; i giocatori continuano ad alternarsi. Ogni Spell giocata consuma subito la propria Aura.",
      "Quando entrambi passano consecutivamente, la catena si risolve in ordine inverso: prima l'ultima Spell giocata, poi le precedenti. Questa regola dei due passaggi consecutivi è la modalità tecnica adottata dal motore per chiudere la finestra."
    ]
  },
  {
    number: "07",
    title: "Commander e Zona Evento",
    body: [
      "Durante la costruzione del mazzo, ogni giocatore sceglie 1 Commander aggiuntivo: non occupa uno dei 20 posti del mazzo.",
      "Possono essere scelti come Commander esclusivamente le carte Profetiche Outnumbered. Le altre Profetiche, le Omega Outnumbered e le carte numerate non sono ammesse in questa zona.",
      "Ogni Commander ha due abilità distinte. La prima è un'abilità passiva: resta attiva finché il Commander non si trova nel cimitero, quindi funziona anche mentre si trova nella sua zona dedicata.",
      "La seconda abilità si attiva quando il Commander entra sul campo di gioco. È un effetto di ingresso, non un'abilità passiva continua.",
      "Quando il Commander viene distrutto e passa al cimitero, la sua abilità passiva si disattiva. Gli effetti specifici delle due abilità verranno definiti per ciascuna carta.",
      "La Zona Evento è condivisa dai due giocatori. Le sue regole e i suoi eventuali effetti non sono ancora stati stabiliti."
    ]
  }
];

const pendingRules = [
  "Come si decide chi gioca per primo.",
  "Cosa accade quando due Truppe hanno lo stesso Omega.",
  "Come e quando una Truppa può attaccare direttamente gli scudi e come funziona esattamente la difesa/blocco.",
  "Quanti attacchi può dichiarare una Truppa e quali sono le finestre temporali per schierare le Truppe.",
  "Se l'Aura non spesa si conserva sempre e se esiste un limite massimo.",
  "Cosa succede quando un giocatore deve pescare ma il mazzo è vuoto.",
  "Quali carte tra le altre sono Truppe o Spell e i relativi costi Aura e valori Omega.",
  "Gli effetti delle singole Spell, le abilità delle carte e le regole della Zona Evento."
];

export default function TopoloniGoatRulebook() {
  return (
    <section className="topoloni-goat-rulebook">
      <header className="topoloni-goat-rulebook-hero">
        <p className="topoloni-goat-eyebrow">TOPOLONI GOAT · REGOLAMENTO</p>
        <h2>Le regole del gioco</h2>
        <p>Prima versione del regolamento. Le meccaniche già definite sono separate dalle decisioni ancora da prendere.</p>
      </header>

      <div className="topoloni-goat-rules-grid">
        {sections.map((section) => (
          <article className="topoloni-goat-rule-card" key={section.number}>
            <div className="topoloni-goat-rule-card-heading">
              <span>{section.number}</span>
              <h3>{section.title}</h3>
            </div>
            {section.body.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
          </article>
        ))}
      </div>

      <aside className="topoloni-goat-pending-rules">
        <p className="topoloni-goat-eyebrow">DA DEFINIRE INSIEME</p>
        <h3>Regole ancora aperte</h3>
        <ul>{pendingRules.map((rule) => <li key={rule}>{rule}</li>)}</ul>
      </aside>

      <p className="topoloni-goat-rulebook-note">
        Le abilità specifiche delle carte, incluse quelle passive e di ingresso dei Commander, potranno modificare o sovrascrivere le regole generali. Il motore prevede registri di effetti separati per Spell e Commander.
      </p>
    </section>
  );
}
