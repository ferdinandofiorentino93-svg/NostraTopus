# NostraTopus Arcade — Preview

Branch: `preview/arcade-comic-redesign`

This change adds a modular SVG asset library written as Git Blob objects through the Git database API. It contains independent cabinet, deck, button, panel and navigation artwork plus sprite sheets for repeated controls.

The SVGs are vector reconstructions inspired by the provided arcade reference, not pixel-exact extractions of the flattened raster. All labels, statistics, user data and click handlers remain React/HTML.

Enable the new visual skin with `?arcadePreview=1`. Asset URLs use Vite's `BASE_URL` to respect the configured project subpath.

See `public/assets/arcade/manifest.json` for dimensions, source classification, layer order, transparency and sprite contents.
