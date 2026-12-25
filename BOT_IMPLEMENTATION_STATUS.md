# Sergente Sbu and Tenente Gba — implementation status

This branch contains a staged backend foundation and leaderboard presentation for the two virtual enemy bots.

## Implemented in this branch

- Dedicated virtual bot profiles, separate from Auth users and human profiles.
- Server-only point ledger with idempotency keys and zero-floor destruction behavior.
- Initial-score initializer: each bot receives half of the highest real-player leaderboard score (rounded up).
- Settings for a 72-hour challenge cycle and 72-hour deadline. The 7-day per-player challenge immunity remains a proposed default and must be confirmed before activation.
- Challenge target selection: Sergente Sbu selects randomly; Tenente Gba selects strategically from the top of the leaderboard. Both share target history, so a player selected by one is excluded for the other.
- Challenge settlement function: bot wins +150, bot losses -50, non-participation after expiry user -50 and bot +150.
- Shared 48-hour cooldown for successful bot sabotages.
- Server-side actions for Macumba, Sbugbata Finale, Sbugbata Tecnofolle, Smarmellata and Stalking, with existing shield checks and point-award rules.
- Macumba quiz-point transfer to the virtual bot; Sbugbata transfer of removed points; +30 for successful non-transfer sabotages.
- Existing leaderboard UI can display active virtual profiles without inserting bot records into the human leaderboard or user-selection lists.

## Deliberately not activated

- `private.enemy_bot_settings.enabled` defaults to `false`.
- The initializer is not called by the migration.
- No bot profile rows are preloaded.
- No cron job or scheduled workflow is installed.
- No live Supabase migration has been applied.

This keeps the bots out of the live ranking until the remaining launch instruction is supplied.

## Required before end-to-end activation

1. Configure score ranges and difficulty distributions for each challenge game.
2. Connect each supported game to the challenge start/finish/resolution flow. The current challenge storage and settlement functions are a backend foundation, not a finished playable adapter for every game.
3. Complete the bot decision loop and inventory provisioning/cost rules for autonomous sabotage cadence.
4. Add the final launch/preload behavior after the owner supplies the withheld instruction.
5. Apply and verify the SQL migration in a non-production Supabase environment, then inspect RLS/function privileges and run integration tests.

## Verification

The GitHub Actions Vite build and existing JavaScript test suite are run separately from SQL validation. The migration has not been applied to a database or executed against a local PostgreSQL instance; treat it as pending SQL review and integration testing.
