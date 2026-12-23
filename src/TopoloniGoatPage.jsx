import { Component, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import { getGameImagePath, getGoatThumbnailPath, getMediumImagePath, getSharedImageUrls, getSignedImageUrls, getThumbnailPath } from "./lib/storageImages";
import "./topoloni-goat.css";
import TopoloniGoatRulebook from "./TopoloniGoatRulebook.jsx";
import TopoloniGoatMatchUI, { TopoloniGoatCardDetailDialog } from "./TopoloniGoatMatchUI.jsx";
import TopoloniGoatMultiplayerLobby from "./TopoloniGoatMultiplayerLobby.jsx";
import {
 createGameState,
 performMulligan as enginePerformMulligan,
 playTroop as enginePlayTroop,
 playSpell as enginePlaySpell,
 playBattleSpell as enginePlayBattleSpell,
 playEvent as enginePlayEvent,
 activateEventTurnEffect as engineActivateEventTurnEffect,
 activateEventAbility as engineActivateEventAbility,
 activateCommanderAbility as engineActivateCommanderAbility,
 activateCommanderFieldAbility as engineActivateCommanderFieldAbility,
 activateTroopAbility as engineActivateTroopAbility,
 resolveScartaLaPrigioneChoice as engineResolveScartaLaPrigioneChoice,
 resolveBeraKumaGraveyardChoice as engineResolveBeraKumaGraveyardChoice,
 resolveGiorgiaDarcoDrawChoice as engineResolveGiorgiaDarcoDrawChoice,
 resolveReStregoneDrawChoice as engineResolveReStregoneDrawChoice,
 resolveVulloTrumpoChoice as engineResolveVulloTrumpoChoice,
 resolveTroopDefenseAbility as engineResolveTroopDefenseAbility,
 commanderEntersField as engineCommanderEntersField,
 beginBattlePhase as engineBeginBattlePhase,
 skipBattlePhase as engineSkipBattlePhase,
 finishBattlePhase as engineFinishBattlePhase,
 declareAttack as engineDeclareAttack,
 passBattlePriority as enginePassBattlePriority,
 endTurn as engineEndTurn,
 expireTurn as engineExpireTurn,
 surrenderGame as engineSurrenderGame
} from "./topoloni-goat-engine.js";

class TopoloniGoatMatchErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("Errore nel rendering della plancia Topoloni GOAT:", error, info?.componentStack || "");
  }

  render() {
    if (!this.state.error) return this.props.children;
    const message = String(this.state.error?.message || this.state.error || "Errore non identificato.");
    return (
      <section className="topoloni-goat-match-crash" role="alert">
        <p className="topoloni-goat-eyebrow">ERRORE NELLA PLANCIA</p>
        <h3>La partita non è riuscita ad aprirsi</h3>
        <p>Il Deck Building e i mazzi salvati sono ancora disponibili. Puoi interrompere questa sessione e tornare alla schermata dei mazzi.</p>
        <details>
          <summary>Dettagli tecnici</summary>
          <pre>{message}</pre>
        </details>
        <button type="button" className="topoloni-goat-delete-match" onClick={this.props.onReset}>
          INTERROMPI PARTITA E TORNA AI MAZZI
        </button>
      </section>
    );
  }
}

const TEST_CARD_LIMIT = 4;

const LOCAL_MATCH_STORAGE_KEY = "nostratopus:topoloni-goat:local-match:v1";
const LOCAL_MATCH_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function readSavedLocalMatch() {
  if (typeof window === "undefined") return null;
  try {
    const saved = JSON.parse(window.localStorage.getItem(LOCAL_MATCH_STORAGE_KEY) || "null");
    const state = saved?.matchState;
    const savedAt = Number(saved?.savedAt);
    const valid = saved?.version === 1
      && state
      && Array.isArray(state.players)
      && state.players.length === 2
      && ["active", "finished"].includes(state.status)
      && state.finishReason !== "surrender"
      && saved.viewerPlayerId != null
      && state.players.some(player => player.id === saved.viewerPlayerId)
      && Number.isFinite(savedAt)
      && savedAt <= Date.now() + 5 * 60 * 1000
      && Date.now() - savedAt <= LOCAL_MATCH_MAX_AGE_MS;
    if (valid) return saved;
    window.localStorage.removeItem(LOCAL_MATCH_STORAGE_KEY);
  } catch (error) {
    try { window.localStorage.removeItem(LOCAL_MATCH_STORAGE_KEY); } catch {}
    console.warn("Salvataggio della partita locale non leggibile:", error?.message || error);
  }
  return null;
}

function persistSavedLocalMatch(matchState, viewerPlayerId, matchDeckId, opponentDeckId) {
  if (typeof window === "undefined" || !matchState) return;
  if (matchState.finishReason === "surrender") {
    clearSavedLocalMatch();
    return;
  }
  try {
    window.localStorage.setItem(LOCAL_MATCH_STORAGE_KEY, JSON.stringify({
      version: 1,
      savedAt: Date.now(),
      matchState,
      viewerPlayerId,
      matchDeckId,
      opponentDeckId
    }));
  } catch (error) {
    console.warn("Impossibile salvare automaticamente la partita locale:", error?.message || error);
  }
}

function clearSavedLocalMatch() {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.removeItem(LOCAL_MATCH_STORAGE_KEY);
    return true;
  } catch (error) {
    console.warn("Impossibile eliminare il salvataggio della partita locale:", error?.message || error);
    return false;
  }
}

const MAX_CARDS = 20;
const REQUIRED_TROOPS = 12;
const REQUIRED_SPELLS = 5;
const REQUIRED_EVENTS = 3;
const cardType = c => {
 const explicit=String(c?.game_type??c?.topoloni_goat_type??c?.type??"").trim().toLowerCase();
 if(explicit==="troop"||explicit==="truppa")return "troop";
 if(explicit==="spell")return "spell";
 if(explicit==="event"||explicit==="evento")return "event";
 if(explicit==="commander")return "commander";
 if(explicit==="excluded")return "excluded";
 if(explicit)return "";
 const rarity=String(c?.rarity_key??"").normalize("NFD").replace(/[\\u0300-\\u036f]/g,"").toLowerCase();
 if(rarity.includes("omega"))return "event";
 if(rarity.includes("forbidden"))return "";
 return rarity?"troop":"";
};
const label = c => {
 const type=cardType(c);
 const number=Number(c.public_number);
 const suffix=number>=1&&number<=90 ? ` #${String(number).padStart(2,"0")}` : " OUTNUMBERED";
 return type==="event" ? `EVENTO${suffix}` : type==="spell" ? `SPELL${suffix}` : type==="troop" ? `TRUPPA${suffix}` : type==="commander" ? "COMMANDER" : type==="excluded" ? "ESCLUSA" : "CATEGORIA DA VERIFICARE";
};

const CHARACTER_FAMILIES = ["Josh","Iaio","Bisio","Furiosa","Mary","Ferdi","Bera","Kuma","Giorgia","Vullo","Criminal","Chef","Ste","Samu","Pit","Marchett","Enry","Ivan"];
const FAMILY_RARITIES = [
 {key:"non-dignitosa",label:"Non Dignitosa"},
 {key:"dignitosa",label:"Dignitosa"},
 {key:"cmp",label:"CMP"},
 {key:"profetica",label:"Profetica"}
];

export default function TopoloniGoatPage(){
 const [restoredMatchSnapshot] = useState(readSavedLocalMatch);
 const[cards,setCards]=useState([]),[characterGallery,setCharacterGallery]=useState([]),[commanderGallery,setCommanderGallery]=useState([]),[decks,setDecks]=useState([]),[draft,setDraft]=useState({}),[commanderId,setCommanderId]=useState(""),[name,setName]=useState("Nuovo mazzo"),[editId,setEditId]=useState(null),[view,setView]=useState("decks"),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState(""),[images,setImages]=useState({});
 const[matchState,setMatchState]=useState(()=>restoredMatchSnapshot?.matchState||null),[matchDeckId,setMatchDeckId]=useState(()=>restoredMatchSnapshot?.matchDeckId||""),[opponentDeckId,setOpponentDeckId]=useState(()=>restoredMatchSnapshot?.opponentDeckId||""),[viewerPlayerId,setViewerPlayerId]=useState(()=>restoredMatchSnapshot?.viewerPlayerId??null);
 const [gameImageQuality,setGameImageQuality]=useState("q50");
 const [matchSessionId,setMatchSessionId]=useState(0);
 const [multiplayerMatch,setMultiplayerMatch]=useState(null);
 const [multiplayerStarting,setMultiplayerStarting]=useState(false);
 const remoteVersionRef=useRef(0);
 const remoteWritePendingRef=useRef(false);
 const remoteSessionIdRef=useRef("");

 const isMatchImmersive=view==="board" && matchState?.status==="active";
 useEffect(()=>{
  if(typeof document==="undefined")return undefined;
  const className="topoloni-goat-session-active";
  document.body.classList.toggle(className,isMatchImmersive);
  return ()=>document.body.classList.remove(className);
 },[isMatchImmersive]);


 useEffect(()=>{
  if(restoredMatchSnapshot?.matchState){
   setNotice("Partita locale salvata e ripristinata: apri la Plancia di gioco per riprendere dal punto in cui si era interrotta.");
  }
 },[restoredMatchSnapshot]);
 const[testingMode,setTestingMode]=useState(false),[testingAllowed,setTestingAllowed]=useState(false),[detailCard,setDetailCard]=useState(null),[detailVariants,setDetailVariants]=useState([]);
 const loadGeneration=useRef(0);
 const count=useMemo(()=>Object.values(draft).reduce((s,n)=>s+Number(n||0),0),[draft]);
 const composition=useMemo(()=>cards.reduce((tot,c)=>{const q=Number(draft[c.id])||0;const type=cardType(c);if(type==="troop")tot.troops+=q;if(type==="spell")tot.spells+=q;if(type==="event")tot.events+=q;return tot;},{troops:0,spells:0,events:0}),[cards,draft]);
 const compositionValid=composition.troops===REQUIRED_TROOPS&&composition.spells===REQUIRED_SPELLS&&composition.events===REQUIRED_EVENTS&&count===MAX_CARDS;
 const selected=useMemo(()=>cards.filter(c=>Number(draft[c.id])>0),[cards,draft]);
 const commanderCards=useMemo(()=>cards.filter(c=>cardType(c)==="commander"),[cards]);
 const commanderRoster=useMemo(()=>commanderGallery.map(card=>({
  ...card,
  ownedCard:commanderCards.find(owned=>owned.id===card.id)||null
 })),[commanderGallery,commanderCards]);
 const commanderCard=useMemo(()=>commanderCards.find(c=>c.id===commanderId)||null,[commanderCards,commanderId]);
 const troopFamilies=useMemo(()=>CHARACTER_FAMILIES.map(family=>{
  const familyCards=cards.filter(c=>cardType(c)==="troop"&&c.character_family===family);
  const byRarity=Object.fromEntries(FAMILY_RARITIES.map(r=>[r.key,familyCards.find(c=>String(c.rarity_key||"").toLowerCase()===r.key)||null]));
  const orderedCards=FAMILY_RARITIES.map(r=>byRarity[r.key]);
  const complete=orderedCards.every(Boolean);
  const availableCopies=complete?Math.min(...orderedCards.map(c=>Math.max(0,Number(c.quantity)||0))):0;
  const selectedCopies=complete?Math.min(...orderedCards.map(c=>Number(draft[c.id])||0)):0;
  const profeticaPreview=characterGallery.find(c=>c.character_family===family)||null;
  return {family,orderedCards,complete,availableCopies,selectedCopies,profeticaPreview};
 }),[cards,draft,characterGallery]);
 const spellCards=useMemo(()=>cards.filter(c=>cardType(c)==="spell"),[cards]);
 const eventCards=useMemo(()=>cards.filter(c=>cardType(c)==="event"),[cards]);
 const getCardStoragePath=card=>{
   const imageField=card?.image_url||card?.imageUrl||card?.thumbnail_url||card?.thumbnailUrl||card?.art_url||card?.artUrl||card?.artwork_url||card?.artworkUrl;
   const isDirectUrl=value=>typeof value==="string"&&(value.startsWith("https://")||value.startsWith("http://")||value.startsWith("data:"));
   const candidate=String(card?.storage_path||card?.storagePath||card?.image_storage_path||card?.imageStoragePath||card?.image_path||card?.imagePath||card?.thumbnail_path||card?.thumbnailPath||card?.art_storage_path||card?.artStoragePath||card?.art_path||card?.artPath||card?.artwork_path||card?.artworkPath||card?.asset_path||card?.assetPath||(!isDirectUrl(imageField)&&typeof imageField==="string"?imageField:"")||"").trim();
   return candidate&&!isDirectUrl(candidate)?candidate:"";
  };
  async function preloadGoatImages(sourceCards,generation,quality="q50"){
   const sourcePaths=[...new Set((sourceCards||[]).map(getCardStoragePath).filter(Boolean))];
   const gamePaths=sourcePaths.map(path=>getGameImagePath(path,quality));
   const compactPaths=sourcePaths.map(getGoatThumbnailPath);
   const gameUrls=await getSharedImageUrls(gamePaths,{accessScope:"private"});
   if(generation!==loadGeneration.current)return;
   const compactUrls=await getSharedImageUrls(compactPaths,{accessScope:"private"});
   if(generation!==loadGeneration.current)return;
   const missingIndexes=sourcePaths
    .map((path,index)=>gameUrls[gamePaths[index]]||compactUrls[compactPaths[index]]? -1 : index)
    .filter(index=>index>=0);
   const fallbackPaths=missingIndexes.map(index=>getThumbnailPath(sourcePaths[index]));
   const fallbackUrls=fallbackPaths.length
    ? await getSharedImageUrls(fallbackPaths,{accessScope:"private"})
    : {};
   if(generation!==loadGeneration.current)return;
   const missingFallbackIndexes=missingIndexes.filter(index=>!fallbackUrls[getThumbnailPath(sourcePaths[index])]);
   const originalPaths=missingFallbackIndexes.map(index=>sourcePaths[index]);
   const originalUrls=originalPaths.length
    ? await getSharedImageUrls(originalPaths,{accessScope:"private"})
    : {};
   if(generation!==loadGeneration.current)return;
   const missingOriginalPaths=originalPaths.filter(path=>!originalUrls[path]);
   const signedFallbacks=missingOriginalPaths.length
    ? await getSignedImageUrls(missingOriginalPaths,{accessScope:"private"})
    : {};
   if(generation!==loadGeneration.current)return;
   const nextImages={};
   sourcePaths.forEach((path,index)=>{
    const gamePath=gamePaths[index];
    const compactPath=compactPaths[index];
    const fallbackPath=getThumbnailPath(path);
    const gameUrl=gameUrls[gamePath]||"";
    const compactUrl=compactUrls[compactPath]||"";
    const fallbackUrl=fallbackUrls[fallbackPath]||"";
    const originalUrl=originalUrls[path]||signedFallbacks[path]||"";
    if(gameUrl)nextImages[gamePath]=gameUrl;
    if(compactUrl)nextImages[compactPath]=compactUrl;
    if(fallbackUrl)nextImages[fallbackPath]=fallbackUrl;
    if(originalUrl)nextImages["original/"+path]=originalUrl;
    nextImages[path]=gameUrl||compactUrl||fallbackUrl||originalUrl;
   });
   if(Object.keys(nextImages).length)setImages(previous=>({...previous,...nextImages}));
  }
 const load=useCallback(async(testMode=testingMode)=>{
  const generation=++loadGeneration.current;
  setLoading(true);setError("");
  try{
   const[a,b,permission,gallery,commanders,imageSettingsResult]=await Promise.all([
    supabase.rpc(testMode?"get_topoloni_goat_available_cards":"get_topoloni_goat_owned_cards"),
    supabase.from("topoloni_goat_decks").select("*").order("updated_at",{ascending:false}),
    supabase.rpc("can_use_topoloni_goat_testing"),
    supabase.rpc("get_topoloni_goat_character_details"),
    supabase.rpc("get_topoloni_goat_commander_details"),
    supabase.from("collectible_pack_settings").select("game_image_quality").eq("id",1).maybeSingle()
   ]);
   if(generation!==loadGeneration.current)return;
   if(a.error)throw a.error;if(b.error)throw b.error;if(permission.error)throw permission.error;if(gallery.error)throw gallery.error;if(commanders.error)throw commanders.error;
   setTestingAllowed(Boolean(permission.data));
   const nextCards=a.data||[];
   const savedGameImageQuality=imageSettingsResult?.data?.game_image_quality;
   const nextGameImageQuality=savedGameImageQuality==="q4"?"q4":savedGameImageQuality==="q10"?"q10":"q50";
   setGameImageQuality(nextGameImageQuality);
   const nextCharacters=gallery.data||[];
   const nextCommanders=commanders.data||[];
   const nextDecks=b.data||[];
   setCards(nextCards);
   setCharacterGallery(nextCharacters);
   setCommanderGallery(nextCommanders);
   setDecks(nextDecks);
   setMatchDeckId(current=>current||nextDecks[0]?.id||"");
   setOpponentDeckId(current=>current||nextDecks[1]?.id||nextDecks[0]?.id||"");
   // Page content is ready now; image URLs are signed progressively in the background.
   void preloadGoatImages([...nextCommanders,...nextCharacters,...nextCards],generation,nextGameImageQuality);
  }catch(e){
   if(generation===loadGeneration.current)setError(e.message||"Errore caricamento carte e mazzi.");
  }finally{
   if(generation===loadGeneration.current)setLoading(false);
  }
 },[testingMode]);
 const handleMultiplayerMatchChange=useCallback(nextMatch=>{
  setMultiplayerMatch(nextMatch||null);
  if(nextMatch?.version!=null)remoteVersionRef.current=Number(nextMatch.version)||0;
  if(nextMatch?.status==="lobby"||nextMatch?.status==="cancelled")setView("multiplayer");
 },[]);
 useEffect(()=>{
  if(!multiplayerMatch?.id)return;
  remoteVersionRef.current=Number(multiplayerMatch.version)||0;
  if(multiplayerMatch.status==="active"&&multiplayerMatch.game_state){
   if(remoteSessionIdRef.current!==multiplayerMatch.id){remoteSessionIdRef.current=multiplayerMatch.id;setMatchSessionId(current=>current+1);}
   setMatchState(multiplayerMatch.game_state);
   setViewerPlayerId(multiplayerMatch.viewer_role==="host"?"mp-host":"mp-guest");
   setMatchDeckId(multiplayerMatch.host_deck_id||"");setOpponentDeckId(multiplayerMatch.guest_deck_id||"");
   setView("board");
  }else if(multiplayerMatch.status==="finished"){
   setMatchState(multiplayerMatch.game_state||null);setView("board");
  }else if(multiplayerMatch.status==="cancelled"){
   setMatchState(null);setViewerPlayerId(null);setView("multiplayer");
  }
 },[multiplayerMatch?.id,multiplayerMatch?.version,multiplayerMatch?.status,multiplayerMatch?.game_state,multiplayerMatch?.viewer_role]);
 useEffect(()=>{
  if(!multiplayerMatch?.id||multiplayerMatch.status==="cancelled")return undefined;
  let active=true;
  const refreshRemoteMatch=async()=>{
   const{data,error}=await supabase.rpc("get_topoloni_goat_multiplayer_sync",{
    p_match_id:multiplayerMatch.id,
    p_known_version:Number(remoteVersionRef.current)||0,
    p_known_status:multiplayerMatch.status,
    p_known_guest_user_id:multiplayerMatch.guest_user_id||null
   });
   if(!active)return;
   if(error){console.warn("Aggiornamento partita multiplayer non riuscito:",error.message||error);return;}
   if(data&&!data.unchanged){
    if(data.status==="finished"){
     setMultiplayerMatch({...data,viewer_role:multiplayerMatch.viewer_role});
     setMatchState(data.game_state||null);
     setView("board");
    }else if(data.status==="cancelled"){
     setMultiplayerMatch(null);setMatchState(null);setViewerPlayerId(null);setView("multiplayer");
    }else handleMultiplayerMatchChange({...data,viewer_role:multiplayerMatch.viewer_role});
   }
  };
  const timer=window.setInterval(()=>{void refreshRemoteMatch();},1400);
  return ()=>{active=false;window.clearInterval(timer);};
 },[multiplayerMatch?.id,multiplayerMatch?.status,multiplayerMatch?.viewer_role,handleMultiplayerMatchChange]);
 useEffect(()=>{
  void load();
  return ()=>{loadGeneration.current+=1;};
 },[load]);
 useEffect(()=>{
  if(!testingAllowed)return undefined;
  let active=true;
  supabase.rpc("get_my_topoloni_goat_multiplayer_match").then(({data,error})=>{
   if(!active)return;
   if(error){console.warn("Ripristino stanza multiplayer non riuscito:",error.message||error);return;}
   if(data)handleMultiplayerMatchChange(data);
  }).catch(error=>console.warn("Ripristino stanza multiplayer non riuscito:",error?.message||error));
  return ()=>{active=false;};
 },[testingAllowed,handleMultiplayerMatchChange]);
 function resolveDetailCard(card){
  if(!card)return null;
  const full=cards.find(item=>item.id===card.id)||commanderGallery.find(item=>item.id===card.id)||characterGallery.find(item=>item.id===card.id);
  const merged={...(card||{}),...(full||{})};
  return {...merged,gameType:merged.game_type??merged.gameType,publicNumber:merged.public_number??merged.publicNumber,auraCost:merged.aura_cost??merged.auraCost,characterFamily:merged.character_family??merged.characterFamily};
 }
 async function loadDetailImage(card){
  const path=getCardStoragePath(card);
  if(!path)return;
  const gamePath=getGameImagePath(path,gameImageQuality);
  const mediumPath=getMediumImagePath(path);
  if(images[gamePath]||images[mediumPath]||images["original/"+path])return;
  try{
   const gameUrls=await getSharedImageUrls([gamePath],{accessScope:"private"});
   const nextImages={};
   if(gameUrls[gamePath]){
    nextImages[gamePath]=gameUrls[gamePath];
   }else{
    const mediumUrls=await getSharedImageUrls([mediumPath],{accessScope:"private"});
    if(mediumUrls[mediumPath]){
     nextImages[mediumPath]=mediumUrls[mediumPath];
    }else{
     const originalUrls=await getSharedImageUrls([path],{accessScope:"private"});
     if(originalUrls[path])nextImages["original/"+path]=originalUrls[path];
    }
   }
   if(Object.keys(nextImages).length)setImages(old=>({...old,...nextImages}));
  }catch(e){console.warn("Versione immagine della carta non disponibile:",e?.message||e);}
 }
 function openCardDetails(card,variants=[]){
  const resolved=resolveDetailCard(card);
  if(!resolved)return;
  const choices=(variants.length?variants:[card]).filter(Boolean).map(resolveDetailCard).filter(Boolean);
  const uniqueChoices=choices.filter((item,index,array)=>array.findIndex(other=>other.id===item.id)===index);
  setDetailCard(resolved);
  setDetailVariants(uniqueChoices.length>1?uniqueChoices:[resolved]);
  void loadDetailImage(resolved);
 }
 function selectDetailVariant(card){
  const resolved=resolveDetailCard(card);
  if(!resolved)return;
  setDetailCard(resolved);
  void loadDetailImage(resolved);
 }
 function mainDeckDraft(deck,catalog=cards){
   const allowedCards=new Map(catalog.filter(c=>["troop","spell","event"].includes(cardType(c))).map(c=>[c.id,c]));
   return Object.fromEntries((deck.cards||[]).filter(x=>allowedCards.has(x.card_id??x.cardId??x.id)).map(x=>{
    const id=x.card_id??x.cardId??x.id;
    const quantity=Number(x.quantity)||0;
    return [id,cardType(allowedCards.get(id))==="troop"?quantity:Math.min(quantity,1)];
   }));
  }
  async function edit(deck){
   setError("");
   try{
    const requiredIds=[...(deck.cards||[]).map(entry=>String(entry.card_id??entry.cardId??entry.id??"")),String(deck.commander_card_id||"")].filter(Boolean);
    let catalog=cards;
    const currentIds=new Set(catalog.map(card=>String(card.id)));
    const missingIds=requiredIds.filter(id=>!currentIds.has(id));
    if(missingIds.length){
     if(!testingAllowed)throw new Error("Questo mazzo contiene carte non presenti nella collezione attuale. Per modificarlo serve la Modalità Testing autorizzata.");
     setNotice("Recupero il catalogo completo per modificare il mazzo di test…");
     const{data:availableCards,error:catalogError}=await supabase.rpc("get_topoloni_goat_available_cards");
     if(catalogError)throw catalogError;
     catalog=availableCards||[];
     const availableIds=new Set(catalog.map(card=>String(card.id)));
     const stillMissing=missingIds.filter(id=>!availableIds.has(id));
     if(stillMissing.length)throw new Error("Non posso modificare questo mazzo: una o più carte non sono più presenti nel catalogo giocabile.");
     setCards(catalog);
     if(!testingMode)setTestingMode(true);
    }
    setDraft(mainDeckDraft(deck,catalog));
    setCommanderId(deck.commander_card_id||"");
    setName(deck.name||"Nuovo mazzo");
    setEditId(deck.id);
    setView("decks");
    setNotice("Stai modificando «"+deck.name+"». Le modifiche diventano effettive soltanto dopo averle salvate.");
   }catch(error){
    setError(error?.message||"Impossibile aprire il mazzo in modifica.");
   }
  }
  function cancelEdit(){
   setEditId(null);setDraft({});setCommanderId("");setName("Nuovo mazzo");
   setNotice("Modifica annullata. Il mazzo salvato non è stato modificato.");
  }
 function setQty(card,n){setDraft(old=>{const next={...old};const type=cardType(card);if(!["troop","spell","event"].includes(type))return old;const maxOwned=Math.max(0,(testingMode?TEST_CARD_LIMIT:Number(card.quantity))-(commanderId===card.id?1:0));const maxCopies=type==="troop"?maxOwned:Math.min(1,maxOwned);const cap=type==="troop"?REQUIRED_TROOPS:type==="spell"?REQUIRED_SPELLS:REQUIRED_EVENTS;const currentCategory=cards.reduce((sum,c)=>sum+(cardType(c)===type?(Number(old[c.id])||0):0),0);const current=Number(old[card.id])||0;const categoryRoom=Math.max(0,cap-(currentCategory-current));const totalRoom=Math.max(0,MAX_CARDS-(count-current));const q=Math.max(0,Math.min(Number(n)||0,maxCopies,categoryRoom,totalRoom));if(q)next[card.id]=q;else delete next[card.id];return next;});}
  function setFamilyCopies(group,requested){
  if(!group.complete)return;
  const currentCopies=group.selectedCopies;
  const troopsOutsideFamily=composition.troops-currentCopies*4;
  const roomForQuartets=Math.max(0,Math.floor((REQUIRED_TROOPS-troopsOutsideFamily)/4));
  const target=Math.max(0,Math.min(Number(requested)||0,group.availableCopies,roomForQuartets));
  setDraft(old=>{
   const next={...old};
   group.orderedCards.forEach(card=>{
    if(!card)return;
    if(target>0)next[card.id]=target;
    else delete next[card.id];
   });
   return next;
  });
 }
 function renderCardRows(list){
  return <div className="topoloni-goat-owned-list topoloni-goat-category-list">{list.map(c=>{
   const q=Number(draft[c.id])||0,src=c.storage_path?(images[getGameImagePath(c.storage_path,gameImageQuality)]||images[getGoatThumbnailPath(c.storage_path)]||images[c.storage_path]):"";
   const type=cardType(c),maxOwned=Math.max(0,(testingMode?TEST_CARD_LIMIT:Number(c.quantity))-(commanderId===c.id?1:0));
   const categoryCount=type==="troop"?composition.troops:type==="spell"?composition.spells:composition.events;
   const categoryCap=type==="troop"?REQUIRED_TROOPS:type==="spell"?REQUIRED_SPELLS:REQUIRED_EVENTS;
   const maxCopies=type==="troop"?maxOwned:Math.min(1,maxOwned);
    const canAdd=q<maxCopies&&count<MAX_CARDS&&categoryCount<categoryCap;
   return <article className="topoloni-goat-owned-card" key={c.id}>
    <button type="button" className="topoloni-goat-card-thumb" aria-label={"Apri dettagli di "+c.name} title={"Dettagli carta: "+c.name} onClick={()=>openCardDetails(c)}>{src?<img src={src} alt="" loading="lazy" decoding="async"/>:"🃏"}</button>
    <div className="topoloni-goat-card-copy"><strong>{c.name}</strong><small>{label(c)} · {testingMode?`copie test: ${TEST_CARD_LIMIT}`:`possedute: ${c.quantity}`}</small></div>
    <div className="topoloni-goat-quantity"><button disabled={!q} onClick={()=>setQty(c,q-1)}>−</button><strong>{q}</strong><button disabled={!canAdd} onClick={()=>setQty(c,q+1)}>+</button></div>
   </article>;
  })}</div>;
 }
 function selectCommander(id){setCommanderId(id);if(!id)return;const card=cards.find(c=>c.id===id);if(!card)return;setDraft(old=>{const next={...old};const max=Math.max(0,(testingMode?TEST_CARD_LIMIT:Number(card.quantity))-1);if(Number(next[id])>max){if(max>0)next[id]=max;else delete next[id];}return next;});}
 async function refreshDecks(){
  const{data,error:decksError}=await supabase.from("topoloni_goat_decks").select("*").order("updated_at",{ascending:false});
  if(decksError)throw decksError;
  const nextDecks=data||[];
  setDecks(nextDecks);
  setMatchDeckId(current=>current&&nextDecks.some(deck=>deck.id===current)?current:nextDecks[0]?.id||"");
  setOpponentDeckId(current=>current&&nextDecks.some(deck=>deck.id===current)?current:nextDecks[1]?.id||nextDecks[0]?.id||"");
  return nextDecks;
 }
 async function save(){
  if(!compositionValid||!commanderId||!commanderCard)return;
  const wasEditing=Boolean(editId);
  setSaving(true);setError("");setNotice("");
  try{
   const{data:savedDeckId,error:saveError}=await supabase.rpc("save_topoloni_goat_deck",{
    p_name:name,p_cards:selected.map(c=>({card_id:c.id,quantity:Number(draft[c.id])})),
    p_deck_id:editId,p_commander_card_id:commanderId,p_testing_mode:testingMode
   });
   if(saveError)throw saveError;
   if(savedDeckId)setEditId(savedDeckId);
   await refreshDecks();
   setNotice(wasEditing?"Modifiche salvate: «"+name+"» è stato aggiornato.":"Mazzo creato e salvato: ora puoi modificarlo direttamente da questo editor.");
  }catch(e){setError(e.message||"Salvataggio non riuscito.");}
  finally{setSaving(false);}
 }
 async function remove(id){
  if(!window.confirm("Eliminare questo mazzo?"))return;
  try{
   const{error:deleteError}=await supabase.rpc("delete_topoloni_goat_deck",{p_deck_id:id});
   if(deleteError)throw deleteError;
   if(editId===id)cancelEdit();
   await refreshDecks();
   setNotice("Mazzo eliminato.");
  }catch(error){setError(error?.message||"Eliminazione del mazzo non riuscita.");}
 }
 function openBoard(deck){
  setMatchDeckId(deck.id);
  setOpponentDeckId(current=>current||decks.find(x=>x.id!==deck.id)?.id||deck.id);
  setView("board");
 }
 async function startLocalMatch(){
  const firstDeck=decks.find(d=>d.id===matchDeckId),secondDeck=decks.find(d=>d.id===opponentDeckId);
  if(!firstDeck||!secondDeck){setError("Salva prima due mazzi validi, oppure seleziona lo stesso mazzo per entrambi i posti di test.");return;}
  if(!Array.isArray(firstDeck.cards)||!Array.isArray(secondDeck.cards)){setError("La composizione di uno dei mazzi non è leggibile.");return;}
  try{
   const selectedDecks=[firstDeck,secondDeck];
   const requiredCardIds=[...new Set(selectedDecks.flatMap(deck=>[
    ...(deck.cards||[]).map(entry=>String(entry.card_id??entry.cardId??entry.id??"")),
    String(deck.commander_card_id||"")
   ]).filter(Boolean))];
   const matchCatalog=[...cards];
   const extraMatchCards=[];
   const catalogById=new Map(matchCatalog.map(card=>[String(card.id),card]));
   const missingCatalogIds=requiredCardIds.filter(id=>!catalogById.has(id));

   // Nei mazzi Testing recupera esclusivamente le carte mancanti, non l'intero
   // catalogo: evitare di firmare/precaricare centinaia di immagini all'avvio.
   if(missingCatalogIds.length&&testingAllowed){
    const{data:availableCards,error:catalogError}=await supabase.rpc("get_topoloni_goat_available_cards");
    if(catalogError)throw catalogError;
    const availableById=new Map((availableCards||[]).map(card=>[String(card.id),card]));
    missingCatalogIds.forEach(id=>{
     const card=availableById.get(id);
     if(!card)return;
     catalogById.set(id,card);
     matchCatalog.push(card);
     extraMatchCards.push(card);
    });
   }

   const unresolvedIds=requiredCardIds.filter(id=>!catalogById.has(id));
   if(unresolvedIds.length){
    const deckName=selectedDecks.find(deck=>(deck.cards||[]).some(entry=>unresolvedIds.includes(String(entry.card_id??entry.cardId??entry.id??"")))||unresolvedIds.includes(String(deck.commander_card_id||"")))?.name||"selezionato";
    throw new Error(testingAllowed
     ? "Il mazzo \""+deckName+"\" contiene una carta non presente nel catalogo delle carte giocabili."
     : "Il mazzo \""+deckName+"\" contiene carte non disponibili nella collezione. Attiva Modalità Testing oppure modifica il mazzo.");
   }

   const virtualCardIds=new Set();
   const makeOwnedCards=deck=>{
    const counts=new Map(cards.map(card=>[String(card.id),Number(card.quantity)||0]));
    if(testingAllowed){
     (deck.cards||[]).forEach(entry=>{
      const id=String(entry.card_id??entry.cardId??entry.id??"");
      const required=Math.max(1,Number(entry.quantity)||1);
      const owned=Number(counts.get(id))||0;
      if(owned<required){
       const virtualQuantity=Number(catalogById.get(id)?.quantity)||4;
       counts.set(id,Math.max(required,virtualQuantity));
       virtualCardIds.add(id);
      }
     });
     const commanderId=String(deck.commander_card_id||"");
     if(commanderId&&(Number(counts.get(commanderId))||0)<1){
      const virtualQuantity=Number(catalogById.get(commanderId)?.quantity)||1;
      counts.set(commanderId,Math.max(1,virtualQuantity));
      virtualCardIds.add(commanderId);
     }
    }
    return [...counts].filter(([,quantity])=>quantity>0).map(([card_id,quantity])=>({card_id,quantity}));
   };

   // Il catalogo normale è già precaricato quando si apre il Deck Building.
   // In partita carica soltanto le poche carte mancanti dei mazzi Testing.
   if(extraMatchCards.length){
    void preloadGoatImages(extraMatchCards,loadGeneration.current,gameImageQuality).catch(error=>{
     console.warn("Precaricamento immagini aggiuntive della partita non riuscito:",error?.message||error);
    });
   }
   const cardsById=Object.fromEntries(matchCatalog.map(c=>[c.id,{
    ...c,game_type:cardType(c),public_number:c.public_number,rarity_key:c.rarity_key,
    aura_cost:c.aura_cost,omega:c.omega,effect_id:c.effect_id,
    goat_effect_description:c.goat_effect_description,
    character_family:c.character_family,
    commander_passive_effect_id:c.commander_passive_effect_id,
    commander_enter_effect_id:c.commander_enter_effect_id,
    commander_activated_effect_id:c.commander_activated_effect_id,
    commander_field_activated_effect_id:c.commander_field_activated_effect_id,
    constitution:c.constitution,
    omega_variable:c.omega_variable
   }]));
   const makePlayer=(deck,id,name)=>({
    id,name,ownedCards:makeOwnedCards(deck),
    deck:deck.cards.map(x=>({card_id:x.card_id??x.cardId??x.id,quantity:Number(x.quantity)})),
    commander:deck.commander_card_id
   });
   const next=createGameState({
    players:[makePlayer(firstDeck,"local-player-1","Giocatore 1 · "+firstDeck.name),makePlayer(secondDeck,"local-player-2","Giocatore 2 · "+secondDeck.name)],
    cardsById
   });
   persistSavedLocalMatch(next,next.activePlayerId,firstDeck.id,secondDeck.id);
   setMatchState(next);setMatchSessionId(current=>current+1);setViewerPlayerId(next.activePlayerId);setError("");
   setNotice(virtualCardIds.size
    ? "Partita locale avviata in modalità test: "+virtualCardIds.size+" carte non possedute sono disponibili come copie virtuali solo per questa sessione."
    : "Sessione locale avviata: la mano e la cronaca sono ora collegate al motore Topoloni Goat.");
  }catch(e){setError(e.message||"Impossibile avviare la partita.");}
 }
 async function startMultiplayerMatch(){
  const room=multiplayerMatch;
  if(!room?.id||room.viewer_role!=="host"||!room.guest_user_id){setError("La stanza non è ancora pronta per iniziare.");return;}
  setMultiplayerStarting(true);setError("");setNotice("");
  try{
   const[setupResponse,catalogResponse]=await Promise.all([
    supabase.rpc("get_topoloni_goat_multiplayer_setup",{p_match_id:room.id}),
    supabase.rpc("get_topoloni_goat_available_cards")
   ]);
   if(setupResponse.error)throw setupResponse.error;
   if(catalogResponse.error)throw catalogResponse.error;
   const setup=setupResponse.data;
   const matchCatalog=catalogResponse.data||cards;
   const firstDeck=setup?.host_deck,secondDeck=setup?.guest_deck;
   if(!firstDeck||!secondDeck||!Array.isArray(firstDeck.cards)||!Array.isArray(secondDeck.cards))throw new Error("Non riesco a recuperare entrambi i mazzi della stanza.");
   const requiredCardIds=[...new Set([firstDeck,secondDeck].flatMap(deck=>[
    ...(deck.cards||[]).map(entry=>String(entry.card_id??entry.cardId??entry.id??"")),
    String(deck.commander_card_id||"")
   ]).filter(Boolean))];
   const catalogById=new Map(matchCatalog.map(card=>[String(card.id),card]));
   const missingIds=requiredCardIds.filter(id=>!catalogById.has(id));
   if(missingIds.length)throw new Error("Uno dei mazzi contiene carte non presenti nel catalogo Testing: "+missingIds.length+" carta/e.");
   const cardsById=Object.fromEntries(matchCatalog.map(card=>[card.id,{
    ...card,game_type:cardType(card),public_number:card.public_number,rarity_key:card.rarity_key,
    aura_cost:card.aura_cost,omega:card.omega,effect_id:card.effect_id,
    goat_effect_description:card.goat_effect_description,character_family:card.character_family,
    commander_passive_effect_id:card.commander_passive_effect_id,
    commander_enter_effect_id:card.commander_enter_effect_id,
    commander_activated_effect_id:card.commander_activated_effect_id,
    commander_field_activated_effect_id:card.commander_field_activated_effect_id,
    constitution:card.constitution,omega_variable:card.omega_variable
   }]));
   const makeRemotePlayer=(deck,id,username)=>{
    const counts=new Map(matchCatalog.map(card=>[String(card.id),Math.max(0,Number(card.quantity)||4)]));
    (deck.cards||[]).forEach(entry=>{
     const cardId=String(entry.card_id??entry.cardId??entry.id??"");
     const quantity=Math.max(1,Number(entry.quantity)||1);
     counts.set(cardId,Math.max(quantity,Number(counts.get(cardId))||0));
    });
    if(deck.commander_card_id)counts.set(String(deck.commander_card_id),Math.max(1,Number(counts.get(String(deck.commander_card_id)))||0));
    return {
     id,name:String(username||"Sviluppatore")+" · "+String(deck.name||"Mazzo"),
     ownedCards:[...counts].filter(([,quantity])=>quantity>0).map(([card_id,quantity])=>({card_id,quantity})),
     deck:deck.cards.map(entry=>({card_id:entry.card_id??entry.cardId??entry.id,quantity:Number(entry.quantity)})),
     commander:deck.commander_card_id
    };
   };
   const next=createGameState({
    players:[
     makeRemotePlayer(firstDeck,"mp-host",setup.host_username),
     makeRemotePlayer(secondDeck,"mp-guest",setup.guest_username)
    ],
    cardsById
   });
   const{data:startResult,error:startError}=await supabase.functions.invoke("topoloni-goat-multiplayer-action",{
    body:{action:"start",matchId:room.id}
   });
   if(startError)throw startError;
   if(!startResult?.game_state||!startResult?.version)throw new Error("Il server non ha restituito la plancia privata iniziale.");
   remoteVersionRef.current=Number(startResult.version)||1;
   setMultiplayerMatch(previous=>previous?{...previous,status:"active",game_state:startResult.game_state,version:Number(startResult.version)||1}:previous);
   setNotice("Partita multiplayer avviata. Il lancio della moneta ha assegnato il primo turno.");
   const cardsForImages=requiredCardIds.map(id=>catalogById.get(id)).filter(Boolean);
   if(cardsForImages.length)void preloadGoatImages(cardsForImages,loadGeneration.current,gameImageQuality);
  }catch(error){setError(error?.message||"Impossibile avviare la partita multiplayer.");}
  finally{setMultiplayerStarting(false);}
 }
 function openMultiplayerBoard(){
  if(!multiplayerMatch?.game_state){setError("La partita online non è ancora disponibile.");return;}
  setMatchState(multiplayerMatch.game_state);
  setViewerPlayerId(multiplayerMatch.viewer_role==="host"?"mp-host":"mp-guest");
  setView("board");
 }
 async function leaveMultiplayerRoom(){
  const room=multiplayerMatch;
  if(room?.id && ["lobby","active","finished"].includes(room.status)){
   try{
    const{error:leaveError}=await supabase.rpc("leave_topoloni_goat_multiplayer_match",{p_match_id:room.id});
    if(leaveError)throw leaveError;
   }catch(leaveError){
    setError(leaveError?.message||"Non è stato possibile uscire dalla stanza.");
    throw leaveError;
   }
  }
  setMultiplayerMatch(null);
  setMatchState(null);
  setViewerPlayerId(null);
  remoteVersionRef.current=0;
  remoteSessionIdRef.current="";
  setMatchSessionId(current=>current+1);
  setView("multiplayer");
  setError("");
  setNotice("Sessione multiplayer chiusa.");
 }
 function exitMultiplayerBoard(){
  setView("multiplayer");
  setError("");
 }
 function handleGameAction(action,resolveViewer,multiplayerCommand){
  if(!matchState)return {ok:false,error:"La partita non è attiva."};
  if(multiplayerMatch?.status==="active"){
   if(remoteWritePendingRef.current){
    const message="Sincronizzazione in corso: attendi la conferma dell'ultima azione.";
    setError(message);return {ok:false,error:message};
   }
   if(!multiplayerCommand){
    const message="Azione non ancora collegata al motore autorevole del server.";
    setError(message);return {ok:false,error:message};
   }
   remoteWritePendingRef.current=true;
   setError("");
   void supabase.functions.invoke("topoloni-goat-multiplayer-action",{
    body:{matchId:multiplayerMatch.id,expectedVersion:remoteVersionRef.current,action:multiplayerCommand.action,payload:multiplayerCommand.payload||{}}
   }).then(async({data,error:syncError})=>{
    remoteWritePendingRef.current=false;
    if(syncError||data?.error){
     setError(data?.error||syncError?.message||"Mossa rifiutata dal server.");
     const{data:latest,error:refreshError}=await supabase.rpc("get_topoloni_goat_multiplayer_match",{p_match_id:multiplayerMatch.id});
     if(!refreshError&&latest)handleMultiplayerMatchChange({...latest,viewer_role:multiplayerMatch.viewer_role});
     return;
    }
    remoteVersionRef.current=Number(data.version)||remoteVersionRef.current+1;
    setMatchState(data.game_state);
    setViewerPlayerId(viewerPlayerId);
    setMultiplayerMatch(previous=>previous?{...previous,game_state:data.game_state,version:remoteVersionRef.current,status:data.status||"active"}:previous);
   }).catch(syncError=>{
    remoteWritePendingRef.current=false;
    setError(syncError?.message||"Connessione multiplayer interrotta.");
   });
   return {ok:true};
  }
  try{
   const next=action(matchState);
   const nextViewerPlayerId=resolveViewer?resolveViewer(next):(next.battle?.priorityPlayerId||next.activePlayerId);
   persistSavedLocalMatch(next,nextViewerPlayerId,matchDeckId,opponentDeckId);
   setMatchState(next);
   setViewerPlayerId(nextViewerPlayerId);
   setError("");
   return {ok:true};
  }catch(e){
   const message=e.message||"Azione non valida.";
   setError(message);
   return {ok:false,error:message};
  }
 }
 function handleMulligan(selectedInstanceIds=[]){
  return handleGameAction(
   state=>enginePerformMulligan(state,viewerPlayerId,selectedInstanceIds),
   next=>next.mulligan?.playerId||next.activePlayerId,
   {action:"mulligan",payload:{selectedInstanceIds}}
  );
 }
 function handlePlayTroop(instanceId,entryPayment){
  return handleGameAction(state=>{
   const actingPlayerId=state.activePlayerId;
   const next=enginePlayTroop(state,actingPlayerId,instanceId,null,entryPayment||{});
   const actingPlayer=next.players?.find(item=>item.id===actingPlayerId);
   const summoned=actingPlayer?.troops?.some(item=>item?.instanceId===instanceId);
   if(!summoned){
    throw new Error("Il motore non ha collocato la Truppa in uno slot libero. La carta non è stata consumata.");
   }
   return next;
  },undefined,{action:"play_troop",payload:{instanceId,entryPayment:entryPayment||{}}});
 }
 function handlePlaySpell(instanceId,targets={},battleResponse=false){
  return handleGameAction(state=>battleResponse
   ?enginePlayBattleSpell(state,viewerPlayerId,instanceId,targets)
   :enginePlaySpell(state,state.activePlayerId,instanceId,targets),
   next=>next.battle?.priorityPlayerId||next.activePlayerId,
   {action:battleResponse?"play_battle_spell":"play_spell",payload:{instanceId,targets}});
 }
 function handlePlayEvent(instanceId){
  handleGameAction(state=>enginePlayEvent(state,state.activePlayerId,instanceId),undefined,{action:"play_event",payload:{instanceId}});
 }
 function handleActivateEventTurnEffect(graveyardInstanceId,discardInstanceId){
  handleGameAction(state=>engineActivateEventTurnEffect(state,state.activePlayerId,graveyardInstanceId,discardInstanceId),undefined,{action:"activate_event_turn_effect",payload:{graveyardInstanceId,discardInstanceId}});
 }
 function handleActivateEventAbility(options={}){
  return handleGameAction(state=>engineActivateEventAbility(state,state.activePlayerId,options),undefined,{action:"activate_event_ability",payload:{options}});
 }
 function handleActivateCommanderAbility(options={}){
  handleGameAction(state=>engineActivateCommanderAbility(state,state.activePlayerId,options),undefined,{action:"activate_commander_ability",payload:{options}});
 }
 function handleActivateCommanderFieldAbility(options={}){
  handleGameAction(state=>engineActivateCommanderFieldAbility(state,state.activePlayerId,options),undefined,{action:"activate_commander_field_ability",payload:{options}});
 }
 function handleActivateTroopAbility(instanceId,options={}){
  handleGameAction(state=>engineActivateTroopAbility(state,state.activePlayerId,instanceId,options),undefined,{action:"activate_troop_ability",payload:{instanceId,options}});
 }
 function handleResolveScartaLaPrigioneChoice(choice={}){
  handleGameAction(state=>engineResolveScartaLaPrigioneChoice(state,viewerPlayerId,choice),next=>next.activePlayerId,{action:"resolve_scarta_la_prigione",payload:{choice}});
 }
 function handleResolveBeraKumaGraveyardChoice(instanceId){
  handleGameAction(state=>engineResolveBeraKumaGraveyardChoice(state,viewerPlayerId,instanceId),next=>next.activePlayerId,{action:"resolve_bera_kuma_graveyard",payload:{instanceId}});
 }
 function handleResolveGiorgiaDarcoDrawChoice(instanceId){
  handleGameAction(state=>engineResolveGiorgiaDarcoDrawChoice(state,viewerPlayerId,instanceId),next=>next.activePlayerId,{action:"resolve_giorgia_darco_draw",payload:{instanceId}});
 }
 function handleResolveReStregoneDrawChoice(instanceId){
  handleGameAction(state=>engineResolveReStregoneDrawChoice(state,viewerPlayerId,instanceId),next=>next.activePlayerId,{action:"resolve_re_stregone_draw",payload:{instanceId}});
 }
 function handleResolveVulloTrumpoChoice(choice={}){
  handleGameAction(state=>engineResolveVulloTrumpoChoice(state,viewerPlayerId,choice),next=>next.activePlayerId,{action:"resolve_vullo_trumpo",payload:{choice}});
 }
 function handleCommanderEntersField(options={}){
  handleGameAction(state=>engineCommanderEntersField(state,state.activePlayerId,options),next=>next.pendingRuleResolution?.playerId||next.activePlayerId,{action:"commander_enters_field",payload:{options}});
 }
 function handleResolveTroopDefenseAbility(troopInstanceId,options={}){
  handleGameAction(state=>engineResolveTroopDefenseAbility(state,viewerPlayerId,troopInstanceId,options),next=>next.activePlayerId,{action:"resolve_troop_defense",payload:{troopInstanceId,options}});
 }
 function handleAttack(slotIndex,target,attackPayment={}){
  const payment={...attackPayment,millTopCard:attackPayment.costType==="mill"};
  handleGameAction(state=>engineDeclareAttack(state,state.activePlayerId,slotIndex,target,payment),next=>next.battle?.priorityPlayerId||next.activePlayerId,{action:"declare_attack",payload:{slotIndex,target,payment}});
 }
 function handlePassPriority(){
  handleGameAction(state=>enginePassBattlePriority(state,viewerPlayerId),next=>next.battle?.priorityPlayerId||next.activePlayerId,{action:"pass_priority",payload:{}});
 }
 function handleBeginBattlePhase(){
  handleGameAction(state=>engineBeginBattlePhase(state,state.activePlayerId),undefined,{action:"begin_battle_phase",payload:{}});
 }
 function handleSkipBattlePhase(){
  handleGameAction(state=>engineSkipBattlePhase(state,state.activePlayerId),undefined,{action:"skip_battle_phase",payload:{}});
 }
 function handleFinishBattlePhase(){
  handleGameAction(state=>engineFinishBattlePhase(state,state.activePlayerId),undefined,{action:"finish_battle_phase",payload:{}});
 }
 function handleEndTurn(){
  handleGameAction(state=>engineEndTurn(state,state.activePlayerId),next=>next.activePlayerId,{action:"end_turn",payload:{}});
 }
 function handleTurnTimeout(){
  if(!matchState||matchState.status!=="active")return;
  handleGameAction(state=>engineExpireTurn(state,state.activePlayerId),next=>next.activePlayerId,{action:"expire_turn",payload:{}});
 }
 function handleDeleteSavedMatch(){
  if(typeof window!=="undefined" && !window.confirm("Eliminare definitivamente la partita locale salvata su questo dispositivo? Mazzi e carte resteranno invariati."))return;
  const cleared=clearSavedLocalMatch();
  setMatchState(null);
  setMatchDeckId("");
  setOpponentDeckId("");
  setViewerPlayerId(null);
  setMatchSessionId(current=>current+1);
  setView("decks");
  setError("");
  setNotice(cleared
   ? "Partita locale eliminata. Il Deck Building è pronto per avviare una nuova partita."
   : "Non è stato possibile eliminare il salvataggio locale. Verifica le autorizzazioni del browser.");
 }
 function handleSurrender(){
  if(!matchState||!viewerPlayerId)return;
  handleGameAction(state=>engineSurrenderGame(state,viewerPlayerId),()=>viewerPlayerId,{action:"surrender",payload:{}});
 }
 return <section className={"topoloni-goat-page" + (view === "board" ? " is-board-view" : "") + (view === "board" && matchState?.status === "active" ? " is-match-immersive" : "")}>
  <header className="topoloni-goat-hero"><div className="topoloni-goat-emblem"><span>♛</span><small>TCG</small></div><div className="topoloni-goat-hero-copy"><p className="section-kicker">NOSTRATOPUS · AREA RISERVATA</p><h1>Topoloni <span>Goat</span></h1><p>Il TCG dei Topoloni. Costruiamo il gioco un tassello alla volta.</p><div className="topoloni-goat-status"><span/> IN SVILUPPO · SOLO AMMINISTRATORE E VULEX</div></div></header>
  <nav className="topoloni-goat-tabs"><button className={view==="decks"?"active":""} onClick={()=>setView("decks")}>I miei mazzi</button><button className={view==="board"?"active":""} onClick={()=>setView("board")}>Plancia di gioco</button>{testingAllowed&&<button className={view==="multiplayer"?"active":""} onClick={()=>setView("multiplayer")}>Multiplayer</button>}<button className={view==="rules"?"active":""} onClick={()=>setView("rules")}>Regolamento</button></nav>
  {testingAllowed&&<div className="topoloni-goat-testing-control"><div><strong>Modalità Testing</strong><small>Accesso temporaneo a tutte le carte giocabili, senza modificare la collezione reale.</small></div><button type="button" className={testingMode?"topoloni-goat-primary":"topoloni-goat-secondary"} aria-pressed={testingMode} onClick={()=>{setTestingMode(value=>!value);setDraft({});setCommanderId("");setEditId(null);setNotice(testingMode?"Modalità Testing disattivata: torni alle copie realmente possedute.":"Modalità Testing attivata: carte disponibili in quantità virtuale per i test.");}}>{testingMode?"TESTING ON · Disattiva":"Attiva Testing"}</button></div>}
  {notice&&<div className="topoloni-goat-notice">{notice}</div>}{error&&<div className="topoloni-goat-error">{error}</div>}
  {loading?<div className="topoloni-goat-loading">Caricamento carte e mazzi…</div>:view==="decks"?<div className="topoloni-goat-builder-layout">
   <section className="topoloni-goat-match-reset" aria-label="Gestione partita locale">
    <div className="topoloni-goat-match-reset-copy">
     <p className="topoloni-goat-eyebrow">RECUPERO PARTITA · GESTIONE SESSIONE</p>
     <strong>{matchState?.status==="active"?"È presente una partita locale salvata su questo dispositivo.":"Puoi eliminare una partita locale bloccata prima di avviarne un'altra."}</strong>
     <small>Elimina esclusivamente il salvataggio della partita. I tuoi mazzi, le carte e la collezione non verranno modificati.</small>
    </div>
    <button type="button" className="topoloni-goat-delete-match" onClick={handleDeleteSavedMatch}>
     <span aria-hidden="true">✕</span> ELIMINA PARTITA SALVATA
    </button>
   </section>
   <section className="topoloni-goat-panel"><div className="topoloni-goat-panel-heading"><div><p className="topoloni-goat-eyebrow">DECK BUILDER</p><h2>{editId?"Modifica mazzo":"Crea un mazzo"}</h2></div><span className="topoloni-goat-counter">{count}/20</span></div>
    <div className="topoloni-goat-help">Composizione obbligatoria: <strong>{composition.troops}/12 Truppe</strong> · <strong>{composition.spells}/5 Spell</strong> · <strong>{composition.events}/3 Eventi</strong> · <strong>{count}/20 carte totali</strong>. Il Commander è aggiuntivo.</div>
    <label className="topoloni-goat-field">Nome del mazzo<input value={name} maxLength={40} onChange={e=>setName(e.target.value)}/></label>{editId&&<div className="topoloni-goat-editing-banner"><div><strong>MODIFICA IN CORSO</strong><span>Stai aggiornando «{name}». Il mazzo originale resta invariato finché non salvi.</span></div><button type="button" onClick={cancelEdit}>Annulla modifica</button></div>}<div className="topoloni-goat-builder-section">
     <div className="topoloni-goat-section-heading"><div><p className="topoloni-goat-eyebrow">SELEZIONE COMMANDER · ARCADE</p><h3>Choose your Commander</h3><small>Scegli una Profetica Outnumbered tra le dieci disponibili. I Commander posseduti sono illuminati; quelli non ancora in collezione restano oscurati e bloccati.</small></div><span className="topoloni-goat-section-count">{commanderId? "1/1":"0/1"}</span></div>
     <div className="topoloni-goat-character-grid">{commanderRoster.map(option=>{
      const owned=Boolean(option.ownedCard&&Number(option.ownedCard.quantity)>0);
      const isSelected=commanderId===option.id;
      const src=option.storage_path?(images[getGameImagePath(option.storage_path,gameImageQuality)]||images[getGoatThumbnailPath(option.storage_path)]||images[option.storage_path]):"";
      return <div className={`topoloni-goat-character-slot ${owned?"is-unlocked":"is-locked"} ${isSelected?"is-selected":""}`} key={option.id}>
       <button type="button" className="topoloni-goat-character-select" aria-pressed={isSelected} title={owned?`Commander posseduto · ${option.ownedCard.quantity} copia/e`:"Commander non posseduto"} onClick={()=>openCardDetails(option,commanderRoster)}>
        <span className="topoloni-goat-character-art">{src?<img src={src} alt={option.name} loading="lazy" decoding="async"/>:<span className="topoloni-goat-character-placeholder">?</span>}
         {!owned&&<span className="topoloni-goat-character-lock">LOCKED</span>}
         {owned&&<span className="topoloni-goat-character-ready">READY</span>}
         {isSelected&&<span className="topoloni-goat-character-picked">★</span>}
        </span>
        <strong>{option.name}</strong>
        <small>{owned?`Posseduto ×${option.ownedCard.quantity}`:"Non posseduto"}</small>
       </button>
       <button type="button" className="topoloni-goat-character-pick" disabled={!owned} onClick={()=>selectCommander(option.id)}>{isSelected?"Commander selezionato":"Scegli Commander"}</button>
      </div>;
     })}</div>
     <small className="topoloni-goat-commander-note">Il Commander selezionato è aggiuntivo: non occupa uno dei 20 posti del mazzo. Serve una copia realmente posseduta; in modalità Testing le dieci scelte sono disponibili virtualmente.</small>
    </div><div className="topoloni-goat-deck-meter"><span style={{width:`${count/20*100}%`}}/></div>
    <p className="topoloni-goat-help">Ogni mazzo deve contenere esattamente 12 Truppe, 5 Spell e 3 Eventi. Le Spell possono includere carte di rarità Omega Outnumbered, come Non si molla: la rarità non determina da sola il tipo carta, che dipende dal game_type del catalogo. Per ogni singola Spell e per ogni singolo Evento è consentita una sola copia: le cinque Spell e i tre Eventi devono quindi essere tutti differenti. Il Commander Profetica Outnumbered è separato dal mazzo e non va confuso con le carte Omega Outnumbered, che possono essere Spell oppure Eventi secondo il game_type. Le carte Special sono esclusivamente da collezione e non hanno alcun ruolo nel gioco; Reiner che caga è esclusa dal gioco.</p>
    <div className="topoloni-goat-builder-section">
     <div className="topoloni-goat-section-heading"><div><p className="topoloni-goat-eyebrow">SELEZIONE PERSONAGGI · ARCADE</p><h3>Choose your fighter</h3><small>18 personaggi, rappresentati dalla miniatura della propria Profetica. Seleziona un personaggio per aggiungere il suo quartetto completo; i ritratti oscurati non sono ancora disponibili nella tua collezione.</small></div><span className="topoloni-goat-section-count">{composition.troops}/12</span></div>
     <div className="topoloni-goat-character-grid">{troopFamilies.map(group=>{
      const troopsOutsideFamily=composition.troops-group.selectedCopies*4;
      const roomForQuartets=Math.max(0,Math.floor((REQUIRED_TROOPS-troopsOutsideFamily)/4));
      const maxSelectable=Math.min(group.availableCopies,roomForQuartets);
      const canAdd=group.complete&&group.selectedCopies<maxSelectable;
      const isSelected=group.selectedCopies>0;
      const preview=group.profeticaPreview;
      const src=preview?.storage_path?(images[getGameImagePath(preview.storage_path,gameImageQuality)]||images[getGoatThumbnailPath(preview.storage_path)]||images[preview.storage_path]):"";
      const tooltip=group.complete?group.availableCopies>0?`Quartetto completo · ${group.availableCopies} copia/e disponibili`:"Quartetto completo, ma copie già impegnate":`Bloccato · completa il quartetto per sbloccare ${group.family}`;
      return <div className={`topoloni-goat-character-slot ${group.complete?"is-unlocked":"is-locked"} ${isSelected?"is-selected":""}`} key={group.family}>
       <button type="button" className="topoloni-goat-character-select" title={tooltip} onClick={()=>openCardDetails(preview||group.orderedCards.find(Boolean),[...(preview?[preview]:[]),...group.orderedCards.filter(Boolean)])}>
        <span className="topoloni-goat-character-art">{src?<img src={src} alt={preview?.name||group.family} loading="lazy" decoding="async"/>:<span className="topoloni-goat-character-placeholder">?</span>}
         {!group.complete&&<span className="topoloni-goat-character-lock">LOCKED</span>}
         {group.complete&&<span className="topoloni-goat-character-ready">READY</span>}
         {isSelected&&<span className="topoloni-goat-character-picked">×{group.selectedCopies}</span>}
        </span>
        <strong>{group.family}</strong>
        <small>{preview?.name||"Profetica"}</small>
       </button>
       <button type="button" className="topoloni-goat-character-pick" disabled={!group.complete||(!isSelected&&!canAdd)} onClick={()=>setFamilyCopies(group,isSelected?group.selectedCopies-1:1)}>{isSelected?"Rimuovi quartetto":"Aggiungi quartetto"}</button>
       {isSelected&&<div className="topoloni-goat-character-controls"><button type="button" disabled={group.selectedCopies<=0} aria-label={`Rimuovi una copia di ${group.family}`} onClick={()=>setFamilyCopies(group,group.selectedCopies-1)}>−</button><span>×{group.selectedCopies}</span><button type="button" disabled={!canAdd} aria-label={`Aggiungi una copia di ${group.family}`} onClick={()=>setFamilyCopies(group,group.selectedCopies+1)}>+</button></div>}
      </div>;
     })}</div>
    </div>
    <div className="topoloni-goat-builder-section">
     <div className="topoloni-goat-section-heading"><div><p className="topoloni-goat-eyebrow">SEZIONE 2</p><h3>Spell</h3><small>Seleziona cinque Spell differenti: una sola copia per ciascuna carta.</small></div><span className="topoloni-goat-section-count">{composition.spells}/5</span></div>
     {spellCards.length?renderCardRows(spellCards):<p className="topoloni-goat-empty">Non hai Spell disponibili nella collezione.</p>}
    </div>
    <div className="topoloni-goat-builder-section">
     <div className="topoloni-goat-section-heading"><div><p className="topoloni-goat-eyebrow">SEZIONE 3</p><h3>Eventi</h3><small>Seleziona tre Eventi differenti: una sola copia per ciascuna carta.</small></div><span className="topoloni-goat-section-count">{composition.events}/3</span></div>
     {eventCards.length?renderCardRows(eventCards):<p className="topoloni-goat-empty">Non hai Eventi disponibili nella collezione.</p>}
    </div>
    <div className="topoloni-goat-builder-actions"><button className="topoloni-goat-primary" disabled={saving||!compositionValid||!name.trim()||!commanderId||!commanderCard} onClick={save}>{saving?"Salvataggio…":editId?"Salva modifiche":"Salva mazzo"}</button><button className="topoloni-goat-secondary" onClick={editId?cancelEdit:()=>{setDraft({});setCommanderId("");setName("Nuovo mazzo");setEditId(null);}}>{editId?"Annulla modifica":"Nuovo mazzo"}</button></div>
   </section>
   <aside className="topoloni-goat-panel topoloni-goat-saved-panel"><div className="topoloni-goat-panel-heading"><div><p className="topoloni-goat-eyebrow">COLLEZIONE PERSONALE</p><h2>Mazzi salvati</h2></div><span className="topoloni-goat-counter">{decks.length}</span></div>
    {decks.map(d=><article className="topoloni-goat-saved-deck" key={d.id}><div><strong>{d.name}</strong><small>{d.card_count} carte · Commander: {cards.find(c=>c.id===d.commander_card_id)?.name || (d.commander_card_id?"Profetica Outnumbered":"da scegliere")}</small></div><div className="topoloni-goat-saved-actions"><button type="button" onClick={()=>openBoard(d)}>Apri</button><button type="button" aria-label={"Modifica il mazzo "+d.name} onClick={()=>void edit(d)}>Modifica</button><button type="button" onClick={()=>void remove(d.id)}>Elimina</button></div></article>)}{!decks.length&&<p className="topoloni-goat-empty">Nessun mazzo salvato.</p>}
   </aside>
  </div>:view==="multiplayer"?<TopoloniGoatMultiplayerLobby decks={decks} match={multiplayerMatch} onMatchChange={handleMultiplayerMatchChange} onStartMatch={startMultiplayerMatch} onOpenBoard={openMultiplayerBoard} onLeaveMatch={leaveMultiplayerRoom} starting={multiplayerStarting}/>:view==="board"?<section className={"topoloni-goat-board-wrap" + (matchState ? " has-active-match" : "")}><div className="topoloni-goat-board-heading"><div><p className="topoloni-goat-eyebrow">TAVOLO DI GIOCO</p><h2>Plancia Topoloni Goat</h2></div><span>{matchState?"PARTITA ATTIVA":"ANTEPRIMA STRUTTURALE"}</span></div>
  {multiplayerMatch&&["active","finished"].includes(multiplayerMatch.status)?<div className="topoloni-goat-match-start is-online-match">
   <div><strong>PARTITA ONLINE · {multiplayerMatch.invite_code}</strong><p>Sincronizzazione attiva tra {multiplayerMatch.host_username||"Host"} e {multiplayerMatch.guest_username||"Ospite"}.</p></div>
   <button type="button" className="topoloni-goat-secondary" onClick={exitMultiplayerBoard}>Torna alla stanza</button>
   <button type="button" className="topoloni-goat-secondary" onClick={()=>void leaveMultiplayerRoom()}>Esci dalla sessione</button>
  </div>:<div className="topoloni-goat-match-start">
   <label>MAZZO · GIOCATORE 1<select value={matchDeckId} onChange={e=>setMatchDeckId(e.target.value)}><option value="">Seleziona un mazzo…</option>{decks.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
   <label>MAZZO · GIOCATORE 2<select value={opponentDeckId} onChange={e=>setOpponentDeckId(e.target.value)}><option value="">Seleziona un mazzo…</option>{decks.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
   <button type="button" className="topoloni-goat-primary" disabled={!decks.length} onClick={startLocalMatch}>{matchState?"Riavvia partita locale":"Avvia partita locale"}</button>
   {matchState?<button type="button" className="topoloni-goat-secondary" onClick={()=>{clearSavedLocalMatch();setMatchState(null);setViewerPlayerId(null);setNotice("Sessione locale chiusa.");}}>Chiudi sessione</button>:null}
   <p>Modalità di test a due giocatori sullo stesso dispositivo. Ogni volta che cambia la priorità, la schermata passa alla mano del giocatore che deve agire. Non è ancora una partita online tra account diversi.</p>
  </div>}
  {!matchState && <div className="topoloni-goat-board">
   <section className="topoloni-goat-field opponent">
    <div className="topoloni-goat-field-title">AVVERSARIO</div>
    <div className="topoloni-goat-aura-bar"><span>AURA</span><strong>0</strong><div className="topoloni-goat-aura-track"><i /></div><small>punti disponibili · anteprima</small></div>
    <div className="topoloni-goat-board-outer opponent">
     <div className="topoloni-goat-deck-pile"><span>MAZZO</span><strong>20</strong><small>Pesca</small></div>
     <div className="topoloni-goat-shields" role="img" aria-label="Tre scudi del giocatore" title="Tre scudi">
     {[1,2,3].map(n=><svg key={n} viewBox="0 0 24 26" aria-hidden="true"><path d="M12 1.8 21 5.4v7.1c0 5.3-3.8 8.8-9 11.6-5.2-2.8-9-6.3-9-11.6V5.4z"/><path d="m8.2 12.8 2.5 2.4 5.2-5.5"/></svg>)}
     <small>SCUDI · 3</small>
    </div>
     <div className="topoloni-goat-graveyard"><span>CIMITERO</span><strong>0</strong></div>
    </div>
    <div className="topoloni-goat-board-inner opponent">
     <div className="topoloni-goat-commander-slot"><span>COMMANDER</span><small>Zona avversario · passiva + ingresso</small></div>
     <div className="topoloni-goat-troop-row">{[1,2,3].map(n=><div className="topoloni-goat-troop-slot" key={n}><strong>{n}</strong><span>TRUPPA</span></div>)}</div>
     <div className="topoloni-goat-spell-slot"><span>MAGIA</span><small>Slot Spell</small></div>
    </div>
    <div className="topoloni-goat-preview-hand opponent">
     <span>MANO</span><div>{Array.from({length:4},(_,i)=><img key={i} src={import.meta.env.BASE_URL + "topoloni-goat-card-back.svg"} alt="" loading="eager" decoding="async" />)}</div>
    </div>
    <div className="topoloni-goat-board-caption">Commander · 3 slot Truppa · Magia</div>
   </section>
   <div className="topoloni-goat-event-zone"><span>ZONA EVENTO</span><small>Zona condivisa tra i due giocatori</small></div>
   <section className="topoloni-goat-field player">
    <div className="topoloni-goat-field-title">IL TUO CAMPO</div>
    <div className="topoloni-goat-aura-bar"><span>AURA</span><strong>0</strong><div className="topoloni-goat-aura-track"><i /></div><small>punti disponibili · anteprima</small></div>
    <div className="topoloni-goat-board-inner player">
     <div className="topoloni-goat-spell-slot"><span>MAGIA</span><small>Slot Spell</small></div>
     <div className="topoloni-goat-troop-row">{[1,2,3].map(n=><div className="topoloni-goat-troop-slot" key={n}><strong>{n}</strong><span>TRUPPA</span></div>)}</div>
     <div className="topoloni-goat-commander-slot"><span>COMMANDER</span><strong>{commanderCard?.name||"Da selezionare"}</strong><small>Passiva + abilità all'ingresso</small></div>
    </div>
    <div className="topoloni-goat-board-outer player"><div className="topoloni-goat-graveyard"><span>CIMITERO</span><strong>0</strong></div><div className="topoloni-goat-shields" role="img" aria-label="Tre scudi del giocatore" title="Tre scudi">
     {[1,2,3].map(n=><svg key={n} viewBox="0 0 24 26" aria-hidden="true"><path d="M12 1.8 21 5.4v7.1c0 5.3-3.8 8.8-9 11.6-5.2-2.8-9-6.3-9-11.6V5.4z"/><path d="m8.2 12.8 2.5 2.4 5.2-5.5"/></svg>)}
     <small>SCUDI · 3</small>
    </div><div className="topoloni-goat-deck-pile"><span>MAZZO</span><strong>20</strong><small>Pesca</small></div>
    </div>
    <div className="topoloni-goat-preview-hand player">
     <span>MANO</span><div>{Array.from({length:4},(_,i)=><img key={i} src={import.meta.env.BASE_URL + "topoloni-goat-card-back.svg"} alt="" loading="eager" decoding="async" />)}</div>
    </div>
    <div className="topoloni-goat-board-caption">Magia · 3 slot Truppa · Commander</div>
   </section>
  </div>}{!matchState&&<p className="topoloni-goat-help">Questa è l’anteprima strutturale della plancia. Avvia una sessione locale per vedere stato, mano, campo e cronaca collegati al motore.</p>}{matchState&&<TopoloniGoatMatchErrorBoundary onReset={multiplayerMatch?.id?exitMultiplayerBoard:handleDeleteSavedMatch}><TopoloniGoatMatchUI key={matchSessionId} gameState={matchState} playerId={viewerPlayerId} imageUrls={images} onResultAnimationComplete={multiplayerMatch?.status==="finished"?leaveMultiplayerRoom:undefined} onMulligan={handleMulligan} onPlayTroop={handlePlayTroop} onPlaySpell={handlePlaySpell} onPlayEvent={handlePlayEvent} onActivateEventTurnEffect={handleActivateEventTurnEffect} onActivateEventAbility={handleActivateEventAbility} onActivateCommanderAbility={handleActivateCommanderAbility} onActivateCommanderFieldAbility={handleActivateCommanderFieldAbility} onActivateTroopAbility={handleActivateTroopAbility} onResolveScartaLaPrigioneChoice={handleResolveScartaLaPrigioneChoice} onResolveBeraKumaGraveyardChoice={handleResolveBeraKumaGraveyardChoice} onResolveGiorgiaDarcoDrawChoice={handleResolveGiorgiaDarcoDrawChoice} onResolveReStregoneDrawChoice={handleResolveReStregoneDrawChoice} onResolveVulloTrumpoChoice={handleResolveVulloTrumpoChoice} onCommanderEntersField={handleCommanderEntersField} onResolveTroopDefenseAbility={handleResolveTroopDefenseAbility} onEndTurn={handleEndTurn} onTurnTimeout={handleTurnTimeout} onSurrender={handleSurrender} onAttack={handleAttack} onPassPriority={handlePassPriority} onBeginBattlePhase={handleBeginBattlePhase} onSkipBattlePhase={handleSkipBattlePhase} onFinishBattlePhase={handleFinishBattlePhase} /></TopoloniGoatMatchErrorBoundary>}</section>:<TopoloniGoatRulebook />}
  {detailCard&&<TopoloniGoatCardDetailDialog card={detailCard} imageUrls={images} onClose={()=>{setDetailCard(null);setDetailVariants([]);}} cardVariants={detailVariants} onSelectVariant={selectDetailVariant}/>}
 </section>;
}