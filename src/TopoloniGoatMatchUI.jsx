import { canTroopAttack, getTroopAttackAllowance, getSpellActivationTiming, getEffectiveOmegaValue, isWomanTroop, hasPlayableBattleSpell } from "./topoloni-goat-engine.js";
import { isBattlePopupPhase, shouldSuppressBattlePopup } from "./topoloni-goat-presentation.js";
import { getTopoloniGoatCardThumbnailUrl, getTopoloniGoatCardOriginalUrl } from "./lib/topoloniGoatImages.js";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";

const PHASE_LABELS = {
  setup: "Preparazione", turn_start: "Inizio turno", resource: "Fase Aura",
  draw: "Pescata", main: "Fase principale", main_1: "Prima fase principale",
  battle_phase: "Fase battaglia", main_2: "Seconda fase principale",
  battle: "Fase battaglia", battle_response: "Risposta al combattimento",
  combat: "Combattimento", resolution: "Risoluzione", turn_end: "Fine turno",
  result: "Esito della partita", effect: "Risoluzione effetto"
};

function cardDescription(card) {
  return String(card?.goat_effect_description ?? card?.description ?? card?.effect_description
    ?? card?.effect_text ?? card?.ability_description ?? card?.rules_text ?? card?.oracle_text ?? "").trim();
}

function commanderEffectSections(card, description) {
  if (cardType(card) !== "commander" || !description) return null;
  const outside = /Fuori dal campo\s*:/i.exec(description);
  const inside = /In campo(?:\s*·\s*[^:]+)?\s*:/i.exec(description);
  if (!outside || !inside || outside.index >= inside.index) return null;

  return {
    introduction: description.slice(0, outside.index).trim(),
    outside: description.slice(outside.index + outside[0].length, inside.index).trim(),
    inside: description.slice(inside.index + inside[0].length).trim()
  };
}

function cardType(card) {
  const type = String(card?.gameType ?? card?.game_type ?? card?.topoloni_goat_type ?? card?.type ?? "").trim().toLowerCase();
  if (type === "troop" || type === "truppa") return "troop";
  if (type === "spell") return "spell";
  if (type === "event" || type === "evento") return "event";
  if (type === "commander") return "commander";
  if (type === "excluded") return "excluded";
  if (type) return "";
  if (String(card?.rarity_key || "").toLowerCase().includes("omega")) return "event";
  if (String(card?.rarity_key || "").toLowerCase() === "forbidden") return "";
  return card?.rarity_key ? "troop" : "";
}


function getFirstFreeTroopSlot(player) {
  const commanderSlot = player?.commander?.zone === "field" && Number.isInteger(player.commander.slotIndex)
    ? player.commander.slotIndex
    : -1;
  return (player?.troops || []).findIndex((slot, index) => !slot && index !== commanderSlot);
}

function getFieldCharacterAtSlot(player, slotIndex) {
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= 3) return null;
  if (player?.commander?.zone === "field" && Number(player.commander.slotIndex) === slotIndex) return player.commander.card || null;
  return player?.troops?.[slotIndex] || null;
}

function isSpellActivationEntry(entry) {
  return entry?.type === "card_played" && cardType(entry.card) === "spell";
}

function isSpellResolutionEntry(entry) {
  return entry?.type === "card_resolved" && cardType(entry.card) === "spell";
}

function isSpellPresentationEntry(entry) {
  return isSpellActivationEntry(entry) || isSpellResolutionEntry(entry);
}

function getChefDiceRoll(entry) {
  if (Number.isInteger(entry?.dieRoll)) return entry.dieRoll;
  const match = /Chef a Funghi tira un d4:\s*([1-4])/i.exec(String(entry?.message || ""));
  return match ? Number(match[1]) : null;
}

function isChefDiceRollEntry(entry) {
  return entry?.type === "effect" && getChefDiceRoll(entry) !== null;
}

function getEffectRandomResult(entry) {
  if (entry?.type !== "effect") return null;
  const message = String(entry.message || "");
  const coin = /lancia una moneta:\s*(testa|croce)\b/i.exec(message);
  if (coin) {
    return { kind: "coin", title: "Lancio della moneta", value: coin[1].toUpperCase(), detail: coin[1].toLowerCase() };
  }
  const die = /\b(?:tira|lancia)\s+un\s+d([46])\s*:\s*(\d+)\b/i.exec(message);
  if (die) {
    return { kind: "die", title: "Lancio del D" + die[1], value: die[2] + " / " + die[1], detail: "Risultato " + die[2] + " su " + die[1] };
  }
  return null;
}

function isVisibleEffectEntry(entry) {
  return entry?.type === "effect" && Boolean(String(entry.message || "").trim());
}

function getDestroyedCardsFromEntry(entry) {
  const explicit = Array.isArray(entry?.destroyedCards) ? entry.destroyedCards.filter(Boolean) : [];
  if (explicit.length) return explicit;
  if (entry?.destroyed === true && entry.card) return [entry.card];
  const message = String(entry?.message || "");
  if (!/viene distrutt[oa]|vengono distrutt[ei]|entramb[ie].*distrutt|omega pari/i.test(message)) return [];
  const cards = Array.isArray(entry?.cards) && entry.cards.length ? entry.cards.filter(Boolean) : entry?.card ? [entry.card] : [];
  if (!cards.length) return [];
  if (/entramb[ie]|omega pari/i.test(message)) return cards;
  if (/difensiv/i.test(message)) return cards[1] ? [cards[1]] : [entry.card].filter(Boolean);
  if (/attaccant/i.test(message)) return [cards[0]].filter(Boolean);
  return entry?.card ? [entry.card] : [];
}

function cardTypeLabel(card) {
  return ({ troop: "Truppa", spell: "Spell", event: "Evento", commander: "Commander", excluded: "Esclusa" })[cardType(card)] || "Carta";
}

function cardNumber(card) {
  const number = card?.publicNumber ?? card?.public_number;
  return number == null ? "Outnumbered" : "#" + String(number).padStart(2, "0");
}

function getArcadePresentation(entry, gameState, playerId) {
  if (!entry) return null;
  const phase = String(entry.phase || "");
  const message = String(entry.message || "");
  const card = entry.card || null;
  const rarity = String(card?.rarity_key || "").trim().toLowerCase().replace(/[^a-z0-9-]/g, "");

  if (entry.type === "result" || phase === "result") {
    const outcome = gameState?.winnerId == null ? "draw" : gameState.winnerId === playerId ? "win" : "lose";
    const winnerName = gameState?.players?.find(item => item.id === gameState.winnerId)?.name || "";
    return {
      kind: "result", outcome,
      eyebrow: "MATCH OVER",
      title: outcome === "win" ? "WIN" : outcome === "lose" ? "LOSE" : "DRAW",
      subtitle: winnerName ? (outcome === "draw" ? "Pareggio" : winnerName + " vince la partita") : "Partita terminata",
      durationMs: 2800
    };
  }

  if (entry.type === "warning" && /Tempo scaduto per/i.test(message)) {
    return { kind: "timeout", eyebrow: "TIME UP", title: "TIME OVER", subtitle: "Il turno termina automaticamente", durationMs: 1400 };
  }

  if (phase === "turn_start") {
    return { kind: "phase", eyebrow: "GET READY", title: "ROUND " + (entry.turn || gameState?.turnNumber || 1), subtitle: entry.playerName || "", durationMs: 1450 };
  }
  if (phase === "draw") {
    return { kind: "phase", eyebrow: "AUTOMATIC STEP", title: "DRAW + AURA", subtitle: "Pescata e risorse del turno", durationMs: 1250 };
  }
  if (phase === "main_1") {
    return { kind: "phase", eyebrow: "FIGHTING ROUND", title: "MAIN PHASE I", subtitle: "Preparati a giocare", durationMs: 1300 };
  }
  if (phase === "battle_phase") {
    return { kind: "phase", eyebrow: "FIGHTING ROUND", title: "BATTLE PHASE", subtitle: "Che la battaglia abbia inizio", durationMs: 1400 };
  }
  if (phase === "main_2") {
    return { kind: "phase", eyebrow: "FIGHTING ROUND", title: "MAIN PHASE II", subtitle: "Ultime mosse del turno", durationMs: 1300 };
  }
  if (phase === "turn_end") {
    return { kind: "phase", eyebrow: "ROUND COMPLETE", title: "TURN END", subtitle: entry.playerName || "", durationMs: 1100 };
  }

  if (card && (entry.type === "card_played" || (entry.type === "effect" && /evoca|entra in campo/i.test(message)))) {
    if (cardType(card) === "troop") {
      const rarityLabel = ({
        "non-dignitosa": "NON DIGNITOSA",
        dignitosa: "DIGNITOSA",
        cmp: "CMP",
        profetica: "PROFETICA"
      })[String(card.rarity_key || "").toLowerCase()] || "TRUPPA";
      const rank = ({
        "non-dignitosa": 1,
        dignitosa: 2,
        cmp: 3,
        profetica: 4
      })[String(card.rarity_key || "").toLowerCase()] || 1;
      return {
        kind: "summon", rarity: String(card.rarity_key || "base").toLowerCase().replace(/[^a-z0-9-]/g, ""),
        eyebrow: "CHARACTER SUMMON · TIER " + rank,
        title: "SUMMON",
        subtitle: (card.name || "Nuova Truppa") + " · " + rarityLabel,
        card, durationMs: [1100, 1300, 1550, 1900][rank - 1]
      };
    }
    if (entry.type === "card_played" && cardType(card) === "event") {
      return { kind: "event", eyebrow: "SPECIAL EVENT", title: "EVENT ACTIVATED", subtitle: card.name || "Evento nella Zona Evento", card, durationMs: 1650 };
    }
    if (entry.type === "card_played" && cardType(card) === "spell") {
      return { kind: "spell", eyebrow: "MAGIC ATTACK", title: "SPELL CAST", subtitle: card.name || "Incantesimo", card, durationMs: 1350 };
    }
  }

  if (entry.type === "card_resolved" && cardType(card) === "spell") {
    return { kind: "spell-impact", eyebrow: "MAGIC IMPACT", title: "SPELL RESOLVED", subtitle: card?.name || "Effetto risolto", card, durationMs: 1150 };
  }

  if (entry.type === "effect" && /Evento .* (distrutto|distrutta|e va nel cimitero)/i.test(message)) {
    return { kind: "event-break", eyebrow: "EVENT BREAK", title: "EVENT DESTROYED", subtitle: message, card, durationMs: 1250 };
  }

  if (entry.type === "combat" && /entrambe le Truppe vengono distrutte|Omega pari/i.test(message)) {
    return { kind: "destroy", eyebrow: "DOUBLE KNOCK OUT", title: "DOUBLE K.O.", subtitle: message, card, cards: entry.cards || [], target: entry.target || null, durationMs: 2600 };
  }
  if (entry.type === "combat" && /viene distrutta|viene distrutto/i.test(message)) {
    return { kind: "destroy", eyebrow: "KNOCK OUT", title: "K.O.", subtitle: message, card, cards: entry.cards || [], target: entry.target || null, durationMs: 2400 };
  }
  if (entry.type === "combat" && /dichiara un attacco/i.test(message)) {
    return { kind: "battle", eyebrow: "ARCADE BATTLE", title: "FIGHT!", subtitle: message, card, target: entry.target || null, durationMs: 2300 };
  }
  if (entry.type === "combat") {
    return { kind: "clash", eyebrow: "BATTLE IMPACT", title: "CLASH!", subtitle: message, card, cards: entry.cards || [], target: entry.target || null, durationMs: 2300 };
  }

  return null;
}

function entryRequirement(card) {
  const rarity = String(card?.rarity_key ?? "").trim().toLowerCase();
  const family = String(card?.character_family ?? card?.characterFamily ?? "").trim();
  if (rarity === "dignitosa") return { mode: "reveal", title: "Dignitosa", description: "Il gioco rivela automaticamente una carta della stessa famiglia-personaggio dalla mano, dal terreno o dal cimitero. La carta resta nella sua zona.", allowedRarities: null };
  if (rarity === "cmp") return { mode: "reveal", title: "CMP", description: "Il gioco rivela automaticamente una versione Dignitosa o Non Dignitosa della stessa famiglia dalla mano, dal terreno o dal cimitero. La carta resta nella sua zona.", allowedRarities: ["dignitosa", "non-dignitosa"] };
  if (rarity === "profetica") return { mode: "recycle", title: "Profetica", description: "Scegli due carte della stessa famiglia da mano, terreno o cimitero: verranno rimescolate nel tuo mazzo.", allowedRarities: null };
  return null;
}

function familyZoneCandidates(player, card, requirement) {
  if (!player || !card || !requirement) return [];
  const family = String(card.character_family ?? card.characterFamily ?? "").trim();
  if (!family) return [];
  const entries = [
    ...(player.hand || []).map((item) => ({ card: item, zone: "Mano" })),
    ...(player.troops || []).flatMap((item) => item ? [{ card: item, zone: "Terreno" }] : []),
    ...(player.graveyard || []).map((item) => ({ card: item, zone: "Cimitero" }))
  ];
  return entries.filter(({ card: candidate }) => {
    if (!candidate || candidate.instanceId === card.instanceId) return false;
    if (cardType(candidate) !== "troop") return false;
    if (String(candidate.character_family ?? candidate.characterFamily ?? "").trim() !== family) return false;
    if (requirement.allowedRarities && !requirement.allowedRarities.includes(String(candidate.rarity_key ?? "").trim().toLowerCase())) return false;
    return true;
  });
}

function CardThumbnail({ card, imageUrls = {}, className = "", preferOriginal = false }) {
  const thumbnailUrl = getTopoloniGoatCardThumbnailUrl(card, imageUrls);
  const originalUrl = getTopoloniGoatCardOriginalUrl(card, imageUrls);
  const preferredUrl = preferOriginal ? (originalUrl || thumbnailUrl) : (thumbnailUrl || originalUrl);
  const fallbackUrl = preferOriginal ? thumbnailUrl : originalUrl;
  const [failedPreferredUrl, setFailedPreferredUrl] = useState("");
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => {
    setFailedPreferredUrl("");
    setImageFailed(false);
  }, [card?.id, card?.instanceId, preferredUrl, fallbackUrl]);
  const src = failedPreferredUrl === preferredUrl ? fallbackUrl : preferredUrl;
  return (
    <span className={"topoloni-goat-card-thumbnail " + className}>
      {src && !imageFailed
        ? <img
            src={src}
            alt=""
            loading="eager"
            decoding="async"
            draggable={false}
            onError={() => {
              if (src !== fallbackUrl && fallbackUrl) setFailedPreferredUrl(preferredUrl);
              else setImageFailed(true);
            }}
          />
        : <span aria-hidden="true">🃏</span>}
    </span>
  );
}

function CardBack({ className = "" }) {
  return (
    <span className={"topoloni-goat-card-back " + className} aria-hidden="true">
      <img src={import.meta.env.BASE_URL + "topoloni-goat-card-back.svg"} alt="" loading="eager" decoding="async" />
    </span>
  );
}

function AuraCounter({ player, side }) {
  const available = Math.max(0, Number(player?.aura ?? 0) || 0);
  const tapped = Math.max(0, Number(player?.auraTapped ?? 0) || 0);
  return (
    <div
      className={"topoloni-goat-live-aura-pocket " + (side === "opponent" ? "is-opponent" : "is-player")}
      role="group"
      aria-label={"Aura di " + (player?.name || "giocatore") + ": " + available + " disponibili, " + tapped + " tappate"}
    >
      <div className="topoloni-goat-aura-pocket-row is-available">
        <span>AURA DISP.</span>
        <strong>{available}</strong>
      </div>
      <div className="topoloni-goat-aura-pocket-row is-tapped">
        <span>AURA TAPP.</span>
        <strong>{tapped}</strong>
      </div>
    </div>
  );
}

const AUTOMATIC_DRAW_COMMANDER_EFFECTS = new Set([
  "giorgia_darco_replace_draw_two",
  "re_stregone_optional_reveal_non_troop_draw"
]);

const ONCE_PER_TURN_COMMANDER_EFFECTS = new Set([
  "el_pharaon_recycle_grave_gain_aura",
  "ivan_kira_pay_two_delayed_destroy",
  "giorgia_darco_destroy_event_gain_omega",
  "lady_furiosa_commander_recover_spell_mill"
]);

function commanderAbilityCanActivate(effectId, kind, player, opponent, gameState) {
  if (!effectId || !player || !opponent || !gameState || gameState.pendingRuleResolution
    || AUTOMATIC_DRAW_COMMANDER_EFFECTS.has(effectId)) return false;
  const ownCharacters = [
    ...(player.troops || []).filter(Boolean),
    ...(player.commander?.zone === "field" && player.commander.card ? [player.commander.card] : [])
  ];
  switch (effectId) {
    case "el_pharaon_recycle_grave_gain_aura":
      return (player.graveyard || []).length > 0;
    case "bera_e_kuma_bottom_up_to_two_draw_same":
      return (player.hand || []).length > 0 && (player.deck || []).length > 0;
    case "criminal_dux_discard_team_buff":
      return (player.hand || []).length > 0 && ownCharacters.some(card => ["dignitosa", "non-dignitosa"].includes(String(card.rarity_key || "").toLowerCase()));
    case "stefano_montezuma_pay_aura_draw_bottom":
      return Number(player.aura || 0) >= 1 && ((player.hand || []).length > 0 || (player.deck || []).length > 0);
    case "vullo_trumpo_pay_aura_mill_opponent":
      return Number(player.aura || 0) >= 1 && (opponent.deck || []).length > 0;
    case "lady_furiosa_commander_discard_pressure":
      return (player.hand || []).length > 0 && ((opponent.hand || []).length > 0 || (opponent.deck || []).length > 0);
    case "iaio_e_bisio_hand_bottom_team_omega":
      return (player.hand || []).length > 0 && ownCharacters.length > 0;
    case "giorgia_darco_replace_draw_two":
      return (player.deck || []).length >= 2;
    case "ivan_kira_pay_two_delayed_destroy":
      return Number(player.aura || 0) >= 2
        && [...(player.troops || []), ...(opponent.troops || [])].some(Boolean);
    case "re_stregone_recover_event_from_graveyard":
      return kind === "enter" && (player.graveyard || []).some(card => cardType(card) === "event");
    case "giorgia_darco_destroy_event_gain_omega":
      return kind === "field" && Boolean(gameState.eventZone?.card);
    case "lady_furiosa_commander_recover_spell_mill":
      return kind === "field" && (player.graveyard || []).some(card => cardType(card) === "spell");
    default:
      return false;
  }
}

function CommanderAbilityDialog({ kind, effectId, commander, player, opponent, gameState, imageUrls = {}, onClose, onConfirm }) {
  const [selected, setSelected] = useState({});
  const [deckOrder, setDeckOrder] = useState([]);
  const isFieldAbility = kind === "field";
  const isEnterAbility = kind === "enter";
  const title = isEnterAbility ? "Abilità all'ingresso" : isFieldAbility ? "Abilità sul campo" : "Abilità fuori dal campo";
  const description = cardDescription(commander);
  const parsedDescription = commanderEffectSections(commander, description);
  const effectDescription = parsedDescription
    ? (isFieldAbility || isEnterAbility ? parsedDescription.inside : parsedDescription.outside)
    : description;
  const hand = player?.hand || [];
  const graveyard = player?.graveyard || [];
  const deck = player?.deck || [];

  const opponentTroops = (opponent?.troops || []).filter(Boolean);
  const ownTroops = (player?.troops || []).filter(Boolean);
  const revealedEvent = deck[0] && cardType(deck[0]) === "event" ? deck[0] : null;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = event => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  function selectOne(key, instanceId) {
    setSelected(old => ({ ...old, [key]: instanceId }));
  }
  function toggleMany(key, instanceId, limit = 2) {
    setSelected(old => {
      const current = Array.isArray(old[key]) ? old[key] : [];
      if (current.includes(instanceId)) return { ...old, [key]: current.filter(id => id !== instanceId) };
      if (current.length >= limit) return old;
      return { ...old, [key]: [...current, instanceId] };
    });
  }
  function renderCardChoices(label, cards, key, options = {}) {
    const multiple = Boolean(options.multiple);
    const limit = options.limit || 2;
    const picked = selected[key];
    return (
      <section className="topoloni-goat-ability-choice">
        <div className="topoloni-goat-ability-choice-heading">
          <strong>{label}</strong>
          {options.hint ? <small>{options.hint}</small> : null}
          {multiple ? <small>{(Array.isArray(picked) ? picked.length : 0) + " / " + limit + " selezionate"}</small> : null}
        </div>
        {cards.length ? multiple ? <div className="topoloni-goat-ability-choice-list">
          {cards.map(card => {
            const active = Array.isArray(picked) && picked.includes(card.instanceId);
            const disabled = !active && (Array.isArray(picked) ? picked.length : 0) >= limit;
            return <label className="topoloni-goat-ability-choice-row" key={card.instanceId}>
              <input type="checkbox" checked={Boolean(active)} disabled={disabled} onChange={() => toggleMany(key, card.instanceId, limit)} />
              <span>{card.hidden ? "Carta coperta" : (card.name || "Carta senza nome")}</span>
              <small>{card.hidden ? "Coperta" : (card.rarity_key || card.game_type || card.topoloni_goat_type || card.type || "Carta")}</small>
            </label>;
          })}
        </div> : <label className="topoloni-goat-ability-choice-select">
          <select value={picked || ""} onChange={event => selectOne(key,event.target.value)}>
            <option value="">Scegli una carta…</option>
            {cards.map(card => <option key={card.instanceId} value={card.instanceId}>{card.hidden ? "Carta coperta" : (card.name || "Carta senza nome")}</option>)}
          </select>
        </label> : <p className="topoloni-goat-ability-empty">Non ci sono carte disponibili in questa zona.</p>}
      </section>
    );
  }

  let choiceContent = null;
  let options = {};
  let canConfirm = false;
  let instruction = "Seleziona il bersaglio dell'effetto.";

  switch (effectId) {
    case "el_pharaon_recycle_grave_gain_aura":
      instruction = "Scegli una carta dal tuo cimitero: verrà rimessa in fondo al mazzo e recupererai 1 Aura.";
      choiceContent = renderCardChoices("IL TUO CIMITERO", graveyard, "graveyardInstanceId");
      options = { graveyardInstanceId: selected.graveyardInstanceId || "" };
      canConfirm = Boolean(selected.graveyardInstanceId);
      break;
    case "bera_e_kuma_bottom_up_to_two_draw_same":
    case "iaio_e_bisio_hand_bottom_team_omega":
      instruction = effectId === "bera_e_kuma_bottom_up_to_two_draw_same"
        ? "Seleziona fino a due carte dalla tua mano. Le rimetterai in fondo al mazzo e pescherai lo stesso numero di carte."
        : "Seleziona fino a due carte dalla tua mano da rimettere in fondo al mazzo: tutti i tuoi personaggi guadagneranno Omega in base al numero scelto.";
      choiceContent = renderCardChoices("LA TUA MANO", hand, "handInstanceIds", { multiple: true, limit: 2, hint: "Scegli almeno una carta, massimo due." });
      options = { handInstanceIds: Array.isArray(selected.handInstanceIds) ? selected.handInstanceIds : [] };
      canConfirm = options.handInstanceIds.length > 0;
      break;
    case "criminal_dux_discard_team_buff":
      instruction = "Scegli una carta da scartare. I tuoi personaggi Dignitosi e Non Dignitosi riceveranno +1 Omega fino alla fine del turno.";
      choiceContent = renderCardChoices("SCARTA DALLA TUA MANO", hand, "discardInstanceId");
      options = { discardInstanceId: selected.discardInstanceId || "" };
      canConfirm = Boolean(selected.discardInstanceId);
      break;
    case "stefano_montezuma_pay_aura_draw_bottom": {
      instruction = "Paghi 1 Aura e peschi una carta. Scegli quale carta mettere in fondo al mazzo.";
      const candidates = hand.length ? hand : deck.slice(0, 1);
      choiceContent = renderCardChoices(hand.length ? "CARTA DA METTERE IN FONDO · MANO" : "CARTA CHE PESCHERAI E RIMETTERAI IN FONDO", candidates, "bottomHandInstanceId");
      options = { bottomHandInstanceId: selected.bottomHandInstanceId || "" };
      canConfirm = Boolean(selected.bottomHandInstanceId);
      break;
    }
    case "vullo_trumpo_pay_aura_mill_opponent":
      instruction = "Paghi 1 Aura: la prima carta del mazzo avversario viene mandata al cimitero.";
      choiceContent = <div className="topoloni-goat-ability-effect-preview"><strong>BERSAGLIO AUTOMATICO</strong><span>Prima carta del mazzo avversario</span></div>;
      options = {};
      canConfirm = true;
      break;
    case "lady_furiosa_commander_discard_pressure":
      instruction = "Scegli una carta dalla tua mano da scartare. Dopo il tuo scarto, l'avversario riceverà la scelta: scartare una carta dalla propria mano oppure mandare al cimitero le prime due carte del proprio mazzo.";
      choiceContent = renderCardChoices("LA TUA CARTA DA SCARTARE", hand, "discardInstanceId");
      options = { discardInstanceId: selected.discardInstanceId || "" };
      canConfirm = Boolean(selected.discardInstanceId);
      break;
    case "giorgia_darco_replace_draw_two":
      instruction = "Scegli due carte tra le prime due del tuo mazzo. La prima selezionata entrerà in mano; la seconda finirà in fondo al mazzo.";
      choiceContent = <section className="topoloni-goat-ability-choice">
        <div className="topoloni-goat-ability-choice-heading"><strong>LE PRIME CARTE DEL TUO MAZZO</strong><small>La selezione determina l'ordine: prima in mano, seconda in fondo.</small></div>
        <div className="topoloni-goat-ability-card-grid">{deck.slice(0, 2).map(card => {
          const order = deckOrder.indexOf(card.instanceId);
          return <button type="button" key={card.instanceId} className={"topoloni-goat-ability-card" + (order >= 0 ? " is-selected" : "")} onClick={() => setDeckOrder(old => old.includes(card.instanceId) ? old.filter(id => id !== card.instanceId) : old.length < 2 ? [...old, card.instanceId] : old)}>
            <CardThumbnail card={card} imageUrls={imageUrls} />
            <span>{card.name || "Carta senza nome"}</span>
            <small>{order === 0 ? "IN MANO" : order === 1 ? "IN FONDO AL MAZZO" : "TOCCA PER SELEZIONARE"}</small>
          </button>;
        })}</div>
      </section>;
      options = { firstTopInstanceId: deckOrder[0] || "", secondTopInstanceId: deckOrder[1] || "" };
      canConfirm = deckOrder.length === 2;
      break;
    case "ivan_kira_pay_two_delayed_destroy":
      instruction = "Scegli una Truppa presente sul campo, tua o avversaria. Pagherai 2 Aura e verrà distrutta alla fine del prossimo turno.";
      choiceContent = <>
        {renderCardChoices("LE TUE TRUPPE", ownTroops, "targetTroopInstanceId")}
        {renderCardChoices("TRUPPE AVVERSARIE", opponentTroops, "targetTroopInstanceId")}
      </>;
      options = { targetTroopInstanceId: selected.targetTroopInstanceId || "" };
      canConfirm = Boolean(selected.targetTroopInstanceId);
      break;
    case "re_stregone_optional_reveal_non_troop_draw":
      instruction = "A inizio turno, quando peschi una carta, puoi rivelarla: se non è una Truppa, pesca un'altra carta.";
      choiceContent = <div className="topoloni-goat-ability-effect-preview"><strong>EFFETTO AUTOMATICO CON SCELTA</strong><span>La richiesta di rivelazione compare dopo la pescata, all'inizio del tuo turno.</span></div>;
      options = {};
      canConfirm = false;
      break;
    case "giorgia_darco_destroy_event_gain_omega":
      instruction = "Distruggi la carta Evento attualmente in gioco. Giorgia D'Arco guadagnerà +1 Omega.";
      choiceContent = <div className="topoloni-goat-ability-effect-preview"><strong>EVENTO DA DISTRUGGERE</strong>{player && gameState?.eventZone?.card ? <><CardThumbnail card={gameState.eventZone.card} imageUrls={imageUrls} /><span>{gameState.eventZone.card.name || "Evento attivo"}</span></> : <span>Nessun Evento in gioco</span>}</div>;
      options = {};
      canConfirm = Boolean(gameState?.eventZone?.card);
      break;
    case "lady_furiosa_commander_recover_spell_mill":
      instruction = "Scegli una Spell dal tuo cimitero: tornerà nella tua mano e la prima carta del mazzo verrà mandata al cimitero.";
      choiceContent = renderCardChoices("SPELL NEL TUO CIMITERO", graveyard.filter(card => cardType(card) === "spell"), "graveyardSpellInstanceId");
      options = { graveyardSpellInstanceId: selected.graveyardSpellInstanceId || "" };
      canConfirm = Boolean(selected.graveyardSpellInstanceId);
      break;
    case "bera_e_kuma_each_player_bottom_grave":
      instruction = "Scegli una carta dal tuo cimitero da mettere in fondo al mazzo. Dopo la tua scelta, l'avversario sceglierà dal proprio cimitero.";
      choiceContent = graveyard.length
        ? renderCardChoices("IL TUO CIMITERO", graveyard, "graveyardInstanceId")
        : <div className="topoloni-goat-ability-effect-preview"><strong>IL TUO CIMITERO</strong><span>Non hai carte: la tua scelta viene saltata.</span></div>;
      options = { graveyardInstanceId: selected.graveyardInstanceId || "" };
      canConfirm = graveyard.length === 0 || Boolean(selected.graveyardInstanceId);
      break;
    case "re_stregone_recover_event_from_graveyard": {
      const graveyardEvents = graveyard.filter(card => cardType(card) === "event");
      instruction = "Seleziona un Evento da aggiungere alla mano, oppure conferma senza selezione per saltare il recupero.";
      choiceContent = graveyardEvents.length
        ? renderCardChoices("EVENTO DA RECUPERARE", graveyardEvents, "graveyardEventInstanceId")
        : <div className="topoloni-goat-ability-effect-preview"><strong>NESSUN EVENTO DISPONIBILE</strong><span>Non hai carte Evento nel cimitero da recuperare.</span></div>;
      options = { graveyardEventInstanceId: selected.graveyardEventInstanceId || "" };
      canConfirm = true;
      break;
    }
    case "vullo_trumpo_coin_discard_or_destroy":
      instruction = "Lancia una moneta all'ingresso. Se esce testa, l'avversario sceglierà se scartare una carta o distruggere una propria Truppa.";
      choiceContent = <div className="topoloni-goat-ability-effect-preview"><strong>EFFETTO AUTOMATICO</strong><span>La scelta, se richiesta, verrà mostrata all'avversario dopo il lancio della moneta.</span></div>;
      options = {};
      canConfirm = true;
      break;
    default:
      instruction = effectDescription || "Conferma l'attivazione dell'effetto del Commander.";
      choiceContent = <div className="topoloni-goat-ability-effect-preview"><strong>EFFETTO SENZA BERSAGLI</strong><span>{instruction}</span></div>;
      options = {};
      canConfirm = true;
  }

  function confirm() {
    if (!canConfirm) return;
    onConfirm?.(options);
    onClose();
  }

  return (
    <div className="topoloni-goat-ability-overlay" role="dialog" aria-modal="true" aria-label="Attivazione effetto Commander" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="topoloni-goat-ability-dialog">
        <header className="topoloni-goat-ability-header">
          <div><small>TOPOLONI GOAT · COMMANDER</small><h2>{title}</h2><strong>{commander?.name || "Commander"}</strong></div>
          <button type="button" onClick={onClose} aria-label="Chiudi selezione">×</button>
        </header>
        <div className="topoloni-goat-ability-body">
          <p className="topoloni-goat-ability-instruction">{instruction}</p>
          {effectDescription ? <p className="topoloni-goat-ability-card-text">{effectDescription}</p> : null}
          {choiceContent}
        </div>
        <footer className="topoloni-goat-ability-footer">
          <button type="button" className="topoloni-goat-ability-cancel" onClick={onClose}>Annulla</button>
          <button type="button" className="topoloni-goat-ability-confirm" disabled={!canConfirm} onClick={confirm}>Attiva effetto</button>
        </footer>
      </div>
    </div>
  );
}

function CardDetailDialog({ card, player, opponent, imageUrls, onClose, canPlayTroop, onPlayTroop, canPlayEvent, onPlayEvent, canPlaySpell, canPlayBattleSpell, onPlaySpell, readOnly = false, cardVariants = [], onSelectVariant, canMulligan = false, isMulliganSelected = false, onToggleMulligan }) {
  const [returnInstanceIds, setReturnInstanceIds] = useState([]);
  const [graveyardSpellInstanceId, setGraveyardSpellInstanceId] = useState("");
  const [graveyardRecycleInstanceId, setGraveyardRecycleInstanceId] = useState("");
  const [graveyardEventInstanceId, setGraveyardEventInstanceId] = useState("");
  const [handRecycleInstanceId, setHandRecycleInstanceId] = useState("");
  const [graveyardCharacterInstanceId, setGraveyardCharacterInstanceId] = useState("");
  const [ownTroopInstanceId, setOwnTroopInstanceId] = useState("");
  const [enemyTroopInstanceId, setEnemyTroopInstanceId] = useState("");
  const [revealedCharacterInstanceId, setRevealedCharacterInstanceId] = useState("");
  const [graveyardInstanceIds, setGraveyardInstanceIds] = useState([]);
  const [millCount, setMillCount] = useState("3");
  const [entryOptions, setEntryOptions] = useState({});
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    setActionError("");
    setReturnInstanceIds([]);
    setGraveyardSpellInstanceId("");
    setGraveyardRecycleInstanceId("");
    setGraveyardEventInstanceId("");
    setHandRecycleInstanceId("");
    setGraveyardCharacterInstanceId("");
    setOwnTroopInstanceId("");
    setEnemyTroopInstanceId("");
    setRevealedCharacterInstanceId("");
    setGraveyardInstanceIds([]);
    setMillCount("3");
    setEntryOptions({});
  }, [card?.instanceId, card?.id]);

  useEffect(() => {
    if (!card) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = event => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [card, onClose]);

  const description = cardDescription(card);
  const commanderSections = commanderEffectSections(card, description);
  const src = getTopoloniGoatCardOriginalUrl(card, imageUrls) || getTopoloniGoatCardThumbnailUrl(card, imageUrls);
  const aura = card?.auraCost ?? card?.aura_cost;
  const omega = card?.omega;
  const rarity = card?.rarityLabel || card?.rarity_key || card?.rarity || "";
  const troop = cardType(card) === "troop";
  const event = cardType(card) === "event";
  const spell = cardType(card) === "spell";
  const cardEffectId = String(card?.effect_id || "");
  const constitution = card?.constitution;
  const omegaVariable = Boolean(card?.omega_variable);
  const requirement = entryRequirement(card);
  const candidates = useMemo(() => familyZoneCandidates(player, card, requirement), [player, card, requirement?.mode, requirement?.title]);
  const hasFutureBeraEffect = troop && String(card?.effect_id ?? "") === "future_bera_recover_spell";
  const hasIaioAiMasterEffect = troop && String(card?.effect_id ?? "") === "iaio_ai_master_replace_event";
  const hasLadyFuriosaEffect = troop && String(card?.effect_id ?? "") === "lady_furiosa_shuffle_draw";
  const handRecycleCandidates = useMemo(
    () => (player?.hand || []).filter(candidate => candidate.instanceId !== card?.instanceId),
    [player?.hand, card?.instanceId]
  );
  const validHandRecycleSelected = handRecycleCandidates.some(candidate => candidate.instanceId === handRecycleInstanceId);
  const graveyardSpellCandidates = useMemo(
    () => (player?.graveyard || []).filter(candidate => cardType(candidate) === "spell"),
    [player?.graveyard]
  );
  const validGraveyardSpellSelected = graveyardSpellCandidates.some(candidate => candidate.instanceId === graveyardSpellInstanceId);
  const graveyardEventCandidates = useMemo(
    () => (player?.graveyard || []).filter(candidate => cardType(candidate) === "event"),
    [player?.graveyard]
  );
  const graveyardCharacterCandidates = useMemo(
    () => (player?.graveyard || []).filter(candidate => cardType(candidate) === "troop" || cardType(candidate) === "commander"),
    [player?.graveyard]
  );
  const bisiorezzaCandidates = useMemo(() => [
    ...(player?.hand || [])
      .filter(candidate => cardType(candidate) === "troop" && String(candidate.name || "").trim().toLowerCase() === "bisiorezza")
      .map(card => ({ card, zone: "Mano" })),
    ...(player?.graveyard || [])
      .filter(candidate => cardType(candidate) === "troop" && String(candidate.name || "").trim().toLowerCase() === "bisiorezza")
      .map(card => ({ card, zone: "Cimitero" }))
  ], [player?.hand, player?.graveyard]);
  const bisiorezzaTargetSlotIndexes = useMemo(() => {
    const freeSlots = [];
    const commanderSlot = player?.commander?.zone === "field" ? Number(player.commander.slotIndex) : -1;
    (player?.troops || []).forEach((troop, index) => {
      if (!troop && index !== commanderSlot) freeSlots.push(index);
    });
    return freeSlots.slice(1);
  }, [player?.troops, player?.commander?.zone, player?.commander?.slotIndex]);
  const graveyardSpellEventCandidates = useMemo(
    () => (player?.graveyard || []).filter(candidate => cardType(candidate) === "spell" || cardType(candidate) === "event"),
    [player?.graveyard]
  );
  const revealCharacterCandidates = useMemo(
    () => (player?.hand || []).filter(candidate => cardType(candidate) === "troop" || cardType(candidate) === "commander"),
    [player?.hand]
  );
  const ownFieldTroops = useMemo(
    () => (player?.troops || []).filter(Boolean),
    [player?.troops]
  );
  const enemyFieldTroops = useMemo(
    () => (opponent?.troops || []).filter(Boolean),
    [opponent?.troops]
  );
  const allFieldTargets = useMemo(
    () => [...ownFieldTroops.map(item=>({...item,ownerId:player?.id})),...enemyFieldTroops.map(item=>({...item,ownerId:opponent?.id}))],
    [ownFieldTroops,enemyFieldTroops,player?.id,opponent?.id]
  );
  const vulloMyersTargets = enemyFieldTroops.filter(item=>["cmp","dignitosa","non-dignitosa"].includes(String(item.rarity_key||"").toLowerCase()));
  const availableTroopSlotCount = (player?.troops || []).filter((slot,index) => !slot && !(player?.commander?.zone === "field" && player.commander.slotIndex === index)).length;
  const hasFreeSlot = availableTroopSlotCount > 0;
  const hasTwoFreeSlots = availableTroopSlotCount > 1;
  const validGraveyardCharacterEntrySelected = graveyardCharacterCandidates.some(candidate => candidate.instanceId === entryOptions.graveyardCharacterInstanceId);
  const validGraveyardEventEntrySelected = graveyardEventCandidates.some(candidate => candidate.instanceId === entryOptions.graveyardEventInstanceId);
  const validGraveyardSpellEventEntrySelected = graveyardSpellEventCandidates.some(candidate => candidate.instanceId === entryOptions.graveyardEventInstanceId);
  const validBottomHandSelected = (player?.hand || []).some(candidate => candidate.instanceId === entryOptions.bottomHandInstanceId);
  const entryEffectReady = (() => {
    switch (cardEffectId) {
      case "ivan_elder_lord_enter_reduce_enemy_omega": return !enemyFieldTroops.length || enemyFieldTroops.some(item => item.instanceId === entryOptions.targetTroopInstanceId);
      case "josh_fresco_di_zona_coin_destroy_field_card": return !allFieldTargets.length || allFieldTargets.some(item => item.instanceId === entryOptions.targetTroopInstanceId);
      case "vullo_myers_discard_destroy_cmp_or_lower": return !(entryOptions.discardInstanceId || entryOptions.targetTroopInstanceId) || ((player?.hand || []).some(item => item.instanceId === entryOptions.discardInstanceId) && vulloMyersTargets.some(item => item.instanceId === entryOptions.targetTroopInstanceId));
      case "bera_alien_surgeon_recover_character_bottom_hand": return !graveyardCharacterCandidates.length || (validGraveyardCharacterEntrySelected && validBottomHandSelected);
      case "lara_croft_furiosa_recover_spell_event": return !graveyardSpellEventCandidates.length || (validGraveyardSpellEventEntrySelected && validBottomHandSelected);
      case "gabray_punk_rocker_recover_event_bottom_hand": return !graveyardEventCandidates.length || (validGraveyardEventEntrySelected && validBottomHandSelected);
      case "giorgia_ballerina_bottom_event_draw": return !graveyardEventCandidates.length || validGraveyardEventEntrySelected;
      case "kuma_teddy_bear_pay_aura_summon_grave": return !entryOptions.graveyardCharacterInstanceId || (validGraveyardCharacterEntrySelected && hasTwoFreeSlots && Number(player?.aura || 0) >= 1);
      default: return true;
    }
  })();
  const validGraveyardEventSelected = graveyardEventCandidates.some(candidate => candidate.instanceId === graveyardEventInstanceId);
  const selectedReturnCandidates = candidates.filter(({ card: candidate }) => returnInstanceIds.includes(candidate.instanceId));
  const returnsFieldCard = selectedReturnCandidates.some(({ zone }) => zone.startsWith("Terreno"));
  const slotWillBeAvailable = hasFreeSlot || (requirement?.mode === "recycle" && returnsFieldCard);
  const keywordRequirementReady = !requirement
    ? true
    : requirement.mode === "reveal"
      ? candidates.length > 0
      : returnInstanceIds.filter(Boolean).length === 2 && selectedReturnCandidates.length === 2;
  const graveyardSpellReady = !hasFutureBeraEffect
    || graveyardSpellCandidates.length === 0
    || validGraveyardSpellSelected;
  const graveyardEventReady = !hasIaioAiMasterEffect
    || graveyardEventCandidates.length === 0
    || validGraveyardEventSelected;
  const handRecycleReady = !hasLadyFuriosaEffect
    || handRecycleCandidates.length === 0
    || validHandRecycleSelected;
  const requirementReady = keywordRequirementReady && graveyardSpellReady && graveyardEventReady && handRecycleReady && entryEffectReady;
  const canCompleteEvocation = Boolean(canPlayTroop && slotWillBeAvailable && requirementReady);

  if (!card) return null;
  return (
    <div className={"topoloni-goat-card-dialog" + (readOnly ? " topoloni-goat-card-dialog-readonly" : "")} role="dialog" aria-modal="true" aria-label={"Dettaglio carta " + (card.name || "Topoloni Goat")} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="topoloni-goat-card-dialog-shell">
        <header className="topoloni-goat-card-dialog-header">
          <div><span>TOPOLONI GOAT · DETTAGLIO CARTA</span><strong>{card.name || "Carta senza nome"}</strong></div>
          <button type="button" aria-label="Chiudi dettaglio carta" onClick={onClose}>×</button>
        </header>
        <div className="topoloni-goat-card-dialog-content">
          <div className="topoloni-goat-card-dialog-art">
            {src ? <img src={src} alt={card.name || "Illustrazione della carta"} /> : <div className="topoloni-goat-card-art-fallback">🃏<small>Illustrazione non disponibile</small></div>}
          </div>
          <aside className="topoloni-goat-card-dialog-info">
            <p className="topoloni-goat-card-dialog-kicker">SCHEDA DELLA CARTA</p>
            <h2>{card.name || "Carta senza nome"}</h2>
            <div className="topoloni-goat-card-dialog-meta"><span>{cardTypeLabel(card)}</span><span>{cardNumber(card)}</span>{rarity ? <span>{rarity}</span> : null}{card.character_family ? <span>Famiglia: {card.character_family}</span> : null}</div>
            {cardVariants.length > 1 && onSelectVariant ? <div className="topoloni-goat-card-variants"><small>ALTRE VERSIONI DEL PERSONAGGIO · SELEZIONA PER LEGGERE L'EFFETTO</small><div>{cardVariants.map(variant => {
              const variantSrc = getTopoloniGoatCardThumbnailUrl(variant, imageUrls);
              const active = variant.id === card.id;
              const variantLabel = String(variant.rarity_key || cardTypeLabel(variant)).replace(/-/g, " ");
              return <button type="button" key={variant.id} className={active ? "active" : ""} aria-pressed={active} title={variant.name + " · " + variantLabel} onClick={() => onSelectVariant?.(variant)}>
                <span>{variantSrc ? <img src={variantSrc} alt="" loading="lazy" decoding="async" /> : "🃏"}</span>
                <small>{variantLabel}</small>
              </button>;
            })}</div></div> : null}
            <div className="topoloni-goat-card-stats">
              {aura != null ? <div><small>COSTO AURA</small><strong>{aura}</strong></div> : null}
              {omegaVariable ? <div><small>OMEGA</small><strong>?</strong></div> : omega != null ? <div><small>OMEGA</small><strong>{omega}</strong></div> : null}
              {constitution != null ? <div><small>COSTITUZIONE</small><strong>{constitution}</strong></div> : null}
            </div>
            {canMulligan ? <div className="topoloni-goat-card-action topoloni-goat-mulligan-card-action">
              <button type="button" aria-pressed={isMulliganSelected} onClick={onToggleMulligan}>
                {isMulliganSelected ? "Rimuovi dal Mulligan" : "Seleziona per il Mulligan"}
              </button>
              <small>{isMulliganSelected ? "Questa carta verrà sostituita quando confermi." : "Puoi sostituire al massimo 2 carte. La scheda resta aperta mentre scegli."}</small>
            </div> : null}
            <section className="topoloni-goat-card-effect">
              <h3>Effetto della carta</h3>
              {commanderSections ? <div className="topoloni-goat-commander-effect-sections">
                {commanderSections.introduction ? <p className="topoloni-goat-commander-effect-intro">{commanderSections.introduction}</p> : null}
                <div className="topoloni-goat-commander-effect-section">
                  <strong>FUORI DAL CAMPO</strong>
                  <p>{commanderSections.outside}</p>
                </div>
                <div className="topoloni-goat-commander-effect-section">
                  <strong>IN CAMPO</strong>
                  <p>{commanderSections.inside}</p>
                </div>
              </div> : <p>{description || "La descrizione dell’effetto non è ancora stata inserita nel catalogo Topoloni Goat. La carta resta consultabile, ma il suo effetto non viene inventato né dedotto automaticamente."}</p>}
            </section>

            {!readOnly && hasIaioAiMasterEffect ? <section className="topoloni-goat-card-effect topoloni-goat-entry-requirement">
              <h3>Effetto all'ingresso · Sostituzione Evento</h3>
              <p>L'Evento attualmente in gioco, se presente, viene distrutto e mandato nel cimitero del suo proprietario. Poi scegli un Evento dal tuo cimitero da mettere in gioco.</p>
              {graveyardEventCandidates.length ? <label className="topoloni-goat-entry-field">
                <span>Evento da mettere in gioco dal cimitero</span>
                <select value={graveyardEventInstanceId} onChange={event => setGraveyardEventInstanceId(event.target.value)}>
                  <option value="">Scegli un Evento…</option>
                  {graveyardEventCandidates.map(candidate => <option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name || "Evento senza nome"}</option>)}
                </select>
              </label> : <small>Non hai Eventi nel cimitero: Iaio AI Master distruggerà comunque l'Evento in gioco, se presente, ma non ne metterà uno nuovo.</small>}
            </section> : null}

            {!readOnly && hasLadyFuriosaEffect ? <section className="topoloni-goat-card-effect topoloni-goat-entry-requirement">
              <h3>Effetto all'ingresso · Scambio dalla mano</h3>
              <p>Scegli una carta dalla tua mano da rimescolare nel mazzo. Dopo il rimescolamento pescherai una carta.</p>
              {handRecycleCandidates.length ? <label className="topoloni-goat-entry-field">
                <span>Carta da rimescolare nel mazzo</span>
                <select value={handRecycleInstanceId} onChange={event => setHandRecycleInstanceId(event.target.value)}>
                  <option value="">Scegli dalla mano…</option>
                  {handRecycleCandidates.map(candidate => <option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name || "Carta senza nome"}</option>)}
                </select>
              </label> : <small>Non hai altre carte in mano: Lady Furiosa entra, ma non può rimescolare una carta né pescare.</small>}
            </section> : null}

            {!readOnly && hasFutureBeraEffect ? <section className="topoloni-goat-card-effect topoloni-goat-entry-requirement">
              <h3>Effetto all'ingresso · Recupero Spell</h3>
              <p>Scegli una Spell dal tuo cimitero per aggiungerla alla mano.</p>
              {graveyardSpellCandidates.length ? <label className="topoloni-goat-entry-field">
                <span>Spell da recuperare dal cimitero</span>
                <select value={graveyardSpellInstanceId} onChange={event => setGraveyardSpellInstanceId(event.target.value)}>
                  <option value="">Scegli una Spell…</option>
                  {graveyardSpellCandidates.map(candidate => <option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name || "Spell senza nome"}</option>)}
                </select>
              </label> : <small>Non hai Spell nel cimitero: Future Bera potrà comunque essere evocata, ma l'effetto non recupererà alcuna carta.</small>}
            </section> : null}

            {!readOnly && troop && ["ivan_elder_lord_enter_reduce_enemy_omega","vullo_myers_discard_destroy_cmp_or_lower","josh_fresco_di_zona_coin_destroy_field_card","mary_holmes_shuffle_hand_draw_plus_one","indiana_iaio_topdeck_both_draw","enry_boy_scout_topdeck_event","ferdi_parigino_fetch_marta_opponent_topdeck","bera_alien_surgeon_recover_character_bottom_hand","bisio_gang_summon_bisiorezza_bonus","mary_rabbits_before_ko_topdeck_character_draw","kuma_teddy_bear_pay_aura_summon_grave","chef_a_funghi_d4_draw_two_bottom_one","samu_afrikaans_recover_prison_event","gabray_punk_rocker_recover_event_bottom_hand","lara_croft_furiosa_recover_spell_event","giorgia_ballerina_bottom_event_draw"].includes(cardEffectId) ? <section className="topoloni-goat-card-effect topoloni-goat-entry-requirement">
              <h3>Scelte dell'effetto all'ingresso</h3>
              {cardEffectId === "ivan_elder_lord_enter_reduce_enemy_omega" ? <>
                <p>Scegli un personaggio avversario: perderà 1 Omega.</p>
                <select value={entryOptions.targetTroopInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,targetTroopInstanceId:event.target.value}))}><option value="">Scegli un personaggio…</option>{enemyFieldTroops.map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select>
              </> : null}
              {cardEffectId === "vullo_myers_discard_destroy_cmp_or_lower" ? <>
                <p>Scarta una carta e scegli un personaggio avversario di rarità CMP o inferiore da distruggere.</p>
                <select value={entryOptions.discardInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,discardInstanceId:event.target.value}))}><option value="">Carta da scartare…</option>{(player?.hand||[]).map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select>
                <select value={entryOptions.targetTroopInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,targetTroopInstanceId:event.target.value}))}><option value="">Personaggio avversario…</option>{vulloMyersTargets.map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name} · {candidate.rarity_key}</option>)}</select>
              </> : null}
              {cardEffectId === "josh_fresco_di_zona_coin_destroy_field_card" ? <>
                <p>Se esce testa, il personaggio selezionato viene distrutto.</p>
                <select value={entryOptions.targetTroopInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,targetTroopInstanceId:event.target.value}))}><option value="">Scegli un personaggio sul terreno…</option>{allFieldTargets.map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name} · {candidate.ownerId===player?.id?"tuo":"avversario"}</option>)}</select>
              </> : null}
              {cardEffectId === "mary_holmes_shuffle_hand_draw_plus_one" ? <>
                <p>Rimescola un qualsiasi numero di carte dalla tua mano per pescare lo stesso numero di carte più una.</p>
                {(player?.hand||[]).map(candidate=><label className="topoloni-goat-entry-option" key={candidate.instanceId}><input type="checkbox" checked={(entryOptions.shuffleHandInstanceIds||[]).includes(candidate.instanceId)} onChange={()=>setEntryOptions(old=>{const ids=old.shuffleHandInstanceIds||[];return {...old,shuffleHandInstanceIds:ids.includes(candidate.instanceId)?ids.filter(id=>id!==candidate.instanceId):[...ids,candidate.instanceId]};})}/><span><strong>{candidate.name}</strong><small>Rimescola nel mazzo</small></span></label>)}
              </> : null}
              {cardEffectId === "indiana_iaio_topdeck_both_draw" ? <label><span>Carta da mettere in cima al tuo mazzo</span><select value={entryOptions.topDeckHandInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,topDeckHandInstanceId:event.target.value}))}><option value="">Scegli dalla mano…</option>{(player?.hand||[]).map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select></label> : null}
              {cardEffectId === "enry_boy_scout_topdeck_event" ? <label><span>Evento da mettere in cima al mazzo</span><select value={entryOptions.eventFromHandInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,eventFromHandInstanceId:event.target.value}))}><option value="">Scegli un Evento…</option>{(player?.hand||[]).filter(candidate=>cardType(candidate)==="event").map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select></label> : null}
              {cardEffectId === "ferdi_parigino_fetch_marta_opponent_topdeck" ? <label><span>Carta da mettere in cima al mazzo avversario</span><select value={entryOptions.opponentTopDeckInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,opponentTopDeckInstanceId:event.target.value}))}><option value="">Scegli dal mazzo avversario…</option>{(opponent?.deck||[]).map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select></label> : null}
              {["gabray_punk_rocker_recover_event_bottom_hand","lara_croft_furiosa_recover_spell_event"].includes(cardEffectId) ? <>
                <label><span>{cardEffectId === "gabray_punk_rocker_recover_event_bottom_hand" ? "Evento da recuperare" : "Spell o Evento da recuperare"}</span><select value={entryOptions.graveyardEventInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,graveyardEventInstanceId:event.target.value}))}><option value="">Scegli dal cimitero…</option>{graveyardSpellEventCandidates.filter(candidate=>cardEffectId!=="gabray_punk_rocker_recover_event_bottom_hand"||cardType(candidate)==="event").map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select></label>
                <label><span>Carta da mettere in fondo al mazzo</span><select value={entryOptions.bottomHandInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,bottomHandInstanceId:event.target.value}))}><option value="">Scegli dalla mano…</option>{(player?.hand||[]).map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select></label>
              </> : null}
              {cardEffectId === "bera_alien_surgeon_recover_character_bottom_hand" ? <>
                <label><span>Personaggio da recuperare</span><select value={entryOptions.graveyardCharacterInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,graveyardCharacterInstanceId:event.target.value}))}><option value="">Scegli dal cimitero…</option>{graveyardCharacterCandidates.map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select></label>
                <label><span>Carta da mettere in fondo al mazzo</span><select value={entryOptions.bottomHandInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,bottomHandInstanceId:event.target.value}))}><option value="">Scegli dalla mano…</option>{(player?.hand||[]).map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select></label>
              </> : null}
              {cardEffectId === "bisio_gang_summon_bisiorezza_bonus" ? <>
                <p>Quando Bisio Gang entra, puoi evocare BisiOrezza dalla mano o dal cimitero. Bisio Gang occupa il primo slot libero; qui scegli lo slot aggiuntivo per BisiOrezza.</p>
                {!bisiorezzaCandidates.length ? <small className="topoloni-goat-bisio-space-hint">Non hai BisiOrezza in mano o nel cimitero: Bisio Gang entrerà senza evocare una seconda Truppa.</small>
                  : !bisiorezzaTargetSlotIndexes.length ? <small className="topoloni-goat-bisio-space-hint">Dopo l'ingresso di Bisio Gang non rimane uno slot libero. Per evocare anche BisiOrezza devi liberare un secondo slot prima di giocare la carta.</small>
                  : <>
                    <label className="topoloni-goat-entry-field">
                      <span>BisiOrezza da evocare (opzionale)</span>
                      <select value={entryOptions.bisiorezzaInstanceId || ""} onChange={event => setEntryOptions(old => ({ ...old, bisiorezzaInstanceId: event.target.value }))}>
                        <option value="">Selezione automatica</option>
                        {bisiorezzaCandidates.map(({ card: candidate, zone }) => <option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name} · {zone}</option>)}
                      </select>
                    </label>
                    <label className="topoloni-goat-entry-field">
                      <span>Slot di destinazione per BisiOrezza</span>
                      <select value={String(entryOptions.bisiorezzaSlotIndex ?? bisiorezzaTargetSlotIndexes[0])} onChange={event => setEntryOptions(old => ({ ...old, bisiorezzaSlotIndex: event.target.value }))}>
                        {bisiorezzaTargetSlotIndexes.map(index => <option key={index} value={index}>Slot {index + 1}</option>)}
                      </select>
                    </label>
                  </>}
              </> : null}
              {cardEffectId === "mary_rabbits_before_ko_topdeck_character_draw" ? <label><span>Personaggio da mettere in cima al mazzo (opzionale)</span><select value={entryOptions.deckCharacterInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,deckCharacterInstanceId:event.target.value}))}><option value="">Selezione automatica</option>{(player?.deck||[]).filter(candidate=>cardType(candidate)==="troop"||cardType(candidate)==="commander").map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select></label> : null}
              {cardEffectId === "kuma_teddy_bear_pay_aura_summon_grave" ? <label className="topoloni-goat-entry-field"><span>Personaggio da evocare dal cimitero (opzionale · 1 Aura)</span><select value={entryOptions.graveyardCharacterInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,graveyardCharacterInstanceId:event.target.value}))}><option value="">Non attivare il recupero</option>{graveyardCharacterCandidates.map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select></label> : null}
              {cardEffectId === "giorgia_ballerina_bottom_event_draw" ? <label className="topoloni-goat-entry-field"><span>Evento da rimettere in fondo al mazzo</span><select value={entryOptions.graveyardEventInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,graveyardEventInstanceId:event.target.value}))}><option value="">Scegli un Evento…</option>{graveyardEventCandidates.map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select></label> : null}
              {cardEffectId === "chef_a_funghi_d4_draw_two_bottom_one" ? <label><span>Carta da mettere in fondo se il dado dà 1 o 4 (opzionale)</span><select value={entryOptions.bottomHandInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,bottomHandInstanceId:event.target.value}))}><option value="">Selezione automatica</option>{(player?.hand||[]).map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select></label> : null}
              {cardEffectId === "samu_afrikaans_recover_prison_event" ? <label><span>Carta da mettere in fondo dopo il recupero (opzionale)</span><select value={entryOptions.bottomHandInstanceId||""} onChange={event=>setEntryOptions(old=>({...old,bottomHandInstanceId:event.target.value}))}><option value="">Selezione automatica</option>{(player?.hand||[]).map(candidate=><option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}</select></label> : null}
            </section> : null}
            {!readOnly && troop && requirement ? <section className="topoloni-goat-card-effect topoloni-goat-entry-requirement">
              <h3>Condizione di evocazione · {requirement.title}</h3>
              <p>{requirement.description}</p>
              {requirement.mode === "reveal" ? (
                candidates.length
                  ? <small>Condizione soddisfatta: il gioco rivelerà automaticamente una carta valida della famiglia {card.character_family}. La carta non verrà consumata.</small>
                  : <small>Non hai in mano, sul terreno o nel cimitero una versione valida di {card.character_family}.</small>
              ) : (
                candidates.length >= 2 ? <div className="topoloni-goat-entry-select-stack">
                  <p>Seleziona due carte della famiglia {card.character_family} da rimescolare · {returnInstanceIds.filter(Boolean).length}/2</p>
                  <div className="topoloni-goat-entry-recycle-list">
                    {candidates.map(({ card: candidate }) => {
                      const checked = returnInstanceIds.includes(candidate.instanceId);
                      const disabled = !checked && returnInstanceIds.length >= 2;
                      return <label className="topoloni-goat-entry-recycle-choice" key={candidate.instanceId}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => setReturnInstanceIds(old => checked
                            ? old.filter(id => id !== candidate.instanceId)
                            : old.length < 2 ? [...old, candidate.instanceId] : old)}
                        />
                        <span>{candidate.name || "Carta senza nome"}</span>
                      </label>;
                    })}
                  </div>
                </div> : <small>Servono due carte della famiglia {card.character_family} tra mano, terreno e cimitero. Al momento ne sono disponibili {candidates.length}.</small>
              )}
              {requirement.mode === "recycle" && !hasFreeSlot && !returnsFieldCard ? <small>Per evocare questa carta devi anche liberare uno slot Truppa: seleziona almeno una carta attualmente sul terreno.</small> : null}
            </section> : null}

            {!readOnly && troop && onPlayTroop ? <div className="topoloni-goat-card-action">
              <button type="button" disabled={!canCompleteEvocation} onClick={() => {
                const payment = {
                  ...(requirement?.mode === "recycle" ? { returnInstanceIds: returnInstanceIds.filter(Boolean) } : {}),
                  ...(hasFutureBeraEffect && graveyardSpellCandidates.length
                    ? { graveyardSpellInstanceId }
                    : {}),
                  ...(hasIaioAiMasterEffect && graveyardEventCandidates.length
                    ? { graveyardEventInstanceId }
                    : {}),
                  ...(hasLadyFuriosaEffect && handRecycleCandidates.length
                    ? { handRecycleInstanceId }
                    : {}),
                  ...entryOptions
                };
                const result = onPlayTroop(card.instanceId, payment);
                if (result === false || result?.ok === false) {
                  setActionError(result?.error || "Evocazione non completata. La carta è rimasta nella tua mano.");
                  return;
                }
                setActionError("");
                onClose();
              }}>Gioca Truppa</button>
              {actionError ? <small className="topoloni-goat-summon-error" role="alert">{actionError}</small> : null}
              {!canPlayTroop ? <small>Per evocarla servono Aura sufficiente e i valori Aura/Omega della carta. Se non hai uno slot libero, la Profetica può liberarlo rimescolando una Truppa del terreno.</small> : null}
              {canPlayTroop && !requirementReady ? <small>Completa la condizione di evocazione per continuare.</small> : null}
            </div> : null}

            {!readOnly && spell && (onPlaySpell || canPlaySpell || canPlayBattleSpell) ? <section className="topoloni-goat-card-effect topoloni-goat-entry-requirement">
              <h3>Attivazione Spell</h3>
              {cardEffectId === "final_battle_coin_combat_buff_or_discard" ? <p>Giocala mentre attacchi una Truppa avversaria. Testa: la tua Truppa raddoppia l'Omega, ottiene attacchi aggiuntivi fino a 3 totali e viene distrutta a fine turno. Croce: la Truppa avversaria perde 3 Omega e il suo controllore scarta una carta casuale dalla mano, se ne ha.</p> : null}
              {cardEffectId === "non_si_molla_battle_revenge_coin" ? <p>Giocala nella finestra di risposta quando una tua Truppa combatte contro una Truppa avversaria, sia da attaccante sia da difensore. Dopo il combattimento, se l'avversario distrugge la tua Truppa, lancia una moneta: testa distrugge anche la Truppa avversaria; croce non ha effetto. In caso di parità le due Truppe vengono distrutte insieme e la moneta non si lancia.</p> : null}
              {cardEffectId === "salva_anche_me_chef_recover_character" ? <>
                <p>Scegli un personaggio dal tuo cimitero da aggiungere alla mano; la Spell tornerà in fondo al mazzo.</p>
                <select value={graveyardCharacterInstanceId} onChange={event => setGraveyardCharacterInstanceId(event.target.value)}>
                  <option value="">Scegli un personaggio…</option>
                  {graveyardCharacterCandidates.map(candidate => <option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}
                </select>
              </> : null}
              {cardEffectId === "mai_fare_arrabbiare_la_sposa_revenge_draw_reveal_destroy" ? <p>Attivala nella finestra di risposta quando una Truppa avversaria attacca una tua Truppa. Se la tua Truppa viene distrutta in battaglia, pesca e rivela una carta: se è un Personaggio, scegli una Truppa avversaria da distruggere.</p> : null}
              {cardEffectId === "my_secret_part_2_recycle_cancel_attack_mill" ? <>
                <p>Scegli una carta dal tuo cimitero da rimescolare in fondo al mazzo. L'attacco avversario verrà annullato e la prima carta del suo mazzo andrà al cimitero.</p>
                <select value={graveyardRecycleInstanceId} onChange={event => setGraveyardRecycleInstanceId(event.target.value)}>
                  <option value="">Scegli una carta dal cimitero…</option>
                  {(player?.graveyard || []).map(candidate => <option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}
                </select>
              </> : null}
              {cardEffectId === "ti_presto_5_euro_reveal_omega_and_extra_attack" ? <>
                <p>Quando una tua Truppa attacca una Truppa avversaria, rivela un Personaggio dalla mano: la tua Truppa guadagna Omega pari al valore del Personaggio. Se vince il combattimento, ottiene un secondo attacco.</p>
                <select value={revealedCharacterInstanceId} onChange={event => setRevealedCharacterInstanceId(event.target.value)}>
                  <option value="">Scegli un Personaggio da rivelare…</option>
                  {revealCharacterCandidates.map(candidate => <option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}
                </select>
              </> : null}
              {cardEffectId === "giavengers_own_family_plus_three_omega" ? <p>Le tue Truppe delle famiglie Ste, Chef e Mary guadagnano +3 Omega fino alla fine del turno.</p> : null}
              {cardEffectId === "my_secret_reveal_character_reduce_attacker_omega" ? <>
                <p>Rivela una carta personaggio dalla tua mano per ridurre di 3 Omega il personaggio attaccante.</p>
                <select value={revealedCharacterInstanceId} onChange={event => setRevealedCharacterInstanceId(event.target.value)}>
                  <option value="">Scegli un personaggio da rivelare…</option>
                  {revealCharacterCandidates.map(candidate => <option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}
                </select>
              </> : null}
              {cardEffectId === "l_inizio_della_fine_bounce_destroy" ? <>
                <p>Scegli una tua Truppa da riportare in mano e una Truppa avversaria da distruggere.</p>
                <select value={ownTroopInstanceId} onChange={event => setOwnTroopInstanceId(event.target.value)}>
                  <option value="">La tua Truppa…</option>
                  {ownFieldTroops.map(candidate => <option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}
                </select>
                <select value={enemyTroopInstanceId} onChange={event => setEnemyTroopInstanceId(event.target.value)}>
                  <option value="">Truppa avversaria…</option>
                  {enemyFieldTroops.map(candidate => <option key={candidate.instanceId} value={candidate.instanceId}>{candidate.name}</option>)}
                </select>
              </> : null}
              {cardEffectId === "l_ascensione_graveyard_shuffle_combat_omega" ? <>
                <p>Seleziona quante carte vuoi rimescolare dal cimitero nel mazzo.</p>
                <div className="topoloni-goat-entry-options">
                  {graveyardCharacterCandidates.concat((player?.graveyard || []).filter(candidate => cardType(candidate) !== "troop" && cardType(candidate) !== "commander")).map(candidate => {
                    const checked = graveyardInstanceIds.includes(candidate.instanceId);
                    return <label className="topoloni-goat-entry-option" key={candidate.instanceId}>
                      <input type="checkbox" checked={checked} onChange={() => setGraveyardInstanceIds(current => checked ? current.filter(id => id !== candidate.instanceId) : [...current, candidate.instanceId])}/>
                      <span><strong>{candidate.name}</strong><small>Nel cimitero</small></span>
                    </label>;
                  })}
                </div>
              </> : null}
              {cardEffectId === "possessione_mill_reduce_enemy_omega" ? <>
                <p>Scegli quante carte mandare dalla cima del tuo mazzo al cimitero (massimo 3).</p>
                <select value={millCount} onChange={event => setMillCount(event.target.value)}>
                  <option value="0">0 carte</option><option value="1">1 carta</option><option value="2">2 carte</option><option value="3">3 carte</option>
                </select>
              </> : null}
              <div className="topoloni-goat-card-action">
                {canPlaySpell ? <button type="button" disabled={
                  (cardEffectId === "salva_anche_me_chef_recover_character" && !graveyardCharacterCandidates.some(item => item.instanceId === graveyardCharacterInstanceId))
                  || (cardEffectId === "my_secret_reveal_character_reduce_attacker_omega" && !revealCharacterCandidates.some(item => item.instanceId === revealedCharacterInstanceId))
                  || (cardEffectId === "l_inizio_della_fine_bounce_destroy" && (!ownTroopInstanceId || !enemyTroopInstanceId))
                } onClick={() => {
                  const targets = {
                    ...(cardEffectId === "salva_anche_me_chef_recover_character" ? { graveyardInstanceId: graveyardCharacterInstanceId } : {}),
                    ...(cardEffectId === "my_secret_reveal_character_reduce_attacker_omega" ? { revealCharacterInstanceId: revealedCharacterInstanceId } : {}),
                    ...(cardEffectId === "l_inizio_della_fine_bounce_destroy" ? { ownTroopInstanceId, enemyTroopInstanceId } : {})
                  };
                  const result = onPlaySpell?.(card.instanceId, targets, false);
                  if (result === false || result?.ok === false) setActionError(result?.error || "La Spell non può essere attivata in questa situazione.");
                  else onClose();
                }}>Gioca Spell · {aura ?? "—"} Aura</button> : null}
                {canPlayBattleSpell ? <button type="button" disabled={
                  (cardEffectId === "my_secret_reveal_character_reduce_attacker_omega" && !revealCharacterCandidates.some(item => item.instanceId === revealedCharacterInstanceId))
                  || (cardEffectId === "my_secret_part_2_recycle_cancel_attack_mill" && !(player?.graveyard || []).some(item => item.instanceId === graveyardRecycleInstanceId))
                  || (cardEffectId === "ti_presto_5_euro_reveal_omega_and_extra_attack" && !revealCharacterCandidates.some(item => item.instanceId === revealedCharacterInstanceId))
                  || (cardEffectId === "l_ascensione_graveyard_shuffle_combat_omega" && graveyardInstanceIds.some(id => !(player?.graveyard || []).some(item => item.instanceId === id)))
                } onClick={() => {
                  const targets = {
                    ...(cardEffectId === "my_secret_reveal_character_reduce_attacker_omega" ? { revealCharacterInstanceId } : {}),
                    ...(cardEffectId === "my_secret_part_2_recycle_cancel_attack_mill" ? { graveyardInstanceId: graveyardRecycleInstanceId } : {}),
                    ...(cardEffectId === "ti_presto_5_euro_reveal_omega_and_extra_attack" ? { revealCharacterInstanceId } : {}),
                    ...(cardEffectId === "l_ascensione_graveyard_shuffle_combat_omega" ? { graveyardInstanceIds } : {}),
                    ...(cardEffectId === "possessione_mill_reduce_enemy_omega" ? { millCount: Number(millCount) } : {})
                  };
                  const result = onPlaySpell?.(card.instanceId, targets, true);
                  if (result === false || result?.ok === false) setActionError(result?.error || "La Spell non può essere attivata in questa situazione.");
                  else onClose();
                }}>Gioca Spell nella finestra di risposta · {aura ?? "—"} Aura</button> : null}
                {cardEffectId === "lesbian_love_destroy_enemy_troops_if_exactly_two" && (player?.troops || []).filter(isWomanTroop).length !== 2
                  ? <small>Per giocare Lesbian Love devi controllare esattamente 2 Truppe donna: le famiglie Giorgia, Mary e Furiosa, Gabray Punk Rocker (#19) o Criminal Bombshell (#71).</small>
                  : !canPlaySpell && !canPlayBattleSpell
                    ? <small>La Spell è disponibile quando sei il giocatore attivo in fase principale, oppure quando hai la priorità durante una risposta all'attacco. È necessario avere Aura sufficiente.</small>
                    : null}
              </div>
            </section> : null}

            {!readOnly && event && onPlayEvent ? <div className="topoloni-goat-card-action">
              <button type="button" disabled={!canPlayEvent} onClick={() => {
                onPlayEvent(card.instanceId);
                onClose();
              }}>Gioca Evento · 0 Aura</button>
              {!canPlayEvent ? <small>Gli Eventi si giocano gratuitamente durante la fase principale del tuo turno.</small> : null}
            </div> : null}
          </aside>
        </div>
      </div>
    </div>
  );
}


function GraveyardDialog({ owner, imageUrls, onClose, onSelectCard }) {
  useEffect(() => {
    const onKeyDown = event => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const cards = Array.isArray(owner?.graveyard) ? owner.graveyard : [];
  const title = owner?.name ? "Cimitero di " + owner.name : "Cimitero";

  return (
    <div
      className="topoloni-goat-graveyard-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="topoloni-goat-graveyard-dialog-shell">
        <header className="topoloni-goat-graveyard-dialog-header">
          <div>
            <span>TOPOLONI GOAT · ZONA PUBBLICA</span>
            <strong>{title}</strong>
            <small>{cards.length} {cards.length === 1 ? "carta" : "carte"}</small>
          </div>
          <button type="button" aria-label="Chiudi cimitero" onClick={onClose}>×</button>
        </header>
        <div className="topoloni-goat-graveyard-dialog-cards">
          {cards.length ? cards.map((card, index) => (
            <button
              type="button"
              className="topoloni-goat-graveyard-dialog-card"
              key={card.instanceId || card.cardId || card.id || index}
              onClick={() => onSelectCard(card)}
              aria-label={"Consulta " + (card.name || "carta senza nome")}
            >
              <CardThumbnail card={card} imageUrls={imageUrls} />
              <span>
                <strong>{card.name || "Carta senza nome"}</strong>
                <small>{cardTypeLabel(card)}{card.rarity_key ? " · " + String(card.rarity_key).replace(/-/g, " ") : ""}</small>
                <small>{cardNumber(card)}</small>
              </span>
              <i aria-hidden="true">›</i>
            </button>
          )) : (
            <p className="topoloni-goat-graveyard-dialog-empty">Questo cimitero è vuoto.</p>
          )}
        </div>
      </section>
    </div>
  );
}

export function TopoloniGoatCardDetailDialog({ card, imageUrls = {}, onClose, cardVariants = [], onSelectVariant }) {
  return (
    <CardDetailDialog
      card={card}
      player={null}
      imageUrls={imageUrls}
      onClose={onClose}
      readOnly
      cardVariants={cardVariants}
      onSelectVariant={onSelectVariant}
    />
  );
}

export default function TopoloniGoatMatchUI({
  gameState = null,
  playerId = null,
  imageUrls = {},
  onMulligan,
  onResolveCoinToss,
  onPlayTroop,
  onPlaySpell,
  onPlayEvent,
  onActivateEventTurnEffect,
  onActivateEventAbility,
  onActivateCommanderAbility,
  onActivateCommanderFieldAbility,
  onActivateTroopAbility,
  onResolveScartaLaPrigioneChoice,
  onResolveBeraKumaGraveyardChoice,
  onResolveGiorgiaDarcoDrawChoice,
  onResolveReStregoneDrawChoice,
  onResolveReStregoneRevealChoice,
  onResolveVulloTrumpoChoice,
  onResolveMaiFareArrabbiareLaSposaChoice,
  onResolveLadyFuriosaChoice,
  onResolveFinalBattleDiscardChoice,
  onCommanderEntersField,
  onResolveTroopDefenseAbility,
  onEndTurn,
  onAttack,
  onPassPriority,
  onBeginBattlePhase,
  onSkipBattlePhase,
  onFinishBattlePhase,
  onSurrender,
  onResultAnimationComplete,
  onTurnTimeout
}) {
  const [selectedCard, setSelectedCard] = useState(null);
  const [selectedCardReadOnly, setSelectedCardReadOnly] = useState(false);
  const [openedGraveyardPlayerId, setOpenedGraveyardPlayerId] = useState(null);
  const [selectedAttackerSlot, setSelectedAttackerSlot] = useState(null);
  const [mulliganSelectedIds, setMulliganSelectedIds] = useState([]);
  const [coinTossChoice, setCoinTossChoice] = useState("heads");
  const [coinTossResultAcknowledgedKey, setCoinTossResultAcknowledgedKey] = useState("");
  useEffect(() => {
    setCoinTossChoice("heads");
  }, [gameState?.phase, gameState?.coinToss?.chooserId]);
  useEffect(() => {
    setSelectedAttackerSlot(null);
  }, [gameState?.activePlayerId, gameState?.turnNumber, gameState?.phase]);
  const presentationSeenRef = useRef(new Set());
  // A manually dismissed recap suppresses every later log notice belonging to
  // the same declared attack. A new attack gets a different log ID and remains visible.
  const dismissedBattleNoticeScopesRef = useRef(new Set());
  const [presentationQueue, setPresentationQueue] = useState([]);
  const [activePresentation, setActivePresentation] = useState(null);
  const presentationTimerRef = useRef(null);
  const presentationTimerKeyRef = useRef(null);
  const presentationNextTimerRef = useRef(null);
  const drawAnimationSeenRef = useRef(new Set());
  const battleAnimationSeenRef = useRef(new Set());
  const destructionAnimationSeenRef = useRef(new Set());
  const [activeDrawAnimation, setActiveDrawAnimation] = useState(null);
  const [activeBattleAnimation, setActiveBattleAnimation] = useState(null);
  const [activeDestructionAnimation, setActiveDestructionAnimation] = useState(null);
  const [finishScreenVisible, setFinishScreenVisible] = useState(false);
  const [eventRecoveryInstanceId, setEventRecoveryInstanceId] = useState("");
  const [eventDiscardInstanceId, setEventDiscardInstanceId] = useState("");
  const [eventActionOptions, setEventActionOptions] = useState({});
  const [prigioneDiscardChoiceId, setPrigioneDiscardChoiceId] = useState("");
  const [prigioneDestroyChoiceId, setPrigioneDestroyChoiceId] = useState("");
  const [beraKumaGraveyardChoiceId, setBeraKumaGraveyardChoiceId] = useState("");
  const [giorgiaDrawChoiceId, setGiorgiaDrawChoiceId] = useState("");
  const [sburrazioBottomChoiceId, setSburrazioBottomChoiceId] = useState("");
  const [vulloTrumpoDiscardChoiceId, setVulloTrumpoDiscardChoiceId] = useState("");
  const [vulloTrumpoDestroyChoiceId, setVulloTrumpoDestroyChoiceId] = useState("");
  const [maiFareArrabbiareTargetId, setMaiFareArrabbiareTargetId] = useState("");
  const [ladyFuriosaChoiceType, setLadyFuriosaChoiceType] = useState("");
  const [ladyFuriosaDiscardChoiceId, setLadyFuriosaDiscardChoiceId] = useState("");
  const [finalBattleDiscardChoiceId, setFinalBattleDiscardChoiceId] = useState("");
  const [commanderActionOptions, setCommanderActionOptions] = useState({});
  const [commanderAbilityDialog, setCommanderAbilityDialog] = useState(null);
  const [troopActionOptions, setTroopActionOptions] = useState({});
  const [attackPayment, setAttackPayment] = useState({});
  const [defenseDiscardInstanceId, setDefenseDiscardInstanceId] = useState("");
  const [turnTimeRemaining, setTurnTimeRemaining] = useState(220);
  const turnClockRef = useRef({ key: null, remainingMs: 220000, expired: false });
  const onTurnTimeoutRef = useRef(onTurnTimeout);
  onTurnTimeoutRef.current = onTurnTimeout;
  const player = useMemo(() => gameState?.players?.find(item => item.id === playerId) || null, [gameState, playerId]);
  const opponent = useMemo(() => gameState?.players?.find(item => item.id !== playerId) || null, [gameState, playerId]);
  const iackerTopCards = useMemo(() => (opponent?.deck || []).slice(0, 3), [opponent?.deck]);
  const iackerStoredIds = Array.isArray(troopActionOptions.orderedInstanceIds) ? troopActionOptions.orderedInstanceIds : [];
  const iackerOrderedIds = Array.from({ length: iackerTopCards.length }, (_, index) => iackerStoredIds[index] || "");
  const iackerOrderValid = iackerTopCards.length > 0
    && iackerOrderedIds.length === iackerTopCards.length
    && iackerOrderedIds.every(id => Boolean(id) && iackerTopCards.some(card => card.instanceId === id))
    && new Set(iackerOrderedIds).size === iackerTopCards.length;
  const hand = player?.hand || [];
  const vulloTrumpoDestroyCandidates = [
    ...(player?.troops || []).filter(Boolean),
    ...(player?.commander?.zone === "field" && player.commander.card ? [player.commander.card] : [])
  ];
  const isCoinTossPhase = gameState?.phase === "coin_toss" && Boolean(gameState?.coinToss);
  const canChooseCoinToss = Boolean(isCoinTossPhase && gameState.coinToss.chooserId === playerId);
  const coinTossChooserName = gameState?.players?.find(item => item.id === gameState?.coinToss?.chooserId)?.name || "Giocatore";
  const isMulliganPhase = gameState?.phase === "mulligan" && Boolean(gameState?.mulligan);
  const coinTossResultKey = gameState?.coinToss?.resolved && gameState?.coinToss?.chooserId && gameState?.coinToss?.choice
    ? [gameState.coinToss.chooserId, gameState.coinToss.choice, gameState.coinToss.result, gameState.coinToss.winnerId].join(":")
    : "";
  const showCoinTossResult = Boolean(isMulliganPhase && coinTossResultKey
    && coinTossResultAcknowledgedKey !== coinTossResultKey);
  const coinTossWinnerName = gameState?.players?.find(item => item.id === gameState?.coinToss?.winnerId)?.name || "Giocatore";
  const canChooseMulligan = Boolean(isMulliganPhase && gameState.mulligan.playerId === playerId);
  const mulliganAttempt = Number(gameState?.mulligan?.attempt) || 1;
  const mulliganMaxCards = Math.min(2, hand.length);
  const mulliganPlayerNumber = Math.max(1,
    (gameState?.players || []).findIndex(item => item.id === gameState?.mulligan?.playerId) + 1
  );
  const selectedAttackerCard = selectedAttackerSlot == null ? null : getFieldCharacterAtSlot(player, selectedAttackerSlot);
  const activeSpellPresentation = isSpellPresentationEntry(activePresentation);
  const activeSpellResolved = isSpellResolutionEntry(activePresentation);
  const activeChefDicePresentation = isChefDiceRollEntry(activePresentation);
  const activeChefDiceRoll = getChefDiceRoll(activePresentation);
  const activeRandomEffectResult = activeChefDicePresentation ? null : getEffectRandomResult(activePresentation);
  const canAttackShieldsThroughTroops = selectedAttackerCard?.effect_id === "marchett_nazgull_direct_shields";
  const log = gameState?.log || [];
  const isResolvingSequence = false;
  const turnClockKey = String(gameState?.turnNumber ?? 0) + ":" + String(gameState?.activePlayerId ?? "");
  const turnTimePercent = Math.max(0, Math.min(100, (turnTimeRemaining / 220) * 100));
  const turnTimeLabel = Math.floor(turnTimeRemaining / 60) + ":" + String(turnTimeRemaining % 60).padStart(2, "0");
  const finalWinnerName = gameState?.players?.find(item => item.id === gameState?.winnerId)?.name || "";
  const finalOutcome = gameState?.status === "finished"
    ? (gameState.winnerId == null ? "draw" : gameState.winnerId === playerId ? "win" : "lose")
    : null;
  const finishPresentationKey = finalOutcome
    ? [gameState?.turnNumber ?? "", gameState?.winnerId ?? "draw", gameState?.finishReason ?? "", log.length].join(":")
    : "";
  useEffect(() => {
    if (!finishPresentationKey) {
      setFinishScreenVisible(false);
      return undefined;
    }
    setFinishScreenVisible(true);
    const timeout = window.setTimeout(() => setFinishScreenVisible(false), 4600);
    return () => window.clearTimeout(timeout);
  }, [finishPresentationKey]);
  const isActivePlayer = Boolean(gameState && playerId === gameState.activePlayerId);
  const mainPhaseNumber = Number(gameState?.mainPhaseNumber) === 2 ? 2 : 1;
  const isMainPhase = gameState?.phase === "main" && !gameState?.battle;
  const isBattlePhase = gameState?.phase === "battle" && !gameState?.battle;
  const availableAttackers = isActivePlayer && isBattlePhase && Number(gameState?.turnNumber) > 1
    ? Array.from({ length: 3 }, (_, slotIndex) => getFieldCharacterAtSlot(player, slotIndex))
      .filter(troop => troop && canTroopAttack(gameState, playerId, troop))
    : [];
  const canBeginBattlePhase = isActivePlayer && isMainPhase && mainPhaseNumber === 1 && gameState?.status === "active" && !gameState?.pendingRuleResolution && !isResolvingSequence;
  const canSkipBattle = canBeginBattlePhase;
  const canFinishBattle = isActivePlayer && isBattlePhase && gameState?.status === "active" && !gameState?.pendingRuleResolution && !isResolvingSequence;
  const canPlayTroop = Boolean(
    selectedCard && player && isActivePlayer && isMainPhase && !gameState?.pendingRuleResolution && !isResolvingSequence
    && cardType(selectedCard) === "troop"
    && player.hand?.some(card => card.instanceId === selectedCard.instanceId)
    && selectedCard.aura_cost != null
    && (selectedCard.omega != null || selectedCard.constitution != null || selectedCard.omega_variable)
    && Number.isFinite(Number(selectedCard.aura_cost))
    && Number(selectedCard.aura_cost) <= Number(player.aura)
  );
  const lesbianLoveWomenCount = (player?.troops || []).filter(isWomanTroop).length;
  const canPlaySpell = Boolean(
    selectedCard && player && isActivePlayer && isMainPhase && !gameState?.pendingRuleResolution && !isResolvingSequence
    && cardType(selectedCard) === "spell"
    && getSpellActivationTiming(selectedCard) === "main"
    && player.hand?.some(card => card.instanceId === selectedCard.instanceId)
    && (String(selectedCard.effect_id || "") !== "lesbian_love_destroy_enemy_troops_if_exactly_two"
      || lesbianLoveWomenCount === 2)
    && selectedCard.aura_cost != null && Number(selectedCard.aura_cost) <= Number(player.aura)
  );
  const battleAttack = gameState?.battle?.attack;
  const battleAttackingTroop = getFieldCharacterAtSlot(
    gameState?.players?.find(owner => owner.id === battleAttack?.attackerId),
    battleAttack?.attackerSlot
  );
  const battleDefendingCharacter = battleAttack?.target?.type === "troop"
    ? getFieldCharacterAtSlot(
      gameState?.players?.find(owner => owner.id === battleAttack.target.playerId),
      battleAttack.target.slotIndex
    )
    : null;
  const isTroopVsTroopBattle = Boolean(
    cardType(battleAttackingTroop) === "troop"
    && cardType(battleDefendingCharacter) === "troop"
  );
  const nonSiMollaOwnCombatant = battleAttack?.attackerId === playerId
    ? battleAttackingTroop
    : battleAttack?.target?.type === "troop" && battleAttack.target.playerId === playerId
      ? battleDefendingCharacter
      : null;
  const canPlayBattleSpell = Boolean(
    selectedCard && player && gameState?.phase === "battle_response"
    && !gameState?.pendingRuleResolution
    && gameState?.battle?.priorityPlayerId === playerId
    && cardType(selectedCard) === "spell"
    && getSpellActivationTiming(selectedCard) === "battle_response"
    && (String(selectedCard.effect_id || "") !== "non_si_molla_battle_revenge_coin"
      || (isTroopVsTroopBattle && Boolean(nonSiMollaOwnCombatant)))
    && (String(selectedCard.effect_id || "") !== "final_battle_coin_combat_buff_or_discard"
      || (battleAttack?.attackerId === playerId && isTroopVsTroopBattle))
    && (String(selectedCard.effect_id || "") !== "mai_fare_arrabbiare_la_sposa_revenge_draw_reveal_destroy"
      || (battleAttack?.attackerId !== playerId && battleAttack?.target?.type === "troop" && battleAttack?.target?.playerId === playerId && isTroopVsTroopBattle && cardType(nonSiMollaOwnCombatant) === "troop"))
    && (String(selectedCard.effect_id || "") !== "my_secret_part_2_recycle_cancel_attack_mill"
      || (battleAttack?.attackerId !== playerId && cardType(battleAttackingTroop) === "troop" && (player?.graveyard || []).length > 0))
    && (String(selectedCard.effect_id || "") !== "my_secret_reveal_character_reduce_attacker_omega"
      || (battleAttack?.attackerId !== playerId && Boolean(battleAttackingTroop)))
    && (String(selectedCard.effect_id || "") !== "ti_presto_5_euro_reveal_omega_and_extra_attack"
      || (isTroopVsTroopBattle && (battleAttack?.attackerId === playerId || battleAttack?.target?.playerId === playerId) && cardType(nonSiMollaOwnCombatant) === "troop"))
    && player.hand?.some(card => card.instanceId === selectedCard.instanceId)
    && selectedCard.aura_cost != null && Number(selectedCard.aura_cost) <= Number(player.aura)
  );
  const canPlayEvent = Boolean(
    selectedCard && player && isActivePlayer && isMainPhase && !gameState?.pendingRuleResolution && !isResolvingSequence
    && cardType(selectedCard) === "event"
    && player.hand?.some(card => card.instanceId === selectedCard.instanceId)
  );
  const activeEvent = gameState?.eventZone;
  const activeEventId = String(activeEvent?.card?.effect_id || "");
  const isGiAvengersActive = activeEventId === "giavengers_family_omega_graveyard_cycle";
  const allFieldTroops = (gameState?.players || []).flatMap(owner => (owner.troops || []).filter(Boolean).map(card => ({ ...card, ownerId: owner.id })));
  const eventTargetTroops = allFieldTroops;
  // Manual event powers follow the active player's main-phase window;
  // keep the action panel visible whenever the active Event has one.
  const canUseEventAbility = Boolean(
    isActivePlayer && isMainPhase && !gameState?.pendingRuleResolution
    && !isResolvingSequence && activeEvent?.card
    && activeEvent?.turnPlayerId === playerId
    && activeEvent?.turnNumber === gameState?.turnNumber
  );
  const eventHasManualAction = [
    "mai_far_arrabbiare_la_sposa_three_activations",
    "final_battle_search_prophetic_then_bottom",
    "ci_rivedremo_put_bottom_recover_character",
    "momento_game_spend_aura_extra_attack",
    "goffis_dynasty_family_bonus_recycle_opponent_grave",
    "my_secret_graveyard_bottom_buff_troop",
    "furiosa_bounce_team_omega_debuff",
    "who_is_she_draw_dignitosa_mill",
    "salva_anche_me_chef_spend_two_aura_recover_character",
    "becoming_holmes_reveal_search_cmp_prophetic_bottom"
  ].includes(activeEventId);
  const eventHolmesSearchCard = (player?.deck || []).find(card => card.instanceId === eventActionOptions.deckCardInstanceId) || null;
  const eventHolmesBottomCandidates = [
    ...(player?.hand || []),
    ...(eventHolmesSearchCard && !(player?.hand || []).some(card => card.instanceId === eventHolmesSearchCard.instanceId) ? [eventHolmesSearchCard] : [])
  ];
  const eventActionReady = activeEventId === "mai_far_arrabbiare_la_sposa_three_activations"
    ? Boolean(Number(activeEvent?.activationCount || 0) < 3 && eventActionOptions.discardInstanceId && eventActionOptions.targetTroopInstanceId)
    : activeEventId === "final_battle_search_prophetic_then_bottom"
      ? Boolean(eventActionOptions.deckCardInstanceId && eventActionOptions.bottomHandInstanceId)
      : activeEventId === "ci_rivedremo_put_bottom_recover_character"
        ? Boolean(eventActionOptions.bottomHandInstanceId && eventActionOptions.graveyardCharacterInstanceId)
        : activeEventId === "momento_game_spend_aura_extra_attack"
          ? Boolean(eventActionOptions.troopInstanceId && Number(player?.aura) >= 1)
          : activeEventId === "goffis_dynasty_family_bonus_recycle_opponent_grave"
            ? Boolean(eventActionOptions.opponentGraveyardInstanceId)
            : activeEventId === "my_secret_graveyard_bottom_buff_troop"
              ? Boolean(eventActionOptions.graveyardInstanceId && eventActionOptions.targetTroopInstanceId)
              : activeEventId === "furiosa_bounce_team_omega_debuff"
                ? Boolean(eventActionOptions.troopInstanceId)
                : activeEventId === "who_is_she_draw_dignitosa_mill"
                  ? true
                  : activeEventId === "salva_anche_me_chef_spend_two_aura_recover_character"
                    ? Boolean(eventActionOptions.graveyardCharacterInstanceId && Number(player?.aura) >= 2)
                    : activeEventId === "becoming_holmes_reveal_search_cmp_prophetic_bottom"
                      ? Boolean(eventActionOptions.revealCharacterInstanceId && eventActionOptions.deckCardInstanceId
                        && eventHolmesBottomCandidates.some(card => card.instanceId === eventActionOptions.bottomHandInstanceId))
                      : false;
  const eventRecoveryCard = (player?.graveyard || []).find(card => card.instanceId === eventRecoveryInstanceId) || null;
  const eventDiscardCandidates = [
    ...(player?.hand || []),
    ...(eventRecoveryCard ? [eventRecoveryCard] : [])
  ];
  const canUseGiAvengersTurnAction = Boolean(
    isGiAvengersActive && isActivePlayer && isMainPhase
    && activeEvent.turnPlayerId === playerId
    && activeEvent.turnNumber === gameState?.turnNumber
    && !activeEvent.turnEffectUsed
    && (player?.graveyard || []).length > 0
  );
  const canEndTurn = isActivePlayer && isMainPhase && mainPhaseNumber === 2 && gameState?.status === "active" && !gameState?.pendingRuleResolution && !isResolvingSequence;
  const canSurrender = Boolean(gameState?.status === "active" && player && onSurrender && !isResolvingSequence);
  const phaseProgressIndex = !gameState ? 0
    : isCoinTossPhase || isMulliganPhase ? -1
    : isMainPhase ? mainPhaseNumber
      : isBattlePhase || gameState?.phase === "battle_response" ? 2
        : gameState?.phase === "finished" ? 4 : 1;
  const phaseTitle = gameState?.status === "finished" ? "Partita terminata"
    : isCoinTossPhase ? "Lancio della moneta"
    : isMulliganPhase ? "Mulligan iniziale"
    : isMainPhase ? (mainPhaseNumber === 2 ? "Seconda fase principale" : "Prima fase principale")
      : isBattlePhase ? "Fase battaglia"
        : PHASE_LABELS[gameState?.phase] || gameState?.phase;
  const canPassPriority = gameState?.phase === "battle_response"
    && !gameState?.pendingRuleResolution
    && gameState?.battle?.priorityPlayerId === playerId;
  const canAdvance = Boolean(canPassPriority || canBeginBattlePhase || canFinishBattle || canEndTurn);
  const advanceHint = canPassPriority ? "PASSA PRIORITÀ"
    : canBeginBattlePhase ? "VAI ALLA BATTAGLIA"
      : canFinishBattle ? "SECONDA FASE"
        : canEndTurn ? "FINE TURNO" : "";
  const advanceDescription = canPassPriority ? "Passa la priorità al tuo avversario."
    : canBeginBattlePhase ? "Apri la fase battaglia."
      : canFinishBattle ? "Concludi la battaglia e passa alla seconda fase principale."
        : canEndTurn ? "Termina il turno e passa il controllo all'avversario." : "Nessuna azione disponibile.";
  function advanceGame() {
    if (canPassPriority) onPassPriority?.();
    else if (canBeginBattlePhase) onBeginBattlePhase?.();
    else if (canFinishBattle) onFinishBattlePhase?.();
    else if (canEndTurn) onEndTurn?.();
  }
  useEffect(() => {
    if (!canPassPriority || !gameState?.battle || gameState.pendingRuleResolution) return;
    if (hasPlayableBattleSpell(gameState, playerId)) return;
    // Nessuna Spell nella mano può essere giocata legalmente in questa finestra:
    // passa la priorità in automatico. Se anche l'avversario non ha risposte,
    // il motore risolve subito il combattimento.
    onPassPriority?.();
  }, [
    canPassPriority,
    gameState?.battle?.attack?.attackerId,
    gameState?.battle?.attack?.attackerSlot,
    gameState?.battle?.attack?.target?.playerId,
    gameState?.battle?.attack?.target?.slotIndex,
    gameState?.battle?.priorityPlayerId,
    gameState?.battle?.lastPassedBy,
    gameState?.battle?.stack?.length,
    gameState?.phase,
    gameState?.pendingRuleResolution,
    gameState?.players,
    playerId,
    onPassPriority
  ]);
  useEffect(() => {
    if (!gameState) {
      presentationSeenRef.current.clear();
      dismissedBattleNoticeScopesRef.current.clear();
      destructionAnimationSeenRef.current.clear();
      setActiveDestructionAnimation(null);
      window.clearTimeout(presentationTimerRef.current);
      window.clearTimeout(presentationNextTimerRef.current);
      presentationTimerRef.current = null;
      presentationTimerKeyRef.current = null;
      presentationNextTimerRef.current = null;
      setPresentationQueue([]);
      setActivePresentation(null);
      return;
    }
    if (gameState.status === "finished") {
      window.clearTimeout(presentationTimerRef.current);
      window.clearTimeout(presentationNextTimerRef.current);
      presentationTimerRef.current = null;
      presentationTimerKeyRef.current = null;
      presentationNextTimerRef.current = null;
      const finalEntry = log.slice().reverse().find(entry => entry.type === "result" || entry.phase === "result");
      setPresentationQueue(finalEntry ? [{...finalEntry, _presentationKey:String(finalEntry.id||"final-result")}] : []);
      if(activePresentation?.type!=="result" && activePresentation?.phase!=="result")setActivePresentation(null);
      return;
    }

    // In battaglia mostriamo le Spell e ogni effetto appena risolto:
    // i risultati casuali (moneta/dado) non devono sparire dalla cronaca visiva.
    if (isBattlePopupPhase(gameState.phase)) {
      const freshBattleEntries = [];
      log.forEach((entry, index) => {
        const key = String(entry.id || [entry.turn, index, entry.type, entry.message].join(":"));
        if (!presentationSeenRef.current.has(key)
          && (isSpellPresentationEntry(entry) || isVisibleEffectEntry(entry))) {
          freshBattleEntries.push({ ...entry, _presentationKey: key });
        }
        presentationSeenRef.current.add(key);
      });
      if (freshBattleEntries.length) {
        window.clearTimeout(presentationTimerRef.current);
        window.clearTimeout(presentationNextTimerRef.current);
        presentationTimerRef.current = null;
        presentationTimerKeyRef.current = null;
        presentationNextTimerRef.current = null;
        setActivePresentation(null);
        const urgentRandomResult = freshBattleEntries.filter(entry => getEffectRandomResult(entry)).at(-1);
        const orderedBattleEntries = urgentRandomResult
          ? [urgentRandomResult, ...freshBattleEntries.filter(entry => entry !== urgentRandomResult)].slice(0, 4)
          : freshBattleEntries.slice(-4);
        setPresentationQueue(orderedBattleEntries);
      } else if (!isSpellPresentationEntry(activePresentation) && activePresentation?.type !== "effect") {
        window.clearTimeout(presentationTimerRef.current);
        window.clearTimeout(presentationNextTimerRef.current);
        presentationTimerRef.current = null;
        presentationTimerKeyRef.current = null;
        presentationNextTimerRef.current = null;
        setPresentationQueue([]);
        setActivePresentation(null);
      }
      return;
    }

    const freshEntries = [];
    let currentBattleNoticeScope = null;
    log.forEach((entry, index) => {
      const phase = String(entry.phase || "");
      // A new battle-response declaration starts a distinct attack scope.
      // All subsequent Spell/reaction/resolution notices stay in that scope
      // until another attack begins or the turn moves beyond the battle phase.
      if (["main_2", "turn_end", "turn_start", "draw", "main_1", "battle_phase", "battle", "combat"].includes(phase)) {
        currentBattleNoticeScope = null;
      }
      if (entry.type === "combat" && phase === "battle_response") {
        currentBattleNoticeScope = `battle:${entry.turn ?? gameState.turnNumber}:${entry.id || index}`;
      }

      const key = String(entry.id || [entry.turn, index, entry.type, entry.message].join(":"));
      if (presentationSeenRef.current.has(key)) return;
      presentationSeenRef.current.add(key);
      freshEntries.push({
        ...entry,
        _presentationKey: key,
        _presentationScope: currentBattleNoticeScope
      });
    });

    const recapEntries = freshEntries.filter(entry => {
      const spellActivation = isSpellActivationEntry(entry);
      if (!spellActivation && shouldSuppressBattlePopup(entry)) return false;
      if (entry._presentationScope
        && dismissedBattleNoticeScopesRef.current.has(entry._presentationScope)
        && !spellActivation) return false;
      return isSpellPresentationEntry(entry)
        || isChefDiceRollEntry(entry)
        || ["card_played", "card_resolved", "combat", "result", "warning"].includes(String(entry.type || ""))
        || isVisibleEffectEntry(entry);
    });
    if (recapEntries.length) {
      const preferredEntry = recapEntries.filter(isSpellPresentationEntry).at(-1)
        || recapEntries.filter(isChefDiceRollEntry).at(-1)
        || recapEntries.filter(entry => getEffectRandomResult(entry)).at(-1)
        || recapEntries[recapEntries.length - 1];
      setPresentationQueue([preferredEntry]);
    }
  }, [gameState, log]);

  useEffect(() => {
    if (activePresentation || !presentationQueue.length) return undefined;
    const nextPresentation = presentationQueue[0];
    const presentationKey = nextPresentation._presentationKey;
    // Promote exactly one notice and start its deadline at the same moment.
    // Keeping activation and timeout in one place prevents a stale effect from
    // leaving a combat notice visible after its close window has elapsed.
    const nextTimer = window.setTimeout(() => {
      setActivePresentation(nextPresentation);
      setPresentationQueue(current =>
        current[0]?._presentationKey === presentationKey
          ? current.slice(1)
          : current.filter(item => item._presentationKey !== presentationKey)
      );
      presentationNextTimerRef.current = null;

      if (presentationTimerRef.current) window.clearTimeout(presentationTimerRef.current);
      presentationTimerKeyRef.current = presentationKey;
      const isFinalResult = nextPresentation.type === "result" || nextPresentation.phase === "result";
      const isSpellActivation = isSpellActivationEntry(nextPresentation);
      const presentationDuration = isSpellActivation ? 15000 : isFinalResult ? 5000 : 8000;
      presentationTimerRef.current = window.setTimeout(() => {
        if (presentationTimerKeyRef.current === presentationKey) {
          presentationTimerRef.current = null;
          presentationTimerKeyRef.current = null;
        }
        setActivePresentation(current => current?._presentationKey === presentationKey ? null : current);
        if (isFinalResult) onResultAnimationComplete?.();
      }, presentationDuration);
    }, 0);
    presentationNextTimerRef.current = nextTimer;
    return () => {
      window.clearTimeout(nextTimer);
      if (presentationNextTimerRef.current === nextTimer) presentationNextTimerRef.current = null;
    };
  }, [activePresentation?._presentationKey, presentationQueue[0]?._presentationKey]);

  // A combat recap must never outlive the combat it describes. The server
  // can advance the turn while this client is still displaying the notice.
  // Close it as soon as the synchronized game state moves beyond that battle.
  useEffect(() => {
    if (!activePresentation || !gameState
      || activePresentation.type === "result"
      || activePresentation.phase === "result") return;

    const presentationKey = activePresentation._presentationKey;
    const presentationTurn = Number(activePresentation.turn);
    const currentTurn = Number(gameState.turnNumber);
    const turnAdvanced = Number.isFinite(presentationTurn)
      && Number.isFinite(currentTurn)
      && currentTurn > presentationTurn;
    const isCombatRecap = activePresentation.type === "combat"
      || activePresentation.phase === "combat";
    const combatPhaseFinished = isCombatRecap
      && currentTurn === presentationTurn
      && (Number(gameState.mainPhaseNumber) === 2
        || ["main_2", "turn_end", "turn_start", "draw", "main_1"].includes(String(gameState.phase || "")));

    if (!turnAdvanced && !combatPhaseFinished) return;

    if (presentationTimerKeyRef.current === presentationKey) {
      if (presentationTimerRef.current) window.clearTimeout(presentationTimerRef.current);
      presentationTimerRef.current = null;
      presentationTimerKeyRef.current = null;
    }
    setActivePresentation(current =>
      current?._presentationKey === presentationKey ? null : current
    );
    setPresentationQueue([]);
  }, [
    activePresentation?._presentationKey,
    activePresentation?.type,
    activePresentation?.phase,
    activePresentation?.turn,
    gameState?.turnNumber,
    gameState?.mainPhaseNumber,
    gameState?.phase
  ]);

  useEffect(() => {
    if (!gameState) {
      drawAnimationSeenRef.current.clear();
      battleAnimationSeenRef.current.clear();
      destructionAnimationSeenRef.current.clear();
      setActiveDrawAnimation(null);
      setActiveBattleAnimation(null);
      setActiveDestructionAnimation(null);
      return;
    }
    const freshDraws = log.filter(entry => {
      const key = String(entry.id || [entry.turn, entry.type, entry.message].join(":"));
      if (entry.type !== "draw" || drawAnimationSeenRef.current.has(key)) return false;
      drawAnimationSeenRef.current.add(key);
      return Boolean(entry.cards?.length || entry.card);
    });
    if (freshDraws.length) {
      const entry = freshDraws[freshDraws.length - 1];
      const drawnCards = freshDraws.flatMap(item =>
        item.cards?.length ? item.cards : item.card ? [item.card] : []
      );
      setActiveDrawAnimation({
        ...entry,
        _animationKey: freshDraws.map(item => String(item.id || item.message || "")).join("-") || String(Date.now()),
        cards: drawnCards
      });
    }
    const freshDestructionEntries = log.filter(entry => {
      const key = String(entry.id || [entry.turn, entry.type, entry.message].join(":"));
      if (destructionAnimationSeenRef.current.has(key) || !getDestroyedCardsFromEntry(entry).length) return false;
      destructionAnimationSeenRef.current.add(key);
      return true;
    });
    if (freshDestructionEntries.length) {
      const cardsById = new Map();
      const addCard = (card, destroyed, entry) => {
        if (!card) return;
        const key = String(card.instanceId || card.id || card.name || cardsById.size);
        const previous = cardsById.get(key);
        cardsById.set(key, { card, destroyed: Boolean(destroyed || previous?.destroyed), sourceCard: entry.sourceCard || previous?.sourceCard || null });
      };
      freshDestructionEntries.forEach(entry => {
        const destroyedCards = getDestroyedCardsFromEntry(entry);
        const ids = new Set(destroyedCards.map(card => String(card.instanceId || card.id || card.name || "")));
        if (entry.type === "combat" && Array.isArray(entry.cards)) entry.cards.forEach(card => addCard(card, ids.has(String(card.instanceId || card.id || card.name || "")), entry));
        destroyedCards.forEach(card => addCard(card, true, entry));
      });
      const cards = [...cardsById.values()];
      if (cards.length) setActiveDestructionAnimation({
        _animationKey: freshDestructionEntries.map(entry => String(entry.id || entry.message || "")).join("-") || String(Date.now()),
        cards, sourceCard: freshDestructionEntries.find(entry => entry.sourceCard)?.sourceCard || null,
        double: cards.filter(item => item.destroyed).length > 1
      });
    }

    const freshBattles = log.filter(entry => {
      const key = String(entry.id || [entry.turn, entry.type, entry.message].join(":"));
      if (entry.type !== "combat" || battleAnimationSeenRef.current.has(key)) return false;
      battleAnimationSeenRef.current.add(key);
      return true;
    });
    const nonDestructiveBattle = [...freshBattles].reverse().find(entry => !getDestroyedCardsFromEntry(entry).length);
    if (nonDestructiveBattle) {
      const entry = nonDestructiveBattle;
      setActiveBattleAnimation({
        ...entry, _animationKey: String(entry.id || Date.now()),
        cards: entry.cards?.length ? entry.cards : entry.card ? [entry.card] : [],
        outcome: entry.target?.type === "player" ? "shield" : "clash", loser: ""
      });
    }
  }, [gameState, log]);

  useEffect(() => {
    if (!activeDrawAnimation) return undefined;
    const timeout = window.setTimeout(() => setActiveDrawAnimation(null), 1550);
    return () => window.clearTimeout(timeout);
  }, [activeDrawAnimation]);

  useEffect(() => {
    if (!activeBattleAnimation) return undefined;
    const timeout = window.setTimeout(() => setActiveBattleAnimation(null), 2650);
    return () => window.clearTimeout(timeout);
  }, [activeBattleAnimation]);

  useEffect(() => {
    if (!activeDestructionAnimation) return undefined;
    const timeout = window.setTimeout(() => setActiveDestructionAnimation(null), 2750);
    return () => window.clearTimeout(timeout);
  }, [activeDestructionAnimation]);


  function dismissPresentation(presentationKey) {
    // Mark the current attack as dismissed before scheduling React state updates:
    // any later log entries from its Spell/reaction chain are ignored as well.
    const visibleNotice = activePresentation?._presentationKey === presentationKey
      ? activePresentation
      : null;
    const battleScope = visibleNotice?._presentationScope;
    if (battleScope) {
      const dismissedScopes = dismissedBattleNoticeScopesRef.current;
      dismissedScopes.add(battleScope);
      if (dismissedScopes.size > 100) {
        dismissedScopes.delete(dismissedScopes.values().next().value);
      }
    }

    // Clear only the timer owned by this exact notice. A late click/animation
    // callback for an older notice must never cancel the current notice timer.
    if (presentationTimerKeyRef.current === presentationKey) {
      if (presentationTimerRef.current) window.clearTimeout(presentationTimerRef.current);
      presentationTimerRef.current = null;
      presentationTimerKeyRef.current = null;
    }
    setActivePresentation(current =>
      current?._presentationKey === presentationKey ? null : current
    );
    // The close button means "close the recap", not "advance to the next
    // internal log row". All underlying details remain available in the chronicle.
    setPresentationQueue([]);
  }

  useEffect(() => () => {
    if (presentationTimerRef.current) window.clearTimeout(presentationTimerRef.current);
    if (presentationNextTimerRef.current) window.clearTimeout(presentationNextTimerRef.current);
    presentationTimerRef.current = null;
    presentationTimerKeyRef.current = null;
    presentationNextTimerRef.current = null;
  }, []);

  function isPresentationCard(card) {
    if (!card || !activePresentation) return false;
    const ids = [
      activePresentation.card?.instanceId,
      activePresentation.sourceCard?.instanceId,
      ...(activePresentation.cards || []).map(item => item?.instanceId)
    ].filter(Boolean);
    return ids.includes(card.instanceId);
  }

  useEffect(() => {
    if (!gameState || gameState.status !== "active") {
      if (gameState?.status === "finished") setTurnTimeRemaining(0);
      return undefined;
    }
    if (gameState.phase === "mulligan" || gameState.phase === "coin_toss") {
      // Il timer resta fermo durante lancio della moneta e preparazione della mano.
      turnClockRef.current = { key: null, remainingMs: 220000, expired: false, timeoutInvoked: false, lastTickAt: null };
      setTurnTimeRemaining(220);
      return undefined;
    }

    // Le risposte obbligatorie e la finestra di combattimento non consumano il timer del turno.
    if (gameState.pendingRuleResolution || gameState.phase === "battle_response") {
      turnClockRef.current.lastTickAt = null;
      return undefined;
    }

    if (turnClockRef.current.key !== turnClockKey) {
      turnClockRef.current = { key: turnClockKey, remainingMs: 220000, expired: false, timeoutInvoked: false };
      setTurnTimeRemaining(220);
    }

    const clock = turnClockRef.current;
    if (clock.expired) {
      if (!clock.timeoutInvoked) {
        clock.timeoutInvoked = true;
        onTurnTimeoutRef.current?.();
      }
      return undefined;
    }

    clock.lastTickAt = Date.now();
    const interval = window.setInterval(() => {
      const currentClock = turnClockRef.current;
      if (currentClock.key !== turnClockKey || currentClock.expired) return;
      const now = Date.now();
      const elapsedMs = Math.max(0, now - (currentClock.lastTickAt ?? now));
      currentClock.lastTickAt = now;
      currentClock.remainingMs = Math.max(0, currentClock.remainingMs - elapsedMs);
      const secondsLeft = Math.ceil(currentClock.remainingMs / 1000);
      setTurnTimeRemaining(secondsLeft);
      if (currentClock.remainingMs <= 0) {
        currentClock.expired = true;
        setTurnTimeRemaining(0);
        if (!currentClock.timeoutInvoked) {
          currentClock.timeoutInvoked = true;
          onTurnTimeoutRef.current?.();
        }
      }
    }, 200);

    return () => {
      window.clearInterval(interval);
      if (turnClockRef.current.key === turnClockKey) turnClockRef.current.lastTickAt = null;
    };
  }, [turnClockKey, gameState?.status, gameState?.phase, gameState?.pendingRuleResolution?.type, gameState?.pendingRuleResolution?.playerId]);

  useEffect(() => { setSelectedAttackerSlot(null); }, [gameState?.phase, gameState?.activePlayerId, gameState?.turnNumber, gameState?.battle?.priorityPlayerId]);
  useEffect(() => { setAttackPayment({}); }, [selectedAttackerSlot]);
  useEffect(() => { setMulliganSelectedIds([]); }, [gameState?.mulligan?.playerId, gameState?.mulligan?.attempt]);
  useEffect(() => {
    setEventRecoveryInstanceId("");
    setEventDiscardInstanceId("");
    setEventActionOptions({});
    setPrigioneDiscardChoiceId("");
    setPrigioneDestroyChoiceId("");
    setBeraKumaGraveyardChoiceId("");
    setVulloTrumpoDiscardChoiceId("");
    setVulloTrumpoDestroyChoiceId("");
    setLadyFuriosaChoiceType("");
    setLadyFuriosaDiscardChoiceId("");
    setCommanderActionOptions({});
    setTroopActionOptions({});
    setAttackPayment({});
    setDefenseDiscardInstanceId("");
  }, [gameState?.turnNumber, gameState?.activePlayerId, gameState?.eventZone?.card?.instanceId, playerId]);


  useEffect(() => {
    setFinalBattleDiscardChoiceId("");
  }, [gameState?.pendingRuleResolution?.type, gameState?.pendingRuleResolution?.playerId]);

  useEffect(() => {
    const pending = gameState?.pendingRuleResolution;
    if (pending?.type !== "lady_furiosa_discard_choice") {
      setLadyFuriosaChoiceType("");
      setLadyFuriosaDiscardChoiceId("");
      return;
    }
    const responder = gameState?.players?.find(item => item.id === pending.playerId);
    const handCount = responder?.hand?.length || 0;
    const deckCount = responder?.deck?.length || 0;
    setLadyFuriosaChoiceType(handCount ? "discard" : deckCount ? "mill" : "");
    setLadyFuriosaDiscardChoiceId("");
  }, [gameState?.pendingRuleResolution?.type, gameState?.pendingRuleResolution?.playerId]);

  function toggleMulliganCard(card) {
    if (!canChooseMulligan || !card?.instanceId) return;
    setMulliganSelectedIds(current => {
      if (current.includes(card.instanceId)) return current.filter(id => id !== card.instanceId);
      if (current.length >= mulliganMaxCards) return current;
      return [...current, card.instanceId];
    });
  }

  function confirmMulligan() {
    if (!canChooseMulligan) return;
    const result = onMulligan?.(mulliganSelectedIds);
    if (result?.ok) setMulliganSelectedIds([]);
  }

  function openCard(card, readOnly = false) {
    if (!card) return;
    setSelectedCard(card);
    setSelectedCardReadOnly(Boolean(readOnly));
  }

  return (
    <section className={"topoloni-goat-match-tools" + (isResolvingSequence ? " is-replaying" : "") + (isMulliganPhase ? " is-mulligan-phase" : "") + (isCoinTossPhase ? " is-coin-toss-phase" : "")}>
      {gameState ? <>
        <header className="topoloni-goat-live-header">
          <div><p className="topoloni-goat-eyebrow">PARTITA IN CORSO · SESSIONE LOCALE</p><h3>{isCoinTossPhase ? "Lancio della moneta · " : isMulliganPhase ? "Preparazione · " : "Turno " + gameState.turnNumber + " · "}{gameState.players?.find(item => item.id === (isCoinTossPhase ? gameState.coinToss.chooserId : isMulliganPhase ? gameState.mulligan.playerId : gameState.activePlayerId))?.name || "Giocatore"}</h3><span>{phaseTitle}</span></div>
          {gameState.status === "active" && !isCoinTossPhase && !isMulliganPhase && gameState.phase !== "battle_response" ? <div className={"topoloni-goat-turn-clock" + (turnTimeRemaining <= 30 ? " is-warning" : "") + (turnTimeRemaining <= 10 ? " is-critical" : "")} role="timer" aria-label={"Tempo rimanente nel turno: " + turnTimeLabel}>
            <div><small>TEMPO TURNO</small><strong>{turnTimeLabel}</strong></div>
            <div className="topoloni-goat-turn-clock-track"><span style={{ width: turnTimePercent + "%" }} /></div>
          </div> : null}

        </header>

{gameState.pendingRuleResolution?.type === "scarta_la_prigione_choice" && gameState.pendingRuleResolution.playerId === playerId ? <section className="topoloni-goat-event-turn-action topoloni-goat-pending-rule topoloni-goat-prigione-priority" role="alert" aria-live="assertive">
          <strong>Scarta la prigione, altrimenti…</strong>
          <p>Per continuare il turno, scegli se scartare una carta dalla mano oppure distruggere un personaggio che controlli.</p>
          <label><span>Scarta una carta</span><select value={prigioneDiscardChoiceId} onChange={event=>setPrigioneDiscardChoiceId(event.target.value)}><option value="">Scegli dalla mano…</option>{(player?.hand||[]).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
          <button type="button" disabled={!prigioneDiscardChoiceId} onClick={()=>{const result=onResolveScartaLaPrigioneChoice?.({type:"discard",instanceId:prigioneDiscardChoiceId});if(result?.ok!==false)setPrigioneDiscardChoiceId("");}}>Scarta carta</button>
          <label><span>Oppure distruggi un personaggio</span><select value={prigioneDestroyChoiceId} onChange={event=>setPrigioneDestroyChoiceId(event.target.value)}><option value="">Scegli sul terreno…</option>{(player?.troops||[]).filter(Boolean).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
          <button type="button" disabled={!prigioneDestroyChoiceId} onClick={()=>{const result=onResolveScartaLaPrigioneChoice?.({type:"destroy",instanceId:prigioneDestroyChoiceId});if(result?.ok!==false)setPrigioneDestroyChoiceId("");}}>Distruggi personaggio</button>
        </section> : null}

        {showCoinTossResult ? <section className="topoloni-goat-mulligan-panel topoloni-goat-coin-toss-result" aria-live="assertive">
          <div className="topoloni-goat-mulligan-copy">
            <small>LANCIO COMPLETATO · PRIMA DEL MULLIGAN</small>
            <strong>{gameState.coinToss.choice === gameState.coinToss.result ? "HAI VINTO IL LANCIO!" : "HAI PERSO IL LANCIO"}</strong>
            <p>Hai scelto <b>{gameState.coinToss.choice === "heads" ? "TESTA" : "CROCE"}</b>. La moneta ha mostrato <b>{gameState.coinToss.result === "heads" ? "TESTA" : "CROCE"}</b>.</p>
            <span>Il primo giocatore sarà {coinTossWinnerName}. Il risultato è stato deciso: ora puoi passare alla preparazione della mano.</span>
          </div>
          <div className="topoloni-goat-mulligan-actions">
            <button type="button" onClick={()=>setCoinTossResultAcknowledgedKey(coinTossResultKey)}>CONTINUA AL MULLIGAN</button>
          </div>
        </section> : null}
        {!showCoinTossResult && isCoinTossPhase ? <section className="topoloni-goat-mulligan-panel topoloni-goat-coin-toss-panel" aria-live="polite">
          <div className="topoloni-goat-mulligan-copy">
            <small>FASE PRE-PARTITA · PRIMA DEL MULLIGAN</small>
            <strong>Lancio della moneta</strong>
            <p>Prima di preparare la mano, scegli testa oppure croce. La moneta verrà lanciata solo dopo la tua scelta: se indovini, inizi tu.</p>
            <span>{canChooseCoinToss
              ? "Seleziona un lato della moneta e conferma il lancio."
              : coinTossChooserName + " sta scegliendo testa o croce."}</span>
          </div>
          {canChooseCoinToss ? <div className="topoloni-goat-mulligan-actions topoloni-goat-coin-toss-actions">
            <div className="topoloni-goat-coin-choice" role="group" aria-label="Scegli testa o croce">
              <button type="button" className={coinTossChoice === "heads" ? "is-selected" : ""} aria-pressed={coinTossChoice === "heads"} onClick={()=>setCoinTossChoice("heads")}>TESTA</button>
              <button type="button" className={coinTossChoice === "tails" ? "is-selected" : ""} aria-pressed={coinTossChoice === "tails"} onClick={()=>setCoinTossChoice("tails")}>CROCE</button>
            </div>
            <button type="button" disabled={!onResolveCoinToss} onClick={()=>onResolveCoinToss?.(coinTossChoice)}>LANCIA LA MONETA</button>
          </div> : null}
        </section> : !showCoinTossResult && isMulliganPhase ? <section className="topoloni-goat-mulligan-panel" aria-live="polite">
          <div className="topoloni-goat-mulligan-copy">
            <small>PREPARAZIONE PARTITA · GIOCATORE {mulliganPlayerNumber}</small>
            <strong>Mulligan {mulliganAttempt} di 2</strong>
            <p>{mulliganAttempt === 1
              ? "Primo Mulligan: puoi sostituire al massimo 2 carte."
              : "Secondo e ultimo Mulligan: puoi sostituire al massimo 2 carte."}</p>
            <span>{canChooseMulligan
              ? "Tocca una carta per leggerne l'effetto; dalla scheda puoi selezionarla per sostituirla."
              : "In attesa che il giocatore attivo completi il proprio Mulligan."}</span>
          </div>
          {canChooseMulligan ? <div className="topoloni-goat-mulligan-actions">
            <span>{mulliganSelectedIds.length} / {mulliganMaxCards} selezionate</span>
            <button type="button" disabled={!onMulligan} onClick={confirmMulligan}>
              {mulliganSelectedIds.length
                 ? "Sostituisci " + mulliganSelectedIds.length + " carte"
                 : "Mantieni la mano e continua"}
            </button>
          </div> : null}
        </section> : !showCoinTossResult ? <div className="topoloni-goat-turn-progress" aria-label="Fasi del turno">
          {[
            { index: 0, label: "Pescata + Aura" },
            { index: 1, label: "Principale I" },
            { index: 2, label: "Battaglia" },
            { index: 3, label: "Principale II" }
          ].map(step => (
            <span key={step.index} className={phaseProgressIndex > step.index ? "is-done" : phaseProgressIndex === step.index ? "is-current" : ""}>
              <i>{step.index === 0 ? "✓" : step.index}</i>{step.label}
            </span>
          ))}
        </div> : null}
        
        
        
        {gameState.status === "finished" && finishScreenVisible && finalOutcome ? <section
          className={"topoloni-goat-finish-screen outcome-" + finalOutcome}
          role="status"
          aria-live="polite"
        >
          <p>GAME OVER</p>
          <strong>{finalOutcome === "win" ? "WIN" : finalOutcome === "lose" ? "LOSE" : "DRAW"}</strong>
          <span>{finalWinnerName ? (finalOutcome === "draw" ? "Pareggio" : finalWinnerName + " vince") : "Partita terminata"}</span>
          {gameState.finishReason === "surrender" ? <small>Vittoria per resa</small> : null}
        </section> : null}

        {activeSpellPresentation ? <aside className={"topoloni-goat-spell-activation" + (activeSpellResolved ? " is-resolved" : "")} key={activePresentation._presentationKey} role="dialog" aria-modal="true" aria-label={"Attivazione Spell " + (activePresentation.card?.name || "")}>
          <div className="topoloni-goat-spell-activation-art">
            {(getTopoloniGoatCardOriginalUrl(activePresentation.card, imageUrls) || getTopoloniGoatCardThumbnailUrl(activePresentation.card, imageUrls))
              ? <img src={getTopoloniGoatCardOriginalUrl(activePresentation.card, imageUrls) || getTopoloniGoatCardThumbnailUrl(activePresentation.card, imageUrls)} alt={activePresentation.card?.name || "Spell attivata"} />
              : <span>✦ SPELL ✦</span>}
          </div>
          <div className="topoloni-goat-spell-activation-copy">
            <small>{activeSpellResolved ? "RISOLUZIONE SPELL · EFFETTO APPLICATO" : "ATTIVAZIONE SPELL · CATENA MAGICA"}</small>
            <h3>{activePresentation.card?.name || "Spell attivata"}</h3>
            <p>{activeSpellResolved ? "La Spell si è risolta: " + (cardDescription(activePresentation.card) || activePresentation.message || "il suo effetto è stato applicato.") : cardDescription(activePresentation.card) || "La Spell è stata attivata e il suo effetto è in attesa di risoluzione."}</p>
            <span>{activeSpellResolved ? "Risolta da " : "Giocata da "}{gameState.players?.find(item => item.id === activePresentation.playerId)?.name || "un giocatore"}</span>
          </div>
          <button type="button" onClick={event => { event.preventDefault(); event.stopPropagation(); dismissPresentation(activePresentation._presentationKey); }} aria-label="Chiudi animazione Spell">×</button>
          <div className="topoloni-goat-spell-activation-timer"><span /></div>
        </aside> : null}
        {activeChefDicePresentation ? <aside className="topoloni-goat-chef-dice" key={activePresentation._presentationKey} role="status" aria-live="polite">
          <div className="topoloni-goat-chef-dice-art">
            {(getTopoloniGoatCardOriginalUrl(activePresentation.card, imageUrls) || getTopoloniGoatCardThumbnailUrl(activePresentation.card, imageUrls))
              ? <img src={getTopoloniGoatCardOriginalUrl(activePresentation.card, imageUrls) || getTopoloniGoatCardThumbnailUrl(activePresentation.card, imageUrls)} alt="Chef a Funghi" />
              : <span>CHEF A FUNGHI</span>}
          </div>
          <div className="topoloni-goat-chef-dice-copy">
            <small>LANCIO DEL D4 · CHEF A FUNGHI</small>
            <strong>{activeChefDiceRoll}</strong>
            <span>È USCITO {activeChefDiceRoll} SU 4</span>
            <p>{activeChefDiceRoll === 1 || activeChefDiceRoll === 4
              ? "Risultato favorevole: pesca 2 carte e rimetti 1 carta dalla mano in fondo al mazzo."
              : "Nessun bonus: con questo risultato l'effetto non si attiva."}</p>
          </div>
          <button type="button" onClick={event => { event.preventDefault(); event.stopPropagation(); dismissPresentation(activePresentation._presentationKey); }} aria-label="Chiudi risultato del dado">×</button>
          <div className="topoloni-goat-chef-dice-timer"><span /></div>
        </aside> : null}
        {activeRandomEffectResult ? <aside className={"topoloni-goat-effect-result is-" + activeRandomEffectResult.kind} key={activePresentation._presentationKey} role="status" aria-live="assertive">
          <div className="topoloni-goat-effect-result-icon" aria-hidden="true">{activeRandomEffectResult.kind === "coin" ? "🪙" : "🎲"}</div>
          <div className="topoloni-goat-effect-result-copy">
            <small>EFFETTO ATTIVATO · RISULTATO CASUALE</small>
            <h3>{activeRandomEffectResult.title}</h3>
            <strong>{activeRandomEffectResult.value}</strong>
            <p>{activePresentation.message}</p>
            {(activePresentation.card?.name || activePresentation.sourceCard?.name)
              ? <span>{activePresentation.card?.name || "Effetto di " + activePresentation.sourceCard.name}</span>
              : null}
          </div>
          <button type="button" onClick={event => { event.preventDefault(); event.stopPropagation(); dismissPresentation(activePresentation._presentationKey); }} aria-label="Chiudi risultato dell'effetto">×</button>
          <div className="topoloni-goat-effect-result-timer"><span /></div>
        </aside> : null}
        {activePresentation && !activeSpellPresentation && !activeChefDicePresentation && !activeRandomEffectResult
          && (!isBattlePopupPhase(gameState.phase) || activePresentation.type === "effect") ? <aside className="topoloni-goat-comic-notice" key={activePresentation._presentationKey} role="status" aria-live="polite">
          <div className="topoloni-goat-comic-burst" aria-hidden="true">!</div>
          <div className="topoloni-goat-comic-copy">
            <small>{activePresentation.phaseLabel || (activePresentation.type === "combat" ? "RESOCONTO BATTAGLIA" : "DIARIO DI PARTITA")}</small>
            <p>{activePresentation.message}</p>
            {(activePresentation.card?.name || activePresentation.sourceCard?.name) ? <strong>{activePresentation.card?.name || "Effetto di " + activePresentation.sourceCard.name}</strong> : null}
          </div>
          <button type="button" onClick={event => { event.preventDefault(); event.stopPropagation(); dismissPresentation(activePresentation._presentationKey); }} aria-label="Chiudi resoconto">×</button>
          <div className="topoloni-goat-comic-timer"><span /></div>
        </aside> : null}

        {activeBattleAnimation ? <div className={"topoloni-goat-battle-animation outcome-" + activeBattleAnimation.outcome + (activeBattleAnimation.loser ? " loser-" + activeBattleAnimation.loser : "")} key={activeBattleAnimation._animationKey} aria-hidden="true">
          <div className="topoloni-goat-battle-animation-label">{activeBattleAnimation.outcome === "shield" ? "DIRECT SHIELD ATTACK" : "BATTLE CLASH"}</div>
          <div className="topoloni-goat-battle-fighters">
            {[0,1].map(index => {
              const card = activeBattleAnimation.cards?.[index] || null;
              const image = card
                ? (getTopoloniGoatCardOriginalUrl(card,imageUrls) || getTopoloniGoatCardThumbnailUrl(card,imageUrls))
                : "";
              const fighterClass = index === 0 ? "attacker" : "defender";
              return <div className={"topoloni-goat-battle-fighter " + fighterClass} key={card?.instanceId || index}>
                {image ? <img src={image} alt="" /> : <div className="topoloni-goat-battle-shield">🛡</div>}
                <strong>{card?.name || (index === 0 ? "ATTACCANTE" : activeBattleAnimation.target?.type === "player" ? "SCUDI" : "DIFENSORE")}</strong>
                {card ? <small>Ω {card.omega ?? card.constitution ?? "—"}</small> : null}
              </div>;
            })}
          </div>
          <div className="topoloni-goat-battle-impact">SBAM!</div>
          <span className="topoloni-goat-battle-caption">{activeBattleAnimation.outcome === "shield" ? "SHIELD HIT!" : activeBattleAnimation.outcome === "double" ? "DOUBLE K.O." : activeBattleAnimation.outcome === "ko" ? "K.O." : "FIGHT!"}</span>
        </div> : null}
        {activeDestructionAnimation ? <div className="topoloni-goat-destruction-animation" key={activeDestructionAnimation._animationKey} role="status" aria-live="polite">
          <div className="topoloni-goat-destruction-panel">
            <small>GRAVEYARD · CARTA DISTRUTTA</small>
            <strong>{activeDestructionAnimation.double ? "DOUBLE K.O." : "DISTRUTTA!"}</strong>
            {activeDestructionAnimation.sourceCard?.name ? <span>EFFETTO DI {activeDestructionAnimation.sourceCard.name}</span> : null}
            <div className="topoloni-goat-destruction-cards">
              {activeDestructionAnimation.cards.map((item,index) => {
                const card = item.card;
                const image = getTopoloniGoatCardOriginalUrl(card,imageUrls) || getTopoloniGoatCardThumbnailUrl(card,imageUrls);
                return <div className={"topoloni-goat-destruction-card " + (item.destroyed ? "is-destroyed" : "is-survivor")} key={card.instanceId || card.id || index} style={{ "--destroy-index": index }}>
                  <div className="topoloni-goat-destruction-card-art">
                    {image ? <img src={image} alt="" /> : <span>🃏</span>}
                    {item.destroyed ? <><i aria-hidden="true">✕</i><b className="shard shard-a" aria-hidden="true" /><b className="shard shard-b" aria-hidden="true" /><b className="shard shard-c" aria-hidden="true" /></> : null}
                  </div>
                  <strong>{card.name || "Carta"}</strong>
                  <span>{item.destroyed ? "DISTRUTTA" : "RESTA IN CAMPO"}</span>
                  {item.destroyed ? <small>↓ NEL CIMITERO</small> : null}
                </div>;
              })}
            </div>
            <p>La carta lascia il campo e viene spostata nel cimitero.</p>
          </div>
        </div> : null}
        {activeDrawAnimation?.cards?.length ? <div className="topoloni-goat-draw-flight" key={activeDrawAnimation._animationKey} aria-hidden="true">
          {activeDrawAnimation.cards.map((card,index) => {
            const image = getTopoloniGoatCardThumbnailUrl(card,imageUrls);
            return <div className="topoloni-goat-draw-flight-card" key={card.instanceId || index} style={{ "--draw-index": index }}>
              {image ? <img src={image} alt="" /> : <div className="topoloni-goat-draw-flight-back"><CardBack /></div>}
              <strong>{card.name || "Carta pescata"}</strong>
            </div>;
          })}
        </div> : null}
        {isBattlePhase ? <div className={"topoloni-goat-battle-guidance" + (selectedAttackerCard ? " has-selected-attacker" : availableAttackers.length ? " has-available-attacks" : "")}>
          <strong>{selectedAttackerCard ? "Attaccante selezionato" : "Fase battaglia"}</strong>
          <span>{Number(gameState.turnNumber) === 1
            ? "Nel primo turno gli attacchi sono bloccati, sia contro le Truppe sia contro gli Scudi."
            : !isActivePlayer
              ? "È il turno dell'avversario: attendi la prossima fase battaglia."
              : selectedAttackerCard
                ? "Hai selezionato " + selectedAttackerCard.name + ". Tocca una Truppa avversaria evidenziata per attaccarla" + (canAttackShieldsThroughTroops ? " oppure scegli ATTACCA GLI SCUDI." : ".")
                : availableAttackers.length
                  ? "Puoi attaccare! Tocca una tua carta evidenziata con l'etichetta ATTACCA per scegliere l'attaccante. Attacchi disponibili: " + availableAttackers.length + "."
                  : "Non hai Truppe con attacchi disponibili. Puoi concludere la battaglia e passare alla seconda fase principale."}</span>
        </div> : null}

        <div className="topoloni-goat-board-layout">
          <div className="topoloni-goat-play-area">
        <div className="topoloni-goat-live-fields">
          {[
            (gameState.players || []).find(item => item.id !== playerId),
            (gameState.players || []).find(item => item.id === playerId)
          ].filter(Boolean).map((fieldPlayer, fieldIndex) => {
            const isViewer = fieldPlayer.id === playerId;
            const commanderAbilityId = String(fieldPlayer.commander?.card?.commander_activated_effect_id || "");
            const commanderAbilityUsed = Boolean(commanderAbilityId && fieldPlayer.commander?.card?.effectUseByTurn?.[commanderAbilityId] === gameState.turnNumber);
            const commanderFieldAbilityId = String(fieldPlayer.commander?.card?.commander_field_activated_effect_id || "");
            const commanderFieldAbilityUsed = Boolean(commanderFieldAbilityId && fieldPlayer.commander?.card?.effectUseByTurn?.[commanderFieldAbilityId] === gameState.turnNumber);
            const commanderEffectReady = isViewer && isActivePlayer && isMainPhase && gameState.status === "active"
              && !gameState.pendingRuleResolution && !isResolvingSequence
              && fieldPlayer.commander?.zone === "commander"
              && commanderAbilityCanActivate(commanderAbilityId, "commander", player, opponent, gameState)
              && !(ONCE_PER_TURN_COMMANDER_EFFECTS.has(commanderAbilityId) && commanderAbilityUsed);
            const commanderFieldEffectReady = isViewer && isActivePlayer && isMainPhase && gameState.status === "active"
              && !gameState.pendingRuleResolution && !isResolvingSequence
              && fieldPlayer.commander?.zone === "field"
              && commanderAbilityCanActivate(commanderFieldAbilityId, "field", player, opponent, gameState)
              && !(ONCE_PER_TURN_COMMANDER_EFFECTS.has(commanderFieldAbilityId) && commanderFieldAbilityUsed);
            const fieldSpells = (gameState.battle?.stack || []).filter(item => item.controllerId === fieldPlayer.id && item.card);
            const fieldCharacterSlots = Array.from({ length: 3 }, (_, slotIndex) => getFieldCharacterAtSlot(fieldPlayer, slotIndex));
            const canChooseTargets = isActivePlayer && isBattlePhase && !isViewer && selectedAttackerSlot !== null;
            const canAttackThisPlayersShields = Boolean(canChooseTargets
              && (!fieldCharacterSlots.some(Boolean) || canAttackShieldsThroughTroops));
            const deckCount = Math.max(0, Number(fieldPlayer.deck?.length) || 0);
            const hiddenHandCount = Math.max(0, Number(fieldPlayer.hand?.length) || 0);
            return (
              <Fragment key={fieldPlayer.id}>
                {fieldIndex === 1 ? <>
        <div className="topoloni-goat-live-aura-row">
          <AuraCounter player={opponent} side="opponent" />
        <section className={"topoloni-goat-live-event-zone " + (gameState.eventZone?.card ? "has-event" : "is-empty") + (isPresentationCard(gameState.eventZone?.card) ? " is-resolving" : "")}>
          <span>ZONA EVENTO</span>
          {gameState.eventZone?.card
            ? <div>
                <button type="button" className="topoloni-goat-event-card-button" onClick={() => openCard(gameState.eventZone.card)}><CardThumbnail card={gameState.eventZone.card} imageUrls={imageUrls} /><span>{gameState.eventZone.card.name || "Evento in gioco"}</span></button>
                <small>Controllato da {gameState.players?.find(item => item.id === gameState.eventZone.controllerId)?.name || "giocatore"}</small>
                {isGiAvengersActive ? <div className="topoloni-goat-event-turn-action">
                  <p>+1 Omega a Mary, Chef e Ste. Nel tuo turno puoi recuperare una carta dal cimitero e poi scartarne una.</p>
                  {canUseGiAvengersTurnAction ? <>
                    <label>
                      <span>Recupera dal cimitero</span>
                      <select value={eventRecoveryInstanceId} onChange={event => { setEventRecoveryInstanceId(event.target.value); setEventDiscardInstanceId(""); }}>
                        <option value="">Scegli una carta…</option>
                        {(player?.graveyard || []).map(card => <option key={card.instanceId} value={card.instanceId}>{card.name || "Carta senza nome"}</option>)}
                      </select>
                    </label>
                    <label>
                      <span>Scarta dalla mano</span>
                      <select value={eventDiscardInstanceId} onChange={event => setEventDiscardInstanceId(event.target.value)} disabled={!eventRecoveryCard}>
                        <option value="">Scegli una carta…</option>
                        {eventDiscardCandidates.map(card => <option key={card.instanceId} value={card.instanceId}>{card.name || "Carta senza nome"}{card.instanceId === eventRecoveryInstanceId ? " · appena recuperata" : ""}</option>)}
                      </select>
                    </label>
                    <button type="button" disabled={!eventRecoveryCard || !eventDiscardCandidates.some(card => card.instanceId === eventDiscardInstanceId)} onClick={() => {
                      onActivateEventTurnEffect?.(eventRecoveryInstanceId, eventDiscardInstanceId);
                      setEventRecoveryInstanceId("");
                      setEventDiscardInstanceId("");
                    }}>Recupera e scarta</button>
                  </> : <small>{activeEvent.turnEffectUsed ? "Effetto già usato in questo turno." : isActivePlayer && isMainPhase ? "Non hai carte nel cimitero da recuperare." : "L'azione è disponibile al giocatore attivo durante il proprio turno."}</small>}
                </div> : null}
                {activeEventId === "guardare_ma_non_toccare_reveal_hand_spell_protection" ? <div className="topoloni-goat-event-turn-action">
                  <p>La mano del proprietario dell'Evento è rivelata all'avversario. Le sue Truppe sono protette dagli effetti delle Spell avversarie finché Guardare ma non toccare resta nella Zona Evento.</p>
                </div> : null}
                {!isGiAvengersActive && eventHasManualAction ? <div className="topoloni-goat-event-turn-action">
                  {activeEventId === "mai_far_arrabbiare_la_sposa_three_activations" ? <>
                    <p>Scarta una carta per dare +3 Omega a un personaggio in gioco. Attivazioni: {Number(activeEvent.activationCount)||0}/3.</p>
                    <label><span>Carta da scartare</span><select value={eventActionOptions.discardInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,discardInstanceId:event.target.value}))}><option value="">Scegli dalla mano…</option>{(player?.hand||[]).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                    <label><span>Personaggio da potenziare</span><select value={eventActionOptions.targetTroopInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,targetTroopInstanceId:event.target.value}))}><option value="">Scegli sul terreno…</option>{eventTargetTroops.map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                  </> : null}
                  {activeEventId === "final_battle_search_prophetic_then_bottom" ? <>
                    <p>Recupera una Profetica dal mazzo e poi metti una carta dalla mano in fondo al mazzo.</p>
                    <label><span>Profetica dal mazzo</span><select value={eventActionOptions.deckCardInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,deckCardInstanceId:event.target.value}))}><option value="">Scegli…</option>{(player?.deck||[]).filter(card=>card.rarity_key==="profetica").map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                    <label><span>Carta da mettere in fondo</span><select value={eventActionOptions.bottomHandInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,bottomHandInstanceId:event.target.value}))}><option value="">Scegli dalla mano…</option>{(player?.hand||[]).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                  </> : null}
                  {activeEventId === "ci_rivedremo_put_bottom_recover_character" ? <>
                    <p>Metti una carta dalla mano in fondo al mazzo per recuperare un personaggio dal cimitero.</p>
                    <label><span>Carta da mettere in fondo</span><select value={eventActionOptions.bottomHandInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,bottomHandInstanceId:event.target.value}))}><option value="">Scegli dalla mano…</option>{(player?.hand||[]).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                    <label><span>Personaggio dal cimitero</span><select value={eventActionOptions.graveyardCharacterInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,graveyardCharacterInstanceId:event.target.value}))}><option value="">Scegli…</option>{(player?.graveyard||[]).filter(card=>cardType(card)==="troop"||cardType(card)==="commander").map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                  </> : null}
                  {activeEventId === "momento_game_spend_aura_extra_attack" ? <>
                    <p>Spendi 1 Aura per assegnare un attacco aggiuntivo a una tua Truppa.</p>
                    <label><span>Truppa</span><select value={eventActionOptions.troopInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,troopInstanceId:event.target.value}))}><option value="">Scegli…</option>{(player?.troops||[]).filter(Boolean).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                  </> : null}
                  {activeEventId === "goffis_dynasty_family_bonus_recycle_opponent_grave" ? <>
                    <p>Scegli una carta dal cimitero avversario da rimescolare nel suo mazzo.</p>
                    <label><span>Carta avversaria</span><select value={eventActionOptions.opponentGraveyardInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,opponentGraveyardInstanceId:event.target.value}))}><option value="">Scegli…</option>{(opponent?.graveyard||[]).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                  </> : null}
                  {activeEventId === "my_secret_graveyard_bottom_buff_troop" ? <>
                    <p>Metti una carta dal tuo cimitero in fondo al mazzo per dare +2 Omega a una tua Truppa fino alla fine del turno.</p>
                    <label><span>Carta dal cimitero</span><select value={eventActionOptions.graveyardInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,graveyardInstanceId:event.target.value}))}><option value="">Scegli una carta…</option>{(player?.graveyard||[]).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                    <label><span>Truppa da potenziare</span><select value={eventActionOptions.targetTroopInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,targetTroopInstanceId:event.target.value}))}><option value="">Scegli una tua Truppa…</option>{(player?.troops||[]).filter(Boolean).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                  </> : null}
                  {activeEventId === "furiosa_bounce_team_omega_debuff" ? <>
                    <p>Riporta una tua Truppa dal terreno alla mano: tutte le Truppe avversarie perderanno 2 Omega fino alla fine del turno.</p>
                    <label><span>Truppa da riportare in mano</span><select value={eventActionOptions.troopInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,troopInstanceId:event.target.value}))}><option value="">Scegli una tua Truppa…</option>{(player?.troops||[]).filter(Boolean).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                  </> : null}
                  {activeEventId === "who_is_she_draw_dignitosa_mill" ? <p>Pesca una carta. Se è una Truppa Dignitosa o CMP, la prima carta del mazzo avversario viene mandata al cimitero.</p> : null}
                  {activeEventId === "salva_anche_me_chef_spend_two_aura_recover_character" ? <>
                    <p>Tappa 2 Aura per aggiungere un personaggio dal tuo cimitero alla mano. Aura disponibili: {player?.aura ?? 0}.</p>
                    <label><span>Personaggio da recuperare</span><select value={eventActionOptions.graveyardCharacterInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,graveyardCharacterInstanceId:event.target.value}))}><option value="">Scegli dal cimitero…</option>{(player?.graveyard||[]).filter(card=>cardType(card)==="troop"||cardType(card)==="commander").map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                  </> : null}
                  {activeEventId === "becoming_holmes_reveal_search_cmp_prophetic_bottom" ? <>
                    <p>Rivela una carta Dignitosa o Non Dignitosa dalla mano, cerca una Truppa CMP o Profetica nel mazzo e poi metti una carta dalla mano in fondo.</p>
                    <label><span>Carta da rivelare dalla mano</span><select value={eventActionOptions.revealCharacterInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,revealCharacterInstanceId:event.target.value}))}><option value="">Scegli una Truppa…</option>{(player?.hand||[]).filter(card=>cardType(card)==="troop"&&["dignitosa","non-dignitosa"].includes(String(card.rarity_key||"").toLowerCase())).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                    <label><span>Truppa CMP o Profetica dal mazzo</span><select value={eventActionOptions.deckCardInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,deckCardInstanceId:event.target.value,bottomHandInstanceId:""}))}><option value="">Scegli dal mazzo…</option>{(player?.deck||[]).filter(card=>cardType(card)==="troop"&&["cmp","profetica"].includes(String(card.rarity_key||"").toLowerCase())).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                    <label><span>Carta da mettere in fondo al mazzo</span><select value={eventActionOptions.bottomHandInstanceId||""} onChange={event=>setEventActionOptions(old=>({...old,bottomHandInstanceId:event.target.value}))}><option value="">Scegli dalla mano…</option>{eventHolmesBottomCandidates.map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}{card.instanceId===eventActionOptions.deckCardInstanceId?" · appena cercata":""}</option>)}</select></label>
                  </> : null}
                  {canUseEventAbility ? <button type="button" disabled={!eventActionReady} onClick={()=>{
                    const result = onActivateEventAbility?.(eventActionOptions);
                    if (result?.ok !== false) setEventActionOptions({});
                  }}>Attiva effetto Evento</button> : <small>Disponibile al giocatore attivo durante la propria fase principale.</small>}
                </div> : null}
              </div>
            : <small>Nessun Evento attualmente in gioco</small>}
          {canAdvance ? <button
            type="button"
            className="topoloni-goat-center-advance"
            onClick={advanceGame}
            title={advanceDescription}
            aria-label={"Avanza. " + advanceDescription}
          >
            <span>AVANZA</span>
            <small>{advanceHint}</small>
          </button> : null}
        </section>
          <AuraCounter player={player} side="player" />
        </div>
{gameState.pendingRuleResolution?.type === "final_battle_discard_choice" && gameState.pendingRuleResolution.playerId === playerId ? <section className="topoloni-goat-event-turn-action topoloni-goat-pending-rule topoloni-goat-final-battle-pending">
          <strong>Final Battle · scegli una carta da scartare</strong>
          <p>Con Croce, Final Battle ha ridotto di 3 Omega la Truppa avversaria. Ora scegli una carta dalla tua mano da mandare al cimitero.</p>
          <label><span>Carta da scartare</span><select value={finalBattleDiscardChoiceId} onChange={event => setFinalBattleDiscardChoiceId(event.target.value)}>
            <option value="">Scegli dalla tua mano…</option>
            {(player?.hand || []).map(card => <option key={card.instanceId} value={card.instanceId}>{card.name || "Carta senza nome"}</option>)}
          </select></label>
          <button type="button" disabled={!player?.hand?.some(card => card.instanceId === finalBattleDiscardChoiceId)} onClick={() => {
            const result = onResolveFinalBattleDiscardChoice?.(finalBattleDiscardChoiceId);
            if (result?.ok !== false) setFinalBattleDiscardChoiceId("");
          }}>Conferma scarto</button>
        </section> : null}
                
        {gameState.pendingRuleResolution?.type === "bera_e_kuma_graveyard_choice" && gameState.pendingRuleResolution.playerId === playerId ? <section className="topoloni-goat-event-turn-action topoloni-goat-pending-rule">
          <strong>Bera e Kuma · scelta del cimitero</strong>
          <p>Scegli una carta dal tuo cimitero da mettere in fondo al tuo mazzo.</p>
          <label><span>Carta da rimettere nel mazzo</span><select value={beraKumaGraveyardChoiceId} onChange={event=>setBeraKumaGraveyardChoiceId(event.target.value)}><option value="">Scegli dal cimitero…</option>{(player?.graveyard||[]).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
          <button type="button" disabled={!beraKumaGraveyardChoiceId} onClick={()=>{onResolveBeraKumaGraveyardChoice?.(beraKumaGraveyardChoiceId);setBeraKumaGraveyardChoiceId("");}}>Conferma scelta</button>
        </section> : null}
        {gameState.pendingRuleResolution?.type === "mai_fare_arrabbiare_la_sposa_destroy_choice" && gameState.pendingRuleResolution.playerId === playerId ? <section className="topoloni-goat-event-turn-action topoloni-goat-pending-rule">
          <strong>Mai fare arrabbiare la sposa · scegli la Truppa da distruggere</strong>
          <p>Hai rivelato un Personaggio: scegli una Truppa avversaria da distruggere.</p>
          <small>Carta rivelata: {gameState.pendingRuleResolution.revealedCard?.name || "Personaggio"}</small>
          <label><span>Truppa avversaria</span><select value={maiFareArrabbiareTargetId} onChange={event => setMaiFareArrabbiareTargetId(event.target.value)}><option value="">Scegli una Truppa…</option>{(opponent?.troops || []).filter(Boolean).map(card => <option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
          <button type="button" disabled={!opponent?.troops?.some(card => card?.instanceId === maiFareArrabbiareTargetId)} onClick={() => { onResolveMaiFareArrabbiareLaSposaChoice?.(maiFareArrabbiareTargetId); setMaiFareArrabbiareTargetId(""); }}>Distruggi Truppa</button>
        </section> : null}
        {gameState.pendingRuleResolution?.type === "vullo_trumpo_choice" && gameState.pendingRuleResolution.playerId === playerId ? <section className="topoloni-goat-event-turn-action topoloni-goat-pending-rule">
          <strong>Vullo Trumpo · scegli una penalità</strong>
          <p>Scegli se scartare una carta dalla mano oppure distruggere un tuo Personaggio sul campo.</p>
          {(player?.hand||[]).length ? <>
            <label><span>Carta da scartare</span><select value={vulloTrumpoDiscardChoiceId} onChange={event=>{setVulloTrumpoDiscardChoiceId(event.target.value);setVulloTrumpoDestroyChoiceId("");}}><option value="">Scegli dalla mano…</option>{(player?.hand||[]).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
            <button type="button" disabled={!vulloTrumpoDiscardChoiceId} onClick={()=>{onResolveVulloTrumpoChoice?.({type:"discard",instanceId:vulloTrumpoDiscardChoiceId});setVulloTrumpoDiscardChoiceId("");}}>Scarta carta</button>
          </> : null}
          {vulloTrumpoDestroyCandidates.length ? <>
            <label><span>Personaggio da distruggere</span><select value={vulloTrumpoDestroyChoiceId} onChange={event=>{setVulloTrumpoDestroyChoiceId(event.target.value);setVulloTrumpoDiscardChoiceId("");}}><option value="">Scegli un tuo Personaggio…</option>{vulloTrumpoDestroyCandidates.map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}{card.game_type === "commander" ? " · Commander" : ""}</option>)}</select></label>
            <button type="button" disabled={!vulloTrumpoDestroyChoiceId} onClick={()=>{onResolveVulloTrumpoChoice?.({type:"destroy",instanceId:vulloTrumpoDestroyChoiceId});setVulloTrumpoDestroyChoiceId("");}}>Distruggi Personaggio</button>
          </> : null}
        </section> : null}

        {gameState.pendingRuleResolution?.type === "lady_furiosa_discard_choice" && gameState.pendingRuleResolution.playerId === playerId && fieldPlayer.id === playerId ? <aside className="topoloni-goat-lady-furiosa-overlay" role="dialog" aria-modal="true" aria-labelledby="topoloni-goat-lady-furiosa-title">
          <section className="topoloni-goat-lady-furiosa-dialog">
            <header className="topoloni-goat-lady-furiosa-heading">
              <div>
                <small>SCELTA OBBLIGATORIA · RISPOSTA AVVERSARIA</small>
                <strong id="topoloni-goat-lady-furiosa-title">Lady Furiosa Regina Cattiva</strong>
              </div>
              <span>DECIDI TU</span>
            </header>
            <p>Il Commander avversario ha attivato la sua abilità. Tocca una carta dalla tua mano per scartarla.{player?.deck?.length ? " In alternativa, manda al cimitero le prime " + Math.min(2, player.deck.length) + " carte del tuo mazzo." : " Il tuo mazzo è vuoto: puoi soltanto scartare."}</p>
            <div className="topoloni-goat-lady-furiosa-modes" role="group" aria-label="Scegli la penalità">
              {player?.hand?.length ? <button type="button" className={ladyFuriosaChoiceType === "discard" ? "is-selected" : ""} aria-pressed={ladyFuriosaChoiceType === "discard"} onClick={() => { setLadyFuriosaChoiceType("discard"); setLadyFuriosaDiscardChoiceId(""); }}>
                <strong>SCARTA UNA CARTA</strong><small>Scegli quale dalla tua mano</small>
              </button> : null}
              {player?.deck?.length ? <button type="button" className={ladyFuriosaChoiceType === "mill" ? "is-selected" : ""} aria-pressed={ladyFuriosaChoiceType === "mill"} onClick={() => { setLadyFuriosaChoiceType("mill"); setLadyFuriosaDiscardChoiceId(""); }}>
                <strong>MACINA IL MAZZO</strong><small>Prime {Math.min(2, player.deck.length)} carte</small>
              </button> : null}
            </div>
            {ladyFuriosaChoiceType === "discard" && player?.hand?.length ? <div className="topoloni-goat-lady-furiosa-cards" role="group" aria-label="Scegli la carta da scartare">
              {player.hand.map(card => {
                const thumbnail = getTopoloniGoatCardThumbnailUrl(card, imageUrls);
                const isSelected = ladyFuriosaDiscardChoiceId === card.instanceId;
                return <button type="button" key={card.instanceId} className={isSelected ? "is-selected" : ""} aria-pressed={isSelected} aria-label={"Scarta " + (card.name || "carta senza nome")} title={card.name || "Carta senza nome"} onClick={() => setLadyFuriosaDiscardChoiceId(card.instanceId)}>
                  {thumbnail ? <img src={thumbnail} alt="" loading="eager" decoding="async" draggable={false} /> : <span className="topoloni-goat-lady-furiosa-card-fallback">🃏</span>}
                  <strong>{card.name || "Carta senza nome"}</strong>
                </button>;
              })}
            </div> : null}
            <footer className="topoloni-goat-lady-furiosa-footer">
              <span>{ladyFuriosaChoiceType === "discard"
                ? (ladyFuriosaDiscardChoiceId ? "Carta selezionata: " + (player?.hand?.find(card => card.instanceId === ladyFuriosaDiscardChoiceId)?.name || "—") : "Tocca una carta per selezionarla")
                : ladyFuriosaChoiceType === "mill" ? "Verranno mandate al cimitero le prime due carte del mazzo" : "Scegli una delle due possibilità"}</span>
              <button type="button" disabled={
                (ladyFuriosaChoiceType !== "discard" && ladyFuriosaChoiceType !== "mill")
                || (ladyFuriosaChoiceType === "discard" && !player?.hand?.some(card => card.instanceId === ladyFuriosaDiscardChoiceId))
                || (ladyFuriosaChoiceType === "mill" && !(player?.deck?.length))
              } onClick={() => {
                const result = onResolveLadyFuriosaChoice?.({
                  type: ladyFuriosaChoiceType,
                  ...(ladyFuriosaChoiceType === "discard" ? { instanceId: ladyFuriosaDiscardChoiceId } : {})
                });
                if (result?.ok !== false) {
                  setLadyFuriosaChoiceType("");
                  setLadyFuriosaDiscardChoiceId("");
                }
              }}>{ladyFuriosaChoiceType === "discard" ? "Conferma scarto" : ladyFuriosaChoiceType === "mill" ? "Conferma scelta" : "Conferma"}</button>
            </footer>
          </section>
        </aside> : null}
        {gameState.pendingRuleResolution?.type === "giorgia_darco_draw_choice" && gameState.pendingRuleResolution.playerId === playerId ? <section className="topoloni-goat-event-turn-action topoloni-goat-pending-rule">
          <strong>Giorgia D'Arco · pescata obbligatoria</strong>
          <p>Hai rivelato le prime due carte del mazzo. Scegli quale aggiungere alla mano; l'altra verrà messa in fondo.</p>
          <label><span>Carta da aggiungere alla mano</span><select value={giorgiaDrawChoiceId} onChange={event=>setGiorgiaDrawChoiceId(event.target.value)}>
            <option value="">Scegli una delle due carte…</option>
            {(gameState.pendingRuleResolution.revealedInstanceIds || []).map(instanceId => (player?.deck || []).find(card => card.instanceId === instanceId)).filter(Boolean).map(card => <option key={card.instanceId} value={card.instanceId}>{card.name || "Carta senza nome"}</option>)}
          </select></label>
          <button type="button" disabled={!giorgiaDrawChoiceId} onClick={()=>{onResolveGiorgiaDarcoDrawChoice?.(giorgiaDrawChoiceId);setGiorgiaDrawChoiceId("");}}>Conferma pescata</button>
        </section> : null}
        {gameState.pendingRuleResolution?.type === "re_stregone_draw_bottom_choice" && gameState.pendingRuleResolution.playerId === playerId ? <section className="topoloni-goat-event-turn-action topoloni-goat-pending-rule">
          <strong>Re Stregone Sburrazio · effetto obbligatorio</strong>
          <p>Hai rivelato un Evento.{(gameState.pendingRuleResolution.extraDrawnInstanceIds || []).length ? " Hai pescato automaticamente un'altra carta." : " Il mazzo era vuoto e non hai potuto pescare un'altra carta."} Scegli una carta dalla mano da mettere in fondo al mazzo.</p>
          <label><span>Carta da mettere in fondo</span><select value={sburrazioBottomChoiceId} onChange={event=>setSburrazioBottomChoiceId(event.target.value)}>
            <option value="">Scegli dalla mano…</option>
            {(player?.hand || []).map(card => <option key={card.instanceId} value={card.instanceId}>{card.name || "Carta senza nome"}</option>)}
          </select></label>
          <button type="button" disabled={!sburrazioBottomChoiceId} onClick={()=>{onResolveReStregoneDrawChoice?.(sburrazioBottomChoiceId);setSburrazioBottomChoiceId("");}}>Metti in fondo al mazzo</button>
        </section> : null}
        {gameState.pendingRuleResolution?.type === "re_stregone_optional_reveal" && gameState.pendingRuleResolution.playerId === playerId ? <section className="topoloni-goat-event-turn-action topoloni-goat-pending-rule">
          <strong>Re Stregone · rivelazione facoltativa</strong>
          <p>Hai pescato <b>{(player?.hand || []).find(card => card.instanceId === gameState.pendingRuleResolution.drawnInstanceId)?.name || "una carta"}</b>. Puoi rivelarla: se non è una Truppa, pescherai un'altra carta.</p>
          <div className="topoloni-goat-ability-actions">
            <button type="button" onClick={()=>onResolveReStregoneRevealChoice?.(true)}>Rivela la carta</button>
            <button type="button" onClick={()=>onResolveReStregoneRevealChoice?.(false)}>Non rivelare</button>
          </div>
        </section> : null}
                </> : null}
              <article className={"topoloni-goat-live-field " + (isViewer ? "is-player " : "is-opponent ") + (fieldPlayer.id === gameState.activePlayerId ? "is-active" : "") + (activePresentation?.playerId === fieldPlayer.id && activePresentation.type === "resource" ? " is-resolving" : "")}>
                <header>
                  <div><h4>{fieldPlayer.name}</h4><small>{isViewer ? "Il tuo campo" : "Campo avversario"}</small></div>
                </header>
                <div className={"topoloni-goat-live-outer-zones " + (isViewer ? "is-player" : "is-opponent")}>
                  <div className="topoloni-goat-live-pile deck">
                    <span>MAZZO</span>
                    <div className="topoloni-goat-deck-stack" aria-label={"Mazzo con " + deckCount + " carte"}>
                      {deckCount > 0 ? <>
                        <CardBack className="topoloni-goat-deck-card deck-card-back-left" />
                        <CardBack className="topoloni-goat-deck-card deck-card-back-middle" />
                        <CardBack className="topoloni-goat-deck-card deck-card-back-top" />
                      </> : <span className="topoloni-goat-deck-empty">VUOTO</span>}
                      <strong>{deckCount}</strong>
                    </div>
                    <small>carte</small>
                  </div>
                  <div className={"topoloni-goat-live-shields" + (canAttackThisPlayersShields ? " is-attackable" : "")} aria-label={String(fieldPlayer.shields || 0) + " scudi rimanenti" + (canAttackThisPlayersShields ? ", bersaglio attaccabile" : "")}>
                    {Array.from({length:Math.max(0,Math.min(3,Number(fieldPlayer.shields)||0))},(_,index)=><svg key={index} viewBox="0 0 24 26" aria-hidden="true"><path d="M12 1.8 21 5.4v7.1c0 5.3-3.8 8.8-9 11.6-5.2-2.8-9-6.3-9-11.6V5.4z"/><path d="m8.2 12.8 2.5 2.4 5.2-5.5"/></svg>)}
                    <small>SCUDI · {fieldPlayer.shields}</small>
                    {canAttackThisPlayersShields ? <strong>BERSAGLIO DISPONIBILE</strong> : null}
                  </div>
                  <button type="button" className="topoloni-goat-live-pile graveyard" onClick={() => setOpenedGraveyardPlayerId(fieldPlayer.id)} aria-haspopup="dialog" aria-label={"Apri il cimitero di " + fieldPlayer.name + " · " + (fieldPlayer.graveyard?.length || 0) + " carte"}>
                    <span>CIMITERO</span><strong>{fieldPlayer.graveyard?.length || 0}</strong><small>Tocca per consultare</small>
                  </button>
                </div>
                {isViewer ? <div className="topoloni-goat-field-hand" aria-label="La tua mano">
                  {(fieldPlayer.hand || []).map((card,index) => {
                    const src=getTopoloniGoatCardThumbnailUrl(card,imageUrls);
                    const isMulliganSelected=mulliganSelectedIds.includes(card.instanceId);
                    return <button type="button" className={"topoloni-goat-hand-card" + (canChooseMulligan && isMulliganSelected ? " is-mulligan-selected" : "")} key={card.instanceId || card.cardId || card.id || index} onClick={() => openCard(card)} aria-pressed={canChooseMulligan ? isMulliganSelected : undefined} aria-label={"Apri dettagli " + (card.name || "carta")} title={canChooseMulligan ? "Apri la carta per leggerne l'effetto e scegliere se sostituirla" : (card.name || "Apri carta")}>{src ? <img src={src} alt="" loading="eager" decoding="async" draggable={false} /> : <span>🃏</span>}</button>;
                  })}
                </div> : activeEvent?.card?.effect_id === "guardare_ma_non_toccare_reveal_hand_spell_protection" && activeEvent.controllerId === fieldPlayer.id
                  ? <div className="topoloni-goat-field-hand opponent-hand is-revealed" aria-label={"Mano rivelata di " + fieldPlayer.name}>
                      {(fieldPlayer.hand || []).map((card,index) => <button type="button" className="topoloni-goat-hand-card" key={card.instanceId || card.id || index} onClick={() => openCard(card,true)} aria-label={"Carta rivelata: " + (card.name || "carta")} title={card.name || "Carta rivelata"}>
                        <CardThumbnail card={card} imageUrls={imageUrls} />
                      </button>)}
                    </div>
                  : <div className="topoloni-goat-field-hand opponent-hand" aria-label={hiddenHandCount + " carte avversarie coperte"}>
                      {Array.from({length:Math.min(5,hiddenHandCount)},(_,index)=><CardBack key={index} className="topoloni-goat-hidden-hand-card" />)}
                      {hiddenHandCount>5 ? <small>+{hiddenHandCount-5}</small> : null}
                    </div>}
                <div className={"topoloni-goat-live-inner-zones " + (isViewer ? "is-player" : "is-opponent")}>
                  <div className="topoloni-goat-live-commander-zone">
                <div className={"topoloni-goat-live-commander" + (isPresentationCard(fieldPlayer.commander?.card) ? " is-resolving" : "")}>
                  <span>COMMANDER</span>
                  {fieldPlayer.commander?.card ? <>
                    <button type="button" className="topoloni-goat-live-commander-card" onClick={() => openCard(fieldPlayer.commander.card)} aria-label={"Apri dettagli Commander " + fieldPlayer.commander.card.name + " · Omega " + getEffectiveOmegaValue(gameState, fieldPlayer.id, fieldPlayer.commander.card)}>
                      <CardThumbnail card={fieldPlayer.commander.card} imageUrls={imageUrls} preferOriginal />
                      {fieldPlayer.commander.zone !== "field" ? <span className="topoloni-goat-omega-badge" aria-hidden="true">Ω {getEffectiveOmegaValue(gameState, fieldPlayer.id, fieldPlayer.commander.card)}</span> : null}
                    </button>
                    {fieldPlayer.commander.zone === "field"
                      ? <small>Schierato · slot {Number.isInteger(fieldPlayer.commander.slotIndex) ? fieldPlayer.commander.slotIndex + 1 : getFirstFreeTroopSlot(fieldPlayer) + 1}</small>
                      : <small>Disponibile</small>}
                  </> : <small>Nessun Commander</small>}
                </div>
                  </div>
                <div className="topoloni-goat-live-troops">
                  {Array.from({ length: 3 }, (_, index) => {
                    const savedCommanderSlot = fieldPlayer.commander?.zone === "field" ? Number(fieldPlayer.commander.slotIndex) : -1;
                    const commanderSlotIndex = Number.isInteger(savedCommanderSlot) && savedCommanderSlot >= 0
                      ? savedCommanderSlot
                      : fieldPlayer.commander?.zone === "field" ? getFirstFreeTroopSlot(fieldPlayer) : -1;
                    const isDeployedCommander = commanderSlotIndex === index;
                    const troop = fieldPlayer.troops?.[index] || (isDeployedCommander ? fieldPlayer.commander?.card : null);
                    return (
                    <div className={"topoloni-goat-live-troop " + (troop ? "occupied" : "empty") + (isPresentationCard(troop) ? " is-resolving" : "")} key={index}>
                      {troop ? <><button type="button" className={"topoloni-goat-live-troop-card" + (isViewer && isActivePlayer && isBattlePhase && Number(gameState.turnNumber) > 1 && canTroopAttack(gameState, playerId, troop) ? " is-attack-selectable" : "") + (isViewer && selectedAttackerSlot === index ? " is-selected-attacker" : "") + (canChooseTargets ? " is-attack-target" : "")} onClick={() => {
                          if (isViewer && isActivePlayer && isBattlePhase && Number(gameState.turnNumber) > 1 && canTroopAttack(gameState, playerId, troop)) {
                            setSelectedAttackerSlot(index);
                            return;
                          }
                          if (canChooseTargets) {
                            onAttack?.(selectedAttackerSlot, { type: "troop", playerId: fieldPlayer.id, slotIndex: index }, attackPayment);
                            setSelectedAttackerSlot(null);
                            return;
                          }
                          openCard(troop);
                        }} aria-label={(canChooseTargets ? "Attacca " : "Seleziona o apri ") + troop.name + " · Omega " + getEffectiveOmegaValue(gameState, fieldPlayer.id, troop)} aria-pressed={isViewer && selectedAttackerSlot === index}>
                          <CardThumbnail card={troop} imageUrls={imageUrls} preferOriginal={isDeployedCommander} /><span className="topoloni-goat-omega-badge" aria-hidden="true">Ω {getEffectiveOmegaValue(gameState, fieldPlayer.id, troop)}</span><span>{troop.name}</span><small>{isDeployedCommander ? "COMMANDER · " : ""}{(Number(troop.attacksThisTurn)||0) + "/" + getTroopAttackAllowance(gameState, fieldPlayer.id, troop) + " ATT."}</small>
                        </button>
                        {isViewer && gameState.phase === "battle_response" && gameState.battle?.attack?.target?.type === "troop" && gameState.battle.attack.target.playerId === fieldPlayer.id && troop.instanceId === getFieldCharacterAtSlot(fieldPlayer, gameState.battle.attack.target.slotIndex)?.instanceId && troop.effect_id === "giorgia_gothic_doll_discard_negate_attack" && gameState.battle.priorityPlayerId === playerId ? <div className="topoloni-goat-event-turn-action">
                          <p>Giorgia Gothic Doll può scartare una carta per negare questo attacco. Il personaggio attaccante perde anche 1 Omega.</p>
                          {(gameState.battle?.stack || []).length > 0 ? <small>Completa prima la catena di Spell: l'abilità sarà disponibile quando non ci saranno più Spell in risoluzione.</small> : null}
                          <label><span>Carta da scartare</span><select value={defenseDiscardInstanceId} onChange={event=>setDefenseDiscardInstanceId(event.target.value)}><option value="">Scegli dalla mano…</option>{(player?.hand||[]).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                          <button type="button" disabled={!defenseDiscardInstanceId || (gameState.battle?.stack || []).length > 0} onClick={()=>{onResolveTroopDefenseAbility?.(troop.instanceId,{discardInstanceId:defenseDiscardInstanceId});setDefenseDiscardInstanceId("");}}>Nega l'attacco</button>
                        </div> : null}
                        {isViewer && isActivePlayer && isMainPhase && troop.effect_id === "enry_goat_graveyard_bottom_omega_three" ? <div className="topoloni-goat-event-turn-action">
                          <label><span>Carta da mettere in fondo al mazzo</span><select value={troopActionOptions.graveyardInstanceId||""} onChange={event=>setTroopActionOptions(old=>({...old,graveyardInstanceId:event.target.value}))}><option value="">Scegli dal cimitero…</option>{(player?.graveyard||[]).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                          <button type="button" disabled={!troopActionOptions.graveyardInstanceId} onClick={()=>{onActivateTroopAbility?.(troop.instanceId,{graveyardInstanceId:troopActionOptions.graveyardInstanceId});setTroopActionOptions({});}}>Attiva Enry Goat · +3 Omega</button>
                        </div> : null}
                        {isViewer && isActivePlayer && isMainPhase && troop.effect_id === "the_iacker_opponent_top_three_once_turn" ? <div className="topoloni-goat-event-turn-action">
                          {troop.effectUseByTurn?.the_iacker_opponent_top_three_once_turn === gameState.turnNumber
                            ? <p>Hai già utilizzato l'abilità di The Iacker in questo turno.</p>
                            : <>
                              {iackerTopCards.length ? <>
                                <p>Riordina le prime {iackerTopCards.length} carte del mazzo avversario (dalla cima verso il basso). Ogni carta deve essere scelta una sola volta.</p>
                                {iackerTopCards.map((topCard, position) => <label key={topCard.instanceId}><span>Posizione {position+1}</span><select value={iackerOrderedIds[position]||""} onChange={event=>setTroopActionOptions(old=>{const values=Array.from({length:iackerTopCards.length},(_,index)=>(old.orderedInstanceIds||[])[index]||"");values[position]=event.target.value;return {...old,orderedInstanceIds:values};})}><option value="">Scegli carta…</option>{iackerTopCards.map(optionCard=><option key={optionCard.instanceId} value={optionCard.instanceId} disabled={iackerOrderedIds.some((id,index)=>index!==position&&id===optionCard.instanceId)}>{optionCard.name}</option>)}</select></label>)}
                              </> : <p>Il mazzo avversario è vuoto: l'abilità non è attivabile.</p>}
                              <button type="button" disabled={!iackerOrderValid} onClick={()=>{onActivateTroopAbility?.(troop.instanceId,{orderedInstanceIds:iackerOrderedIds});setTroopActionOptions({});}}>Attiva The Iacker</button>
                            </>}
                        </div> : null}
                      </> : <><b>Slot {index + 1}</b><small>Truppa libero</small></>}
                    </div>
                    );
                  })}
                </div>
                {isViewer && isActivePlayer && isBattlePhase && selectedAttackerCard && ["bera_demon_slayer_attack_fetch_spell_bottom_hand","kuma_prince_charming_recover_spell_attack"].includes(String(selectedAttackerCard.effect_id||"")) ? <div className="topoloni-goat-event-turn-action">
                  {selectedAttackerCard.effect_id === "bera_demon_slayer_attack_fetch_spell_bottom_hand" ? <>
                    <p>Durante l'attacco aggiungi una Spell dal mazzo alla mano, poi metti una carta dalla mano in fondo al mazzo.</p>
                    <label><span>Spell da aggiungere</span><select value={attackPayment.deckSpellInstanceId||""} onChange={event=>setAttackPayment(old=>({...old,deckSpellInstanceId:event.target.value}))}><option value="">Scegli Spell…</option>{(player?.deck||[]).filter(card=>cardType(card)==="spell").map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                    <label><span>Carta da mettere in fondo</span><select value={attackPayment.bottomHandInstanceId||""} onChange={event=>setAttackPayment(old=>({...old,bottomHandInstanceId:event.target.value}))}><option value="">Scegli dalla mano…</option>{(player?.hand||[]).map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label>
                  </> : null}
                  {selectedAttackerCard.effect_id === "kuma_prince_charming_recover_spell_attack" ? <label><span>Spell da recuperare dal cimitero</span><select value={attackPayment.graveyardSpellInstanceId||""} onChange={event=>setAttackPayment(old=>({...old,graveyardSpellInstanceId:event.target.value}))}><option value="">Scegli Spell…</option>{(player?.graveyard||[]).filter(card=>cardType(card)==="spell").map(card=><option key={card.instanceId} value={card.instanceId}>{card.name}</option>)}</select></label> : null}
                </div> : null}
                {canChooseTargets ? <div className="topoloni-goat-target-actions">
                  {fieldCharacterSlots.some(Boolean)
                    ? <>
                        <p>Tocca direttamente una carta avversaria sul campo per attaccarla.</p>
                        {canAttackShieldsThroughTroops ? <button type="button" className="topoloni-goat-shield-attack-button" onClick={() => { onAttack?.(selectedAttackerSlot, { type: "player", playerId: fieldPlayer.id }, attackPayment); setSelectedAttackerSlot(null); }}>🛡 ATTACCA DIRETTAMENTE GLI SCUDI</button> : null}
                      </>
                    : <button type="button" className="topoloni-goat-shield-attack-button" onClick={() => { onAttack?.(selectedAttackerSlot, { type: "player", playerId: fieldPlayer.id }, attackPayment); setSelectedAttackerSlot(null); }}>🛡 ATTACCA GLI SCUDI</button>}
                </div> : null}
                  <div className="topoloni-goat-live-spell-zone">
                    <span>MAGIA</span>
                    {fieldSpells.length
                      ? fieldSpells.map((item,index)=><button type="button" className="topoloni-goat-spell-card-button" key={item.card.instanceId || index} onClick={()=>openCard(item.card)}><CardThumbnail card={item.card} imageUrls={imageUrls} /><span>{item.card.name || "Spell in catena"}</span></button>)
                      : <small>Nessuna Spell in catena</small>}
                  </div>
                </div>
                {isViewer && isActivePlayer && isMainPhase && fieldPlayer.commander?.zone === "commander" ? <div className="topoloni-goat-commander-corner-actions">
                  {commanderAbilityId && !AUTOMATIC_DRAW_COMMANDER_EFFECTS.has(commanderAbilityId) ? <button type="button" className="topoloni-goat-commander-activate" disabled={!commanderEffectReady} title={commanderEffectReady ? "Attiva l'abilità del Commander fuori dal campo" : "L'abilità sarà disponibile quando saranno soddisfatte le sue condizioni"} onClick={() => setCommanderAbilityDialog({ kind: "commander", effectId: commanderAbilityId, card: fieldPlayer.commander.card })}>Abilità Commander</button> : null}
                  <button type="button" className="topoloni-goat-commander-deploy" disabled={Boolean(gameState.pendingRuleResolution) || getFirstFreeTroopSlot(fieldPlayer) < 0 || Number(fieldPlayer.aura ?? 0) < Number(fieldPlayer.commander.card.aura_cost ?? 6)} title={getFirstFreeTroopSlot(fieldPlayer) < 0 ? "Campo pieno: libera uno slot Truppa per schierare il Commander." : "Schiera il Commander nel primo slot libero."} onClick={() => {
                    const enterId = String(fieldPlayer.commander.card.commander_enter_effect_id || "");
                    if (["bera_e_kuma_each_player_bottom_grave","re_stregone_recover_event_from_graveyard","vullo_trumpo_coin_discard_or_destroy"].includes(enterId)) {
                      setCommanderAbilityDialog({ kind: "enter", effectId: enterId, card: fieldPlayer.commander.card });
                    } else onCommanderEntersField?.({});
                  }}>
                    {getFirstFreeTroopSlot(fieldPlayer) < 0 ? "Campo pieno" : "Schiera · " + (fieldPlayer.commander.card.aura_cost ?? 6) + " Aura"}
                  </button>
                </div> : null}
                {isViewer && isActivePlayer && isMainPhase && fieldPlayer.commander?.zone === "field" && commanderFieldEffectReady ? <div className="topoloni-goat-commander-corner-actions">
                  <button type="button" className="topoloni-goat-commander-activate" onClick={() => setCommanderAbilityDialog({ kind: "field", effectId: commanderFieldAbilityId, card: fieldPlayer.commander.card })}>Attiva effetto</button>
                </div> : null}
              </article>
              </Fragment>
            );
          })}
        </div>

        
          </div>
        </div>
        <div className="topoloni-goat-live-actions topoloni-goat-live-actions-bottom">
          {canPassPriority ? <button type="button" onClick={onPassPriority}>Passa priorità</button> : null}
          {canBeginBattlePhase ? <button type="button" className="topoloni-goat-phase-action" onClick={onBeginBattlePhase}>Vai alla battaglia</button> : null}
          {canSkipBattle ? <button type="button" onClick={onSkipBattlePhase}>Salta battaglia</button> : null}
          {canFinishBattle ? <button type="button" className="topoloni-goat-phase-action" onClick={onFinishBattlePhase}>Concludi battaglia · seconda fase</button> : null}
          {canEndTurn ? <button type="button" onClick={onEndTurn}>Termina turno</button> : null}
          {canSurrender ? <button type="button" className="topoloni-goat-surrender" onClick={() => {
            if (window.confirm("Vuoi davvero arrenderti? La partita terminerà subito e vincerà l'avversario.")) onSurrender?.();
          }}>Arrenditi</button> : null}
        </div>
      </> : <section className="topoloni-goat-match-hand">
        <div className="topoloni-goat-match-section-heading"><div><p className="topoloni-goat-eyebrow">CARTE PESCATE</p><h3>La tua mano</h3></div><span>In attesa della partita</span></div>
        <p className="topoloni-goat-match-empty">Qui compariranno soltanto le icone delle carte pescate dal motore di gioco. Selezionando un’icona si aprirà la scheda completa.</p>
      </section>}

      
      {commanderAbilityDialog ? <CommanderAbilityDialog
        kind={commanderAbilityDialog.kind}
        effectId={commanderAbilityDialog.effectId}
        commander={commanderAbilityDialog.card}
        player={player}
        opponent={opponent}
        gameState={gameState}
        imageUrls={imageUrls}
        onClose={() => setCommanderAbilityDialog(null)}
        onConfirm={options => commanderAbilityDialog.kind === "field"
          ? onActivateCommanderFieldAbility?.(options)
          : commanderAbilityDialog.kind === "enter"
            ? onCommanderEntersField?.(options)
            : onActivateCommanderAbility?.(options)}
      /> : null}
      {openedGraveyardPlayerId != null ? (() => {
        const owner = gameState?.players?.find(item => item.id === openedGraveyardPlayerId);
        return owner ? <GraveyardDialog owner={owner} imageUrls={imageUrls} onClose={() => setOpenedGraveyardPlayerId(null)} onSelectCard={card => { setOpenedGraveyardPlayerId(null); openCard(card, true); }} /> : null;
      })() : null}
      <CardDetailDialog card={selectedCard} player={player} opponent={opponent} imageUrls={imageUrls} onClose={() => { setSelectedCard(null); setSelectedCardReadOnly(false); }} readOnly={isMulliganPhase || selectedCardReadOnly} canPlayTroop={canPlayTroop} onPlayTroop={canPlayTroop ? onPlayTroop : null} canPlayEvent={canPlayEvent} onPlayEvent={canPlayEvent ? onPlayEvent : null} canPlaySpell={canPlaySpell} canPlayBattleSpell={canPlayBattleSpell} onPlaySpell={onPlaySpell} canMulligan={Boolean(canChooseMulligan && selectedCard && hand.some(card => card.instanceId === selectedCard.instanceId))} isMulliganSelected={Boolean(selectedCard && mulliganSelectedIds.includes(selectedCard.instanceId))} onToggleMulligan={() => selectedCard && toggleMulliganCard(selectedCard)} />
    </section>
  );
}
