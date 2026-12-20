import "./topoloni-goat.css";

const MODULES = [
  {
    icon: "📜",
    title: "Regolamento",
    description: "Regole, fasi di gioco, turni e condizioni di vittoria."
  },
  {
    icon: "⚙️",
    title: "Engine di gioco",
    description: "La logica che farà funzionare le partite e le interazioni."
  },
  {
    icon: "🃏",
    title: "Carte del TCG",
    description: "Archivio, tipologie, caratteristiche e collegamenti alle carte."
  },
  {
    icon: "🔗",
    title: "Collegamenti",
    description: "Integrazioni con le altre aree e i sistemi di NostraTopus."
  }
];

export default function TopoloniGoatPage() {
  return (
    <section className="topoloni-goat-page" aria-labelledby="topoloni-goat-title">
      <header className="topoloni-goat-hero">
        <div className="topoloni-goat-emblem" aria-hidden="true">
          <span>♛</span>
          <small>TCG</small>
        </div>
        <div className="topoloni-goat-hero-copy">
          <p className="section-kicker">NOSTRATOPUS · AREA RISERVATA</p>
          <h1 id="topoloni-goat-title">Topoloni <span>Goat</span></h1>
          <p>Il TCG dei Topoloni. Un nuovo progetto da costruire, un tassello alla volta.</p>
          <div className="topoloni-goat-status"><span aria-hidden="true" /> IN SVILUPPO · SOLO AMMINISTRATORE</div>
        </div>
      </header>

      <section className="topoloni-goat-intro">
        <div>
          <p className="topoloni-goat-eyebrow">IL PROGETTO</p>
          <h2>Qui prende forma il TCG.</h2>
          <p>
            Questa è la base di lavoro di Topoloni Goat. Definiremo progressivamente
            regolamento, engine, carte e collegamenti partendo dalle specifiche che
            verranno condivise durante lo sviluppo.
          </p>
        </div>
        <div className="topoloni-goat-progress-mark" aria-hidden="true">GOAT<span>01</span></div>
      </section>

      <div className="topoloni-goat-module-heading">
        <div>
          <p className="topoloni-goat-eyebrow">STRUTTURA INIZIALE</p>
          <h2>Le aree del TCG</h2>
        </div>
        <span>4 MODULI · DA DEFINIRE</span>
      </div>

      <div className="topoloni-goat-module-grid">
        {MODULES.map((module, index) => (
          <article className="topoloni-goat-module" key={module.title}>
            <div className="topoloni-goat-module-top">
              <span className="topoloni-goat-module-icon" aria-hidden="true">{module.icon}</span>
              <span className="topoloni-goat-module-number">{String(index + 1).padStart(2, "0")}</span>
            </div>
            <h3>{module.title}</h3>
            <p>{module.description}</p>
            <span className="topoloni-goat-module-status">DA DEFINIRE</span>
          </article>
        ))}
      </div>

      <footer className="topoloni-goat-footer">
        <span aria-hidden="true">✦</span>
        Nessuna regola o meccanica è stata ancora impostata: la svilupperemo insieme, passo dopo passo.
        <span aria-hidden="true">✦</span>
      </footer>
    </section>
  );
}
