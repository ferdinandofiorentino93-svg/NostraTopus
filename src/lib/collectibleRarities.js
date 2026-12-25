export const RARITIES = [
  { id: "indegna", name: "Indegna", rate: 47.5, color: "#d18aa5", description: "47,5% per estrazione; massimo una carta Indegna per pacchetto." },
  { id: "non-dignitosa", name: "Non Dignitosa", rate: 29.949995, color: "#a7adb9", description: "29,949995% per estrazione; il peso Indegna residuo si riversa qui dopo la prima Indegna della bustina." },
  { id: "dignitosa", name: "Dignitosa", rate: 16.625, color: "#60b6e8", description: "Una pescata più interessante, ora decisamente più accessibile." },
  { id: "cmp", name: "CMP", rate: 4.375, color: "#b28aff", description: "4,375% per estrazione dopo il riequilibrio delle Profetiche." },
  { id: "profetica", name: "Profetica", rate: 1.5, color: "#f1c873", description: "1,5% per estrazione, circa una possibilità su 67." },
  { id: "omega", name: "Omega", rate: 0.05, color: "#f4dfa0", description: "Una carta rarissima: 0,05%, una possibilità su 2.000 per estrazione." },
  { id: "forbidden", name: "Forbidden", rate: 0.000005, color: "#f06bdc", description: "Una probabilità quasi impossibile: 0,000005%, circa una su 20 milioni per carta. Ne esiste un solo esemplare globale." },
  { id: "special", name: "Special", rate: 1.5, color: "#79c8f2", description: "1,5% per bustina (non per carta); massimo una Special per pacchetto." }
];

export const RARITY_REVEAL_LABELS = {
  "non-dignitosa": "NON DIGNITOSA",
  dignitosa: "UNA CARTA DIGNITOSA!",
  cmp: "CMP · RARITÀ SPECIALE",
  profetica: "PROFETICA · VISIONE RARA",
  indegna: "INDEGNA · NON NUMERATA",
  omega: "OMEGA · RARITÀ MASSIMA",
  forbidden: "FORBIDDEN · NON DOVEVA ESISTERE",
  special: "SPECIAL · EDIZIONE STRAORDINARIA"
};

export function buildPackCards(drawnCards, newCardIds = []) {
  if (!Array.isArray(drawnCards) || drawnCards.length !== 5) {
    throw new Error("Il database non ha restituito le cinque carte della bustina.");
  }

  // Build the awarded pack immediately. Signed image URLs are loaded in the
  // background so Storage latency cannot hold the opening animation hostage.
  const newIds = new Set((newCardIds || []).map((id) => String(id)));
  const seenCardIds = new Set();
  return drawnCards.map((card) => {
    const rarity = RARITIES.find((item) => item.id === card.rarity_key);
    if (!rarity || !card.storage_path) {
      throw new Error("Una delle carte estratte non è completa nel catalogo.");
    }
    const cardId = String(card.id);
    const isNew = newIds.has(cardId) && !seenCardIds.has(cardId);
    seenCardIds.add(cardId);
    return { ...card, rarity, isNew, imageUrl: "", imageLoading: true, imageError: false };
  });
}
