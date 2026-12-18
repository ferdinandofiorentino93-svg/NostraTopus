import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase";
import "./movie-corner.css";

const emptyRecommendation = {
  mediaType: "film",
  title: "",
  platform: "",
  review: ""
};

const emptyFilm = {
  title: "",
  rating: "8",
  review: ""
};

function romeDateKey(value) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function formatDate(value) {
  return new Date(value).toLocaleDateString("it-IT", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function formatRating(value) {
  return Number(value || 0).toLocaleString("it-IT", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  });
}

export default function MovieCorner({ session, onWalletUpdate }) {
  const userId = session?.user?.id;
  const [section, setSection] = useState("recommendations");
  const [recommendationFilter, setRecommendationFilter] = useState("all");
  const [recommendationDraft, setRecommendationDraft] = useState(emptyRecommendation);
  const [filmDraft, setFilmDraft] = useState(emptyFilm);
  const [recommendations, setRecommendations] = useState([]);
  const [recommendationVotes, setRecommendationVotes] = useState({});
  const [films, setFilms] = useState([]);
  const [filmRatings, setFilmRatings] = useState([]);
  const [myFilmRatings, setMyFilmRatings] = useState({});
  const [filmEditorId, setFilmEditorId] = useState(null);
  const [filmEditorRating, setFilmEditorRating] = useState("8");
  const [filmEditorReview, setFilmEditorReview] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const loadData = useCallback(async () => {
    if (!supabase || !userId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [recommendationsResult, votesResult, filmsResult, ratingsResult, myRatingsResult] = await Promise.all([
        supabase.from("community_recommendations").select("*").order("created_at", { ascending: false }).limit(200),
        supabase.from("community_recommendation_votes").select("recommendation_id,appreciated"),
        supabase.from("community_films").select("*").order("created_at", { ascending: false }).limit(300),
        supabase.from("community_film_ratings").select("id,film_id,rater_name,rating,review,created_at,updated_at").order("updated_at", { ascending: false }).limit(2000),
        supabase.rpc("get_my_community_film_ratings")
      ]);
      for (const result of [recommendationsResult, votesResult, filmsResult, ratingsResult, myRatingsResult]) {
        if (result.error) throw result.error;
      }
      const ownVotes = {};
      (votesResult.data || []).forEach((vote) => {
        ownVotes[vote.recommendation_id] = vote.appreciated;
      });
      const ownRatings = {};
      (myRatingsResult.data || []).forEach((rating) => {
        ownRatings[rating.film_id] = rating;
      });
      setRecommendations(recommendationsResult.data || []);
      setRecommendationVotes(ownVotes);
      setFilms(filmsResult.data || []);
      setFilmRatings(ratingsResult.data || []);
      setMyFilmRatings(ownRatings);
    } catch (error) {
      setNotice({ type: "error", text: error.message || "Non è stato possibile caricare la sezione." });
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const todayCount = useMemo(() => {
    const today = romeDateKey(new Date());
    return recommendations.filter((item) =>
      item.created_by === userId && romeDateKey(item.created_at) === today
    ).length;
  }, [recommendations, userId]);

  const visibleRecommendations = useMemo(() => {
    return recommendations.filter((item) =>
      recommendationFilter === "all" || item.media_type === recommendationFilter
    );
  }, [recommendations, recommendationFilter]);

  const rankedFilms = useMemo(() => {
    const byFilm = new Map();
    filmRatings.forEach((rating) => {
      const items = byFilm.get(rating.film_id) || [];
      items.push(rating);
      byFilm.set(rating.film_id, items);
    });
    return films.map((film) => {
      const ratings = byFilm.get(film.id) || [];
      const average = ratings.length
        ? ratings.reduce((sum, item) => sum + Number(item.rating), 0) / ratings.length
        : 0;
      return {
        ...film,
        ratings,
        average,
        percentage: Math.round(average * 10),
        ratingCount: ratings.length,
        ownRating: myFilmRatings[film.id] || null
      };
    }).sort((a, b) =>
      b.average - a.average
      || b.ratingCount - a.ratingCount
      || new Date(a.created_at) - new Date(b.created_at)
    );
  }, [films, filmRatings, myFilmRatings]);

  async function submitRecommendation(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const { data, error } = await supabase.rpc("create_community_recommendation", {
        p_media_type: recommendationDraft.mediaType,
        p_title: recommendationDraft.title,
        p_platform: recommendationDraft.platform,
        p_review: recommendationDraft.review
      });
      if (error) throw error;
      setRecommendationDraft(emptyRecommendation);
      setNotice({
        type: "success",
        text: data?.points_awarded
          ? "Consiglio pubblicato: hai ricevuto " + data.points_awarded + " Aura. Ogni apprezzamento può aggiungerne un'altra, fino a 30."
          : "Consiglio pubblicato. Le ricompense Aura del tuo account sono temporaneamente sospese."
      });
      await loadData();
      if (data?.points_awarded) onWalletUpdate?.();
    } catch (error) {
      setNotice({ type: "error", text: error.message || "Non è stato possibile pubblicare il consiglio." });
    } finally {
      setBusy(false);
    }
  }

  async function voteRecommendation(recommendationId, appreciated) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const { error } = await supabase.rpc("rate_community_recommendation", {
        p_recommendation_id: recommendationId,
        p_appreciated: appreciated
      });
      if (error) throw error;
      setNotice({
        type: "success",
        text: appreciated
          ? "Apprezzamento registrato. Il consiglio ha ricevuto un punto Aura aggiuntivo per il suo autore, se non ha già raggiunto il limite."
          : "Parere registrato. Grazie per aver contribuito alla community."
      });
      await loadData();
    } catch (error) {
      setNotice({ type: "error", text: error.message || "Non è stato possibile registrare il voto." });
    } finally {
      setBusy(false);
    }
  }

  async function submitFilmRating(event, title, rating, review, resetForm) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const { data, error } = await supabase.rpc("submit_community_film_rating", {
        p_title: title,
        p_rating: Number(rating),
        p_review: review
      });
      if (error) throw error;
      if (resetForm) resetForm();
      else setFilmEditorId(null);
      setNotice({
        type: "success",
        text: data?.created
          ? "Film aggiunto alla raccolta condivisa: la tua valutazione è online."
          : "Valutazione salvata nella scheda condivisa del film."
      });
      await loadData();
    } catch (error) {
      setNotice({ type: "error", text: error.message || "Non è stato possibile salvare la valutazione." });
    } finally {
      setBusy(false);
    }
  }

  function openFilmEditor(film) {
    setFilmEditorId(film.id);
    setFilmEditorRating(String(film.ownRating?.rating || 8));
    setFilmEditorReview(film.ownRating?.review || "");
  }

  return (
    <section className="movie-corner-page">
      <header className="movie-corner-header">
        <div>
          <p className="section-kicker">CINEMA · SERIE TV · COMMUNITY</p>
          <h1>Cosa guardo stasera?</h1>
          <p>Consigli tra topoloni, recensioni sincere e la classifica dei film visti dalla community.</p>
        </div>
        <div className="movie-corner-header-mark" aria-hidden="true">✦</div>
      </header>

      <div className="movie-corner-switch" role="tablist" aria-label="Sezioni cinema">
        <button
          type="button"
          role="tab"
          aria-selected={section === "recommendations"}
          className={section === "recommendations" ? "active" : ""}
          onClick={() => setSection("recommendations")}
        >
          <span aria-hidden="true">✧</span> Consigli
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "films"}
          className={section === "films" ? "active" : ""}
          onClick={() => setSection("films")}
        >
          <span aria-hidden="true">▣</span> Film visti
        </button>
      </div>

      {notice && (
        <div className={"movie-corner-notice " + notice.type} role="status">
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Chiudi avviso">×</button>
        </div>
      )}

      {loading ? (
        <div className="movie-corner-loading"><span className="loading-spinner" /> Sto caricando i consigli della community…</div>
      ) : section === "recommendations" ? (
        <>
          <div className="movie-corner-section-intro">
            <div>
              <p className="section-kicker">IL PASSAPAROLA DEI TOPOLONI</p>
              <h2>Consiglia qualcosa da vedere</h2>
              <p>Condividi un film o una serie, indica dove trovarla e racconta in poche righe perché merita.</p>
            </div>
            <div className="movie-corner-daily-count">
              <strong>{todayCount}<small> / 3</small></strong>
              <span>consigli di oggi</span>
            </div>
          </div>

          <form className="movie-corner-form" onSubmit={submitRecommendation}>
            <div className="movie-corner-form-title">
              <span className="movie-corner-step">01</span>
              <div><h3>La tua prossima visione</h3><p>Titolo obbligatorio. Piattaforma e recensione sono facoltative.</p></div>
            </div>
            <div className="movie-corner-form-grid">
              <label>
                <span>Tipo</span>
                <select
                  value={recommendationDraft.mediaType}
                  onChange={(event) => setRecommendationDraft((current) => ({ ...current, mediaType: event.target.value }))}
                >
                  <option value="film">Film</option>
                  <option value="series">Serie TV</option>
                </select>
              </label>
              <label className="movie-corner-wide">
                <span>Titolo</span>
                <input
                  required
                  maxLength={120}
                  value={recommendationDraft.title}
                  onChange={(event) => setRecommendationDraft((current) => ({ ...current, title: event.target.value }))}
                  placeholder="Es. Interstellar"
                />
              </label>
              <label className="movie-corner-wide">
                <span>Dove guardarlo <small>facoltativo</small></span>
                <input
                  maxLength={120}
                  value={recommendationDraft.platform}
                  onChange={(event) => setRecommendationDraft((current) => ({ ...current, platform: event.target.value }))}
                  placeholder="Es. Netflix, Prime Video, cinema…"
                />
              </label>
              <label className="movie-corner-wide">
                <span>La tua mini-recensione <small>facoltativa</small></span>
                <textarea
                  rows={3}
                  maxLength={700}
                  value={recommendationDraft.review}
                  onChange={(event) => setRecommendationDraft((current) => ({ ...current, review: event.target.value }))}
                  placeholder="Che cosa ti è piaciuto? Perché lo consiglieresti?"
                />
              </label>
            </div>
            <div className="movie-corner-form-footer">
              <span>{Math.max(0, 3 - todayCount)} {todayCount === 2 ? "consiglio disponibile" : "consigli disponibili"} oggi</span>
              <button type="submit" className="primary" disabled={busy || todayCount >= 3 || !recommendationDraft.title.trim()}>
                {busy ? "Pubblicazione…" : "Pubblica consiglio"}
              </button>
            </div>
            {todayCount >= 3 && <p className="movie-corner-limit-note">Hai già usato i tre consigli di oggi. Il limite si rinnova a mezzanotte, ora italiana.</p>}
            <p className="movie-corner-reward-note">Ricompensa: 5 Aura alla pubblicazione + 1 Aura per ogni apprezzamento ricevuto, fino a 30 Aura per consiglio.</p>
          </form>

          <div className="movie-corner-feed-heading">
            <div><p className="section-kicker">PASSAPAROLA</p><h2>Consigli della community</h2></div>
            <div className="movie-corner-filters" aria-label="Filtra consigli">
              <button type="button" className={recommendationFilter === "all" ? "active" : ""} onClick={() => setRecommendationFilter("all")}>Tutti</button>
              <button type="button" className={recommendationFilter === "film" ? "active" : ""} onClick={() => setRecommendationFilter("film")}>Film</button>
              <button type="button" className={recommendationFilter === "series" ? "active" : ""} onClick={() => setRecommendationFilter("series")}>Serie</button>
            </div>
          </div>

          {visibleRecommendations.length ? (
            <div className="movie-corner-recommendations">
              {visibleRecommendations.map((item) => {
                const ownVote = recommendationVotes[item.id];
                const isOwner = item.created_by === userId;
                return (
                  <article className="movie-corner-recommendation" key={item.id}>
                    <div className="movie-corner-card-top">
                      <span className={"movie-corner-type " + item.media_type}>{item.media_type === "film" ? "FILM" : "SERIE TV"}</span>
                      <time>{formatDate(item.created_at)}</time>
                    </div>
                    <h3>{item.title}</h3>
                    <p className="movie-corner-author">Consigliato da <strong>{item.author_name}</strong></p>
                    {item.platform && <p className="movie-corner-platform"><span aria-hidden="true">▸</span> Dove vederlo: <strong>{item.platform}</strong></p>}
                    {item.review && <blockquote>{item.review}</blockquote>}
                    <div className="movie-corner-card-bottom">
                      <div className="movie-corner-reward">
                        <span>Ricompensa autore</span>
                        <strong>{item.earned_points} / 30 <small>Aura</small></strong>
                      </div>
                      <div className="movie-corner-vote-counts">
                        <span>👍 {item.positive_votes}</span>
                        <span>↘ {item.negative_votes}</span>
                      </div>
                    </div>
                    {isOwner ? (
                      <p className="movie-corner-voted-note">Questo è un tuo consiglio.</p>
                    ) : ownVote !== undefined ? (
                      <p className="movie-corner-voted-note">{ownVote ? "Hai apprezzato questo consiglio." : "Hai indicato che non fa per te."}</p>
                    ) : (
                      <div className="movie-corner-vote-actions">
                        <button type="button" disabled={busy} onClick={() => voteRecommendation(item.id, true)}>👍 Lo consiglierei anch’io</button>
                        <button type="button" disabled={busy} onClick={() => voteRecommendation(item.id, false)}>Non fa per me</button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="movie-corner-empty">
              <span aria-hidden="true">✧</span>
              <h3>Ancora nessun consiglio</h3>
              <p>Puoi essere il primo a suggerire un film o una serie al circolo.</p>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="movie-corner-section-intro">
            <div>
              <p className="section-kicker">IL CINEMA VISTO DAI TOPOLONI</p>
              <h2>Film visti, votati e classificati</h2>
              <p>Aggiungi un film con il tuo voto. Quando è già presente, contribuisci alla stessa scheda: la media aggiornerà la classifica.</p>
            </div>
            <div className="movie-corner-ranking-mark" aria-hidden="true">★</div>
          </div>

          <form
            className="movie-corner-form movie-corner-film-form"
            onSubmit={(event) => submitFilmRating(event, filmDraft.title, filmDraft.rating, filmDraft.review, () => setFilmDraft(emptyFilm))}
          >
            <div className="movie-corner-form-title">
              <span className="movie-corner-step">02</span>
              <div><h3>Aggiungi un film o la tua valutazione</h3><p>Se il titolo è già in classifica, il tuo voto si aggiungerà alla media esistente.</p></div>
            </div>
            <div className="movie-corner-form-grid movie-corner-film-grid">
              <label className="movie-corner-wide">
                <span>Titolo del film</span>
                <input
                  required
                  maxLength={160}
                  value={filmDraft.title}
                  onChange={(event) => setFilmDraft((current) => ({ ...current, title: event.target.value }))}
                  placeholder="Es. Avatar"
                />
              </label>
              <label>
                <span>La tua valutazione</span>
                <select value={filmDraft.rating} onChange={(event) => setFilmDraft((current) => ({ ...current, rating: event.target.value }))}>
                  {Array.from({ length: 10 }, (_, index) => index + 1).map((value) => <option value={value} key={value}>{value} / 10</option>)}
                </select>
              </label>
              <label className="movie-corner-wide">
                <span>Mini-recensione <small>facoltativa</small></span>
                <textarea
                  rows={3}
                  maxLength={700}
                  value={filmDraft.review}
                  onChange={(event) => setFilmDraft((current) => ({ ...current, review: event.target.value }))}
                  placeholder="Una frase per spiegare il tuo voto…"
                />
              </label>
            </div>
            <div className="movie-corner-form-footer">
              <span>Una valutazione per utente e per film, modificabile nel tempo.</span>
              <button type="submit" className="primary" disabled={busy || !filmDraft.title.trim()}>{busy ? "Salvataggio…" : "Aggiungi alla classifica"}</button>
            </div>
          </form>

          <div className="movie-corner-feed-heading">
            <div><p className="section-kicker">GRADIMENTO DEL CIRCOLO</p><h2>Classifica dei film</h2></div>
            <span className="movie-corner-ranking-caption">Media dei voti × 10 = gradimento</span>
          </div>

          {rankedFilms.length ? (
            <div className="movie-corner-film-ranking">
              {rankedFilms.map((film, index) => (
                <article className="movie-corner-film-card" key={film.id}>
                  <div className="movie-corner-film-rank">{String(index + 1).padStart(2, "0")}</div>
                  <div className="movie-corner-film-main">
                    <div className="movie-corner-film-title-row">
                      <div><h3>{film.title}</h3><p>Inserito da {film.author_name}</p></div>
                      <div className="movie-corner-score">
                        <strong>{film.percentage}%</strong>
                        <span>{formatRating(film.average)} / 10</span>
                      </div>
                    </div>
                    <div className="movie-corner-score-track"><span style={{ width: film.percentage + "%" }} /></div>
                    <div className="movie-corner-film-meta">
                      <span>{film.ratingCount} {film.ratingCount === 1 ? "valutazione" : "valutazioni"}</span>
                      {film.ownRating && <strong>Il tuo voto: {film.ownRating.rating}/10</strong>}
                    </div>
                    {film.ratings.filter((item) => item.review).slice(0, 3).map((item) => (
                      <div className="movie-corner-film-review" key={item.id}>
                        <span><strong>{item.rater_name}</strong> · {item.rating}/10</span>
                        <p>{item.review}</p>
                      </div>
                    ))}
                    {filmEditorId === film.id ? (
                      <form className="movie-corner-inline-editor" onSubmit={(event) => submitFilmRating(event, film.title, filmEditorRating, filmEditorReview)}>
                        <label><span>Il tuo voto</span>
                          <select value={filmEditorRating} onChange={(event) => setFilmEditorRating(event.target.value)}>
                            {Array.from({ length: 10 }, (_, idx) => idx + 1).map((value) => <option value={value} key={value}>{value} / 10</option>)}
                          </select>
                        </label>
                        <label className="movie-corner-wide"><span>Recensione <small>facoltativa</small></span>
                          <textarea rows={2} maxLength={700} value={filmEditorReview} onChange={(event) => setFilmEditorReview(event.target.value)} placeholder="La tua opinione…" />
                        </label>
                        <div className="movie-corner-editor-actions">
                          <button type="button" className="movie-corner-cancel" onClick={() => setFilmEditorId(null)}>Annulla</button>
                          <button type="submit" className="primary" disabled={busy}>{busy ? "Salvataggio…" : "Salva il mio voto"}</button>
                        </div>
                      </form>
                    ) : (
                      <button type="button" className="movie-corner-rate-film" onClick={() => openFilmEditor(film)}>
                        {film.ownRating ? "Modifica la tua valutazione" : "＋ Valuta anche tu"}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="movie-corner-empty">
              <span aria-hidden="true">★</span>
              <h3>La classifica è ancora vuota</h3>
              <p>Inserisci il primo film e inaugura la graduatoria cinematografica del circolo.</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
