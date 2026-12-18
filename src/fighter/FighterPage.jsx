import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import "./fighter.css";

const VIEW_WIDTH = 1280;
const VIEW_HEIGHT = 720;
const WORLD_WIDTH = 2560;
const FLOOR_Y = 615;
const MARY_BAT_DURATION = 720;
const MARY_BAT_COOLDOWN = 3000;
const MARY_BAT_DAMAGE = 34;
const MARY_BAT_ANGLES = [-2.3, -1.85, -1.25, -0.62, 0.02, 0.55];
const FIGHTER_PUNCH_DURATION = 540;
const FIGHTER_PUNCH_COOLDOWN = 420;
const FIGHTER_PUNCH_FRAME_DELAY = 90;
const FIGHTER_PUNCH_DAMAGE_HIGH = 12;
const FIGHTER_PUNCH_DAMAGE_LOW = 10;
const FIGHTER_KICK_DURATION = 600;
const FIGHTER_KICK_COOLDOWN = 660;
const FIGHTER_KICK_FRAME_DELAY = 100;
// K is the only kick input; holding backward relative to the opponent selects the low kick.
const FIGHTER_GRAVITY = 0.55;
const FIGHTER_JUMP_IMPULSE = -13.5;
const FIGHTER_JUMP_CUT_SPEED = -7.5;
const FIGHTER_WALK_SPEED = 5.2;
const FIGHTER_RUN_SPEED = 8.1;
const FIGHTER_RUN_ANIMATION_DELAY = 82;
const FIGHTER_RUN_HOLD_MS = 260;
const FIGHTER_SPRITE_BUCKET = "collectible-cards";
const MARY_ARCADE_CELL_WIDTH = 256;
const MARY_ARCADE_CELL_HEIGHT = 320;
const MARY_ARCADE_VISIBLE_HEIGHT = 300;
const MARY_ARCADE_FOOT_ROW = 310;
const MARY_WALK_FRAME_COUNT = 8;
const MARY_WALK_FRAME_DELAY = 145;

const FIGHTER_CHARACTERS = [
  {
    key: "mary-holmes",
    name: "MARY HOLMES",
    title: "La detective",
    description: "Agile e determinata. Animazioni dedicate e mazza speciale.",
    portrait: "mary-holmes.png"
  },
  {
    key: "vullo-fem-boy",
    name: "VULLO FEM BOY",
    title: "Il rivale",
    description: "Il rivale dell'arena: puoi sceglierlo e usarlo come Player 1.",
    portrait: "vullo-fem-boy.png"
  }
];

function getCharacter(characterKey) {
  return FIGHTER_CHARACTERS.find((character) => character.key === characterKey) || FIGHTER_CHARACTERS[0];
}

function getOpponentCharacterKey(characterKey) {
  return characterKey === "mary-holmes" ? "vullo-fem-boy" : "mary-holmes";
}

function createFighters(playerCharacterKey = "mary-holmes") {
  const opponentCharacter = getCharacter(getOpponentCharacterKey(playerCharacterKey));
  const playerCharacter = getCharacter(playerCharacterKey);
  return [
    { id: "p1", characterKey: playerCharacter.key, x: 470, y: 0, vy: 0, vx: 0, facing: 1, color: "#a83b45", name: playerCharacter.name, health: 100, specialStartedAt: null, specialCooldownUntil: 0, specialHit: false, specialImpactAt: 0, punchStartedAt: null, punchType: null, punchHit: false, punchCooldownUntil: 0, punchImpactAt: 0, kickStartedAt: null, kickType: null, kickHit: false, kickCooldownUntil: 0, kickImpactAt: 0, landedAt: 0, jumpStartedAt: null },
    { id: "p2", characterKey: opponentCharacter.key, x: 810, y: 0, vy: 0, vx: 0, facing: -1, color: "#315e68", name: opponentCharacter.name, health: 100, knockbackUntil: 0, knockbackVelocity: 0, punchStartedAt: null, punchType: null, punchHit: false, punchCooldownUntil: 0, punchImpactAt: 0, kickStartedAt: null, kickType: null, kickHit: false, kickCooldownUntil: 0, kickImpactAt: 0, landedAt: 0, jumpStartedAt: null }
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

function drawBaseballBat(ctx, fighter, cameraX, footY, bob, frame) {
  const screenX = Math.round(fighter.x - cameraX);
  ctx.save();
  ctx.translate(screenX + fighter.facing * 16, Math.round(footY - 176 + bob));
  ctx.scale(fighter.facing, 1);
  if (frame >= 3 && frame <= 4) {
    ctx.save();
    ctx.globalAlpha = frame === 3 ? 0.72 : 0.42;
    ctx.strokeStyle = "#f4ce79";
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(14, 0, 112, -2.55, -0.12);
    ctx.stroke();
    ctx.strokeStyle = "#fff0bd";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(14, 0, 104, -2.45, -0.18);
    ctx.stroke();
    ctx.restore();
  }
  ctx.rotate(MARY_BAT_ANGLES[frame] ?? 0);
  ctx.fillStyle = "#21151a";
  ctx.fillRect(-12, -10, 151, 20);
  ctx.fillStyle = "#633b28";
  ctx.fillRect(-8, -7, 143, 14);
  ctx.fillStyle = "#a96a37";
  ctx.fillRect(20, -6, 105, 12);
  ctx.fillStyle = "#d49a51";
  ctx.fillRect(88, -5, 39, 10);
  ctx.fillStyle = "#f0ca7b";
  ctx.fillRect(120, -4, 17, 8);
  ctx.fillStyle = "#4a2a20";
  ctx.fillRect(-12, -8, 15, 16);
  ctx.fillStyle = "#e9dec5";
  for (let x = 1; x <= 16; x += 5) ctx.fillRect(x, -6, 2, 12);
  ctx.restore();
}

function drawImpactBurst(ctx, x, y, age) {
  const progress = clamp(age / 230, 0, 1);
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = 1 - progress;
  const radius = 13 + progress * 34;
  ctx.strokeStyle = "#fff0a8";
  ctx.lineWidth = 5;
  for (let i = 0; i < 8; i += 1) {
    const angle = (Math.PI * 2 * i) / 8;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * radius * 0.45, Math.sin(angle) * radius * 0.45);
    ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
    ctx.stroke();
  }
  ctx.fillStyle = "#fff8d8";
  ctx.fillRect(-7, -7, 14, 14);
  ctx.restore();
}

function applyFighterTransform(ctx, fighter, screenX, footY, bob, time) {
  const airborne = fighter.y < -1;
  const landingAge = time - (fighter.landedAt || -1000);
  const landingSquash = !airborne && landingAge >= 0 && landingAge < 130
    ? 1 - Math.sin((landingAge / 130) * Math.PI) * 0.075
    : 1;
  // Mary keeps one constant visual size in every pose, including the jump.
  // Her jump frames already contain the pose change; scaling the whole sprite
  // here made her grow on ascent and shrink on descent.
  const isMary = fighter.characterKey === "mary-holmes";
  const scaleY = isMary
    ? (airborne ? 1 : landingSquash)
    : (airborne ? (fighter.vy < 0 ? 1.055 : 0.965) : landingSquash);
  const scaleX = isMary ? 1 : 1 / Math.sqrt(scaleY);
  const tilt = airborne && !isMary ? (fighter.vy < 0 ? -0.025 : 0.02) * fighter.facing : 0;
  ctx.translate(Math.round(screenX), Math.round(footY + bob));
  ctx.rotate(tilt);
  ctx.scale(fighter.facing * scaleX, scaleY);
}

function drawPixelFighter(ctx, fighter, cameraX, opponent, time, sprites) {
  const screenX = fighter.x - cameraX;
  const footY = FLOOR_Y + fighter.y;
  const moving = Math.abs(fighter.vx) > 0.2;
  const characterKey = fighter.characterKey || (fighter.id === "p1" ? "mary-holmes" : "vullo-fem-boy");
  const isMary = characterKey === "mary-holmes";
  const movingBackward = moving && Math.sign(fighter.vx) !== fighter.facing;
  const bob = fighter.y < 0 ? 0 : (moving ? Math.sin(time * 0.018) * (movingBackward ? 1.7 : 2.5) : Math.sin(time * 0.004 + fighter.x) * 1.2);
  const specialElapsed = fighter.specialStartedAt !== null ? time - fighter.specialStartedAt : -1;
  const specialActive = specialElapsed >= 0 && specialElapsed < MARY_BAT_DURATION;
  const punchElapsed = fighter.punchStartedAt !== null ? time - fighter.punchStartedAt : -1;
  const punchActive = punchElapsed >= 0 && punchElapsed < FIGHTER_PUNCH_DURATION;
  const kickElapsed = fighter.kickStartedAt !== null ? time - fighter.kickStartedAt : -1;
  const kickActive = kickElapsed >= 0 && kickElapsed < FIGHTER_KICK_DURATION;
  const walkingAnimationKey = movingBackward ? "walk-backward" : "walk-forward";
  const preferredAnimationKey = specialActive
    ? "special"
    : punchActive
      ? (fighter.punchType === "low" ? "punch-low" : "punch-high")
      : kickActive
        ? (fighter.kickType === "low" ? "kick-low" : "kick-high")
        : fighter.y < -1
      ? "jump"
      : moving
        ? fighter.isRunning
          ? (movingBackward ? "run-backward" : "run")
          : walkingAnimationKey
        : "guard";
  const characterAssets = sprites.assets?.[characterKey] || {};
  const punchGuardMeta = characterAssets.guard?.meta;
  const punchGuardBounds = punchGuardMeta?.frame_bounds?.[0];
  // Normalize all Mary attack poses to the new arcade-sized guard.
  const punchGuardVisibleHeight = MARY_ARCADE_VISIBLE_HEIGHT;
  const fallbackAnimationKey = preferredAnimationKey === "run"
    ? "walk-forward"
    : preferredAnimationKey === "run-backward"
      ? "walk-backward"
      : null;
  const selectedAsset = characterAssets[preferredAnimationKey]
    || (fallbackAnimationKey ? characterAssets[fallbackAnimationKey] : null)
    || (preferredAnimationKey === "walk-backward" ? characterAssets["walk-forward"] : null)
    || null;
  const loadedAsset = selectedAsset?.image?.complete && selectedAsset.image.naturalWidth > 0
    && !(isMary && preferredAnimationKey === "guard")
    ? selectedAsset
    : null;
  const useMaryArcadeGuard = Boolean(isMary && !loadedAsset && sprites.mary?.complete);
  const sprite = loadedAsset?.image || sprites[isMary ? "mary" : "vullo"];
  const spriteMeta = loadedAsset?.meta || (useMaryArcadeGuard
    ? { columns: 1, rows: 1, frame_count: 1, layout: "static" }
    : null);
  const specialFrames = isMary && specialActive ? sprites.batFrames : null;
  const useSpecialSprite = Boolean(
    specialFrames?.length === 6 &&
    specialFrames.every((frame) =>
      frame?.complete && frame.naturalWidth === 160 && frame.naturalHeight === 207
    )
  );
  const legacySpecialSprite = isMary && specialActive ? sprites.bat : null;
  const useLegacySpecialSprite = Boolean(
    !useSpecialSprite && legacySpecialSprite?.complete && legacySpecialSprite.naturalWidth > 0
  );
  const walkForwardAtlas = isMary ? sprites.walkForwardAtlas : null;
  const runForwardFrames = isMary ? sprites.runForwardFrames : null;
  const runBackwardFrames = isMary ? sprites.runBackwardFrames : null;
  const jumpFrames = isMary ? sprites.jumpFrames : null;
  const punchAtlas = isMary
    ? (fighter.punchType === "low" ? sprites.punchLowAtlas : sprites.punchHighAtlas)
    : null;
  const useDedicatedPunch = Boolean(
    isMary && punchActive && fighter.y >= -1 && !specialActive &&
    punchAtlas?.complete && punchAtlas.naturalWidth === 480 && punchAtlas.naturalHeight === 414
  );
  const kickFrames = isMary
    ? (fighter.kickType === "low" ? sprites.kickLowFrames : sprites.kickHighFrames)
    : null;
  const useDedicatedKick = Boolean(
    isMary && kickActive && fighter.y >= -1 && !specialActive && !punchActive &&
    kickFrames?.length === 6 &&
    kickFrames.every((frame) => frame?.complete && frame.naturalWidth === 160 && frame.naturalHeight === 207)
  );
  const jumpLandingAge = time - (fighter.landedAt ?? -1000);
  const useDedicatedJump = Boolean(
    isMary && !specialActive &&
    jumpFrames?.length === 6 &&
    jumpFrames.every((frame) => frame?.complete && frame.naturalWidth === 160 && frame.naturalHeight === 207) &&
    (fighter.y < -1 || (jumpLandingAge >= 0 && jumpLandingAge < 165))
  );
  const useDedicatedBackwardRun = Boolean(
    isMary && fighter.isRunning && moving && movingBackward && fighter.y >= -1 && !specialActive &&
    runBackwardFrames?.length === 6 &&
    runBackwardFrames.every((frame) => frame?.complete && frame.naturalWidth === 160 && frame.naturalHeight === 207)
  );
  const useDedicatedRun = Boolean(
    isMary && fighter.isRunning && moving && !movingBackward && fighter.y >= -1 && !specialActive &&
    runForwardFrames?.length === 6 &&
    runForwardFrames.every((frame) => frame?.complete && frame.naturalWidth === 160 && frame.naturalHeight === 207)
  );
  const useDedicatedWalk = Boolean(
    isMary && moving && !movingBackward && fighter.y >= -1 && !specialActive &&
    walkForwardAtlas?.complete &&
    walkForwardAtlas.naturalWidth === MARY_ARCADE_CELL_WIDTH * 4 &&
    walkForwardAtlas.naturalHeight === MARY_ARCADE_CELL_HEIGHT * 2
  );

  {
    const heightRatio = clamp(-fighter.y / 180, 0, 1);
    ctx.save();
    ctx.globalAlpha = 0.24 * (1 - heightRatio * 0.62);
    ctx.fillStyle = "#0b0810";
    ctx.beginPath();
    const shadowWidth = (isMary ? 50 : 58) * (1 - heightRatio * 0.28);
    ctx.ellipse(screenX, FLOOR_Y + 5, shadowWidth, 12 * (1 - heightRatio * 0.45), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  if (useSpecialSprite) {
    const frameIndex = Math.min(5, Math.floor(specialElapsed / 120));
    const frame = specialFrames[frameIndex];
    // Match the visible silhouette height and ground anchor of Mary's approved
    // guard/walk assets. Each new bat frame has a 160x207 canvas and 168px
    // visible silhouette height with its feet ending at row 186.
    const visibleGuardHeight = MARY_ARCADE_VISIBLE_HEIGHT;
    const drawHeight = visibleGuardHeight * (207 / 168);
    const drawWidth = drawHeight * (160 / 207);
    const drawTop = -drawHeight * (186 / 207);
    ctx.save();
    applyFighterTransform(ctx, fighter, screenX, footY, bob, time);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      frame,
      0, 0, 160, 207,
      -drawWidth / 2, drawTop, drawWidth, drawHeight
    );
    ctx.restore();
  } else if (useLegacySpecialSprite) {
    // Temporary fallback to the old strip while the six matching PNG frames load.
    const frameWidth = legacySpecialSprite.naturalWidth / 6;
    const frameIndex = Math.min(5, Math.floor(specialElapsed / 120));
    const drawHeight = 300;
    const drawWidth = drawHeight * (frameWidth / legacySpecialSprite.naturalHeight);
    ctx.save();
    applyFighterTransform(ctx, fighter, screenX, footY, bob, time);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      legacySpecialSprite,
      frameIndex * frameWidth, 0, frameWidth, legacySpecialSprite.naturalHeight,
      -drawWidth / 2, -drawHeight, drawWidth, drawHeight
    );
    ctx.restore();
  } else if (useDedicatedPunch) {
    // Six transparent 160x207 poses; their 172px visible height and row-188
    // floor anchor match Mary's walk, run, and jump frame geometry.
    const frameIndex = Math.min(5, Math.floor(punchElapsed / FIGHTER_PUNCH_FRAME_DELAY));
    const sourceX = (frameIndex % 3) * 160;
    const sourceY = Math.floor(frameIndex / 3) * 207;
    // Use the exact same visible-height reference as Mary's guard pose.
    // The full 160x207 cell keeps the approved 172px silhouette and row-188 baseline.
    const drawHeight = punchGuardVisibleHeight * (207 / 172);
    const drawWidth = drawHeight * (160 / 207);
    const drawTop = -drawHeight * (188 / 207);
    ctx.save();
    applyFighterTransform(ctx, fighter, screenX, footY, bob, time);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(punchAtlas, sourceX, sourceY, 160, 207, -drawWidth / 2, drawTop, drawWidth, drawHeight);
    ctx.restore();
  } else if (useDedicatedKick) {
    // Each transparent 160x207 frame shares the punches' visible scale and floor anchor.
    const frameIndex = Math.min(5, Math.floor(kickElapsed / FIGHTER_KICK_FRAME_DELAY));
    const frame = kickFrames[frameIndex];
    const drawHeight = punchGuardVisibleHeight * (207 / 172);
    const drawWidth = drawHeight * (160 / 207);
    const drawTop = -drawHeight * (188 / 207);
    ctx.save();
    applyFighterTransform(ctx, fighter, screenX, footY, bob, time);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(frame, -drawWidth / 2, drawTop, drawWidth, drawHeight);
    ctx.restore();
  } else if (useDedicatedJump) {
    // Six dedicated jump poses. Every transparent frame is 160x207 and uses
    // the same visible height and floor anchor as Mary's approved walk frames.
    const jumpElapsed = time - (fighter.jumpStartedAt ?? time);
    let frameIndex = 0;
    if (fighter.y >= -1) {
      frameIndex = 5;
    } else if (jumpElapsed < 65) {
      frameIndex = 0;
    } else if (fighter.vy < -9) {
      frameIndex = 1;
    } else if (fighter.vy < -3) {
      frameIndex = 2;
    } else if (fighter.vy < 2.5) {
      frameIndex = 3;
    } else {
      frameIndex = 4;
    }
    const frame = jumpFrames[frameIndex];
    const visibleGuardHeight = MARY_ARCADE_VISIBLE_HEIGHT;
    const drawHeight = visibleGuardHeight * (207 / 172);
    const drawWidth = drawHeight * (160 / 207);
    const drawTop = -drawHeight * (188 / 207);
    ctx.save();
    applyFighterTransform(ctx, fighter, screenX, footY, bob, time);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(frame, -drawWidth / 2, drawTop, drawWidth, drawHeight);
    ctx.restore();
  } else if (useDedicatedBackwardRun) {
    // Dedicated backpedal cycle: the 160x207 RGBA frames share the same visible
    // 172px silhouette height and baseline as Mary's walk/run reference assets.
    const frameIndex = Math.floor(time / FIGHTER_RUN_ANIMATION_DELAY) % runBackwardFrames.length;
    const frame = runBackwardFrames[frameIndex];
    const visibleGuardHeight = MARY_ARCADE_VISIBLE_HEIGHT;
    const drawHeight = visibleGuardHeight * (207 / 172);
    const drawWidth = drawHeight * (160 / 207);
    const drawTop = -drawHeight * (188 / 207);
    ctx.save();
    applyFighterTransform(ctx, fighter, screenX, footY, bob, time);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(frame, -drawWidth / 2, drawTop, drawWidth, drawHeight);
    ctx.restore();
  } else if (useDedicatedRun) {
    // Crop the transparent padding around each run pose and normalize its visible
    // silhouette to the same 172px reference height used by Mary's walk frames.
    // The source dimensions stay 160x207; trimming here avoids scaling a larger
    // run silhouette and keeps the original pixel contours crisp.
    const frameIndex = Math.floor(time / FIGHTER_RUN_ANIMATION_DELAY) % runForwardFrames.length;
    const frame = runForwardFrames[frameIndex];
    const frameBounds = [
      { x: 19, y: 12, width: 121, height: 191 },
      { x: 15, y: 12, width: 130, height: 191 },
      { x: 3, y: 26, width: 154, height: 177 },
      { x: 12, y: 10, width: 135, height: 193 },
      { x: 12, y: 12, width: 135, height: 191 },
      { x: 4, y: 8, width: 152, height: 195 }
    ][frameIndex];
    const visibleGuardHeight = MARY_ARCADE_VISIBLE_HEIGHT;
    const drawHeight = visibleGuardHeight;
    const drawWidth = drawHeight * (frameBounds.width / frameBounds.height);
    ctx.save();
    applyFighterTransform(ctx, fighter, screenX, footY, bob, time);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      frame,
      frameBounds.x, frameBounds.y, frameBounds.width, frameBounds.height,
      -drawWidth / 2, -drawHeight, drawWidth, drawHeight
    );
    ctx.restore();
  } else if (useDedicatedWalk) {
    // Eight complete arcade poses in a 4x2 sheet; each cell is 256x320.
    // Row 310 is the shared foot anchor for both guard and walk.
    const frameIndex = Math.floor(time / (fighter.isRunning ? 90 : MARY_WALK_FRAME_DELAY)) % MARY_WALK_FRAME_COUNT;
    const sourceX = (frameIndex % 4) * MARY_ARCADE_CELL_WIDTH;
    const sourceY = Math.floor(frameIndex / 4) * MARY_ARCADE_CELL_HEIGHT;
    ctx.save();
    applyFighterTransform(ctx, fighter, screenX, footY, bob, time);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      walkForwardAtlas,
      sourceX, sourceY, MARY_ARCADE_CELL_WIDTH, MARY_ARCADE_CELL_HEIGHT,
      -MARY_ARCADE_CELL_WIDTH / 2, -MARY_ARCADE_FOOT_ROW,
      MARY_ARCADE_CELL_WIDTH, MARY_ARCADE_CELL_HEIGHT
    );
    ctx.restore();
  } else if (sprite?.complete && sprite.naturalWidth > 0) {
    const frameColumns = spriteMeta?.columns || 6;
    const frameRows = spriteMeta?.rows || 1;
    const frameCount = spriteMeta?.frame_count || 6;
    const layout = spriteMeta?.layout || (isMary ? "grid" : "horizontal");
    const frameWidth = sprite.naturalWidth / frameColumns;
    const frameHeight = sprite.naturalHeight / frameRows;
    const walkFrame = Math.floor(time / (movingBackward ? 185 : 145));
    const jumpElapsed = time - (fighter.jumpStartedAt ?? time);
    let frameIndex = 0;

    if (!spriteMeta && isMary) {
      // Compatibility fallback for the original 4x4 Mary sheet while no
      // dedicated animation has been uploaded to the shared asset library.
      const jumpFrame = jumpElapsed < 90 ? 12 : (fighter.vy < -1.5 ? 13 : (fighter.vy < 3 ? 14 : 15));
      frameIndex = fighter.y < -1
        ? jumpFrame
        : moving
          ? (movingBackward ? 8 + (walkFrame % 4) : 4 + (walkFrame % 4))
          : (Math.floor(time / 430) % 4);
    } else if (!spriteMeta) {
      // Preserve Vullo's current idle rendering until a dedicated asset is registered.
      frameIndex = 0;
    } else if (layout !== "static" && frameCount > 1) {
      if (preferredAnimationKey === "jump") {
        if (frameCount >= 4) {
          frameIndex = jumpElapsed < 90 ? 0 : (fighter.vy < -1.5 ? 1 : (fighter.vy < 3 ? 2 : 3));
        } else {
          frameIndex = Math.min(frameCount - 1, Math.max(0, Math.floor(jumpElapsed / 110)));
        }
      } else {
        const frameDelay = preferredAnimationKey === "guard"
          ? 430
          : preferredAnimationKey === "walk-backward"
            ? 185
            : preferredAnimationKey === "run" || preferredAnimationKey === "run-backward"
              ? 90
              : 145;
        frameIndex = Math.floor(time / frameDelay) % frameCount;
      }
    }

    frameIndex = clamp(frameIndex, 0, frameCount - 1);
    const sourceX = (frameIndex % frameColumns) * frameWidth;
    const sourceY = Math.floor(frameIndex / frameColumns) * frameHeight;
    // Registered transparent assets are cropped to their actual visible pixels.
    // Every Mary pose uses the visible height of her approved guard pose as the
    // canonical reference, then anchors the cropped frame on the same floor line.
    const frameBounds = spriteMeta?.frame_bounds?.[frameIndex] || null;
    const guardMeta = characterAssets.guard?.meta;
    const guardBounds = guardMeta?.frame_bounds?.[0];
    const maryReferenceHeight = guardBounds?.height && guardMeta?.frame_height
      ? 300 * (guardBounds.height / guardMeta.frame_height)
      : null;
    const useTrimmedMaryFrame = Boolean(
      isMary && spriteMeta && frameBounds?.width > 0 && frameBounds?.height > 0
    );
    const sourceRect = useTrimmedMaryFrame
      ? {
          x: sourceX + frameBounds.x,
          y: sourceY + frameBounds.y,
          width: frameBounds.width,
          height: frameBounds.height
        }
      : { x: sourceX, y: sourceY, width: frameWidth, height: frameHeight };
    const isArcadeGuardFrame = useMaryArcadeGuard && !useTrimmedMaryFrame;
    const drawHeight = isArcadeGuardFrame
      ? MARY_ARCADE_CELL_HEIGHT
      : useTrimmedMaryFrame
        ? (maryReferenceHeight || MARY_ARCADE_VISIBLE_HEIGHT * (frameBounds.height / frameHeight))
        : (isMary ? MARY_ARCADE_CELL_HEIGHT : 320);
    const drawWidth = drawHeight * (sourceRect.width / sourceRect.height);
    const drawTop = isArcadeGuardFrame ? -MARY_ARCADE_FOOT_ROW : -drawHeight;
    // Preserve the old jump-width compatibility adjustment only for the
    // legacy bundled sheet; registered images use their measured visible bounds.
    const legacyMaryJumpWidthScale = !spriteMeta && isMary && frameIndex >= 12
      ? [0.736, 0.974, 0.736, 0.736][frameIndex - 12]
      : 1;
    const renderWidth = drawWidth * legacyMaryJumpWidthScale;
    ctx.save();
    applyFighterTransform(ctx, fighter, screenX, footY, bob, time);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      sprite,
      sourceRect.x, sourceRect.y, sourceRect.width, sourceRect.height,
      -renderWidth / 2, drawTop, renderWidth, drawHeight
    );
    ctx.restore();
  } else {
    // Coloured silhouette fallback while the character files are loading.
    ctx.save();
    applyFighterTransform(ctx, fighter, screenX, footY, bob, time);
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

  if (specialActive && !useSpecialSprite && !useLegacySpecialSprite) {
    const batFrame = Math.min(5, Math.floor(specialElapsed / 120));
    drawBaseballBat(ctx, fighter, cameraX, footY, bob, batFrame);
  }

  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,.7)";
  ctx.font = "800 10px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(fighter.name, screenX, FLOOR_Y + 31, 150);
  ctx.restore();
}
export default function FighterPage({ onExit }) {
  const canvasRef = useRef(null);
  const backgroundRef = useRef(null);
  const fighterSpritesRef = useRef({ mary: null, vullo: null, bat: null, batFrames: [], assets: {}, walkForwardFrames: [], runForwardFrames: [], runBackwardFrames: [], jumpFrames: [], punchHighAtlas: null, punchLowAtlas: null, kickHighFrames: [], kickLowFrames: [] });
  const fightersRef = useRef(createFighters());
  const keysRef = useRef(new Set());
  const movementStartedAtRef = useRef(new Map());
  const cameraRef = useRef(0);
  const frameRef = useRef(0);
  const [paused, setPaused] = useState(false);
  const [gameStarted, setGameStarted] = useState(false);
  const [selectedCharacterKey, setSelectedCharacterKey] = useState("mary-holmes");
  const selectedCharacter = getCharacter(selectedCharacterKey);
  const opponentCharacter = getCharacter(getOpponentCharacterKey(selectedCharacterKey));
  const [cameraLabel, setCameraLabel] = useState("INSEGUIMENTO ORIZZONTALE");
  const [healthBars, setHealthBars] = useState({ p1: 100, p2: 100 });
  const [specialReady, setSpecialReady] = useState(true);
  const specialCooldownTimerRef = useRef(null);

  function startJump(fighter) {
    if (paused || fighter.y !== 0 || fighter.vy > 0) return;
    fighter.vy = FIGHTER_JUMP_IMPULSE;
    fighter.jumpStartedAt = performance.now();
  }

  function activateSpecialAttack() {
    if (paused) return;
    const mary = fightersRef.current[0];
    const now = performance.now();
    if (now < mary.specialCooldownUntil) return;
    if (mary.specialStartedAt !== null && now - mary.specialStartedAt < MARY_BAT_DURATION) return;
    if (mary.punchStartedAt !== null && now - mary.punchStartedAt < FIGHTER_PUNCH_DURATION) return;
    if (mary.kickStartedAt !== null && now - mary.kickStartedAt < FIGHTER_KICK_DURATION) return;
    mary.specialStartedAt = now;
    mary.specialHit = false;
    mary.specialImpactAt = 0;
    mary.specialCooldownUntil = now + MARY_BAT_COOLDOWN;
    mary.vx = 0;
    setSpecialReady(false);
    if (specialCooldownTimerRef.current) window.clearTimeout(specialCooldownTimerRef.current);
    specialCooldownTimerRef.current = window.setTimeout(() => setSpecialReady(true), MARY_BAT_COOLDOWN);
  }

  function activatePunchAttack() {
    if (paused) return;
    const player = fightersRef.current[0];
    const now = performance.now();
    if (player.y < -1 || now < player.punchCooldownUntil) return;
    if (player.punchStartedAt !== null && now - player.punchStartedAt < FIGHTER_PUNCH_DURATION) return;
    if (player.kickStartedAt !== null && now - player.kickStartedAt < FIGHTER_KICK_DURATION) return;
    if (player.specialStartedAt !== null && now - player.specialStartedAt < MARY_BAT_DURATION) return;

    // "Avanti" is always the direction toward the current opponent, even
    // after the fighters have crossed and Mary is facing left.
    const forwardKey = player.facing >= 0 ? "d" : "a";
    player.punchType = keysRef.current.has(forwardKey) ? "low" : "high";
    player.punchStartedAt = now;
    player.punchHit = false;
    player.punchImpactAt = 0;
    player.punchCooldownUntil = now + FIGHTER_PUNCH_COOLDOWN;
    player.vx = 0;
    player.isRunning = false;
  }

  function activateKickAttack() {
    if (paused) return;
    const player = fightersRef.current[0];
    const now = performance.now();
    if (player.y < -1 || now < player.kickCooldownUntil) return;
    if (player.kickStartedAt !== null && now - player.kickStartedAt < FIGHTER_KICK_DURATION) return;
    if (player.punchStartedAt !== null && now - player.punchStartedAt < FIGHTER_PUNCH_DURATION) return;
    if (player.specialStartedAt !== null && now - player.specialStartedAt < MARY_BAT_DURATION) return;

    // As with the low punch, direction is evaluated relative to the opponent.
    // Holding backwards while pressing K selects the low kick; otherwise K is high.
    const backwardKey = player.facing >= 0 ? "a" : "d";
    player.kickType = keysRef.current.has(backwardKey) ? "low" : "high";
    player.kickStartedAt = now;
    player.kickHit = false;
    player.kickImpactAt = 0;
    player.kickCooldownUntil = now + FIGHTER_KICK_COOLDOWN;
    player.vx = 0;
    player.isRunning = false;
  }

  useEffect(() => () => {
    if (specialCooldownTimerRef.current) window.clearTimeout(specialCooldownTimerRef.current);
  }, []);

  useEffect(() => {
    const image = new Image();
    image.decoding = "async";
    if ("fetchPriority" in image) image.fetchPriority = "high";
    image.src = import.meta.env.BASE_URL + "fighter/apartment.webp";
    image.onload = () => { backgroundRef.current = image; };
    image.onerror = () => { backgroundRef.current = null; };
    return () => { image.onload = null; image.onerror = null; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadedImages = [];
    let idleHandle = null;
    let idleTimeoutHandle = null;

    const loadSprite = (key, fileName, priority = "auto") => {
      const image = new Image();
      loadedImages.push(image);
      image.decoding = "async";
      if ("fetchPriority" in image) image.fetchPriority = priority;
      image.onload = () => {
        if (!cancelled) fighterSpritesRef.current[key] = image;
      };
      image.onerror = () => {
        if (!cancelled) fighterSpritesRef.current[key] = null;
      };
      image.src = import.meta.env.BASE_URL + "fighter/" + fileName;
      return image;
    };

    const loadFrameSet = (key, filePrefix, extension, priority = "auto") => {
      fighterSpritesRef.current[key] = Array(6).fill(null);
      for (let index = 0; index < 6; index += 1) {
        const image = new Image();
        loadedImages.push(image);
        image.decoding = "async";
        if ("fetchPriority" in image) image.fetchPriority = priority;
        image.onload = () => {
          if (!cancelled) fighterSpritesRef.current[key][index] = image;
        };
        image.onerror = () => {
          if (!cancelled) fighterSpritesRef.current[key][index] = null;
        };
        const frameNumber = String(index + 1).padStart(2, "0");
        image.src = import.meta.env.BASE_URL + "fighter/" + filePrefix + frameNumber + extension;
      }
    };

    // Load only the resources needed to show the arena and start moving first.
    // Remaining poses are fetched at idle priority after the first paint.
    loadSprite("mary", "mary-guard-arcade-256x320.webp", "high");
    loadSprite("walkForwardAtlas", "mary-walk-arcade-256x320.webp", "high");
    loadSprite("vullo", "vullo-fem-boy.png", "high");
    loadFrameSet("batFrames", "mary-baseball-special-", ".png", "high");

    async function loadRegisteredFighterAssets() {
      if (!supabase || cancelled) return;
      const { data, error } = await supabase
        .from("fighter_sprite_assets")
        .select("character_key,animation_key,storage_path,layout,columns,rows,frame_count,frame_width,frame_height,frame_bounds");
      if (error || cancelled) return;

      (data || []).forEach((asset) => {
        const image = new Image();
        loadedImages.push(image);
        image.decoding = "async";
        if ("fetchPriority" in image) image.fetchPriority = "low";
        image.onload = () => {
          if (cancelled) return;
          const byCharacter = fighterSpritesRef.current.assets[asset.character_key] || {};
          fighterSpritesRef.current.assets[asset.character_key] = {
            ...byCharacter,
            [asset.animation_key]: { image, meta: asset }
          };
        };
        image.onerror = () => {
          if (!cancelled) {
            const byCharacter = fighterSpritesRef.current.assets[asset.character_key] || {};
            fighterSpritesRef.current.assets[asset.character_key] = {
              ...byCharacter,
              [asset.animation_key]: null
            };
          }
        };
        const publicUrl = supabase.storage.from(FIGHTER_SPRITE_BUCKET).getPublicUrl(asset.storage_path).data.publicUrl;
        image.src = publicUrl || "";
      });
    }

    const loadDeferredAssets = () => {
      if (cancelled) return;
      loadSprite("bat", "mary-baseball-special-6f.webp", "low");
      loadFrameSet("runForwardFrames", "mary-run-forward-", ".webp", "low");
      loadFrameSet("runBackwardFrames", "mary-run-backward-", ".webp", "low");
      loadFrameSet("jumpFrames", "mary-jump-", ".webp", "low");
      loadSprite("punchHighAtlas", "mary-punch-high-guard-match.webp", "low");
      loadSprite("punchLowAtlas", "mary-punch-low-guard-match.webp", "low");
      loadFrameSet("kickHighFrames", "mary-kick-high-frame-", ".png", "low");
      loadFrameSet("kickLowFrames", "mary-kick-low-frame-", ".svg", "low");
      loadRegisteredFighterAssets();
    };

    if (typeof window.requestIdleCallback === "function") {
      idleHandle = window.requestIdleCallback(loadDeferredAssets, { timeout: 1400 });
    } else {
      idleTimeoutHandle = window.setTimeout(loadDeferredAssets, 420);
    }

    return () => {
      cancelled = true;
      if (idleHandle !== null && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleHandle);
      }
      if (idleTimeoutHandle !== null) window.clearTimeout(idleTimeoutHandle);
      loadedImages.forEach((image) => {
        image.onload = null;
        image.onerror = null;
      });
    };
  }, []);

  useEffect(() => {
    if (!gameStarted) return undefined;
    const isP1Jump = (key) => key === "w" || key === " ";
    const isP2Jump = (key) => key === "arrowup";
    const onKeyDown = (event) => {
      if (event.key === "Escape" && onExit) {
        event.preventDefault();
        onExit();
        return;
      }
      const key = event.key.toLowerCase();
      const controls = ["a", "d", "w", "s", "j", "k", " ", "arrowleft", "arrowright", "arrowup", "arrowdown"];
      if (!controls.includes(key)) return;
      event.preventDefault();
      const isNewPress = !keysRef.current.has(key);
      keysRef.current.add(key);
      if (isNewPress && ["a", "d", "arrowleft", "arrowright"].includes(key)) movementStartedAtRef.current.set(key, performance.now());
      if (isNewPress && !paused) {
        const players = fightersRef.current;
        if (isP1Jump(key)) startJump(players[0]);
        if (isP2Jump(key)) startJump(players[1]);
        if (key === "s") activateSpecialAttack();
        if (key === "j") activatePunchAttack();
        if (key === "k") activateKickAttack();
      }
    };
    const onKeyUp = (event) => {
      const key = event.key.toLowerCase();
      keysRef.current.delete(key);
      movementStartedAtRef.current.delete(key);
      const players = fightersRef.current;
      if ((key === "w" || key === " ") && players[0].vy < FIGHTER_JUMP_CUT_SPEED) {
        players[0].vy = FIGHTER_JUMP_CUT_SPEED;
      }
      if (key === "arrowup" && players[1].vy < FIGHTER_JUMP_CUT_SPEED) {
        players[1].vy = FIGHTER_JUMP_CUT_SPEED;
      }
    };
    const onBlur = () => { keysRef.current.clear(); movementStartedAtRef.current.clear(); };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      keysRef.current.clear();
    };
  }, [paused, onExit, gameStarted]);

  useEffect(() => {
    if (!gameStarted) return undefined;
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
          if (fighter.punchStartedAt !== null && time - fighter.punchStartedAt >= FIGHTER_PUNCH_DURATION) {
            fighter.punchStartedAt = null;
            fighter.punchType = null;
            fighter.punchHit = false;
          }
          if (fighter.kickStartedAt !== null && time - fighter.kickStartedAt >= FIGHTER_KICK_DURATION) {
            fighter.kickStartedAt = null;
            fighter.kickType = null;
            fighter.kickHit = false;
          }
          if (fighter.knockbackUntil > time) {
            fighter.isRunning = false;
            fighter.vx = fighter.knockbackVelocity;
            fighter.x = clamp(fighter.x + fighter.vx * dt, 85, WORLD_WIDTH - 85);
          } else {
            fighter.knockbackUntil = 0;
            fighter.knockbackVelocity = 0;
            const left = index === 0 ? "a" : "arrowleft";
            const right = index === 0 ? "d" : "arrowright";
            const axis = (keysRef.current.has(right) ? 1 : 0) - (keysRef.current.has(left) ? 1 : 0);
            const specialLocked = index === 0 && fighter.specialStartedAt !== null && time - fighter.specialStartedAt < MARY_BAT_DURATION;
            const punchLocked = index === 0 && fighter.punchStartedAt !== null && time - fighter.punchStartedAt < FIGHTER_PUNCH_DURATION;
            const kickLocked = index === 0 && fighter.kickStartedAt !== null && time - fighter.kickStartedAt < FIGHTER_KICK_DURATION;
            const heldDirection = axis < 0 ? left : axis > 0 ? right : null;
            const heldSince = heldDirection ? movementStartedAtRef.current.get(heldDirection) : null;
            const heldDuration = heldSince == null ? 0 : time - heldSince;
            fighter.isRunning = !specialLocked && !punchLocked && !kickLocked && axis !== 0 && heldDuration >= FIGHTER_RUN_HOLD_MS;
            if (heldDirection) {
              const oppositeDirection = heldDirection === left ? right : left;
              if (keysRef.current.has(oppositeDirection)) {
                movementStartedAtRef.current.delete(oppositeDirection);
              }
            }
            const movementSpeed = fighter.isRunning ? FIGHTER_RUN_SPEED : FIGHTER_WALK_SPEED;
            fighter.vx = specialLocked || punchLocked || kickLocked ? 0 : axis * movementSpeed;
            fighter.x = clamp(fighter.x + fighter.vx * dt, 85, WORLD_WIDTH - 85);
          }
          // Apply gravity only in the air. On the floor, keep vy at zero.
          if (fighter.y < 0 || fighter.vy < 0) {
            fighter.y += fighter.vy * dt;
            fighter.vy += FIGHTER_GRAVITY * dt;
            if (fighter.y >= 0) {
              fighter.y = 0;
              fighter.vy = 0;
              fighter.landedAt = time;
            }
          } else {
            fighter.y = 0;
            fighter.vy = 0;
          }
        });

        const mary = fighters[0];
        const vullo = fighters[1];
        if (mary.specialStartedAt !== null) {
          const elapsed = time - mary.specialStartedAt;
          if (!mary.specialHit && elapsed >= 360 && elapsed <= 510) {
            const distanceInFront = (vullo.x - mary.x) * mary.facing;
            const sameHeight = Math.abs(vullo.y - mary.y) <= 55;
            if (vullo.health > 0 && distanceInFront >= 20 && distanceInFront <= 190 && sameHeight) {
              vullo.health = Math.max(0, vullo.health - MARY_BAT_DAMAGE);
              vullo.knockbackVelocity = mary.facing * 15;
              vullo.knockbackUntil = time + 260;
              vullo.vy = -5.8;
              mary.specialHit = true;
              mary.specialImpactAt = time;
              setHealthBars({ p1: mary.health, p2: vullo.health });
            }
          }
          if (elapsed > 520) mary.specialHit = true;
          if (elapsed >= MARY_BAT_DURATION) mary.specialStartedAt = null;
        }

        if (mary.kickStartedAt !== null) {
          const kickElapsed = time - mary.kickStartedAt;
          if (!mary.kickHit && kickElapsed >= 250 && kickElapsed <= 425) {
            const lowKick = mary.kickType === "low";
            const distanceInFront = (vullo.x - mary.x) * mary.facing;
            const verticalReach = lowKick ? 52 : 104;
            const horizontalReach = lowKick ? 170 : 190;
            const sameHeight = Math.abs(vullo.y - mary.y) <= verticalReach;
            if (vullo.health > 0 && distanceInFront >= 18 && distanceInFront <= horizontalReach && sameHeight) {
              const damage = lowKick ? FIGHTER_PUNCH_DAMAGE_LOW : FIGHTER_PUNCH_DAMAGE_HIGH;
              vullo.health = Math.max(0, vullo.health - damage);
              vullo.knockbackVelocity = mary.facing * (lowKick ? 7.2 : 9.5);
              vullo.knockbackUntil = time + 205;
              vullo.vy = lowKick ? -1.5 : -4.8;
              mary.kickHit = true;
              mary.kickImpactAt = time;
              setHealthBars({ p1: mary.health, p2: vullo.health });
            }
          }
          if (kickElapsed > 445) mary.kickHit = true;
          if (kickElapsed >= FIGHTER_KICK_DURATION) {
            mary.kickStartedAt = null;
            mary.kickType = null;
            mary.kickHit = false;
          }
        }

        if (mary.punchStartedAt !== null) {
          const punchElapsed = time - mary.punchStartedAt;
          if (!mary.punchHit && punchElapsed >= 220 && punchElapsed <= 360) {
            const lowPunch = mary.punchType === "low";
            const distanceInFront = (vullo.x - mary.x) * mary.facing;
            const verticalReach = lowPunch ? 36 : 90;
            const horizontalReach = lowPunch ? 145 : 160;
            const sameHeight = Math.abs(vullo.y - mary.y) <= verticalReach;
            if (vullo.health > 0 && distanceInFront >= 18 && distanceInFront <= horizontalReach && sameHeight) {
              const damage = lowPunch ? FIGHTER_PUNCH_DAMAGE_LOW : FIGHTER_PUNCH_DAMAGE_HIGH;
              vullo.health = Math.max(0, vullo.health - damage);
              vullo.knockbackVelocity = mary.facing * (lowPunch ? 6.5 : 8.5);
              vullo.knockbackUntil = time + 190;
              vullo.vy = lowPunch ? -2.6 : -4.1;
              mary.punchHit = true;
              mary.punchImpactAt = time;
              setHealthBars({ p1: mary.health, p2: vullo.health });
            }
          }
          if (punchElapsed > 365) mary.punchHit = true;
          if (punchElapsed >= FIGHTER_PUNCH_DURATION) {
            mary.punchStartedAt = null;
            mary.punchType = null;
            mary.punchHit = false;
          }
        }
      }

      fighters[0].facing = fighters[0].x <= fighters[1].x ? 1 : -1;
      fighters[1].facing = fighters[1].x >= fighters[0].x ? -1 : 1;

      const midpoint = (fighters[0].x + fighters[1].x) / 2;
      const targetCamera = clamp(midpoint - VIEW_WIDTH / 2, 0, WORLD_WIDTH - VIEW_WIDTH);
      cameraRef.current += (targetCamera - cameraRef.current) * (paused ? 0.035 : 0.095) * dt;

      drawApartment(context, backgroundRef.current, cameraRef.current);
      fighters.forEach((fighter) => drawPixelFighter(context, fighter, cameraRef.current, fighters, time, fighterSpritesRef.current));
      const impactAge = time - fighters[0].specialImpactAt;
      if (fighters[0].specialImpactAt > 0 && impactAge >= 0 && impactAge < 230) {
        drawImpactBurst(context, fighters[1].x - cameraRef.current, FLOOR_Y + fighters[1].y - 175, impactAge);
      }
      const punchImpactAge = time - fighters[0].punchImpactAt;
      if (fighters[0].punchImpactAt > 0 && punchImpactAge >= 0 && punchImpactAge < 185) {
        const impactOffset = fighters[0].punchType === "low" ? 112 : 166;
        drawImpactBurst(context, fighters[1].x - cameraRef.current, FLOOR_Y + fighters[1].y - impactOffset, punchImpactAge);
      }
      const kickImpactAge = time - fighters[0].kickImpactAt;
      if (fighters[0].kickImpactAt > 0 && kickImpactAge >= 0 && kickImpactAge < 185) {
        const impactOffset = fighters[0].kickType === "low" ? 104 : 210;
        drawImpactBurst(context, fighters[1].x - cameraRef.current, FLOOR_Y + fighters[1].y - impactOffset, kickImpactAge);
      }
      frameRef.current = time;
      animationFrame = window.requestAnimationFrame(render);
    };

    animationFrame = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(animationFrame);
  }, [paused, gameStarted]);

  function press(key) {
    const normalized = key.toLowerCase();
    if (normalized === "s") {
      activateSpecialAttack();
      return;
    }
    if (normalized === "j") {
      activatePunchAttack();
      return;
    }
    if (normalized === "k") {
      activateKickAttack();
      return;
    }
    const isNewPress = !keysRef.current.has(normalized);
    keysRef.current.add(normalized);
    if (isNewPress && ["a", "d", "arrowleft", "arrowright"].includes(normalized)) movementStartedAtRef.current.set(normalized, performance.now());
    if (isNewPress) {
      if (normalized === "w" || normalized === " ") startJump(fightersRef.current[0]);
      if (normalized === "arrowup") startJump(fightersRef.current[1]);
    }
  }

  function release(key) {
    const normalized = key.toLowerCase();
    keysRef.current.delete(normalized);
    movementStartedAtRef.current.delete(normalized);
    if ((normalized === "w" || normalized === " ") && fightersRef.current[0].vy < FIGHTER_JUMP_CUT_SPEED) {
      fightersRef.current[0].vy = FIGHTER_JUMP_CUT_SPEED;
    }
    if (normalized === "arrowup" && fightersRef.current[1].vy < FIGHTER_JUMP_CUT_SPEED) {
      fightersRef.current[1].vy = FIGHTER_JUMP_CUT_SPEED;
    }
  }

  function resetArena() {
    fightersRef.current = createFighters(selectedCharacterKey);
    cameraRef.current = 0;
    keysRef.current.clear();
    movementStartedAtRef.current.clear();
    if (specialCooldownTimerRef.current) window.clearTimeout(specialCooldownTimerRef.current);
    setHealthBars({ p1: 100, p2: 100 });
    setSpecialReady(true);
    setPaused(false);
  }

  function startMatch() {
    fightersRef.current = createFighters(selectedCharacterKey);
    cameraRef.current = 0;
    keysRef.current.clear();
    movementStartedAtRef.current.clear();
    if (specialCooldownTimerRef.current) window.clearTimeout(specialCooldownTimerRef.current);
    setHealthBars({ p1: 100, p2: 100 });
    setSpecialReady(true);
    setPaused(false);
    setGameStarted(true);
  }

  if (!gameStarted) {
    return (
      <main className={onExit ? "fighter-page fighter-page-immersive fighter-page-select" : "fighter-page fighter-page-select"}>
        <header className="fighter-intro">
          <div className="fighter-title-group">
            <div className="fighter-title-copy">
              <p className="fighter-eyebrow">NUOVA MODALITÀ · ARCADE</p>
              <h1>NostraTopus <span>Fighter</span></h1>
              <p className="fighter-subtitle">Scegli il tuo combattente</p>
            </div>
          </div>
          {onExit ? (
            <button type="button" className="fighter-exit-button" onClick={onExit}>← CIRCOLO</button>
          ) : (
            <div className="fighter-version">SELEZIONE <span>PLAYER 1</span></div>
          )}
        </header>

        <section className="fighter-select-screen" aria-label="Selezione personaggio">
          <div className="fighter-select-heading">
            <p className="fighter-eyebrow">PLAYER 1</p>
            <h2>CHI VUOI PORTARE NELL'ARENA?</h2>
            <p>Scegli il personaggio con cui affrontare il rivale.</p>
          </div>

          <div className="fighter-select-grid">
            {FIGHTER_CHARACTERS.map((character) => {
              const selected = character.key === selectedCharacterKey;
              return (
                <button
                  key={character.key}
                  type="button"
                  className={selected ? "fighter-select-card is-selected" : "fighter-select-card"}
                  aria-pressed={selected}
                  onClick={() => setSelectedCharacterKey(character.key)}
                >
                  <span className="fighter-select-card-status">{selected ? "SELEZIONATO" : "SCEGLI"}</span>
                  <span className="fighter-select-portrait">
                    <img
                      src={import.meta.env.BASE_URL + "fighter/" + character.portrait}
                      alt={character.name}
                      loading="eager"
                      decoding="async"
                    />
                  </span>
                  <span className="fighter-select-card-copy">
                    <strong>{character.name}</strong>
                    <em>{character.title}</em>
                    <span>{character.description}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="fighter-select-footer">
            <div className="fighter-select-versus">
              <span>AVVERSARIO</span>
              <strong>{opponentCharacter.name}</strong>
              <small>L'altro personaggio del roster</small>
            </div>
            <button type="button" className="fighter-select-start" onClick={startMatch}>
              INIZIA INCONTRO <span>→</span>
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className={onExit ? "fighter-page fighter-page-immersive" : "fighter-page"}>
      <header className="fighter-intro">
        <div className="fighter-title-group">
          <div className="fighter-title-copy">
            <p className="fighter-eyebrow">NUOVA MODALITÀ · ARCADE</p>
            <h1>NostraTopus <span>Fighter</span></h1>
            <p className="fighter-subtitle">Arena 01 — L'appartamento del disordine</p>
          </div>
        </div>
        {onExit ? (
          <div className="fighter-immersive-actions">
            <button type="button" className="fighter-top-action" onClick={resetArena} aria-label="Ripristina arena">↺</button>
            <button type="button" className="fighter-top-action" onClick={() => setPaused((value) => !value)} aria-label={paused ? "Riprendi" : "Pausa"}>{paused ? "▶" : "Ⅱ"}</button>
            <button type="button" className="fighter-exit-button" onClick={onExit}>← CIRCOLO</button>
          </div>
        ) : (
          <div className="fighter-version">BUILD 0.1 <span>ARENA TEST</span></div>
        )}
      </header>

      <section className="fighter-stage-frame" aria-label="Arena di combattimento">
        <div className="fighter-hud">
          <div className="fighter-hud-player">
            <div className="fighter-player-name"><span className="fighter-player-tag">P1</span><strong>{selectedCharacter.name}</strong></div>
            <div className="fighter-health-track"><span className="fighter-health-fill fighter-health-p1" style={{ transform: `scaleX(${healthBars.p1 / 100})` }} /></div>
            <div className="fighter-hud-meta"><span>PLAYER 1</span><span>{healthBars.p1}%</span></div>
          </div>
          <div className="fighter-round-info">
            <span>ROUND</span>
            <strong>99</strong>
            <small>1</small>
          </div>
          <div className="fighter-hud-player fighter-hud-player-right">
            <div className="fighter-player-name"><strong>{opponentCharacter.name}</strong><span className="fighter-player-tag">P2</span></div>
            <div className="fighter-health-track"><span className="fighter-health-fill fighter-health-p2" style={{ transform: `scaleX(${healthBars.p2 / 100})` }} /></div>
            <div className="fighter-hud-meta"><span>{healthBars.p2}%</span><span>PLAYER 2</span></div>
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
            <div><strong>PLAYER 1</strong><span><kbd>A</kbd><kbd>D</kbd> Muovi / corri <kbd>W</kbd> Salta <kbd>J</kbd> Pugno · avanti + J = basso <kbd>K</kbd> Calcio · indietro + K = basso <kbd>S</kbd> Mazza</span></div>
            <div><strong>PLAYER 2</strong><span><kbd>←</kbd><kbd>→</kbd> Muovi / corri <kbd>↑</kbd> Salta</span></div>
          </div>
          <p className="fighter-note">J: pugno alto. Tieni premuta la direzione verso l'avversario e premi J per il pugno basso. K: calcio alto. Tieni premuta la direzione all'indietro rispetto all'avversario e premi K per il calcio basso. S: mazza speciale (34 danni, 3 secondi di recupero).</p>
          <p className={`fighter-special-status ${specialReady ? "is-ready" : "is-cooling"}`}>{specialReady ? "MAZZA SPECIALE · PRONTA" : "MAZZA SPECIALE · IN RICARICA"}</p>
        </div>
        <div className="fighter-actions">
          <button type="button" className="fighter-action-secondary" onClick={resetArena}>↺ Ripristina</button>
          <button type="button" className="fighter-action-primary" onClick={() => setPaused((value) => !value)}>{paused ? "▶ Riprendi" : "Ⅱ Pausa"}</button>
        </div>
      </section>

      {onExit && <div className="fighter-orientation-hint">RUOTA IL TELEFONO IN ORIZZONTALE PER GIOCARE</div>}
      <div className="fighter-mobile-controls" aria-label="Comandi touch Player 1">
        <div className="fighter-touch-pad">
          <button type="button" aria-label="Muovi a sinistra" onPointerDown={() => press("a")} onPointerUp={() => release("a")} onPointerLeave={() => release("a")} onPointerCancel={() => release("a")}><svg className="fighter-direction-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5m7-7-7 7 7 7" /></svg></button>
          <button type="button" aria-label="Muovi a destra" onPointerDown={() => press("d")} onPointerUp={() => release("d")} onPointerLeave={() => release("d")} onPointerCancel={() => release("d")}><svg className="fighter-direction-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-7-7 7 7-7 7" /></svg></button>
        </div>
        <div className="fighter-mobile-action-buttons">
          <button type="button" className="fighter-touch-jump" aria-label="Salta" onPointerDown={() => press("w")} onPointerUp={() => release("w")} onPointerLeave={() => release("w")} onPointerCancel={() => release("w")}>SALTA</button>
          <button type="button" className="fighter-touch-punch" aria-label="Pugno" onPointerDown={() => press("j")} onPointerUp={() => release("j")} onPointerLeave={() => release("j")} onPointerCancel={() => release("j")}>PUGNO</button>
          <button type="button" className="fighter-touch-kick" aria-label="Calcio: tieni premuta la direzione all'indietro per il calcio basso" onPointerDown={() => press("k")} onPointerUp={() => release("k")} onPointerLeave={() => release("k")} onPointerCancel={() => release("k")}>CALCIO</button>
          <button type="button" className="fighter-touch-special" aria-label="Mossa speciale con mazza da baseball" onPointerDown={() => press("s")} onPointerUp={() => release("s")} onPointerLeave={() => release("s")} onPointerCancel={() => release("s")}>MAZZA</button>
        </div>
      </div>
    </main>
  );
}
