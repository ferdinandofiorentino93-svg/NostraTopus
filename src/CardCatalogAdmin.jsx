import { useEffect, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import "./card-catalog-admin.css";

const BUCKET = "collectible-cards";
const MAX_FILE_SIZE = 20 * 1024 * 1024;

const RARITIES = [
  { value: "non-dignitosa", label: "Non Dignitosa" },
  { value: "dignitosa", label: "Dignitosa" },
  { value: "cmp", label: "CMP" },
  { value: "profetica", label: "Profetica" },
  { value: "indegna", label: "Indegna · non numerata" },
  { value: "omega", label: "Omega · rarità massima" },
  { value: "special", label: "Special · mini set ed espansioni tematiche · 6 copie (7 per Vullo “Jolasveinar”)" },
  { value: "forbidden", label: "Forbidden · esclusiva della carta 91" }
];

const EMPTY_DRAFT = {
  id: null,
  name: "",
  internal_id: "",
  public_number: "",
  rarity_key: "non-dignitosa",
  storage_path: "",
  storage_back_path: ""
};

function publicImageUrl(path) {
  if (!path || !supabase) return "";
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

function slugify(value) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "carta";
}

function imageContentType(file) {
  if (file.type) return file.type;
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "webp") return "image/webp";
  if (extension === "png") return "image/png";
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  return "";
}

export default function CardCatalogAdmin() {
  const [cards, setCards] = useState([]);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [selectedBackFile, setSelectedBackFile] = useState(null);
  const [backPreviewUrl, setBackPreviewUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingCardId, setDeletingCardId] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const fileInputRef = useRef(null);
  const backFileInputRef = useRef(null);

  const fallbackPackImage = import.meta.env.BASE_URL + "before-the-ko-pack.jpg";
  const packFileInputRef = useRef(null);
  const [packImagePath, setPackImagePath] = useState("");
  const [packImageUrl, setPackImageUrl] = useState(fallbackPackImage);
  const [selectedPackFile, setSelectedPackFile] = useState(null);
  const [packPreviewUrl, setPackPreviewUrl] = useState("");
  const [packLoading, setPackLoading] = useState(true);
  const [packSaving, setPackSaving] = useState(false);
  const [packError, setPackError] = useState("");
  const [packSuccess, setPackSuccess] = useState("");

  useEffect(() => {
    loadCards();
    loadPackSettings();
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      if (backPreviewUrl.startsWith("blob:")) URL.revokeObjectURL(backPreviewUrl);
    };
  }, [backPreviewUrl]);

  useEffect(() => {
    return () => {
      if (packPreviewUrl.startsWith("blob:")) URL.revokeObjectURL(packPreviewUrl);
    };
  }, [packPreviewUrl]);

  async function loadPackSettings() {
    if (!supabase) {
      setPackError("Connessione a Supabase non disponibile.");
      setPackLoading(false);
      return;
    }
    setPackLoading(true);
    const { data, error: settingsError } = await supabase
      .from("collectible_pack_settings")
      .select("storage_path")
      .eq("id", 1)
      .maybeSingle();
    if (settingsError) {
      setPackError(settingsError.message || "Non è stato possibile leggere l'immagine della bustina.");
    } else {
      const path = data?.storage_path || "";
      setPackImagePath(path);
      setPackImageUrl(path ? publicImageUrl(path) : fallbackPackImage);
      setPackError("");
    }
    setPackLoading(false);
  }

  function handlePackFileChange(event) {
    const file = event.target.files?.[0] || null;
    setSelectedPackFile(file);
    setPackError("");
    setPackSuccess("");
    if (file) setPackPreviewUrl(URL.createObjectURL(file));
    else setPackPreviewUrl("");
  }

  async function handlePackImageSave(event) {
    event.preventDefault();
    if (!supabase || packSaving || !selectedPackFile) {
      if (!selectedPackFile) setPackError("Seleziona prima la nuova immagine della bustina.");
      return;
    }

    const contentType = imageContentType(selectedPackFile);
    if (!["image/png", "image/jpeg", "image/webp"].includes(contentType)) {
      setPackError("Formato non supportato. Usa PNG, JPG o WEBP.");
      return;
    }
    if (selectedPackFile.size > MAX_FILE_SIZE) {
      setPackError("L'immagine supera il limite di 20 MB.");
      return;
    }

    setPackSaving(true);
    setPackError("");
    setPackSuccess("");
    let uploadedPath = "";
    try {
      const extension = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1];
      const stamp = globalThis.crypto?.randomUUID?.() || Date.now().toString(36);
      const path = `pack/cover-${stamp}.${extension}`;
      const { data: uploaded, error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(path, selectedPackFile, {
          cacheControl: "31536000",
          contentType,
          upsert: false
        });
      if (uploadError) throw uploadError;
      uploadedPath = uploaded.path;

      const { error: saveError } = await supabase
        .from("collectible_pack_settings")
        .upsert({
          id: 1,
          storage_path: uploadedPath,
          updated_at: new Date().toISOString()
        }, { onConflict: "id" });
      if (saveError) throw saveError;

      const previousPath = packImagePath;
      setPackImagePath(uploadedPath);
      setPackImageUrl(publicImageUrl(uploadedPath));
      setSelectedPackFile(null);
      setPackPreviewUrl("");
      if (packFileInputRef.current) packFileInputRef.current.value = "";
      setPackSuccess("Immagine della bustina aggiornata. La nuova copertina verrà usata nello sbusto.");
      if (previousPath && previousPath !== uploadedPath) {
        const { error: removeError } = await supabase.storage.from(BUCKET).remove([previousPath]);
        if (removeError) setPackSuccess("Nuova immagine attiva. La vecchia copia è rimasta nell'archivio.");
      }
    } catch (saveError) {
      if (uploadedPath) {
        await supabase.storage.from(BUCKET).remove([uploadedPath]).catch(() => {});
      }
      setPackError(saveError.message || "Non è stato possibile aggiornare l'immagine della bustina.");
    } finally {
      setPackSaving(false);
    }
  }

  async function loadCards() {
    if (!supabase) {
      setError("Connessione a Supabase non disponibile.");
      setLoading(false);
      return false;
    }

    setLoading(true);
    try {
      // Read the administrative catalogue through a guarded SECURITY DEFINER RPC.
      // This avoids relying on direct client SELECT privileges for private card IDs.
      const { data, error: loadError } = await supabase.rpc("get_admin_collectible_cards");
      if (loadError) throw loadError;

      setCards(data || []);
      setError("");
      return true;
    } catch (loadError) {
      setError(loadError.message || "Non è stato possibile leggere il catalogo.");
      return false;
    } finally {
      setLoading(false);
    }
  }

  function startNewCard() {
    setDraft(EMPTY_DRAFT);
    setSelectedFile(null);
    setPreviewUrl("");
    setSelectedBackFile(null);
    setBackPreviewUrl("");
    setError("");
    setSuccess("");
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (backFileInputRef.current) backFileInputRef.current.value = "";
  }

  function editCard(card) {
    setDraft({
      id: card.id,
      name: card.name,
      internal_id: card.internal_id || "",
      public_number: card.public_number == null ? "" : String(card.public_number),
      rarity_key: card.rarity_key,
      storage_path: card.storage_path || "",
      storage_back_path: card.storage_back_path || ""
    });
    setSelectedFile(null);
    setPreviewUrl(publicImageUrl(card.storage_path));
    setSelectedBackFile(null);
    setBackPreviewUrl(publicImageUrl(card.storage_back_path));
    setError("");
    setSuccess("");
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (backFileInputRef.current) backFileInputRef.current.value = "";
  }

  function handleFileChange(event) {
    const file = event.target.files?.[0] || null;
    setSelectedFile(file);
    setError("");
    if (file) setPreviewUrl(URL.createObjectURL(file));
    else setPreviewUrl(publicImageUrl(draft.storage_path));
  }

  function handleBackFileChange(event) {
    const file = event.target.files?.[0] || null;
    setSelectedBackFile(file);
    setError("");
    if (file) setBackPreviewUrl(URL.createObjectURL(file));
    else setBackPreviewUrl(publicImageUrl(draft.storage_back_path));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!supabase || saving) return;

    const name = draft.name.trim();
    const internalId = draft.internal_id.trim();
    const isIndegna = draft.rarity_key === "indegna";
    const isSpecial = draft.rarity_key === "special";
    const isUnnumbered = isIndegna || isSpecial;
    const isForbidden = draft.rarity_key === "forbidden";
    // The database reserves one #91 Forbidden row in advance. When the form
    // starts in "new card" mode, complete that row instead of inserting a duplicate.
    const existingForbidden = isForbidden
      ? cards.find((card) => card.rarity_key === "forbidden" || Number(card.public_number) === 91)
      : null;
    const cardIdToSave = draft.id || (isForbidden ? existingForbidden?.id || null : null);
    const previousStoragePath = draft.id
      ? draft.storage_path
      : existingForbidden?.storage_path || "";
    const previousBackPath = draft.id ? draft.storage_back_path || "" : "";
    const publicNumber = isUnnumbered ? null : Number(draft.public_number);
    if (!name) {
      setError("Inserisci il nome della carta.");
      return;
    }
    if (!internalId) {
      setError("Inserisci il codice identificativo interno.");
      return;
    }
    if (internalId.length > 32) {
      setError("Il codice identificativo non può superare 32 caratteri.");
      return;
    }
    if ((isForbidden && publicNumber !== 91) || (!isUnnumbered && !isForbidden && (!Number.isInteger(publicNumber) || publicNumber < 1 || publicNumber > 90))) {
      setError("Special e Indegna non hanno numerazione; Forbidden è riservata al numero 91 e le altre tipologie usano i numeri da 1 a 90.");
      return;
    }
    if (!RARITIES.some((rarity) => rarity.value === draft.rarity_key)) {
      setError("Seleziona una rarità valida.");
      return;
    }
    if (!draft.id && !selectedFile && !(isForbidden && existingForbidden?.storage_path)) {
      setError("Per registrare una nuova carta devi selezionare la sua immagine.");
      return;
    }
    if (selectedFile) {
      const contentType = imageContentType(selectedFile);
      if (!["image/png", "image/jpeg", "image/webp"].includes(contentType)) {
        setError("Formato non supportato. Usa PNG, JPG o WEBP.");
        return;
      }
      if (selectedFile.size > MAX_FILE_SIZE) {
        setError("L'immagine supera il limite di 20 MB.");
        return;
      }
    }
    if (isSpecial && !selectedBackFile && !draft.storage_back_path) {
      setError("Per una carta Special devi caricare anche l'immagine del retro.");
      return;
    }
    if (selectedBackFile) {
      if (!isSpecial) {
        setError("L'immagine del retro è disponibile soltanto per le carte Special.");
        return;
      }
      const contentType = imageContentType(selectedBackFile);
      if (!["image/png", "image/jpeg", "image/webp"].includes(contentType)) {
        setError("Formato del retro non supportato. Usa PNG, JPG o WEBP.");
        return;
      }
      if (selectedBackFile.size > MAX_FILE_SIZE) {
        setError("L'immagine del retro supera il limite di 20 MB.");
        return;
      }
    }

    setSaving(true);
    setError("");
    setSuccess("");
    let uploadedPath = "";
    let uploadedBackPath = "";
    try {
      let nextPath = draft.storage_path || existingForbidden?.storage_path || null;
      let nextBackPath = isSpecial ? draft.storage_back_path || null : null;
      if (selectedFile) {
        const contentType = imageContentType(selectedFile);
        const extension = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1];
        const stamp = globalThis.crypto?.randomUUID?.() || Date.now().toString(36);
        const prefix = isUnnumbered ? (isSpecial ? "special" : "senza-numero") : String(publicNumber).padStart(2, "0");
        const path = `${draft.rarity_key}/${prefix}-${slugify(name)}-${stamp}.${extension}`;
        const { data: uploaded, error: uploadError } = await supabase.storage
          .from(BUCKET)
          .upload(path, selectedFile, {
            cacheControl: "31536000",
            contentType,
            upsert: false
          });
        if (uploadError) throw uploadError;
        uploadedPath = uploaded.path;
        nextPath = uploaded.path;
      }

      if (selectedBackFile && isSpecial) {
        const contentType = imageContentType(selectedBackFile);
        const extension = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1];
        const stamp = globalThis.crypto?.randomUUID?.() || Date.now().toString(36);
        const path = "special/back-" + slugify(name) + "-" + stamp + "." + extension;
        const { data: uploaded, error: uploadError } = await supabase.storage
          .from(BUCKET)
          .upload(path, selectedBackFile, {
            cacheControl: "31536000",
            contentType,
            upsert: false
          });
        if (uploadError) throw uploadError;
        uploadedBackPath = uploaded.path;
        nextBackPath = uploaded.path;
      }

      const { data: savedCardId, error: saveError } = await supabase.rpc("save_collectible_card", {
        p_card_id: cardIdToSave,
        p_internal_id: internalId,
        p_name: name,
        p_public_number: publicNumber,
        p_rarity_key: draft.rarity_key,
        p_storage_path: nextPath,
        p_storage_back_path: nextBackPath
      });
      if (saveError) throw saveError;
      if (!savedCardId) throw new Error("Il catalogo non ha restituito l'identificativo della carta.");

      if (uploadedPath && previousStoragePath && previousStoragePath !== uploadedPath) {
        await supabase.storage.from(BUCKET).remove([previousStoragePath]);
      }
      if (previousBackPath && previousBackPath !== nextBackPath) {
        await supabase.storage.from(BUCKET).remove([previousBackPath]);
      }

      const catalogRefreshed = await loadCards();
      setSuccess(catalogRefreshed
        ? isForbidden
          ? "Carta Forbidden #91 caricata correttamente."
          : isSpecial
            ? "Carta Special aggiunta al catalogo: fuori numerazione e disponibile allo sbusto secondo il pull rate configurato."
            : draft.id ? "Carta aggiornata correttamente." : "Carta aggiunta al catalogo."
        : "Carta salvata correttamente, ma l'elenco non si è aggiornato. Premi «Aggiorna» per ricaricare il catalogo.");
      setDraft(EMPTY_DRAFT);
      setSelectedFile(null);
      setPreviewUrl("");
      setSelectedBackFile(null);
      setBackPreviewUrl("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (backFileInputRef.current) backFileInputRef.current.value = "";
    } catch (saveError) {
      if (uploadedPath) {
        await supabase.storage.from(BUCKET).remove([uploadedPath]).catch(() => {});
      }
      if (uploadedBackPath) {
        await supabase.storage.from(BUCKET).remove([uploadedBackPath]).catch(() => {});
      }
      if (saveError.code === "23505") {
        const detail = (saveError.message || "") + " " + (saveError.details || "");
        setError(detail.includes("internal_id")
          ? "Questo codice identificativo è già utilizzato. Scegline uno diverso."
          : detail.includes("public_number")
            ? "Questo numero è già assegnato a un'altra carta. Scegline uno libero."
            : "Esiste già una carta con uno di questi identificativi.");
      } else {
        setError(saveError.message || "Non è stato possibile salvare la carta.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function deleteCard(card) {
    if (!supabase || saving || deletingCardId) return;
    if (card.rarity_key === "forbidden") { setError("La posizione Forbidden #91 è riservata e non può essere eliminata."); return; }

    const publicNumber = card.public_number == null ? null : String(card.public_number).padStart(2, "0");
    const cardLocation = publicNumber ? `n. ${publicNumber}/${card.rarity_key === "forbidden" ? "91" : "90"}` : "fuori numerazione";
    const confirmed = window.confirm(
      `Vuoi eliminare "${card.name}" (${cardLocation})?\n\nLa carta verrà rimossa dal catalogo e il codice interno sarà liberato.${publicNumber ? ` Il numero ${publicNumber} potrà essere riutilizzato.` : ""}\n\nL'operazione non può essere annullata.`
    );
    if (!confirmed) return;

    setDeletingCardId(card.id);
    setError("");
    setSuccess("");
    try {
      const { data: storagePath, error: deleteError } = await supabase.rpc("delete_collectible_card", {
        p_card_id: card.id
      });
      if (deleteError) throw deleteError;

      const pathsToRemove = [storagePath, card.storage_back_path].filter(Boolean);
      let imageCleanupFailed = false;
      if (pathsToRemove.length) {
        const { error: storageError } = await supabase.storage.from(BUCKET).remove(pathsToRemove);
        imageCleanupFailed = Boolean(storageError);
      }

      if (draft.id === card.id) {
        setDraft(EMPTY_DRAFT);
        setSelectedFile(null);
        setPreviewUrl("");
        if (fileInputRef.current) fileInputRef.current.value = "";
      }

      const catalogRefreshed = await loadCards();
      setSuccess(!catalogRefreshed
        ? "Carta eliminata dal catalogo, ma l'elenco non si è aggiornato. Premi «Aggiorna»."
        : imageCleanupFailed
          ? `Carta ${cardLocation} rimossa dal catalogo. Non è stato possibile eliminare il vecchio file immagine dallo spazio di archiviazione.`
          : publicNumber
            ? `Carta n. ${publicNumber} eliminata. Il numero è ora libero per caricare la sostituta.`
            : `Carta ${card.name} rimossa dal catalogo.`);
    } catch (deleteError) {
      setError(deleteError.message || "Non è stato possibile eliminare la carta.");
    } finally {
      setDeletingCardId(null);
    }
  }

  return (
    <section className="card-catalog-admin panel">
      <div className="card-catalog-heading">
        <div>
          <p className="eyebrow">ARCHIVIO RISERVATO AGLI AMMINISTRATORI</p>
          <h2>Laboratorio delle carte</h2>
          <p>Carica le illustrazioni dal telefono e associa numero, rarità e codice interno.</p>
        </div>
        <div className="card-catalog-count">
          <strong>{cards.filter((card) => Number(card.public_number) >= 1 && Number(card.public_number) <= 91).length}<span>/91</span></strong>
          <small>POSIZIONI NUMERATE · {cards.filter((card) => card.rarity_key === "special").length} CARTE SPECIAL FUORI NUMERO</small>
        </div>
      </div>

      <section className="card-pack-admin">
        <div className="card-pack-admin-copy">
          <span className="card-catalog-step">IMMAGINE DELLA BUSTINA</span>
          <h3>Cambia la copertina di Before The K.O.</h3>
          <p>Carica qui la nuova immagine: verrà usata nella pagina delle carte, nella bustina chiusa e nell'animazione dello sbusto.</p>
          <form onSubmit={handlePackImageSave} className="card-pack-admin-form">
            <label className="card-catalog-field">
              <span>Nuova immagine della bustina</span>
              <input
                ref={packFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handlePackFileChange}
              />
              <small>PNG, JPG o WEBP · massimo 20 MB. La nuova immagine sostituirà quella attualmente mostrata nell'app.</small>
            </label>
            {selectedPackFile && <p className="card-pack-selected-file">Selezionata: <strong>{selectedPackFile.name}</strong></p>}
            {packError && <div className="card-catalog-message error" role="alert">{packError}</div>}
            {packSuccess && <div className="card-catalog-message success" role="status">{packSuccess}</div>}
            <button type="submit" className="primary" disabled={packSaving || packLoading || !selectedPackFile}>
              {packSaving ? "Caricamento in corso…" : "Carica e sostituisci la bustina"}
            </button>
          </form>
        </div>
        <div className="card-pack-admin-preview">
          <span>ANTEPRIMA ATTUALE</span>
          <div className="card-pack-admin-image-frame">
            <img
              src={packPreviewUrl || packImageUrl}
              alt="Anteprima dell'immagine della bustina NostraTopus"
            />
          </div>
          <small>{packLoading ? "Caricamento immagine…" : packImagePath ? "Immagine personalizzata attiva" : "Immagine predefinita attiva"}</small>
        </div>
      </section>

      <div className="card-catalog-workspace">
        <form className="card-catalog-form" onSubmit={handleSubmit}>
          <div className="card-catalog-form-heading">
            <div>
              <span className="card-catalog-step">{draft.id ? "MODIFICA CARTA" : "NUOVA CARTA"}</span>
              <h3>{draft.id ? draft.name : "Aggiungi alla collezione"}</h3>
            </div>
            {draft.id && <button className="ghost small-btn" type="button" onClick={startNewCard}>Nuova carta</button>}
          </div>

          <label className="card-catalog-field">
            <span>Nome della carta</span>
            <input
              value={draft.name}
              onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
              placeholder="Es. Fallen Mary"
              maxLength={100}
              required
            />
          </label>

          <label className="card-catalog-field">
            <span>Codice identificativo (interno)</span>
            <input
              type="text"
              value={draft.internal_id}
              onChange={(event) => setDraft((current) => ({ ...current, internal_id: event.target.value }))}
              placeholder="Es. M1"
              maxLength={32}
              autoCapitalize="characters"
              required
            />
            <small>Codice univoco per riconoscere la carta. È riservato agli amministratori e non compare sulla carta visibile ai giocatori.</small>
          </label>

          <div className="card-catalog-fields-row">
            <label className="card-catalog-field">
              <span>{draft.rarity_key === "indegna" || draft.rarity_key === "special" ? "Numerazione" : draft.rarity_key === "forbidden" ? "Numero pubblico riservato" : "Numero pubblico (1–90)"}</span>
              {draft.rarity_key === "indegna" ? <div className="card-catalog-unnumbered-note">INDEGNA · CARTA NON NUMERATA</div> : draft.rarity_key === "special" ? <div className="card-catalog-unnumbered-note">SPECIAL · FUORI NUMERO · MINI SET ED ESPANSIONI TEMATICHE</div> : draft.rarity_key === "forbidden" ? <div className="card-catalog-unnumbered-note">FORBIDDEN · POSIZIONE ESCLUSIVA #91</div> : <input type="number" min="1" max="90" step="1" value={draft.public_number} onChange={(event) => setDraft((current) => ({ ...current, public_number: event.target.value }))} placeholder="Es. 37" required />}
            </label>
            <label className="card-catalog-field">
              <span>Rarità</span>
              <select
                value={draft.rarity_key}
                onChange={(event) => {
                  const nextRarity = event.target.value;
                  setDraft((current) => ({
                    ...current,
                    rarity_key: nextRarity,
                    public_number: ["indegna", "special"].includes(nextRarity) ? "" : nextRarity === "forbidden" ? "91" : current.rarity_key === "forbidden" ? "" : current.public_number,
                    storage_back_path: nextRarity === "special" ? current.storage_back_path : ""
                  }));
                  if (nextRarity !== "special") {
                    setSelectedBackFile(null);
                    setBackPreviewUrl("");
                    if (backFileInputRef.current) backFileInputRef.current.value = "";
                  }
                }}
              >
                {RARITIES.map((rarity) => <option key={rarity.value} value={rarity.value}>{rarity.label}</option>)}
              </select>
              {draft.rarity_key === "special" && (
                <small>Le Special non hanno numero pubblico e non occupano le 90 posizioni. Sono disponibili nelle bustine con pull rate dedicato e un limite globale di copie: 6 per carta, 7 per Vullo “Jolasveinar”.</small>
              )}
              {draft.rarity_key === "forbidden" && (
                <small>La posizione unica #91 è già riservata: il salvataggio completerà la carta Forbidden esistente, senza crearne una seconda.</small>
              )}
            </label>
          </div>

          <label className="card-catalog-field">
            <span>Illustrazione del fronte</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
            />
            <small>PNG, JPG o WEBP · massimo 20 MB. La cornice dell'immagine resta parte dell'illustrazione caricata.</small>
          </label>

          {previewUrl && (
            <div className="card-catalog-preview-wrap">
              <img src={previewUrl} alt="Anteprima del fronte della carta" className="card-catalog-preview" />
              <span>{selectedFile ? selectedFile.name : "Fronte attualmente archiviato"}</span>
            </div>
          )}

          {draft.rarity_key === "special" && (
            <>
              <label className="card-catalog-field">
                <span>Immagine del retro · obbligatoria per Special</span>
                <input
                  ref={backFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleBackFileChange}
                />
                <small>PNG, JPG o WEBP · massimo 20 MB. Il retro sarà mostrato con un'animazione 3D quando si gira la carta.</small>
              </label>
              {backPreviewUrl && (
                <div className="card-catalog-preview-wrap">
                  <img src={backPreviewUrl} alt="Anteprima del retro della carta" className="card-catalog-preview" />
                  <span>{selectedBackFile ? selectedBackFile.name : "Retro attualmente archiviato"}</span>
                </div>
              )}
            </>
          )}

          {draft.id && (
            <p className="card-catalog-internal-note">
              Il codice identificativo è un dato amministrativo: non viene stampato né mostrato nella collezione pubblica.
            </p>
          )}

          {error && <div className="card-catalog-message error" role="alert">{error}</div>}
          {success && <div className="card-catalog-message success" role="status">{success}</div>}

          <div className="card-catalog-form-actions">
            <button type="submit" className="primary" disabled={saving}>
              {saving ? "Salvataggio in corso…" : draft.id ? "Salva modifiche" : "Carica e registra la carta"}
            </button>
            {draft.id && <button type="button" className="ghost" onClick={startNewCard} disabled={saving}>Annulla</button>}
          </div>
        </form>

        <div className="card-catalog-list">
          <div className="card-catalog-list-heading">
            <div>
              <span className="card-catalog-step">CATALOGO</span>
              <h3>Carte registrate</h3>
            </div>
            <button type="button" className="ghost small-btn" onClick={loadCards} disabled={loading || Boolean(deletingCardId)}>↻ Aggiorna</button>
          </div>
          <p className="card-catalog-list-note">
            Per sostituire una carta, eliminala qui: il suo numero tornerà disponibile. Le carte già assegnate agli album personali sono protette; per quelle puoi sostituire l'illustrazione tramite “Apri”.
          </p>

          {loading ? (
            <p className="card-catalog-empty">Caricamento catalogo…</p>
          ) : cards.length ? (
            <div className="card-catalog-items">
              {cards.map((card) => (
                <article className={draft.id === card.id ? "card-catalog-item selected" : "card-catalog-item"} key={card.id}>
                  <div className="card-catalog-thumb-wrap">
                    {card.storage_path ? (
                      <img src={publicImageUrl(card.storage_path)} alt="" className="card-catalog-thumb" />
                    ) : (
                      <span className="card-catalog-thumb-placeholder">?</span>
                    )}
                  </div>
                  <div className="card-catalog-item-copy">
                    <strong>{card.name}</strong>
                    <span>#{card.public_number == null ? "SENZA NUMERO" : `${String(card.public_number).padStart(2, "0")}/${card.rarity_key === "forbidden" ? "91" : "90"}`} · {RARITIES.find((rarity) => rarity.value === card.rarity_key)?.label || card.rarity_key}</span>
                    <small>{card.internal_id} · {card.storage_path ? "Immagine caricata" : "Immagine da caricare"}</small>
                  </div>
                  <div className="card-catalog-item-actions">
                    <button type="button" className="ghost small-btn" onClick={() => editCard(card)} disabled={Boolean(deletingCardId)}>Apri</button>
                    <button
                      type="button"
                      className="ghost small-btn card-catalog-delete-btn"
                      onClick={() => deleteCard(card)}
                      disabled={saving || Boolean(deletingCardId) || card.rarity_key === "forbidden"}
                      title={card.rarity_key === "forbidden" ? "La posizione Forbidden #91 è riservata." : undefined}
                    >
                      {deletingCardId === card.id ? "Eliminazione…" : "Elimina"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className="card-catalog-empty">Il catalogo è vuoto. Aggiungi la prima carta dal modulo.</p>
          )}
        </div>
      </div>
    </section>
  );
}
