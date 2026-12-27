import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import { getSignedImageUrls, getGameImagePath } from "./lib/storageImages";

const LABEL = {
  "non-dignitosa": "Non Dignitosa", dignitosa: "Dignitosa", cmp: "CMP",
  profetica: "Profetica", indegna: "Indegna", omega: "Omega",
  special: "Special", forbidden: "Forbidden"
};
const STORAGE_PREFIX = "nostratopus:card-beauty-tournament:v1:";
const PAGE_SIZE = 500;

function isForbiddenCard(card) {
  return String(card?.rarity_key || "").trim().toLowerCase() === "forbidden";
}

function hasCompatibleSavedBracket(saved, availableIds) {
  if (!saved || !Array.isArray(saved.cards) || !Array.isArray(saved.rounds)) return false;
  if (saved.cards.some(isForbiddenCard)) return false;
  return saved.rounds.every(round =>
    Array.isArray(round?.matches) && round.matches.every(match =>
      [match?.cardA, match?.cardB, match?.winner].every(card =>
        !card || (!isForbiddenCard(card) && availableIds.has(card.id))
      )
    )
  );
}

function sortCards(cards) {
  return [...cards].sort((a, b) => {
    const an = a.public_number == null ? Number.MAX_SAFE_INTEGER : Number(a.public_number);
    const bn = b.public_number == null ? Number.MAX_SAFE_INTEGER : Number(b.public_number);
    return an - bn || String(a.name || "").localeCompare(String(b.name || ""), "it");
  });
}

function shuffle(items) {
  const values = [...items];
  for (let i = values.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

function readSaved(userId) {
  try {
    const value = JSON.parse(window.localStorage.getItem(STORAGE_PREFIX + userId) || "null");
    return value?.userId === userId && Array.isArray(value.cards) && Array.isArray(value.rounds) ? value : null;
  } catch { return null; }
}

function persist(userId, cards, rounds) {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + userId, JSON.stringify({
      userId, cards, rounds, updatedAt: new Date().toISOString()
    }));
  } catch (error) {
    console.warn("Salvataggio torneo non riuscito:", error?.message || error);
  }
}

function createFirstRound(cards) {
  const shuffled = shuffle(cards);
  const matches = [];
  for (let i = 0; i < shuffled.length; i += 2) {
    const a = shuffled[i];
    const b = shuffled[i + 1] || null;
    matches.push({ id: "r0m" + matches.length, cardA: a, cardB: b, winner: b ? null : a, bye: !b });
  }
  return [{ index: 0, matches }];
}

function buildNextRounds(inputRounds) {
  const rounds = inputRounds.map(round => ({
    ...round,
    matches: round.matches.map(match => ({ ...match }))
  }));
  while (rounds.length) {
    const last = rounds[rounds.length - 1];
    if (!last.matches.length || last.matches.some(match => !match.winner)) break;
    if (last.matches.length === 1) break;
    const winners = last.matches.map(match => match.winner);
    const matches = [];
    for (let i = 0; i < winners.length; i += 2) {
      const a = winners[i];
      const b = winners[i + 1] || null;
      matches.push({
        id: "r" + rounds.length + "m" + matches.length,
        cardA: a, cardB: b, winner: b ? null : a, bye: !b
      });
    }
    rounds.push({ index: rounds.length, matches });
    if (matches.some(match => !match.winner)) break;
  }
  return rounds;
}

function summarize(rounds) {
  const regularMatches = rounds.flatMap(round => round.matches).filter(match => !match.bye);
  const decided = regularMatches.filter(match => match.winner).length;
  const champion = rounds.length && rounds[rounds.length - 1].matches.length === 1
    ? rounds[rounds.length - 1].matches[0].winner : null;
  return { decided, total: regularMatches.length, remaining: regularMatches.length - decided, champion };
}

function CardArtwork({ card, url, onImageError }) {
  return (
    <div className="nt-beauty-art">
      {url
        ? <img
            src={url}
            alt={"Illustrazione di " + card.name}
            loading="eager"
            decoding="async"
            onError={() => onImageError?.(card)}
          />
        : <span className="nt-beauty-no-art">{card.storage_path ? "ILLUSTRAZIONE NON DISPONIBILE" : "NESSUNA ILLUSTRAZIONE"}</span>}
    </div>
  );
}

export default function CardBeautyTournament() {
  const [cards, setCards] = useState([]);
  const [imageUrls, setImageUrls] = useState({});
  const [rounds, setRounds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [imageLoading, setImageLoading] = useState(false);
  const [imageError, setImageError] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [activeRoundIndex, setActiveRoundIndex] = useState(0);
  const [showBracket, setShowBracket] = useState(true);
  const [accountId, setAccountId] = useState("");
  const requestId = useRef(0);

  const stats = useMemo(() => summarize(rounds), [rounds]);
  const activeRound = rounds[activeRoundIndex] || null;
  const activeMatchIndex = activeRound?.matches.findIndex(match => !match.winner && !match.bye) ?? -1;
  const activeMatch = activeMatchIndex >= 0 ? activeRound.matches[activeMatchIndex] : null;
  const artworkCards = useMemo(() => {
    if (stats.champion) return [stats.champion];
    return activeMatch ? [activeMatch.cardA, activeMatch.cardB].filter(Boolean) : [];
  }, [stats.champion?.id, activeMatch?.id]);

  const loadCatalog = useCallback(async () => {
    if (!supabase) throw new Error("Connessione al catalogo non disponibile.");
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const userId = sessionData?.session?.user?.id;
    if (!userId) throw new Error("Accedi a NostraTopus per aprire il torneo.");
    setAccountId(userId);

    const rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error: queryError } = await supabase.from("collectible_cards")
        .select("id,name,public_number,rarity_key,storage_path")
        .neq("rarity_key", "forbidden")
        .order("public_number", { ascending: true, nullsFirst: false })
        .order("name", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (queryError) throw queryError;
      rows.push(...(data || []));
      if (!data || data.length < PAGE_SIZE) break;
    }
    const available = sortCards(rows.filter(card => card?.id && card?.name && !isForbiddenCard(card)));
    if (available.length < 2) throw new Error("Servono almeno due carte disponibili per avviare il torneo.");
    setCards(available);

    const saved = readSaved(userId);
    const currentIds = new Set(available.map(card => card.id));
    const savedIds = new Set((saved?.cards || []).map(card => card.id));
    if (hasCompatibleSavedBracket(saved, currentIds) &&
        currentIds.size === savedIds.size &&
        [...currentIds].every(id => savedIds.has(id))) {
      setRounds(saved.rounds);
      const pendingRound = saved.rounds.findIndex(round =>
        round.matches.some(match => !match.winner && !match.bye)
      );
      setActiveRoundIndex(Math.max(0, pendingRound));
    } else {
      const first = createFirstRound(available);
      setRounds(first);
      setActiveRoundIndex(0);
      persist(userId, available, first);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadCatalog()
      .catch(cause => { if (active) setError(cause?.message || "Errore durante il caricamento del catalogo."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadCatalog]);

  useEffect(() => {
    if (!accountId || !cards.length) return;
    persist(accountId, cards, rounds);
  }, [accountId, cards, rounds]);

  const loadArtwork = useCallback(async (forceRefresh = false) => {
    const requestedCards = artworkCards.filter(card => card?.storage_path);
    const paths = [...new Set(requestedCards.map(card => getGameImagePath(card.storage_path, "q4")).filter(Boolean))];
    const thisRequest = ++requestId.current;

    setImageError("");
    if (!paths.length) {
      setImageLoading(false);
      return;
    }

    setImageLoading(true);
    try {
      // Only unlock the two artworks currently shown. The encrypted Q4 helper
      // still shares the same pack bytes and decrypted-image cache as bustine.
      const urls = await getSignedImageUrls(paths, {
        accessScope: "private",
        forceRefreshPaths: forceRefresh ? paths : []
      });
      if (thisRequest !== requestId.current) return;

      const mapped = {};
      requestedCards.forEach(card => {
        const path = getGameImagePath(card.storage_path, "q4");
        if (urls?.[path]) mapped[card.storage_path] = urls[path];
      });
      setImageUrls(current => ({ ...current, ...mapped }));

      const missing = requestedCards.filter(card => !mapped[card.storage_path]);
      if (missing.length) {
        setImageError("Non è stato possibile recuperare l’anteprima di " +
          missing.map(card => card.name).join(" e ") +
          ". Riprova a caricare le due immagini.");
      }
    } catch (cause) {
      if (thisRequest === requestId.current) {
        setImageError(cause?.message || "Errore durante lo sblocco delle due illustrazioni.");
      }
      console.warn("Immagini del duello non disponibili:", cause?.message || cause);
    } finally {
      if (thisRequest === requestId.current) setImageLoading(false);
    }
  }, [artworkCards]);

  const handleArtworkError = useCallback((card) => {
    if (card?.storage_path) {
      setImageUrls(current => {
        const next = { ...current };
        delete next[card.storage_path];
        return next;
      });
    }
    setImageError("Il browser non è riuscito a visualizzare l’anteprima. Puoi richiederla di nuovo.");
  }, []);

  useEffect(() => {
    void loadArtwork();
    return () => { requestId.current += 1; };
  }, [loadArtwork]);

  function chooseWinner(cardId) {
    if (!activeMatch) return;
    const winner = [activeMatch.cardA, activeMatch.cardB].find(card => card?.id === cardId);
    if (!winner) return;
    const changed = rounds.map((round, index) => index === activeRoundIndex
      ? {
          ...round,
          matches: round.matches.map(match => match.id === activeMatch.id ? { ...match, winner } : match)
        }
      : round);
    const advanced = buildNextRounds(changed);
    setRounds(advanced);
    const nextRoundIndex = advanced.findIndex(round =>
      round.matches.some(match => !match.winner && !match.bye)
    );
    if (nextRoundIndex >= 0) setActiveRoundIndex(nextRoundIndex);
    setStatus(winner.name + " passa il turno.");
  }

  function undoLastVote() {
    const changed = rounds.map(round => ({
      ...round, matches: round.matches.map(match => ({ ...match }))
    }));
    let undone = false;
    for (let roundIndex = changed.length - 1; roundIndex >= 0 && !undone; roundIndex -= 1) {
      for (let matchIndex = changed[roundIndex].matches.length - 1; matchIndex >= 0; matchIndex -= 1) {
        const match = changed[roundIndex].matches[matchIndex];
        if (match.winner && !match.bye && match.cardB) {
          match.winner = null;
          changed.splice(roundIndex + 1);
          undone = true;
          break;
        }
      }
    }
    if (!undone) return;
    const rebuilt = buildNextRounds(changed);
    setRounds(rebuilt);
    const next = rebuilt.findIndex(round => round.matches.some(match => !match.winner && !match.bye));
    setActiveRoundIndex(Math.max(0, next));
    setStatus("Ultima votazione annullata. Puoi scegliere di nuovo.");
  }

  function restartTournament() {
    const first = createFirstRound(cards);
    setRounds(first);
    setActiveRoundIndex(0);
    setStatus("Tabellone azzerato: nuovo ordine delle carte generato.");
  }

  const totalCards = cards.length;
  const firstRoundDuels = rounds[0]?.matches.filter(match => !match.bye).length || 0;

  if (loading) {
    return <section className="nt-beauty-tournament"><div className="loading-panel">Sto caricando tutte le carte di NostraTopus…</div></section>;
  }
  if (error) {
    return (
      <section className="nt-beauty-tournament">
        <header className="nt-beauty-hero">
          <p className="section-kicker">NOSTRATOPUS · TORNEO DELLE ILLUSTRAZIONI</p>
          <h2>La carta più bella</h2>
          <p>Un confronto alla volta, fino alla finale.</p>
        </header>
        <div className="nt-beauty-error" role="alert">{error}</div>
        <button type="button" className="primary" onClick={() => window.location.reload()}>Riprova</button>
      </section>
    );
  }

  return (
    <section className="nt-beauty-tournament">
      <header className="nt-beauty-hero">
        <p className="section-kicker">NOSTRATOPUS · TORNEO DELLE ILLUSTRAZIONI</p>
        <h2>Qual è la carta più bella?</h2>
        <p>Tutte le carte sul ring. Ogni sfida è uno scontro uno contro uno: guarda le due illustrazioni e premi quella che preferisci. La vincitrice passa al turno successivo fino alla corona finale.</p>
      </header>

      <div className="nt-beauty-stat-row">
        <div className="nt-beauty-stat"><strong>{totalCards}</strong><small>CARTE IN GARA</small></div>
        <div className="nt-beauty-stat"><strong>{stats.decided}/{stats.total}</strong><small>SCONTRI VOTATI</small></div>
        <div className="nt-beauty-stat"><strong>{rounds.length}</strong><small>TURNI GENERATI</small></div>
      </div>

      <div className="nt-beauty-progress">
        <div className="nt-beauty-progress-line">
          <strong>{stats.champion ? "TORNEO CONCLUSO" : activeMatch ? "SCONTRONTO IN CORSO" : "TURNO IN AGGIORNAMENTO"}</strong>
          <span>{stats.total ? Math.round(stats.decided / stats.total * 100) : 0}%</span>
        </div>
        <div className="nt-beauty-progress-track">
          <span style={{ width: (stats.total ? stats.decided / stats.total * 100 : 0) + "%" }} />
        </div>
        <small>{stats.remaining} scontri ancora da votare · {firstRoundDuels} accoppiamenti iniziali</small>
      </div>

      {status && <p className="notice" role="status">{status}</p>}

      {stats.champion ? (
        <div className="nt-beauty-winner">
          <p className="section-kicker">LA REGINA DELLE ILLUSTRAZIONI</p>
          <h3>🏆 {stats.champion.name}</h3>
          <CardArtwork
            card={stats.champion}
            url={imageUrls[stats.champion.storage_path]}
            onImageError={handleArtworkError}
          />
          <p>Ha vinto tutti gli scontri del tabellone. È la carta più bella secondo le tue scelte.</p>
          <button type="button" className="primary" onClick={restartTournament}>Ricomincia il torneo</button>
        </div>
      ) : activeMatch ? (
        <article className="nt-beauty-match">
          <div className="nt-beauty-match-head">
            <strong>TURNO {activeRoundIndex + 1} · DUELLO {activeMatchIndex + 1}</strong>
            <small>SCELTA ESTETICA</small>
          </div>
          <div className="nt-beauty-duel">
            {[activeMatch.cardA, activeMatch.cardB].map((card, index) => (
              <div className="nt-beauty-card" key={card.id}>
                <CardArtwork
                  card={card}
                  url={imageUrls[card.storage_path]}
                  onImageError={handleArtworkError}
                />
                <strong>{card.name}</strong>
                <small>{card.public_number == null ? "FUORI NUMERAZIONE" : "CARTA #" + String(card.public_number).padStart(2, "0")} · {LABEL[card.rarity_key] || card.rarity_key}</small>
                <button type="button" disabled={imageLoading || Boolean(card.storage_path && !imageUrls[card.storage_path])} onClick={() => chooseWinner(card.id)}>
                  SCEGLI QUESTA CARTA
                </button>
              </div>
            ))}
            <div className="nt-beauty-vs">VS</div>
          </div>
          {imageLoading && <p className="nt-beauty-hint">Sto sbloccando le due illustrazioni cifrate…</p>}
          {imageError && (
            <div className="nt-beauty-error" role="alert">
              <p>{imageError}</p>
              <button type="button" className="ghost small-btn" disabled={imageLoading} onClick={() => loadArtwork(true)}>
                Riprova anteprime
              </button>
            </div>
          )}
          <p className="nt-beauty-hint">Conta soltanto l’illustrazione. Rarità, forza, abilità e valore non influiscono sul risultato.</p>
          <div className="nt-beauty-controls">
            <button type="button" className="ghost small-btn" disabled={stats.decided === 0} onClick={undoLastVote}>Annulla ultima scelta</button>
            <button type="button" className="ghost small-btn" onClick={() => setShowBracket(value => !value)}>{showBracket ? "Nascondi tabellone" : "Mostra tabellone"}</button>
            <button type="button" className="ghost small-btn" onClick={restartTournament}>Ricomincia</button>
          </div>
        </article>
      ) : (
        <div className="nt-beauty-empty">Preparazione dello scontro successivo…</div>
      )}

      {showBracket && (
        <section className="nt-beauty-bracket">
          <div className="section-title-row">
            <div><p className="section-kicker">IL PERCORSO</p><h2>Tabellone del torneo</h2></div>
            <span className="section-count">{rounds.reduce((sum, round) => sum + round.matches.length, 0)} incontri</span>
          </div>
          {rounds.map((round, roundIndex) => (
            <article className="nt-beauty-round" key={round.index}>
              <h3>{round.matches.length === 1 ? "FINALE" : "TURNO " + (roundIndex + 1)}</h3>
              <div className="nt-beauty-match-list">
                {round.matches.map(match => (
                  <div className={"nt-beauty-match-row" + (match.winner ? " is-done" : "")} key={match.id}>
                    <span>{match.cardA?.name || "—"} {match.cardB ? "vs " + match.cardB.name : "— BYE"}</span>
                    <strong>{match.winner ? "✓ " + match.winner.name : "DA GIOCARE"}</strong>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </section>
      )}
      <p className="nt-beauty-footnote">Le scelte vengono salvate su questo dispositivo e legate al tuo account. Il torneo è personale: non modifica il catalogo, i possedimenti o le statistiche del gioco.</p>
    </section>
  );
}
