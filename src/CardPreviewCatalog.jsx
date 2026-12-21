import { useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase";
import { getSignedImageUrls, getMediumImagePath } from "./lib/storageImages";
import "./card-preview-catalog.css";

const LABEL = {
  "non-dignitosa": "Non Dignitosa",
  dignitosa: "Dignitosa",
  cmp: "CMP",
  profetica: "Profetica",
  indegna: "Indegna",
  omega: "Omega",
  special: "Special",
  forbidden: "Forbidden"
};

function sortCards(cards) {
  return [...cards].sort((a, b) => {
    const an = a.public_number == null ? Number.MAX_SAFE_INTEGER : Number(a.public_number);
    const bn = b.public_number == null ? Number.MAX_SAFE_INTEGER : Number(b.public_number);
    return an - bn || String(a.name || "").localeCompare(String(b.name || ""), "it");
  });
}

export default function CardPreviewCatalog({ profile }) {
  const isVullex = String(profile?.username || "").trim().toLocaleLowerCase("it-IT") === "vullex";
  const [cards, setCards] = useState([]);
  const [imageUrls, setImageUrls] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [rarity, setRarity] = useState("all");
  const [viewerIndex, setViewerIndex] = useState(null);
  const [imageLoading, setImageLoading] = useState(false);

  async function loadCards() {
    if (!isVullex) {
      setLoading(false);
      return;
    }
    if (!supabase) {
      setError("Connessione al catalogo non disponibile.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      const userId = authData?.user?.id;
      if (!userId) throw new Error("Accedi per visualizzare la preview TCG.");

      // Re-check the account against the database; the menu visibility alone is not authorization.
      const { data: currentProfile, error: profileError } = await supabase
        .from("profiles")
        .select("username")
        .eq("id", userId)
        .maybeSingle();
      if (profileError) throw profileError;
      if (String(currentProfile?.username || "").trim().toLocaleLowerCase("it-IT") !== "vullex") {
        throw new Error("Questa modalità è riservata all'utente Vullex.");
      }

      // Fetch the complete non-Forbidden archive in pages. PostgREST commonly caps
      // responses at 1,000 rows; explicit ranges prevent silent catalog truncation.
      const pageSize = 500;
      const allRows = [];
      for (let from = 0; ; from += pageSize) {
        const { data: page, error: cardsError } = await supabase
          .from("collectible_cards")
          .select("id,name,public_number,rarity_key,storage_path")
          .neq("rarity_key", "forbidden")
          .order("public_number", { ascending: true, nullsFirst: false })
          .order("name", { ascending: true })
          .range(from, from + pageSize - 1);
        if (cardsError) throw cardsError;
        allRows.push(...(page || []));
        if (!page || page.length < pageSize) break;
      }
      // Keep this exclusion explicit even though the database policy also hides Forbidden.
      const availableCards = sortCards(allRows.filter(card => card.rarity_key !== "forbidden"));
      // Il catalogo carica solo i metadati. L’illustrazione viene richiesta dal viewer solo dopo il tap.
      setCards(availableCards);
      setImageUrls({});
    } catch (loadError) {
      setError(loadError?.message || "Errore durante il caricamento della preview.");
      setCards([]);
      setImageUrls({});
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (isVullex) {
      loadCards();
    } else {
      setLoading(false);
    }
  }, [isVullex]);

  const rarities = useMemo(
    () => [...new Set(cards.map(card => card.rarity_key).filter(Boolean))],
    [cards]
  );
  const visibleCards = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("it-IT");
    return cards.filter(card => {
      const matchesRarity = rarity === "all" || card.rarity_key === rarity;
      const matchesQuery = !normalizedQuery
        || String(card.name || "").toLocaleLowerCase("it-IT").includes(normalizedQuery)
        || String(card.public_number ?? "").includes(normalizedQuery);
      return matchesRarity && matchesQuery;
    });
  }, [cards, query, rarity]);
  const activeCard = viewerIndex === null ? null : visibleCards[viewerIndex] || null;
  useEffect(() => {
    if (viewerIndex === null || visibleCards.length === 0) {
      setImageLoading(false);
      return undefined;
    }
    const indexes = [viewerIndex, viewerIndex + 1, viewerIndex - 1, viewerIndex + 2]
      .map(index => (index + visibleCards.length) % visibleCards.length);
    const seen = new Set();
    const warmCards = indexes.map(index => visibleCards[index]).filter(card => {
      if (!card?.storage_path || seen.has(card.storage_path) || imageUrls[card.storage_path]) return false;
      seen.add(card.storage_path);
      return true;
    });
    const activePath = activeCard?.storage_path;
    setImageLoading(Boolean(activePath && !imageUrls[activePath]));
    if (warmCards.length === 0) {
      setImageLoading(false);
      return undefined;
    }
    let active = true;
    const warmViewerImages = async () => {
      try {
        const mediumPaths = [...new Set(warmCards.map(card => getMediumImagePath(card.storage_path)).filter(Boolean))];
        const mediumUrls = await getSignedImageUrls(mediumPaths);
        const imageUpdates = {};
        const fallbackPaths = [];
        warmCards.forEach(card => {
          const mediumPath = getMediumImagePath(card.storage_path);
          if (mediumUrls[mediumPath]) imageUpdates[card.storage_path] = mediumUrls[mediumPath];
          else fallbackPaths.push(card.storage_path);
        });
        if (fallbackPaths.length) {
          const fallbackUrls = await getSignedImageUrls([...new Set(fallbackPaths)]);
          Object.assign(imageUpdates, fallbackUrls);
        }
        if (active) {
          if (Object.keys(imageUpdates).length) setImageUrls(current => ({ ...current, ...imageUpdates }));
          setImageLoading(Boolean(activePath && !imageUpdates[activePath] && !imageUrls[activePath]));
        }
      } catch (error) {
        console.warn("Precaricamento URL delle carte non riuscito:", error?.message || error);
        if (active) setImageLoading(false);
      }
    };
    warmViewerImages();
    return () => { active = false; };
  }, [viewerIndex, visibleCards, activeCard?.storage_path, imageUrls]);  }, [activeCard?.id, activeCard?.storage_path, imageUrls]);


  useEffect(() => {
    if (viewerIndex === null) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = event => {
      if (event.key === "Escape") setViewerIndex(null);
      if (event.key === "ArrowRight" && visibleCards.length > 1) {
        setViewerIndex(current => current === null ? null : (current + 1) % visibleCards.length);
      }
      if (event.key === "ArrowLeft" && visibleCards.length > 1) {
        setViewerIndex(current => current === null ? null : (current - 1 + visibleCards.length) % visibleCards.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [viewerIndex, visibleCards.length]);

  function moveViewer(direction) {
    setViewerIndex(current => current === null || visibleCards.length < 2
      ? current
      : (current + direction + visibleCards.length) % visibleCards.length);
  }

  if (!isVullex) {
    return (
      <section className="dashboard-section card-preview-page">
        <p className="card-preview-kicker">AREA RISERVATA</p>
        <h2>Preview TCG non disponibile</h2>
        <p>Questa modalità è riservata all'utente Vullex.</p>
      </section>
    );
  }

  return (
    <section className="dashboard-section card-preview-page">
      <header className="card-preview-heading">
        <div>
          <p className="card-preview-kicker">NOSTRATOPUS · AREA DI STUDIO</p>
          <h2>Preview carte · TCG</h2>
          <p className="card-preview-intro">
            Archivio di consultazione con tutte le carte presenti nel database, indipendentemente
            dalla tua collezione personale. Le illustrazioni vengono caricate solo quando apri una carta.
            La modalità è separata dall'album e non modifica possedimenti, Aura o statistiche.
          </p>
        </div>
        <button type="button" className="card-preview-refresh" onClick={loadCards} disabled={loading}>
          {loading ? "Caricamento…" : "Aggiorna archivio"}
        </button>
      </header>

      <div className="card-preview-summary">
        <div><strong>{cards.length}</strong><span>carte nell'archivio</span></div>
        <div><strong>{cards.filter(card => Boolean(card.storage_path)).length}</strong><span>carte con illustrazione</span></div>
        <div><strong>{cards.filter(card => card.public_number == null).length}</strong><span>fuori numerazione</span></div>
      </div>

      {error && <div className="card-preview-error" role="alert">{error}</div>}

      <div className="card-preview-toolbar">
        <label className="card-preview-search">
          <span>Cerca una carta</span>
          <input
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="Nome o numero…"
          />
        </label>
        <label className="card-preview-rarity">
          <span>Rarità</span>
          <select value={rarity} onChange={event => setRarity(event.target.value)}>
            <option value="all">Tutte le rarità</option>
            {rarities.map(key => <option value={key} key={key}>{LABEL[key] || key}</option>)}
          </select>
        </label>
        <span className="card-preview-result-count">{visibleCards.length} / {cards.length} carte</span>
      </div>

      {loading ? (
        <div className="loading-panel">Caricamento archivio carte…</div>
      ) : visibleCards.length ? (
        <div className="card-preview-grid">
          {visibleCards.map((card, index) => (
            <button
              type="button"
              className={"card-preview-tile rarity-" + card.rarity_key}
              key={card.id}
              onClick={() => setViewerIndex(index)}
              aria-label={"Apri anteprima di " + card.name}
            >
              <span className="card-preview-art">
                <span className="card-preview-no-art">APRI PER<br />VISUALIZZARE</span>
              </span>
              <span className="card-preview-info">
                <span className="card-preview-number">
                  {card.public_number == null ? "FUORI NUMERAZIONE" : "#" + String(card.public_number).padStart(2, "0")}
                </span>
                <strong>{card.name}</strong>
                <small>{LABEL[card.rarity_key] || card.rarity_key}</small>
              </span>
            </button>
          ))}
        </div>
      ) : (
        !loading && <p className="card-preview-empty">Nessuna carta corrisponde ai filtri selezionati.</p>
      )}

      {activeCard && (
        <div
          className="card-preview-viewer"
          role="dialog"
          aria-modal="true"
          aria-label={"Anteprima carta " + activeCard.name}
          onClick={event => {
            if (event.target === event.currentTarget) setViewerIndex(null);
          }}
        >
          <div className="card-preview-viewer-shell">
            <header className="card-preview-viewer-header">
              <div>
                <span className="card-preview-kicker">PREVIEW TCG · NOSTRATOPUS</span>
                <strong>Archivio carte</strong>
              </div>
              <span className="card-preview-viewer-count">{viewerIndex + 1} / {visibleCards.length}</span>
              <button type="button" aria-label="Chiudi anteprima" onClick={() => setViewerIndex(null)}>×</button>
            </header>
            <div className="card-preview-viewer-stage">
              <button type="button" className="card-preview-viewer-nav" aria-label="Carta precedente" disabled={visibleCards.length < 2} onClick={() => moveViewer(-1)}>‹</button>
              <div className="card-preview-viewer-art">
                {activeCard.storage_path && imageUrls[activeCard.storage_path]
                  ? <img src={imageUrls[activeCard.storage_path]} alt={activeCard.name} />
                  : <span>{imageLoading ? "Caricamento illustrazione…" : "Illustrazione non disponibile"}</span>}
              </div>
              <button type="button" className="card-preview-viewer-nav" aria-label="Carta successiva" disabled={visibleCards.length < 2} onClick={() => moveViewer(1)}>›</button>
            </div>
            <footer className="card-preview-viewer-details">
              <span>{activeCard.public_number == null ? "CARTA FUORI NUMERAZIONE" : "CARTA #" + String(activeCard.public_number).padStart(2, "0")}</span>
              <h2>{activeCard.name}</h2>
              <small>{LABEL[activeCard.rarity_key] || activeCard.rarity_key}</small>
              <p>Usa ← → per sfogliare le carte filtrate.</p>
            </footer>
          </div>
        </div>
      )}
    </section>
  );
}
