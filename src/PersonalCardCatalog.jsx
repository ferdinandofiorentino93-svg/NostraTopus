import {useEffect,useMemo,useRef,useState} from "react";
import {supabase} from "./lib/supabase";
import "./personal-card-catalog.css";
const BUCKET="collectible-cards",TOTAL=90;
const LABEL={"non-dignitosa":"Non Dignitosa",dignitosa:"Dignitosa",cmp:"CMP",profetica:"Profetica",indegna:"Indegna",omega:"Omega",forbidden:"Forbidden"};
const REWARD={"non-dignitosa":2,dignitosa:20,cmp:50,profetica:100};
const numbered=(cards)=>(cards||[]).filter(c=>Number(c.public_number)>=1&&Number(c.public_number)<=90);
const img=(p)=>p&&supabase?supabase.storage.from(BUCKET).getPublicUrl(p).data.publicUrl:"";
export default function PersonalCardCatalog({onWalletUpdate}){
 const[cards,setCards]=useState([]),[copies,setCopies]=useState([]),[qty,setQty]=useState({}),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(""),[notice,setNotice]=useState(""),[viewerIndex,setViewerIndex]=useState(null);
 const touchStartX=useRef(null);
 async function load(){if(!supabase){setError("Connessione al catalogo non disponibile.");setLoading(false);return;}setLoading(true);setError("");try{const[a,b]=await Promise.all([supabase.from("collectible_cards").select("id,name,public_number,rarity_key,storage_path").order("public_number"),supabase.from("user_collectible_cards").select("card_id,quantity")]);if(a.error)throw a.error;if(b.error)throw b.error;setCards(a.data||[]);setCopies(b.data||[]);}catch(e){setError(e.message||"Errore caricamento collezione.");}finally{setLoading(false);}}
 useEffect(()=>{load();},[]);
 const nums=useMemo(()=>numbered(cards),[cards]),owned=useMemo(()=>new Map((copies||[]).map(x=>[x.card_id,Number(x.quantity)||0])),[copies]),byNum=useMemo(()=>new Map(nums.map(c=>[Number(c.public_number),c])),[nums]);
 const viewerCards=useMemo(()=>cards.filter(c=>(owned.get(c.id)||0)>0).slice().sort((a,b)=>{const an=a.public_number==null?Number.MAX_SAFE_INTEGER:Number(a.public_number),bn=b.public_number==null?Number.MAX_SAFE_INTEGER:Number(b.public_number);return an-bn||String(a.name||"").localeCompare(String(b.name||""));}),[cards,owned]);
 const activeViewerCard=viewerIndex===null?null:viewerCards[viewerIndex]||null;
 useEffect(()=>{if(viewerIndex===null)return;const oldOverflow=document.body.style.overflow;document.body.style.overflow="hidden";const handleKeyDown=event=>{if(event.key==="Escape")setViewerIndex(null);else if(event.key==="ArrowRight")setViewerIndex(current=>current===null?null:(current+1)%viewerCards.length);else if(event.key==="ArrowLeft")setViewerIndex(current=>current===null?null:(current-1+viewerCards.length)%viewerCards.length);};window.addEventListener("keydown",handleKeyDown);return()=>{document.body.style.overflow=oldOverflow;window.removeEventListener("keydown",handleKeyDown);};},[viewerIndex,viewerCards.length]);
 const slots=Array.from({length:TOTAL},(_,i)=>{const n=i+1,c=byNum.get(n)||null,q=c?owned.get(c.id)||0:0;return{n,c,q,status:!c?"upcoming":q?"owned":"missing"};});
 const ownedCount=nums.filter(c=>(owned.get(c.id)||0)>0).length,totalCopies=copies.reduce((s,x)=>s+(Number(x.quantity)||0),0);
 const positionsToLoad=Math.max(0,TOTAL-nums.filter(c=>c.storage_path&&c.storage_path.trim()).length);
 const burnable=cards.filter(c=>REWARD[c.rarity_key]).map(c=>({...c,dups:Math.max(0,(owned.get(c.id)||0)-1),reward:REWARD[c.rarity_key]})).filter(c=>c.dups>0);
 const specials=cards.filter(c=>c.rarity_key==="indegna"&&c.public_number==null);
 const forbidden=cards.find(c=>c.rarity_key==="forbidden"&&Number(c.public_number)===91)||null;
 const forbiddenOwned=forbidden?(owned.get(forbidden.id)||0):0;
 function openViewer(cardId){const index=viewerCards.findIndex(card=>card.id===cardId);if(index>=0)setViewerIndex(index);}
 function moveViewer(direction){setViewerIndex(current=>current===null?null:(current+direction+viewerCards.length)%viewerCards.length);}
 function handleViewerTouchStart(event){touchStartX.current=event.changedTouches?.[0]?.screenX??null;}
 function handleViewerTouchEnd(event){const start=touchStartX.current,end=event.changedTouches?.[0]?.screenX;touchStartX.current=null;if(start===null||end===undefined)return;const delta=end-start;if(Math.abs(delta)>45)moveViewer(delta<0?1:-1);}
 async function burn(c){const n=Number(qty[c.id]??c.dups);if(busy)return;if(!supabase){setError("Connessione al catalogo non disponibile.");return;}if(!Number.isInteger(n)||n<1||n>c.dups){setError("Quantità doppioni non valida.");return;}setBusy(true);setError("");setNotice("");try{const{data,error:e}=await supabase.rpc("burn_collectible_duplicates",{p_card_id:c.id,p_quantity:n});if(e)throw e;if(!data||data.card_id!==c.id||!Number.isInteger(Number(data.remaining_quantity))||!Number.isFinite(Number(data.aura_earned)))throw new Error("Il server non ha confermato la conversione. Aggiorna il catalogo prima di riprovare.");await load();await onWalletUpdate?.();setNotice(`Convertiti ${n} doppion${n===1?"e":"i"} di ${c.name}: +${data.aura_earned} Punti Aura. Saldo e collezione aggiornati.`);}catch(e){setError(e?.message||e?.details||"Conversione non riuscita. Riprova.");}finally{setBusy(false);}}
 return <section className="dashboard-section personal-card-catalog">
 <div className="section-title-row personal-card-catalog-heading"><div><p className="section-kicker">BEFORE THE K.O. · ALBUM PERSONALE</p><h2>Il mio catalogo</h2><p className="section-hint">Tocca una carta che possiedi per aprirla a schermo intero e sfogliare tutta la tua collezione.</p></div><button className="personal-catalog-refresh" onClick={load} disabled={loading||busy}>{loading?"Aggiornamento…":"Aggiorna catalogo"}</button></div>
 <div className="personal-catalog-stats"><article className="personal-catalog-stat"><span>CARTE NUMERATE POSSEDUTE</span><strong>{ownedCount}<small> / {nums.length}</small></strong></article><article className="personal-catalog-stat"><span>CARTE MANCANTI</span><strong>{Math.max(0,nums.length-ownedCount)}</strong></article><article className="personal-catalog-stat"><span>POSIZIONI DA CARICARE</span><strong>{positionsToLoad}<small> / 90</small></strong></article><article className="personal-catalog-stat"><span>COPIE TOTALI</span><strong>{totalCopies}</strong></article></div>
 <div className="personal-catalog-progress"><div className="personal-catalog-progress-copy"><strong>Completamento collezione numerata</strong><span>{ownedCount} di {nums.length}</span></div><div className="personal-catalog-progress-track"><span style={{width:(nums.length?ownedCount/nums.length*100:0)+"%"}}/></div><small>Indegna, Omega e Forbidden sono protette; Indegna non occupa una posizione numerata.</small></div>
 {error&&<div className="personal-catalog-error" role="alert">{error}</div>}{notice&&<div className="personal-catalog-success" role="status">{notice}</div>}
 {loading?<div className="loading-panel">Caricamento album…</div>:<>
 <div className="personal-catalog-grid">{slots.map(({n,c,q,status})=><article key={n} className={`personal-catalog-card-slot ${status} ${c?"rarity-"+c.rarity_key:""}`}><div className="personal-catalog-art">{c?.storage_path&&status==="owned"?<img src={img(c.storage_path)} alt={c.name}/>:<div className="personal-catalog-empty-art"><span>{c?"✧":"＋"}</span></div>}{c&&q>0&&<button type="button" className="personal-catalog-view-trigger" aria-label={`Apri ${c.name} a schermo intero`} onClick={()=>openViewer(c.id)}><span aria-hidden="true">⤢</span></button>}<span className="personal-catalog-number">{String(n).padStart(2,"0")}</span></div><div className="personal-catalog-card-info"><strong>{!c?"In arrivo":status==="owned"?c.name:"Carta non scoperta"}</strong>{c&&<small className={`personal-catalog-rarity rarity-${c.rarity_key}`}>{LABEL[c.rarity_key]}</small>}<span className={`personal-catalog-state state-${status}`}>{status==="owned"?`Posseduta ×${q}`:status==="missing"?"Mancante":"Da caricare"}</span></div></article>)}</div>
 {forbidden&&<section className="personal-catalog-specials personal-catalog-forbidden"><p className="section-kicker">FUORI DAL BINGO · RARITÀ UNICA</p><h3>91 · Forbidden</h3><article className="personal-catalog-special-card rarity-forbidden"><div className="personal-catalog-special-art">{forbidden.storage_path&&forbiddenOwned>0?<img src={img(forbidden.storage_path)} alt="Forbidden #91"/>:<span>⛧</span>}{forbiddenOwned>0&&<button type="button" className="personal-catalog-view-trigger" aria-label="Apri Forbidden a schermo intero" onClick={()=>openViewer(forbidden.id)}><span aria-hidden="true">⤢</span></button>}<b>#91</b></div><strong>{forbiddenOwned>0?forbidden.name:"Carta non scoperta"}</strong><span>{forbiddenOwned>0?`Posseduta ×${forbiddenOwned}`:forbidden.storage_path?"NON ANCORA SCOPERTA":"ILLUSTRAZIONE IN ATTESA"}</span></article></section>}
 {specials.length>0&&<section className="personal-catalog-specials"><p className="section-kicker">FUORI NUMERAZIONE</p><h3>Carte Indegna</h3><div className="personal-catalog-special-grid">{specials.map(c=><article className="personal-catalog-special-card" key={c.id}><div className="personal-catalog-special-art">{c.storage_path?<img src={img(c.storage_path)} alt={c.name}/>: "✧"}{(owned.get(c.id)||0)>0&&<button type="button" className="personal-catalog-view-trigger" aria-label={`Apri ${c.name} a schermo intero`} onClick={()=>openViewer(c.id)}><span aria-hidden="true">⤢</span></button>}</div><strong>{(owned.get(c.id)||0)>0?c.name:"Carta non scoperta"}</strong><span>NON BRUCIABILE</span></article>)}</div></section>}
 </>}
 <section className="personal-catalog-burn"><p className="section-kicker">ABILITÀ DI COLLEZIONE</p><h3>Brucia doppioni</h3><p>Converti le copie in eccesso in Punti Aura, mantenendo almeno una copia.</p><div className="personal-catalog-burn-rates"><span>Non Dignitosa <b>2 Aura</b></span><span>Dignitosa <b>20 Aura</b></span><span>CMP <b>50 Aura</b></span><span>Profetica <b>100 Aura</b></span></div><p>Indegna, Omega e Forbidden non possono essere bruciate.</p>
 {burnable.length?<div className="personal-catalog-burn-list">{burnable.map(c=>{const selected=Math.min(c.dups,Math.max(1,Number(qty[c.id]??c.dups)));return <article className="personal-catalog-burn-row" key={c.id}><div className="personal-catalog-burn-card"><div className="personal-catalog-burn-thumb">{c.storage_path?<img src={img(c.storage_path)} alt=""/>:"✧"}</div><div><strong>{c.name}</strong><small>{c.public_number==null?"Senza numero":`#${String(c.public_number).padStart(2,"0")}/${c.rarity_key==="forbidden"?91:90}`} · {LABEL[c.rarity_key]}</small><small>{c.dups} doppioni · {c.reward} Aura ciascuno</small></div></div><div className="personal-catalog-burn-controls"><input aria-label="Copie da bruciare" type="number" min="1" max={c.dups} value={selected} disabled={busy} onChange={e=>setQty(v=>({...v,[c.id]:e.target.value}))}/><button type="button" className="primary" aria-label={`Brucia ${selected} doppioni di ${c.name}`} aria-busy={busy} disabled={busy||selected<1||selected>c.dups} onClick={(event)=>{event.preventDefault();event.stopPropagation();void burn(c);}}>{busy?"Conversione in corso…":`Brucia · +${selected*c.reward} Aura`}</button></div></article>;})}</div>:<p>Nessun doppione convertibile al momento.</p>}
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
      {activeViewerCard.storage_path?<img src={img(activeViewerCard.storage_path)} alt={activeViewerCard.name}/>:<div className="personal-card-viewer-no-art">Illustrazione non disponibile</div>}
     </div>
     <button type="button" className="personal-card-viewer-nav next" aria-label="Carta successiva" disabled={viewerCards.length<2} onClick={()=>moveViewer(1)}>›</button>
    </div>
    <footer className="personal-card-viewer-details">
     <div className="personal-card-viewer-copy">
      <span>{activeViewerCard.public_number==null?"CARTA SPECIALE":`#${String(activeViewerCard.public_number).padStart(2,"0")}`}</span>
      <h2>{activeViewerCard.name}</h2>
      <small>{LABEL[activeViewerCard.rarity_key]||activeViewerCard.rarity_key} · Posseduta ×{owned.get(activeViewerCard.id)||1}</small>
     </div>
     <div className="personal-card-viewer-hint">Usa ← → o scorri per sfogliare</div>
    </footer>
   </div>
  </div>
 )}
 </section>;
}
