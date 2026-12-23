import { createClient } from "@supabase/supabase-js";

// The publishable key is public by design; row access remains protected by RLS.
// VITE_SUPABASE_URL must remain the canonical Supabase origin because private
// signed Storage URLs are minted against that origin.
// VITE_SUPABASE_API_URL optionally points to the NostraTopus Egress Gateway.
const supabaseOrigin = import.meta.env.VITE_SUPABASE_URL || "https://fwnayovvcdqrxtlkpevf.supabase.co";
const apiUrl = import.meta.env.VITE_SUPABASE_API_URL || supabaseOrigin;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_f6C3gJADK09aDHR5kauSsQ_AYGTKHLY";

export const supabasePublishableKey = publishableKey;
export const supabaseEgressGatewayUrl =
  import.meta.env.VITE_EGRESS_MONITOR_URL ||
  import.meta.env.VITE_SUPABASE_API_URL ||
  "";

export const isSupabaseConfigured = Boolean(apiUrl && publishableKey);
export const supabase = isSupabaseConfigured
  ? createClient(apiUrl, publishableKey, {
      global: {
        headers: {
          "X-NostraTopus-Client": "web"
        }
      }
    })
  : null;
