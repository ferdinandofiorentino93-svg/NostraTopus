import { GAME_RULES } from "./topoloni-goat-engine.js";

const sections = [
  {
    number: "01",
    title: "Obiettivo e preparazione",
    body: [
      "Ogni mazzo deve contenere esattamente 20 carte: 12 Truppe, 5 Spell e 3 carte Evento. Non sono ammesse composizioni con meno di tre Eventi. Le cinque Spell devono essere tutte diverse e i tre Eventi devono essere tutti diversi: è consentita una sola copia della stessa Spell e una sola copia dello stesso Evento per mazzo. Ogni giocatore deve inoltre scegliere 1 Commander Profetica Outnumbered, aggiuntiva rispetto al mazzo.",
      "Tutte le carte, incluso il Commander, devono essere presenti nel catalogo personale del giocatore e le quantità selezionate non possono superare le copie possedute.",
      `Topoloni Goat si gioca in due. Ogni giocatore comincia con ${GAME_RULES.startingShields} scudi e una mano iniziale di ${GAME_RULES.startingHand} carte. Il primo giocatore viene scelto con il lancio della moneta; anche all'apertura del primo turno chi inizia pesca subito una carta aggiuntiva.`,
      "Per vincere bisogna portare gli scudi dell'avversario a zero. Un danno diretto riduce gli scudi di 1; quando un giocatore arriva a zero, la partita termina. Se un solo mazzo è esaurito, quel giocatore salta la pescata ma continua normalmente; quando entrambi i mazzi sono vuoti, vince chi ha più scudi. A parità di scudi la partita finisce in pareggio."
    ]
  },
  {
    number: "02",
    title: "Turno e Aura",
    body: [
      `All'inizio del proprio turno, prima della pescata, il giocatore stappa tutta l'Aura spesa nel turno precedente, guadagna ${GAME_RULES.auraPerTurn} punti Aura e poi pesca 1 carta.`,
      "Quando paga il costo di una carta, l'Aura viene tappata: non è più disponibile per altri pagamenti nello stesso turno, ma non viene persa.",
      `All'inizio del proprio turno tutta l'Aura tappata torna disponibile. Il limite di ${GAME_RULES.maxAura} si applica alla somma di Aura disponibile e Aura tappata; gli incrementi tramite effetti rispettano lo stesso limite.`
    ]
  },
  {
    number: "03",
    title: "Valori delle carte",
    body: [
      "Aura indica il costo necessario per giocare una carta.",
      "Omega è il valore di combattimento delle Truppe: rappresenta contemporaneamente attacco e costituzione/vita. La rarità Omega è distinta dal tipo carta: l’appartenenza a Truppa, Spell o Evento dipende dal campo game_type del catalogo."
    ]
  },
  {
    number: "04",
    title: "Truppe",
    body: [
      `Le Truppe occupano uno dei ${GAME_RULES.maxTroops} slot disponibili sul campo. Servono ad attaccare le Truppe avversarie e a proteggere gli scudi.`,
      "Ogni Truppa può dichiarare un solo attacco per turno. Il limite può essere superato soltanto quando un effetto di Truppa, Spell, Evento o Commander concede esplicitamente attacchi aggiuntivi. Il contatore si azzera all'inizio del turno del proprietario.",
      "Quando due Truppe si scontrano, si confrontano i loro valori Omega. La Truppa con Omega superiore distrugge quella con Omega inferiore.",
      "Non esistono danni cumulativi: non si sottraggono punti Omega e non si conserva un danno parziale. La Truppa che sopravvive mantiene il proprio Omega originale.",
      "Se le due Truppe hanno lo stesso Omega, vengono distrutte entrambe.",
      "Gli scudi possono essere attaccati direttamente soltanto quando il difensore non ha Truppe sul campo. Restano possibili eccezioni dovute a effetti specifici di Truppe o Spell."
    ]
  },
  {
    number: "05",
    title: "Classificazione delle carte",
    body: [
      "Le Truppe ammesse sono le carte Non Dignitose, Dignitose CMP e Profetiche, esclusi i tipi carta classificati come Spell o Evento.",
      "Le 12 carte Evento sono: Goffy's Dynasty (#39), My Secret (#42), Furiosa è nei guai! (#48), You are next, goat. (#49), Momento Game (#50), Pit. Niente Criminal Cup! (#51), Ci rivedremo, lo promett (#52), Scarta la prigione, altrimenti... (#53), Who is she? (#58), Guardare ma non toccare (#64), Salva anche me, Chef! (#78) e Becoming Holmes (#89). Becoming Holmes è un Evento senza costo Aura: durante il tuo turno rivela dalla mano un personaggio Dignitoso o Non Dignitoso per aggiungere una Truppa CMP o Profetica dal mazzo alla mano; poi metti una carta dalla mano in fondo al mazzo.",
      "Le 12 Spell sono: I Am The Blade (#41), Final Battle (#54), Lesbian Love (#56), Mai far arrabbiare la sposa (#66), Ti presto 5 euro (#79), Giavengers (#80), L’ascensione (Omega Outnumbered), L’inizio della fine (Omega Outnumbered), Mary Holmes vs ??? (Omega Outnumbered), My Secret Parte 2 (Omega Outnumbered), Non si molla (Omega Outnumbered) e Possessione (Omega Outnumbered). Lesbian Love costa 5 Aura e distrugge tutte le Truppe avversarie se controlli esattamente 2 Truppe donna. Per questa carta soltanto sono donne tutte le Truppe delle famiglie Giorgia, Mary e Furiosa, più Gabray Punk Rocker (#19) e Criminal Bombshell (#71); le altre Truppe non contano per il requisito. Ti presto 5 euro costa 5 Aura e può essere attivata quando una tua Truppa combatte una Truppa avversaria, sia attaccando sia difendendo: se vince, ottiene un attacco aggiuntivo; se ha difeso, può usarlo nel suo prossimo turno.",
      "Le carte Forbidden restano escluse. Sono ammesse come Commander esclusivamente le 10 Profetiche Outnumbered; le carte Omega Outnumbered non sono Commander e mantengono il tipo Spell o Evento indicato nel catalogo."
    ]
  },
  {
    number: "06",
    title: "Spell e catena di risposta",
    body: [
      "Le Spell non sono Truppe: le quattordici Spell disponibili consumano Aura e producono effetti specifici. La rarità Omega non trasforma automaticamente una carta in Evento.",
      "Durante il proprio turno, fuori dalla finestra di combattimento, il giocatore attivo può giocare le Spell quando vuole, purché abbia Aura sufficiente.",
      "Quando viene dichiarato un attacco si apre una finestra di risposta: ha priorità prima il difensore, poi l'attaccante; i giocatori continuano ad alternarsi. Ogni Spell giocata consuma subito la propria Aura.",
      "Quando entrambi passano consecutivamente, la catena si risolve in ordine inverso: prima l'ultima Spell giocata, poi le precedenti. Questa regola dei due passaggi consecutivi è la modalità tecnica adottata dal motore per chiudere la finestra. Non si molla si gioca nella finestra di risposta quando una propria Truppa combatte una Truppa avversaria, sia come attaccante sia come difensore: dopo il combattimento, se l’avversario distrugge la propria Truppa, il controllore della Spell lancia una moneta; con testa viene distrutta anche la Truppa avversaria che ha combattuto, con croce resta in campo. Se le due Truppe hanno Omega pari, vengono distrutte entrambe e la moneta non viene lanciata."
    ]
  },
  {
    number: "07",
    title: "Commander e Zona Evento",
    body: [
      "Durante la costruzione del mazzo, ogni giocatore sceglie 1 Commander aggiuntivo: non occupa uno dei 20 posti del mazzo.",
      "Possono essere scelti come Commander esclusivamente le carte Profetiche Outnumbered. Le Omega Outnumbered sono Eventi, non Commander; le altre Profetiche e le carte numerate non sono ammesse in questa zona.",
      "Ogni Commander ha due abilità distinte. La prima è un'abilità passiva: resta attiva finché il Commander non si trova nel cimitero, quindi funziona anche mentre si trova nella sua zona dedicata.",
      "La seconda abilità si attiva quando il Commander entra sul campo di gioco. È un effetto di ingresso, non un'abilità passiva continua.",
      "Quando il Commander viene distrutto e passa al cimitero, la sua abilità passiva si disattiva. Gli effetti specifici delle due abilità verranno definiti per ciascuna carta.",
      "La Zona Evento è condivisa dai due giocatori. Gli effetti specifici degli Eventi e le loro interazioni saranno verificati e, se necessario, corretti durante la fase di testing."
    ]
  },
  {
    number: "08",
    title: "Keyword di evocazione e famiglie",
    body: [
      "Le 18 famiglie di personaggi usate per riconoscere le versioni sono: Josh, Iaio, Bisio, Furiosa, Mary, Ferdi, Bera, Kuma, Giorgia, Vullo, Criminal, Chef, Ste, Samu, Pit, Marchett, Enry e Ivan. La famiglia è un'associazione esplicita del catalogo, non una semplice ricerca nel nome stampato.",
      "Keyword Dignitosa: per entrare in campo deve rivelare una carta della stessa famiglia-personaggio che si trovi nella propria mano, sul proprio terreno o nel proprio cimitero. La carta rivelata non viene consumata.",
      "Keyword CMP: per entrare in campo deve rivelare una versione Dignitosa o Non Dignitosa della stessa famiglia, dalla propria mano, dal proprio terreno o dal proprio cimitero. La carta rivelata non viene consumata.",
      "Keyword Profetica: per entrare in campo deve scegliere due carte della stessa famiglia dalla propria mano, dal proprio terreno o dal proprio cimitero; entrambe vengono rimescolate nel proprio mazzo.",
      "Le carte Special sono esclusivamente collezionabili: non hanno alcun ruolo nel gioco e non possono essere inserite nei mazzi. Le Profetiche Outnumbered sono Commander, non Truppe del mazzo. Reiner che caga è esclusa dal gioco.",
      "La carta Ivan e Giorgia Conti di giardini sul cielo (#36) appartiene alla famiglia Ivan."
    ]
  }
];

const pendingRules = [
  "Le finestre temporali in cui è possibile schierare le Truppe restano da definire.",
  "I valori Aura/Omega e gli effetti specifici delle singole carte potranno essere bilanciati durante il testing.",
  "Le interazioni particolari delle Spell e degli Eventi, compreso il comportamento operativo della Zona Evento, verranno verificate e rifinite durante il testing."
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
