import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import "./style.css";
import "./layout-refresh.css";
import "./nostratopus-foil.css";
import "./nostratopus-commander.css";
import "./nostratopus-commander-layout.css";
import "./navigation.css";

const arcadePreviewEnabled = new URLSearchParams(window.location.search).get("arcadePreview") === "1";
if (arcadePreviewEnabled) {
  import("./arcade-preview.css");
  document.documentElement.classList.add("arcade-comic-preview");
}

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false, errorMessage: "", componentStack: "" };
  }

  static getDerivedStateFromError(error) {
    return {
      failed: true,
      errorMessage: String(error?.message || error || "Errore React senza messaggio.")
    };
  }

  componentDidCatch(error, info) {
    console.error("Errore di avvio NostraTopus:", error, info?.componentStack || "");
    this.setState({ componentStack: String(info?.componentStack || "") });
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
            <details className="boot-error-details">
              <summary>Dettagli tecnici dell'errore</summary>
              <pre>{this.state.errorMessage}{this.state.componentStack ? "\\n\\n" + this.state.componentStack : ""}</pre>
            </details>
            <button className="primary full" type="button" onClick={() => {
              const url = new URL(window.location.href);
              url.searchParams.set("nt_refresh", String(Date.now()));
              window.location.replace(url.toString());
            }}>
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
