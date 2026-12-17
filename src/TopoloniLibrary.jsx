import { useCallback, useEffect, useMemo, useState } from "react";
import "./topoloni-library.css";

const INDEX_URL = "https://raw.githubusercontent.com/ferdinandofiorentino93-svg/Topoloni-K.O./main/chapters/index.json";
const CHAPTERS_BASE = "https://raw.githubusercontent.com/ferdinandofiorentino93-svg/Topoloni-K.O./main/chapters";
const GITHUB_API = "https://api.github.com/repos/ferdinandofiorentino93-svg/Topoloni-K.O./contents/chapters";

function pageUrl(slug, file) {
  return `${CHAPTERS_BASE}/${encodeURIComponent(slug)}/${encodeURIComponent(file)}`;
}

export default function TopoloniLibrary() {
  const [chapters, setChapters] = useState([]);
  const [selected, setSelected] = useState(null);
  const [chapterPages, setChapterPages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [readerLoading, setReaderLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [viewMode, setViewMode] = useState("vertical");
  const [page, setPage] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadIndex = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(INDEX_URL, { cache: "no-store" });
      if (!response.ok) throw new Error("Impossibile recuperare l'indice dei capitoli.");
      const data = await response.json();
      const items = Array.isArray(data.chapters) ? [...data.chapters] : [];
      items.sort((a, b) => Number(a.order || 0) - Number(b.order || 0));
      setChapters(items);
    } catch (err) {
      setError(err.message || "Errore durante il caricamento della biblioteca.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadIndex(); }, [loadIndex, refreshKey]);

  const openChapter = useCallback(async (chapter) => {
    setSelected(chapter);
    setReaderLoading(true);
    setChapterPages([]);
    setPage(0);
    setError("");
    try {
      let manifest = null;
      const manifestUrl = `${CHAPTERS_BASE}/${encodeURIComponent(chapter.slug)}/chapter.json`;
      const response = await fetch(manifestUrl, { cache: "no-store" });
      if (response.ok) manifest = await response.json();

      if (Array.isArray(manifest?.pages) && manifest.pages.length) {
        setChapterPages(manifest.pages.map((item) => ({
          file: item.file,
          url: pageUrl(chapter.slug, item.file)
        })));
      } else {
        const listing = await fetch(`${GITHUB_API}/${encodeURIComponent(chapter.slug)}`, { cache: "no-store" });
        if (!listing.ok) throw new Error("Non riesco a trovare le tavole di questo capitolo.");
        const files = await listing.json();
        const pages = files
          .filter((file) => file.type === "file" && /^page-\d+\.(jpg|jpeg|png|webp)$/i.test(file.name))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
          .map((file) => ({ file: file.name, url: file.download_url }));
        if (!pages.length) throw new Error("Questo capitolo non contiene ancora tavole leggibili.");
        setChapterPages(pages);
      }
    } catch (err) {
      setError(err.message || "Errore durante il caricamento del capitolo.");
    } finally {
      setReaderLoading(false);
    }
  }, []);

  const closeReader = () => {
    setSelected(null);
    setChapterPages([]);
    setPage(0);
  };

  const filtered = useMemo(() => chapters.filter((chapter) =>
    chapter.title?.toLocaleLowerCase("it").includes(query.toLocaleLowerCase("it"))
  ), [chapters, query]);

  const movePage = (delta) => setPage((current) =>
    Math.min(Math.max(0, current + delta), Math.max(0, chapterPages.length - 1))
  );

  useEffect(() => {
    if (!selected) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") closeReader();
      if (event.key === "ArrowRight") movePage(1);
      if (event.key === "ArrowLeft") movePage(-1);
    };
    window.addEventListener("keydown", onKeyDown);
    document.body.classList.add("topoloni-reader-open");
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.classList.remove("topoloni-reader-open");
    };
  }, [selected, chapterPages.length]);

  return (
    <section className="topoloni-library">
      {!selected ? (
        <>
          <header className="topoloni-library-hero">
            <div className="topoloni-library-mark">T.K.O.</div>
            <div className="topoloni-library-title">
              <p className="section-kicker">NOSTRATOPUS PRESENTA</p>
              <h1>Topoloni K.O.</h1>
              <p>La biblioteca ufficiale del fumetto. Tutti i capitoli, sempre aggiornati.</p>
            </div>
            <button type="button" className="topoloni-refresh" onClick={() => setRefreshKey((value) => value + 1)} title="Aggiorna elenco" aria-label="Aggiorna elenco">↻</button>
          </header>

          <div className="topoloni-library-toolbar">
            <label className="topoloni-search">
              <span aria-hidden="true">⌕</span>
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cerca un capitolo..." />
            </label>
            <span className="topoloni-count">{chapters.length} capitoli</span>
          </div>

          {loading && <div className="topoloni-state">Caricamento della biblioteca…</div>}
          {!loading && error && <div className="topoloni-state topoloni-error">{error}<button type="button" onClick={() => setRefreshKey((value) => value + 1)}>Riprova</button></div>}
          {!loading && !error && !filtered.length && <div className="topoloni-state">Nessun capitolo corrisponde alla ricerca.</div>}

          {!loading && !error && (
            <div className="topoloni-chapter-grid">
              {filtered.map((chapter) => (
                <button type="button" className="topoloni-chapter-card" key={chapter.slug} onClick={() => openChapter(chapter)}>
                  <span className="topoloni-chapter-number">CAPITOLO {String(chapter.order).padStart(2, "0")}</span>
                  <span className="topoloni-chapter-art" aria-hidden="true"><span>TOPOLONI<br/><b>K.O.</b></span></span>
                  <span className="topoloni-chapter-info">
                    <strong>{chapter.title}</strong>
                    <small>{chapter.pagesCount || "—"} tavole <i>·</i> {chapter.publishedAt ? new Date(chapter.publishedAt).toLocaleDateString("it-IT") : "Data non disponibile"}</small>
                  </span>
                  <span className="topoloni-card-open">LEGGI ↗</span>
                </button>
              ))}
            </div>
          )}
          <footer className="topoloni-library-footer">I capitoli e le tavole provengono direttamente dal repository ufficiale Topoloni K.O.</footer>
        </>
      ) : (
        <div className="topoloni-reader">
          <header className="topoloni-reader-header">
            <button type="button" onClick={closeReader} className="topoloni-back">← Biblioteca</button>
            <div className="topoloni-reader-heading"><small>TOPOLONI K.O. · CAPITOLO {selected.order}</small><strong>{selected.title}</strong></div>
            <button type="button" onClick={() => setViewMode((mode) => mode === "vertical" ? "single" : "vertical")} className="topoloni-view-toggle" title="Cambia modalità di lettura">{viewMode === "vertical" ? "▣ Pagina" : "☷ Scorrimento"}</button>
          </header>
          {readerLoading && <div className="topoloni-state">Caricamento delle tavole…</div>}
          {!readerLoading && error && <div className="topoloni-state topoloni-error">{error}</div>}
          {!readerLoading && !error && (
            <>
              <div className={`topoloni-pages ${viewMode === "single" ? "topoloni-pages-single" : "topoloni-pages-vertical"}`}>
                {viewMode === "vertical" ? chapterPages.map((item, index) => (
                  <img key={item.file} src={item.url} alt={`Pagina ${index + 1} - ${selected.title}`} loading={index < 3 ? "eager" : "lazy"} />
                )) : chapterPages[page] && (
                  <img key={chapterPages[page].file} src={chapterPages[page].url} alt={`Pagina ${page + 1} - ${selected.title}`} />
                )}
              </div>
              {viewMode === "single" && (
                <nav className="topoloni-page-controls" aria-label="Navigazione pagine">
                  <button type="button" onClick={() => movePage(-1)} disabled={page === 0}>← Indietro</button>
                  <span>Pagina {page + 1} di {chapterPages.length}</span>
                  <button type="button" onClick={() => movePage(1)} disabled={page >= chapterPages.length - 1}>Avanti →</button>
                </nav>
              )}
              <nav className="topoloni-reader-chapter-nav">
                <button type="button" onClick={() => { const previous = chapters.find((item) => Number(item.order) === Number(selected.order) - 1); if (previous) openChapter(previous); }} disabled={!chapters.some((item) => Number(item.order) === Number(selected.order) - 1)}>← Capitolo precedente</button>
                <button type="button" onClick={() => { const next = chapters.find((item) => Number(item.order) === Number(selected.order) + 1); if (next) openChapter(next); }} disabled={!chapters.some((item) => Number(item.order) === Number(selected.order) + 1)}>Capitolo successivo →</button>
              </nav>
            </>
          )}
        </div>
      )}
    </section>
  );
}
