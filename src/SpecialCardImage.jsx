import "./special-card-image.css";

export default function SpecialCardImage({
  frontUrl,
  backUrl,
  flipped = false,
  alt = "Carta Special",
  onFrontError,
  onBackError,
  className = ""
}) {
  const showBack = Boolean(flipped && backUrl);
  return (
    <div className={("nt-special-card-image " + className).trim()} aria-label={alt}>
      <div className={"nt-special-card-image-inner" + (showBack ? " is-flipped" : "")}>
        <div className="nt-special-card-image-face nt-special-card-image-front">
          {frontUrl
            ? <img src={frontUrl} alt={alt + " · fronte"} decoding="async" onError={onFrontError} />
            : <span>Fronte non disponibile</span>}
        </div>
        <div className="nt-special-card-image-face nt-special-card-image-back">
          {backUrl
            ? <img src={backUrl} alt={alt + " · retro"} decoding="async" onError={onBackError} />
            : <span>Retro in caricamento…</span>}
        </div>
      </div>
    </div>
  );
}
