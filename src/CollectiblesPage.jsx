import { useEffect, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import { getSignedImageUrl, getSignedImageUrls, getGameImagePath } from "./lib/storageImages";
import SpecialCardImage from "./SpecialCardImage";
import { loadEncryptedPackImages, clearEncryptedCardImageUrl, getCachedEncryptedCardImageUrls } from "./lib/encryptedCardPack";
import {
  PACK_ART_HEIGHT,
  PACK_ART_WIDTH,
  PACK_FULL_ART_CANVAS_PATH,
  PACK_TEAR_COMPLETE_AT,
  PACK_TEAR_HIT_BAND,
  PACK_TEAR_TRACE_Y_RANGE,
  isPackTearGrabPoint,
  PACK_ART_EDGE_LEFT,
  PACK_ART_EDGE_RIGHT,
  calculateTearProgress,
  getHorizontalTearDirection,
  buildPackTearMasks,
  toPackObjectBoundingBoxPath
} from "./lib/packTearGeometry";
import {
  PACK_BUTTON_OPENING_DURATION_MS,
  resolvePackButtonOpeningMode
} from "./lib/packOpeningMode";
import {
  PACK_ENERGY_PARTICLE_LIMIT,
  appendPackEnergyTrailPoints,
  createPackEnergyParticles
} from "./lib/packEnergyTrail";
import { RARITIES, RARITY_REVEAL_LABELS, buildPackCards } from "./lib/collectibleRarities";
import "./collectibles.css";

const BUCKET = "collectible-cards";
const PUBLIC_CARD_FIELDS = "id,name,public_number,rarity_key,storage_path,storage_back_path";
const COLLECTIBLE_METADATA_CACHE_TTL_MS = 60 * 1000;

const sharedCollectibleCatalogCache = new Map();
const sharedCollectibleCatalogRequest = new Map();
const SHARED_CATALOG_MAX_USERS = 4;
let sharedPackImagePathCache = null;
let sharedPackImagePathRequest = null;

// RLS-filtered catalogue rows are user-specific. Cache and deduplicate by
// authenticated user so an account switch can never reuse another player's rows.
async function readSharedCollectibleCatalog(client) {
  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError) throw sessionError;
  const userId = String(sessionData?.session?.user?.id || "");
  if (!userId) throw new Error("Accedi per visualizzare il catalogo delle carte.");

  const now = Date.now();
  const cached = sharedCollectibleCatalogCache.get(userId);
  if (cached && now - cached.loadedAt < COLLECTIBLE_METADATA_CACHE_TTL_MS) {
    sharedCollectibleCatalogCache.delete(userId);
    sharedCollectibleCatalogCache.set(userId, cached);
    return cached.cards;
  }

  const pendingRequest = sharedCollectibleCatalogRequest.get(userId);
  if (pendingRequest) return pendingRequest;

  let pending;
  pending = (async () => {
    const { data, error } = await client
      .from("collectible_cards")
      .select(PUBLIC_CARD_FIELDS)
      .not("storage_path", "is", null)
      .order("public_number", { ascending: true });
    if (error) throw error;
    const cards = (data || []).filter((card) => card.storage_path);
    sharedCollectibleCatalogCache.set(userId, { cards, loadedAt: Date.now() });
    while (sharedCollectibleCatalogCache.size > SHARED_CATALOG_MAX_USERS) {
      const oldestUserId = sharedCollectibleCatalogCache.keys().next().value;
      if (!oldestUserId) break;
      sharedCollectibleCatalogCache.delete(oldestUserId);
    }
    return cards;
  })();
  sharedCollectibleCatalogRequest.set(userId, pending);
  try {
    return await pending;
  } finally {
    if (sharedCollectibleCatalogRequest.get(userId) === pending) {
      sharedCollectibleCatalogRequest.delete(userId);
    }
  }
}

// The pack cover path changes rarely. Cache only the path, never a signed URL;
// getSignedImageUrl continues to enforce its own expiry and user scoping.
async function readSharedPackImagePath(client) {
  const now = Date.now();
  if (sharedPackImagePathCache &&
      now - sharedPackImagePathCache.loadedAt < COLLECTIBLE_METADATA_CACHE_TTL_MS) {
    return sharedPackImagePathCache.path;
  }
  if (sharedPackImagePathRequest) return sharedPackImagePathRequest;

  let pending;
  pending = (async () => {
    const { data, error } = await client
      .from("collectible_pack_settings")
      .select("storage_path")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw error;
    const path = data?.storage_path || "";
    sharedPackImagePathCache = { path, loadedAt: Date.now() };
    return path;
  })();
  sharedPackImagePathRequest = pending;
  try {
    return await pending;
  } finally {
    if (sharedPackImagePathRequest === pending) sharedPackImagePathRequest = null;
  }
}

function cardEditionLabel(card) {
  if(card.public_number==null)return "senza numero";
  const editionSize=card.rarity_key==="forbidden"||Number(card.public_number)===91?91:90;
  return `#${String(card.public_number).padStart(2,"0")}/${editionSize}`;
}

async function getActiveGameImageQuality() {
  // Q4 is the single supported delivery rendition for every collectible card.
  return "q4";
}

function getAudioContext(contextRef) {
  if (typeof window === "undefined") return null;
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) return null;
  if (!contextRef.current) contextRef.current = new AudioContextConstructor();
  if (contextRef.current.state === "suspended") {
    contextRef.current.resume().catch(() => {});
  }
  return contextRef.current;
}

function playTone(context, frequency, startOffset, duration, waveform = "sine", volume = 0.1) {
  if (!context) return;
  const start = context.currentTime + startOffset;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = waveform;
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), start + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.025);
}

function playNoise(context, startOffset, duration, volume, filterType, startFrequency, endFrequency) {
  if (!context) return;
  const sampleRate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.ceil(sampleRate * duration), sampleRate);
  const channel = buffer.getChannelData(0);
  for (let index = 0; index < channel.length; index += 1) {
    channel[index] = (Math.random() * 2 - 1) * (1 - index / channel.length);
  }
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  const start = context.currentTime + startOffset;
  source.buffer = buffer;
  filter.type = filterType;
  filter.frequency.setValueAtTime(startFrequency, start);
  filter.frequency.exponentialRampToValueAtTime(Math.max(80, endFrequency), start + duration);
  gain.gain.setValueAtTime(Math.max(0.0001, volume), start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(context.destination);
  source.start(start);
  source.stop(start + duration + 0.02);
}

function playTearSound(context) {
  playNoise(context, 0, 0.48, 0.13, "bandpass", 2400, 420);
  playNoise(context, 0.08, 0.2, 0.055, "highpass", 4200, 1200);
  playTone(context, 92, 0, 0.22, "sine", 0.13);
  playTone(context, 58, 0.13, 0.24, "triangle", 0.08);
}

function playRaritySound(context, rarityId) {
  if (!context) return;

  if (rarityId === "non-dignitosa") {
    playTone(context, 196, 0, 0.16, "triangle", 0.075);
    playTone(context, 146.83, 0.075, 0.2, "triangle", 0.055);
    playNoise(context, 0, 0.12, 0.025, "lowpass", 900, 260);
    return;
  }

  if (rarityId === "dignitosa") {
    [523.25, 659.25, 783.99].forEach((note, index) => {
      playTone(context, note, index * 0.095, 0.42, "sine", 0.085);
      playTone(context, note * 2, index * 0.095 + 0.025, 0.28, "triangle", 0.025);
    });
    playNoise(context, 0.05, 0.42, 0.035, "highpass", 6500, 2400);
    return;
  }

  if (rarityId === "cmp") {
    [392, 493.88, 587.33, 783.99, 987.77].forEach((note, index) => {
      playTone(context, note, index * 0.075, 0.52, "triangle", 0.09);
      if (index > 1) playTone(context, note * 1.5, index * 0.075 + 0.03, 0.28, "sine", 0.035);
    });
    playTone(context, 98, 0, 0.48, "sawtooth", 0.075);
    playNoise(context, 0.08, 0.5, 0.055, "highpass", 7800, 1800);
    return;
  }

  if (rarityId === "special") {
    // Special cards receive a bright, unmistakable three-note reveal.
    [659.25, 830.61, 1046.5].forEach((note, index) => {
      playTone(context, note, index * 0.1, 0.58, "sine", 0.085);
      playTone(context, note * 2, index * 0.1 + 0.035, 0.34, "triangle", 0.035);
    });
    playTone(context, 164.81, 0.02, 0.5, "triangle", 0.045);
    playNoise(context, 0.12, 0.42, 0.035, "highpass", 6200, 2100);
    return;
  }

  if (rarityId === "indegna") {
    // INDEGNA: deliberately ugly, disappointing descending "game over" sting.
    playTone(context, 246.94, 0, 0.24, "square", 0.065);
    playTone(context, 164.81, 0.12, 0.28, "square", 0.055);
    playTone(context, 82.41, 0.27, 0.42, "sawtooth", 0.045);
    playNoise(context, 0.23, 0.24, 0.025, "lowpass", 520, 110);
    return;
  }

  if(rarityId==="forbidden"){
    playTone(context,27.5,0,4.6,"sine",.24);
    playTone(context,41.2,.12,4.1,"sawtooth",.065);
    playTone(context,55,.38,3.8,"triangle",.11);
    playNoise(context,.02,4.25,.13,"lowpass",720,65);
    playNoise(context,.48,3.5,.09,"highpass",14000,380);
    [73.42,110,146.83,220,293.66,440,587.33,880].forEach((note,index)=>{
      playTone(context,note,1.05+index*.16,2.45,index%2?"triangle":"sine",.085);
      playTone(context,note*1.5,1.12+index*.16,1.55,"sine",.035);
    });
    [130.81,196,261.63,392,523.25,783.99,1046.5].forEach((note,index)=>playTone(context,note,3.02+index*.105,1.75,"sawtooth",.045));
    playTone(context,2093,3.72,1.18,"sine",.055);
    return;
  }
  if (rarityId === "omega") {
    // OMEGA: a one-of-a-kind celestial arrival; long low impact, rising shimmer and a final chord.
    playTone(context, 41.2, 0, 1.65, "sine", 0.2);
    playTone(context, 55, 0.08, 1.35, "triangle", 0.12);
    playNoise(context, 0.08, 1.25, 0.09, "highpass", 12000, 1800);
    [130.81, 196, 261.63, 392, 523.25, 783.99, 1046.5, 1567.98].forEach((note, index) => {
      playTone(context, note, 0.42 + index * 0.115, 1.55 - index * 0.055, "sine", 0.1);
      if (index > 2) playTone(context, note * 2, 0.48 + index * 0.115, 0.8, "triangle", 0.025);
    });
    playTone(context, 2093, 1.42, 1.15, "sine", 0.045);
    return;
  }

  // Profetica: a deep impact followed by a bright, ascending celestial chord.
  playTone(context, 65.41, 0, 0.82, "sine", 0.17);
  [261.63, 329.63, 392, 523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((note, index) => {
    playTone(context, note, index * 0.085, 0.95 - index * 0.035, "sine", 0.095);
    if (index > 2) playTone(context, note * 2, index * 0.085 + 0.025, 0.58, "triangle", 0.028);
  });
  playNoise(context, 0.02, 0.78, 0.075, "highpass", 9200, 2600);
}

const MARY_HOLMES_DIALOGUE = [
  "Complimenti per l'ottimo acquisto. Prima di iniziare, vorrei confidarti un segreto che ho scoperto.",
  "Esiste una 91ª carta, al di fuori del catalogo standard, con una probabilità bassissima di essere trovata. Ho cercato di indagare, ma sono riuscita a scoprire una sola cosa…",
  "La sua rarità è Forbidden e, a quanto pare…",
  "Si dice che riveli chi sarà il vincitore di Topoloni K.O.",
  "L'unico problema è che ne esiste un solo esemplare e il suo pull rate è quasi impossibile.",
  "Ora che lo sai, che la tua caccia abbia inizio."
];

export default function CollectiblesPage({ onWalletUpdate }) {
  const fallbackPackImage = import.meta.env.BASE_URL + "before-the-ko-pack.jpg";
  const maryHolmesImageUrl = import.meta.env.BASE_URL + "mary-holmes-intro.webp";
  const [packImageUrl, setPackImageUrl] = useState(fallbackPackImage);
  const [catalogCards, setCatalogCards] = useState([]);
  const [cardsLoading, setCardsLoading] = useState(true);
  const [packBusy, setPackBusy] = useState(false);
  const [openingSlow, setOpeningSlow] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [openingError, setOpeningError] = useState("");
  const [packCards, setPackCards] = useState([]);
  const [revealed, setRevealed] = useState(0);
  const [showOpening, setShowOpening] = useState(false);
  const [openingStage, setOpeningStage] = useState("sealed");
  const [showCardFullscreen, setShowCardFullscreen] = useState(false);
  const [fullCardImageUrls, setFullCardImageUrls] = useState({});
  const [flippedSpecialCardId, setFlippedSpecialCardId] = useState(null);
  const [packCollectionUnlocked, setPackCollectionUnlocked] = useState(false);
  const [packStatus, setPackStatus] = useState(null);
  const [packReceipt, setPackReceipt] = useState(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [adminPreviewRarity, setAdminPreviewRarity] = useState("forbidden");
  const [adminForcedPreview, setAdminForcedPreview] = useState(false);
  const [adminPreviewNotice, setAdminPreviewNotice] = useState("");
  const [maryIntroIndex, setMaryIntroIndex] = useState(0);
  const [adminMaryIntroPreview, setAdminMaryIntroPreview] = useState(false);
  const [isTearDragging, setIsTearDragging] = useState(false);
  const [isTearReturning, setIsTearReturning] = useState(false);
  const [tearHint, setTearHint] = useState("");
  const audioContextRef = useRef(null);
  const packGestureRef = useRef(null);
  const packBodyMaskRef = useRef(null);
  const packFlapMaskRef = useRef(null);
  const packInteriorMaskRef = useRef(null);
  const packTearEdgeRef = useRef(null);
  const packEnergyTrailCanvasRef = useRef(null);
  const packEnergyTrailRafRef = useRef(0);
  const packEnergyTrailPointsRef = useRef([]);
  const packEnergyParticlesRef = useRef([]);
  const packEnergyParticleSeedRef = useRef(1);
  const tearRafRef = useRef(0);
  const tearReturnTimerRef = useRef(0);
  const pendingTearFrameRef = useRef(null);
  const tearGestureRef = useRef({
    candidate: false,
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    direction: 0,
    progress: 0,
    completed: false
  });
  const packBusyRef = useRef(false);
  // "finger" uses the live pointer-driven tear; "button" replays the
  // pre-interactive automatic opening animation after the official pack RPC.
  const openingMethodRef = useRef("finger");
  const packStatusRequestRef = useRef(null);
  const packStatusLastLoadedAtRef = useRef(0);
  const packStatusLastResultRef = useRef(null);
  const packImageObjectUrlsRef = useRef(new Set());
  const packImageRequestIdRef = useRef(0);
  const packBackRetryPathsRef = useRef(new Set());

  function releasePackImageUrls() {
    packImageObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    packImageObjectUrlsRef.current.clear();
  }

  useEffect(() => () => {
    if (packEnergyTrailRafRef.current) {
      window.cancelAnimationFrame(packEnergyTrailRafRef.current);
      packEnergyTrailRafRef.current = 0;
    }
    packImageObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    packImageObjectUrlsRef.current.clear();
  }, []);

  async function signedCardImageUrl(path) {
    if (!path || !supabase) return "";
    return getSignedImageUrl(path);
  }

  async function fetchCatalogCards() {
    if (!supabase) throw new Error("Connessione al catalogo non disponibile.");
    return readSharedCollectibleCatalog(supabase);
  }

  async function loadPackImage() {
    if (!supabase) return;
    try {
      const storagePath = await readSharedPackImagePath(supabase);
      if (storagePath) {
        const signedPackImage = await signedCardImageUrl(storagePath);
        setPackImageUrl(signedPackImage || fallbackPackImage);
      } else {
        setPackImageUrl(fallbackPackImage);
      }
    } catch (error) {
      console.warn("Immagine bustina non disponibile, uso la copertina predefinita.", error.message);
    }
  }

  async function loadPackStatus(options = {}) {
    if (!supabase) return null;
    const force = options?.force === true;
    const now = Date.now();

    // Focus and visibility events often fire together. Reuse an in-flight
    // request and suppress duplicate refreshes during the same short event burst.
    if (packStatusRequestRef.current) return packStatusRequestRef.current;
    if (!force && packStatusLastLoadedAtRef.current && now - packStatusLastLoadedAtRef.current < 15_000) {
      return packStatusLastResultRef.current;
    }

    let pending;
    pending = (async () => {
      try {
        const { data, error } = await supabase.rpc("get_collectible_pack_status");
        if (error) throw error;
        packStatusLastLoadedAtRef.current = Date.now();
        packStatusLastResultRef.current = data;
        setPackStatus(data);
        const nextWalletBalance = Number(data?.wallet_balance);
        if (Number.isFinite(nextWalletBalance)) onWalletUpdate?.(nextWalletBalance);
        return data;
      } catch (error) {
        console.warn("Non è stato possibile leggere le bustine disponibili.", error.message);
        return null;
      } finally {
        if (packStatusRequestRef.current === pending) packStatusRequestRef.current = null;
      }
    })();
    packStatusRequestRef.current = pending;
    return pending;
  }

  async function loadCatalog() {
    setCardsLoading(true);
    setCatalogError("");
    try {
      const loadedCards = await fetchCatalogCards();
      setCatalogCards(loadedCards);
    } catch (error) {
      setCatalogError(error.message || "Non è stato possibile leggere il catalogo delle carte.");
    } finally {
      setCardsLoading(false);
    }
  }

  useEffect(() => {
    loadCatalog();
    loadPackImage();
    loadPackStatus();
  }, []);

  useEffect(() => {
    const refreshPackStatus = () => {
      if (document.visibilityState === "visible") loadPackStatus();
    };
    const timer = window.setInterval(refreshPackStatus, 5 * 60 * 1000);
    window.addEventListener("focus", refreshPackStatus);
    document.addEventListener("visibilitychange", refreshPackStatus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshPackStatus);
      document.removeEventListener("visibilitychange", refreshPackStatus);
    };
  }, []);

  useEffect(() => {
    if (!packBusy) {
      setOpeningSlow(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setOpeningSlow(true), 8000);
    return () => window.clearTimeout(timer);
  }, [packBusy]);

  useEffect(() => {
    if (openingStage !== "tearing") return undefined;

    if (openingMethodRef.current === "button") {
      // This is the original automatic opening path: the button has already
      // prepared the official pack, and the original 1.42 s opening animation
      // runs before the existing one-card-at-a-time reveal begins.
      const timer = window.setTimeout(() => {
        openingMethodRef.current = "finger";
        setOpeningStage("card");
      }, PACK_BUTTON_OPENING_DURATION_MS);
      return () => window.clearTimeout(timer);
    }

    // The finger path starts the official transaction only after the tear
    // reaches its completion threshold; preparation overlaps the foil settle.
    void completePackAfterTear();
    return undefined;
  }, [openingStage, adminForcedPreview]);

  useEffect(() => {
    if (!showOpening) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event) => {
      if (event.key === "Escape") closeOpening();
    };
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) setShowOpening(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, [showOpening]);

  function requestPackFullscreen() {
    try {
      const root = document.documentElement;
      if (!document.fullscreenElement && root.requestFullscreen) {
        const request = root.requestFullscreen({ navigationUI: "hide" });
        if (request && typeof request.catch === "function") request.catch(() => {});
      }
    } catch {
      // The fixed overlay remains available when native fullscreen is unavailable.
    }
  }

  async function loadSpecialCardBackImages(cards) {
    const backCards = cards.filter(card =>
      card?.rarity_key === "special" && card?.storage_back_path
    );
    const paths = [...new Set(backCards.map(card => card.storage_back_path))];
    if (!paths.length) return {};
    packBackRetryPathsRef.current.clear();
    const urls = await getSignedImageUrls(paths);
    setPackCards(current => current.map(card => {
      const backImageUrl = urls?.[card.storage_back_path];
      return card.rarity_key === "special" && backImageUrl
        ? { ...card, backImageUrl, backImageLoading: false }
        : card;
    }));
    return urls;
  }

  async function loadPackCardImages(cards, packOpenId, options = {}) {
    if (!packOpenId) throw new Error("La ricevuta server dello sbusto non è disponibile.");

    const onFirstImageSettled = typeof options?.onFirstImageSettled === "function"
      ? options.onFirstImageSettled
      : () => {};
    const requestId = ++packImageRequestIdRef.current;
    const preserveExisting = options?.preserveExisting === true;
    if (!preserveExisting) releasePackImageUrls();

    const q4Paths = cards.map((card) => getGameImagePath(card.storage_path, "q4"));
    // Special backs are separate Storage objects, not Q4 encrypted card fronts.
    // Fetch their signed URLs with the user's own Special-card RLS permission.
    void loadSpecialCardBackImages(cards).catch(error =>
      console.warn("Caricamento retro delle carte Special non riuscito:", error?.message || error)
    );
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const imageCacheUserId = String(sessionData?.session?.user?.id || "");
    const cachedUrls = getCachedEncryptedCardImageUrls(q4Paths, imageCacheUserId);
    const allCached = cards.every((card, index) => Boolean(cachedUrls[q4Paths[index]]));

    if (allCached) {
      const imageUrls = cards.map((card, index) => cachedUrls[q4Paths[index]] || "");
      if (requestId === packImageRequestIdRef.current) {
        setPackCards((current) => current.map((card, index) => ({
          ...card,
          imageUrl: imageUrls[index] || card.imageUrl,
          imageLoading: false,
          imageError: false
        })));
      }
      onFirstImageSettled();
      return imageUrls;
    }

    setPackCards((current) => current.map((card) => {
      if (preserveExisting && card.imageUrl) return card;
      return { ...card, imageLoading: true, imageError: false };
    }));

    try {
      const { imageUrls, objectUrls } = await loadEncryptedPackImages(
        supabase,
        packOpenId,
        cards,
        {
          userId: imageCacheUserId,
          onImageReady: (index, imageUrl) => {
            const publishImage = () => {
              if (requestId !== packImageRequestIdRef.current) return;
              setPackCards((current) => current.map((card, currentIndex) => {
                if (currentIndex !== index) return card;
                if (preserveExisting && card.imageUrl) {
                  return { ...card, imageLoading: false, imageError: false };
                }
                return { ...card, imageUrl, imageLoading: false, imageError: false };
              }));
              if (index === 0) onFirstImageSettled();
            };

            // Decode only the first card before publishing it. The remaining
            // four continue progressively and never delay the first reveal.
            if (index === 0 && typeof Image !== "undefined") {
              const preload = new Image();
              preload.decoding = "async";
              preload.fetchPriority = "high";
              preload.src = imageUrl;
              if (typeof preload.decode === "function") {
                void preload.decode().catch(() => undefined).finally(publishImage);
                return;
              }
            }
            publishImage();
          },
          onImageError: (index, imageError) => {
            if (index === 0) onFirstImageSettled();
            console.warn("Illustrazione della carta non decifrabile:", imageError);
            if (requestId !== packImageRequestIdRef.current) return;
            setPackCards((current) => current.map((card, currentIndex) => {
              if (currentIndex !== index || card.imageUrl) return card;
              return { ...card, imageLoading: false, imageError: true };
            }));
          }
        }
      );
      if (requestId !== packImageRequestIdRef.current) return imageUrls;
      objectUrls.forEach((url) => packImageObjectUrlsRef.current.add(url));
      return imageUrls;
    } catch (error) {
      onFirstImageSettled();
      if (requestId === packImageRequestIdRef.current) {
        setPackCards((current) => current.map((card) =>
          card.imageUrl
            ? { ...card, imageLoading: false, imageError: false }
            : { ...card, imageLoading: false, imageError: true }
        ));
      }
      throw error;
    }
  }

  async function refreshPackCardImage(card) {
    if (!card?.storage_path || !supabase) return "";

    // The local admin-only rarity simulator is intentionally separate from
    // official pulls. Real pack images must be reopened through their receipt.
    if (!adminForcedPreview && !card.isAdminRarityPlaceholder) {
      const receiptId = packReceipt?.pack_open_id;
      if (!receiptId || packCards.length !== 5) return "";
      try {
        const q4Path = getGameImagePath(card.storage_path, "q4");
        await clearEncryptedCardImageUrl(q4Path);
        setPackCards((current) => current.map((item) =>
          String(item.id) === String(card.id)
            ? { ...item, imageUrl: "", imageLoading: true, imageError: false }
            : item
        ));
        const imageUrls = await loadPackCardImages(packCards, receiptId, { preserveExisting: true });
        const index = packCards.findIndex((item) => String(item.id) === String(card.id));
        return index >= 0 ? imageUrls[index] || "" : "";
      } catch (error) {
        console.warn("Nuovo sblocco dell'immagine cifrata non riuscito:", error);
        return "";
      }
    }

    const q4Path = getGameImagePath(card.storage_path, "q4");
    try {
      const urls = await getSignedImageUrls([q4Path], { forceRefreshPaths: [q4Path] });
      const freshUrl = urls[q4Path] || "";
      if (freshUrl) {
        setPackCards((current) => current.map((item) =>
          String(item.id) === String(card.id) ? { ...item, imageUrl: freshUrl } : item
        ));
        setFullCardImageUrls((current) => ({ ...current, [card.storage_path]: freshUrl }));
      }
      return freshUrl;
    } catch (error) {
      console.warn("Immagine Q4 dell'anteprima non disponibile:", error);
      return "";
    }
  }

  async function openCurrentCardFullscreen() {
    setShowCardFullscreen(true);
    if (!currentCard?.imageUrl && !currentCard?.imageLoading && !adminForcedPreview && packReceipt?.pack_open_id) {
      await refreshPackCardImage(currentCard);
    }
  }

  async function prepareOfficialPack({ deferReveal = false } = {}) {
    // One transactional RPC claims the first-opening story (when needed),
    // snapshots the album before granting cards, and opens the pack.
    const { data: result, error } = await supabase.rpc("open_collectible_pack_with_intro");
    if (error) throw error;
    if (result?.show_intro) return { showIntro: true };
    if (!Array.isArray(result?.cards)) {
      throw new Error("Il database non ha restituito le cinque carte della bustina.");
    }
    if (typeof result.pack_open_id !== "string" || !result.pack_open_id) {
      throw new Error("Il server non ha rilasciato la ricevuta crittografica delle cinque carte.");
    }
    const giftCreditWasUsed =
      Number(packStatus?.free_packs_remaining ?? 0) <= 0 &&
      Number(packStatus?.free_gift_packs_remaining ?? 0) > 0;
    const nextPackStatus = {
      ...result,
      free_gift_packs_remaining: Math.max(
        0,
        Number(packStatus?.free_gift_packs_remaining ?? 0) - (giftCreditWasUsed ? 1 : 0)
      )
    };
    const preparedCards = buildPackCards(result.cards, result.new_card_ids || []);
    setPackReceipt(result);
    setPackCards(preparedCards);
    // Resolve the handoff as soon as the first illustration is decoded (or has
    // failed). Keep the remaining four images progressive in the background.
    let resolveFirstImageSettled;
    const firstImageSettled = new Promise((resolve) => {
      resolveFirstImageSettled = resolve;
    });
    void loadPackCardImages(preparedCards, result.pack_open_id, {
      onFirstImageSettled: resolveFirstImageSettled
    }).catch((imageError) => {
      resolveFirstImageSettled();
      console.warn("Sblocco delle illustrazioni cifrate dello sbusto non riuscito:", imageError);
    });
    setPackStatus(nextPackStatus);
    packStatusLastLoadedAtRef.current = Date.now();
    packStatusLastResultRef.current = nextPackStatus;
    setPackCollectionUnlocked(true);
    onWalletUpdate?.(result.wallet_balance);
    setRevealed(0);
    // The physical tear has already completed before this function is called.
    // When the final foil release is still visible, its caller defers the reveal
    // until the 620 ms visual settle finishes, while the pack request runs now.
    if (!deferReveal) setOpeningStage("card");
    setShowOpening(true);
    requestPackFullscreen();
    return { showIntro: false, firstImageSettled };
  }

  function resetPackTearGesture() {
    clearPackEnergyTrail();
    if (tearRafRef.current) window.cancelAnimationFrame(tearRafRef.current);
    if (tearReturnTimerRef.current) window.clearTimeout(tearReturnTimerRef.current);
    tearReturnTimerRef.current = 0;
    tearRafRef.current = 0;
    pendingTearFrameRef.current = null;
    tearGestureRef.current = {
      candidate: false,
      active: false,
      pointerId: null,
      startX: 0,
      startY: 0,
      direction: 0,
      progress: 0,
      tracePoints: [],
      completed: false
    };
    const closedMasks = buildPackTearMasks({ startX: 0, endX: 0 });
    packBodyMaskRef.current?.setAttribute("d", toPackObjectBoundingBoxPath(closedMasks.body));
    packFlapMaskRef.current?.setAttribute("d", toPackObjectBoundingBoxPath(closedMasks.flap));
    packInteriorMaskRef.current?.setAttribute("d", toPackObjectBoundingBoxPath(closedMasks.interior));
    packTearEdgeRef.current?.setAttribute("d", closedMasks.edge);
    if (packGestureRef.current) {
      packGestureRef.current.style.setProperty("--tear-progress", "0");
      packGestureRef.current.style.setProperty("--tear-lift", "0px");
      packGestureRef.current.style.setProperty("--tear-fold", "0deg");
      packGestureRef.current.style.setProperty("--tear-tension", "0");
      packGestureRef.current.style.setProperty("--tear-flash", "0");
      packGestureRef.current.style.setProperty("--tear-rip-x", "0%");
      packGestureRef.current.style.setProperty("--tear-rip-y", "6%");
      packGestureRef.current.style.setProperty("--tear-pivot-x", "50%");
      packGestureRef.current.style.setProperty("--tear-pivot-y", "7%");
      packGestureRef.current.classList.remove("is-returning");
    }
    setIsTearDragging(false);
    setIsTearReturning(false);
    setTearHint("");
  }

  function applyPackTearFrame(frame) {
    const masks = buildPackTearMasks({
      startX: frame.startX,
      endX: frame.endX,
      startY: frame.startY,
      endY: frame.endY,
      points: frame.points,
      amplitude: 5 + frame.progress * 8
    });
    packBodyMaskRef.current?.setAttribute("d", toPackObjectBoundingBoxPath(masks.body));
    packFlapMaskRef.current?.setAttribute("d", toPackObjectBoundingBoxPath(masks.flap));
    packInteriorMaskRef.current?.setAttribute("d", toPackObjectBoundingBoxPath(masks.interior));
    packTearEdgeRef.current?.setAttribute("d", masks.edge);

    const pack = packGestureRef.current;
    if (!pack) return;
    pack.style.setProperty("--tear-progress", frame.progress.toFixed(4));
    pack.style.setProperty("--tear-lift", `${(-frame.progress * 24 - frame.tension * 3).toFixed(2)}px`);
    pack.style.setProperty("--tear-fold", `${(-frame.progress * 78 - frame.tension * 2).toFixed(2)}deg`);
    pack.style.setProperty("--tear-tension", frame.tension.toFixed(3));
    const pivotX = Number.isFinite(frame.pivotX) ? frame.pivotX : (frame.startX + frame.endX) / 2;
    const pivotY = Number.isFinite(frame.pivotY) ? frame.pivotY : (frame.startY + frame.endY) / 2;
    pack.style.setProperty("--tear-pivot-x", (pivotX / PACK_ART_WIDTH * 100).toFixed(2) + "%");
    pack.style.setProperty("--tear-pivot-y", (pivotY / PACK_ART_HEIGHT * 100).toFixed(2) + "%");
    const tearFlash = typeof frame.glow === "number"
      ? Math.max(0, Math.min(1, frame.glow))
      : Math.max(frame.progress * 0.9, frame.tension * 0.18);
    pack.style.setProperty("--tear-flash", tearFlash.toFixed(3));
    pack.style.setProperty("--tear-rip-x", `${(frame.endX / PACK_ART_WIDTH * 100).toFixed(2)}%`);
    pack.style.setProperty("--tear-rip-y", `${(frame.endY / PACK_ART_HEIGHT * 100).toFixed(2)}%`);
  }

  function renderPackEnergyTrail(timestamp = performance.now()) {
    packEnergyTrailRafRef.current = 0;
    const canvas = packEnergyTrailCanvasRef.current;
    const pack = packGestureRef.current;
    if (!canvas || !pack) return;

    const rect = pack.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const pixelRatio = Math.min(1.6, Math.max(1, window.devicePixelRatio || 1));
    const pixelWidth = Math.max(1, Math.round(rect.width * pixelRatio));
    const pixelHeight = Math.max(1, Math.round(rect.height * pixelRatio));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }

    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, pixelWidth, pixelHeight);
    context.setTransform(
      pixelWidth / PACK_ART_WIDTH,
      0,
      0,
      pixelHeight / PACK_ART_HEIGHT,
      0,
      0
    );

    const points = packEnergyTrailPointsRef.current;
    if (points.length === 1) {
      const point = points[0];
      const startGlow = context.createRadialGradient(point.x, point.y, 0, point.x, point.y, 52);
      startGlow.addColorStop(0, "rgba(255,255,255,.98)");
      startGlow.addColorStop(.18, "rgba(255,215,255,.84)");
      startGlow.addColorStop(.46, "rgba(218,128,255,.38)");
      startGlow.addColorStop(1, "rgba(178,111,255,0)");
      context.fillStyle = startGlow;
      context.beginPath();
      context.arc(point.x, point.y, 52, 0, Math.PI * 2);
      context.fill();
    } else if (points.length > 1) {
      context.save();
      context.globalCompositeOperation = "source-over";
      context.lineCap = "round";
      context.lineJoin = "round";
      context.beginPath();
      context.moveTo(points[0].x, points[0].y);
      for (let index = 1; index < points.length; index += 1) {
        context.lineTo(points[index].x, points[index].y);
      }

      // Wide magenta/lilac energy aura.
      context.shadowColor = "rgba(180, 77, 255, .92)";
      context.shadowBlur = 46;
      context.strokeStyle = "rgba(166, 83, 255, .58)";
      context.lineWidth = 48;
      context.stroke();

      // Hotter inner plasma band.
      context.shadowColor = "rgba(245, 100, 255, .96)";
      context.shadowBlur = 28;
      context.strokeStyle = "rgba(232, 112, 255, .9)";
      context.lineWidth = 27;
      context.stroke();

      // A luminous continuous core conceals the narrow opening itself.
      const first = points[0];
      const last = points[points.length - 1];
      const core = context.createLinearGradient(first.x, first.y, last.x, last.y);
      core.addColorStop(0, "rgba(245, 204, 255, .98)");
      core.addColorStop(.48, "rgba(255, 242, 255, 1)");
      core.addColorStop(1, "rgba(255, 255, 246, 1)");
      context.shadowColor = "rgba(255, 238, 255, 1)";
      context.shadowBlur = 16;
      context.strokeStyle = "rgba(255, 222, 255, .98)";
      context.lineWidth = 12;
      context.stroke();
      context.shadowBlur = 7;
      context.strokeStyle = core;
      context.lineWidth = 5.2;
      context.stroke();
      context.restore();
    }

    const liveParticles = [];
    context.save();
    context.globalCompositeOperation = "lighter";
    for (const particle of packEnergyParticlesRef.current) {
      const age = Math.max(0, timestamp - particle.bornAt);
      if (age >= particle.lifeMs) continue;
      liveParticles.push(particle);
      const ageSeconds = age / 1000;
      const fade = Math.pow(1 - age / particle.lifeMs, 1.35);
      const x = particle.x + particle.vx * ageSeconds;
      const y = particle.y + particle.vy * ageSeconds;
      const radius = particle.radius * (.62 + fade * .48);
      context.globalAlpha = fade;
      context.shadowColor = particle.color;
      context.shadowBlur = 18;
      context.fillStyle = particle.color;
      context.beginPath();
      context.arc(x, y, radius, 0, Math.PI * 2);
      context.fill();

      if (particle.radius > 4.1) {
        context.globalAlpha = fade * .82;
        context.strokeStyle = "rgba(255,255,255,.92)";
        context.lineWidth = 1.8;
        context.beginPath();
        context.moveTo(x - radius * 2.2, y);
        context.lineTo(x + radius * 2.2, y);
        context.moveTo(x, y - radius * 2.2);
        context.lineTo(x, y + radius * 2.2);
        context.stroke();
      }
    }
    context.restore();
    context.globalAlpha = 1;
    packEnergyParticlesRef.current = liveParticles;

    if (liveParticles.length && !packEnergyTrailRafRef.current) {
      packEnergyTrailRafRef.current = window.requestAnimationFrame(renderPackEnergyTrail);
    }
  }

  function schedulePackEnergyTrailFrame() {
    if (packEnergyTrailRafRef.current) return;
    packEnergyTrailRafRef.current = window.requestAnimationFrame(renderPackEnergyTrail);
  }

  function appendPackEnergyTrailSamples(samples) {
    const incoming = (Array.isArray(samples) ? samples : [samples]).filter(Boolean);
    const previousPoints = packEnergyTrailPointsRef.current;
    const points = appendPackEnergyTrailPoints(previousPoints, incoming);
    const particles = [];
    const bornAt = performance.now();
    let previous = previousPoints[previousPoints.length - 1];

    // Batch the pointer samples in one bounded copy while still emitting small
    // particle bursts for each actual segment between coalesced events.
    for (const current of incoming) {
      if (previous) {
        const burst = createPackEnergyParticles(previous, current, ++packEnergyParticleSeedRef.current);
        burst.forEach((particle) => particles.push({ ...particle, bornAt }));
      }
      previous = current;
    }

    packEnergyTrailPointsRef.current = points;
    if (particles.length) {
      packEnergyParticlesRef.current = [
        ...packEnergyParticlesRef.current,
        ...particles
      ].slice(-PACK_ENERGY_PARTICLE_LIMIT);
    }
    const canvas = packEnergyTrailCanvasRef.current;
    if (canvas) canvas.style.opacity = "1";
    schedulePackEnergyTrailFrame();
  }

  function completePackEnergyTrail(direction) {
    const points = packEnergyTrailPointsRef.current;
    if (!points.length) return;
    const first = points[0];
    const last = points[points.length - 1];
    const completedPath = direction < 0
      ? [
          { x: PACK_ART_EDGE_RIGHT, y: first.y },
          ...points,
          { x: PACK_ART_EDGE_LEFT, y: last.y }
        ]
      : [
          { x: PACK_ART_EDGE_LEFT, y: first.y },
          ...points,
          { x: PACK_ART_EDGE_RIGHT, y: last.y }
        ];
    packEnergyTrailPointsRef.current = [];
    appendPackEnergyTrailSamples(completedPath);
    const impact = createPackEnergyParticles(
      { x: last.x - 3, y: last.y - 2 },
      { x: last.x + 3, y: last.y + 2 },
      ++packEnergyParticleSeedRef.current
    );
    packEnergyParticlesRef.current = [
      ...packEnergyParticlesRef.current,
      ...impact.map((particle) => ({ ...particle, bornAt: performance.now() }))
    ].slice(-PACK_ENERGY_PARTICLE_LIMIT);
    schedulePackEnergyTrailFrame();
  }

  function clearPackEnergyTrail() {
    if (packEnergyTrailRafRef.current) {
      window.cancelAnimationFrame(packEnergyTrailRafRef.current);
      packEnergyTrailRafRef.current = 0;
    }
    packEnergyTrailPointsRef.current = [];
    packEnergyParticlesRef.current = [];
    const canvas = packEnergyTrailCanvasRef.current;
    if (canvas) {
      const context = canvas.getContext("2d");
      if (context) context.clearRect(0, 0, canvas.width, canvas.height);
      canvas.style.opacity = "1";
      canvas.style.transition = "none";
    }
  }

  function startPackOpening() {
    // Opening the fullscreen scene is local-only. No pack is drawn, charged,
    // or assigned until the user completes the physical tear or presses the
    // explicit "Apri pacchetto" alternative.
    if (packBusyRef.current || packBusy || showOpening) return;
    openingMethodRef.current = "finger";
    resetPackTearGesture();
    setOpeningError("");
    setPackReceipt(null);
    setAdminForcedPreview(false);
    setAdminMaryIntroPreview(false);
    setAdminPreviewNotice("");
    setRevealed(0);
    setOpeningStage("sealed");
    setShowOpening(true);
    requestPackFullscreen();
  }

  async function startPackOpeningWithButton() {
    if (openingStage !== "sealed" || packBusyRef.current || packBusy) return;

    openingMethodRef.current = "button";
    clearPackEnergyTrail();
    setOpeningError("");

    // Admin previews and replaying an already-opened pack stay local. The
    // latter must never claim or charge a second pack.
    const buttonOpeningMode = resolvePackButtonOpeningMode({
      adminForcedPreview,
      packOpenId: packReceipt?.pack_open_id
    });
    if (buttonOpeningMode !== "official") {
      if (soundEnabled) {
        const context = getAudioContext(audioContextRef);
        if (context) playTearSound(context);
      }
      setOpeningStage("tearing");
      return;
    }

    // Match the former button flow: prepare/claim the official pack first,
    // then play the automatic opening sequence without requiring pointer input.
    packBusyRef.current = true;
    setPackBusy(true);
    setOpeningStage("preparing");
    try {
      const result = await prepareOfficialPack({ deferReveal: true });
      if (result.showIntro) {
        setMaryIntroIndex(0);
        setOpeningStage("mary-intro");
        return;
      }

      if (soundEnabled) {
        const context = getAudioContext(audioContextRef);
        if (context) playTearSound(context);
      }
      setOpeningStage("tearing");
    } catch (error) {
      openingMethodRef.current = "finger";
      setOpeningStage("sealed");
      setOpeningError(error.message || "Non è stato possibile preparare la bustina. Riprova con il pulsante o trascinando il dito.");
      void loadPackStatus({ force: true });
    } finally {
      packBusyRef.current = false;
      setPackBusy(false);
    }
  }

  function finishPackTear() {
    openingMethodRef.current = "finger";
    const gesture = tearGestureRef.current;
    if (gesture.completed) return;
    gesture.active = false;
    gesture.candidate = false;
    gesture.pointerId = null;
    gesture.completed = true;
    gesture.progress = 1;
    if (tearRafRef.current) window.cancelAnimationFrame(tearRafRef.current);
    tearRafRef.current = 0;
    pendingTearFrameRef.current = null;
    // Carry the exact finger path through the final seal release. The untouched
    // side is extended smoothly to the foil edge rather than replacing the
    // player's trace with a new straight horizontal cut.
    const fingerTrace = Array.isArray(gesture.tracePoints) && gesture.tracePoints.length > 1
      ? gesture.tracePoints
      : null;
    const completeTrace = fingerTrace
      ? gesture.direction > 0
        ? [
            { x: PACK_ART_EDGE_LEFT, y: fingerTrace[0].y },
            ...fingerTrace,
            { x: PACK_ART_EDGE_RIGHT, y: fingerTrace[fingerTrace.length - 1].y }
          ]
        : [
            { x: PACK_ART_EDGE_LEFT, y: fingerTrace[fingerTrace.length - 1].y },
            ...[...fingerTrace].reverse(),
            { x: PACK_ART_EDGE_RIGHT, y: fingerTrace[0].y }
          ]
      : [
          { x: PACK_ART_EDGE_LEFT, y: gesture.seamY || 82 },
          { x: PACK_ART_EDGE_RIGHT, y: (gesture.seamY || 82) + 4 }
        ];
    applyPackTearFrame({
      startX: PACK_ART_EDGE_LEFT,
      endX: PACK_ART_EDGE_RIGHT,
      startY: completeTrace[0].y,
      endY: completeTrace[completeTrace.length - 1].y,
      points: completeTrace,
      progress: 1,
      tension: 0,
      glow: 1
    });
    setIsTearDragging(false);
    setTearHint("Strappo completato");
    if (soundEnabled) {
      const context = getAudioContext(audioContextRef);
      if (context) playTearSound(context);
    }
    completePackEnergyTrail(gesture.direction);
    setOpeningStage("tearing");
  }

  function advancePackTearAccessibly(event) {
    // Assistive-technology synthesized clicks have detail === 0. Pointer taps
    // are intentionally ignored so a tap can never consume/open a pack.
    if (event?.detail !== 0 || openingStage !== "sealed" ||
        packBusyRef.current || tearGestureRef.current.completed) return;
    event.preventDefault();
    const previous = tearGestureRef.current.progress || 0;
    const progress = Math.min(1, previous + 0.2);
    tearGestureRef.current = {
      ...tearGestureRef.current,
      candidate: false,
      active: false,
      pointerId: null,
      progress,
      completed: false,
      seamY: 82
    };
    appendPackEnergyTrailSamples([
      { x: PACK_ART_EDGE_LEFT, y: 82 },
      { x: PACK_ART_EDGE_LEFT + (PACK_ART_EDGE_RIGHT - PACK_ART_EDGE_LEFT) * progress, y: 85 }
    ]);
    applyPackTearFrame({
      startX: PACK_ART_EDGE_LEFT,
      endX: PACK_ART_EDGE_LEFT + (PACK_ART_EDGE_RIGHT - PACK_ART_EDGE_LEFT) * progress,
      startY: 82,
      endY: 85,
      progress,
      tension: progress < 0.2 ? 0.65 : 0
    });
    setTearHint("Apertura accessibile: " + Math.round(progress * 100) + "%");
    if (progress >= PACK_TEAR_COMPLETE_AT) finishPackTear();
  }

  function handlePackTearPointerDown(event) {
    if (openingStage !== "sealed" || packBusyRef.current || tearGestureRef.current.completed || isTearReturning) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const pack = packGestureRef.current;
    if (!pack) return;
    const rect = pack.getBoundingClientRect();
    const localX = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
    const localY = event.clientY - rect.top;
    if (!isPackTearGrabPoint(localY, rect.height)) return;
    clearPackEnergyTrail();

    // The local hit area reserves this contact for the pack gesture.
    // Page scrolling remains available everywhere outside the upper grab band.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is not available in a few embedded browsers.
    }
    // The first meaningful horizontal movement chooses the tear direction.
    // Players can begin anywhere across the upper half and swipe either way.
    const seamY = Math.max(82, 66 + Math.max(0, Math.min(1, localY / Math.max(1, rect.height))) * PACK_TEAR_TRACE_Y_RANGE);
    tearGestureRef.current = {
      candidate: true,
      active: false,
      pointerId: event.pointerId,
      startX: localX,
      startY: localY,
      direction: 0,
      seamY,
      progress: 0,
      lastX: localX,
      lastY: localY,
      completed: false
    };
    // Contact itself flexes the foil immediately; no tear or card draw occurs.
    const artX = localX / rect.width * PACK_ART_WIDTH;
    tearGestureRef.current.tracePoints = [{ x: artX, y: seamY }];
    applyPackTearFrame({
      startX: artX,
      endX: artX,
      startY: seamY,
      endY: seamY,
      progress: 0,
      tension: 1,
      glow: 0.18
    });
    setIsTearDragging(true);
    setTearHint("La plastica reagisce al contatto… trascina lateralmente");
  }

  function handlePackTearPointerMove(event) {
    const gesture = tearGestureRef.current;
    if ((!gesture.candidate && !gesture.active) || gesture.pointerId !== event.pointerId) return;
    const pack = packGestureRef.current;
    if (!pack) return;
    const rect = pack.getBoundingClientRect();
    const localX = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
    const localY = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
    const rawDx = event.clientX - (rect.left + gesture.startX);
    const rawDy = event.clientY - (rect.top + gesture.startY);

    if (!gesture.active) {
      const direction = getHorizontalTearDirection(rawDx, rawDy);
      if (!direction) {
        // Before the tear starts, the sealed foil still follows small movements
        // as a tension/fold response. A tap never crosses the tear threshold.
        const artX = gesture.startX / rect.width * PACK_ART_WIDTH;
        const seamY = gesture.seamY || 82;
        const verticalInfluence = rawDy / Math.max(1, rect.height) * PACK_TEAR_TRACE_Y_RANGE;
        const preTension = Math.max(0.18, 1 - Math.abs(rawDx) / 34);
        schedulePackTearFrame({
          startX: artX,
          endX: artX,
          startY: seamY,
          endY: Math.max(36, Math.min(340, seamY + verticalInfluence)),
          progress: 0,
          tension: preTension,
          glow: Math.min(0.34, 0.12 + preTension * 0.2)
        });
        // Ignore only a clearly vertical scroll-like movement; slight drift remains captured.
        if (Math.abs(rawDy) > rect.height * 0.16 && Math.abs(rawDy) > Math.abs(rawDx) * 1.25) {
          gesture.candidate = false;
          gesture.pointerId = null;
          returnPackTearToStart();
        }
        return;
      }
      gesture.direction = direction;
      gesture.active = true;
      const artStartX = gesture.startX / rect.width * PACK_ART_WIDTH;
      gesture.tracePoints = [{ x: artStartX, y: gesture.seamY || 82 }];
      appendPackEnergyTrailSamples([{ x: artStartX, y: gesture.seamY || 82 }]);
      setIsTearDragging(true);
      setTearHint("La pellicola è in tensione… continua a strappare");
      if (soundEnabled) getAudioContext(audioContextRef);
    }

    if (event.cancelable) event.preventDefault();
    const directedDx = rawDx * gesture.direction;
    const availableTravel = gesture.direction > 0
      ? rect.width - gesture.startX - 4
      : gesture.startX - 4;
    const progress = calculateTearProgress(directedDx, availableTravel);
    const artStartX = gesture.startX / rect.width * PACK_ART_WIDTH;
    const rawArtEndX = localX / rect.width * PACK_ART_WIDTH;
    const seamY = gesture.seamY || 82;
    const endY = Math.max(
      82,
      Math.min(340, seamY + rawDy / Math.max(1, rect.height) * PACK_TEAR_TRACE_Y_RANGE)
    );

    // Prefer coalesced pointer samples on Android/desktop so fast drags do not
    // leave gaps between input events. Keep samples in temporal order, including
    // a reversal, independently from the mask's monotonic cut profile.
    const coalescedSamples = typeof event.getCoalescedEvents === "function"
      ? event.getCoalescedEvents()
      : [];
    const pointerSamples = coalescedSamples.length ? [...coalescedSamples] : [];
    const lastSample = pointerSamples[pointerSamples.length - 1];
    if (!lastSample ||
        lastSample.clientX !== event.clientX ||
        lastSample.clientY !== event.clientY) {
      pointerSamples.push(event);
    }
    const energySamples = pointerSamples.map((sample) => ({
      x: (sample.clientX - rect.left) / Math.max(1, rect.width) * PACK_ART_WIDTH,
      y: Math.max(82, Math.min(340,
        seamY + (sample.clientY - (rect.top + gesture.startY)) /
          Math.max(1, rect.height) * PACK_TEAR_TRACE_Y_RANGE
      ))
    }));
    if (energySamples.length) appendPackEnergyTrailSamples(energySamples);

    const tension = Math.max(0, 1 - directedDx / 22);
    const tracePoints = Array.isArray(gesture.tracePoints) && gesture.tracePoints.length
      ? gesture.tracePoints
      : [{ x: artStartX, y: seamY }];

    // Keep the live edge anchored to the finger. If the user eases backward,
    // trim the no-longer-covered tail before recording the new endpoint.
    while (tracePoints.length > 1 && (
      (gesture.direction > 0 && tracePoints[tracePoints.length - 1].x > rawArtEndX) ||
      (gesture.direction < 0 && tracePoints[tracePoints.length - 1].x < rawArtEndX)
    )) {
      tracePoints.pop();
    }
    const lastPoint = tracePoints[tracePoints.length - 1];
    const endX = gesture.direction > 0
      ? Math.max(lastPoint.x, rawArtEndX)
      : Math.min(lastPoint.x, rawArtEndX);
    const nextPoint = { x: endX, y: endY };
    if (Math.hypot(nextPoint.x - lastPoint.x, nextPoint.y - lastPoint.y) >= 1.4) {
      tracePoints.push(nextPoint);
    } else {
      lastPoint.x = nextPoint.x;
      lastPoint.y = nextPoint.y;
    }
    if (tracePoints.length > 240) {
      const compressed = tracePoints.filter((point, index) => index === 0 || index === tracePoints.length - 1 || index % 2 === 0);
      gesture.tracePoints = compressed;
    } else {
      gesture.tracePoints = tracePoints;
    }
    const liveTrace = [...gesture.tracePoints];

    gesture.progress = progress;
    gesture.lastX = localX;
    gesture.lastY = localY;
    gesture.lastFrame = {
      startX: artStartX,
      endX,
      startY: liveTrace[0].y,
      endY,
      points: liveTrace,
      progress,
      tension,
      glow: Math.min(1, 0.62 + progress * 0.38)
    };
    schedulePackTearFrame(gesture.lastFrame);
    if (progress >= PACK_TEAR_COMPLETE_AT) finishPackTear();
  }

  function returnPackTearToStart() {
    const gesture = tearGestureRef.current;
    const lastFrame = gesture.lastFrame;
    const energyCanvas = packEnergyTrailCanvasRef.current;
    if (energyCanvas) {
      energyCanvas.style.transition = "opacity .24s cubic-bezier(.2,.75,.25,1)";
      energyCanvas.style.opacity = "0";
    }
    gesture.candidate = false;
    gesture.active = false;
    gesture.pointerId = null;
    setIsTearDragging(false);
    setIsTearReturning(true);
    setTearHint("");
    if (!lastFrame || gesture.progress <= 0) {
      if (tearRafRef.current) window.cancelAnimationFrame(tearRafRef.current);
      tearRafRef.current = 0;
      pendingTearFrameRef.current = null;
      // Let the tension folds and wrapper elasticity settle back over 240 ms.
      window.requestAnimationFrame(() => {
        packGestureRef.current?.style.setProperty("--tear-tension", "0");
      });
      tearReturnTimerRef.current = window.setTimeout(() => {
        tearReturnTimerRef.current = 0;
        resetPackTearGesture();
      }, 260);
      return;
    }

    if (tearRafRef.current) window.cancelAnimationFrame(tearRafRef.current);
    tearRafRef.current = 0;
    pendingTearFrameRef.current = null;
    const startedAt = performance.now();
    const duration = 240;
    const fromProgress = gesture.progress;
    const fromFrame = lastFrame;

    const returnFrame = (now) => {
      const ratio = Math.max(0, Math.min(1, (now - startedAt) / duration));
      const eased = 1 - Math.pow(1 - ratio, 3);
      const remaining = fromProgress * (1 - eased);
      const endX = fromFrame.startX + (fromFrame.endX - fromFrame.startX) * (remaining / Math.max(0.001, fromProgress));
      if (energyCanvas) energyCanvas.style.opacity = String(Math.max(0, 1 - eased));
      applyPackTearFrame({
        ...fromFrame,
        endX,
        endY: fromFrame.startY + (fromFrame.endY - fromFrame.startY) * (remaining / Math.max(0.001, fromProgress)),
        progress: remaining,
        tension: 0,
        points: Array.isArray(fromFrame.points)
          ? fromFrame.points.map((point, index) => ({
              x: fromFrame.points[0].x + (point.x - fromFrame.points[0].x) * (remaining / Math.max(0.001, fromProgress)),
              y: fromFrame.points[0].y + (point.y - fromFrame.points[0].y) * (remaining / Math.max(0.001, fromProgress))
            }))
          : undefined,
        glow: (fromFrame.glow || 0) * (remaining / Math.max(0.001, fromProgress))
      });
      if (ratio < 1) {
        tearRafRef.current = window.requestAnimationFrame(returnFrame);
      } else {
        tearRafRef.current = 0;
        resetPackTearGesture();
      }
    };
    tearRafRef.current = window.requestAnimationFrame(returnFrame);
  }

  function handlePackTearPointerUp(event) {
    const gesture = tearGestureRef.current;
    if ((!gesture.candidate && !gesture.active) || gesture.pointerId !== event.pointerId) return;
    if (event.cancelable) event.preventDefault();
    if (gesture.progress >= PACK_TEAR_COMPLETE_AT) finishPackTear();
    else returnPackTearToStart();
  }

  function handlePackTearPointerCancel(event) {
    const gesture = tearGestureRef.current;
    if ((!gesture.candidate && !gesture.active) ||
        (event?.pointerId != null && gesture.pointerId !== event.pointerId)) return;
    if (gesture.progress >= PACK_TEAR_COMPLETE_AT) finishPackTear();
    else returnPackTearToStart();
  }

  async function completePackAfterTear() {
    // Preserve the short physical settle while overlapping it with the existing
    // RPC and image authorization. This does not start until the tear is complete.
    const visualSettle = new Promise((resolve) => window.setTimeout(resolve, 980));
    if (adminForcedPreview) {
      await visualSettle;
      setOpeningStage("card");
      return;
    }
    if (packBusyRef.current || packBusy) return;
    packBusyRef.current = true;
    setOpeningError("");
    setPackBusy(true);
    try {
      const [result] = await Promise.all([
        prepareOfficialPack({ deferReveal: true }),
        visualSettle
      ]);
      if (result.firstImageSettled) {
        // Keep the intense light over the opened foil until the first card is
        // ready, but never block the reveal indefinitely on a slow connection.
        await Promise.race([
          result.firstImageSettled,
          new Promise((resolve) => window.setTimeout(resolve, 2200))
        ]);
      }
      if (result.showIntro) {
        setMaryIntroIndex(0);
        setOpeningStage("mary-intro");
      } else {
        setOpeningStage("card");
      }
    } catch (error) {
      setOpeningStage("sealed");
      resetPackTearGesture();
      setOpeningError(error.message || "Non è stato possibile preparare la bustina. Trascina di nuovo la saldatura per riprovare.");
      // Keep the existing server-side validation and refresh its displayed status.
      void loadPackStatus({ force: true });
    } finally {
      packBusyRef.current = false;
      setPackBusy(false);
    }
  }

  async function continueMaryIntro() {
    if (packBusyRef.current || packBusy) return;
    if (maryIntroIndex < MARY_HOLMES_DIALOGUE.length - 1) {
      setMaryIntroIndex((index) => index + 1);
      return;
    }

    if (adminMaryIntroPreview) {
      // End the local preview without opening a pack or marking the real intro as seen.
      closeOpening();
      return;
    }

    packBusyRef.current = true;
    setOpeningError("");
    setPackBusy(true);
    setOpeningStage("preparing");
    try {
      const result = await prepareOfficialPack();
      if (result.showIntro) {
        setMaryIntroIndex(0);
        setOpeningStage("mary-intro");
      }
    } catch (error) {
      setOpeningStage("mary-intro");
      setOpeningError(error.message || "Non è stato possibile preparare la bustina. Riprova.");
      void loadPackStatus({ force: true });
    } finally {
      packBusyRef.current = false;
      setPackBusy(false);
    }
  }

  function startAdminMaryIntroPreview() {
    // Admin-only local preview: it deliberately does not call the claim RPC,
    // open a pack, consume the daily free allowance, or write anything to the database.
    if (!packStatus?.is_admin || showOpening || cardsLoading || packBusy) return;

    setPackReceipt(null);
    setAdminForcedPreview(false);
    setAdminPreviewNotice("");
    setAdminMaryIntroPreview(true);
    setMaryIntroIndex(0);
    setOpeningError("");
    setOpeningStage("mary-intro");
    setShowOpening(true);
    requestPackFullscreen();
  }

  async function startAdminRarityPreview() {
    // This local-only simulator is visible to admins and never calls a draw RPC.
    if (!packStatus?.is_admin || showOpening || packBusy) return;

    const cardsWithImage = catalogCards.filter((card) => card.storage_path);
    if (!cardsWithImage.length) {
      setOpeningError("Carica almeno un'illustrazione nel catalogo per provare le animazioni.");
      return;
    }

    const rarity = RARITIES.find((item) => item.id === adminPreviewRarity);
    if (!rarity) return;

    try {
      const matchingCards = cardsWithImage.filter((card) => card.rarity_key === rarity.id);
      const pickRandom = (items) => items[Math.floor(Math.random() * items.length)];
      const featuredBase = pickRandom(matchingCards.length ? matchingCards : cardsWithImage);
      const otherBases = cardsWithImage
        .filter((card) => card.id !== featuredBase.id)
        .sort(() => Math.random() - 0.5)
        .slice(0, 4);
      const previewBases = [featuredBase, ...otherBases];
      while (previewBases.length < 5) previewBases.push(pickRandom(cardsWithImage));

      const gameImagePath = (path) => getGameImagePath(path, "q4");
      const gamePaths = [...new Set(previewBases.map((card) => gameImagePath(card.storage_path)).filter(Boolean))];
      const gameUrls = await getSignedImageUrls(gamePaths);
      const imageFor = (card) => gameUrls[gameImagePath(card.storage_path)] || "";
      const featuredImageUrl = imageFor(featuredBase);
      if (!featuredImageUrl) throw new Error("Non è stato possibile autorizzare l'anteprima delle carte.");

      const featuredCard = {
        ...featuredBase,
        id: `${featuredBase.id}-admin-preview-${rarity.id}`,
        rarity_key: rarity.id,
        rarity,
        isAdminRarityPlaceholder: matchingCards.length === 0,
        imageUrl: featuredImageUrl
      };

      const otherCards = previewBases.slice(1).map((card, index) => ({
        ...card,
        id: `${card.id}-admin-sample-${index}`,
        rarity: RARITIES.find((item) => item.id === card.rarity_key) || RARITIES[1],
        imageUrl: imageFor(card)
      }));

      const previewPack = [featuredCard, ...otherCards];
      if (previewPack.some((card) => !card.imageUrl)) throw new Error("Non è stato possibile autorizzare tutte le immagini dell'anteprima.");

      setPackCards(previewPack);
      setPackReceipt(null);
      setPackCollectionUnlocked(false);
      setAdminMaryIntroPreview(false);
      setAdminForcedPreview(true);
      setAdminPreviewNotice(
        matchingCards.length
          ? `Carta ${rarity.name} presente nel catalogo: anteprima non assegnata.`
          : `Nessuna carta ${rarity.name} caricata: la prima carta usa un'illustrazione segnaposto con effetto e audio ${rarity.name}.`
      );
      setOpeningError("");
      setRevealed(0);
      setOpeningStage("sealed");
      setShowOpening(true);

      try {
        const root = document.documentElement;
        if (!document.fullscreenElement && root.requestFullscreen) {
          const request = root.requestFullscreen({ navigationUI: "hide" });
          if (request && typeof request.catch === "function") request.catch(() => {});
        }
      } catch {
        // The fixed overlay remains available when native fullscreen is unavailable.
      }
    } catch (error) {
      setOpeningError(error.message || "Non è stato possibile caricare l'anteprima amministratore.");
    }
  }
  // The old tap-to-open action is replaced by pointer-driven seal tearing above.

  function toggleOpeningSound() {
    const nextEnabled = !soundEnabled;
    setSoundEnabled(nextEnabled);
    if (nextEnabled) getAudioContext(audioContextRef);
  }

  function skipOpening() {
    setRevealed(0);
    setOpeningStage("card");
  }

  function advanceCard() {
    setFlippedSpecialCardId(null);
    setShowCardFullscreen(false);
    if (revealed >= 4) {
      setOpeningStage("complete");
    } else {
      setRevealed((value) => value + 1);
    }
  }

  function restartOpening() {
    // Replay the same pack: reopening the reveal must not grant a second set of cards.
    setFlippedSpecialCardId(null);
    setShowCardFullscreen(false);
    setRevealed(0);
    resetPackTearGesture();
    setOpeningStage("sealed");
    setOpeningError("");
  }

  function closeOpening() {
    if (packBusyRef.current) return;
    resetPackTearGesture();
    releasePackImageUrls();
    setFlippedSpecialCardId(null);
    setShowCardFullscreen(false);
    setShowOpening(false);
    setAdminMaryIntroPreview(false);
    setOpeningStage("sealed");
    if (document.fullscreenElement && document.exitFullscreen) {
      const exit = document.exitFullscreen();
      if (exit && typeof exit.catch === "function") exit.catch(() => {});
    }
  }

  const isComplete = openingStage === "complete";
  const currentCard = packCards[revealed];
  const newPackCards = packCards.filter((card) => card.isNew);
  const newPackCardsCount = newPackCards.length;

  async function toggleCurrentSpecialFace() {
    if (currentCard?.rarity?.id !== "special" || !currentCard.storage_back_path) return;
    if (flippedSpecialCardId === currentCard.id) {
      setFlippedSpecialCardId(null);
      return;
    }

    let backImageUrl = currentCard.backImageUrl || "";
    if (!backImageUrl) {
      setPackCards(current => current.map(card =>
        card.id === currentCard.id ? { ...card, backImageLoading: true } : card
      ));
      try {
        backImageUrl = await getSignedImageUrl(currentCard.storage_back_path);
        if (backImageUrl) {
          setPackCards(current => current.map(card =>
            card.id === currentCard.id ? { ...card, backImageUrl, backImageLoading: false } : card
          ));
        }
      } catch (error) {
        console.warn("Retro Special non disponibile:", error?.message || error);
      } finally {
        setPackCards(current => current.map(card =>
          card.id === currentCard.id ? { ...card, backImageLoading: false } : card
        ));
      }
    }
    if (backImageUrl) setFlippedSpecialCardId(currentCard.id);
  }

  async function retryPackSpecialBackImage(card) {
    const path = card?.storage_back_path;
    if (!path || packBackRetryPathsRef.current.has(path)) return;
    packBackRetryPathsRef.current.add(path);
    try {
      const urls = await getSignedImageUrls([path], { forceRefreshPaths: [path] });
      const backImageUrl = urls?.[path] || "";
      if (!backImageUrl) throw new Error("URL condiviso del retro non restituito.");
      setPackCards(current => current.map(item =>
        item.id === card.id ? { ...item, backImageUrl, backImageLoading: false } : item
      ));
    } catch (error) {
      console.warn("Rinnovo URL retro Special non riuscito:", error?.message || error);
    }
  }

  function retryPackSpecialFrontImage(event, card) {
    if (event.currentTarget.dataset.ntRetry === "1") return;
    event.currentTarget.dataset.ntRetry = "1";
    setPackCards(current => current.map(item =>
      item.id === card.id ? { ...item, imageUrl: "", imageLoading: true, imageError: false } : item
    ));
    void refreshPackCardImage(card);
  }

  useEffect(() => {
    if (openingStage !== "card" || !currentCard || !soundEnabled) return;
    const context = audioContextRef.current;
    if (context) playRaritySound(context, currentCard.rarity.id);
  }, [openingStage, revealed, soundEnabled]);

  useEffect(() => {
    return () => {
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        audioContextRef.current.close().catch(() => {});
      }
    };
  }, []);

  const rarityCounts = RARITIES.map((rarity) => ({
    ...rarity,
    count: packCards.filter((card) => card.rarity.id === rarity.id).length
  }));
  const rarityDisplay = RARITIES.map((rarity) => ({
    ...rarity,
    displayedRate: rarity.rate,
    hasCards: rarity.id === "special" || catalogCards.some((card) => card.rarity_key === rarity.id)
  }));
  const numberedCardsWithImage=catalogCards.filter(card=>Number(card.public_number)>=1&&Number(card.public_number)<=90).length;
  const freePacksRemaining = Number(packStatus?.free_packs_remaining ?? 5);
  const freeGiftPacksRemaining = Number(packStatus?.free_gift_packs_remaining ?? 0);
  const hasGiftPackCredit = freeGiftPacksRemaining > 0;
  const freePackLimit = Number(packStatus?.free_pack_limit ?? 5);
  const lowAuraBonusActive = Boolean(packStatus?.low_balance_bonus_active);
  const packInflationActive = Boolean(packStatus?.inflation_active);
  const currentPackPrice = Number(packStatus?.current_price ?? 10);
  const walletBalance = Number(packStatus?.wallet_balance ?? 0);
  const lowBalancePaidPackLimit = Number(packStatus?.low_balance_paid_pack_limit ?? 12);
  const lowBalancePaidPacksRemaining = Number(packStatus?.low_balance_paid_packs_remaining ?? lowBalancePaidPackLimit);
  const cannotAffordPack = Boolean(
    packStatus &&
    freePacksRemaining <= 0 &&
    !hasGiftPackCredit &&
    walletBalance < currentPackPrice
  );

  return (
    <section className="dashboard-section collectible-page">
      <div className="section-title-row collectible-title-row">
        <div>
          <p className="section-kicker">LA COLLEZIONE DEI TOPOLONI</p>
          <h2>Before The K.O.</h2>
          <p className="section-hint">La prima espansione di carte collezionabili di NostraTopus.</p>
        </div>
        <span className="section-symbol collectible-title-symbol">✦</span>
      </div>

      <div className="collectible-hero">
        <div className="collectible-pack-frame">
          
          
          <div className="collectible-pack-glow" />
          <img className="collectible-pack-image" src={packImageUrl} alt="Busta della prima espansione Before The K.O. con Mary Holmes" />
        </div>
        <div className="collectible-hero-copy">
          <p className="collectible-overline">NOSTRATOPUS PRESENTA</p>
          <h3>Before <em>The</em> K.O.</h3>
          <p className="collectible-lead">Personaggi originali, atmosfere investigative e un tocco di follia. Una collezione da scoprire carta dopo carta.</p>
          <div className="collectible-pack-facts">
            <div><strong>5</strong><span>CARTE PER BUSTA</span></div>
            <div><strong>{catalogCards.length}</strong><span>CARTE CON IMMAGINE NEL TUO ALBUM</span></div>
            <div><strong>1–90</strong><span>NUMERI PER IL BINGO</span></div>
          </div>
          <div className="collectible-actions">
            <button type="button" className="primary collectible-open-button" onClick={startPackOpening} disabled={showOpening || packBusy || cannotAffordPack}>
              {packBusy
                ? "Preparo la bustina…"
                : freePacksRemaining > 0
                  ? `Apri gratis · ${freePacksRemaining} rimaste`
                  : hasGiftPackCredit
                    ? `Apri regalo · ${freeGiftPacksRemaining} rimaste`
                    : cannotAffordPack
                      ? "Aura insufficiente"
                      : `Apri per ${currentPackPrice} Aura`} <span aria-hidden="true">✦</span>
            </button>
            <span className="collectible-demo-note">
              {catalogCards.length} tue carte con immagine · catalogo numerato 1–90 + Forbidden #91 · Special fuori numerazione e non estraibili
            </span>
            <span className="collectible-demo-note">
              {freePacksRemaining > 0
                ? `PACCHETTI GRATUITI OGGI: ${freePacksRemaining} / ${freePackLimit}`
                : hasGiftPackCredit
                  ? `PACCHETTI REGALO DA APRIRE: ${freeGiftPacksRemaining}`
                  : `PREZZO ATTUALE: ${currentPackPrice} AURA`}
              {freePacksRemaining > 0 && hasGiftPackCredit
                ? ` · REGALI DISPONIBILI DOPO LE GRATUITE: ${freeGiftPacksRemaining}`
                : ""}
              {lowAuraBonusActive
                ? lowBalancePaidPacksRemaining > 0
                  ? ` · BUSTINE DA 1 AURA: ${lowBalancePaidPacksRemaining}/${lowBalancePaidPackLimit} RIMASTE OGGI`
                  : ` · SOGLIA DA 1 AURA ESAURITA · DALLA PROSSIMA BUSTINA: ${currentPackPrice} AURA`
                : ""}
              {packStatus?.recent_paid_packs_7d != null
                ? ` · ${packStatus.recent_paid_packs_7d} bustine pagate negli ultimi 7 giorni`
                : ""}
              {packInflationActive && packStatus?.current_price < packStatus?.max_price && packStatus?.paid_packs_to_next_inflation != null
                ? ` · ${packStatus.paid_packs_to_next_inflation} acquisti alla prossima salita`
                : ""}
            </span>
            {!cardsLoading && (
              <p className="collectible-catalog-message" role="status">
                SBUSTO UFFICIALE ATTIVO · {numberedCardsWithImage}/90 carte standard caricate. Ogni bustina assegna subito cinque carte all’album, anche con il catalogo incompleto.
              </p>
            )}
            {catalogError && <p className="collectible-catalog-message" role="alert">{catalogError}</p>}
            {openingError && <p className="collectible-catalog-message" role="alert">{openingError}</p>}
          </div>
          {packStatus?.is_admin && (
            <section className="collectible-admin-preview" aria-label="Banco prova amministratore">
              <div className="collectible-admin-preview-copy">
                <span className="collectible-admin-preview-kicker">SOLO AMMINISTRATORE</span>
                <h4>Banco prova delle rarità</h4>
                <p>Forza la prima carta di una bustina dimostrativa per controllare animazione e audio. Le altre quattro carte sono campioni del catalogo.</p>
              </div>
              <label className="collectible-admin-preview-field">
                <span>Rarità da provare</span>
                <select
                  value={adminPreviewRarity}
                  onChange={(event) => setAdminPreviewRarity(event.target.value)}
                  disabled={showOpening || cardsLoading || packBusy}
                >
                  {RARITIES.map((rarity) => (
                    <option key={rarity.id} value={rarity.id}>{rarity.name} · {rarity.rate}%</option>
                  ))}
                </select>
              </label>
              <div className="collectible-admin-preview-actions">
                <button
                  type="button"
                  className="collectible-admin-preview-button"
                  onClick={startAdminRarityPreview}
                  disabled={showOpening || cardsLoading || packBusy || catalogCards.length === 0}
                >
                  Prova questa animazione <span aria-hidden="true">✦</span>
                </button>
                <small>
                  {catalogCards.some((card) => card.rarity_key === adminPreviewRarity)
                    ? "È disponibile una carta reale di questa rarità."
                    : "Nessuna carta di questa rarità è ancora caricata: userò un'immagine segnaposto solo per l'anteprima."}
                </small>
              </div>
              <p className="collectible-admin-preview-safety">ANTEPRIMA LOCALE · NON CONSUMA BUSTINE GRATUITE · NON MODIFICA IL CATALOGO O L'ALBUM · NON CAMBIA I PULL RATE</p>
              <div className="collectible-admin-story-preview">
                <div>
                  <strong>Introduzione di Mary Holmes</strong>
                  <span>Rivedi i sei dialoghi quando vuoi, senza consumare il primo accesso reale.</span>
                </div>
                <button
                  type="button"
                  className="collectible-admin-story-button"
                  onClick={startAdminMaryIntroPreview}
                  disabled={showOpening || cardsLoading || packBusy}
                >
                  Prova la scena <span aria-hidden="true">→</span>
                </button>
              </div>
              <small className="collectible-admin-story-safety">SOLO ANTEPRIMA GRAFICA · NON SEGNA L'INTRODUZIONE COME GIÀ VISTA · NON ESTRAE CARTE · NON CONSUMA LE PROVE</small>
            </section>
          )}
          <div className="collectible-buy-status">
            <span className="collectible-lock">✦</span>
            <div>
              <strong>{freePackLimit} bustine gratuite ogni giorno · poi {currentPackPrice} Aura</strong>
              <p>{lowAuraBonusActive
                ? `Bonus per saldo inferiore a 60 Aura: hai 10 bustine gratuite al giorno e, finite quelle, le prime ${lowBalancePaidPackLimit} bustine aggiuntive costano 1 Aura ciascuna. Dalla tredicesima puoi continuare senza limiti: il prezzo parte da 5 Aura e aumenta del 5% ogni 100 acquisti pagati negli ultimi 7 giorni, fino a 50 Aura. Il contatore delle 12 bustine da 1 Aura si azzera a mezzanotte (ora italiana).`
                : walletBalance <= 90
                  ? `Con un saldo fino a 90 Aura (inclusi) hai 5 bustine gratuite al giorno e, finite quelle, paghi il prezzo base senza inflazione. Da 91 Aura torna il rincaro legato alla domanda degli ultimi 7 giorni. Se scendi sotto 60 Aura, si attiva il bonus da 10 bustine gratuite e le prime ${lowBalancePaidPackLimit} bustine aggiuntive da 1 Aura; dalla tredicesima il prezzo parte da 5 Aura e sale progressivamente fino a 50 Aura.`
                  : walletBalance >= 850
                    ? `Da 850 Aura in poi entra anche l'inflazione legata al saldo: il prezzo della bustina parte da almeno 80 Aura e cresce del 5% composto per ogni fascia completa di 50 Aura sopra la soglia. Gli eventuali modificatori temporanei JumanJi restano attivi.`
                    : `Con un saldo superiore a 90 Aura hai 5 bustine gratuite al giorno; finite quelle, si applica il prezzo influenzato dalla domanda degli ultimi 7 giorni, da 10 a 50 Aura. Scendendo a 90 Aura o meno, l'inflazione standard si sospende; sotto 60 Aura si attiva anche il bonus da 10 bustine gratuite e le prime ${lowBalancePaidPackLimit} bustine aggiuntive da 1 Aura, poi il prezzo dinamico parte da 5 Aura.`} Tutta l’Aura spesa confluisce nel montepremi del Bingo.</p>
            </div>
            <span className="collectible-coming-soon">SBUSTO UFFICIALE</span>
          </div>
        </div>
      </div>

      {showOpening && (
        <div className="collectible-fullscreen" role="dialog" aria-modal="true" aria-label="Anteprima dello sbusto Before The K.O.">
          <div className="collectible-fullscreen-atmosphere" aria-hidden="true" />
          <header className="collectible-fullscreen-topbar">
            <div className="collectible-fullscreen-brand">
              <strong>NOSTRATOPUS</strong>
              <span>{adminForcedPreview ? "ANTEPRIMA FORZATA ADMIN · NON È UN'ESTRAZIONE" : adminMaryIntroPreview ? "ANTEPRIMA MARY HOLMES · NESSUNO SBUSTO" : openingStage === "mary-intro" ? "IL SEGRETO DI MARY HOLMES · RAPPORTO RISERVATO" : "BEFORE THE K.O. · SBUSTO DAL CATALOGO"}</span>
            </div>
            <div className="collectible-fullscreen-controls">
              <button
                type="button"
                className={soundEnabled ? "collectible-sound-toggle is-on" : "collectible-sound-toggle"}
                onClick={toggleOpeningSound}
                aria-pressed={soundEnabled}
                aria-label={soundEnabled ? "Disattiva effetti audio" : "Attiva effetti audio"}
              >
                <span aria-hidden="true">{soundEnabled ? "♫" : "♪̸"}</span>
                {soundEnabled ? "AUDIO ON" : "AUDIO OFF"}
              </button>
              {!isComplete && openingStage === "card" && (
                <button type="button" className="collectible-skip-button" onClick={skipOpening}>Salta rivelazione <span>»</span></button>
              )}
              <button type="button" className="collectible-close-button" onClick={closeOpening} aria-label="Chiudi sbusto">×</button>
            </div>
          </header>

          <main className="collectible-fullscreen-main" aria-live="polite">
            <div className="collectible-fullscreen-heading">
              {openingStage === "mary-intro" ? (
                <>
                  <p>UN SEGRETO DA SVELARE</p>
                  <h2>Mary Holmes</h2>
                </>
              ) : (
                <>
                  <p>LA PRIMA ESPANSIONE</p>
                  <h2>Before <em>The</em> K.O.</h2>
                </>
              )}
            </div>

            {openingStage === "preparing" && (
              <div className="collectible-fullscreen-preparing" role="status" aria-live="polite">
                <div className="collectible-preparing-emblem" aria-hidden="true">✦</div>
                <p className="collectible-preparing-kicker">NOSTRATOPUS · BEFORE THE K.O.</p>
                <h3>Preparo la tua bustina…</h3>
                <p>
                  {openingSlow
                    ? "Il server sta ancora completando l’assegnazione delle cinque carte."
                    : "Sto registrando le cinque carte sul server. Le illustrazioni verranno caricate subito dopo, in background."}
                </p>
                <div className="collectible-preparing-progress" aria-hidden="true"><i /></div>
                <small>
                  {openingSlow
                    ? "La richiesta è ancora in corso: non premere di nuovo e non avviare un secondo sbusto."
                    : "L’apertura è in corso. Non toccare nuovamente il pulsante."}
                </small>
              </div>
            )}

            {openingStage === "mary-intro" && (
              <div className="collectible-mary-scene">
                <div className="collectible-mary-art-wrap">
                  <img src={maryHolmesImageUrl} alt="Mary Holmes, investigatrice di NostraTopus" />
                  <div className="collectible-mary-nameplate">
                    <strong>MARY HOLMES</strong>
                    <span>INVESTIGATRICE · CASO N. 91</span>
                  </div>
                </div>
                <section className="collectible-mary-dialogue" aria-label="Dialogo di Mary Holmes">
                  <div className="collectible-mary-dialogue-kicker">
                    <span>APPUNTO RISERVATO</span>
                    <strong>{String(maryIntroIndex + 1).padStart(2, "0")} / 06</strong>
                  </div>
                  <div
                    key={maryIntroIndex}
                    className={
                      maryIntroIndex === 2 || maryIntroIndex === 3
                        ? "collectible-mary-speech is-forbidden"
                        : "collectible-mary-speech"
                    }
                  >
                    <span className="collectible-mary-speaker">MARY HOLMES</span>
                    <p>{MARY_HOLMES_DIALOGUE[maryIntroIndex]}</p>
                  </div>
                  <div className="collectible-mary-progress" aria-label={`Dialogo ${maryIntroIndex + 1} di 6`}>
                    {MARY_HOLMES_DIALOGUE.map((_, index) => (
                      <span key={index} className={index <= maryIntroIndex ? "is-active" : ""} />
                    ))}
                  </div>
                  <button
                    type="button"
                    className="collectible-mary-continue"
                    onClick={continueMaryIntro}
                    disabled={packBusy}
                  >
                    {packBusy
                      ? "Preparo la bustina…"
                      : maryIntroIndex === MARY_HOLMES_DIALOGUE.length - 1
                        ? adminMaryIntroPreview
                          ? "Termina anteprima"
                          : openingError ? "Riprova l'apertura" : "Inizia lo sbusto"
                        : "Continua"}
                    <span aria-hidden="true">→</span>
                  </button>
                  {openingError && <p className="collectible-mary-error" role="alert">{openingError}</p>}
                  <small className="collectible-mary-confidential">LA 91ª CARTA NON DOVREBBE ESISTERE</small>
                </section>
              </div>
            )}

            {openingStage === "sealed" && (
              <div className="collectible-fullscreen-sealed">
                <div
                  ref={packGestureRef}
                  className={[
                    "collectible-fullscreen-pack",
                    "collectible-interactive-pack",
                    isTearDragging ? "is-dragging" : "",
                    isTearReturning ? "is-returning" : ""
                  ].filter(Boolean).join(" ")}
                  aria-label="Bustina Before The K.O. con fascia superiore interattiva da strappare"
                >
                  <div className="collectible-pack-aura" />
                  <svg className="collectible-pack-tear-defs" viewBox="0 0 900 1400" aria-hidden="true">
                    <defs>
                      <clipPath id="nt-pack-body-clip" clipPathUnits="objectBoundingBox">
                        <path
                          ref={packBodyMaskRef}
                          clipRule="evenodd"
                          fillRule="evenodd"
                          d={toPackObjectBoundingBoxPath(PACK_FULL_ART_CANVAS_PATH)}
                        />
                      </clipPath>
                      <clipPath id="nt-pack-flap-clip" clipPathUnits="objectBoundingBox">
                        <path ref={packFlapMaskRef} d="M0 0" />
                      </clipPath>
                      <clipPath id="nt-pack-interior-clip" clipPathUnits="objectBoundingBox">
                        <path ref={packInteriorMaskRef} d="M0 0" />
                      </clipPath>
                      <linearGradient id="nt-pack-torn-edge-gradient" x1="0" x2="1" y1="0" y2="0">
                        <stop offset="0" stopColor="#f4caff" />
                        <stop offset=".46" stopColor="#fff5ff" />
                        <stop offset="1" stopColor="#d78bff" />
                      </linearGradient>
                    </defs>
                  </svg>
                  <div className="collectible-pack-back" aria-hidden="true" />
                  <div className="collectible-pack-interior" aria-hidden="true" />
                  <img
                    className="collectible-pack-base"
                    src={packImageUrl}
                    alt="Pacchetto Base Before The K.O."
                    draggable="false"
                    decoding="async"
                    fetchPriority="high"
                  />
                  <div className="collectible-pack-flap" aria-hidden="true">
                    <div className="collectible-pack-flap-back" />
                    <img src={packImageUrl} alt="" draggable="false" decoding="async" />
                  </div>
                  <svg className="collectible-pack-tear-overlay" viewBox="0 0 900 1400" preserveAspectRatio="none" aria-hidden="true">
                    <path
                      ref={packTearEdgeRef}
                      d="M0 0"
                      fill="none"
                      stroke="url(#nt-pack-torn-edge-gradient)"
                      strokeWidth="5.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <canvas
                    ref={packEnergyTrailCanvasRef}
                    className="collectible-pack-energy-trail"
                    aria-hidden="true"
                  />
                  <div className="collectible-pack-tension-folds" aria-hidden="true">
                    <i /><i /><i /><i />
                  </div>
                  <div className="collectible-pack-rip-point" aria-hidden="true" />
                  <button
                    type="button"
                    className="collectible-pack-tear-zone"
                    aria-label="Tocca quasi ovunque sulla bustina, dalla metà superiore fino vicino al bordo inferiore, e trascina verso destra o sinistra per strappare. Con tastiera o lettore di schermo, premi Invio o Spazio ripetutamente per avanzare."
                    title="Puoi iniziare quasi ovunque sulla bustina e trascinare verso destra o sinistra"
                    onPointerDown={handlePackTearPointerDown}
                    onPointerMove={handlePackTearPointerMove}
                    onPointerUp={handlePackTearPointerUp}
                    onPointerCancel={handlePackTearPointerCancel}
                    onLostPointerCapture={handlePackTearPointerCancel}
                    onClick={advancePackTearAccessibly}
                    onContextMenu={(event) => event.preventDefault()}
                  />
                </div>
                <p className="collectible-fullscreen-prompt">
                  {adminForcedPreview
                    ? "Questa è una simulazione: strappa la saldatura per vedere l'anteprima."
                    : "La bustina è sigillata. Il contenuto aspetta solo te."}
                </p>
                <div className="collectible-pack-tear-instruction" aria-live="polite">
                  <span aria-hidden="true">←</span>
                  <strong>{tearHint || "Trascina con il dito per strappare, oppure usa il pulsante qui sotto"}</strong>
                  <span aria-hidden="true">→</span>
                </div>
                {openingError && <p className="collectible-pack-tear-error" role="alert">{openingError}</p>}
                <div className="collectible-sealed-actions">
                  <button
                    type="button"
                    className="collectible-tear-button"
                    onClick={startPackOpeningWithButton}
                    disabled={packBusy}
                  >
                    <span aria-hidden="true">✦</span>
                    {packBusy ? "Preparo la bustina…" : "Apri pacchetto"}
                  </button>
                  <small>Oppure trascina il dito sulla bustina per strappare manualmente.</small>
                </div>
                {adminForcedPreview && <small className="collectible-admin-preview-notice">{adminPreviewNotice}</small>}
                <small className="collectible-fullscreen-disclaimer">{adminForcedPreview ? "SIMULAZIONE AMMINISTRATORE · NESSUNA CARTA VIENE ESTRATTA O ASSEGNATA" : "SBUSTO UFFICIALE · L'ASSEGNAZIONE PARTE SOLO DOPO LO STRAPPO"}</small>
              </div>
            )}

            {openingStage === "tearing" && (
              <div className="collectible-fullscreen-tearing">
                <div className="collectible-tear-light" />
                <div className="collectible-torn-pack collectible-final-pack" aria-hidden="true">
                  <div className="collectible-final-pack-back" />
                  <div className="collectible-final-pack-light" aria-hidden="true" />
                  <div className="collectible-final-pack-card-fan" aria-hidden="true">
                    <span className="collectible-final-pack-card card-left" />
                    <span className="collectible-final-pack-card card-center" />
                    <span className="collectible-final-pack-card card-right" />
                  </div>
                  <img className="collectible-final-pack-front" src={packImageUrl} alt="" draggable="false" decoding="async" />
                  <div className="collectible-final-pack-side-fold left" />
                  <div className="collectible-final-pack-side-fold right" />
                  <div className="collectible-final-pack-flap-back" />
                  <div className="collectible-final-pack-flap"><img src={packImageUrl} alt="" draggable="false" decoding="async" /></div>
                  <div className="collectible-final-pack-edge" />
                </div>
                <div className="collectible-tear-shockwave" aria-hidden="true" />
                <div className="collectible-tear-particles" aria-hidden="true">✦　✧　✦</div>
                <div className="collectible-tear-shards" aria-hidden="true">
                  <i /><i /><i /><i /><i /><i /><i /><i />
                </div>
                <div className="collectible-tear-flare" aria-hidden="true" />
                <h3>Strappo completato</h3>
                <p>La saldatura si è aperta. La luce sta rivelando la prima carta…</p>
              </div>
            )}

            {openingStage === "card" && currentCard && (
              <div key={currentCard.id + "-reveal-" + revealed} className={"collectible-single-reveal rarity-" + currentCard.rarity.id}>
                <div className={"collectible-rarity-scene scene-" + currentCard.rarity.id} aria-hidden="true">
                  {currentCard.rarity.id === "non-dignitosa" && (
                    <div className="fx-paper-dust"><i /><i /><i /><i /><i /><i /><i /><i /></div>
                  )}
                  {currentCard.rarity.id === "dignitosa" && (
                    <>
                      <div className="fx-crystal-beams"><i /><i /><i /><i /><i /></div>
                      <div className="fx-crystal-shards"><i /><i /><i /><i /><i /><i /></div>
                      <div className="fx-crystal-sweep" />
                    </>
                  )}
                  {currentCard.rarity.id === "cmp" && (
                    <>
                      <div className="fx-glitch-scan"><i /><i /><i /><i /><i /><i /></div>
                      <div className="fx-electric-bolts"><i className="bolt-one" /><i className="bolt-two" /><i className="bolt-three" /></div>
                      <div className="fx-cmp-emblem">CMP</div>
                    </>
                  )}
                  {currentCard.rarity.id === "profetica" && (
                    <>
                      <div className="fx-prophetic-pillar" />
                      <div className="fx-prophetic-portal"><i /><i /><i /></div>
                      <div className="fx-prophetic-stars"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></div>
                      <div className="fx-prophecy-word">LA PROFEZIA SI È AVVERATA</div>
                    </>
                  )}
                  {currentCard.rarity.id === "indegna" && (
                    <div className="fx-indegna-scene">
                      <div className="fx-indegna-stamp">SCARTO</div>
                      <div className="fx-indegna-caption">MA CHE ROBA È QUESTA?</div>
                      <div className="fx-indegna-scratches"><i /><i /><i /><i /><i /></div>
                    </div>
                  )}
                  {currentCard.rarity.id === "omega" && (
                    <div className="fx-omega-scene">
                      <div className="fx-omega-eclipse" />
                      <div className="fx-omega-rings"><i /><i /><i /><i /></div>
                      <div className="fx-omega-rays"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></div>
                      <div className="fx-omega-particles"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></div>
                      <div className="fx-omega-title">È ARRIVATA OMEGA</div>
                      <div className="fx-omega-subtitle">L'EVENTO CHE NON DOVEVA ACCADERE</div>
                    </div>
                  )}
                  {currentCard.rarity.id==="forbidden"&&(
                    <div className="fx-forbidden-scene">
                      <div className="fx-forbidden-void"/>
                      <div className="fx-forbidden-rings"><i/><i/><i/><i/><i/><i/></div>
                      <div className="fx-forbidden-rift"><i/></div>
                      <div className="fx-forbidden-lightning"><i/><i/><i/><i/><i/><i/></div>
                      <div className="fx-forbidden-shards"><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/></div>
                      <div className="fx-forbidden-sigils"><i>◈</i><i>⟁</i><i>∞</i><i>⌘</i><i>✧</i><i>⛧</i></div>
                      <div className="fx-forbidden-title">FORBIDDEN</div>
                      <div className="fx-forbidden-subtitle">IL SIGILLO È STATO SPEZZATO</div>
                    </div>
                  )}
                </div>
                <div className="collectible-card-pack-origin" aria-hidden="true">
                  <div className="collectible-card-pack-cavity" />
                  <img src={packImageUrl} alt="" decoding="async" />
                  <div className="collectible-card-pack-mouth" />
                  <div className="collectible-card-pack-flap">
                    <img src={packImageUrl} alt="" decoding="async" />
                  </div>
                  <span className="collectible-card-pack-glint" />
                </div>
                <div className="collectible-single-progress">
                  <div>
                    <p>LA TUA PESCATA</p>
                    <h3>Carta {revealed + 1} <span>di 5</span></h3>
                  </div>
                  <span className="collectible-single-counter">{revealed + 1}/5</span>
                </div>

                {currentCard.isNew && !adminForcedPreview && (
                  <div className="collectible-new-card-banner" role="status">
                    <span aria-hidden="true">✦</span>
                    <strong>NUOVA CARTA!</strong>
                    <small>Prima copia aggiunta alla tua collezione</small>
                    <span aria-hidden="true">✦</span>
                  </div>
                )}
                <div className={"collectible-card-reveal-wrap rarity-" + currentCard.rarity.id} style={{ "--rarity-color": currentCard.rarity.color }}>
                  <div className="collectible-rarity-burst" aria-hidden="true">
                    <i className="burst-ring ring-one" />
                    <i className="burst-ring ring-two" />
                    <i className="burst-ray ray-one" />
                    <i className="burst-ray ray-two" />
                    <i className="burst-ray ray-three" />
                    <i className="burst-ray ray-four" />
                    <i className="burst-spark spark-one" />
                    <i className="burst-spark spark-two" />
                    <i className="burst-spark spark-three" />
                    <i className="burst-spark spark-four" />
                  </div>
                  <div className="collectible-rarity-announcement">
                    <span>{RARITY_REVEAL_LABELS[currentCard.rarity.id] || currentCard.rarity.name}</span>
                  </div>
                  <div className="collectible-card-emergence">
                    <article key={currentCard.id + "-" + revealed} className={"collectible-single-card has-art rarity-" + currentCard.rarity.id}>
                    {currentCard.imageUrl ? (
                      currentCard.rarity.id === "special" && currentCard.storage_back_path
                        ? <SpecialCardImage
                            frontUrl={currentCard.imageUrl}
                            backUrl={currentCard.backImageUrl}
                            flipped={flippedSpecialCardId === currentCard.id}
                            alt={currentCard.name}
                            onFrontError={(event) => retryPackSpecialFrontImage(event, currentCard)}
                            onBackError={() => void retryPackSpecialBackImage(currentCard)}
                          />
                        : <img
                            className="collectible-single-card-image"
                            src={currentCard.imageUrl}
                            decoding="async"
                            fetchPriority={revealed === 0 ? "high" : "auto"}
                            alt={currentCard.name + " · " + currentCard.rarity.name + (currentCard.isAdminRarityPlaceholder ? " · anteprima animazione" : " · " + cardEditionLabel(currentCard))}
                            onError={(event) => {
                              if (event.currentTarget.dataset.ntRetry === "1") return;
                              event.currentTarget.dataset.ntRetry = "1";
                              setPackCards((current) => current.map((card) =>
                                String(card.id) === String(currentCard.id)
                                  ? { ...card, imageUrl: "", imageLoading: true, imageError: false }
                                  : card
                              ));
                              void refreshPackCardImage(currentCard);
                            }}
                          />
                    ) : currentCard.imageLoading ? (
                      <div className="collectible-card-art-loading" role="status" aria-live="polite">
                        <span className="collectible-card-art-spinner" aria-hidden="true" />
                        <strong>{currentCard.name}</strong>
                        <small>Sto caricando l'illustrazione…</small>
                      </div>
                    ) : (
                      <div className="collectible-card-art-unavailable" role="status">
                        <span>✦</span>
                        <strong>{currentCard.name}</strong>
                        <small>Non siamo riusciti a caricarla. La carta resta nel tuo album.</small>
                        <button
                          type="button"
                          className="collectible-card-view-button"
                          onClick={() => void refreshPackCardImage(currentCard)}
                        >
                          Riprova immagine
                        </button>
                      </div>
                    )}
                    </article>
                  </div>
                </div>

                <div className="collectible-single-actions">
                  <button type="button" className="collectible-card-view-button" onClick={openCurrentCardFullscreen}>
                    <span aria-hidden="true">⛶</span> Visualizza a schermo intero
                  </button>
                  {currentCard.rarity.id === "special" && currentCard.storage_back_path && (
                    <button
                      type="button"
                      className="nt-special-card-flip-button"
                      onClick={() => void toggleCurrentSpecialFace()}
                      disabled={Boolean(currentCard.backImageLoading)}
                    >
                      {currentCard.backImageLoading ? "Carico retro…" : flippedSpecialCardId === currentCard.id ? "Mostra fronte" : "Mostra retro"}
                    </button>
                  )}
                  <button type="button" className="collectible-card-next-button" onClick={advanceCard}>
                    {revealed === 4 ? "Concludi lo sbusto" : "Prossima carta"} <span aria-hidden="true">➜</span>
                  </button>
                </div>
                <small className="collectible-single-disclaimer">
                  {adminForcedPreview
                    ? `ANTEPRIMA AMMINISTRATORE · ${adminPreviewNotice} NESSUNA ASSEGNAZIONE ALL'ALBUM.`
                    : packCollectionUnlocked
                      ? "CARTA ASSEGNATA ALL’ALBUM PERSONALE"
                      : "SBUSTO UFFICIALE · NESSUNA ASSEGNAZIONE NON PREVISTA"}
                </small>
              </div>
            )}

            {showCardFullscreen && openingStage === "card" && currentCard && (
              <div className="collectible-card-detail-fullscreen" role="dialog" aria-modal="true" aria-label="Carta dimostrativa a schermo intero">
                <div className="collectible-card-detail-backdrop" />
                <div className="collectible-card-detail-top">
                  <span>BEFORE THE K.O. · CARTA {revealed + 1}/5</span>
                  <div className="collectible-card-detail-top-actions">
                    {currentCard.isNew && !adminForcedPreview && <strong className="collectible-new-card-mini-badge">✦ NUOVA</strong>}
                    <button type="button" onClick={() => setShowCardFullscreen(false)} aria-label="Torna allo sbusto">×</button>
                  </div>
                </div>
                <article className={"collectible-single-card collectible-single-card-expanded has-art rarity-" + currentCard.rarity.id} style={{ "--rarity-color": currentCard.rarity.color }}>
                  {(fullCardImageUrls[currentCard.storage_path] || currentCard.imageUrl) ? (
                    currentCard.rarity.id === "special" && currentCard.storage_back_path
                      ? <SpecialCardImage
                          frontUrl={fullCardImageUrls[currentCard.storage_path] || currentCard.imageUrl}
                          backUrl={currentCard.backImageUrl}
                          flipped={flippedSpecialCardId === currentCard.id}
                          alt={currentCard.name}
                          onFrontError={(event) => retryPackSpecialFrontImage(event, currentCard)}
                          onBackError={() => void retryPackSpecialBackImage(currentCard)}
                        />
                      : <img
                          className="collectible-single-card-image"
                          src={fullCardImageUrls[currentCard.storage_path] || currentCard.imageUrl}
                          alt={currentCard.name + " · " + currentCard.rarity.name + " · " + cardEditionLabel(currentCard)}
                          onError={(event) => {
                            if (event.currentTarget.dataset.ntRetry === "1") return;
                            event.currentTarget.dataset.ntRetry = "1";
                            void refreshPackCardImage(currentCard);
                          }}
                        />
                  ) : currentCard.imageLoading ? (
                    <div className="collectible-card-art-loading" role="status" aria-live="polite">
                      <span className="collectible-card-art-spinner" aria-hidden="true" />
                      <strong>{currentCard.name}</strong>
                      <small>Sto caricando l'illustrazione…</small>
                    </div>
                  ) : (
                    <div className="collectible-card-art-unavailable" role="status">
                      <span>✦</span>
                      <strong>{currentCard.name}</strong>
                      <small>Non siamo riusciti a caricarla. La carta resta nella tua collezione.</small>
                      <button
                        type="button"
                        className="collectible-card-view-button"
                        onClick={() => void refreshPackCardImage(currentCard)}
                      >
                        Riprova immagine
                      </button>
                    </div>
                  )}
                </article>
                {currentCard.rarity.id === "special" && currentCard.storage_back_path && (
                  <button type="button" className="nt-special-card-flip-button" onClick={() => void toggleCurrentSpecialFace()} disabled={Boolean(currentCard.backImageLoading)}>
                    {currentCard.backImageLoading ? "Carico retro…" : flippedSpecialCardId === currentCard.id ? "Mostra fronte" : "Mostra retro"}
                  </button>
                )}
                <button type="button" className="collectible-card-detail-return" onClick={() => setShowCardFullscreen(false)}>
                  Torna allo sbusto
                </button>
              </div>
            )}

            {isComplete && (
              <div className="collectible-fullscreen-summary">
                <div className="collectible-fullscreen-summary-title"><span>✦</span><strong>Hai scoperto tutte e cinque le carte!</strong><span>✦</span></div>
                <div className="collectible-fullscreen-rarity-counts">
                  {rarityCounts.map((rarity) => (
                    <div key={rarity.id} style={{ "--rarity-color": rarity.color }}>
                      <span>{rarity.name}</span><strong>{rarity.count}</strong>
                    </div>
                  ))}
                </div>
                {!adminForcedPreview && packCollectionUnlocked && (
                  <div className={newPackCardsCount > 0 ? "collectible-new-cards-summary" : "collectible-no-new-cards-summary"}>
                    {newPackCardsCount > 0 ? (
                      <>
                        <strong>✦ {newPackCardsCount} {newPackCardsCount === 1 ? "NUOVA CARTA" : "NUOVE CARTE"} TROVATE!</strong>
                        <span>{newPackCards.map((card) => card.name).join(" · ")}</span>
                        <small>{newPackCardsCount === 1 ? "La prima copia è stata aggiunta al tuo album." : "Tutte le prime copie sono state aggiunte al tuo album."}</small>
                      </>
                    ) : (
                      <>
                        <strong>Questa volta niente carte nuove</strong>
                        <span>Hai trovato soltanto carte che erano già presenti nel tuo album.</span>
                      </>
                    )}
                  </div>
                )}
                <p>
                  {adminForcedPreview
                    ? "Anteprima amministratore: nessuna carta è stata assegnata all’album personale."
                    : packCollectionUnlocked
                      ? `Le cinque carte estratte sono state assegnate al tuo album personale.${packReceipt?.is_free ? " Questa bustina era gratuita." : ` ${packReceipt?.pack_cost ?? 0} Aura sono confluite nel montepremi del Bingo.`}`
                      : "Nessuna carta è stata assegnata all’album personale."}
                </p>
                <div className="collectible-fullscreen-summary-actions">
                  <button type="button" className="collectible-replay-button" onClick={restartOpening}>Rivedi lo sbusto</button>
                  <button type="button" className="collectible-finish-button" onClick={closeOpening}>Torna alla collezione</button>
                </div>
              </div>
            )}

          </main>
        </div>
      )}

      <section className="collectible-rarity-section">
        <div className="collectible-section-heading">
          <div><p className="section-kicker">RARITÀ E EDIZIONI SPECIALI</p><h3>Che carta hai trovato?</h3></div>
          <span className="collectible-section-index">01 / 03</span>
        </div>
        <p className="collectible-section-intro">
          Il Pacchetto Base contiene cinque carte. Le rarità indicate si applicano alle estrazioni delle singole carte; Special è un evento separato con probabilità dell’1,5% per bustina e può comparire al massimo una volta. Indegna ha il 47,5% per estrazione, ma può comparire al massimo una volta per pacchetto: dopo la prima Indegna, il suo peso residuo viene trasferito alla Non Dignitosa. Nessuna rarità è garantita.
        </p>
        <div className="collectible-rarity-grid">
          {rarityDisplay.map((rarity, index) => (
            <article className={"collectible-rarity-card rarity-" + rarity.id} key={rarity.id} style={{ "--rarity-color": rarity.color }}>
              <span className="collectible-rarity-index">0{index + 1}</span>
              <span className="collectible-rarity-glyph" aria-hidden="true">{["☠", "◇", "✧", "✷", "♛", "✦", "⛧", "✧"][index]}</span>
              <h4>{rarity.name}</h4>
              <strong className="collectible-rarity-rate">{rarity.displayedRate === null ? "—" : `${rarity.displayedRate.toLocaleString("it-IT", { maximumFractionDigits: 6 })}%`}</strong>
              <p>{rarity.description}</p>
              <span className="collectible-rarity-meter"><i style={{ width: Math.min(100, rarity.displayedRate || 0) + "%" }} /></span>
              <small>{rarity.hasCards ? "PULL RATE CONFIGURATO" : "IN ATTESA DI CARTE · IL PESO PASSA A UNA RARITÀ PIÙ COMUNE"}</small>
            </article>
          ))}
        </div>
        <div className="collectible-rules-strip">
          <div><strong>5 carte</strong><span>Tutte estratte con i pull rate</span></div>
          <div><strong>Zero</strong><span>Rarità garantite</span></div>
          <div><strong>Max 1</strong><span>Una sola Indegna per pacchetto</span></div>
          <div><strong>Doppioni</strong><span>Ammessi anche nella stessa busta</span></div>
        </div>
        <p className="collectible-rarity-clarifier">
          Per ogni carta estratta: 47,5% Indegna (al massimo una per bustina), 29,949995% Non Dignitosa, 16,625% Dignitosa, 4,375% CMP, 1,5% Profetica, 0,05% Omega e 0,000005% Forbidden. Separatamente, ogni bustina ha l’1,5% di probabilità di contenere una Special, con limite di una Special per pacchetto. Quando una Indegna è già uscita, il suo 47,5% viene trasferito alla Non Dignitosa nelle estrazioni restanti. Prima del ritrovamento, Forbidden equivale a circa una possibilità su 20.000.000 per carta, cioè circa una su 4.000.000 bustine da cinque carte.
          Esiste un solo esemplare globale: la prima estrazione ufficiale valida lo assegna a un giocatore e registra definitivamente il ritrovamento. Da quel momento la Forbidden viene esclusa da tutte le estrazioni successive. La quota Forbidden viene trasferita alla Non Dignitosa se la carta è già stata trovata o non ha ancora un'immagine caricata.
        </p>
      </section>

      <section className="collectible-bingo-section">
        <div className="collectible-section-heading">
          <div><p className="section-kicker">MONTEPREMI COMUNITARIO</p><h3>Ogni bustina alimenta il Bingo</h3></div>
          <span className="collectible-section-index">02 / 03</span>
        </div>
        <div className="collectible-bingo-layout">
          <div className="collectible-bingo-number">
            <span>IL MONTEPREMI</span><strong>+AURA</strong><small>Le bustine pagate alimentano il Bingo</small>
          </div>
          <div className="collectible-bingo-copy">
            <p>Ogni carta del catalogo avrà un numero identificativo fisso, da 1 a 90. Lo stesso personaggio conserverà sempre lo stesso numero per tutti i giocatori e per ogni sua copia.</p>
            <ul>
              <li>Le copie doppie aumentano il numero di esemplari posseduti, non i numeri distinti.</li>
              <li>Il Bingo usa i numeri da 1 a 90; Forbidden #91 resta fuori dall’estrazione.</li>
              <li>La collezione permetterà di verificare quali numeri sono in possesso di ciascun giocatore.</li>
            </ul>
            <p className="collectible-bingo-note">Il montepremi si accumula già con ogni bustina acquistata: viene conservato per la prossima estrazione e si aggiunge alla manche aperta, se presente.</p>
          </div>
        </div>
      </section>

      <section className="collectible-roadmap-section">
        <div className="collectible-section-heading">
          <div><p className="section-kicker">PRIMA DI APRIRE IL NEGOZIO</p><h3>La collezione prende forma</h3></div>
          <span className="collectible-section-index">03 / 03</span>
        </div>
        <div className="collectible-roadmap">
          <div className="collectible-roadmap-step complete"><span>✓</span><div><strong>Identità grafica della busta</strong><small>Before The K.O. · Mary Holmes · stile acquerellato</small></div></div>
          <div className="collectible-roadmap-step complete"><span>✓</span><div><strong>Regole del Pacchetto Base</strong><small>5 carte · pull rate · doppioni ammessi</small></div></div>
          <div className="collectible-roadmap-step pending"><span>03</span><div><strong>Caricamento delle 90 carte standard + Forbidden</strong><small>Illustrazioni, nomi, rarità e numeri del catalogo</small></div></div>
          <div className="collectible-roadmap-step complete"><span>✓</span><div><strong>Sbusto ufficiale e acquisti Aura</strong><small>5 bustine gratuite base · 10 se il saldo è sotto 60 Aura; dopo le gratuite, 12 bustine a 1 Aura sotto soglia, poi prezzo dinamico da 5 Aura</small></div></div>
          <div className="collectible-roadmap-step complete"><span>✓</span><div><strong>Catalogo personale</strong><small>90 posizioni Bingo + Forbidden #91 separata</small></div></div>
          <div className="collectible-roadmap-step complete"><span>✓</span><div><strong>Montepremi Bingo collegato</strong><small>Tutta l’Aura delle bustine acquistate confluisce nel montepremi o nel riporto</small></div></div>
        </div>
      </section>
    </section>
  );
}
