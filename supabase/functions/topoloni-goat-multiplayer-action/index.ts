import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createGameState, performMulligan, playTroop, playSpell, playBattleSpell, playEvent, activateEventTurnEffect, activateEventAbility, activateCommanderAbility, activateCommanderFieldAbility, activateTroopAbility, resolveScartaLaPrigioneChoice, resolveBeraKumaGraveyardChoice, resolveGiorgiaDarcoDrawChoice, resolveReStregoneDrawChoice, resolveReStregoneRevealChoice, resolveVulloTrumpoChoice, resolveMaiFareArrabbiareLaSposaChoice, resolveLadyFuriosaDiscardChoice, resolveFinalBattleDiscardChoice, resolveTroopDefenseAbility, commanderEntersField, beginBattlePhase, skipBattlePhase, finishBattlePhase, declareAttack, passBattlePriority, endTurn, expireTurn, surrenderGame } from "../_shared/topoloni-goat-engine.js";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-nostratopus-client", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });
function privateView(state: any, viewerId: string) {
  const copy = structuredClone(state);
  const revealedHandPlayerId = copy.eventZone?.card?.effect_id === "guardare_ma_non_toccare_reveal_hand_spell_protection"
    ? copy.eventZone.controllerId
    : null;
  copy.players = copy.players.map((p: any) => p.id === viewerId || p.id === revealedHandPlayerId ? p : ({ ...p, hand: (p.hand || []).map((c: any) => ({ instanceId: c.instanceId, hidden: true, name: "Carta coperta" })) }));
  copy.log = (copy.log || []).map((entry: any) => {
    const { cards, ...safe } = entry || {};
    // Combatants are public face-up cards; preserve them so both sides render in the duel animation.
    if (entry?.type === "combat" && Array.isArray(cards)) safe.cards = cards;
    return safe;
  });
  return copy;
}
function actorFor(state: any) {
  return state.pendingRuleResolution?.playerId || state.battle?.priorityPlayerId || (state.phase === "mulligan" ? state.mulligan?.playerId : state.activePlayerId);
}
function makePlayer(deck: any, id: string, username: string, catalog: any[]) {
  const counts = new Map(catalog.map((card: any) => [String(card.id), Math.max(0, Number(card.quantity) || 4)]));
  for (const entry of deck.cards || []) {
    const cardId = String(entry.card_id ?? entry.cardId ?? entry.id ?? "");
    const qty = Math.max(1, Number(entry.quantity) || 1);
    counts.set(cardId, Math.max(qty, Number(counts.get(cardId)) || 0));
  }
  if (deck.commander_card_id) counts.set(String(deck.commander_card_id), Math.max(1, Number(counts.get(String(deck.commander_card_id))) || 0));
  return {
    id, name: String(username || "Giocatore") + " · " + String(deck.name || "Mazzo"),
    ownedCards: [...counts].filter(([, quantity]) => quantity > 0).map(([card_id, quantity]) => ({ card_id, quantity })),
    deck: (deck.cards || []).map((entry: any) => ({ card_id: entry.card_id ?? entry.cardId ?? entry.id, quantity: Number(entry.quantity) })),
    commander: deck.commander_card_id
  };
}
function dispatch(state: any, playerId: string, action: string, p: any) {
  switch (action) {
    case "mulligan": return performMulligan(state, playerId, p.selectedInstanceIds || []);
    case "play_troop": return playTroop(state, playerId, p.instanceId, null, p.entryPayment || {});
    case "play_spell": return playSpell(state, playerId, p.instanceId, p.targets || {});
    case "play_battle_spell": return playBattleSpell(state, playerId, p.instanceId, p.targets || {});
    case "play_event": return playEvent(state, playerId, p.instanceId);
    case "activate_event_turn_effect": return activateEventTurnEffect(state, playerId, p.graveyardInstanceId, p.discardInstanceId);
    case "activate_event_ability": return activateEventAbility(state, playerId, p.options || {});
    case "activate_commander_ability": return activateCommanderAbility(state, playerId, p.options || {});
    case "activate_commander_field_ability": return activateCommanderFieldAbility(state, playerId, p.options || {});
    case "activate_troop_ability": return activateTroopAbility(state, playerId, p.instanceId, p.options || {});
    case "resolve_scarta_la_prigione": return resolveScartaLaPrigioneChoice(state, playerId, p.choice || {});
    case "resolve_bera_kuma_graveyard": return resolveBeraKumaGraveyardChoice(state, playerId, p.instanceId);
    case "resolve_giorgia_darco_draw": return resolveGiorgiaDarcoDrawChoice(state, playerId, p.instanceId);
    case "resolve_re_stregone_draw": return resolveReStregoneDrawChoice(state, playerId, p.instanceId);
    case "resolve_re_stregone_reveal": return resolveReStregoneRevealChoice(state, playerId, p.reveal === true);
    case "resolve_vullo_trumpo": return resolveVulloTrumpoChoice(state, playerId, p.choice || {});
    case "resolve_mai_fare_arrabbiare_sposa": return resolveMaiFareArrabbiareLaSposaChoice(state, playerId, p.instanceId);
    case "resolve_lady_furiosa_choice": return resolveLadyFuriosaDiscardChoice(state, playerId, p.choice || {});
    case "resolve_final_battle_discard": return resolveFinalBattleDiscardChoice(state, playerId, p.instanceId);
    case "commander_enters_field": return commanderEntersField(state, playerId, p.options || {});
    case "resolve_troop_defense": return resolveTroopDefenseAbility(state, playerId, p.troopInstanceId, p.options || {});
    case "declare_attack": return declareAttack(state, playerId, p.slotIndex, p.target, { ...(p.payment || {}), millTopCard: p.payment?.costType === "mill" });
    case "pass_priority": return passBattlePriority(state, playerId);
    case "begin_battle_phase": return beginBattlePhase(state, playerId);
    case "skip_battle_phase": return skipBattlePhase(state, playerId);
    case "finish_battle_phase": return finishBattlePhase(state, playerId);
    case "end_turn": return endTurn(state, playerId);
    case "expire_turn": return expireTurn(state, playerId);
    case "surrender": return surrenderGame(state, playerId);
    default: throw new Error("Azione multiplayer non riconosciuta.");
  }
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Metodo non consentito." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return reply({ error: "Sessione non valida." }, 401);
    const userClient = createClient(url, anon, { global: { headers: { Authorization: "Bearer " + token } }, auth: { persistSession: false } });
    const { data: authData, error: authError } = await userClient.auth.getUser(token);
    if (authError || !authData.user) return reply({ error: "Sessione non valida." }, 401);
const admin = createClient(url, service, { auth: { persistSession: false } });
    const body = await req.json();
    const matchId = String(body.matchId || "");
    const action = String(body.action || "");
    if (!matchId) return reply({ error: "Partita non specificata." }, 400);
    const { data: match, error: matchError } = await admin.from("topoloni_goat_multiplayer_matches").select("*").eq("id", matchId).maybeSingle();
    if (matchError || !match) return reply({ error: "Partita non trovata." }, 404);
    const userId = authData.user.id;
    const isHost = match.host_user_id === userId;
    const isGuest = match.guest_user_id === userId;
    if (!isHost && !isGuest) return reply({ error: "Non partecipi a questa partita." }, 403);
    const viewerId = isHost ? "mp-host" : "mp-guest";

    if (action === "start") {
      if (!isHost || match.status !== "lobby" || !match.guest_user_id || !match.guest_deck_id) return reply({ error: "La stanza non è pronta o non sei l'host." }, 409);
      const [{ data: hostDeck }, { data: guestDeck }, { data: catalog }, { data: profiles }] = await Promise.all([
        admin.from("topoloni_goat_decks").select("*").eq("id", match.host_deck_id).eq("owner_user_id", match.host_user_id).maybeSingle(),
        admin.from("topoloni_goat_decks").select("*").eq("id", match.guest_deck_id).eq("owner_user_id", match.guest_user_id).maybeSingle(),
        admin.from("collectible_cards").select("*").neq("rarity_key", "forbidden").in("game_type", ["troop", "spell", "event", "commander"]),
        admin.from("profiles").select("id,username").in("id", [match.host_user_id, match.guest_user_id])
      ]);
      if (!hostDeck || !guestDeck || !catalog?.length) return reply({ error: "Impossibile caricare i mazzi o il catalogo di gioco." }, 422);
      const ids = [...new Set([...(hostDeck.cards || []), ...(guestDeck.cards || [])].map((x: any) => String(x.card_id ?? x.cardId ?? x.id)).concat([String(hostDeck.commander_card_id), String(guestDeck.commander_card_id)]))].filter(Boolean);
      const idsWithCommanders = [...new Set([...ids, String(hostDeck.commander_card_id || ""), String(guestDeck.commander_card_id || "")].filter(Boolean))];
      const catalogMap = new Map(catalog.map((c: any) => [String(c.id), c]));
      if (ids.some(id => !catalogMap.has(id))) return reply({ error: "Un mazzo contiene carte non presenti nel catalogo di gioco." }, 422);
      const cardsById = Object.fromEntries(catalog.map((c: any) => [String(c.id), { ...c, game_type: c.game_type || c.topoloni_goat_type, public_number: c.public_number, rarity_key: c.rarity_key, aura_cost: c.aura_cost, omega: c.omega, effect_id: c.effect_id, goat_effect_description: c.goat_effect_description, character_family: c.character_family, commander_passive_effect_id: c.commander_passive_effect_id, commander_enter_effect_id: c.commander_enter_effect_id, commander_activated_effect_id: c.commander_activated_effect_id, commander_field_activated_effect_id: c.commander_field_activated_effect_id, constitution: c.constitution, omega_variable: c.omega_variable }]));
      const [{ data: hostOwned, error: hostOwnedError }, { data: guestOwned, error: guestOwnedError }] = await Promise.all([
        admin.from("user_collectible_cards").select("card_id,quantity").eq("user_id", match.host_user_id).in("card_id", idsWithCommanders),
        admin.from("user_collectible_cards").select("card_id,quantity").eq("user_id", match.guest_user_id).in("card_id", idsWithCommanders)
      ]);
      if (hostOwnedError || guestOwnedError) return reply({ error: "Non è stato possibile verificare il possesso delle carte dei due giocatori." }, 500);
      const hasOwnedDeck = (deck: any, ownedRows: any[]) => {
        if (!Array.isArray(deck.cards) || !deck.commander_card_id) return false;
        const owned = new Map((ownedRows || []).map((row: any) => [String(row.card_id), Number(row.quantity) || 0]));
        const used = new Set<string>();
        let troops = 0, spells = 0, events = 0, total = 0;
        for (const entry of deck.cards) {
          const id = String(entry.card_id ?? entry.cardId ?? entry.id ?? "");
          const quantity = Number(entry.quantity ?? 1);
          const card: any = catalogMap.get(id);
          const type = String(card?.game_type || card?.topoloni_goat_type || "");
          if (!id || used.has(id) || !Number.isInteger(quantity) || quantity < 1
            || !card || card.rarity_key === "forbidden"
            || !["troop", "spell", "event"].includes(type)
            || (type !== "troop" && quantity !== 1)
            || (owned.get(id) || 0) < quantity) return false;
          used.add(id);
          total += quantity;
          if (type === "troop") troops += quantity;
          else if (type === "spell") spells += quantity;
          else if (type === "event") events += quantity;
        }
        const commanderId = String(deck.commander_card_id);
        const commander: any = catalogMap.get(commanderId);
        return total === 20 && troops === 12 && spells === 5 && events === 3
          && Boolean(commander)
          && (commander.game_type || commander.topoloni_goat_type) === "commander"
          && commander.rarity_key === "profetica"
          && (owned.get(commanderId) || 0) >= 1;
      };
      if (!hasOwnedDeck(hostDeck, hostOwned || []) || !hasOwnedDeck(guestDeck, guestOwned || [])) {
        return reply({ error: "Uno dei due mazzi contiene carte o Commander non realmente posseduti, oppure una composizione non valida. Aggiorna i mazzi prima di iniziare." }, 403);
      }
      const username = (id: string) => profiles?.find((p: any) => p.id === id)?.username || "Giocatore";
      const coinChoice = String(body.coinChoice || "").toLowerCase();
      if (coinChoice !== "heads" && coinChoice !== "tails") return reply({ error: "Prima di iniziare devi scegliere testa oppure croce." }, 400);
      // Server-side fair coin toss. The outcome is persisted before either client receives the board.
      const coinResult = crypto.getRandomValues(new Uint8Array(1))[0] < 128 ? "heads" : "tails";
      const firstPlayerId = coinChoice === coinResult ? "mp-host" : "mp-guest";
      const initial: any = createGameState({ players: [makePlayer(hostDeck, "mp-host", username(match.host_user_id), catalog), makePlayer(guestDeck, "mp-guest", username(match.guest_user_id), catalog)], cardsById });
      initial.activePlayerId = firstPlayerId;
      if (initial.mulligan) initial.mulligan.playerId = firstPlayerId;
      initial.coinToss = { choice: coinChoice, result: coinResult, chooserPlayerId: "mp-host", firstPlayerId, completedAt: new Date().toISOString() };
      const { data: dailyUsage, error: quotaError } = await userClient.rpc("reserve_topoloni_goat_daily_match", {
        p_mode: "multiplayer",
        p_match_id: matchId
      });
      if (quotaError) return reply({ error: quotaError.message || "Limite giornaliero Multiplayer raggiunto." }, 429);
      const { data: updated, error: updateError } = await admin.from("topoloni_goat_multiplayer_matches").update({ status: "active", game_state: initial, coin_toss_choice: coinChoice, coin_toss_result: coinResult, first_player_user_id: firstPlayerId === "mp-host" ? match.host_user_id : match.guest_user_id, version: Number(match.version) + 1, started_at: new Date().toISOString(), turn_started_at: null, updated_at: new Date().toISOString() }).eq("id", matchId).eq("version", match.version).eq("status", "lobby").select("version").maybeSingle();
      if (updateError || !updated) return reply({ error: "La stanza è cambiata durante l'avvio. Aggiorna e riprova." }, 409);
      return reply({ version: updated.version, coin_toss: initial.coinToss, game_state: privateView(initial, viewerId), daily_usage: dailyUsage });
    }

    if (match.status !== "active" || !match.game_state) return reply({ error: "La partita non è attiva." }, 409);
    if (Number(body.expectedVersion) !== Number(match.version)) return reply({ error: "La partita è stata aggiornata. Sincronizzo lo stato più recente." }, 409);
    const state = match.game_state;
    if (action === "expire_turn") {
      const elapsed = match.turn_started_at ? Date.now() - new Date(match.turn_started_at).getTime() : 0;
      const finalBattleDiscardPending = state.pendingRuleResolution?.type === "final_battle_discard_choice" && !state.battle;
      if (state.phase === "mulligan" || (state.phase === "battle_response" && !finalBattleDiscardPending) || elapsed < 220000) return reply({ error: "Il timer del turno non è ancora scaduto secondo l’orologio del server." }, 409);
    }
    const playerId = action === "surrender" ? viewerId : action === "expire_turn" ? state.activePlayerId : actorFor(state);
    if (action !== "surrender" && playerId !== viewerId) return reply({ error: "Il turno o la priorità sono già cambiati. Aggiorno lo stato più recente della partita." }, 409);
    const next = dispatch(state, playerId, action, body.payload || {});
    const nextStatus = next.status === "finished" ? "finished" : "active";
    const now = new Date().toISOString();
    const startsNewClock = (state.phase === "mulligan" && next.phase !== "mulligan")
      || Number(next.turnNumber) > Number(state.turnNumber)
      || next.activePlayerId !== state.activePlayerId;
    const resultPatch = nextStatus === "finished"
      ? { winner_user_id: next.winnerId === "mp-host" ? match.host_user_id : next.winnerId === "mp-guest" ? match.guest_user_id : null }
      : {};
    const { data: updated, error: updateError } = await admin.from("topoloni_goat_multiplayer_matches").update({ game_state: next, status: nextStatus, version: Number(match.version) + 1, updated_at: now, turn_started_at: startsNewClock ? now : match.turn_started_at, completed_at: nextStatus === "finished" ? now : null, ...resultPatch }).eq("id", matchId).eq("version", match.version).eq("status", "active").select("version").maybeSingle();
    if (updateError || !updated) return reply({ error: "Conflitto di sincronizzazione: l'altra sessione ha già aggiornato la partita." }, 409);
    return reply({ version: updated.version, game_state: privateView(next, viewerId), status: nextStatus });
  } catch (error) {
    return reply({ error: String((error as any)?.message || error || "Errore del motore server.") }, 400);
  }
});
