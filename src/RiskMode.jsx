import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./lib/supabase";
import "./risk.css";

const emptyLobby = { open_games: [], recent_games: [], current_game_id: null, wallet_balance: 0 };
const OWNER_COLORS = ["#d8b46c", "#76a6d8", "#cf817b", "#8dbf91", "#b292d3", "#d4a0c4"];

const money = (value) => Number(value || 0).toLocaleString("it-IT");
const phaseName = (phase) => ({
  reinforce: "Rinforzi",
  attack: "Attacco",
  fortify: "Fortificazione"
})[phase] || phase;



const RISK_BOARD_AREAS = {
  i01: { polygon:"24,105 375,105 426,220 372,302 36,285 24,205", center:[185,205] },
  i02: { polygon:"375,105 690,106 716,272 632,326 426,300 426,220", center:[500,205] },
  i03: { polygon:"36,285 372,302 410,380 335,462 35,455 24,370", center:[190,330] },
  i04: { polygon:"35,455 335,462 370,520 35,550 16,505", center:[280,405] },
  i05: { polygon:"372,302 426,300 632,326 664,410 600,466 335,462 410,380", center:[500,330] },
  i06: { polygon:"335,462 600,466 664,410 715,495 680,548 370,520", center:[555,415] },
  o01: { polygon:"790,105 1120,95 1150,190 1085,300 900,300 775,240", center:[1010,190] },
  o02: { polygon:"1120,95 1340,110 1390,225 1300,310 1150,280 1150,190", center:[1230,200] },
  o03: { polygon:"1340,110 1515,145 1522,325 1440,390 1390,225", center:[1430,200] },
  o04: { polygon:"775,240 900,300 1085,300 1105,395 1045,485 800,480 750,375", center:[920,360] },
  o05: { polygon:"1085,300 1150,280 1300,310 1345,390 1315,480 1135,500 1045,485 1105,395", center:[1190,390] },
  o06: { polygon:"1300,310 1390,225 1440,390 1520,325 1520,520 1320,535 1315,480 1345,390", center:[1400,415] },
  a01: { polygon:"18,535 270,535 298,710 245,795 20,780", center:[180,640] },
  a02: { polygon:"270,535 475,545 505,740 430,808 245,795 298,710", center:[395,640] },
  a03: { polygon:"475,545 730,545 750,785 600,812 430,808 505,740", center:[565,640] },
  a04: { polygon:"20,780 245,795 300,910 255,985 22,965", center:[160,820] },
  a05: { polygon:"245,795 430,808 600,812 540,965 430,992 255,985 300,910", center:[385,835] },
  a06: { polygon:"430,808 600,812 750,785 755,930 685,1000 540,965", center:[565,835] },
  v01: { polygon:"770,520 1120,520 1175,680 1110,760 865,760 750,665", center:[940,635] },
  v02: { polygon:"1120,520 1512,520 1530,720 1425,785 1175,680", center:[1260,635] },
  v03: { polygon:"750,665 865,760 1110,760 1130,875 1025,975 760,940 720,825", center:[930,820] },
  v04: { polygon:"1110,760 1175,680 1425,785 1405,875 1280,920 1130,875", center:[1200,750] },
  v05: { polygon:"1025,975 1130,875 1280,920 1325,1000 990,1002", center:[1110,880] },
  v06: { polygon:"1425,785 1530,720 1530,980 1380,995 1325,1000 1280,920 1405,875", center:[1400,850] }
};

function RiskWorldMap({ territories, playersBySeat, mySeat, selectedTerritory, getTerritoryDisabled, handleTerritoryClick }) {
  const [boardImageSrc, setBoardImageSrc] = useState("");
  useEffect(() => {
    let cancelled = false;
    const parts = Array.from({ length: 6 }, (_, index) => index);
    Promise.all(parts.map(async (index) => {
      const response = await fetch(`${import.meta.env.BASE_URL}risk-map-parts/${index}.txt`);
      if (!response.ok) throw new Error("Parte della plancia non disponibile.");
      return response.text();
    }))
      .then((segments) => {
        if (!cancelled) setBoardImageSrc("data:image/webp;base64," + segments.join(""));
      })
      .catch(() => {
        if (!cancelled) setBoardImageSrc("");
      });
    return () => { cancelled = true; };
  }, []);
  return (
    <div className="risk-world-map-card">
      <div className="risk-map-heading">
        <div>
          <span className="risk-map-kicker">TEATRO DELLA CONQUISTA</span>
          <strong>Plancia mondiale</strong>
          <small>24 territori · 4 continenti · seleziona direttamente sulla mappa</small>
        </div>
      </div>
      <div className="risk-board-viewport">
        <img
          className="risk-board-image"
          src={boardImageSrc || undefined}
          alt="Plancia illustrata NostraTopus Risiko con quattro continenti e ventiquattro territori"
          draggable="false"
        />
        <svg
          className="risk-board-hit-layer"
          viewBox="0 0 1536 1024"
          preserveAspectRatio="xMidYMid meet"
          role="group"
          aria-label="Aree interattive dei ventiquattro territori di Risiko"
        >
          {territories.map((territory) => {
            const area = RISK_BOARD_AREAS[territory.id];
            if (!area) return null;
            const owner = playersBySeat.get(Number(territory.owner_seat));
            const ownerColor = OWNER_COLORS[Number(territory.owner_seat) - 1] || "#8f9b87";
            const selected = selectedTerritory === territory.id;
            const disabled = getTerritoryDisabled(territory);
            const [cx, cy] = area.center;
            return (
              <g
                key={territory.id}
                className={"risk-board-territory" + (selected ? " selected" : "") + (disabled ? " disabled" : "")}
                role="button"
                tabIndex={disabled ? -1 : 0}
                aria-label={territory.name + ", " + territory.armies + " armate, " + (owner ? owner.username : "senza proprietario")}
                aria-pressed={selected}
                aria-disabled={disabled}
                onClick={() => { if (!disabled) handleTerritoryClick(territory); }}
                onKeyDown={(event) => {
                  if (!disabled && (event.key === "Enter" || event.key === " ")) {
                    event.preventDefault();
                    handleTerritoryClick(territory);
                  }
                }}
                style={{ "--risk-country-color": ownerColor }}
              >
                <title>{territory.name} · {territory.armies} armate{owner ? " · " + owner.username : ""}</title>
                <polygon points={area.polygon} className="risk-board-land" />
                <text x={cx} y={cy + 68} className="risk-board-territory-label">{territory.name}</text>
                <circle cx={cx} cy={cy} r="36" className="risk-board-army-counter" />
                <text x={cx} y={cy + 1} className="risk-board-army-count">{territory.armies}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="risk-map-legend">
        {Array.from(playersBySeat.values()).sort((a, b) => Number(a.seat) - Number(b.seat)).map((player) => (
          <span key={player.id}>
            <i style={{ background: OWNER_COLORS[Number(player.seat) - 1] || "#8f9b87" }}/>
            {player.username}{Number(player.seat) === Number(mySeat) ? " · Tu" : ""}
          </span>
        ))}
        <small>Seleziona un territorio secondo la fase di gioco.</small>
      </div>
    </div>
  );
}

export default function RiskMode({ session, onWalletUpdate }) {
  const myId = session?.user?.id;
  const [lobby, setLobby] = useState(emptyLobby);
  const [currentGame, setCurrentGame] = useState(null);
  const [selectedMode, setSelectedMode] = useState("multiplayer");
  const [stake, setStake] = useState("5");
  const [targetPlayers, setTargetPlayers] = useState("4");
  const [selectedTerritory, setSelectedTerritory] = useState("");
  const [reinforceAmount, setReinforceAmount] = useState("3");
  const [attackDice, setAttackDice] = useState("3");
  const [fortifyAmount, setFortifyAmount] = useState("1");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [isBoardFullscreen, setIsBoardFullscreen] = useState(false);
  const riskGamePanelRef = useRef(null);
  const activeGameIdRef = useRef(null);
  const pollInFlightRef = useRef(false);

  const refreshLobby = useCallback(async () => {
    if (!myId) return null;
    const { data, error } = await supabase.rpc("get_risk_lobby");
    if (error) throw error;
    const nextLobby = { ...emptyLobby, ...(data || {}) };
    setLobby(nextLobby);
    if (nextLobby.current_game_id) {
      const { data: game, error: gameError } = await supabase.rpc("get_risk_game_state", {
        p_game_id: nextLobby.current_game_id
      });
      if (gameError) throw gameError;
      activeGameIdRef.current = nextLobby.current_game_id;
      setCurrentGame(game);
    } else {
      const hadActiveGame = Boolean(activeGameIdRef.current);
      activeGameIdRef.current = null;
      setCurrentGame((current) =>
        current && ["completed", "cancelled"].includes(current.status) ? current : null
      );
      if (hadActiveGame) await onWalletUpdate?.();
    }
    return nextLobby;
  }, [myId, onWalletUpdate]);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      if (pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      try {
        await refreshLobby();
      } catch (error) {
        if (!cancelled) setNotice(error.message || "Non è stato possibile aggiornare la lobby Risiko.");
      } finally {
        pollInFlightRef.current = false;
        if (!cancelled) setLoading(false);
      }
    };
    poll();
    const timer = window.setInterval(poll, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [refreshLobby]);

  useEffect(() => {
    const syncFullscreenState = () => {
      const activeElement = document.fullscreenElement || document.webkitFullscreenElement || null;
      if (activeElement !== riskGamePanelRef.current) setIsBoardFullscreen(false);
    };
    document.addEventListener("fullscreenchange", syncFullscreenState);
    document.addEventListener("webkitfullscreenchange", syncFullscreenState);
    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreenState);
      document.removeEventListener("webkitfullscreenchange", syncFullscreenState);
    };
  }, []);

  useEffect(() => {
    if (!isBoardFullscreen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.body.classList.add("risk-fullscreen-active");
    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.classList.remove("risk-fullscreen-active");
    };
  }, [isBoardFullscreen]);

  useEffect(() => {
    setSelectedTerritory("");
    setReinforceAmount(String(Math.max(1, Number(currentGame?.reinforcements_remaining || 1))));
    setAttackDice("3");
    setFortifyAmount("1");
  }, [currentGame?.id, currentGame?.phase, currentGame?.current_seat, currentGame?.reinforcements_remaining]);

  const wallet = Number(lobby.wallet_balance || 0);
  const amountValue = Math.max(0, Math.floor(Number(stake) || 0));
  const seats = selectedMode === "computer" ? 4 : Math.max(2, Number(targetPlayers) || 2);
  const previewPot = amountValue * seats;
  const isCreator = currentGame?.creator_user_id === myId;
  const isMyTurn = Boolean(currentGame?.is_my_turn);
  const isRoomFull = currentGame && Number(currentGame.players?.length || 0) === Number(currentGame.target_players);
  const mySeat = Number(currentGame?.my_seat || 0);
  const myTerritories = useMemo(
    () => (currentGame?.territories || []).filter((territory) => territory.owner_seat === mySeat),
    [currentGame?.territories, mySeat]
  );
  const selected = (currentGame?.territories || []).find((territory) => territory.id === selectedTerritory) || null;
  const territoriesByRegion = useMemo(() => {
    const groups = new Map();
    for (const territory of currentGame?.territories || []) {
      if (!groups.has(territory.continent)) groups.set(territory.continent, []);
      groups.get(territory.continent).push(territory);
    }
    return Array.from(groups.entries());
  }, [currentGame?.territories]);
  const playersBySeat = useMemo(
    () => new Map((currentGame?.players || []).map((player) => [Number(player.seat), player])),
    [currentGame?.players]
  );
  const maxAttackDice = selected ? Math.max(1, Math.min(3, Number(selected.armies || 1) - 1)) : 1;

  async function toggleRiskFullscreen() {
    const panel = riskGamePanelRef.current;
    if (!panel) return;

    if (isBoardFullscreen) {
      const exitFullscreen = document.exitFullscreen || document.webkitExitFullscreen;
      try {
        if ((document.fullscreenElement || document.webkitFullscreenElement) && exitFullscreen) {
          await exitFullscreen.call(document);
        }
      } catch {
        // CSS fullscreen fallback remains available.
      }
      try {
        window.screen?.orientation?.unlock?.();
      } catch {
        // Orientation unlock is not supported by every mobile browser.
      }
      setIsBoardFullscreen(false);
      return;
    }

    setIsBoardFullscreen(true);
    const requestFullscreen = panel.requestFullscreen || panel.webkitRequestFullscreen;
    if (requestFullscreen) {
      try {
        await requestFullscreen.call(panel);
      } catch {
        setNotice("Il browser non supporta lo schermo intero nativo: uso la visualizzazione espansa.");
      }
    }
    try {
      await window.screen?.orientation?.lock?.("landscape");
    } catch {
      // Some mobile browsers do not allow orientation locking.
    }
  }

  async function performAction(rpcName, args = {}, options = {}) {
    if (busy) return null;
    setBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc(rpcName, args);
      if (error) throw error;
      if (data?.id) {
        if (["open", "active"].includes(data.status)) activeGameIdRef.current = data.id;
        setCurrentGame(data);
      }
      if (options.refreshWallet) await onWalletUpdate?.();
      await refreshLobby();
      if (data?.status === "completed" || data?.status === "cancelled") {
        setCurrentGame(data);
        setNotice(data.last_message || "Partita conclusa.");
      } else if (data?.last_message) {
        setNotice(data.last_message);
      }
      return data;
    } catch (error) {
      setNotice(error.message || "Non è stato possibile completare l'azione Risiko.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function createGame(event) {
    event.preventDefault();
    const amount = Math.floor(Number(stake));
    const target = selectedMode === "computer" ? 4 : Math.floor(Number(targetPlayers));
    if (!Number.isFinite(amount) || amount < 1 || amount > wallet) {
      setNotice("Inserisci una puntata valida e compatibile con il tuo saldo Aura.");
      return;
    }
    await performAction("create_risk_game", {
      p_stake: amount,
      p_target_players: target,
      p_mode: selectedMode
    }, { refreshWallet: true });
  }

  async function joinRoom(gameId) {
    await performAction("join_risk_game", { p_game_id: gameId }, { refreshWallet: true });
  }

  async function runGameAction(rpcName, extra = {}, options = {}) {
    if (!currentGame?.id) return null;
    return performAction(rpcName, { p_game_id: currentGame.id, ...extra }, options);
  }

  function handleTerritoryClick(territory) {
    if (!isMyTurn || busy || currentGame?.status !== "active") return;
    if (currentGame.phase === "reinforce") {
      if (territory.owner_seat === mySeat) setSelectedTerritory(territory.id);
      return;
    }
    if (currentGame.phase === "attack") {
      if (selectedTerritory && selectedTerritory !== territory.id) {
        const source = currentGame.territories.find((item) => item.id === selectedTerritory);
        if (source?.owner_seat === mySeat && source.neighbors?.includes(territory.id) && territory.owner_seat !== mySeat) {
          runGameAction("risk_attack", {
            p_from_territory_id: source.id,
            p_to_territory_id: territory.id,
            p_dice: Math.min(Number(attackDice) || 1, Math.max(1, source.armies - 1), 3)
          });
          setSelectedTerritory("");
          return;
        }
      }
      if (territory.owner_seat === mySeat && Number(territory.armies) > 1) {
        setSelectedTerritory(territory.id);
      } else {
        setNotice("Seleziona prima un tuo territorio confinante con almeno due armate.");
      }
      return;
    }
    if (currentGame.phase === "fortify") {
      if (!selectedTerritory) {
        if (territory.owner_seat === mySeat && Number(territory.armies) > 1) {
          setSelectedTerritory(territory.id);
        } else {
          setNotice("Scegli un tuo territorio con almeno due armate da cui spostarle.");
        }
        return;
      }
      const source = currentGame.territories.find((item) => item.id === selectedTerritory);
      if (territory.id === selectedTerritory) {
        setSelectedTerritory("");
        return;
      }
      if (territory.owner_seat === mySeat && source?.neighbors?.includes(territory.id)) {
        const maxMove = Math.max(1, Number(source.armies) - 1);
        runGameAction("risk_fortify", {
          p_from_territory_id: source.id,
          p_to_territory_id: territory.id,
          p_armies: Math.min(Math.max(1, Number(fortifyAmount) || 1), maxMove)
        });
        setSelectedTerritory("");
      } else {
        setNotice("Scegli un territorio tuo confinante come destinazione.");
      }
    }
  }

  const getTerritoryDisabled = (territory) => {
    if (!isMyTurn || busy || currentGame?.status !== "active") return true;
    if (currentGame.phase === "fortify" && currentGame.fortified) return true;
    if (currentGame.phase === "reinforce") return territory.owner_seat !== mySeat;
    if (currentGame.phase === "attack") {
      if (selectedTerritory) {
        const source = currentGame.territories.find((item) => item.id === selectedTerritory);
        return territory.id !== selectedTerritory && !(
          source?.neighbors?.includes(territory.id) && territory.owner_seat !== mySeat
        );
      }
      return territory.owner_seat !== mySeat || Number(territory.armies) < 2;
    }
    if (currentGame.phase === "fortify") {
      if (selectedTerritory) {
        const source = currentGame.territories.find((item) => item.id === selectedTerritory);
        return territory.id !== selectedTerritory && !(
          source?.neighbors?.includes(territory.id) && territory.owner_seat === mySeat
        );
      }
      return territory.owner_seat !== mySeat || Number(territory.armies) < 2;
    }
    return true;
  };

  const currentPlayer = playersBySeat.get(Number(currentGame?.current_seat));
  const selectedOwner = selected ? playersBySeat.get(Number(selected.owner_seat)) : null;

  return (
    <div className="risk-shell">
      <div className="risk-wallet-strip">
        <div><small>IL TUO PORTAFOGLIO</small><strong>{money(wallet)} Aura</strong></div>
        <div><small>TAVOLI APERTI</small><strong>{lobby.open_games.length}</strong></div>
        <div><small>TERRITORI</small><strong>24 · 4 continenti</strong></div>
      </div>

      {notice && <div className="risk-notice" role="status">{notice}</div>}

      {loading && !currentGame ? (
        <div className="risk-empty">Preparazione della mappa…</div>
      ) : currentGame ? (
        <section
          ref={riskGamePanelRef}
          className={"risk-game-panel" + (isBoardFullscreen ? " risk-fullscreen" : "")}
        >
          {isBoardFullscreen && (
            <div className="risk-landscape-hint" aria-live="polite">
              <strong>Ruota il telefono</strong>
              <span>Per giocare, tieni lo smartphone in orizzontale.</span>
              <button type="button" className="risk-fullscreen-button" onClick={toggleRiskFullscreen}>Torna alla pagina</button>
            </div>
          )}
          <div className="risk-game-heading">
            <div>
              <p className="section-kicker">{currentGame.mode === "computer" ? "SFIDA CONTRO TRE CPU" : "TAVOLO MULTIPLAYER"}</p>
              <h3>Risiko · Conquista la mappa</h3>
              <p>{currentGame.players?.length || currentGame.target_players} partecipanti · Puntata {money(currentGame.stake)} Aura a testa</p>
            </div>
            <div className="risk-game-heading-actions">
              <div className="risk-pot"><small>PIATTO</small><strong>{money(currentGame.pot)} Aura</strong></div>
              {currentGame.status === "active" && (
                <button type="button" className="risk-fullscreen-button" onClick={toggleRiskFullscreen}>
                  {isBoardFullscreen ? "Esci ✕" : "⛶ Schermo intero"}
                </button>
              )}
            </div>
          </div>

          {currentGame.mode === "computer" && (
            <p className="risk-cpu-note">
              La tua puntata è reale. Le tre quote dei computer sono virtuali e completano il piatto da quattro quote.
              Se vince un CPU, la tua puntata resta persa; se conquisti la mappa, incassi il piatto intero.
            </p>
          )}

          {currentGame.status === "open" ? (
            <div className="risk-phase-card">
              <p className="section-kicker">SALA IN ATTESA</p>
              <h4>{isRoomFull ? "Tutti i posti sono occupati" : "Aspettiamo gli altri Topoloni"}</h4>
              <p>{currentGame.players?.length || 0}/{currentGame.target_players} partecipanti. Tutti versano {money(currentGame.stake)} Aura prima dell'inizio.</p>
              <div className="risk-roster">
                {(currentGame.players || []).map((player) => (
                  <div className="risk-player" key={player.id}>
                    <span className="risk-player-dot" style={{ background: OWNER_COLORS[Number(player.seat) - 1] }} />
                    <strong>{player.username}{player.user_id === myId ? " · Tu" : ""}</strong>
                    <small>Posto {player.seat}</small>
                  </div>
                ))}
              </div>
              {isCreator && (
                <div className="risk-actions">
                  <button type="button" className="primary" disabled={busy || !isRoomFull} onClick={() => runGameAction("start_risk_game")}>
                    {busy ? "Avvio…" : "Avvia la conquista"}
                  </button>
                  <button type="button" className="ghost" disabled={busy} onClick={() => runGameAction("cancel_risk_game", {}, { refreshWallet: true })}>
                    Annulla e rimborsa tutti
                  </button>
                </div>
              )}
            </div>
          ) : currentGame.status === "active" ? (
            <>
              <div className="risk-game-stats">
                <span>Turno {currentGame.turn_number}</span>
                <span>Gioca {currentPlayer?.username || "—"}</span>
                <span>Fase: {phaseName(currentGame.phase)}</span>
                {currentGame.phase === "reinforce" && <span>{currentGame.reinforcements_remaining} rinforzi da piazzare</span>}
              </div>

              <div className="risk-roster">
                {(currentGame.players || []).map((player) => (
                  <div className={"risk-player" + (Number(player.seat) === Number(currentGame.current_seat) ? " turn" : "") + (!player.is_alive ? " defeated" : "")} key={player.id}>
                    <span className="risk-player-dot" style={{ background: OWNER_COLORS[Number(player.seat) - 1] }} />
                    <strong>{player.username}{player.user_id === myId ? " · Tu" : ""}</strong>
                    <small>{player.territory_count} territori · {player.armies_total} armate{!player.is_alive ? " · Eliminato" : ""}</small>
                  </div>
                ))}
              </div>

              <div className="risk-turn-banner">
                {isMyTurn
                  ? currentGame.phase === "reinforce"
                    ? "È il tuo turno: seleziona un territorio e schiera tutti o parte dei rinforzi."
                    : currentGame.phase === "attack"
                      ? "Scegli un tuo territorio, poi tocca un territorio nemico confinante per attaccare."
                      : "Puoi spostare armate una volta tra due territori confinanti tuoi, poi concludi il turno."
                  : "Tocca a " + (currentGame.current_turn_name || "un altro Topolone") + ". Puoi osservare la mappa mentre giochi."}
              </div>

              <RiskWorldMap
                territories={currentGame.territories || []}
                playersBySeat={playersBySeat}
                selectedTerritory={selectedTerritory}
                getTerritoryDisabled={getTerritoryDisabled}
                handleTerritoryClick={handleTerritoryClick}
                mySeat={mySeat}
              />

              {isMyTurn && (
                <div className="risk-phase-card">
                  <p className="section-kicker">{phaseName(currentGame.phase).toUpperCase()}</p>
                  {currentGame.phase === "reinforce" && (
                    <>
                      <h4>{currentGame.reinforcements_remaining} rinforzi disponibili</h4>
                      <p>Un territorio selezionato riceverà il numero di armate indicato. Puoi distribuire i rinforzi in più territori finché non li hai esauriti.</p>
                      <div className="risk-control-row">
                        <label>Territorio selezionato
                          <input value={selected ? selected.name : "Tocca un tuo territorio sulla mappa"} readOnly />
                        </label>
                        <label>Armate da schierare
                          <input type="number" min="1" max={currentGame.reinforcements_remaining} value={reinforceAmount} onChange={(event) => setReinforceAmount(event.target.value)} disabled={busy || !selected} />
                        </label>
                      </div>
                      <button type="button" className="primary" disabled={busy || !selected || selected.owner_seat !== mySeat || Number(reinforceAmount) < 1 || Number(reinforceAmount) > currentGame.reinforcements_remaining} onClick={() => runGameAction("risk_reinforce", { p_territory_id: selected.id, p_armies: Math.floor(Number(reinforceAmount)) })}>
                        {busy ? "Schieramento…" : "Schiera i rinforzi"}
                      </button>
                    </>
                  )}
                  {currentGame.phase === "attack" && (
                    <>
                      <h4>{selected ? selected.name + " · " + selected.armies + " armate" : "Scegli da dove attaccare"}</h4>
                      <p>{selectedOwner ? "Controllato da " + selectedOwner.username + ". Seleziona un territorio confinante nemico sulla mappa." : "Gli attacchi sono consentiti solo da territori con almeno due armate."}</p>
                      <div className="risk-control-row">
                        <label>Dadi d'attacco
                          <select value={Math.min(Number(attackDice), maxAttackDice)} onChange={(event) => setAttackDice(event.target.value)} disabled={busy || !selected || selected.owner_seat !== mySeat}>
                            {Array.from({ length: maxAttackDice }, (_, index) => index + 1).map((count) => (
                              <option key={count} value={count}>{count} {count === 1 ? "dado" : "dadi"}</option>
                            ))}
                          </select>
                        </label>
                        <div className="risk-battle-hint">Il difensore lancia automaticamente fino a 2 dadi. In caso di parità vince la difesa.</div>
                      </div>
                      <button type="button" className="ghost" disabled={busy} onClick={() => setSelectedTerritory("")}>Deseleziona territorio</button>
                      <button type="button" className="primary" disabled={busy} onClick={() => runGameAction("risk_end_attacks")}>Concludi gli attacchi</button>
                    </>
                  )}
                  {currentGame.phase === "fortify" && (
                    <>
                      <h4>{currentGame.fortified ? "Spostamento già effettuato" : selected ? "Partenza: " + selected.name : "Scegli un territorio di partenza"}</h4>
                      <p>Puoi effettuare un solo spostamento tra territori confinanti che controlli. Devi lasciare almeno un'armata nel territorio di partenza.</p>
                      {!currentGame.fortified && (
                        <div className="risk-control-row">
                          <label>Armate da spostare
                            <input type="number" min="1" max={Math.max(1, Number(selected?.armies || 1) - 1)} value={fortifyAmount} onChange={(event) => setFortifyAmount(event.target.value)} disabled={busy || !selected} />
                          </label>
                          <div className="risk-battle-hint">Tocca il territorio di destinazione dopo aver selezionato quello di partenza.</div>
                        </div>
                      )}
                      <button type="button" className="ghost" disabled={busy} onClick={() => setSelectedTerritory("")}>Annulla selezione</button>
                      <button type="button" className="primary" disabled={busy} onClick={() => runGameAction("risk_end_turn")}>{busy ? "Chiusura…" : "Concludi il turno"}</button>
                    </>
                  )}
                </div>
              )}

              {!isMyTurn && (
                <div className="risk-phase-card">
                  <p className="section-kicker">TURNO AVVERSARIO</p>
                  <h4>Gioca {currentGame.current_turn_name}</h4>
                  <p>La mappa si aggiornerà automaticamente dopo ogni azione. Non puoi modificare i territori durante il turno avversario.</p>
                </div>
              )}

              {currentGame.last_battle?.attack_dice && (
                <div className="risk-battle-result">
                  <strong>Ultima battaglia: {currentGame.last_battle.from} → {currentGame.last_battle.to}</strong>
                  <span>Attacco: {(currentGame.last_battle.attack_dice || []).join(" · ")} · Difesa: {(currentGame.last_battle.defense_dice || []).join(" · ")}</span>
                  <small>Perdite: attaccante {currentGame.last_battle.attacker_losses} · difensore {currentGame.last_battle.defender_losses}</small>
                </div>
              )}
              {currentGame.last_message && <p className="risk-last-message">{currentGame.last_message}</p>}
              <div className="risk-actions">
                <button
                  type="button"
                  className="ghost"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm("Vuoi abbandonare la partita a Risiko? Il ritiro la concluderà subito: il piatto sarà diviso tra i giocatori rimasti e perderai la tua puntata.")) {
                      runGameAction("risk_resign");
                    }
                  }}
                >
                  Abbandona la partita
                </button>
              </div>
            </>
          ) : (
            <div className="risk-phase-card">
              <p className="section-kicker">{currentGame.status === "completed" ? "PARTITA CONCLUSA" : "SALA ANNULLATA"}</p>
              <h4>{currentGame.winner_name ? "Vince " + currentGame.winner_name : "Partita terminata"}</h4>
              <p>{currentGame.last_message}</p>
              {currentGame.status === "completed" && currentGame.winner_user_id === myId && <strong className="risk-win-message">Hai conquistato il piatto da {money(currentGame.pot)} Aura!</strong>}
              <button type="button" className="primary" disabled={busy} onClick={() => { setCurrentGame(null); setSelectedTerritory(""); refreshLobby(); }}>Torna alla lobby</button>
            </div>
          )}

          {currentGame.status !== "open" && (
            <button type="button" className="risk-back-button" disabled={busy} onClick={() => refreshLobby()}>
              Aggiorna partita
            </button>
          )}
        </section>
      ) : (
        <>
          <div className="risk-mode-grid">
            <button type="button" className={"risk-mode-card" + (selectedMode === "multiplayer" ? " selected" : "")} onClick={() => setSelectedMode("multiplayer")}>
              <span>⚔</span>
              <strong>Gioca con i Topoloni</strong>
              <small>Crea una sala o entra in una partita. Da 2 a 6 giocatori, tutti versano la stessa puntata.</small>
            </button>
            <button type="button" className={"risk-mode-card" + (selectedMode === "computer" ? " selected" : "")} onClick={() => setSelectedMode("computer")}>
              <span>♟</span>
              <strong>Sfida i tre computer</strong>
              <small>Tu contro tre CPU che rinforzano, attaccano e difendono autonomamente. La partita parte subito.</small>
            </button>
          </div>

          <form className="risk-create-panel" onSubmit={createGame}>
            <div>
              <p className="section-kicker">{selectedMode === "computer" ? "NUOVA CAMPAGNA CPU" : "NUOVA SALA MULTIPLAYER"}</p>
              <h3>{selectedMode === "computer" ? "Conquista il continente" : "Apri una partita Risiko"}</h3>
              <p>
                {selectedMode === "computer"
                  ? "La tua puntata è reale; le quote dei tre computer sono virtuali. Conquista tutti i territori per incassare il piatto."
                  : "Scegli il numero di giocatori. Gli altri Topoloni potranno unirsi dalla lobby e versare la stessa puntata."}
              </p>
            </div>
            <div className="risk-create-fields">
              <label>Puntata per giocatore · Aura
                <input type="number" min="1" max={Math.max(1, wallet)} step="1" value={stake} onChange={(event) => setStake(event.target.value)} disabled={busy} required />
              </label>
              {selectedMode === "multiplayer" ? (
                <label>Numero totale di partecipanti
                  <select value={targetPlayers} onChange={(event) => setTargetPlayers(event.target.value)} disabled={busy}>
                    {Array.from({ length: 5 }, (_, index) => index + 2).map((count) => (
                      <option key={count} value={count}>{count} giocatori</option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>Partecipanti
                  <input value="4 · Tu + 3 CPU" readOnly disabled />
                </label>
              )}
            </div>
            <p className="risk-stake-preview">Piatto: {money(previewPot)} Aura</p>
            <small className="risk-cpu-note">Limite: una sola partita al giorno per giocatore (giornata italiana). Creare una sala o unirsi a una partita consuma il limite, anche se poi viene annullata o abbandonata.</small>
            {selectedMode === "computer" && (
              <small className="risk-cpu-note">Viene addebitata soltanto la tua puntata da {money(amountValue)} Aura. Le altre tre quote sono virtuali.</small>
            )}
            <button type="submit" className="primary" disabled={busy || amountValue < 1 || amountValue > wallet}>
              {busy ? "Preparazione…" : selectedMode === "computer" ? "Punta e inizia" : "Crea la sala e versa la puntata"}
            </button>
            {amountValue > wallet && <small className="risk-warning">Non hai Aura sufficienti per questa puntata.</small>}
          </form>

          <section className="risk-open-section">
            <div className="risk-section-heading">
              <div><p className="section-kicker">LOBBY MULTIPLAYER</p><h3>Sale aperte</h3></div>
              <span>{lobby.open_games.length}</span>
            </div>
            {lobby.open_games.length === 0 ? (
              <p className="risk-empty">Non ci sono sale aperte. Crea la prima e invita gli altri Topoloni!</p>
            ) : (
              <div className="risk-room-list">
                {lobby.open_games.map((room) => {
                  const isFull = Number(room.player_count) >= Number(room.target_players);
                  return (
                    <article className="risk-room-card" key={room.id}>
                      <div>
                        <strong>{room.creator_name} · Risiko</strong>
                        <p>{room.player_count}/{room.target_players} giocatori · {money(room.stake)} Aura a testa · Piatto {money(room.pot)} Aura</p>
                      </div>
                      <button type="button" className="primary" disabled={busy || isFull || wallet < Number(room.stake)} onClick={() => joinRoom(room.id)}>
                        {isFull ? "Completa" : wallet < Number(room.stake) ? "Aura insufficienti" : "Entra e versa"}
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {lobby.recent_games.length > 0 && (
        <section className="risk-open-section">
          <div className="risk-section-heading">
            <div><p className="section-kicker">ARCHIVIO RISIKO</p><h3>Le tue ultime partite</h3></div>
          </div>
          <div className="risk-room-list">
            {lobby.recent_games.slice(0, 8).map((game) => (
              <article className="risk-room-card" key={game.id}>
                <div>
                  <strong>{game.status === "completed" ? "Vince " + (game.winner_name || "un Topolone") : "Sala annullata"}</strong>
                  <p>{game.mode === "computer" ? "Contro tre CPU" : "Multiplayer"} · Piatto {money(game.pot)} Aura</p>
                </div>
                <span className={"risk-status " + game.status}>{game.status === "completed" ? "Conclusa" : "Rimborsata"}</span>
              </article>
            ))}
          </div>
        </section>
      )}

      <details className="risk-rules">
        <summary>Regole rapide di Risiko NostraTopus</summary>
        <ol>
          <li>La mappa ha 24 territori divisi in quattro regioni. Ogni territorio parte con un’armata e viene assegnato casualmente a un giocatore.</li>
          <li>All’inizio del turno ricevi almeno 3 rinforzi; ne ricevi altri in base ai territori posseduti e 2 bonus se controlli un’intera regione.</li>
          <li>Puoi attaccare un territorio nemico confinante con un territorio tuo che abbia almeno due armate. L’attaccante tira fino a 3 dadi, il difensore fino a 2; si confrontano i risultati più alti e in parità vince la difesa.</li>
          <li>Quando conquisti un territorio, vi sposti automaticamente tutte le armate del territorio di partenza tranne una. Puoi continuare ad attaccare finché vuoi, poi passi alla fortificazione.</li>
          <li>Nella fortificazione puoi spostare una sola volta armate tra due territori tuoi confinanti. Vince chi resta l’unico a controllare territori sulla mappa e incassa il piatto.</li>
          <li>Nel tavolo CPU le tre quote dei computer sono virtuali: viene addebitata solo la tua puntata reale.</li>
        </ol>
      </details>
    </div>
  );
}
