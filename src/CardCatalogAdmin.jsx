import { useEffect, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import "./card-catalog-admin.css";

const BUCKET = "collectible-cards";
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const FIGHTER_SPRITE_MIN_CELL_SIZE = 16;
const FIGHTER_ANIMATIONS = [
  { value: "guard", label: "Guardia / posizione ferma" },
  { value: "walk-forward", label: "Camminata in avanti" },
  { value: "walk-backward", label: "Camminata all'indietro" },
  { value: "run", label: "Corsa in avanti" },
  { value: "run-backward", label: "Corsa all'indietro" },
  { value: "jump", label: "Salto" },
  { value: "special", label: "Mossa speciale" },
  { value: "custom", label: "Altra animazione…" }
];
const EMPTY_FIGHTER_ASSET_FORM = {
  characterName: "Mary Holmes",
  animationKey: "guard",
  customAnimationName: "",
  customAnimationKey: "",
  layout: "static",
  columns: "1",
  rows: "1"
};

const RARITIES = [
  { value: "non-dignitosa", label: "Non Dignitosa" },
  { value: "dignitosa", label: "Dignitosa" },
  { value: "cmp", label: "CMP" },
  { value: "profetica", label: "Profetica" },
  { value: "indegna", label: "Indegna · non numerata" },
  { value: "omega", label: "Omega · rarità massima" },
  { value: "special", label: "Special · mini set ed espansioni tematiche · non estraibile" },
  { value: "forbidden", label: "Forbidden · esclusiva della carta 91" }
];

const EMPTY_DRAFT = {
  id: null,
  name: "",
  internal_id: "",
  public_number: "",
  rarity_key: "non-dignitosa",
  storage_path: ""
};

async function signedImageUrl(path) {
  if (!path || !supabase) return "";
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error) {
    console.warn("Immagine privata non disponibile:", error.message);
    return "";
  }
  return data?.signedUrl || "";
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

async function createWebpVariant(sourceBlob, quality = 0.9) {
  if (typeof createImageBitmap !== "function") {
    return { blob: sourceBlob, optimized: false, width: 0, height: 0 };
  }

  const imageBitmap = await createImageBitmap(sourceBlob);
  const width = imageBitmap.width;
  const height = imageBitmap.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  try {
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) throw new Error("Il browser non ha potuto preparare l'immagine.");

    context.drawImage(imageBitmap, 0, 0);
    const webpBlob = await new Promise((resolve) => {
      canvas.toBlob(resolve, "image/webp", quality);
    });

    if (!webpBlob || webpBlob.type !== "image/webp" || webpBlob.size >= sourceBlob.size) {
      return { blob: sourceBlob, optimized: false, width, height };
    }

    const checkBitmap = await createImageBitmap(webpBlob);
    const dimensionsMatch = checkBitmap.width === width && checkBitmap.height === height;
    checkBitmap.close?.();
    if (!dimensionsMatch) {
      return { blob: sourceBlob, optimized: false, width, height };
    }

    return { blob: webpBlob, optimized: true, width, height };
  } finally {
    imageBitmap.close?.();
    canvas.width = 0;
    canvas.height = 0;
  }
}

function getAlphaFrameBounds(image, columns, rows, alphaThreshold = 16) {
  const frameWidth = image.naturalWidth / columns;
  const frameHeight = image.naturalHeight / rows;
  const canvas = document.createElement("canvas");
  canvas.width = frameWidth;
  canvas.height = frameHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return Array.from({ length: columns * rows }, () => ({
      x: 0, y: 0, width: frameWidth, height: frameHeight
    }));
  }

  const bounds = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      context.clearRect(0, 0, frameWidth, frameHeight);
      context.drawImage(
        image,
        column * frameWidth, row * frameHeight, frameWidth, frameHeight,
        0, 0, frameWidth, frameHeight
      );
      const pixels = context.getImageData(0, 0, frameWidth, frameHeight).data;
      let minX = frameWidth;
      let minY = frameHeight;
      let maxX = -1;
      let maxY = -1;
      for (let offset = 3; offset < pixels.length; offset += 4) {
        if (pixels[offset] < alphaThreshold) continue;
        const pixelIndex = (offset - 3) / 4;
        const x = pixelIndex % frameWidth;
        const y = Math.floor(pixelIndex / frameWidth);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      bounds.push(maxX < 0
        ? { x: 0, y: 0, width: frameWidth, height: frameHeight }
        : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 });
    }
  }
  return bounds;
}

export default function CardCatalogAdmin() {
  const [cards, setCards] = useState([]);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingCardId, setDeletingCardId] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const fileInputRef = useRef(null);
  const [imageOptimizationBusy, setImageOptimizationBusy] = useState(false);
  const [imageOptimizationProgress, setImageOptimizationProgress] = useState("");
  const [imageOptimizationMessage, setImageOptimizationMessage] = useState("");
  const [imageOptimizationError, setImageOptimizationError] = useState("");
  const imageOptimizationStopRef = useRef(false);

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
  const fighterSpriteInputRef = useRef(null);
  const [fighterSpriteFile, setFighterSpriteFile] = useState(null);
  const [fighterSpritePreviewUrl, setFighterSpritePreviewUrl] = useState("");
  const [fighterSpriteSaving, setFighterSpriteSaving] = useState(false);
  const [fighterSpriteError, setFighterSpriteError] = useState("");
  const [fighterSpriteSuccess, setFighterSpriteSuccess] = useState("");
  const [fighterSpriteAssets, setFighterSpriteAssets] = useState([]);
  const [fighterSpriteForm, setFighterSpriteForm] = useState(EMPTY_FIGHTER_ASSET_FORM);

  useEffect(() => {
    loadCards();
    loadPackSettings();
    loadFighterSpriteAssets();
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      if (packPreviewUrl.startsWith("blob:")) URL.revokeObjectURL(packPreviewUrl);
    };
  }, [packPreviewUrl]);

  useEffect(() => {
    return () => {
      if (fighterSpritePreviewUrl.startsWith("blob:")) URL.revokeObjectURL(fighterSpritePreviewUrl);
    };
  }, [fighterSpritePreviewUrl]);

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
      setPackImageUrl(path ? await signedImageUrl(path) : fallbackPackImage);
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
      setPackImageUrl(await signedImageUrl(uploadedPath));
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

  async function loadFighterSpriteAssets() {
    if (!supabase) {
      setFighterSpriteError("Connessione a Supabase non disponibile.");
      return;
    }
    const { data, error: assetsError } = await supabase
      .from("fighter_sprite_assets")
      .select("id,character_key,character_name,animation_key,animation_name,storage_path,layout,columns,rows,frame_count,image_width,image_height,frame_width,frame_height,content_type,updated_at")
      .order("character_name", { ascending: true })
      .order("animation_name", { ascending: true });
    if (assetsError) {
      setFighterSpriteError(assetsError.message || "Non è stato possibile leggere gli asset dei combattenti.");
      return;
    }
    const assetsWithUrls = await Promise.all((data || []).map(async (asset) => ({
      ...asset,
      imageUrl: await signedImageUrl(asset.storage_path)
    })));
    setFighterSpriteAssets(assetsWithUrls);
  }

  function handleFighterSpriteFileChange(event) {
    const file = event.target.files?.[0] || null;
    setFighterSpriteFile(file);
    setFighterSpriteError("");
    setFighterSpriteSuccess("");
    setFighterSpritePreviewUrl(file ? URL.createObjectURL(file) : "");
  }

  function updateFighterSpriteForm(field, value) {
    setFighterSpriteForm((current) => ({ ...current, [field]: value }));
  }

  async function handleFighterSpriteUpload(event) {
    event.preventDefault();
    if (!supabase || fighterSpriteSaving || !fighterSpriteFile) {
      if (!fighterSpriteFile) setFighterSpriteError("Seleziona prima un'immagine del combattente.");
      return;
    }

    const characterName = fighterSpriteForm.characterName.trim();
    const characterKey = slugify(characterName);
    const isCustomAnimation = fighterSpriteForm.animationKey === "custom";
    const animationKey = isCustomAnimation
      ? slugify(fighterSpriteForm.customAnimationKey || fighterSpriteForm.customAnimationName)
      : fighterSpriteForm.animationKey;
    const animationName = isCustomAnimation
      ? fighterSpriteForm.customAnimationName.trim()
      : FIGHTER_ANIMATIONS.find((item) => item.value === fighterSpriteForm.animationKey)?.label || fighterSpriteForm.animationKey;

    if (!characterName || !animationKey || !animationName) {
      setFighterSpriteError("Inserisci il nome del personaggio e dell'animazione.");
      return;
    }

    const contentType = imageContentType(fighterSpriteFile);
    if (!["image/png", "image/webp", "image/jpeg"].includes(contentType)) {
      setFighterSpriteError("Formato non supportato. Usa PNG, WEBP o JPG.");
      return;
    }
    if (fighterSpriteFile.size > MAX_FILE_SIZE) {
      setFighterSpriteError("L'immagine supera il limite di 20 MB.");
      return;
    }

    const layout = fighterSpriteForm.layout;
    const columns = layout === "static" ? 1 : Number(fighterSpriteForm.columns);
    const rows = layout === "grid" ? Number(fighterSpriteForm.rows) : 1;
    if (!Number.isInteger(columns) || columns < 1 || columns > 64 || !Number.isInteger(rows) || rows < 1 || rows > 64) {
      setFighterSpriteError("Numero di colonne o righe non valido (1–64).");
      return;
    }

    setFighterSpriteSaving(true);
    setFighterSpriteError("");
    setFighterSpriteSuccess("");
    try {
      const probeUrl = URL.createObjectURL(fighterSpriteFile);
      const dimensions = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve({
          width: image.naturalWidth,
          height: image.naturalHeight,
          frameBounds: getAlphaFrameBounds(image, columns, rows)
        }),
        image.onerror = () => reject(new Error("L'immagine selezionata non è leggibile."));
        image.src = probeUrl;
      }).finally(() => URL.revokeObjectURL(probeUrl));

      const frameWidth = dimensions.width / columns;
      const frameHeight = dimensions.height / rows;
      if (
        !Number.isInteger(frameWidth) ||
        !Number.isInteger(frameHeight) ||
        frameWidth < FIGHTER_SPRITE_MIN_CELL_SIZE ||
        frameHeight < FIGHTER_SPRITE_MIN_CELL_SIZE
      ) {
        throw new Error(`Dimensioni non compatibili con il formato scelto. Ogni fotogramma deve essere divisibile e misurare almeno ${FIGHTER_SPRITE_MIN_CELL_SIZE}×${FIGHTER_SPRITE_MIN_CELL_SIZE} pixel.`);
      }

      const extension = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
      const storagePath = `fighter/${characterKey}/${animationKey}.${extension}`;
      const frameCount = layout === "static" ? 1 : columns * rows;
      const metadata = {
        character_key: characterKey,
        character_name: characterName,
        animation_key: animationKey,
        animation_name: animationName,
        storage_path: storagePath,
        layout,
        columns,
        rows,
        frame_count: frameCount,
        image_width: dimensions.width,
        image_height: dimensions.height,
        frame_width: frameWidth,
        frame_height: frameHeight,
        frame_bounds: dimensions.frameBounds,
        content_type: contentType,
        updated_at: new Date().toISOString()
      };

      const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(storagePath, fighterSpriteFile, {
          cacheControl: "0",
          contentType,
          upsert: true
        });
      if (uploadError) throw uploadError;

      const { data: savedAsset, error: metadataError } = await supabase
        .from("fighter_sprite_assets")
        .upsert(metadata, { onConflict: "character_key,animation_key" })
        .select("id,character_key,character_name,animation_key,animation_name,storage_path,layout,columns,rows,frame_count,image_width,image_height,frame_width,frame_height,frame_bounds,content_type,updated_at")
        .single();
      if (metadataError) throw metadataError;

      setFighterSpriteSuccess(`Asset caricato: ${characterName} · ${animationName}. Riapri il Fighter per ricaricare l'animazione.`);
      setFighterSpriteFile(null);
      setFighterSpritePreviewUrl("");
      if (fighterSpriteInputRef.current) fighterSpriteInputRef.current.value = "";
      const savedAssetWithUrl = {
        ...savedAsset,
        imageUrl: await signedImageUrl(savedAsset.storage_path)
      };
      setFighterSpriteAssets((current) => [
        ...current.filter((item) => !(item.character_key === characterKey && item.animation_key === animationKey)),
        savedAssetWithUrl
      ].sort((a, b) => a.character_name.localeCompare(b.character_name) || a.animation_name.localeCompare(b.animation_name)));
    } catch (uploadError) {
      setFighterSpriteError(uploadError.message || "Non è stato possibile caricare l'asset del combattente.");
    } finally {
      setFighterSpriteSaving(false);
    }
  }

  async function loadCards() {
    if (!supabase) {
      setError("Connessione a Supabase non disponibile.");
      setLoading(false);
      return;
    }
    setLoading(true);
    const [cardsResult, identifiersResult] = await Promise.all([
      supabase
        .from("collectible_cards")
        .select("id,name,public_number,rarity_key,storage_path,created_at,updated_at")
        .order("public_number", { ascending: true }),
      supabase
        .from("collectible_card_private_ids")
        .select("card_id,internal_id")
    ]);
    const loadError = cardsResult.error || identifiersResult.error;
    if (loadError) {
      setError(loadError.message || "Non è stato possibile leggere il catalogo.");
    } else {
      const identifierByCardId = new Map(
        (identifiersResult.data || []).map((item) => [item.card_id, item.internal_id])
      );
      const cardsWithUrls = await Promise.all((cardsResult.data || []).map(async (card) => ({
        ...card,
        internal_id: identifierByCardId.get(card.id) || "",
        imageUrl: await signedImageUrl(card.storage_path)
      })));
      setCards(cardsWithUrls);
    }
    setLoading(false);
  }

  function startNewCard() {
    setDraft(EMPTY_DRAFT);
    setSelectedFile(null);
    setPreviewUrl("");
    setError("");
    setSuccess("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function editCard(card) {
    setDraft({
      id: card.id,
      name: card.name,
      internal_id: card.internal_id || "",
      public_number: card.public_number == null ? "" : String(card.public_number),
      rarity_key: card.rarity_key,
      numbering_mode: card.public_number == null && !["indegna", "special", "forbidden"].includes(card.rarity_key) ? "outnumbered" : "numbered",
      storage_path: card.storage_path || "",
      imageUrl: card.imageUrl || ""
    });
    setSelectedFile(null);
    setPreviewUrl(card.imageUrl || "");
    setError("");
    setSuccess("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleFileChange(event) {
    const file = event.target.files?.[0] || null;
    setSelectedFile(file);
    setError("");
    if (file) setPreviewUrl(URL.createObjectURL(file));
    else setPreviewUrl(draft.imageUrl || "");
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!supabase || saving) return;

    const name = draft.name.trim();
    const internalId = draft.internal_id.trim();
    const isIndegna = draft.rarity_key === "indegna";
    const isSpecial = draft.rarity_key === "special";
    const isOutnumbered = draft.numbering_mode === "outnumbered";
    const isUnnumbered = isIndegna || isSpecial || isOutnumbered;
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
      setError("Le carte outnumbered non hanno numero pubblico; Forbidden è riservata al numero 91 e le altre carte numerate usano i numeri da 1 a 90.");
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

    setSaving(true);
    setError("");
    setSuccess("");
    let uploadedPath = "";
    let optimizedUpload = false;
    try {
      let nextPath = draft.storage_path || existingForbidden?.storage_path || null;
      if (selectedFile) {
        const originalContentType = imageContentType(selectedFile);
        const optimizedImage = await createWebpVariant(selectedFile, 0.9);
        const uploadBlob = optimizedImage.optimized ? optimizedImage.blob : selectedFile;
        const contentType = optimizedImage.optimized ? "image/webp" : originalContentType;
        optimizedUpload = optimizedImage.optimized;
        const extension = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1];
        const stamp = globalThis.crypto?.randomUUID?.() || Date.now().toString(36);
        const prefix = isUnnumbered ? (isSpecial ? "special" : isIndegna ? "indegna" : "outnumbered") : String(publicNumber).padStart(2, "0");
        const path = `${draft.rarity_key}/${prefix}-${slugify(name)}-${stamp}.${extension}`;
        const { data: uploaded, error: uploadError } = await supabase.storage
          .from(BUCKET)
          .upload(path, uploadBlob, {
            cacheControl: "31536000",
            contentType,
            upsert: false
          });
        if (uploadError) throw uploadError;
        uploadedPath = uploaded.path;
        nextPath = uploaded.path;
      }

      const { data: savedCardId, error: saveError } = await supabase.rpc("save_collectible_card", {
        p_card_id: cardIdToSave,
        p_internal_id: internalId,
        p_name: name,
        p_public_number: publicNumber,
        p_rarity_key: draft.rarity_key,
        p_storage_path: nextPath
      });
      if (saveError) throw saveError;
      if (!savedCardId) throw new Error("Il catalogo non ha restituito l'identificativo della carta.");

      if (uploadedPath && previousStoragePath && previousStoragePath !== uploadedPath) {
        await supabase.storage.from(BUCKET).remove([previousStoragePath]);
      }

      await loadCards();
      const successMessage = isForbidden
        ? "Carta Forbidden #91 caricata correttamente."
        : isSpecial
          ? "Carta Special aggiunta al catalogo: fuori numerazione e non estraibile."
          : draft.id ? "Carta aggiornata correttamente." : "Carta aggiunta al catalogo.";
      setSuccess(successMessage + (optimizedUpload ? " Illustrazione convertita automaticamente in WebP." : ""));
      setDraft(EMPTY_DRAFT);
      setSelectedFile(null);
      setPreviewUrl("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (saveError) {
      if (uploadedPath) {
        await supabase.storage.from(BUCKET).remove([uploadedPath]).catch(() => {});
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

  async function optimizeCardImages() {
    if (!supabase || imageOptimizationBusy || loading) return;

    const pendingCards = cards.filter((card) =>
      card.storage_path && /\.(png|jpe?g)$/i.test(card.storage_path)
    );
    if (!pendingCards.length) {
      setImageOptimizationMessage("Tutte le immagini delle carte sono già in WebP.");
      setImageOptimizationError("");
      return;
    }

    const confirmed = window.confirm(
      `Vuoi ottimizzare ${pendingCards.length} immagini del catalogo?\n\nIl dispositivo scaricherà temporaneamente gli originali (circa 352 MB complessivi), li convertirà in WebP e caricherà versioni più leggere. Gli originali resteranno conservati come copia di sicurezza.\n\nConsiglio: esegui l'operazione sotto Wi-Fi e lascia aperta questa schermata.`
    );
    if (!confirmed) return;

    imageOptimizationStopRef.current = false;
    setImageOptimizationBusy(true);
    setImageOptimizationError("");
    setImageOptimizationMessage("");
    let optimizedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let savedBytes = 0;
    const failures = [];

    try {
      for (let index = 0; index < pendingCards.length; index += 1) {
        if (imageOptimizationStopRef.current) break;

        const card = pendingCards[index];
        const oldPath = card.storage_path;
        const newPath = oldPath.replace(/\.(png|jpe?g)$/i, ".webp");
        let uploadedPath = "";

        setImageOptimizationProgress(
          `Immagine ${index + 1} di ${pendingCards.length}: ${card.name}`
        );

        try {
          const { data: originalBlob, error: downloadError } = await supabase.storage
            .from(BUCKET)
            .download(oldPath);
          if (downloadError || !originalBlob) {
            throw downloadError || new Error("File originale non disponibile.");
          }

          const converted = await createWebpVariant(originalBlob, 0.9);
          if (!converted.optimized) {
            skippedCount += 1;
            continue;
          }

          // A previous interrupted run may have left an unreferenced WebP variant.
          await supabase.storage.from(BUCKET).remove([newPath]);
          const { error: uploadError } = await supabase.storage.from(BUCKET).upload(
            newPath,
            converted.blob,
            { cacheControl: "31536000", contentType: "image/webp", upsert: false }
          );
          if (uploadError) throw uploadError;
          uploadedPath = newPath;

          const { data: storedBlob, error: verifyError } = await supabase.storage
            .from(BUCKET)
            .download(newPath);
          if (verifyError || !storedBlob) {
            throw verifyError || new Error("Non è stato possibile verificare l'immagine ottimizzata.");
          }
          const storedBitmap = await createImageBitmap(storedBlob);
          const validDimensions = storedBitmap.width === converted.width
            && storedBitmap.height === converted.height;
          storedBitmap.close?.();
          if (!validDimensions) {
            throw new Error("Le dimensioni della versione WebP non corrispondono all'originale.");
          }

          const { error: pathError } = await supabase.rpc("update_collectible_card_storage_path", {
            p_card_id: card.id,
            p_storage_path: newPath
          });
          if (pathError) throw pathError;

          uploadedPath = "";
          optimizedCount += 1;
          savedBytes += originalBlob.size - converted.blob.size;
        } catch (optimizationError) {
          if (uploadedPath) {
            await supabase.storage.from(BUCKET).remove([uploadedPath]).catch(() => {});
          }
          failedCount += 1;
          failures.push(`${card.name}: ${optimizationError?.message || "errore non specificato"}`);
        }

        // Let the browser repaint the progress before processing the next large file.
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }

      await loadCards();
      const savedMb = (savedBytes / 1024 / 1024).toFixed(1);
      const wasStopped = imageOptimizationStopRef.current;
      setImageOptimizationMessage(
        `Operazione ${wasStopped ? "interrotta" : "completata"}: ${optimizedCount} immagini ottimizzate, ${skippedCount} già leggere, ${failedCount} errori. Riduzione totale: ${savedMb} MB. Gli originali sono rimasti archiviati.`
      );
      if (failures.length) {
        setImageOptimizationError(`Alcune immagini non sono state aggiornate: ${failures.slice(0, 3).join(" · ")}`);
      }
    } catch (optimizationError) {
      setImageOptimizationError(optimizationError?.message || "Ottimizzazione non riuscita.");
    } finally {
      setImageOptimizationProgress("");
      setImageOptimizationBusy(false);
      imageOptimizationStopRef.current = false;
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

      let imageCleanupFailed = false;
      if (storagePath) {
        const { error: storageError } = await supabase.storage.from(BUCKET).remove([storagePath]);
        imageCleanupFailed = Boolean(storageError);
      }

      if (draft.id === card.id) {
        setDraft(EMPTY_DRAFT);
        setSelectedFile(null);
        setPreviewUrl("");
        if (fileInputRef.current) fileInputRef.current.value = "";
      }

      await loadCards();
      setSuccess(imageCleanupFailed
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
          <span className="card-catalog-step">OTTIMIZZAZIONE IMMAGINI</span>
          <h3>Alleggerisci il catalogo delle carte</h3>
          <p>Converte le immagini PNG e JPG in WebP, mantenendo le stesse dimensioni. Le versioni originali restano conservate: se qualcosa non è comprimibile, viene saltato senza modifiche.</p>
          <div className="card-pack-admin-form">
            <p className="card-pack-selected-file">
              {cards.filter((card) => card.storage_path && /\.(png|jpe?g)$/i.test(card.storage_path)).length} immagini ancora da ottimizzare · conversione una alla volta · qualità 90%.
            </p>
            {imageOptimizationProgress && <div className="card-catalog-message" role="status" aria-live="polite">{imageOptimizationProgress}</div>}
            {imageOptimizationMessage && <div className="card-catalog-message success" role="status">{imageOptimizationMessage}</div>}
            {imageOptimizationError && <div className="card-catalog-message error" role="alert">{imageOptimizationError}</div>}
            <button type="button" className="primary" disabled={imageOptimizationBusy || loading || !cards.some((card) => card.storage_path && /\.(png|jpe?g)$/i.test(card.storage_path))} onClick={optimizeCardImages}>
              {imageOptimizationBusy ? "Ottimizzazione in corso…" : "Ottimizza immagini del catalogo"}
            </button>
            {imageOptimizationBusy && (
              <button type="button" className="ghost small-btn" onClick={() => { imageOptimizationStopRef.current = true; }}>
                Interrompi dopo l'immagine corrente
              </button>
            )}
          </div>
        </div>
        <div className="card-pack-admin-preview">
          <span>FORMATO RISULTATO</span>
          <div className="card-pack-admin-image-frame">
            <strong style={{ color: "#b7b2ff", fontSize: "2rem" }}>WEBP</strong>
          </div>
          <small>Gli originali restano disponibili per il ripristino.</small>
        </div>
      </section>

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

      <section className="card-pack-admin fighter-sprite-admin fighter-assets-admin">
        <div className="fighter-assets-heading">
          <span className="card-catalog-step">NOSTRATOPUS FIGHTER · ARCHIVIO CONDIVISO</span>
          <h3>Gestione sprite dei combattenti</h3>
          <p>Un unico caricatore per tutti i personaggi e tutte le animazioni. Puoi caricare un'immagine statica, una striscia orizzontale o una griglia: il file originale viene conservato nello spazio immagini di NostraTopus.</p>
        </div>
        <div className="fighter-assets-layout">
          <form onSubmit={handleFighterSpriteUpload} className="card-pack-admin-form fighter-assets-form">
            <label className="card-catalog-field">
              <span>Personaggio</span>
              <input
                value={fighterSpriteForm.characterName}
                onChange={(event) => updateFighterSpriteForm("characterName", event.target.value)}
                placeholder="Es. Mary Holmes, Vullo Fem Boy…"
                maxLength={80}
                required
              />
              <small>Il nome crea automaticamente una cartella dedicata per il personaggio.</small>
            </label>
            <label className="card-catalog-field">
              <span>Animazione</span>
              <select
                value={fighterSpriteForm.animationKey}
                onChange={(event) => updateFighterSpriteForm("animationKey", event.target.value)}
              >
                {FIGHTER_ANIMATIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>
            {fighterSpriteForm.animationKey === "custom" && (
              <div className="fighter-assets-fields">
                <label className="card-catalog-field">
                  <span>Nome animazione</span>
                  <input value={fighterSpriteForm.customAnimationName} onChange={(event) => updateFighterSpriteForm("customAnimationName", event.target.value)} placeholder="Es. Schivata" maxLength={60} required />
                </label>
                <label className="card-catalog-field">
                  <span>Chiave animazione</span>
                  <input value={fighterSpriteForm.customAnimationKey} onChange={(event) => updateFighterSpriteForm("customAnimationKey", event.target.value)} placeholder="Es. dodge (facoltativa)" maxLength={48} />
                </label>
              </div>
            )}
            <label className="card-catalog-field">
              <span>Formato del file</span>
              <select
                value={fighterSpriteForm.layout}
                onChange={(event) => {
                  const layout = event.target.value;
                  setFighterSpriteForm((current) => ({
                    ...current,
                    layout,
                    columns: layout === "static" ? "1" : layout === "horizontal" ? "6" : "4",
                    rows: layout === "grid" ? "4" : "1"
                  }));
                }}
              >
                <option value="static">Immagine statica · 1 fotogramma</option>
                <option value="horizontal">Striscia orizzontale · una riga</option>
                <option value="grid">Griglia · righe e colonne personalizzate</option>
              </select>
            </label>
            {fighterSpriteForm.layout !== "static" && (
              <div className="fighter-assets-fields">
                <label className="card-catalog-field">
                  <span>Colonne / fotogrammi per riga</span>
                  <input type="number" min="1" max="64" step="1" value={fighterSpriteForm.columns} onChange={(event) => updateFighterSpriteForm("columns", event.target.value)} required />
                </label>
                {fighterSpriteForm.layout === "grid" ? (
                  <label className="card-catalog-field">
                    <span>Righe</span>
                    <input type="number" min="1" max="64" step="1" value={fighterSpriteForm.rows} onChange={(event) => updateFighterSpriteForm("rows", event.target.value)} required />
                  </label>
                ) : (
                  <div className="fighter-assets-static-note"><span>Righe</span><strong>1</strong></div>
                )}
              </div>
            )}
            <label className="card-catalog-field">
              <span>Immagine o spritesheet</span>
              <input
                ref={fighterSpriteInputRef}
                type="file"
                accept="image/png,image/webp,image/jpeg,.png,.webp,.jpg,.jpeg"
                onChange={handleFighterSpriteFileChange}
              />
              <small>PNG, WEBP o JPG · massimo 20 MB. Formato statico, striscia orizzontale o griglia; nessun ridimensionamento o ritaglio in fase di caricamento.</small>
            </label>
            {fighterSpriteFile && <p className="card-pack-selected-file">Selezionata: <strong>{fighterSpriteFile.name}</strong></p>}
            {fighterSpriteError && <div className="card-catalog-message error" role="alert">{fighterSpriteError}</div>}
            {fighterSpriteSuccess && <div className="card-catalog-message success" role="status">{fighterSpriteSuccess}</div>}
            <button type="submit" className="primary" disabled={fighterSpriteSaving || !fighterSpriteFile}>
              {fighterSpriteSaving ? "Caricamento asset…" : "Carica asset del personaggio"}
            </button>
          </form>
          <div className="card-pack-admin-preview fighter-assets-preview">
            <span>ANTEPRIMA</span>
            <div className="card-pack-admin-image-frame fighter-sprite-preview-frame">
              {fighterSpritePreviewUrl ? (
                <img src={fighterSpritePreviewUrl} alt="Anteprima dell'immagine selezionata" />
              ) : (
                <small>Seleziona un file per vedere l'anteprima</small>
              )}
            </div>
            <small>{fighterSpritePreviewUrl ? "Anteprima del file originale" : "Il file verrà mantenuto nelle dimensioni originali"}</small>
          </div>
        </div>
        <div className="fighter-assets-library">
          <div className="fighter-assets-library-heading">
            <strong>Asset già archiviati</strong>
            <span>{fighterSpriteAssets.length} elementi</span>
          </div>
          {fighterSpriteAssets.length ? (
            <div className="fighter-assets-list">
              {fighterSpriteAssets.map((asset) => (
                <div className="fighter-assets-row" key={asset.id}>
                  <img src={asset.imageUrl || ""} alt="" />
                  <div className="fighter-assets-row-copy">
                    <strong>{asset.character_name} · {asset.animation_name}</strong>
                    <small>{asset.layout === "static" ? "Immagine statica" : asset.layout === "horizontal" ? "Striscia orizzontale" : "Griglia"} · {asset.frame_count} fotogrammi · {asset.image_width}×{asset.image_height}px</small>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="fighter-assets-empty">Non ci sono ancora asset caricati. Il primo sarà la posizione di guardia di Mary Holmes.</p>
          )}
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
              <span>Numerazione</span>
              {draft.rarity_key === "forbidden" ? (
                <div className="card-catalog-unnumbered-note">FORBIDDEN · POSIZIONE ESCLUSIVA #91</div>
              ) : ["indegna", "special"].includes(draft.rarity_key) ? (
                <div className="card-catalog-unnumbered-note">{draft.rarity_key === "indegna" ? "INDEGNA" : "SPECIAL"} · FUORI NUMERO</div>
              ) : (
                <>
                  <select
                    value={draft.numbering_mode || "numbered"}
                    onChange={(event) => setDraft((current) => ({
                      ...current,
                      numbering_mode: event.target.value,
                      public_number: event.target.value === "outnumbered" ? "" : current.public_number
                    }))}
                  >
                    <option value="numbered">Numerata · 1–90</option>
                    <option value="outnumbered">Outnumbered · senza numero</option>
                  </select>
                  {draft.numbering_mode === "outnumbered" ? (
                    <div className="card-catalog-unnumbered-note">OUTNUMBERED · {draft.rarity_key.toUpperCase()} · NESSUN NUMERO PUBBLICO</div>
                  ) : (
                    <input type="number" min="1" max="90" step="1" value={draft.public_number} onChange={(event) => setDraft((current) => ({ ...current, public_number: event.target.value }))} placeholder="Es. 37" required />
                  )}
                </>
              )}
            </label>
            <label className="card-catalog-field">
              <span>Rarità</span>
              <select
                value={draft.rarity_key}
                onChange={(event) => setDraft((current) => ({
                  ...current,
                  rarity_key: event.target.value,
                  public_number: ["indegna", "special"].includes(event.target.value) || current.numbering_mode === "outnumbered" ? "" : event.target.value === "forbidden" ? "91" : current.rarity_key === "forbidden" ? "" : current.public_number,
                  numbering_mode: ["indegna", "special", "forbidden"].includes(event.target.value) ? "numbered" : current.numbering_mode || "numbered"
                }))}
              >
                {RARITIES.map((rarity) => <option key={rarity.value} value={rarity.value}>{rarity.label}</option>)}
              </select>
              {draft.rarity_key === "special" && (
                <small>Le Special non hanno numero pubblico, non occupano le 90 posizioni e non sono incluse nelle bustine.</small>
              )}
              {draft.rarity_key === "forbidden" && (
                <small>La posizione unica #91 è già riservata: il salvataggio completerà la carta Forbidden esistente, senza crearne una seconda.</small>
              )}
            </label>
          </div>

          <label className="card-catalog-field">
            <span>Illustrazione della carta</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
            />
            <small>PNG, JPG o WEBP · massimo 20 MB. Le immagini PNG/JPG vengono convertite in WebP quando il risultato è più leggero; la cornice resta parte dell'illustrazione.</small>
          </label>

          {previewUrl && (
            <div className="card-catalog-preview-wrap">
              <img src={previewUrl} alt="Anteprima della carta selezionata" className="card-catalog-preview" />
              <span>{selectedFile ? selectedFile.name : "Immagine attualmente archiviata"}</span>
            </div>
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
                      <img src={card.imageUrl || ""} alt="" className="card-catalog-thumb" />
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
