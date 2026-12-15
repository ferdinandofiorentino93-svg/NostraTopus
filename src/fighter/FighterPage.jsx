import { useEffect, useRef, useState } from "react";
import "./fighter.css";

const VIEW_WIDTH = 1280;
const VIEW_HEIGHT = 720;
const WORLD_WIDTH = 2560;
const FLOOR_Y = 615;

function createFighters() {
  return [
    { id: "p1", x: 470, y: 0, vy: 0, vx: 0, facing: 1, color: "#a83b45", trim: "#e5b35e", pants: "#343d4b", name: "TOPOLONE ROSSO" },
    { id: "p2", x: 810, y: 0, vy: 0, vx: 0, facing: -1, color: "#315e68", trim: "#d8a9d2", pants: "#34333d", name: "TOPOLONE BLU" }
  ];
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function drawApartment(ctx, image, cameraX) {
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#171322";
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);

  if (image?.complete && image.naturalWidth > 0) {
    const parallaxOffset = -((cameraX * 0.34) % VIEW_WIDTH);
    for (let tile = -1; tile <= 2; tile += 1) {
      const x = parallaxOffset + tile * VIEW_WIDTH;
      if (tile % 2 === 0) {
        ctx.drawImage(image, x, 0, VIEW_WIDTH, VIEW_HEIGHT);
      } else {
        ctx.save();
        ctx.translate(x + VIEW_WIDTH, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(image, 0, 0, VIEW_WIDTH, VIEW_HEIGHT);
        ctx.restore();
      }
    }
  } else {
    const glow = ctx.createLinearGradient(0, 0, 0, VIEW_HEIGHT);
    glow.addColorStop(0, "#27203a");
    glow.addColorStop(0.68, "#4a3442");
    glow.addColorStop(1, "#9a5d42");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
    ctx.fillStyle = "rgba(12, 10, 18, .35)";
    for (let x = 70; x < VIEW_WIDTH; x += 150) {
      ctx.fillRect(x, 210, 80, 260);
      ctx.fillRect(x + 15, 235, 12, 18);
      ctx.fillRect(x + 48, 290, 12, 18);
    }
  }

  const floorShade = ctx.createLinearGradient(0, FLOOR_Y - 36, 0, VIEW_HEIGHT);
  floorShade.addColorStop(0, "rgba(24, 15, 22, .02)");
  floorShade.addColorStop(1, "rgba(19, 11, 19, .36)");
  ctx.fillStyle = floorShade;
  ctx.fillRect(0, FLOOR_Y - 36, VIEW_WIDTH, VIEW_HEIGHT - FLOOR_Y + 36);

  ctx.fillStyle = "rgba(18, 12, 18, .48)";
  ctx.fillRect(0, FLOOR_Y + 1, VIEW_WIDTH, 3);
  ctx.strokeStyle = "rgba(255, 207, 142, .12)";
  ctx.lineWidth = 2;
  for (let y = FLOOR_Y + 28; y < VIEW_HEIGHT; y += 34) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(VIEW_WIDTH, y);
    ctx.stroke();
  }
}

function drawPixelFighter(ctx, fighter, cameraX, opponent, time) {
  const screenX = fighter.x - cameraX;
  const footY = FLOOR_Y + fighter.y;
  const moving = Math.abs(fighter.vx) > 0.2;
  const bob = fighter.y < 0 ? 0 : (moving ? Math.sin(time * 0.018) * 2.5 : Math.sin(time * 0.004 + fighter.x) * 1.2);
  const step = moving ? Math.sin(time * 0.024) * 5 : 0;

  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = "#0b0810";
  ctx.beginPath();
  ctx.ellipse(screenX, FLOOR_Y + 5, 37, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(Math.round(screenX), Math.round(footY + bob));
  ctx.scale(fighter.facing, 1);
  ctx.imageSmoothingEnabled = false;

  // Tail and rear silhouette.
  ctx.strokeStyle = "#6f464a";
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(18, -57);
  ctx.quadraticCurveTo(53, -49, 48, -22);
  ctx.stroke();

  // Sneakers and legs.
  ctx.fillStyle = "#19151c";
  ctx.fillRect(-24 + step, -28, 19, 24);
  ctx.fillRect(7 - step, -28, 19, 24);
  ctx.fillStyle = fighter.pants;
  ctx.fillRect(-23 + step, -65, 20, 42);
  ctx.fillRect(5 - step, -65, 20, 42);
  ctx.fillStyle = "#e7d9c8";
  ctx.fillRect(-29 + step, -12, 28, 11);
  ctx.fillRect(4 - step, -12, 28, 11);
  ctx.fillStyle = "#34303b";
  ctx.fillRect(-26 + step, -8, 24, 5);
  ctx.fillRect(7 - step, -8, 24, 5);

  // Jacket and torso.
  ctx.fillStyle = "#17131b";
  ctx.fillRect(-29, -113, 58, 55);
  ctx.fillStyle = fighter.color;
  ctx.fillRect(-25, -111, 50, 49);
  ctx.fillStyle = fighter.trim;
  ctx.fillRect(-3, -107, 6, 43);
  ctx.fillRect(-24, -77, 48, 5);

  // Arms and fists.
  ctx.fillStyle = "#17131b";
  ctx.fillRect(-37, -105, 17, 38);
  ctx.fillRect(20, -105, 17, 38);
  ctx.fillStyle = fighter.color;
  ctx.fillRect(-34, -103, 13, 30);
  ctx.fillRect(21, -103, 13, 30);
  ctx.fillStyle = "#d99b82";
  ctx.fillRect(-39, -77, 20, 17);
  ctx.fillRect(19, -77, 20, 17);
  ctx.fillStyle = "#f1c2a0";
  ctx.fillRect(-37, -75, 15, 6);
  ctx.fillRect(21, -75, 15, 6);

  // Head, ears and muzzle.
  ctx.fillStyle = "#17131b";
  ctx.beginPath();
  ctx.arc(-20, -128, 16, 0, Math.PI * 2);
  ctx.arc(20, -128, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#d99b82";
  ctx.beginPath();
  ctx.arc(-20, -128, 10, 0, Math.PI * 2);
  ctx.arc(20, -128, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#17131b";
  ctx.fillRect(-25, -147, 50, 42);
  ctx.fillStyle = "#c98f79";
  ctx.fillRect(-21, -143, 42, 34);
  ctx.fillRect(-15, -119, 30, 13);
  ctx.fillStyle = "#f2c3a2";
  ctx.fillRect(7, -119, 17, 10);
  ctx.fillStyle = "#17131b";
  ctx.fillRect(13, -124, 9, 7);

  // Hair, eyebrows and eyes.
  ctx.fillStyle = fighter.id === "p1" ? "#28202a" : "#332631";
  ctx.fillRect(-25, -153, 48, 13);
  ctx.fillRect(-27, -148, 10, 12);
  ctx.fillRect(-6, -158, 12, 10);
  ctx.fillRect(10, -154, 12, 9);
  ctx.fillStyle = "#201923";
  ctx.fillRect(-2, -133, 5, 5);
  ctx.fillRect(17, -133, 5, 5);
  ctx.fillStyle = "#fff1d8";
  ctx.fillRect(0, -132, 3, 3);
  ctx.fillRect(18, -132, 3, 3);
  ctx.fillStyle = "#201923";
  ctx.fillRect(-4, -140, 11, 4);
  ctx.fillRect(14, -140, 11, 4);

  // Small shoulder patch, unique to each placeholder.
  ctx.fillStyle = fighter.trim;
  ctx.fillRect(-19, -99, 9, 9);
  ctx.fillStyle = "#2b202a";
  ctx.fillRect(-17, -97, 5, 5);

  ctx.restore();

  // A subtle ground marker helps read the fighters' position in depth.
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,.55)";
  ctx.font = "700 12px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(fighter.id.toUpperCase(), screenX, FLOOR_Y + 31);
  ctx.restore();
}

export default function FighterPage() {
  const canvasRef = useRef(null);
  const backgroundRef = useRef(null);
  const fightersRef = useRef(createFighters());
  const keysRef = useRef(new Set());
  const cameraRef = useRef(0);
  const frameRef = useRef(0);
  const [paused, setPaused] = useState(false);
  const [cameraLabel, setCameraLabel] = useState("INSEGUIMENTO ORIZZONTALE");

  useEffect(() => {
    const image = new Image();
    image.src = import.meta.env.BASE_URL + "fighter/apartment.webp";
    image.onload = () => { backgroundRef.current = image; };
    image.onerror = () => { backgroundRef.current = null; };
    return () => { image.onload = null; image.onerror = null; };
  }, []);

  useEffect(() => {
    const isP1Jump = (key) => key === "w" || key === " ";
    const isP2Jump = (key) => key === "arrowup";
    const onKeyDown = (event) => {
      const key = event.key.toLowerCase();
      const controls = ["a", "d", "w", "s", " ", "arrowleft", "arrowright", "arrowup", "arrowdown"];
      if (!controls.includes(key)) return;
      event.preventDefault();
      const isNewPress = !keysRef.current.has(key);
      keysRef.current.add(key);
      if (isNewPress && !paused) {
        const players = fightersRef.current;
        if (isP1Jump(key) && players[0].y === 0) players[0].vy = -17;
        if (isP2Jump(key) && players[1].y === 0) players[1].vy = -17;
      }
    };
    const onKeyUp = (event) => keysRef.current.delete(event.key.toLowerCase());
    const onBlur = () => keysRef.current.clear();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      keysRef.current.clear();
    };
  }, [paused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return undefined;

    let animationFrame = 0;
    let previousTime = 0;

    const render = (time) => {
      const dt = previousTime ? clamp((time - previousTime) / 16.667, 0.25, 2.2) : 1;
      previousTime = time;
      const fighters = fightersRef.current;

      if (!paused) {
        fighters.forEach((fighter, index) => {
          const left = index === 0 ? "a" : "arrowleft";
          const right = index === 0 ? "d" : "arrowright";
          const axis = (keysRef.current.has(right) ? 1 : 0) - (keysRef.current.has(left) ? 1 : 0);
          fighter.vx = axis * 5.2;
          fighter.x = clamp(fighter.x + fighter.vx * dt, 85, WORLD_WIDTH - 85);
          fighter.y += fighter.vy * dt;
          fighter.vy += 0.86 * dt;
          if (fighter.y > 0) {
            fighter.y = 0;
            fighter.vy = 0;
          }
        });
      }

      fighters[0].facing = fighters[0].x <= fighters[1].x ? 1 : -1;
      fighters[1].facing = fighters[1].x >= fighters[0].x ? -1 : 1;

      const midpoint = (fighters[0].x + fighters[1].x) / 2;
      const targetCamera = clamp(midpoint - VIEW_WIDTH / 2, 0, WORLD_WIDTH - VIEW_WIDTH);
      cameraRef.current += (targetCamera - cameraRef.current) * (paused ? 0.035 : 0.095) * dt;

      drawApartment(context, backgroundRef.current, cameraRef.current);
      fighters.forEach((fighter) => drawPixelFighter(context, fighter, cameraRef.current, fighters, time));
      frameRef.current = time;
      animationFrame = window.requestAnimationFrame(render);
    };

    animationFrame = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(animationFrame);
  }, [paused]);

  function press(key) {
    const normalized = key.toLowerCase();
    const isNewPress = !keysRef.current.has(normalized);
    keysRef.current.add(normalized);
    if (isNewPress) {
      if ((normalized === "w" || normalized === " ") && fightersRef.current[0].y === 0) fightersRef.current[0].vy = -17;
      if (normalized === "arrowup" && fightersRef.current[1].y === 0) fightersRef.current[1].vy = -17;
    }
  }

  function release(key) {
    keysRef.current.delete(key.toLowerCase());
  }

  function resetArena() {
    fightersRef.current = createFighters();
    cameraRef.current = 0;
    keysRef.current.clear();
    setPaused(false);
  }

  return (
    <main className="fighter-page">
      <header className="fighter-intro">
        <div>
          <p className="fighter-eyebrow">NUOVA MODALITÀ · PROTOTIPO</p>
          <h1>NostraTopus <span>Fighter</span></h1>
          <p className="fighter-subtitle">Arena 01 — L'appartamento del disordine</p>
        </div>
        <div className="fighter-version">BUILD 0.1 <span>ARENA TEST</span></div>
      </header>

      <section className="fighter-stage-frame" aria-label="Arena di combattimento">
        <div className="fighter-hud">
          <div className="fighter-hud-player">
            <div className="fighter-player-name"><span className="fighter-player-tag">P1</span><strong>TOPOLONE ROSSO</strong></div>
            <div className="fighter-health-track"><span className="fighter-health-fill fighter-health-p1" /></div>
            <div className="fighter-hud-meta"><span>PLAYER 1</span><span>100%</span></div>
          </div>
          <div className="fighter-round-info">
            <span>ROUND</span>
            <strong>99</strong>
            <small>1</small>
          </div>
          <div className="fighter-hud-player fighter-hud-player-right">
            <div className="fighter-player-name"><strong>TOPOLONE BLU</strong><span className="fighter-player-tag">P2</span></div>
            <div className="fighter-health-track"><span className="fighter-health-fill fighter-health-p2" /></div>
            <div className="fighter-hud-meta"><span>100%</span><span>PLAYER 2</span></div>
          </div>
        </div>

        <div className="fighter-canvas-wrap">
          <canvas
            ref={canvasRef}
            width={VIEW_WIDTH}
            height={VIEW_HEIGHT}
            role="img"
            aria-label="Arena 2D con due combattenti segnaposto in un appartamento disordinato. La telecamera segue i personaggi in orizzontale."
          />
          <div className="fighter-stage-label">APPARTAMENTO · SERA</div>
          <div className="fighter-camera-label"><span /> CAMERA: FOLLOW X</div>
        </div>
      </section>

      <section className="fighter-control-panel">
        <div className="fighter-control-copy">
          <p className="fighter-eyebrow">COMANDI DI PROVA</p>
          <div className="fighter-control-columns">
            <div><strong>PLAYER 1</strong><span><kbd>A</kbd><kbd>D</kbd> Muovi <kbd>W</kbd> Salta</span></div>
            <div><strong>PLAYER 2</strong><span><kbd>←</kbd><kbd>→</kbd> Muovi <kbd>↑</kbd> Salta</span></div>
          </div>
          <p className="fighter-note">I combattenti sono segnaposto grafici: stiamo verificando arena, terreno, proporzioni e telecamera prima di creare il roster definitivo.</p>
        </div>
        <div className="fighter-actions">
          <button type="button" className="fighter-action-secondary" onClick={resetArena}>↺ Ripristina</button>
          <button type="button" className="fighter-action-primary" onClick={() => setPaused((value) => !value)}>{paused ? "▶ Riprendi" : "Ⅱ Pausa"}</button>
        </div>
      </section>

      <div className="fighter-mobile-controls" aria-label="Comandi touch Player 1">
        <div className="fighter-touch-pad">
          <button type="button" aria-label="Muovi a sinistra" onPointerDown={() => press("a")} onPointerUp={() => release("a")} onPointerLeave={() => release("a")} onPointerCancel={() => release("a")}>←</button>
          <button type="button" aria-label="Muovi a destra" onPointerDown={() => press("d")} onPointerUp={() => release("d")} onPointerLeave={() => release("d")} onPointerCancel={() => release("d")}>→</button>
        </div>
        <button type="button" className="fighter-touch-jump" aria-label="Salta" onPointerDown={() => press("w")} onPointerUp={() => release("w")} onPointerLeave={() => release("w")} onPointerCancel={() => release("w")}>SALTA</button>
      </div>
    </main>
  );
}
