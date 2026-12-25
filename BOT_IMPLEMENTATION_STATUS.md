# Sergente Sbu and Tenente Gba — implementation status

The enemy-bot feature is being completed as an additive production release. The bots remain separate virtual profiles, never Auth users or ordinary player accounts.

## Operational behavior configured

- **Challenge engine:** existing 90-second, 100-question Trivia mode. The bots do not pretend to play UNO, Tokyo, Risk or Poker; the first supported bot challenge integration is the quiz engine.
- **Cycle:** one challenge from each active bot every 72 hours, with a 72-hour deadline.
- **Targeting:** Sergente Sbu chooses randomly; Tenente Gba chooses the highest-ranked eligible player. Both share target history and do not select anyone challenged in the preceding 7 days.
- **Difficulty:** weighted score target ranges based on recent player scores: Facile 8–14 (45%), Medio 15–23 (40%), Alto 24–34 (15%).
- **Resolution:** a player must strictly exceed the bot snapshot; a player win reduces the bot by 50 points, a bot win adds 150. A no-show at expiry loses up to 50 leaderboard points and awards the bot 150. Bot points never fall below zero.
- **Sabotage:** at most one action per bot every 24 hours, with a shared 48-hour successful-hit cooldown per player across the two bots. Existing protection rules remain respected.
- **Personality:** Sbu picks eligible tools unpredictably; Gba prioritizes tactical effects. Supported tools: Macumba, Stalking, Smarmellata, Sbugbata Finale and Sbugbata Tecnofolle.
- **Inventory:** initial stock is provisioned per bot. Successful activations consume one item; a weekly refill adds one item of each supported type up to a cap of three.
- **Scheduling:** one private pg_cron job runs maintenance every 15 minutes. Expiry, refill, challenge-cycle and sabotage functions enforce their own idempotent time windows.
- **Protection:** a match started before its challenge deadline is allowed to finish its 90-second run. Expiry maintenance closes a timed-out run and resolves its recorded score rather than prematurely treating an in-progress match as a no-show.

## Website integration

- The public leaderboard displays active enemy bots without inserting them into human profiles or wallet selection lists.
- The Challenge page shows bot challenge notifications, target score, difficulty, expiry and result.
- Players can accept a challenge and play it through the existing Trivia mode.
- Finishing a linked match resolves the enemy-bot challenge and refreshes the player's wallet and challenge list.
- Challenge details are returned only to the authenticated target via a security-definer RPC.

## Launch safeguards

- The bot setting private.enemy_bot_settings.enabled is a separate activation switch. The release migration creates the schema, score profiles, scheduler and client integration; the switch is enabled only after the client is deployed.
- The 7-day challenge immunity is configured as the operating default.
- No additional unpublished preload behavior has been invented.

## Verification notes

Update this file after the release PR has passed build/tests, the production migration is applied, the website deployment is complete and the live setting/scheduler/inventory/challenge rows have been verified.
