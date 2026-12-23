import { createClient } from "@supabase/supabase-js";

// The publishable key is public by design; row access remains protected by RLS.
// Keep VITE_SUPABASE_URL set to the canonical Supabase origin because private
// signed Storage URLs are minted against that origin. The optional gateway URL
// is used by supabase-js for REST, Auth, Storage metadata, Functions and Realtime.
const supabaseOrigin = import.meta.env.VITE_SUPABASE_URL || "https://fwnayovvcdqrxtlkpevf.supabase.co";
export const supabaseEgressGatewayUrl =
  import.meta.env.VITE_SUPABASE_EGRESS_GATEWAY_URL ||
  import.meta.env.VITE_SUPABASE_API_URL ||
  "";
const apiUrl = supabaseEgressGatewayUrl || supabaseOrigin;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_f6C3gJADK09aDHR5kauSsQ_AYGTKHLY";

export const supabasePublishableKey = publishableKey;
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
