-- These private operational tables are accessed only by trusted server-side code.
-- Direct Data API access by anon/authenticated is intentionally denied.
REVOKE ALL PRIVILEGES ON TABLE
  private.nostratopus_gift_campaigns,
  private.nostratopus_gift_campaign_recipients,
  private.nostratopus_encrypted_card_pack_downloads,
  private.enemy_bot_action_runs
FROM PUBLIC, anon, authenticated;

-- Enable RLS without client policies: no direct client access is intended.
-- Trusted SECURITY DEFINER routines run as postgres; the Edge Functions that
-- use service_role retain their existing table grants and BYPASSRLS capability.
ALTER TABLE private.nostratopus_gift_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.nostratopus_gift_campaign_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.nostratopus_encrypted_card_pack_downloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.enemy_bot_action_runs ENABLE ROW LEVEL SECURITY;
