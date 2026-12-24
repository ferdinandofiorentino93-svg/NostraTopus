import { useCallback, useEffect, useRef, useState } from "react";

const WALK_ASSET = import.meta.env.BASE_URL + "general-walk.webm";
const TITLE_ASSET = import.meta.env.BASE_URL + "general-title.webm";
const FOOTSTEP_TIMES = [0.42, 1.20, 1.98, 2.76, 3.54, 4.32, 5.10, 5.88, 6.66];

function makeNoiseBuffer(context, duration) {
  const frameCount = Math.max(1, Math.floor(context.sampleRate * duration));
  const buffer = context.createBuffer(1, frameCount, context.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let index = 0; index < frameCount; index += 1) {
    const fade = 1 - index / frameCount;
    channel[index] = (Math.random() * 2 - 1) * fade;
  }
  return buffer;
}

function playFootstep(context, when, pan = 0) {
  const output = context.createGain();
  output.gain.setValueAtTime(0.82, when);
  const panner = typeof context.createStereoPanner === "function"
    ? context.createStereoPanner()
    : null;
  if (panner) {
    panner.pan.setValueAtTime(pan, when);
    output.connect(panner);
    panner.connect(context.destination);
  } else {
    output.connect(context.destination);
  }

  const body = context.createOscillator();
  const bodyGain = context.createGain();
  body.type = "sine";
  body.frequency.setValueAtTime(112, when);
  body.frequency.exponentialRampToValueAtTime(51, when + 0.17);
  bodyGain.gain.setValueAtTime(0.0001, when);
  bodyGain.gain.exponentialRampToValueAtTime(0.34, when + 0.012);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.22);
  body.connect(bodyGain);
  bodyGain.connect(output);
  body.start(when);
  body.stop(when + 0.24);

  const grit = context.createBufferSource();
  const gritFilter = context.createBiquadFilter();
  const gritGain = context.createGain();
  grit.buffer = makeNoiseBuffer(context, 0.19);
  gritFilter.type = "lowpass";
  gritFilter.frequency.setValueAtTime(820, when);
  gritFilter.frequency.exponentialRampToValueAtTime(250, when + 0.16);
  gritGain.gain.setValueAtTime(0.0001, when);
  gritGain.gain.exponentialRampToValueAtTime(0.16, when + 0.008);
  gritGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.18);
  grit.connect(gritFilter);
  gritFilter.connect(gritGain);
  gritGain.connect(output);
  grit.start(when);
  grit.stop(when + 0.2);

  window.setTimeout(() => {
    try { output.disconnect(); } catch {}
  }, Math.max(350, (when - context.currentTime + 0.35) * 1000));
}

function playCinematicImpact(context) {
  if (!context || context.state !== "running") return;
  const when = context.currentTime + 0.035;
  const output = context.createGain();
  output.gain.setValueAtTime(0.0001, when);
  output.gain.exponentialRampToValueAtTime(0.92, when + 0.025);
  output.gain.exponentialRampToValueAtTime(0.0001, when + 0.95);
  output.connect(context.destination);

  const sub = context.createOscillator();
  const subGain = context.createGain();
  sub.type = "sine";
  sub.frequency.setValueAtTime(72, when);
  sub.frequency.exponentialRampToValueAtTime(27, when + 0.72);
  subGain.gain.setValueAtTime(0.0001, when);
  subGain.gain.exponentialRampToValueAtTime(0.62, when + 0.018);
  subGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.78);
  sub.connect(subGain);
  subGain.connect(output);
  sub.start(when);
  sub.stop(when + 0.82);

  const impactNoise = context.createBufferSource();
  const impactFilter = context.createBiquadFilter();
  const noiseGain = context.createGain();
  impactNoise.buffer = makeNoiseBuffer(context, 0.68);
  impactFilter.type = "lowpass";
  impactFilter.frequency.setValueAtTime(520, when);
  impactFilter.frequency.exponentialRampToValueAtTime(105, when + 0.62);
  noiseGain.gain.setValueAtTime(0.0001, when);
  noiseGain.gain.exponentialRampToValueAtTime(0.46, when + 0.012);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.66);
  impactNoise.connect(impactFilter);
  impactFilter.connect(noiseGain);
  noiseGain.connect(output);
  impactNoise.start(when);
  impactNoise.stop(when + 0.7);
}

export default function GeneralTeaser({ onClose, preview = false }) {
  const [phase, setPhase] = useState("walk");
  const [titleVisible, setTitleVisible] = useState(false);
  const [titleHolding, setTitleHolding] = useState(false);
  const [needsStart, setNeedsStart] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [audioUnavailable, setAudioUnavailable] = useState(false);
  const [videoUnavailable, setVideoUnavailable] = useState(false);
  const walkVideoRef = useRef(null);
  const titleVideoRef = useRef(null);
  const audioContextRef = useRef(null);
  const audioEnabledRef = useRef(false);
  const phaseRef = useRef("walk");
  const impactPlayedRef = useRef(false);

  phaseRef.current = phase;

  const startAudio = useCallback(async () => {
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextConstructor) {
      setAudioUnavailable(true);
      return;
    }

    try {
      let context = audioContextRef.current;
      if (!context || context.state === "closed") {
        context = new AudioContextConstructor();
        audioContextRef.current = context;
      }
      await context.resume();
      audioEnabledRef.current = true;
      setAudioEnabled(true);

      if (phaseRef.current === "walk") {
        const elapsed = walkVideoRef.current?.currentTime || 0;
        FOOTSTEP_TIMES.forEach((stepTime, index) => {
          if (stepTime >= elapsed - 0.02) {
            const when = context.currentTime + Math.max(0.02, stepTime - elapsed);
            playFootstep(context, when, index % 2 === 0 ? -0.22 : 0.22);
          }
        });
      } else if (phaseRef.current === "title" && !impactPlayedRef.current) {
        playCinematicImpact(context);
        impactPlayedRef.current = true;
      }
    } catch (error) {
      console.warn("Audio del teaser non disponibile:", error);
      setAudioUnavailable(true);
    }
  }, []);

  const startPlayback = useCallback(() => {
    setNeedsStart(false);
    void startAudio();
    const video = walkVideoRef.current;
    if (video) {
      video.muted = true;
      video.play().catch(() => setVideoUnavailable(true));
    }
  }, [startAudio]);

  const handleWalkEnded = useCallback(() => {
    if (phaseRef.current !== "walk") return;
    if (audioEnabledRef.current && !impactPlayedRef.current) {
      playCinematicImpact(audioContextRef.current);
      impactPlayedRef.current = true;
    }
    setPhase("title");
  }, []);

  const handleClose = useCallback(() => {
    if (typeof onClose === "function") onClose();
  }, [onClose]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event) => {
      if (event.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      const context = audioContextRef.current;
      if (context && context.state !== "closed") {
        context.close().catch(() => {});
      }
    };
  }, [handleClose]);

  useEffect(() => {
    const video = walkVideoRef.current;
    if (!video) return;
    video.muted = true;
    video.play()
      .then(() => setNeedsStart(false))
      .catch(() => setNeedsStart(true));
  }, []);

  useEffect(() => {
    if (phase !== "title") return undefined;
    const revealTimer = window.setTimeout(() => setTitleVisible(true), 520);
    const video = titleVideoRef.current;
    if (video) {
      video.currentTime = 0;
      video.muted = true;
      video.play().catch(() => setVideoUnavailable(true));
    }
    return () => window.clearTimeout(revealTimer);
  }, [phase]);

  return (
    <div className="nt-general-teaser" role="dialog" aria-modal="true" aria-label="The General is Coming">
      <button type="button" className="nt-general-teaser-close" onClick={handleClose} aria-label="Chiudi il teaser">×</button>
      {preview && <span className="nt-general-teaser-preview-label">ANTEPRIMA ADMIN</span>}

      {phase === "walk" && (
        <div className="nt-general-teaser-walk-stage">
          <video
            ref={walkVideoRef}
            className="nt-general-teaser-walk-video"
            src={WALK_ASSET}
            autoPlay
            muted
            playsInline
            preload="auto"
            onEnded={handleWalkEnded}
            onError={() => setVideoUnavailable(true)}
            aria-label="Il Generale cammina verso la telecamera"
          />
          <div className="nt-general-teaser-bottom-controls">
            {needsStart && (
              <button type="button" className="nt-general-teaser-action" onClick={startPlayback}>AVVIA IL TEASER</button>
            )}
            {!needsStart && !audioEnabled && !audioUnavailable && (
              <button type="button" className="nt-general-teaser-audio" onClick={() => void startAudio()}>
                <span aria-hidden="true">♫</span> ATTIVA AUDIO
              </button>
            )}
            {audioUnavailable && <span className="nt-general-teaser-muted-note">Audio non disponibile su questo browser</span>}
          </div>
        </div>
      )}

      {phase === "title" && (
        <div className="nt-general-teaser-title-stage">
          <video
            ref={titleVideoRef}
            className="nt-general-teaser-title-video"
            src={TITLE_ASSET}
            autoPlay
            muted
            playsInline
            preload="auto"
            onEnded={() => setTitleHolding(true)}
            onError={() => setVideoUnavailable(true)}
            aria-label="Luce dall'alto su sfondo nero"
          />
          <div className={`nt-general-teaser-title-copy ${titleVisible ? "is-visible" : ""}`} aria-live="polite">
            <span className="nt-general-teaser-title-top">THE GENERAL</span>
            <span className="nt-general-teaser-title-bottom">
              <small>IS</small>
              <strong>COMING</strong>
            </span>
          </div>
          {titleHolding && (
            <div className="nt-general-teaser-continue-wrap">
              <button type="button" className="nt-general-teaser-action" onClick={handleClose}>ENTRA IN NOSTRATOPUS</button>
            </div>
          )}
          {!audioEnabled && !impactPlayedRef.current && !audioUnavailable && (
            <button type="button" className="nt-general-teaser-audio nt-general-teaser-audio-title" onClick={() => void startAudio()}>
              <span aria-hidden="true">♫</span> ATTIVA AUDIO
            </button>
          )}
        </div>
      )}

      {videoUnavailable && (
        <div className="nt-general-teaser-error" role="status">
          Il video non è disponibile. Puoi entrare normalmente in NostraTopus.
          <button type="button" className="nt-general-teaser-action" onClick={handleClose}>CONTINUA</button>
        </div>
      )}
    </div>
  );
}
