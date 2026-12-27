# Sergente Sbu and Tenente Gba — implementation status

The enemy bots operate as separate virtual profiles, never as Auth users or ordinary player accounts. The production bot framework is enabled.

## Operational behavior configured

- **Challenge engine:** existing 90-second, 100-question Trivia mode. The bots do not pretend to play UNO, Tokyo, Risk or Poker; the supported bot challenge integration is the quiz engine.
- **Cycle:** one challenge from each active bot every 72 hours, with a 72-hour deadline.
- **Targeting:** Sergente Sbu chooses randomly; Tenente Gba chooses the highest-ranked eligible player. Both share target history and do not select anyone challenged in the preceding 7 days.
- **Difficulty:** weighted score target ranges based on recent player scores: Facile 8–14 (45%), Medio 15–23 (40%), Alto 24–34 (15%).
- **Resolution:** a player must strictly exceed the bot snapshot; a player win reduces the bot by 50 points, a bot win adds 150. A no-show at expiry loses up to 50 leaderboard points and awards the bot 150. Bot points never fall below zero.
- **Sabotage:** at most one action per bot every 24 hours, with a shared 48-hour successful-hit cooldown per player across the two bots. Existing shields and Non è dignitoso are respected.
- **Tools:** the bot inventory and automatic strategy support Macumba, Stalking, Smarmellata, Sbugbata Finale, Sbugbata Tecnofolle, Trollata, Cacca ad orologeria and Scaccolata. Sbu selects eligible tools unpredictably; Gba prioritizes tactical effects.
- **Trollata reward:** for each 3 Aura lost or spent from the victim's wallet during the 24-hour effect, the bot earns 1 Aura point. Fractions accumulate across wallet debits.
- **Cacca activation and notification:** the 60-minute timer starts at the exact successful activation timestamp, for both player and bot activations. The victim is notified only after the active effect is recorded; blocked attempts do not send a Cacca activation notification. The first pack opened within that window gets a 70% Indegna roll on each card draw. The bot earns 10 Aura points for every Indegna card actually drawn; multiple Indegne in one pack are counted individually.
- **Scaccolata:** for 24 hours the victim can burn only Dignitosa and Non Dignitosa cards.
- **Shields:** each successful use of Trollata, Cacca ad orologeria or Scaccolata gives the victim a 72-hour shield against the same tool. Pioggia di tunori can invalidate these shields, as it does the other Strumentopoli shields.
- **Inventory:** each active bot has at least one copy of every one of the eight supported tools, including the three Strumentopoli. Successful activations consume one item; weekly refill adds one item of each supported type up to a cap of three.
- **Scheduling:** the active private pg_cron job runs maintenance every 15 minutes. Expiry, refill, challenge-cycle and sabotage functions enforce their own idempotent time windows.
- **Protection:** a match started before its challenge deadline is allowed to finish its 90-second run. Expiry maintenance closes a timed-out run and resolves its recorded score rather than prematurely treating an in-progress match as a no-show.

## Website integration

- The public leaderboard displays active enemy bots without inserting them into human profiles or wallet selection lists.
- The Challenge page shows bot challenge notifications, target score, difficulty, expiry and result.
- Players can accept a challenge and play it through the existing Trivia mode.
- Finishing a linked match resolves the enemy-bot challenge and refreshes the player's wallet and challenge list.
- Challenge details are returned only to the authenticated target via a security-definer RPC.

## Launch safeguards

- `private.enemy_bot_settings.enabled` is enabled in production.
- The maintenance cron job `nostratopus-enemy-bot-maintenance` is active on a 15-minute cadence.
- The configured challenge immunity is seven days; the successful sabotage cooldown per target is 48 hours.

## Verification notes

- Production migrations for bot inventory support and the Strumentopoli rewards were applied.
- Verified that both active bot profiles have all eight supported inventory rows; the new tools start with one copy each.
- Transactional rollback tests verified the bot Trollata +1/3 Aura calculation, +10 Aura for each Cacca Indegna, and bot Scaccolata activation. Separate bot and player rollback tests confirm that Cacca sends no activation notification when blocked, sends exactly one after successful activation, and expires exactly 60 minutes from that activation. The rollback tests leave live wallets, collections, bot scores and action history unchanged.
- Verified that the sabotage cycle, its three new tool dispatches, and the weekly inventory refill contain the new codes.
