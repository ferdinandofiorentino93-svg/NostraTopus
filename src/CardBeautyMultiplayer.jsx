import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase";
import { getSignedImageUrls, getThumbnailPath } from "./lib/storageImages";
import "./card-beauty-multiplayer.css";

function formatRemaining(deadline, now) {
  const ms = Math.max(0, new Date(deadline || 0).getTime() - now);
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [hours, minutes, seconds].map(value => String(value).padStart(2, "0")).join(":");
}

function CardVoteButton({ duel, card, side, imageUrl, busy, onVote, onImageError }) {
  const votes = side === "a" ? Number(duel.votes_a || 0) : Number(duel.votes_b || 0);
  const selected = duel.my_vote === card.id;
  const total = Number(duel.votes_a || 0) + Number(duel.votes_b || 0);
  const isLeader = side === "a"
    ? Number(duel.votes_a || 0) > Number(duel.votes_b || 0)
    : Number(duel.votes_b || 0) > Number(duel.votes_a || 0);
  return (
    <button
      type="button"
      className={"nt-beauty-mp-option" + (selected ? " is-voted" : "")}
      disabled={busy}
      onClick={() => onVote(duel.id, card.id)}
      aria-pressed={selected}
      aria-label={"Vota " + card.name + ". " + votes + " voti."}
    >
      <span className="nt-beauty-mp-art">
        {imageUrl
          ? <img src={imageUrl} alt={"Illustrazione di " + card.name} loading="lazy" decoding="async" onError={() => onImageError(card.storage_path)} />
          : <span aria-hidden="true">▧</span>}
      </span>
      <span className="nt-beauty-mp-card-copy">
        <strong>{card.name}</strong>
        <small>{card.public_number == null ? "FUORI NUMERAZIONE" : "CARTA #" + String(card.public_number).padStart(2, "0")}</small>
        <span className="nt-beauty-mp-leader">{selected ? "✓ IL TUO VOTO" : isLeader ? "IN VANTAGGIO" : total === 0 ? "SCEGLI QUESTA CARTA" : ""}</span>
      </span>
      <span className="nt-beauty-mp-votes">{votes}<small>VOTI</small></span>
    </button>
  );
}

export default function CardBeautyMultiplayer({ compact = false, onOpen }) {
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [imageUrls, setImageUrls] = useState({});
  const [imageErrors, setImageErrors] = useState({});
  const [imageRetry, setImageRetry] = useState(0);
  const [imageLoading, setImageLoading] = useState(false);
  const [imageError, setImageError] = useState("");

  const refresh = useCallback(async () => {
    if (!supabase) throw new Error("Connessione al Circolo non disponibile.");
    const { data, error: rpcError } = await supabase.rpc("get_card_beauty_multiplayer_state");
    if (rpcError) throw rpcError;
    setSnapshot(data || null);
    return data;
  }, []);

  useEffect(() => {
    let active = true;
    let pending = false;
    let timerId = null;
    const load = async () => {
      if (pending) return;
      pending = true;
      try {
        const data = await refresh();
        if (active && data) setError("");
      } catch (cause) {
        if (active) setError(cause?.message || "Impossibile caricare le sfide multiplayer.");
      } finally {
        pending = false;
        if (active) setLoading(false);
      }
    };
    const scheduleLoad = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => { void load(); }, 180);
    };
    void load();
    const channel = supabase?.channel("card-beauty-multiplayer")
      .on("postgres_changes", { event: "*", schema: "public", table: "card_beauty_multiplayer_state" }, scheduleLoad)
      .on("postgres_changes", { event: "*", schema: "public", table: "card_beauty_multiplayer_duels" }, scheduleLoad)
      .subscribe();
    const refreshTimer = window.setInterval(() => { void load(); }, compact ? 60_000 : 30_000);
    const clockTimer = window.setInterval(() => setNow(Date.now()), compact ? 10_000 : 1000);
    return () => {
      active = false;
      window.clearInterval(refreshTimer);
      window.clearInterval(clockTimer);
      if (timerId !== null) window.clearTimeout(timerId);
      if (channel && supabase) void supabase.removeChannel(channel);
    };
  }, [refresh, compact]);

  const duels = snapshot?.duels || [];
  const artworkKey = duels.flatMap(duel => [
    duel.card_a?.storage_path,
    duel.card_b?.storage_path
  ]).filter(Boolean).join("|");

  useEffect(() => {
    let active = true;
    const cardPaths = [...new Set(artworkKey.split("|").filter(Boolean))];
    const thumbnailPaths = cardPaths.map(path => getThumbnailPath(path));
    setImageError("");
    if (!thumbnailPaths.length) {
      setImageLoading(false);
      return undefined;
    }
    setImageLoading(true);
    getSignedImageUrls(thumbnailPaths, { accessScope: "private" })
      .then(urls => {
        if (!active) return;
        const mapped = {};
        cardPaths.forEach(path => {
          const thumbnailPath = getThumbnailPath(path);
          if (urls?.[thumbnailPath]) mapped[path] = urls[thumbnailPath];
        });
        setImageUrls(current => ({ ...current, ...mapped }));
        const missing = cardPaths.filter(path => !mapped[path] && !imageUrls[path]);
        if (missing.length) setImageError("Alcune anteprime non sono ancora disponibili.");
      })
      .catch(cause => {
        if (active) setImageError(cause?.message || "Non è stato possibile sbloccare le illustrazioni.");
      })
      .finally(() => { if (active) setImageLoading(false); });
    return () => { active = false; };
  }, [artworkKey, imageRetry]);

  const vote = useCallback(async (duelId, cardId) => {
    if (!supabase || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const { error: voteError } = await supabase.rpc("cast_card_beauty_multiplayer_vote", {
        p_duel_id: duelId,
        p_card_id: cardId
      });
      if (voteError) throw voteError;
      setNotice("Voto registrato. Puoi cambiare scelta fino alla chiusura del gruppo.");
      await refresh();
    } catch (cause) {
      setNotice(cause?.message || "Non è stato possibile registrare il voto.");
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }, [busy, refresh]);

  const remaining = useMemo(
    () => snapshot?.deadline_at ? formatRemaining(snapshot.deadline_at, now) : "—",
    [snapshot?.deadline_at, now]
  );

  const handleImageError = useCallback((path) => {
    if (path) setImageErrors(current => ({ ...current, [path]: true }));
    setImageError("Il browser non è riuscito a visualizzare una delle anteprime.");
  }, []);

  if (loading) {
    return <section className={"nt-beauty-mp" + (compact ? " is-compact" : "")}><div className="nt-beauty-mp-loading">Caricamento delle sfide del Circolo…</div></section>;
  }

  if (error) {
    return (
      <section className={"nt-beauty-mp" + (compact ? " is-compact" : "")}>
        <div className="nt-beauty-mp-heading">
          <div><p className="section-kicker">LA CARTA PIÙ BELLA · MULTIPLAYER</p><h2>Voto del Circolo</h2></div>
        </div>
        <p className="nt-beauty-mp-error" role="alert">{error}</p>
        <button type="button" className="ghost small-btn" onClick={() => refresh().then(setSnapshot).catch(cause => setError(cause?.message || "Errore di caricamento."))}>Riprova</button>
      </section>
    );
  }

  const champion = snapshot?.champion;
  const majority = Number(snapshot?.majority_required || 0);
  const electorate = Number(snapshot?.eligible_voters || 0);

  return (
    <section className={"nt-beauty-mp" + (compact ? " is-compact" : "")}>
      <div className="nt-beauty-mp-heading">
        <div>
          <p className="section-kicker">LA CARTA PIÙ BELLA · MULTIPLAYER</p>
          <h2>{compact ? "Vota le sfide del Circolo" : "La carta più bella · Voto globale"}</h2>
          <p>{compact ? "Quattro duelli live: ogni voto conta." : "Quattro scontri uno contro uno alla volta. I voti sono condivisi da tutti gli account."}</p>
        </div>
        <span className="nt-beauty-mp-live"><i /> LIVE</span>
      </div>

      {snapshot?.status === "completed" && champion ? (
        <div className="nt-beauty-mp-champion">
          <span>🏆</span>
          <div><small>VINCITRICE DEL TORNEO</small><strong>{champion.name}</strong></div>
        </div>
      ) : (
        <>
          <div className="nt-beauty-mp-status">
            <div><strong>TURNO {snapshot?.round_number || 1} · GRUPPO {snapshot?.batch_number || 1}</strong><small>{duels.length} duelli aperti · quorum {majority}/{electorate} voti per duello</small></div>
            <div className="nt-beauty-mp-countdown"><small>AVANZAMENTO TRA</small><strong>{remaining}</strong></div>
          </div>

          <div className="nt-beauty-mp-grid">
            {duels.map((duel, index) => {
              const total = Number(duel.votes_a || 0) + Number(duel.votes_b || 0);
              const aVotes = Number(duel.votes_a || 0);
              const bVotes = Number(duel.votes_b || 0);
              const aShare = total > 0 ? aVotes / total * 100 : 50;
              const a = duel.card_a;
              const b = duel.card_b;
              return (
                <article className="nt-beauty-mp-duel" key={duel.id}>
                  <header><strong>SFIDA {index + 1}</strong><span>{total} VOTI</span></header>
                  <div className="nt-beauty-mp-options">
                    <CardVoteButton duel={duel} card={a} side="a" imageUrl={imageErrors[a?.storage_path] ? "" : imageUrls[a?.storage_path]} busy={busy} onVote={vote} onImageError={handleImageError} />
                    <CardVoteButton duel={duel} card={b} side="b" imageUrl={imageErrors[b?.storage_path] ? "" : imageUrls[b?.storage_path]} busy={busy} onVote={vote} onImageError={handleImageError} />
                  </div>
                  <div className="nt-beauty-mp-vote-bar"><span style={{ width: aShare + "%" }} /></div>
                  <footer>
                    <span>{aVotes} – {bVotes}</span>
                    <strong>{total === 0 ? "IN ATTESA DI VOTI" : aVotes === bVotes ? "PARITÀ" : aVotes > bVotes ? "IN VANTAGGIO: " + a.name : "IN VANTAGGIO: " + b.name}</strong>
                  </footer>
                </article>
              );
            })}
          </div>

          {duels.length === 0 && <p className="nt-beauty-mp-empty">Nuove sfide in preparazione. La classifica si aggiornerà automaticamente.</p>}
          {imageLoading && <p className="nt-beauty-mp-footnote">Caricamento delle miniature delle otto carte…</p>}
          {imageError && <div className="nt-beauty-mp-error" role="alert"><span>{imageError}</span><button type="button" onClick={() => { setImageErrors({}); setImageRetry(value => value + 1); }}>Riprova immagini</button></div>}
          {notice && <p className="nt-beauty-mp-notice" role="status">{notice}</p>}
          <p className="nt-beauty-mp-footnote">Ogni account può votare una volta per sfida e cambiare voto fino alla chiusura del gruppo. Se tutti e quattro i duelli raggiungono il quorum avanzano subito; altrimenti il gruppo si chiude dopo sei ore. In caso di parità passano entrambe le carte.</p>
        </>
      )}

      {compact && onOpen && <button type="button" className="nt-beauty-mp-open" onClick={onOpen}>Apri modalità multiplayer ↗</button>}
    </section>
  );
}
