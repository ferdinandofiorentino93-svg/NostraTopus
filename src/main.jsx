import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import "./style.css";\nimport "./navigation.css";
import "./layout-refresh.css";
import "./nostratopus-foil.css";
import "./nostratopus-commander.css";
import "./nostratopus-commander-layout.css";

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error("Errore di avvio NostraTopus:", error);
    window.__NOSTRATOPUS_BOOTED__ = true;
  }

  componentDidMount() {
    window.__NOSTRATOPUS_BOOTED__ = true;
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="auth-page">
          <section className="auth-card setup-card" role="alert">
            <div className="brand-mark auth-sigil"><img src={import.meta.env.BASE_URL + "nostratopus-icon-v2-192.png?v=3"} alt="" /></div>
            <p className="eyebrow">QUALCOSA NON HA FUNZIONATO</p>
            <h1>NostraTopus</h1>
            <p className="muted">L'interfaccia ha incontrato un errore durante l'avvio. I tuoi dati non sono stati modificati.</p>
            <button className="primary full" type="button" onClick={() => window.location.reload()}>
              Ricarica NostraTopus
            </button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Elemento root di NostraTopus non trovato.");
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>
);
