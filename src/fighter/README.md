# NostraTopus Fighter

The first arena prototype lives in this folder and is intentionally isolated from the existing game modes.

## Current prototype

- Side-view 2D arena with a fixed vertical camera and horizontal follow.
- Apartment background stored at `public/fighter/apartment.webp`.
- Placeholder fighters drawn by the Canvas renderer.
- Keyboard controls: Player 1 uses A/D + W; Player 2 uses arrow keys.
- Touch controls are available for Player 1 on narrow screens.

## Local development

Run the app with `npm install` and `npm run dev`, then open NostraTopus and select **Picchiaduro**.

The dedicated `fighter-build.yml` workflow checks that the Vite production build succeeds. It does not publish the site.
