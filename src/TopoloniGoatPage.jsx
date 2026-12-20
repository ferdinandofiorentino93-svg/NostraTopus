import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabase";
import "./topoloni-goat.css";

const MAX_CARDS = 20;
const SIDES = [{ id:"opponent",label:"AVVERSARIO" },{ id:"player",label:"IL TUO CAMPO" }];
const label = c => Number(c.public_number)>=1&&Number(c.public_number)<=90 ? `#${String(c.public_number).padStart(2,"0")}` : c.rarity_key==="omega" ? "OMEGA OUTNUMBERED" : "PROFETICA OUTNUMBERED";

export default function TopoloniGoatPage(){
 const[cards,setCards]=useState([]),[decks,setDecks]=useState([]),[draft,setDraft]=useState({}),[name,setName]=useState("Nuovo mazzo"),[editId,setEditId]=useState(null),[view,setView]=useState("decks"),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState(""),[images,setImages]=useState({});
 const count=useMemo(()=>Object.values(draft).reduce((s,n)=>s+Number(n||0),0),[draft]);
 const selected=useMemo(()=>cards.filter(c=>Number(draft[c.id])>0),[cards,draft]);
 const load=useCallback(async()=>{
  setLoading(true);setError("");
  try{
   const[a,b]=await Promise.all([supabase.rpc("get_topoloni_goat_owned_cards"),supabase.from("topoloni_goat_decks").select("*").order("updated_at",{ascending:false})]);
   if(a.error)throw a.error;if(b.error)throw b.error;
   setCards(a.data||[]);setDecks(b.data||[]);
   const paths=[...new Set((a.data||[]).filter(c=>c.storage_path).map(c=>c.storage_path))];
   if(paths.length){const{data}=await supabase.storage.from("collectible-cards").createSignedUrls(paths,3600);const next={};(data||[]).forEach((x,i)=>{if(x?.signedUrl)next[x.path||paths[i]]=x.signedUrl;});setImages(next);}else setImages({});
  }catch(e){setError(e.message||"Errore caricamento carte e mazzi.");}finally{setLoading(false);}
 },[]);
 useEffect(()=>{load();},[load]);
 function edit(deck){setDraft(Object.fromEntries((deck.cards||[]).map(x=>[x.card_id,Number(x.quantity)])));setName(deck.name);setEditId(deck.id);setView("decks");}
 function setQty(card,n){setDraft(old=>{const next={...old};const q=Math.max(0,Math.min(Number(n)||0,Number(card.quantity)||0));if(q)next[card.id]=q;else delete next[card.id];return next;});}
 async function save(){if(count<1||count>20)return;setSaving(true);setError("");setNotice("");try{const{error:e}=await supabase.rpc("save_topoloni_goat_deck",{p_name:name,p_cards:selected.map(c=>({card_id:c.id,quantity:Number(draft[c.id])})),p_deck_id:editId});if(e)throw e;setNotice("Mazzo salvato e verificato rispetto alla tua collezione.");setEditId(null);await load();}catch(e){setError(e.message||"Salvataggio non riuscito.");}finally{setSaving(false);}}
 async function remove(id){if(!window.confirm("Eliminare questo mazzo?"))return;const{error:e}=await supabase.rpc("delete_topoloni_goat_deck",{p_deck_id:id});if(e)setError(e.message);else{setNotice("Mazzo eliminato.");await load();}}
 function openBoard(deck){setDraft(Object.fromEntries((deck.cards||[]).map(x=>[x.card_id,Number(x.quantity)])));setName(deck.name);setEditId(deck.id);setView("board");}
 return <section className="topoloni-goat-page">
  <header className="topoloni-goat-hero"><div className="topoloni-goat-emblem"><span>♛</span><small>TCG</small></div><div className="topoloni-goat-hero-copy"><p className="section-kicker">NOSTRATOPUS · AREA RISERVATA</p><h1>Topoloni <span>Goat</span></h1><p>Il TCG dei Topoloni. Costruiamo il gioco un tassello alla volta.</p><div className="topoloni-goat-status"><span/> IN SVILUPPO · SOLO AMMINISTRATORE E VULEX</div></div></header>
  <nav className="topoloni-goat-tabs"><button className={view==="decks"?"active":""} onClick={()=>setView("decks")}>I miei mazzi</button><button className={view==="board"?"active":""} onClick={()=>setView("board")}>Plancia di gioco</button></nav>
  {notice&&<div className="topoloni-goat-notice">{notice}</div>}{error&&<div className="topoloni-goat-error">{error}</div>}
  {loading?<div className="topoloni-goat-loading">Caricamento carte e mazzi…</div>:view==="decks"?<div className="topoloni-goat-builder-layout">
   <section className="topoloni-goat-panel"><div className="topoloni-goat-panel-heading"><div><p className="topoloni-goat-eyebrow">DECK BUILDER</p><h2>{editId?"Modifica mazzo":"Crea un mazzo"}</h2></div><span className="topoloni-goat-counter">{count}/20</span></div>
    <label className="topoloni-goat-field">Nome del mazzo<input value={name} maxLength={40} onChange={e=>setName(e.target.value)}/></label><div className="topoloni-goat-deck-meter"><span style={{width:`${count/20*100}%`}}/></div>
    <p className="topoloni-goat-help">Solo carte possedute: numerate da 1 a 90, Profetiche e Omega Outnumbered. Forbidden è esclusa.</p>
    <div className="topoloni-goat-owned-list">{cards.map(c=>{const q=Number(draft[c.id])||0,src=c.storage_path?images[c.storage_path]:"";return <article className="topoloni-goat-owned-card" key={c.id}><div className="topoloni-goat-card-thumb">{src?<img src={src} alt=""/>:"🃏"}</div><div className="topoloni-goat-card-copy"><strong>{c.name}</strong><small>{label(c)} · possedute: {c.quantity}</small></div><div className="topoloni-goat-quantity"><button disabled={!q} onClick={()=>setQty(c,q-1)}>−</button><strong>{q}</strong><button disabled={q>=Number(c.quantity)||count>=20} onClick={()=>setQty(c,q+1)}>+</button></div></article>;})}{!cards.length&&<p className="topoloni-goat-empty">Non possiedi ancora carte ammesse.</p>}</div>
    <div className="topoloni-goat-builder-actions"><button className="topoloni-goat-primary" disabled={saving||count<1||count>20||!name.trim()} onClick={save}>{saving?"Salvataggio…":"Salva mazzo"}</button><button className="topoloni-goat-secondary" onClick={()=>{setDraft({});setName("Nuovo mazzo");setEditId(null);}}>Nuovo mazzo</button></div>
   </section>
   <aside className="topoloni-goat-panel topoloni-goat-saved-panel"><div className="topoloni-goat-panel-heading"><div><p className="topoloni-goat-eyebrow">COLLEZIONE PERSONALE</p><h2>Mazzi salvati</h2></div><span className="topoloni-goat-counter">{decks.length}</span></div>
    {decks.map(d=><article className="topoloni-goat-saved-deck" key={d.id}><div><strong>{d.name}</strong><small>{d.card_count}/20 carte</small></div><div className="topoloni-goat-saved-actions"><button onClick={()=>openBoard(d)}>Apri</button><button onClick={()=>edit(d)}>Modifica</button><button onClick={()=>remove(d.id)}>Elimina</button></div></article>)}{!decks.length&&<p className="topoloni-goat-empty">Nessun mazzo salvato.</p>}
   </aside>
  </div>:<section className="topoloni-goat-board-wrap"><div className="topoloni-goat-board-heading"><div><p className="topoloni-goat-eyebrow">TAVOLO DI GIOCO</p><h2>Plancia Topoloni Goat</h2></div><span>ANTEPRIMA STRUTTURALE</span></div><div className="topoloni-goat-board">
   <section className="topoloni-goat-field opponent"><div className="topoloni-goat-field-title">AVVERSARIO</div><div className="topoloni-goat-deck-column"><div className="topoloni-goat-graveyard"><span>CIMITERO</span><strong>0</strong></div><div className="topoloni-goat-deck-pile"><span>MAZZO</span><strong>20</strong><small>Pesca</small></div></div><div className="topoloni-goat-troop-row">{[1,2,3].map(n=><div className="topoloni-goat-troop-slot" key={n}><strong>{n}</strong><span>TRUPPA</span></div>)}</div><div className="topoloni-goat-spell-slot"><span>SPELL</span><small>Slot spell</small></div><div className="topoloni-goat-board-caption">3 slot truppe · 1 slot spell</div></section>
   <div className="topoloni-goat-event-zone"><span>ZONA EVENTO</span><small>Zona condivisa tra i due giocatori</small></div>
   <section className="topoloni-goat-field player"><div className="topoloni-goat-field-title">IL TUO CAMPO</div><div className="topoloni-goat-deck-column"><div className="topoloni-goat-graveyard"><span>CIMITERO</span><strong>0</strong></div><div className="topoloni-goat-deck-pile"><span>MAZZO</span><strong>20</strong><small>Pesca</small></div></div><div className="topoloni-goat-troop-row">{[1,2,3].map(n=><div className="topoloni-goat-troop-slot" key={n}><strong>{n}</strong><span>TRUPPA</span></div>)}</div><div className="topoloni-goat-spell-slot"><span>SPELL</span><small>Slot spell</small></div><div className="topoloni-goat-board-caption">3 slot truppe · 1 slot spell</div></section>
  </div><p className="topoloni-goat-help">La plancia definisce solo le zone. Pesca, turni, schieramento, combattimento ed effetti verranno stabiliti insieme.</p></section>}
 </section>;
}
