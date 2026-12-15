import { useEffect, useRef, useState } from "react";
import "./fighter.css";

const VIEW_WIDTH = 1280;
const VIEW_HEIGHT = 720;
const WORLD_WIDTH = 2560;
const FLOOR_Y = 615;

function createFighters() {
  return [
    { id: "p1", x: 470, y: 0, vy: 0, vx: 0, facing: 1, color: "#a83b45", name: "MARY HOLMES" },
    { id: "p2", x: 810, y: 0, vy: 0, vx: 0, facing: -1, color: "#315e68", name: "VULLO FEM BOY" }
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

function drawPixelFighter(ctx, fighter, cameraX, opponent, time, sprites) {
  const screenX = fighter.x - cameraX;
  const footY = FLOOR_Y + fighter.y;
  const moving = Math.abs(fighter.vx) > 0.2;
  const bob = fighter.y < 0 ? 0 : (moving ? Math.sin(time * 0.018) * 2.5 : Math.sin(time * 0.004 + fighter.x) * 1.2);
  const isMary = fighter.id === "p1";
  const sprite = sprites[isMary ? "mary" : "vullo"];

  if (!isMary) {
    ctx.save();
    ctx.globalAlpha = 0.32;
    ctx.fillStyle = "#0b0810";
    ctx.beginPath();
    ctx.ellipse(screenX, FLOOR_Y + 5, 58, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  if (sprite?.complete && sprite.naturalWidth > 0) {
    const frameCount = isMary ? 8 : 1;
    const frameWidth = sprite.naturalWidth / frameCount;
    const frameIndex = isMary
      ? (moving ? 4 + (Math.floor(time / 145) % 4) : (Math.floor(time / 430) % 4))
      : 0;
    const drawHeight = isMary ? 300 : 320;
    const drawWidth = drawHeight * (frameWidth / sprite.naturalHeight);
    ctx.save();
    ctx.translate(Math.round(screenX), Math.round(footY + bob));
    ctx.scale(fighter.facing, 1);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      sprite,
      frameIndex * frameWidth, 0, frameWidth, sprite.naturalHeight,
      -drawWidth / 2, -drawHeight, drawWidth, drawHeight
    );
    ctx.restore();
  } else {
    // Coloured silhouette fallback while the character files are loading.
    ctx.save();
    ctx.translate(Math.round(screenX), Math.round(footY + bob));
    ctx.scale(fighter.facing, 1);
    ctx.fillStyle = fighter.color;
    ctx.fillRect(-28, -142, 56, 95);
    ctx.fillStyle = "#d99b82";
    ctx.fillRect(-23, -175, 46, 40);
    ctx.fillStyle = "#211923";
    ctx.fillRect(-25, -181, 50, 12);
    ctx.fillRect(-22, -48, 18, 42);
    ctx.fillRect(5, -48, 18, 42);
    ctx.restore();
  }

  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,.7)";
  ctx.font = "800 10px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(fighter.name, screenX, FLOOR_Y + 31, 150);
  ctx.restore();
}
export default function FighterPage() {
  const canvasRef = useRef(null);
  const backgroundRef = useRef(null);
  const fighterSpritesRef = useRef({ mary: null, vullo: null });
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
    let cancelled = false;
    const loadSprite = (key, fileName) => {
      const image = new Image();
      image.onload = () => {
        if (!cancelled) fighterSpritesRef.current[key] = image;
      };
      image.onerror = () => {
        if (!cancelled) fighterSpritesRef.current[key] = null;
      };
      image.src = import.meta.env.BASE_URL + "fighter/" + fileName;
      return image;
    };
    const mary = loadSprite("mary", "mary-holmes-animations.webp");
    const vullo = loadSprite("vullo", "vullo-fem-boy.png");
    return () => {
      cancelled = true;
      mary.onload = null;
      vullo.onload = null;
    };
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
      fighters.forEach((fighter) => drawPixelFighter(context, fighter, cameraRef.current, fighters, time, fighterSpritesRef.current));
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
            <div className="fighter-player-name"><span className="fighter-player-tag">P1</span><strong>MARY HOLMES</strong></div>
            <div className="fighter-health-track"><span className="fighter-health-fill fighter-health-p1" /></div>
            <div className="fighter-hud-meta"><span>PLAYER 1</span><span>100%</span></div>
          </div>
          <div className="fighter-round-info">
            <span>ROUND</span>
            <strong>99</strong>
            <small>1</small>
          </div>
          <div className="fighter-hud-player fighter-hud-player-right">
            <div className="fighter-player-name"><strong>VULLO FEM BOY</strong><span className="fighter-player-tag">P2</span></div>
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
            aria-label="Arena 2D con Mary Holmes e Vullo Fem Boy in un appartamento disordinato. La telecamera segue i personaggi in orizzontale."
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
          <p className="fighter-note">Mary Holmes e Vullo Fem Boy sono i primi due combattenti del roster. In questa fase stiamo verificando proporzioni, inquadratura e movimento nell’arena.</p>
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
