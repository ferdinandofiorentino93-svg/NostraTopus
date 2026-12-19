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


const WORLD_CONTINENTS = [
  {
    prefix: "i", name: "Impero d’Acciaio", x: 45, y: 66, titleX: 240, titleY: 48,
    grid: [
      [[60,22],[170,5],[275,19],[370,55]],
      [[8,105],[130,88],[265,105],[395,130]],
      [[62,190],[175,207],[300,190],[355,155]]
    ]
  },
  {
    prefix: "o", name: "Regno delle Ombre", x: 560, y: 53, titleX: 755, titleY: 35,
    grid: [
      [[65,28],[175,0],[285,15],[380,60]],
      [[5,105],[135,88],[270,108],[395,137]],
      [[60,195],[180,210],[300,188],[355,152]]
    ]
  },
  {
    prefix: "v", name: "Valle dei Topoloni", x: 45, y: 367, titleX: 240, titleY: 348,
    grid: [
      [[65,25],[170,0],[285,20],[375,65]],
      [[8,112],[135,90],[265,110],[395,137]],
      [[65,190],[178,208],[300,185],[355,150]]
    ]
  },
  {
    prefix: "a", name: "Terre dell’Aura", x: 560, y: 362, titleX: 755, titleY: 343,
    grid: [
      [[60,28],[170,0],[280,15],[375,60]],
      [[5,108],[135,88],[270,107],[395,135]],
      [[60,192],[178,210],[300,188],[355,155]]
    ]
  }
];

function getWorldCell(continent, number) {
  const row = number > 3 ? 1 : 0;
  const col = (number - 1) % 3;
  const points = [
    continent.grid[row][col],
    continent.grid[row][col + 1],
    continent.grid[row + 1][col + 1],
    continent.grid[row + 1][col]
  ];
  return points.map(([x, y]) => [x + continent.x, y + continent.y]);
}

function getWorldCenter(points) {
  return points.reduce((center, point) => [center[0] + point[0] / points.length, center[1] + point[1] / points.length], [0, 0]);
}

function RiskWorldMap({ territories, playersBySeat, mySeat, selectedTerritory, getTerritoryDisabled, handleTerritoryClick }) {
  const geometry = new Map();
  const continentOutlines = WORLD_CONTINENTS.map((continent) => {
    const grid = continent.grid;
    const edge = [
      ...grid[0], grid[1][3], grid[2][3], grid[2][2], grid[2][1], grid[2][0], grid[1][0]
    ].map(([x, y]) => [x + continent.x, y + continent.y]);
    return { ...continent, outline: edge.map(([x, y]) => String(x) + "," + String(y)).join(" ") };
  });

  for (const continent of WORLD_CONTINENTS) {
    for (let number = 1; number <= 6; number += 1) {
      const points = getWorldCell(continent, number);
      geometry.set(continent.prefix + String(number).padStart(2, "0"), {
        points, center: getWorldCenter(points)
      });
    }
  }

  const territoryById = new Map(territories.map((territory) => [territory.id, territory]));
  const seaRoutes = [];
  const seenRoutes = new Set();
  for (const territory of territories) {
    for (const neighborId of territory.neighbors || []) {
      const neighbor = territoryById.get(neighborId);
      if (!neighbor || neighbor.continent === territory.continent) continue;
      const key = [territory.id, neighborId].sort().join(":");
      if (seenRoutes.has(key)) continue;
      seenRoutes.add(key);
      const from = geometry.get(territory.id) && geometry.get(territory.id).center;
      const to = geometry.get(neighborId) && geometry.get(neighborId).center;
      if (from && to) {
        const midX = (from[0] + to[0]) / 2;
        const midY = (from[1] + to[1]) / 2 - 30;
        seaRoutes.push({ key, d: "M " + from[0] + " " + from[1] + " Q " + midX + " " + midY + " " + to[0] + " " + to[1] });
      }
    }
  }

  const wrapName = (name) => {
    const words = String(name || "").split(/\s+/);
    const lines = [];
    let line = "";
    for (const word of words) {
      if (line && (line + " " + word).length > 13) {
        lines.push(line);
        line = word;
      } else {
        line = line ? line + " " + word : word;
      }
    }
    if (line) lines.push(line);
    return lines;
  };

  return (
    <div className="risk-world-map-card">
      <div className="risk-map-heading">
        <div>
          <span className="risk-map-kicker">TEATRO DELLA CONQUISTA</span>
          <strong>Plancia mondiale</strong>
          <small>24 territori · 4 continenti · confini e rotte di collegamento</small>
        </div>
        <span className="risk-map-compass" aria-hidden="true">N<br/><b>✦</b></span>
      </div>
      <div className="risk-world-map-scroll">
        <svg className="risk-world-map" viewBox="0 0 1000 630" role="group" aria-label="Plancia mondiale di Risiko con 24 territori suddivisi in quattro continenti">
          <defs>
            <linearGradient id="risk-ocean-fill" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#183a3e"/>
              <stop offset="55%" stopColor="#102d35"/>
              <stop offset="100%" stopColor="#0b202a"/>
            </linearGradient>
            <linearGradient id="risk-land-fill" x1="0" y1="0" x2="0.8" y2="1">
              <stop offset="0%" stopColor="#8c9b73" stopOpacity=".18"/>
              <stop offset="100%" stopColor="#b69a62" stopOpacity=".08"/>
            </linearGradient>
            <pattern id="risk-map-grain" width="38" height="38" patternUnits="userSpaceOnUse">
              <circle cx="4" cy="5" r="1" fill="#d5c69c" opacity=".13"/>
              <circle cx="25" cy="27" r=".8" fill="#d5c69c" opacity=".1"/>
            </pattern>
            <filter id="risk-country-shadow" x="-25%" y="-25%" width="150%" height="150%">
              <feDropShadow dx="0" dy="3" stdDeviation="3" floodColor="#020a0b" floodOpacity=".42"/>
            </filter>
          </defs>
          <rect x="0" y="0" width="1000" height="630" rx="18" fill="url(#risk-ocean-fill)"/>
          <rect x="0" y="0" width="1000" height="630" rx="18" fill="url(#risk-map-grain)"/>
          <g className="risk-map-graticule" aria-hidden="true">
            <path d="M 0 315 H 1000 M 500 0 V 630" />
            <ellipse cx="500" cy="315" rx="410" ry="250"/>
            <ellipse cx="500" cy="315" rx="240" ry="250"/>
            <path d="M 0 160 Q 500 210 1000 160 M 0 470 Q 500 420 1000 470"/>
          </g>
          <text x="500" y="315" className="risk-map-ocean-label" textAnchor="middle">O C E A N O  T O P O L O N I C O</text>
          <g className="risk-map-sea-routes" aria-hidden="true">
            {seaRoutes.map((route) => <path key={route.key} d={route.d}/>)}
          </g>
          <g className="risk-map-continents">
            {continentOutlines.map((continent) => (
              <g key={continent.prefix}>
                <polygon points={continent.outline} className="risk-continent-outline"/>
                <text x={continent.titleX} y={continent.titleY} className="risk-continent-title" textAnchor="middle">{continent.name.toUpperCase()}</text>
              </g>
            ))}
          </g>
          <g className="risk-map-countries">
            {territories.map((territory) => {
              const country = geometry.get(territory.id);
              if (!country) return null;
              const owner = playersBySeat.get(Number(territory.owner_seat));
              const ownerColor = OWNER_COLORS[Number(territory.owner_seat) - 1] || "#8f9b87";
              const selected = selectedTerritory === territory.id;
              const disabled = getTerritoryDisabled(territory);
              const lines = wrapName(territory.name);
              const [cx, cy] = country.center;
              const labelStart = cy - (lines.length > 2 ? 12 : 6);
              return (
                <g
                  key={territory.id}
                  className={"risk-map-country" + (selected ? " selected" : "") + (disabled ? " disabled" : "")}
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
                  <polygon
                    points={country.points.map(([x, y]) => String(x) + "," + String(y)).join(" ")}
                    className="risk-country-shape"
                    filter="url(#risk-country-shadow)"
                  />
                  <text x={cx} y={labelStart} className="risk-country-name" textAnchor="middle">
                    {lines.map((line, index) => <tspan key={index} x={cx} dy={index === 0 ? 0 : 11}>{line}</tspan>)}
                  </text>
                  <circle cx={cx} cy={cy + 29} r="13" className="risk-army-counter"/>
                  <text x={cx} y={cy + 33} className="risk-army-count" textAnchor="middle">{territory.armies}</text>
                </g>
              );
            })}
          </g>
          <g className="risk-map-frame" aria-hidden="true">
            <rect x="8" y="8" width="984" height="614" rx="14"/>
            <path d="M 26 315 H 42 M 958 315 H 974 M 500 26 V 42 M 500 588 V 604"/>
          </g>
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
