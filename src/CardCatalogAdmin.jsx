import { useEffect, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import { getSignedImageUrl, getSignedImageUrls, getThumbnailPath, getMediumImagePath, getGoatThumbnailPath, getGameImagePath } from "./lib/storageImages";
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
  return getSignedImageUrl(path);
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

async function createWebpRendition(sourceBlob, maxDimension, quality, label, dimensionMode = "longest", skipIfLarger = true) {
  if (typeof createImageBitmap !== "function") {
    throw new Error("Questo browser non supporta la creazione delle versioni WebP.");
  }

  const imageBitmap = await createImageBitmap(sourceBlob);
  const sourceWidth = imageBitmap.width;
  const sourceHeight = imageBitmap.height;
  const scaleBase = dimensionMode === "width" ? sourceWidth : Math.max(sourceWidth, sourceHeight);
  const scale = Math.min(1, maxDimension / scaleBase);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  try {
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) throw new Error("Il browser non ha potuto preparare " + label + ".");

    context.drawImage(imageBitmap, 0, 0, width, height);
    const webpBlob = await new Promise((resolve) => {
      canvas.toBlob(resolve, "image/webp", quality);
    });
    if (!webpBlob || webpBlob.type !== "image/webp") {
      throw new Error("Il browser non ha generato un file WebP valido per " + label + ".");
    }
    if (skipIfLarger && webpBlob.size >= sourceBlob.size) {
      return { blob: null, width, height, skipped: true };
    }

    const checkBitmap = await createImageBitmap(webpBlob);
    const dimensionsMatch = checkBitmap.width === width && checkBitmap.height === height;
    checkBitmap.close?.();
    if (!dimensionsMatch) {
      throw new Error("La versione WebP generata ha dimensioni non valide.");
    }

    return { blob: webpBlob, width, height, skipped: false };
  } finally {
    imageBitmap.close?.();
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function createWebpThumbnail(sourceBlob, maxDimension = 512, quality = 0.78) {
  return createWebpRendition(sourceBlob, maxDimension, quality, "la miniatura");
}

async function createWebpMedium(sourceBlob, maxDimension = 1024, quality = 0.84) {
  return createWebpRendition(sourceBlob, maxDimension, quality, "la versione media");
}

async function createWebpGameImage(sourceBlob, maxWidth = 768, quality = 0.5) {
  const qualityLabel = `Q${Math.round(quality * 100)}`;
  return createWebpRendition(sourceBlob, maxWidth, quality, `la versione di gioco ${qualityLabel}`, "width", false);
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

async function getGameImageVariantPaths(sourcePaths) {
  if (!supabase || !Array.isArray(sourcePaths) || sourcePaths.length === 0) {
    return { q50: new Set(), q10: new Set(), q4: new Set() };
  }

  const requestedPaths = [...new Set(sourcePaths.filter(Boolean).flatMap((path) => [
    getGameImagePath(path, "q50"),
    getGameImagePath(path, "q10"),
    getGameImagePath(path, "q4")
  ]))];
  const { data, error } = await supabase.rpc("admin_list_game_image_variants", {
    requested_paths: requestedPaths
  });
  if (error) throw error;

  const existingPaths = new Set(
    (data || [])
      .map((item) => item?.asset_path)
      .filter((path) => typeof path === "string" && path)
  );
  return {
    q50: new Set(sourcePaths.map((path) => getGameImagePath(path, "q50")).filter((path) => existingPaths.has(path))),
    q10: new Set(sourcePaths.map((path) => getGameImagePath(path, "q10")).filter((path) => existingPaths.has(path))),
    q4: new Set(sourcePaths.map((path) => getGameImagePath(path, "q4")).filter((path) => existingPaths.has(path)))
  };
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
  const [gameImageQuality, setGameImageQuality] = useState("q50");
  const [thumbnailGenerationBusy, setThumbnailGenerationBusy] = useState(false);
  const [thumbnailGenerationProgress, setThumbnailGenerationProgress] = useState("");
  const [thumbnailGenerationMessage, setThumbnailGenerationMessage] = useState("");
  const [thumbnailGenerationError, setThumbnailGenerationError] = useState("");
  const thumbnailGenerationStopRef = useRef(false);
  const [goatThumbnailGenerationBusy, setGoatThumbnailGenerationBusy] = useState(false);
  const [goatThumbnailGenerationProgress, setGoatThumbnailGenerationProgress] = useState("");
  const [goatThumbnailGenerationMessage, setGoatThumbnailGenerationMessage] = useState("");
  const [goatThumbnailGenerationError, setGoatThumbnailGenerationError] = useState("");
  const goatThumbnailGenerationStopRef = useRef(false);
  const [mediumGenerationBusy, setMediumGenerationBusy] = useState(false);
  const [mediumGenerationProgress, setMediumGenerationProgress] = useState("");
  const [mediumGenerationMessage, setMediumGenerationMessage] = useState("");
  const [mediumGenerationError, setMediumGenerationError] = useState("");
  const mediumGenerationStopRef = useRef(false);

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
      .select("storage_path,game_image_quality")
      .eq("id", 1)
      .maybeSingle();
    if (settingsError) {
      setPackError(settingsError.message || "Non è stato possibile leggere l'immagine della bustina.");
    } else {
      const path = data?.storage_path || "";
      setGameImageQuality(data?.game_image_quality === "q4" ? "q4" : data?.game_image_quality === "q10" ? "q10" : "q50");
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
      const optimizedImage = await createWebpVariant(selectedPackFile, 0.9);
      const uploadBlob = optimizedImage.optimized ? optimizedImage.blob : selectedPackFile;
      const uploadContentType = optimizedImage.optimized ? "image/webp" : contentType;
      const extension = uploadContentType === "image/jpeg" ? "jpg" : uploadContentType.split("/")[1];
      const stamp = globalThis.crypto?.randomUUID?.() || Date.now().toString(36);
      const path = `pack/cover-${stamp}.${extension}`;
      const { data: uploaded, error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(path, uploadBlob, {
          cacheControl: "31536000",
          contentType: uploadContentType,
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
      setPackSuccess(optimizedImage.optimized
        ? "Copertina aggiornata e convertita automaticamente in WebP. La nuova versione verrà usata nello sbusto."
        : "Immagine della bustina aggiornata. La nuova copertina verrà usata nello sbusto.");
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

  async function optimizeCurrentPackImage() {
    if (!supabase || packSaving || packLoading || !packImagePath) return;

    if (!/\.(png|jpe?g)$/i.test(packImagePath)) {
      setPackSuccess("La copertina attiva è già in un formato ottimizzato.");
      setPackError("");
      return;
    }

    setPackSaving(true);
    setPackError("");
    setPackSuccess("");
    let uploadedPath = "";

    try {
      const { data: originalBlob, error: downloadError } = await supabase.storage
        .from(BUCKET)
        .download(packImagePath);
      if (downloadError || !originalBlob) {
        throw downloadError || new Error("Copertina originale non disponibile.");
      }

      const optimizedImage = await createWebpVariant(originalBlob, 0.9);
      if (!optimizedImage.optimized) {
        setPackSuccess("La copertina non può essere ridotta ulteriormente senza aumentare il peso. Nessuna modifica applicata.");
        return;
      }

      const stamp = globalThis.crypto?.randomUUID?.() || Date.now().toString(36);
      const newPath = `pack/cover-optimized-${stamp}.webp`;
      const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(newPath, optimizedImage.blob, {
          cacheControl: "31536000",
          contentType: "image/webp",
          upsert: false
        });
      if (uploadError) throw uploadError;
      uploadedPath = newPath;

      const { error: saveError } = await supabase
        .from("collectible_pack_settings")
        .upsert({
          id: 1,
          storage_path: newPath,
          updated_at: new Date().toISOString()
        }, { onConflict: "id" });
      if (saveError) throw saveError;

      setPackImagePath(newPath);
      setPackImageUrl(await signedImageUrl(newPath));
      const savedKb = ((originalBlob.size - optimizedImage.blob.size) / 1024).toFixed(0);
      setPackSuccess(`Copertina convertita in WebP: ${(optimizedImage.blob.size / 1024).toFixed(0)} KB. Risparmio stimato ${savedKb} KB a ogni download. Il PNG originale è rimasto conservato come backup.`);
      uploadedPath = "";
    } catch (optimizationError) {
      if (uploadedPath) {
        await supabase.storage.from(BUCKET).remove([uploadedPath]).catch(() => {});
      }
      setPackError(optimizationError?.message || "Non è stato possibile ottimizzare la copertina.");
    } finally {
      setPackSaving(false);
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
        .select("id,name,public_number,rarity_key,game_type,storage_path,created_at,updated_at")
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
      const loadedCards = cardsResult.data || [];
      const sourcePaths = [...new Set(loadedCards.map((card) => card.storage_path).filter(Boolean))];

      // Read exact image-object names through a small admin-only database RPC.
      // Storage.list() can time out on this bucket and incorrectly report 0/126.
      let gameImageVariants;
      try {
        gameImageVariants = await getGameImageVariantPaths(sourcePaths);
      } catch (inventoryError) {
        console.error("Verifica delle varianti di gioco non riuscita:", inventoryError?.message || inventoryError);
        setError(inventoryError?.message || "Non è stato possibile verificare le immagini Q50/Q10/Q4.");
        setCards([]);
        setLoading(false);
        return;
      }
      const gameQ50Paths = gameImageVariants.q50;
      const gameQ10Paths = gameImageVariants.q10;
      const gameQ4Paths = gameImageVariants.q4;

      const cardsWithVariants = loadedCards.map((card) => {
        const gameQ50Exists = gameQ50Paths.has(getGameImagePath(card.storage_path, "q50"));
        const gameQ10Exists = gameQ10Paths.has(getGameImagePath(card.storage_path, "q10"));
        const gameQ4Exists = gameQ4Paths.has(getGameImagePath(card.storage_path, "q4"));
        return {
          ...card,
          internal_id: identifierByCardId.get(card.id) || "",
          imageUrl: "",
          thumbnailUrl: "",
          hasMediumImage: false,
          hasThumbnailImage: false,
          hasGoatThumbnailImage: false,
          hasGameImage: gameQ50Exists,
          hasGameImageQ50: gameQ50Exists,
          hasGameImageQ10: gameQ10Exists,
          hasGameImageQ4: gameQ4Exists
        };
      });

      // Populate the card list and unlock the quality controls as soon as the
      // source rows and variant inventory are ready. Thumbnail URL signing is
      // separate and cannot prevent image variant preparation from starting.
      setCards(cardsWithVariants);
      setLoading(false);

      const imagePaths = [...new Set(sourcePaths.flatMap((path) => [
        getThumbnailPath(path),
        getGoatThumbnailPath(path)
      ]).filter(Boolean))];
      const imageUrls = {};
      for (let offset = 0; offset < imagePaths.length; offset += 250) {
        const batchUrls = await getSignedImageUrls(imagePaths.slice(offset, offset + 250));
        Object.assign(imageUrls, batchUrls);
      }

      setCards((current) => current.map((card) => {
        const thumbnailUrl = imageUrls[getThumbnailPath(card.storage_path)] || "";
        const goatThumbnailUrl = imageUrls[getGoatThumbnailPath(card.storage_path)] || "";
        return {
          ...card,
          imageUrl: thumbnailUrl,
          thumbnailUrl,
          hasThumbnailImage: Boolean(thumbnailUrl),
          hasGoatThumbnailImage: Boolean(goatThumbnailUrl)
        };
      }));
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

  async function editCard(card) {
    let imageUrl = card.imageUrl || card.thumbnailUrl || "";
    if (card.storage_path) {
      try {
        const mediumUrl = await getSignedImageUrl(getMediumImagePath(card.storage_path));
        if (mediumUrl) imageUrl = mediumUrl;
      } catch (error) {
        console.warn("Versione media non disponibile; uso la miniatura:", error?.message || error);
      }
    }
    setCards((current) => current.map((item) => item.id === card.id
      ? { ...item, imageUrl, hasMediumImage: Boolean(imageUrl && imageUrl !== item.thumbnailUrl) }
      : item));
    setDraft({
      id: card.id,
      name: card.name,
      internal_id: card.internal_id || "",
      public_number: card.public_number == null ? "" : String(card.public_number),
      rarity_key: card.rarity_key,
      numbering_mode: card.public_number == null && !["indegna", "special", "forbidden"].includes(card.rarity_key) ? "outnumbered" : "numbered",
      storage_path: card.storage_path || "",
      imageUrl
    });
    setSelectedFile(null);
    setPreviewUrl(imageUrl);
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
    const uploadedVariantPaths = [];
    const variantWarnings = [];
    let generatedVariantCount = 0;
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

        // Keep Q10 available as a rollback target whenever Q4 is active.
        // Rendition failures must never block saving the original card image.
        const renditionJobs = [
          [getThumbnailPath(uploaded.path), createWebpThumbnail],
          [getMediumImagePath(uploaded.path), createWebpMedium],
          [getGameImagePath(uploaded.path, "q50"), createWebpGameImage],
          ...(gameImageQuality !== "q50"
            ? [[getGameImagePath(uploaded.path, "q10"), (source) => createWebpGameImage(source, 768, 0.1)]]
            : []),
          ...(gameImageQuality === "q4"
            ? [[getGameImagePath(uploaded.path, "q4"), (source) => createWebpGameImage(source, 768, 0.04)]]
            : [])
        ];
        for (const [renditionPath, createRendition] of renditionJobs) {
          try {
            const rendition = await createRendition(uploadBlob);
            if (rendition.skipped || !rendition.blob) continue;
            const { error: renditionUploadError } = await supabase.storage
              .from(BUCKET)
              .upload(renditionPath, rendition.blob, {
                cacheControl: "31536000",
                contentType: "image/webp",
                upsert: false
              });
            if (renditionUploadError) throw renditionUploadError;
            uploadedVariantPaths.push(renditionPath);
            generatedVariantCount += 1;
          } catch (renditionError) {
            variantWarnings.push(renditionError?.message || "una variante non è stata creata");
          }
        }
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
      const renditionMessage = generatedVariantCount
        ? " Generate automaticamente " + generatedVariantCount + " varianti WebP per le diverse dimensioni."
        : "";
      const renditionWarning = variantWarnings.length
        ? " Attenzione: " + variantWarnings.length + " varianti non sono state create; puoi recuperarle dal comando di generazione massiva."
        : "";
      setSuccess(successMessage + (optimizedUpload ? " Illustrazione convertita automaticamente in WebP." : "") + renditionMessage + renditionWarning);
      setDraft(EMPTY_DRAFT);
      setSelectedFile(null);
      setPreviewUrl("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (saveError) {
      if (uploadedPath) {
        await supabase.storage.from(BUCKET).remove([uploadedPath]).catch(() => {});
      }
      if (uploadedVariantPaths.length) {
        await supabase.storage.from(BUCKET).remove(uploadedVariantPaths).catch(() => {});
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

  async function optimizeCardImages(targetQuality = "q10") {
    if (!supabase || imageOptimizationBusy || thumbnailGenerationBusy || goatThumbnailGenerationBusy || mediumGenerationBusy || loading) return;
    if (!["q4", "q10", "q50"].includes(targetQuality)) return;

    const targetLabel = targetQuality.toUpperCase();
    const targetPercent = targetQuality === "q4" ? "4%" : targetQuality === "q10" ? "10%" : "50%";
    const targetFolder = targetQuality === "q4" ? "game-q4/" : targetQuality === "q10" ? "game-q10/" : "game/";
    const cardsWithSources = cards.filter((card) => card.storage_path);
    if (!cardsWithSources.length) {
      setImageOptimizationError("Non ci sono immagini di carte caricate da trasformare.");
      return;
    }
    const pendingCards = cardsWithSources.filter((card) => {
      const hasVariant = targetQuality === "q4"
        ? card.hasGameImageQ4
        : targetQuality === "q10" ? card.hasGameImageQ10 : card.hasGameImageQ50;
      return !hasVariant;
    });

    imageOptimizationStopRef.current = false;
    setImageOptimizationError("");
    setImageOptimizationMessage("");

    if (!pendingCards.length) {
      try {
        const { data, error: settingError } = await supabase
          .from("collectible_pack_settings")
          .update({ game_image_quality: targetQuality, updated_at: new Date().toISOString() })
          .eq("id", 1)
          .select("id")
          .maybeSingle();
        if (settingError) throw settingError;
        if (!data) throw new Error("Non è stato possibile aggiornare la qualità attiva.");
        setGameImageQuality(targetQuality);
        setImageOptimizationMessage(`Qualità ${targetLabel} attivata per sbusto e Topoloni Goat. Nessuna immagine da generare.`);
      } catch (settingError) {
        setImageOptimizationError(settingError?.message || "Non è stato possibile cambiare la qualità delle immagini.");
      }
      return;
    }

    const confirmed = window.confirm(
      `Vuoi preparare ${pendingCards.length} immagini ${targetLabel} per sbusto e Topoloni Goat?\n\nVerranno create copie WebP con larghezza massima di 768 px e qualità ${targetPercent}, nella cartella ${targetFolder}. Il processo scarica prima la versione medium/ e usa l'originale soltanto se medium/ manca.\n\nLa qualità attiva cambierà solo quando tutte le immagini saranno state create e verificate. Gli originali, Q50, Q10 e le miniature/versioni medie resteranno intatti.\n\nConsiglio di usare il Wi-Fi e lasciare aperta questa schermata.`
    );
    if (!confirmed) return;

    setImageOptimizationBusy(true);
    let optimizedCount = 0;
    let failedCount = 0;
    let inputBytes = 0;
    let outputBytes = 0;
    let mediumSourceCount = 0;
    let originalSourceCount = 0;
    const failures = [];

    try {
      for (let index = 0; index < pendingCards.length; index += 1) {
        if (imageOptimizationStopRef.current) break;

        const card = pendingCards[index];
        const gamePath = getGameImagePath(card.storage_path, targetQuality);
        let uploadedPath = "";

        setImageOptimizationProgress(`Immagine ${targetLabel} ${index + 1} di ${pendingCards.length}: ${card.name}`);

        try {
          let sourceBlob = null;
          const mediumPath = getMediumImagePath(card.storage_path);
          const mediumSource = await supabase.storage.from(BUCKET).download(mediumPath);
          if (!mediumSource.error && mediumSource.data) {
            sourceBlob = mediumSource.data;
            mediumSourceCount += 1;
          } else {
            const originalSource = await supabase.storage.from(BUCKET).download(card.storage_path);
            if (originalSource.error || !originalSource.data) {
              throw originalSource.error || new Error("Immagine sorgente non disponibile.");
            }
            sourceBlob = originalSource.data;
            originalSourceCount += 1;
          }

          const converted = await createWebpGameImage(
            sourceBlob,
            768,
            targetQuality === "q4" ? 0.04 : targetQuality === "q10" ? 0.1 : 0.5
          );
          if (!converted.blob) throw new Error(`Non è stato possibile generare la variante ${targetLabel}.`);

          const { error: uploadError } = await supabase.storage.from(BUCKET).upload(
            gamePath,
            converted.blob,
            { cacheControl: "31536000", contentType: "image/webp", upsert: false }
          );
          if (uploadError) {
            // A valid previous rendition is safe to reuse; never overwrite it.
            const { data: existingBlob, error: existingError } = await supabase.storage.from(BUCKET).download(gamePath);
            if (existingError || !existingBlob) throw uploadError;
            const existingBitmap = await createImageBitmap(existingBlob);
            const existingValid = existingBitmap.width === converted.width && existingBitmap.height === converted.height;
            existingBitmap.close?.();
            if (!existingValid) throw uploadError;
            outputBytes += existingBlob.size;
          } else {
            uploadedPath = gamePath;
            const { data: storedBlob, error: verifyError } = await supabase.storage
              .from(BUCKET)
              .download(gamePath);
            if (verifyError || !storedBlob) {
              throw verifyError || new Error(`Non è stato possibile verificare l'immagine ${targetLabel} caricata.`);
            }
            const storedBitmap = await createImageBitmap(storedBlob);
            const validDimensions = storedBitmap.width === converted.width && storedBitmap.height === converted.height;
            storedBitmap.close?.();
            if (!validDimensions) throw new Error(`Le dimensioni della variante ${targetLabel} non sono valide.`);
            outputBytes += converted.blob.size;
          }

          uploadedPath = "";
          optimizedCount += 1;
          inputBytes += sourceBlob.size;
          setCards((current) => current.map((item) => item.id === card.id
            ? {
                ...item,
                ...(targetQuality === "q4"
                  ? { hasGameImageQ4: true }
                  : targetQuality === "q10"
                    ? { hasGameImageQ10: true }
                    : { hasGameImageQ50: true, hasGameImage: true })
              }
            : item));
        } catch (optimizationError) {
          if (uploadedPath) {
            await supabase.storage.from(BUCKET).remove([uploadedPath]).catch(() => {});
          }
          failedCount += 1;
          failures.push(card.name + ": " + (optimizationError?.message || "errore non specificato"));
        }

        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }

      const wasStopped = imageOptimizationStopRef.current;
      if (!wasStopped && failedCount === 0) {
        const { data, error: settingError } = await supabase
          .from("collectible_pack_settings")
          .update({ game_image_quality: targetQuality, updated_at: new Date().toISOString() })
          .eq("id", 1)
          .select("id")
          .maybeSingle();
        if (settingError) throw settingError;
        if (!data) throw new Error("Le immagini sono pronte, ma non è stato possibile aggiornare la qualità attiva.");
        setGameImageQuality(targetQuality);
      }

      // Per-card state was updated and each uploaded object verified in the loop.
      // Do not block completion on a full catalog/thumbnail URL refresh here.
      const reduction = inputBytes ? Math.round((inputBytes - outputBytes) / inputBytes * 100) : 0;
      const savedMb = (Math.max(0, inputBytes - outputBytes) / 1024 / 1024).toFixed(2);
      setImageOptimizationMessage(
        wasStopped
          ? `Operazione interrotta: ${optimizedCount} immagini ${targetLabel} create. La qualità attiva non è stata modificata.`
          : failedCount
            ? `Preparazione ${targetLabel} incompleta: ${optimizedCount} immagini create, ${failedCount} errori. Resta attiva la qualità precedente; puoi riprovare.`
            : `Completato: ${optimizedCount} immagini ${targetLabel} create e verificate. ${targetLabel} è ora attiva per sbusto e Topoloni Goat. Riduzione misurata: ${reduction}% (${savedMb} MB) rispetto alle sorgenti scaricate; ${mediumSourceCount} sorgenti medium/ e ${originalSourceCount} originali.`
      );
      if (failures.length) {
        setImageOptimizationError(`Alcune immagini ${targetLabel} non sono state create: ${failures.slice(0, 3).join(" · ")}`);
      }
    } catch (optimizationError) {
      setImageOptimizationError(optimizationError?.message || `Generazione immagini ${targetLabel} non riuscita.`);
    } finally {
      setImageOptimizationProgress("");
      setImageOptimizationBusy(false);
      imageOptimizationStopRef.current = false;
    }
  }

  async function generateCardThumbnails() {
    if (!supabase || thumbnailGenerationBusy || imageOptimizationBusy || mediumGenerationBusy || loading) return;

    const cardsWithImages = cards.filter((card) => card.storage_path);
    if (!cardsWithImages.length) {
      setThumbnailGenerationMessage("Non ci sono immagini da cui generare miniature.");
      setThumbnailGenerationError("");
      return;
    }

    // Use the signed URLs loaded with the catalog to detect existing thumbnails.
    // Avoid Storage list(): its internal storage.search query is currently timing out.
    const verifiedThumbnailCount = cardsWithImages.filter((card) => card.hasThumbnailImage).length;
    if (verifiedThumbnailCount === 0) {
      setThumbnailGenerationError("Non riesco a verificare le miniature già presenti. Ricarica il catalogo e riprova.");
      return;
    }
    const pendingCards = cardsWithImages.filter((card) => !card.hasThumbnailImage);
    if (!pendingCards.length) {
      setThumbnailGenerationMessage("Tutte le miniature sono già presenti: non è stato scaricato nulla.");
      setThumbnailGenerationError("");
      return;
    }

    const confirmed = window.confirm(
      `Vuoi generare le ${pendingCards.length} miniature mancanti?\n\nIl dispositivo scaricherà gli originali necessari (fino a circa 76 MB se va creato tutto il catalogo), creerà versioni WebP ridotte a un massimo di 512 pixel sul lato lungo e le caricherà nella cartella thumbs/.\n\nLe miniature già presenti non vengono riscaricate. Le immagini originali, i percorsi nel database e la collezione non verranno modificati. Consiglio di usare il Wi-Fi.`
    );
    if (!confirmed) return;

    thumbnailGenerationStopRef.current = false;
    setThumbnailGenerationBusy(true);
    setThumbnailGenerationError("");
    setThumbnailGenerationMessage("");
    let generatedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let savedBytes = 0;
    const failures = [];

    try {
      for (let index = 0; index < pendingCards.length; index += 1) {
        if (thumbnailGenerationStopRef.current) break;

        const card = pendingCards[index];
        const sourcePath = card.storage_path;
        const thumbnailPath = getThumbnailPath(sourcePath);
        let uploadedPath = "";

        setThumbnailGenerationProgress(
          `Miniatura ${index + 1} di ${pendingCards.length}: ${card.name}`
        );

        try {
          const { data: originalBlob, error: downloadError } = await supabase.storage
            .from(BUCKET)
            .download(sourcePath);
          if (downloadError || !originalBlob) {
            throw downloadError || new Error("Immagine originale non disponibile.");
          }

          const thumbnail = await createWebpThumbnail(originalBlob);
          if (thumbnail.skipped || !thumbnail.blob) {
            skippedCount += 1;
            continue;
          }

          // Create only the derived thumbnail. Existing variants were filtered
          // from pendingCards above, and no Storage object is deleted here.
          const { error: uploadError } = await supabase.storage
            .from(BUCKET)
            .upload(thumbnailPath, thumbnail.blob, {
              cacheControl: "31536000",
              contentType: "image/webp",
              upsert: false
            });
          if (uploadError) throw uploadError;
          uploadedPath = thumbnailPath;

          generatedCount += 1;
          savedBytes += originalBlob.size - thumbnail.blob.size;
          setCards((current) => current.map((item) => item.id === card.id
            ? { ...item, hasThumbnailImage: true }
            : item));
          uploadedPath = "";
        } catch (thumbnailError) {
          if (uploadedPath) {
            await supabase.storage.from(BUCKET).remove([uploadedPath]).catch(() => {});
          }
          failedCount += 1;
          failures.push(`${card.name}: ${thumbnailError?.message || "errore non specificato"}`);
        }

        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }

      const savedMb = (savedBytes / 1024 / 1024).toFixed(1);
      const wasStopped = thumbnailGenerationStopRef.current;
      setThumbnailGenerationMessage(
        `Operazione ${wasStopped ? "interrotta" : "completata"}: ${generatedCount} miniature create, ${skippedCount} già leggere, ${failedCount} errori. Risparmio stimato per ogni miniatura scaricata: ${savedMb} MB rispetto all'originale.`
      );
      if (failures.length) {
        setThumbnailGenerationError(`Alcune miniature non sono state create: ${failures.slice(0, 3).join(" · ")}`);
      }
    } catch (thumbnailError) {
      setThumbnailGenerationError(thumbnailError?.message || "Generazione miniature non riuscita.");
    } finally {
      setThumbnailGenerationProgress("");
      setThumbnailGenerationBusy(false);
      thumbnailGenerationStopRef.current = false;
    }
  }

  async function generateGoatCompactThumbnails() {
    if (!supabase || goatThumbnailGenerationBusy || imageOptimizationBusy || thumbnailGenerationBusy || mediumGenerationBusy || loading) return;

    const cardsWithImages = cards.filter((card) =>
      card.storage_path
      && ["troop", "spell", "event", "commander"].includes(String(card.game_type || "").toLowerCase())
    );
    const pendingCards = cardsWithImages.filter((card) => !card.hasGoatThumbnailImage);
    if (!pendingCards.length) {
      setGoatThumbnailGenerationMessage("Tutte le miniature compatte del TCG sono già presenti: non è stato scaricato nulla.");
      setGoatThumbnailGenerationError("");
      return;
    }

    const confirmed = window.confirm(
      `Vuoi creare ${pendingCards.length} miniature dedicate a Topoloni Goat?\\n\\nVerranno scaricate soltanto le miniature WebP già esistenti (non gli originali), ridotte a 224 px sul lato lungo e ricodificate WebP qualità 50% (Q50).\\n\\nI nuovi file saranno salvati in goat-thumbs/ e usati esclusivamente nel TCG. Le miniature del catalogo generale e gli originali non verranno modificati. Consiglio il Wi-Fi per la prima creazione.`
    );
    if (!confirmed) return;

    goatThumbnailGenerationStopRef.current = false;
    setGoatThumbnailGenerationBusy(true);
    setGoatThumbnailGenerationError("");
    setGoatThumbnailGenerationMessage("");
    let generatedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let sourceBytes = 0;
    let outputBytes = 0;
    const failures = [];

    try {
      for (let index = 0; index < pendingCards.length; index += 1) {
        if (goatThumbnailGenerationStopRef.current) break;

        const card = pendingCards[index];
        const sourcePath = getThumbnailPath(card.storage_path);
        const compactPath = getGoatThumbnailPath(card.storage_path);

        setGoatThumbnailGenerationProgress(
          `Miniatura TCG ${index + 1} di ${pendingCards.length}: ${card.name}`
        );

        try {
          const { data: sourceBlob, error: downloadError } = await supabase.storage
            .from(BUCKET)
            .download(sourcePath);
          if (downloadError || !sourceBlob) {
            throw downloadError || new Error("Miniatura WebP sorgente non disponibile.");
          }

          const compact = await createWebpRendition(sourceBlob, 224, 0.5, "la miniatura compatta TCG Q50");
          if (compact.skipped || !compact.blob) {
            skippedCount += 1;
            continue;
          }

          const { error: uploadError } = await supabase.storage
            .from(BUCKET)
            .upload(compactPath, compact.blob, {
              cacheControl: "31536000",
              contentType: "image/webp",
              upsert: false
            });
          if (uploadError) throw uploadError;

          generatedCount += 1;
          sourceBytes += sourceBlob.size;
          outputBytes += compact.blob.size;
          setCards((current) => current.map((item) => item.id === card.id
            ? { ...item, hasGoatThumbnailImage: true }
            : item));
        } catch (thumbnailError) {
          failedCount += 1;
          failures.push(`${card.name}: ${thumbnailError?.message || "errore non specificato"}`);
        }

        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }

      const savedBytes = Math.max(0, sourceBytes - outputBytes);
      const savedMb = (savedBytes / 1024 / 1024).toFixed(2);
      const averageKb = generatedCount ? (outputBytes / generatedCount / 1024).toFixed(1) : "0";
      const reduction = sourceBytes ? Math.round(savedBytes / sourceBytes * 100) : 0;
      const wasStopped = goatThumbnailGenerationStopRef.current;
      setGoatThumbnailGenerationMessage(
        `Operazione ${wasStopped ? "interrotta" : "completata"}: ${generatedCount} miniature WebP TCG create, ${skippedCount} già più leggere, ${failedCount} errori. Peso medio: ${averageKb} KB; risparmio sulle miniature elaborate: ${savedMb} MB (${reduction}%).`
      );
      if (failures.length) {
        setGoatThumbnailGenerationError(`Alcune miniature non sono state create: ${failures.slice(0, 3).join(" · ")}`);
      }
    } catch (thumbnailError) {
      setGoatThumbnailGenerationError(thumbnailError?.message || "Generazione miniature compatte TCG non riuscita.");
    } finally {
      setGoatThumbnailGenerationProgress("");
      setGoatThumbnailGenerationBusy(false);
      goatThumbnailGenerationStopRef.current = false;
    }
  }

  async function generateCardMediumImages() {
    if (!supabase || mediumGenerationBusy || imageOptimizationBusy || thumbnailGenerationBusy || loading) return;

    const cardsWithImages = cards.filter((card) => card.storage_path);
    if (!cardsWithImages.length) {
      setMediumGenerationMessage("Non ci sono immagini da cui generare versioni intermedie.");
      setMediumGenerationError("");
      return;
    }

    // The catalog load already requested signed URLs for medium/ and thumbs/.
    // Use their presence instead of Storage list(), which currently returns 544.
    const verifiedThumbnailCount = cardsWithImages.filter((card) => card.hasThumbnailImage).length;
    if (verifiedThumbnailCount === 0) {
      setMediumGenerationError("Non riesco a verificare le miniature del catalogo. Ricarica il catalogo e riprova.");
      return;
    }
    const pendingCards = cardsWithImages.filter((card) => !card.hasMediumImage);
    if (!pendingCards.length) {
      setMediumGenerationMessage("Tutte le versioni intermedie sono già presenti: non è stato scaricato nulla.");
      setMediumGenerationError("");
      return;
    }

    const confirmed = window.confirm(
      "Vuoi generare " + pendingCards.length + " versioni WebP intermedie?\n\nIl dispositivo scaricherà temporaneamente gli originali (fino a circa 80 MB se va creato tutto il catalogo), creerà immagini con lato lungo massimo 1024 pixel e qualità 84%, poi le caricherà in medium/.\n\nLe miniature da 512 px e gli originali non verranno modificati. Le versioni già presenti vengono saltate. Consiglio di usare il Wi-Fi."
    );
    if (!confirmed) return;

    mediumGenerationStopRef.current = false;
    setMediumGenerationBusy(true);
    setMediumGenerationError("");
    setMediumGenerationMessage("");
    let generatedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let savedBytes = 0;
    const failures = [];

    try {
      for (let index = 0; index < pendingCards.length; index += 1) {
        if (mediumGenerationStopRef.current) break;

        const card = pendingCards[index];
      const mediumPath = "medium/" + card.storage_path;
        let uploadedPath = "";

        setMediumGenerationProgress("Versione media " + (index + 1) + " di " + pendingCards.length + ": " + card.name);

        try {
          const { data: originalBlob, error: downloadError } = await supabase.storage
            .from(BUCKET)
            .download(card.storage_path);
          if (downloadError || !originalBlob) {
            throw downloadError || new Error("Immagine originale non disponibile.");
          }

          const medium = await createWebpMedium(originalBlob);
          if (medium.skipped || !medium.blob) {
            skippedCount += 1;
            continue;
          }

          const { error: uploadError } = await supabase.storage
            .from(BUCKET)
            .upload(mediumPath, medium.blob, {
              cacheControl: "31536000",
              contentType: "image/webp",
              upsert: false
            });
          if (uploadError) throw uploadError;

          uploadedPath = mediumPath;
          generatedCount += 1;
          savedBytes += originalBlob.size - medium.blob.size;
          setCards((current) => current.map((item) => item.id === card.id
            ? { ...item, hasMediumImage: true }
            : item));
          uploadedPath = "";
        } catch (mediumError) {
          if (uploadedPath) {
            await supabase.storage.from(BUCKET).remove([uploadedPath]).catch(() => {});
          }
          failedCount += 1;
          failures.push(card.name + ": " + (mediumError?.message || "errore non specificato"));
        }

        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }

      const savedMb = (savedBytes / 1024 / 1024).toFixed(1);
      const wasStopped = mediumGenerationStopRef.current;
      setMediumGenerationMessage(
        "Operazione " + (wasStopped ? "interrotta" : "completata") + ": " +
        generatedCount + " versioni medie create, " + skippedCount + " già leggere, " +
        failedCount + " errori. Riduzione stimata per i file creati: " + savedMb + " MB rispetto agli originali."
      );
      if (failures.length) {
        setMediumGenerationError("Alcune versioni medie non sono state create: " + failures.slice(0, 3).join(" · "));
      }
    } catch (mediumError) {
      setMediumGenerationError(mediumError?.message || "Generazione delle versioni intermedie non riuscita.");
    } finally {
      setMediumGenerationProgress("");
      setMediumGenerationBusy(false);
      mediumGenerationStopRef.current = false;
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
          <span className="card-catalog-step">IMMAGINI PER SBUSTO E TOPOLONI GOAT</span>
          <h3>Qualità delle immagini di gioco</h3>
          <p>Qualità attualmente attiva: <strong>{gameImageQuality.toUpperCase()}</strong>. Q4, Q10 e Q50 restano in cartelle separate: puoi usare Q4 e ripristinare Q10 senza toccare originali o immagini dei cataloghi.</p>
          <div className="card-pack-admin-form">
            <p className="card-pack-selected-file">
              {loading
                ? "Verifica dell'archivio immagini di gioco in corso…"
                : <>Q50 disponibili: {cards.filter((card) => card.storage_path && card.hasGameImageQ50).length}/{cards.filter((card) => card.storage_path).length} · Q10 disponibili: {cards.filter((card) => card.storage_path && card.hasGameImageQ10).length}/{cards.filter((card) => card.storage_path).length} · Q4 disponibili: {cards.filter((card) => card.storage_path && card.hasGameImageQ4).length}/{cards.filter((card) => card.storage_path).length} · larghezza max 768 px.</>}
            </p>
            {imageOptimizationProgress && <div className="card-catalog-message" role="status" aria-live="polite">{imageOptimizationProgress}</div>}
            {imageOptimizationMessage && <div className="card-catalog-message success" role="status">{imageOptimizationMessage}</div>}
            {imageOptimizationError && <div className="card-catalog-message error" role="alert">{imageOptimizationError}</div>}
            <div className="game-image-quality-actions">
              <button type="button" className="primary small-btn" disabled={imageOptimizationBusy || thumbnailGenerationBusy || goatThumbnailGenerationBusy || mediumGenerationBusy || loading || !cards.some((card) => card.storage_path)} onClick={() => optimizeCardImages("q4")}>
                {imageOptimizationBusy ? "Preparazione…" : "Genera e attiva Q4"}
              </button>
              <button type="button" className="ghost small-btn" disabled={imageOptimizationBusy || thumbnailGenerationBusy || goatThumbnailGenerationBusy || mediumGenerationBusy || loading || !cards.some((card) => card.storage_path)} onClick={() => optimizeCardImages("q10")}>
                Ripristina Q10
              </button>
              <button type="button" className="ghost small-btn" disabled={imageOptimizationBusy || thumbnailGenerationBusy || goatThumbnailGenerationBusy || mediumGenerationBusy || loading || !cards.some((card) => card.storage_path)} onClick={() => optimizeCardImages("q50")}>
                Ripristina Q50
              </button>
              {imageOptimizationBusy && (
                <button type="button" className="ghost small-btn" onClick={() => { imageOptimizationStopRef.current = true; }}>
                  Interrompi dopo l'immagine corrente
                </button>
              )}
            </div>
            <details className="card-catalog-extra-tools">
              <summary>Altre ottimizzazioni del catalogo</summary>
            <hr />
            <p className="card-pack-selected-file">
              Crea miniature WebP per le griglie del catalogo. Le immagini a schermo intero continueranno a usare gli originali.
            </p>
            {thumbnailGenerationProgress && <div className="card-catalog-message" role="status" aria-live="polite">{thumbnailGenerationProgress}</div>}
            {thumbnailGenerationMessage && <div className="card-catalog-message success" role="status">{thumbnailGenerationMessage}</div>}
            {thumbnailGenerationError && <div className="card-catalog-message error" role="alert">{thumbnailGenerationError}</div>}
            <button type="button" className="primary" disabled={thumbnailGenerationBusy || imageOptimizationBusy || goatThumbnailGenerationBusy || mediumGenerationBusy || loading || !cards.some((card) => card.storage_path)} onClick={generateCardThumbnails}>
              {thumbnailGenerationBusy ? "Generazione miniature…" : "Genera miniature WebP leggere"}
            </button>
            {thumbnailGenerationBusy && (
              <button type="button" className="ghost small-btn" onClick={() => { thumbnailGenerationStopRef.current = true; }}>
                Interrompi dopo la miniatura corrente
              </button>
            )}
            <hr />
            <p className="card-pack-selected-file">
              Miniature compatte dedicate alle griglie di Topoloni Goat: WebP fino a 224 px, qualità 50%. Restano separate dalle immagini usate nei cataloghi generali.
            </p>
            {goatThumbnailGenerationProgress && <div className="card-catalog-message" role="status" aria-live="polite">{goatThumbnailGenerationProgress}</div>}
            {goatThumbnailGenerationMessage && <div className="card-catalog-message success" role="status">{goatThumbnailGenerationMessage}</div>}
            {goatThumbnailGenerationError && <div className="card-catalog-message error" role="alert">{goatThumbnailGenerationError}</div>}
            <button type="button" className="primary" disabled={goatThumbnailGenerationBusy || imageOptimizationBusy || thumbnailGenerationBusy || mediumGenerationBusy || loading || !cards.some((card) => card.storage_path && ["troop","spell","event","commander"].includes(String(card.game_type || "").toLowerCase()) && !card.hasGoatThumbnailImage)} onClick={generateGoatCompactThumbnails}>
              {goatThumbnailGenerationBusy ? "Generazione miniature TCG…" : "Genera miniature TCG compatte · 224 px"}
            </button>
            {goatThumbnailGenerationBusy && (
              <button type="button" className="ghost small-btn" onClick={() => { goatThumbnailGenerationStopRef.current = true; }}>
                Interrompi dopo la miniatura corrente
              </button>
            )}
                        <p className="card-pack-selected-file">Crea versioni WebP intermedie da 1024 px per i cataloghi e i relativi dettagli. Sbusto e Topoloni Goat usano la qualità selezionata sopra; le sorgenti restano disponibili per il ripristino.</p>
            {mediumGenerationProgress && <div className="card-catalog-message" role="status" aria-live="polite">{mediumGenerationProgress}</div>}
            {mediumGenerationMessage && <div className="card-catalog-message success" role="status">{mediumGenerationMessage}</div>}
            {mediumGenerationError && <div className="card-catalog-message error" role="alert">{mediumGenerationError}</div>}
            <button type="button" className="primary" disabled={mediumGenerationBusy || imageOptimizationBusy || thumbnailGenerationBusy || goatThumbnailGenerationBusy || loading || !cards.some((card) => card.storage_path)} onClick={generateCardMediumImages}>
              {mediumGenerationBusy ? "Generazione versioni medie…" : "Genera versioni WebP medie · 1024 px"}
            </button>
            {mediumGenerationBusy && (
              <button type="button" className="ghost small-btn" onClick={() => { mediumGenerationStopRef.current = true; }}>
                Interrompi dopo la versione corrente
              </button>
            )}
            </details>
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
            {packImagePath && /\.(png|jpe?g)$/i.test(packImagePath) && (
              <button type="button" className="ghost small-btn" disabled={packSaving || packLoading} onClick={optimizeCurrentPackImage}>
                {packSaving ? "Ottimizzazione in corso…" : "Ottimizza copertina attiva in WebP"}
              </button>
            )}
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
                      <img src={card.thumbnailUrl || card.imageUrl || ""} alt="" className="card-catalog-thumb" loading="lazy" decoding="async" />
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
