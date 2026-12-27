import {useEffect,useMemo,useRef,useState} from "react";
import {supabase} from "./lib/supabase";
import {getSignedImageUrl, getSignedImageUrls, refreshSignedImageUrl, getGameImagePath} from "./lib/storageImages";
import SpecialCardImage from "./SpecialCardImage";
import "./personal-card-catalog.css";
const TOTAL=90;
const LABEL={"non-dignitosa":"Non Dignitosa",dignitosa:"Dignitosa",cmp:"CMP",profetica:"Profetica",indegna:"Indegna",omega:"Omega",forbidden:"Forbidden",special:"Special"};
const REWARD={"non-dignitosa":2,dignitosa:5,cmp:25,profetica:100};
const numbered=(cards)=>(cards||[]).filter(c=>Number(c.public_number)>=1&&Number(c.public_number)<=90);
const img=(p,urls)=>p&&urls?.[p]?urls[p]:"";
const CARD_BACK_SRC="/personal-collection-card-back.svg";
const PERSONAL_CATALOG_SNAPSHOT_PREFIX = "nostratopus:personal-card-catalog:v2:";

function readPersonalCatalogSnapshot(userId) {
 try {
  const raw=window.localStorage.getItem(PERSONAL_CATALOG_SNAPSHOT_PREFIX+userId);
  if(!raw)return null;
  const snapshot=JSON.parse(raw);
  if(snapshot?.userId!==userId||!Array.isArray(snapshot.cards)||!Array.isArray(snapshot.copies)||!snapshot.reservedCounts||typeof snapshot.reservedCounts!=="object")return null;
  return snapshot;
 } catch { return null; }
}

function savePersonalCatalogSnapshot(userId,snapshot) {
 try {
  window.localStorage.setItem(PERSONAL_CATALOG_SNAPSHOT_PREFIX+userId,JSON.stringify({...snapshot,userId,savedAt:Date.now()}));
 } catch(error) {
  console.warn("Snapshot locale della collezione non salvato:",error?.message||error);
 }
}

export default function PersonalCardCatalog({onWalletUpdate}){
 const[cards,setCards]=useState([]),[copies,setCopies]=useState([]),[reservedCounts,setReservedCounts]=useState({}),[qty,setQty]=useState({}),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(""),[notice,setNotice]=useState(""),[viewerIndex,setViewerIndex]=useState(null),[imageUrls,setImageUrls]=useState({}),[viewerImageLoading,setViewerImageLoading]=useState(false),[viewerFlipped,setViewerFlipped]=useState(false),[flippedSpecialCards,setFlippedSpecialCards]=useState({});
 const touchStartX=useRef(null),retriedImagePaths=useRef(new Set()),retryingImagePaths=useRef(new Set()),activeSnapshotUserId=useRef(null),[catalogFilter,setCatalogFilter]=useState("all"),[rarityFilter,setRarityFilter]=useState("all");

 useEffect(()=>{
  if(!supabase)return undefined;
  const{data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
   const nextUserId=session?.user?.id||null;
   const previousUserId=activeSnapshotUserId.current;
   if((event==="SIGNED_OUT"||(previousUserId&&nextUserId&&previousUserId!==nextUserId))&&previousUserId){
    try{window.localStorage.removeItem(PERSONAL_CATALOG_SNAPSHOT_PREFIX+previousUserId);}catch{}
    activeSnapshotUserId.current=nextUserId;
   } else if(nextUserId) activeSnapshotUserId.current=nextUserId;
  });
  return()=>subscription.unsubscribe();
 },[]);

 async function load(){
  if(!supabase){setError("Connessione al catalogo non disponibile.");setLoading(false);return;}
  setLoading(true);setError("");
  try{
   // getSession reads the locally persisted auth session. Unlike getUser(), it
   // does not require a successful network round-trip just to identify the account.
   const{data:sessionData,error:sessionError}=await supabase.auth.getSession();
   if(sessionError)throw sessionError;
   const userId=sessionData?.session?.user?.id;
   if(!userId)throw new Error("Accedi per visualizzare il tuo album.");
   activeSnapshotUserId.current=userId;

   let allCards=[];
   let copiesData=[];
   let reservations={};
   let usedOfflineSnapshot=false;

   if(typeof navigator!=="undefined"&&navigator.onLine===false){
    const snapshot=readPersonalCatalogSnapshot(userId);
    if(!snapshot)throw new Error("Nessuna copia offline della collezione è ancora disponibile. Collegati a Internet una volta per salvarla su questo dispositivo.");
    allCards=snapshot.cards;
    copiesData=snapshot.copies;
    reservations=snapshot.reservedCounts;
    usedOfflineSnapshot=true;
    setNotice("Modalità offline · collezione locale aggiornata al "+new Date(snapshot.savedAt||Date.now()).toLocaleString("it-IT"));
   } else try{
    const[a,b,auctions,tradeListings,tradeOffers,outnumberedCatalog,specialBackPaths]=await Promise.all([
     supabase.rpc("get_personal_collectible_catalog"),
     supabase.from("user_collectible_cards").select("card_id,quantity").eq("user_id",userId),
     supabase.from("collectible_auctions").select("card_id").eq("seller_id",userId).eq("status","active"),
     supabase.from("collectible_trade_listings").select("card_id").eq("owner_id",userId).eq("status","active"),
     supabase.from("collectible_trade_offers").select("offered_card_id").eq("offerer_id",userId).eq("status","pending"),
     supabase.rpc("get_collectible_outnumbered_catalog"),
     supabase.rpc("get_owned_special_card_back_paths")
    ]);
    for(const result of [a,b,auctions,tradeListings,tradeOffers,outnumberedCatalog,specialBackPaths])if(result.error)throw result.error;

    const reserved=new Map();
    const addReservation=cardId=>reserved.set(cardId,(reserved.get(cardId)||0)+1);
    (auctions.data||[]).forEach(row=>addReservation(row.card_id));
    (tradeListings.data||[]).forEach(row=>addReservation(row.card_id));
    (tradeOffers.data||[]).forEach(row=>addReservation(row.offered_card_id));

    // The catalog RPCs expose only the metadata needed to complete the album.
    // All numbered cards reveal their number and rarity; names and image paths
    // are returned only for cards owned by the signed-in player.
    const specialBackById=new Map((specialBackPaths.data||[]).map(row=>[row.card_id,row.storage_back_path]));
    const cardsById=new Map((outnumberedCatalog.data||[]).map(card=>[card.id,{...card,storage_back_path:specialBackById.get(card.id)||null}]));
    (a.data||[]).forEach(card=>cardsById.set(card.id,card));
    allCards=[...cardsById.values()];
    copiesData=b.data||[];
    reservations=Object.fromEntries(reserved);

    // Keep only metadata and ownership locally; image bytes live separately in
    // the 220 MB account-partitioned CacheStorage managed by the service worker.
    savePersonalCatalogSnapshot(userId,{cards:allCards,copies:copiesData,reservedCounts:reservations});
    setNotice("");
   } catch(syncError){
    const snapshot=readPersonalCatalogSnapshot(userId);
    if(!snapshot)throw syncError;
    allCards=snapshot.cards;
    copiesData=snapshot.copies;
    reservations=snapshot.reservedCounts;
    usedOfflineSnapshot=true;
    setNotice("Modalità offline · collezione locale aggiornata al "+new Date(snapshot.savedAt||Date.now()).toLocaleString("it-IT"));
   }

   // Carichiamo soltanto metadati e possedimenti: nessun URL immagine viene richiesto all’apertura dell’album.
   retriedImagePaths.current.clear();
   retryingImagePaths.current.clear();
   setImageUrls({});
   setCards(allCards);
   setCopies(copiesData);
   setReservedCounts(reservations);
  }catch(e){setError(e.message||"Errore caricamento collezione.");}
  finally{setLoading(false);}
 }
 useEffect(()=>{load();},[]);
 async function retryImageUrl(path){
  if(!path||retryingImagePaths.current.has(path))return;
  if(retriedImagePaths.current.has(path)){
   setImageUrls(current=>{const next={...current};delete next[path];return next;});
   return;
  }
  retriedImagePaths.current.add(path);
  retryingImagePaths.current.add(path);
  try{
   const q4Path=getGameImagePath(path,"q4");
   const signedUrl=await refreshSignedImageUrl(q4Path);
   if(!signedUrl)throw new Error("URL Q4 firmato non disponibile.");
   setImageUrls(current=>({...current,[path]:signedUrl}));
  }catch(e){
   console.warn("Nuovo URL immagine non disponibile:",path,e?.message||e);
   setImageUrls(current=>{const next={...current};delete next[path];return next;});
  }finally{
   retryingImagePaths.current.delete(path);
  }
 }
 async function retrySpecialBackImageUrl(path){
  if(!path||retryingImagePaths.current.has(path))return;
  if(retriedImagePaths.current.has(path)){
   setImageUrls(current=>{const next={...current};delete next[path];return next;});
   return;
  }
  retriedImagePaths.current.add(path);
  retryingImagePaths.current.add(path);
  try{
   const signedUrl=await refreshSignedImageUrl(path);
   if(!signedUrl)throw new Error("URL condiviso del retro non disponibile.");
   setImageUrls(current=>({...current,[path]:signedUrl}));
  }catch(error){
   console.warn("Rinnovo URL retro Special non riuscito:",path,error?.message||error);
   setImageUrls(current=>{const next={...current};delete next[path];return next;});
  }finally{
   retryingImagePaths.current.delete(path);
  }
 }
 const nums=useMemo(()=>numbered(cards),[cards]),owned=useMemo(()=>new Map((copies||[]).map(x=>[x.card_id,Number(x.quantity)||0])),[copies]),byNum=useMemo(()=>new Map(nums.map(c=>[Number(c.public_number),c])),[nums]);
 const outnumberedCards=useMemo(()=>cards.filter(card=>card.public_number==null&&["profetica","omega"].includes(card.rarity_key)).slice().sort((a,b)=>a.rarity_key.localeCompare(b.rarity_key)||String(a.name||"").localeCompare(String(b.name||""))),[cards]);
 const viewerCards=useMemo(()=>cards.filter(c=>(owned.get(c.id)||0)>0).slice().sort((a,b)=>{const an=a.public_number==null?Number.MAX_SAFE_INTEGER:Number(a.public_number),bn=b.public_number==null?Number.MAX_SAFE_INTEGER:Number(b.public_number);return an-bn||String(a.name||"").localeCompare(String(b.name||""));}),[cards,owned]);
 const activeViewerCard=viewerIndex===null?null:viewerCards[viewerIndex]||null;

 // Mostra nella griglia le illustrazioni delle sole carte possedute. Per Q4 le
 // immagini arrivano dal pacchetto cifrato e vengono decifrate localmente.
 useEffect(()=>{
  const pathMap=new Map();
  cards.forEach(card=>{
   if((owned.get(card.id)||0)<=0||!card.storage_path)return;
   const requestPath=getGameImagePath(card.storage_path,"q4");
   if(requestPath)pathMap.set(requestPath,card.storage_path);
   if(card.rarity_key==="special"&&card.storage_back_path)pathMap.set(card.storage_back_path,card.storage_back_path);
  });
  const requestPaths=[...pathMap.keys()];
  if(!requestPaths.length)return undefined;
  let active=true;
  getSignedImageUrls(requestPaths).then(urls=>{
   if(!active)return;
   const catalogUrls={};
   pathMap.forEach((storagePath,requestPath)=>{
    if(urls?.[requestPath])catalogUrls[storagePath]=urls[requestPath];
   });
   if(Object.keys(catalogUrls).length)setImageUrls(current=>({...current,...catalogUrls}));
  }).catch(error=>{
   console.warn("Caricamento delle illustrazioni del catalogo non riuscito:",error?.message||error);
  });
  return()=>{active=false;};
 },[cards,owned]);

 useEffect(()=>{
  if(viewerIndex===null||!activeViewerCard?.storage_path){setViewerImageLoading(false);return undefined;}
  const showingBack=activeViewerCard.rarity_key==="special"&&viewerFlipped&&Boolean(activeViewerCard.storage_back_path);
  const imagePath=showingBack?activeViewerCard.storage_back_path:activeViewerCard.storage_path;
  if(imageUrls[imagePath]){setViewerImageLoading(false);return undefined;}
  let active=true;
  setViewerImageLoading(true);
  const loadActiveImage=async()=>{
   try{
    const requestPath=showingBack?imagePath:getGameImagePath(imagePath,"q4");
    const signedUrl=await getSignedImageUrl(requestPath);
    if(active&&signedUrl)setImageUrls(current=>({...current,[imagePath]:signedUrl}));
   }catch(error){
    console.warn(showingBack?"Caricamento retro Special non riuscito:":"Caricamento immagine Q4 della carta non riuscito:",error?.message||error);
   }finally{
    if(active)setViewerImageLoading(false);
   }
  };
  loadActiveImage();
  return()=>{active=false;};
 },[viewerIndex,activeViewerCard?.storage_path,activeViewerCard?.storage_back_path,viewerFlipped,imageUrls]);

 useEffect(()=>{if(viewerIndex===null)return;const oldOverflow=document.body.style.overflow;document.body.style.overflow="hidden";const handleKeyDown=event=>{if(event.key==="Escape")setViewerIndex(null);else if(event.key==="ArrowRight"){setViewerFlipped(false);setViewerIndex(current=>current===null?null:(current+1)%viewerCards.length);}else if(event.key==="ArrowLeft"){setViewerFlipped(false);setViewerIndex(current=>current===null?null:(current-1+viewerCards.length)%viewerCards.length);}};window.addEventListener("keydown",handleKeyDown);return()=>{document.body.style.overflow=oldOverflow;window.removeEventListener("keydown",handleKeyDown);};},[viewerIndex,viewerCards.length]);
 const slots=Array.from({length:TOTAL},(_,i)=>{const n=i+1,c=byNum.get(n)||null,q=c?owned.get(c.id)||0:0;return{n,c,q,status:q>0?"owned":"missing"};});
 const missingNumberSummary=slots.filter(({status})=>status==="missing").map(({n})=>String(n).padStart(2,"0")).join(" · ");
 const visibleSlots=slots.filter(({status,c})=>(catalogFilter==="all"||(catalogFilter==="owned"&&status==="owned")||(catalogFilter==="missing"&&status==="missing"))&&(rarityFilter==="all"||c?.rarity_key===rarityFilter));
 const ownedCount=nums.filter(c=>(owned.get(c.id)||0)>0).length,totalCopies=copies.reduce((s,x)=>s+(Number(x.quantity)||0),0);
 const ownedOutnumberedCount=outnumberedCards.filter(card=>(owned.get(card.id)||0)>0).length;
 const catalogTotal=TOTAL+outnumberedCards.length;
 const catalogOwnedTotal=ownedCount+ownedOutnumberedCount;
 const catalogMissingTotal=catalogTotal-catalogOwnedTotal;
 const ownedCardsWithImage=cards.filter(c=>(owned.get(c.id)||0)>0&&Boolean(c.storage_path)).length;
 const burnable=cards.filter(c=>REWARD[c.rarity_key]).map(c=>({...c,dups:Math.max(0,(owned.get(c.id)||0)-1-(Number(reservedCounts[c.id])||0)),reserved:Number(reservedCounts[c.id])||0,reward:REWARD[c.rarity_key]})).filter(c=>c.dups>0);
 const burnGroups=["non-dignitosa","dignitosa","cmp","profetica"].map(rarity=>({rarity,label:LABEL[rarity],cards:burnable.filter(c=>c.rarity_key===rarity)})).filter(group=>group.cards.length>0);
 const indegnaSpecials=cards.filter(c=>c.rarity_key==="indegna"&&c.public_number==null);
 const specialCards=cards.filter(c=>c.rarity_key==="special"&&c.public_number==null);
 const forbidden=cards.find(c=>c.rarity_key==="forbidden"&&Number(c.public_number)===91)||null;
 const forbiddenOwned=forbidden?(owned.get(forbidden.id)||0):0;
 const rarityCounts=useMemo(()=>{const counts={};cards.forEach(card=>{if((owned.get(card.id)||0)>0)counts[card.rarity_key]=(counts[card.rarity_key]||0)+1;});return counts;},[cards,owned]);
 const matchesCatalogFilter=card=>catalogFilter==="all"||(catalogFilter==="owned"&&(owned.get(card.id)||0)>0)||(catalogFilter==="missing"&&(owned.get(card.id)||0)===0);
 const visibleIndegnaSpecials=indegnaSpecials.filter(matchesCatalogFilter);
 const visibleSpecialCards=specialCards.filter(matchesCatalogFilter);
 const visibleForbidden=catalogFilter==="all"||(catalogFilter==="owned"&&forbiddenOwned>0)||(catalogFilter==="missing"&&forbiddenOwned===0);
 const visibleOutnumberedCards=outnumberedCards.filter(card=>(rarityFilter==="all"||card.rarity_key===rarityFilter)&&matchesCatalogFilter(card));
 function openViewer(cardId){const index=viewerCards.findIndex(card=>card.id===cardId);if(index>=0){setViewerFlipped(false);setViewerIndex(index);}}
 function moveViewer(direction){setViewerFlipped(false);setViewerIndex(current=>current===null?null:(current+direction+viewerCards.length)%viewerCards.length);}
 async function toggleSpecialGridFace(card){
  const isFlipped=Boolean(flippedSpecialCards[card.id]);
  if(isFlipped){setFlippedSpecialCards(current=>({...current,[card.id]:false}));return;}
  let backUrl=img(card.storage_back_path,imageUrls);
  if(!backUrl&&card.storage_back_path){
   try{backUrl=await getSignedImageUrl(card.storage_back_path);if(backUrl)setImageUrls(current=>({...current,[card.storage_back_path]:backUrl}));}
   catch(error){console.warn("Caricamento retro Special non riuscito:",error?.message||error);}
  }
  if(backUrl)setFlippedSpecialCards(current=>({...current,[card.id]:true}));
 }
 function handleViewerTouchStart(event){touchStartX.current=event.changedTouches?.[0]?.screenX??null;}
 function handleViewerTouchEnd(event){const start=touchStartX.current,end=event.changedTouches?.[0]?.screenX;touchStartX.current=null;if(start===null||end===undefined)return;const delta=end-start;if(Math.abs(delta)>45)moveViewer(delta<0?1:-1);}
 async function burn(c){const n=Number(qty[c.id]??c.dups);if(busy)return;if(!supabase){setError("Connessione al catalogo non disponibile.");return;}if(!Number.isInteger(n)||n<1||n>c.dups){setError("Quantità doppioni non valida.");return;}setBusy(true);setError("");setNotice("");try{const{data,error:e}=await supabase.rpc("burn_collectible_duplicates",{p_card_id:c.id,p_quantity:n});if(e)throw e;if(!data||data.card_id!==c.id||!Number.isInteger(Number(data.remaining_quantity))||!Number.isFinite(Number(data.aura_earned)))throw new Error("Il server non ha confermato la conversione. Aggiorna il catalogo prima di riprovare.");await load();await onWalletUpdate?.();setNotice(`Convertiti ${n} doppion${n===1?"e":"i"} di ${c.name}: +${data.aura_earned} Punti Aura. Saldo e collezione aggiornati.`);}catch(e){const message=e?.message||e?.details||"Conversione non riuscita. Riprova.";if(message.includes("doppioni non impegnati")){await load();setError("Una o più copie sono state nel frattempo riservate in un’asta o in uno scambio. L’album è stato aggiornato: puoi bruciare soltanto i doppioni ancora liberi.");}else{setError(message);}}finally{setBusy(false);}}
 return <section className="dashboard-section personal-card-catalog">
 <div className="section-title-row personal-card-catalog-heading"><div><p className="section-kicker">BEFORE THE K.O. · ALBUM PERSONALE</p><h2>Il mio catalogo</h2><p className="section-hint">Le 90 posizioni numerate e le carte outnumbered hanno sezioni separate. Le carte possedute sono mostrate direttamente nell’album; apri una carta per visualizzarla a schermo intero.</p></div><button className="personal-catalog-refresh" onClick={load} disabled={loading||busy}>{loading?"Aggiornamento…":"Aggiorna catalogo"}</button></div>
 <div className="personal-catalog-progress"><div className="personal-catalog-progress-copy"><div><small>AVANZAMENTO ALBUM</small><strong>{ownedCount} <em>/ {TOTAL}</em></strong></div><span>{Math.round(TOTAL?ownedCount/TOTAL*100:0)}%</span></div><div className="personal-catalog-progress-track"><span style={{width:(TOTAL?ownedCount/TOTAL*100:0)+"%"}}/></div><div className="personal-catalog-quick-stats"><span><strong>{Math.max(0,TOTAL-ownedCount)}</strong><small>mancanti su 90</small></span><span><strong>{totalCopies}</strong><small>copie totali</small></span><span><strong>{ownedCardsWithImage}</strong><small>carte possedute con immagine</small></span></div><div className="personal-catalog-missing-numbers" aria-live="polite"><strong>Numeri mancanti</strong><span>{missingNumberSummary||"Collezione completa"}</span></div><small className="personal-catalog-protection-note">Indegna, Omega, Forbidden e Special sono protette dalla conversione in Aura.</small></div>
 {error&&<div className="personal-catalog-error" role="alert">{error}</div>}{notice&&<div className="personal-catalog-success" role="status">{notice}</div>}
 {loading?<div className="loading-panel">Caricamento album…</div>:<>
 <div className="personal-catalog-gallery-heading"><div><p className="section-kicker">LA TUA RACCOLTA</p><h3>Le carte</h3></div><span>{rarityFilter!=="all"?`${LABEL[rarityFilter]} · ${visibleSlots.length+visibleOutnumberedCards.length} ${catalogFilter==="owned"?"possedute":catalogFilter==="missing"?"mancanti":"carte"}`:catalogFilter==="owned"?`${catalogOwnedTotal} possedute`:catalogFilter==="missing"?`${catalogMissingTotal} da trovare`:`${catalogTotal} carte catalogate`}</span><button type="button" className="personal-catalog-view-all" onClick={()=>setViewerIndex(0)} disabled={viewerCards.length===0}>Visualizza carte possedute</button></div>
 <div className="personal-catalog-filters" role="group" aria-label="Filtra per stato"><button type="button" className={catalogFilter==="all"?"active":""} aria-pressed={catalogFilter==="all"} onClick={()=>setCatalogFilter("all")}>Tutte <span>{catalogTotal}</span></button><button type="button" className={catalogFilter==="owned"?"active":""} aria-pressed={catalogFilter==="owned"} onClick={()=>setCatalogFilter("owned")}>Possedute <span>{catalogOwnedTotal}</span></button><button type="button" className={catalogFilter==="missing"?"active":""} aria-pressed={catalogFilter==="missing"} onClick={()=>setCatalogFilter("missing")}>Mancanti <span>{catalogMissingTotal}</span></button></div>
 <div className="personal-catalog-filters personal-catalog-rarity-filters" role="group" aria-label="Filtra per rarità"><button type="button" className={rarityFilter==="all"?"active":""} aria-pressed={rarityFilter==="all"} onClick={()=>setRarityFilter("all")}>Tutte le rarità <span>{Object.values(rarityCounts).reduce((sum,count)=>sum+count,0)}</span></button>{["indegna","non-dignitosa","dignitosa","cmp","profetica","omega","forbidden","special"].map(rarity=><button type="button" key={rarity} className={rarityFilter===rarity?"active":""} aria-pressed={rarityFilter===rarity} onClick={()=>setRarityFilter(rarity)}>{LABEL[rarity]} <span>{rarityCounts[rarity]||0}</span></button>)}</div>
 {visibleSlots.length>0?<div className="personal-catalog-grid">{visibleSlots.map(({n,c,q,status})=><article key={n} className={`personal-catalog-card-slot ${status} ${c?"rarity-"+c.rarity_key:""}`}><div className="personal-catalog-art">{c&&status==="owned"?(img(c.storage_path,imageUrls)?<img src={img(c.storage_path,imageUrls)} alt={c.name||`Carta ${String(n).padStart(2,"0")}`} className="personal-catalog-card-face" loading="lazy" decoding="async"/>:<img src={CARD_BACK_SRC} alt={`Dorso carta ${String(n).padStart(2,"0")}`} className="personal-catalog-card-back" loading="lazy" decoding="async"/>):<div className="personal-catalog-empty-art"><span>{c?"✧":"＋"}</span></div>}{c&&q>0&&<button type="button" className="personal-catalog-view-trigger" aria-label={`Apri ${c.name} a schermo intero`} onClick={()=>openViewer(c.id)}><span aria-hidden="true">⤢</span></button>}{c&&q>0&&<span className="personal-catalog-copy-count">×{q}</span>}<span className="personal-catalog-number">{String(n).padStart(2,"0")}</span></div><div className="personal-catalog-card-info"><strong>{!c?"Carta non scoperta":status==="owned"?c.name:"Carta non scoperta"}</strong>{c&&<small className={`personal-catalog-rarity rarity-${c.rarity_key}`}>{LABEL[c.rarity_key]}</small>}<span className={`personal-catalog-state state-${status}`}>{status==="owned"?"NELLA TUA COLLEZIONE":status==="missing"?"DA TROVARE":"DA CARICARE"}</span></div></article>)}</div>:<p className="personal-catalog-empty-filter">Nessuna carta numerata per questa rarità; eventuali carte fuori numerazione compaiono qui sotto.</p>}
 {(rarityFilter==="all"||rarityFilter==="profetica"||rarityFilter==="omega")&&visibleOutnumberedCards.length>0&&<section className="personal-catalog-specials personal-catalog-outnumbered"><p className="section-kicker">EDIZIONI FUORI NUMERAZIONE</p><h3>Carte outnumbered</h3><p className="personal-catalog-outnumbered-note">Queste carte non occupano una delle 90 posizioni numerate. Le Profetiche hanno una tiratura globale massima di sei copie per carta; le Omega non hanno un limite di copie.</p><div className="personal-catalog-grid personal-catalog-outnumbered-grid">{visibleOutnumberedCards.map(card=>{const quantity=owned.get(card.id)||0;const state=quantity>0?"owned":"missing";return <article className={`personal-catalog-card-slot ${state} rarity-${card.rarity_key}`} key={card.id}><div className="personal-catalog-art">{quantity>0?(img(card.storage_path,imageUrls)?<img src={img(card.storage_path,imageUrls)} alt={card.name} className="personal-catalog-card-face" loading="lazy" decoding="async"/>:<img src={CARD_BACK_SRC} alt={`Dorso carta ${card.name}`} className="personal-catalog-card-back" loading="lazy" decoding="async"/>):<div className="personal-catalog-empty-art"><span>✧</span></div>}{quantity>0&&<button type="button" className="personal-catalog-view-trigger" aria-label={`Apri ${card.name} a schermo intero`} onClick={()=>openViewer(card.id)}><span aria-hidden="true">⤢</span></button>}{quantity>0&&<span className="personal-catalog-copy-count">×{quantity}</span>}</div><div className="personal-catalog-card-info"><strong>{quantity>0?card.name:"Carta non scoperta"}</strong><small className={`personal-catalog-rarity rarity-${card.rarity_key}`}>{LABEL[card.rarity_key]}</small><span className={`personal-catalog-state state-${state}`}>{quantity>0?"NELLA TUA COLLEZIONE":"DA TROVARE"}</span></div></article>;})}</div></section>}
 {(rarityFilter==="all"||rarityFilter==="forbidden")&&visibleForbidden&&<section className="personal-catalog-specials personal-catalog-forbidden"><p className="section-kicker">FUORI DAL BINGO · RARITÀ UNICA</p><h3>91 · Forbidden</h3><article className="personal-catalog-special-card rarity-forbidden"><div className="personal-catalog-special-art">{forbiddenOwned>0&&img(forbidden?.storage_path,imageUrls)?<img src={img(forbidden?.storage_path,imageUrls)} alt={forbidden?.name||"Forbidden"} className="personal-catalog-card-face"/>:forbiddenOwned>0?<img src={CARD_BACK_SRC} alt="Dorso carta Forbidden" className="personal-catalog-card-back"/>:<span>⛧</span>}{forbiddenOwned>0&&<button type="button" className="personal-catalog-view-trigger" aria-label="Apri Forbidden a schermo intero" onClick={()=>openViewer(forbidden.id)}><span aria-hidden="true">⤢</span></button>}<b>#91</b></div><strong>{forbiddenOwned>0?(forbidden?.name||"Forbidden"):"Carta non scoperta"}</strong><span>{forbiddenOwned>0?`Posseduta ×${forbiddenOwned}`:"NON ANCORA SCOPERTA"}</span></article></section>}
 {(rarityFilter==="all"||rarityFilter==="indegna")&&visibleIndegnaSpecials.length>0&&<section className="personal-catalog-specials"><p className="section-kicker">FUORI NUMERAZIONE</p><h3>Carte Indegna</h3><div className="personal-catalog-special-grid">{visibleIndegnaSpecials.map(c=><article className="personal-catalog-special-card" key={c.id}><div className="personal-catalog-special-art">{(owned.get(c.id)||0)>0?(img(c.storage_path,imageUrls)?<img src={img(c.storage_path,imageUrls)} alt={c.name} className="personal-catalog-card-face" loading="lazy" decoding="async"/>:<img src={CARD_BACK_SRC} alt={`Dorso carta ${c.name}`} className="personal-catalog-card-back" loading="lazy" decoding="async"/>):"✧"}{(owned.get(c.id)||0)>0&&<button type="button" className="personal-catalog-view-trigger" aria-label={`Apri ${c.name} a schermo intero`} onClick={()=>openViewer(c.id)}><span aria-hidden="true">⤢</span></button>}</div><strong>{(owned.get(c.id)||0)>0?c.name:"Carta non scoperta"}</strong><span>NON BRUCIABILE</span></article>)}</div></section>}
 {(rarityFilter==="all"||rarityFilter==="special")&&visibleSpecialCards.length>0&&<section className="personal-catalog-specials personal-catalog-special-editions"><p className="section-kicker">MINI SET · RICORRENZE · ESPANSIONI</p><h3>Carte Special</h3><p className="personal-catalog-special-note">Carte fuori numerazione, separate dalle 90 posizioni del Bingo. Possono uscire con probabilità dell’1,5% per bustina, fino a una Special per apertura.</p><div className="personal-catalog-special-grid">{visibleSpecialCards.map(c=>{const quantity=owned.get(c.id)||0;const flipped=Boolean(flippedSpecialCards[c.id]&&c.storage_back_path&&img(c.storage_back_path,imageUrls));const front=quantity>0?img(c.storage_path,imageUrls):"";const back=quantity>0?img(c.storage_back_path,imageUrls):"";return <article className={"personal-catalog-special-card rarity-special "+(quantity>0?"owned":"")} key={c.id}><div className="personal-catalog-special-art">{quantity>0?(front?<SpecialCardImage frontUrl={front} backUrl={back} flipped={flipped} alt={c.name||"Carta Special"} onFrontError={()=>retryImageUrl(c.storage_path)} onBackError={()=>retrySpecialBackImageUrl(c.storage_back_path)}/>:<img src={CARD_BACK_SRC} alt={"Dorso carta "+(c.name||"Special")} className="personal-catalog-card-back" loading="lazy" decoding="async"/>):"✧"}{quantity>0&&c.storage_back_path&&<button type="button" className="personal-catalog-flip-trigger" aria-label={flipped?"Mostra il fronte":"Mostra il retro"} onClick={()=>void toggleSpecialGridFace(c)}>{flipped?"FRONTE":"RETRO"}</button>}{quantity>0&&<button type="button" className="personal-catalog-view-trigger" aria-label={"Apri "+(c.name||"carta Special")+" a schermo intero"} onClick={()=>openViewer(c.id)}><span aria-hidden="true">⤢</span></button>}{quantity>0&&<span className="personal-catalog-copy-count">×{quantity}</span>}</div><strong>{quantity>0?(c.name||"Carta Special"):"Carta non scoperta"}</strong><span>{quantity>0?("POSSEDUTA ×"+quantity):"NON ANCORA SCOPERTA"} · FUORI DAL BINGO</span></article>;})}</div></section>}
 </>}
 <section className="personal-catalog-burn"><p className="section-kicker">ABILITÀ DI COLLEZIONE</p><h3>Brucia doppioni</h3><p>Converti le copie in eccesso in Punti Aura, mantenendo almeno una copia.</p><div className="personal-catalog-burn-rates"><span>Non Dignitosa <b>2 Aura</b></span><span>Dignitosa <b>5 Aura</b></span><span>CMP <b>25 Aura</b></span><span>Profetica <b>100 Aura</b></span></div><p>Massimo 50 doppioni bruciati al giorno (fuso orario italiano). Indegna, Omega, Forbidden e Special non possono essere bruciate.</p>
 {burnable.length?<div className="personal-catalog-burn-groups">{burnGroups.map(group=>{const duplicateTotal=group.cards.reduce((sum,c)=>sum+c.dups,0);const auraTotal=group.cards.reduce((sum,c)=>sum+c.dups*c.reward,0);return <section className={`personal-catalog-burn-group rarity-${group.rarity}`} key={group.rarity}><header className="personal-catalog-burn-group-heading"><div><h4>{group.label}</h4><small>{group.cards.length} {group.cards.length===1?"carta":"carte"} convertibili</small></div><div className="personal-catalog-burn-group-total"><strong>{duplicateTotal}</strong><small>doppioni · {auraTotal} Aura</small></div></header><div className="personal-catalog-burn-list">{group.cards.map(c=>{const selected=Math.min(c.dups,Math.max(1,Number(qty[c.id]??c.dups)));return <article className="personal-catalog-burn-row" key={c.id}><div className="personal-catalog-burn-card"><div className="personal-catalog-burn-thumb">{img(c.storage_path,imageUrls)?<img src={img(c.storage_path,imageUrls)} alt="" className="personal-catalog-card-face" loading="lazy" decoding="async"/>:<img src={CARD_BACK_SRC} alt="" className="personal-catalog-card-back" loading="lazy" decoding="async"/>}</div><div><strong>{c.name}</strong><small>{c.public_number==null?"Senza numero":`#${String(c.public_number).padStart(2,"0")}/90`} · {LABEL[c.rarity_key]}</small><small>{c.dups} doppioni liberi{c.reserved > 0 ? ` · ${c.reserved} impegnati` : ""} · {c.reward} Aura ciascuno</small></div></div><div className="personal-catalog-burn-controls"><input aria-label={`Copie da bruciare di ${c.name}`} type="number" min="1" max={c.dups} value={selected} disabled={busy} onChange={e=>setQty(v=>({...v,[c.id]:e.target.value}))}/><button type="button" className="primary" aria-label={`Brucia ${selected} doppioni di ${c.name}`} aria-busy={busy} disabled={busy||selected<1||selected>c.dups} onClick={(event)=>{event.preventDefault();event.stopPropagation();void burn(c);}}>{busy?"Conversione in corso…":`Brucia · +${selected*c.reward} Aura`}</button></div></article>;})}</div></section>;})}</div>:<p>Nessun doppione convertibile al momento.</p>}
 </section>
 {activeViewerCard&&(
  <div className="personal-card-viewer" role="dialog" aria-modal="true" aria-label={`Visualizzazione a schermo intero: ${activeViewerCard.name}`} onClick={event=>{if(event.target===event.currentTarget)setViewerIndex(null);}} onTouchStart={handleViewerTouchStart} onTouchEnd={handleViewerTouchEnd}>
   <div className="personal-card-viewer-shell">
    <header className="personal-card-viewer-header">
     <div><span className="personal-card-viewer-kicker">BEFORE THE K.O. · ALBUM PERSONALE</span><strong>Le tue carte</strong></div>
     <span className="personal-card-viewer-counter">{viewerIndex+1} / {viewerCards.length}</span>
     <button type="button" className="personal-card-viewer-close" aria-label="Chiudi visualizzazione" onClick={()=>setViewerIndex(null)}>×</button>
    </header>
    <div className="personal-card-viewer-stage">
     <button type="button" className="personal-card-viewer-nav previous" aria-label="Carta precedente" disabled={viewerCards.length<2} onClick={()=>moveViewer(-1)}>‹</button>
     <div className={`personal-card-viewer-art rarity-${activeViewerCard.rarity_key}`}>
      {activeViewerCard.rarity_key==="special"&&activeViewerCard.storage_back_path
       ? <SpecialCardImage frontUrl={img(activeViewerCard.storage_path,imageUrls)} backUrl={img(activeViewerCard.storage_back_path,imageUrls)} flipped={viewerFlipped} alt={activeViewerCard.name||"Carta Special"} onFrontError={()=>retryImageUrl(activeViewerCard.storage_path)} onBackError={()=>retrySpecialBackImageUrl(activeViewerCard.storage_back_path)} />
       : activeViewerCard.storage_path&&img(activeViewerCard.storage_path,imageUrls)
        ? <img src={img(activeViewerCard.storage_path,imageUrls)} alt={activeViewerCard.name} decoding="async" onError={()=>retryImageUrl(activeViewerCard.storage_path)}/>
        : <div className="personal-card-viewer-no-art">{viewerImageLoading?"Caricamento illustrazione…":"Illustrazione non disponibile"}</div>}
     </div>
     <button type="button" className="personal-card-viewer-nav next" aria-label="Carta successiva" disabled={viewerCards.length<2} onClick={()=>moveViewer(1)}>›</button>
    </div>
    <footer className="personal-card-viewer-details">
     <div className="personal-card-viewer-copy">
      <span>{activeViewerCard.rarity_key==="special"?"SPECIAL · FUORI NUMERO":activeViewerCard.public_number==null?"CARTA NON NUMERATA":`#${String(activeViewerCard.public_number).padStart(2,"0")}`}</span>
      <h2>{activeViewerCard.name}</h2>
      <small>{LABEL[activeViewerCard.rarity_key]||activeViewerCard.rarity_key} · Posseduta ×{owned.get(activeViewerCard.id)||1}</small>
     </div>
     <div className="personal-card-viewer-hint">{activeViewerCard.rarity_key==="special"&&activeViewerCard.storage_back_path?<button type="button" className="nt-special-card-flip-button" onClick={()=>setViewerFlipped(value=>!value)}>{viewerFlipped?"Mostra fronte":"Mostra retro"}</button>:null} Usa ← → o scorri per sfogliare</div>
    </footer>
   </div>
  </div>
 )}
 </section>;
}
