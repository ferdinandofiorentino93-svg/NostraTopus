import { useEffect, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import "./expansion-card-catalog-admin.css";

const BUCKET = "collectible-cards";
const EXPANSION_SLUG = "le-pazze-avventure";
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const RARITIES = [
  { value: "non-dignitosa", label: "Non Dignitosa" },
  { value: "dignitosa", label: "Dignitosa" },
  { value: "cmp", label: "CMP" },
  { value: "profetica", label: "Profetica" },
  { value: "indegna", label: "Indegna" },
  { value: "omega", label: "Omega" },
  { value: "special", label: "Special" }
];
const EMPTY_DRAFT = {
  id: null,
  name: "",
  internal_id: "",
  public_number: "",
  numbering_mode: "numbered",
  rarity_key: "non-dignitosa",
  storage_path: ""
};

function slugify(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "carta";
}

function getFileContentType(file) {
  if (file.type) return file.type;
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "webp") return "image/webp";
  if (extension === "png") return "image/png";
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  return "";
}

async function createQ4Image(sourceBlob) {
  if (typeof createImageBitmap !== "function") {
    throw new Error("Questo browser non supporta la codifica delle immagini in Q4.");
  }

  const bitmap = await createImageBitmap(sourceBlob);
  const width = Math.max(1, Math.round(bitmap.width * Math.min(1, 768 / bitmap.width)));
  const height = Math.max(1, Math.round(bitmap.height * Math.min(1, 768 / bitmap.width)));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  try {
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) throw new Error("Il browser non ha potuto preparare l'immagine Q4.");

    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.04));
    if (!blob || blob.type !== "image/webp") {
      throw new Error("La codifica Q4 non ha prodotto un file WebP valido.");
    }

    const check = await createImageBitmap(blob);
    const dimensionsMatch = check.width === width && check.height === height;
    check.close?.();
    if (!dimensionsMatch) throw new Error("La versione Q4 generata non ha dimensioni valide.");

    return { blob, width, height };
  } finally {
    bitmap.close?.();
    canvas.width = 0;
    canvas.height = 0;
  }
}

export default function ExpansionCardCatalogAdmin() {
  const [expansion, setExpansion] = useState(null);
  const [cards, setCards] = useState([]);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const fileInputRef = useRef(null);

  useEffect(() => {
    void loadCatalog();
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function loadCatalog() {
    if (!supabase) {
      setError("Connessione a Supabase non disponibile.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const { data: expansionRow, error: expansionError } = await supabase
        .from("collectible_expansions")
        .select("id,slug,display_name,is_published")
        .eq("slug", EXPANSION_SLUG)
        .maybeSingle();
      if (expansionError) throw expansionError;
      if (!expansionRow) throw new Error("Il catalogo della seconda espansione non è ancora stato inizializzato.");

      setExpansion(expansionRow);
      const { data: rows, error: cardsError } = await supabase
        .from("collectible_expansion_cards")
        .select("id,name,internal_id,public_number,rarity_key,storage_path,created_at,updated_at")
        .eq("expansion_id", expansionRow.id)
        .order("public_number", { ascending: true, nullsFirst: false })
        .order("created_at", { ascending: true });
      if (cardsError) throw cardsError;

      const loaded = rows || [];
      const urls = {};
      const paths = [...new Set(loaded.map((card) => card.storage_path).filter(Boolean))];
      for (let offset = 0; offset < paths.length; offset += 100) {
        const batch = paths.slice(offset, offset + 100);
        const { data: signedRows, error: signedError } = await supabase.storage
          .from(BUCKET)
          .createSignedUrls(batch, 60 * 60);
        if (signedError) throw signedError;
        (signedRows || []).forEach((item) => {
          if (item?.path && item?.signedUrl && !item?.error) urls[item.path] = item.signedUrl;
        });
      }

      setCards(loaded.map((card) => ({ ...card, imageUrl: urls[card.storage_path] || "" })));
    } catch (loadError) {
      setError(loadError?.message || "Non è stato possibile caricare il catalogo della seconda espansione.");
      setCards([]);
    } finally {
      setLoading(false);
    }
  }

  function resetDraft() {
    setDraft(EMPTY_DRAFT);
    setSelectedFile(null);
    setPreviewUrl("");
    setError("");
    setSuccess("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleFileChange(event) {
    const file = event.target.files?.[0] || null;
    setSelectedFile(file);
    setError("");
    if (file) setPreviewUrl(URL.createObjectURL(file));
    else setPreviewUrl("");
  }

  function editCard(card) {
    setDraft({
      id: card.id,
      name: card.name || "",
      internal_id: card.internal_id || "",
      public_number: card.public_number == null ? "" : String(card.public_number),
      numbering_mode: card.public_number == null ? "outnumbered" : "numbered",
      rarity_key: card.rarity_key,
      storage_path: card.storage_path || ""
    });
    setSelectedFile(null);
    setPreviewUrl(card.imageUrl || "");
    setError("");
    setSuccess("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!supabase || saving) return;

    const name = draft.name.trim();
    const internalId = draft.internal_id.trim();
    const publicNumber = draft.numbering_mode === "outnumbered" ? null : Number(draft.public_number);

    if (!expansion?.id) {
      setError("Il catalogo dell'espansione non è disponibile.");
      return;
    }
    if (!name) {
      setError("Inserisci il nome della carta.");
      return;
    }
    if (!internalId || internalId.length > 32) {
      setError("Inserisci un codice interno da 1 a 32 caratteri.");
      return;
    }
    if (draft.numbering_mode !== "outnumbered" &&
        (!Number.isInteger(publicNumber) || publicNumber < 1 || publicNumber > 90)) {
      setError("La numerazione della seconda espansione va da 1 a 90.");
      return;
    }
    if (!RARITIES.some((rarity) => rarity.value === draft.rarity_key)) {
      setError("Seleziona una rarità valida.");
      return;
    }
    if (!draft.id && !selectedFile) {
      setError("Per registrare una nuova carta devi selezionare la sua immagine.");
      return;
    }
    if (selectedFile) {
      const contentType = getFileContentType(selectedFile);
      if (!["image/png", "image/jpeg", "image/webp"].includes(contentType)) {
        setError("Formato non supportato. Usa PNG, JPG o WEBP.");
        return;
      }
      if (selectedFile.size > MAX_FILE_SIZE) {
        setError("L'immagine supera il limite di 20 MB.");
        return;
      }
    }

    setSaving(true);
    setError("");
    setSuccess("");
    let uploadedPath = "";
    try {
      let nextPath = draft.storage_path || "";
      if (selectedFile) {
        setSuccess("Codifica Q4 in corso: l'immagine originale non verrà caricata.");
        const converted = await createQ4Image(selectedFile);
        const stamp = globalThis.crypto?.randomUUID?.() || Date.now().toString(36);
        const numberPrefix = publicNumber == null ? "outnumbered" : String(publicNumber).padStart(2, "0");
        const folder = publicNumber == null ? "outnumbered" : "numbered";
        const path = "game-q4/expansions/" + EXPANSION_SLUG + "/" + folder + "/" +
          numberPrefix + "-" + slugify(name) + "-" + stamp + ".webp";

        const { data: uploaded, error: uploadError } = await supabase.storage
          .from(BUCKET)
          .upload(path, converted.blob, {
            cacheControl: "31536000",
            contentType: "image/webp",
            upsert: false
          });
        if (uploadError) throw uploadError;
        uploadedPath = uploaded.path;
        nextPath = uploaded.path;
      }

      if (!nextPath) throw new Error("L'immagine Q4 della carta non è disponibile.");

      const { data: savedId, error: saveError } = await supabase.rpc("save_collectible_expansion_card", {
        p_card_id: draft.id,
        p_expansion_id: expansion.id,
        p_internal_id: internalId,
        p_name: name,
        p_public_number: publicNumber,
        p_rarity_key: draft.rarity_key,
        p_storage_path: nextPath
      });
      if (saveError) throw saveError;
      if (!savedId) throw new Error("Il database non ha restituito l'identificativo della carta.");

      if (uploadedPath && draft.storage_path && draft.storage_path !== uploadedPath) {
        const { error: removeError } = await supabase.storage.from(BUCKET).remove([draft.storage_path]);
        if (removeError) {
          setSuccess("Carta salvata in Q4. Il vecchio file immagine è rimasto nell'archivio.");
        }
      }

      await loadCatalog();
      const confirmation = draft.id ? "Carta della seconda espansione aggiornata." : "Carta aggiunta a Le Pazze Avventure.";
      setSuccess(confirmation + " File inviato allo Storage già in WebP Q4 (max 768 px, qualità 4%).");
      resetDraft();
      setSuccess(confirmation + " File inviato allo Storage già in WebP Q4 (max 768 px, qualità 4%).");
    } catch (saveError) {
      if (uploadedPath) {
        await supabase.storage.from(BUCKET).remove([uploadedPath]).catch(() => {});
      }
      if (saveError?.code === "23505") {
        const detail = (saveError.message || "") + " " + (saveError.details || "");
        setError(detail.includes("internal_id")
          ? "Questo codice interno è già utilizzato."
          : "Questo numero è già assegnato a un'altra carta di Le Pazze Avventure.");
      } else {
        setError(saveError?.message || "Non è stato possibile salvare la carta.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function deleteCard(card) {
    if (!supabase || saving || deletingId || !expansion?.id) return;
    const label = card.public_number == null ? "outnumbered" : "n. " + String(card.public_number).padStart(2, "0") + "/90";
    const confirmed = window.confirm(
      "Vuoi eliminare "" + card.name + "" (" + label + ")?\n\nLa carta verrà rimossa solo dal catalogo di Le Pazze Avventure. L'operazione non può essere annullata."
    );
    if (!confirmed) return;

    setDeletingId(card.id);
    setError("");
    setSuccess("");
    try {
      const { data: storagePath, error: deleteError } = await supabase.rpc(
        "delete_collectible_expansion_card",
        { p_card_id: card.id }
      );
      if (deleteError) throw deleteError;

      let cleanupFailed = false;
      if (storagePath) {
        const { error: storageError } = await supabase.storage.from(BUCKET).remove([storagePath]);
        cleanupFailed = Boolean(storageError);
      }
      if (draft.id === card.id) resetDraft();
      await loadCatalog();
      setSuccess(cleanupFailed
        ? "Carta rimossa dal catalogo. Il file Q4 è rimasto nello Storage."
        : "Carta " + label + " rimossa da Le Pazze Avventure.");
    } catch (deleteError) {
      setError(deleteError?.message || "Non è stato possibile eliminare la carta.");
    } finally {
      setDeletingId(null);
    }
  }

  const numberedCards = cards.filter((card) => card.public_number != null);
  const outnumberedCards = cards.filter((card) => card.public_number == null);
  const numberedFilled = new Set(numberedCards.map((card) => Number(card.public_number))).size;

  return (
    <section className="expansion-card-admin panel">
      <div className="expansion-card-admin-heading">
        <div>
          <p className="eyebrow">SECONDA ESPANSIONE · ARCHIVIO PRIVATO</p>
          <h2>{expansion?.display_name || "Le Pazze Avventure"}</h2>
          <p>Catalogo separato dalla prima espansione. Le carte qui inserite restano in bozza: non compaiono agli utenti, negli album personali o nelle bustine.</p>
        </div>
        <div className="expansion-card-admin-status">
          <strong>{numberedFilled}<span>/90</span></strong>
          <small>NUMERI OCCUPATI</small>
          <span className="expansion-card-admin-private">NON PUBBLICATA</span>
        </div>
      </div>

      <div className="expansion-card-admin-summary">
        <span><strong>{numberedCards.length}</strong> carte numerate</span>
        <span><strong>{outnumberedCards.length}</strong> carte outnumbered</span>
        <span><strong>{cards.length}</strong> carte totali</span>
        <button type="button" className="ghost small-btn" onClick={loadCatalog} disabled={loading || saving || Boolean(deletingId)}>↻ Aggiorna</button>
      </div>

      <div className="expansion-card-admin-layout">
        <form className="expansion-card-admin-form" onSubmit={handleSubmit}>
          <div className="expansion-card-admin-form-heading">
            <div>
              <span className="card-catalog-step">{draft.id ? "MODIFICA CARTA" : "NUOVA CARTA"}</span>
              <h3>{draft.id ? draft.name : "Aggiungi alla seconda espansione"}</h3>
            </div>
            {draft.id && <button type="button" className="ghost small-btn" onClick={resetDraft} disabled={saving}>Nuova carta</button>}
          </div>

          <label className="card-catalog-field">
            <span>Nome della carta</span>
            <input value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} maxLength={100} required placeholder="Nome della carta" />
          </label>

          <label className="card-catalog-field">
            <span>Codice identificativo interno</span>
            <input value={draft.internal_id} onChange={(event) => setDraft((current) => ({ ...current, internal_id: event.target.value }))} maxLength={32} required placeholder="Es. PZ001" autoCapitalize="characters" />
            <small>Visibile solo agli amministratori; non viene mostrato ai giocatori.</small>
          </label>

          <div className="expansion-card-admin-fields">
            <label className="card-catalog-field">
              <span>Numerazione</span>
              <select value={draft.numbering_mode} onChange={(event) => setDraft((current) => ({
                ...current,
                numbering_mode: event.target.value,
                public_number: event.target.value === "outnumbered" ? "" : current.public_number
              }))}>
                <option value="numbered">Numerata · 1–90</option>
                <option value="outnumbered">Outnumbered · senza numero</option>
              </select>
              {draft.numbering_mode === "numbered"
                ? <input type="number" min="1" max="90" step="1" value={draft.public_number} onChange={(event) => setDraft((current) => ({ ...current, public_number: event.target.value }))} required placeholder="Numero da 1 a 90" />
                : <div className="card-catalog-unnumbered-note">OUTNUMBERED · SENZA NUMERO PUBBLICO</div>}
            </label>

            <label className="card-catalog-field">
              <span>Rarità</span>
              <select value={draft.rarity_key} onChange={(event) => setDraft((current) => ({ ...current, rarity_key: event.target.value }))}>
                {RARITIES.map((rarity) => <option key={rarity.value} value={rarity.value}>{rarity.label}</option>)}
              </select>
            </label>
          </div>

          <label className="card-catalog-field">
            <span>Illustrazione della carta</span>
            <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" onChange={handleFileChange} />
            <small>PNG, JPG o WEBP · massimo 20 MB. La codifica Q4 viene eseguita sul dispositivo prima dell'upload; la sorgente originale non viene caricata.</small>
          </label>

          {previewUrl && (
            <div className="card-catalog-preview-wrap">
              <img src={previewUrl} alt="Anteprima della carta" className="card-catalog-preview" />
              <span>{selectedFile ? selectedFile.name + " · anteprima sorgente" : "Immagine Q4 archiviata"}</span>
            </div>
          )}

          {error && <div className="card-catalog-message error" role="alert">{error}</div>}
          {success && <div className="card-catalog-message success" role="status">{success}</div>}

          <div className="card-catalog-form-actions">
            <button type="submit" className="primary" disabled={saving || loading || Boolean(deletingId)}>
              {saving ? "Codifica Q4 e caricamento…" : draft.id ? "Salva modifiche" : "Codifica Q4 e aggiungi carta"}
            </button>
            {draft.id && <button type="button" className="ghost" onClick={resetDraft} disabled={saving}>Annulla</button>}
          </div>
        </form>

        <div className="expansion-card-admin-list">
          <section>
            <div className="expansion-card-admin-list-heading">
              <div><span className="card-catalog-step">CATALOGO NUMERATO</span><h3>Carte 1–90</h3></div>
              <span>{numberedCards.length}/90</span>
            </div>
            {numberedCards.length ? (
              <div className="expansion-card-admin-items">
                {numberedCards.map((card) => (
                  <article className={draft.id === card.id ? "expansion-card-admin-item selected" : "expansion-card-admin-item"} key={card.id}>
                    <div className="expansion-card-admin-thumb">{card.imageUrl ? <img src={card.imageUrl} alt={card.name} loading="lazy" decoding="async" /> : <span>Q4</span>}</div>
                    <div className="expansion-card-admin-item-copy">
                      <strong>{String(card.public_number).padStart(2, "0")}/90 · {card.name}</strong>
                      <span>{RARITIES.find((rarity) => rarity.value === card.rarity_key)?.label || card.rarity_key}</span>
                      <small>{card.internal_id}</small>
                    </div>
                    <div className="expansion-card-admin-item-actions">
                      <button type="button" className="ghost small-btn" onClick={() => editCard(card)} disabled={saving || Boolean(deletingId)}>Apri</button>
                      <button type="button" className="ghost small-btn card-catalog-delete-btn" onClick={() => deleteCard(card)} disabled={saving || Boolean(deletingId)}>{deletingId === card.id ? "Eliminazione…" : "Elimina"}</button>
                    </div>
                  </article>
                ))}
              </div>
            ) : <p className="card-catalog-empty">Nessuna carta numerata inserita.</p>}
          </section>

          <section className="expansion-card-admin-outnumbered">
            <div className="expansion-card-admin-list-heading">
              <div><span className="card-catalog-step">FUORI NUMERAZIONE</span><h3>Carte outnumbered</h3></div>
              <span>{outnumberedCards.length}</span>
            </div>
            {outnumberedCards.length ? (
              <div className="expansion-card-admin-items">
                {outnumberedCards.map((card) => (
                  <article className={draft.id === card.id ? "expansion-card-admin-item selected" : "expansion-card-admin-item"} key={card.id}>
                    <div className="expansion-card-admin-thumb">{card.imageUrl ? <img src={card.imageUrl} alt={card.name} loading="lazy" decoding="async" /> : <span>Q4</span>}</div>
                    <div className="expansion-card-admin-item-copy">
                      <strong>{card.name}</strong>
                      <span>{RARITIES.find((rarity) => rarity.value === card.rarity_key)?.label || card.rarity_key} · OUTNUMBERED</span>
                      <small>{card.internal_id}</small>
                    </div>
                    <div className="expansion-card-admin-item-actions">
                      <button type="button" className="ghost small-btn" onClick={() => editCard(card)} disabled={saving || Boolean(deletingId)}>Apri</button>
                      <button type="button" className="ghost small-btn card-catalog-delete-btn" onClick={() => deleteCard(card)} disabled={saving || Boolean(deletingId)}>{deletingId === card.id ? "Eliminazione…" : "Elimina"}</button>
                    </div>
                  </article>
                ))}
              </div>
            ) : <p className="card-catalog-empty">Nessuna carta outnumbered inserita.</p>}
          </section>
        </div>
      </div>
    </section>
  );
}
