import { createClient } from "@supabase/supabase-js";
import { configureClientTrafficCounter, createTrafficCountingFetch } from "./clientTrafficCounter";

// The publishable key is public by design; row access remains protected by RLS.
// Keep VITE_SUPABASE_URL set to the canonical Supabase origin because private
// signed Storage URLs are minted against that origin.
// Temporarily bypass the Egress gateway until its Cloudflare deployment is
// repaired and verified. This keeps Auth and all Supabase API calls reachable.
const supabaseOrigin = import.meta.env.VITE_SUPABASE_URL || "https://fwnayovvcdqrxtlkpevf.supabase.co";
export const supabaseEgressGatewayUrl = "";
const apiUrl = supabaseOrigin;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_f6C3gJADK09aDHR5kauSsQ_AYGTKHLY";

export const supabasePublishableKey = publishableKey;
export const isSupabaseConfigured = Boolean(apiUrl && publishableKey);
export const supabase = isSupabaseConfigured
  ? createClient(apiUrl, publishableKey, {
      global: {
        fetch: createTrafficCountingFetch(fetch),
        headers: {
          "X-NostraTopus-Client": "web"
        }
      }
    })
  : null;


// The counter is local to this app and writes small cumulative batches to the
// existing Supabase database. Its own telemetry requests are excluded.
configureClientTrafficCounter(supabase);
