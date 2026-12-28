import { createClient } from "@supabase/supabase-js";
import { configureClientTrafficCounter, createTrafficCountingFetch, installTrafficWebSocketCounter } from "./clientTrafficCounter";
import { createEgressGatewayFetch } from "./egressGatewayFetch";
import { createRequestCoalescer } from "./requestCoalescer";

// The publishable key is public by design; row access remains protected by RLS.
// Keep VITE_SUPABASE_URL set to the canonical Supabase origin because private
// signed Storage URLs are minted against that origin.
// The app talks directly to Supabase; the traffic counter runs locally in the client
// and writes aggregated totals into the existing database.
installTrafficWebSocketCounter();

const supabaseOrigin = import.meta.env.VITE_SUPABASE_URL || "https://fwnayovvcdqrxtlkpevf.supabase.co";
const configuredGatewayUrl = String(import.meta.env.VITE_SUPABASE_EGRESS_GATEWAY_URL || "").trim();
export const supabaseEgressGatewayUrl = configuredGatewayUrl ||
  (import.meta.env.PROD ? "https://nostratopus-egress-monitor.ferdinandofiorentino93.workers.dev" : "");
// Keep the SDK base URL pointed at Supabase. Only its API fetch transport is
// routed through Cloudflare, so Storage signed URLs still resolve to Supabase.
// This remains fail-open for gateway network errors and never retries a write
// after Supabase has accepted it.
const apiUrl = supabaseOrigin;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_f6C3gJADK09aDHR5kauSsQ_AYGTKHLY";

export const supabasePublishableKey = publishableKey;
export const isSupabaseConfigured = Boolean(apiUrl && publishableKey);
const egressGatewayFetch = supabaseEgressGatewayUrl
  ? createEgressGatewayFetch(fetch, supabaseOrigin, supabaseEgressGatewayUrl)
  : fetch;
export const supabaseTrafficFetch = createTrafficCountingFetch(egressGatewayFetch);
// Collapse only identical in-flight REST reads, with the auth headers included
// in the key. Writes and function calls always retain their own request.
const supabaseRequestFetch = createRequestCoalescer(supabaseTrafficFetch);
export const supabase = isSupabaseConfigured
  ? createClient(apiUrl, publishableKey, {
      global: {
        fetch: supabaseRequestFetch,
        headers: {
          "X-NostraTopus-Client": "web"
        }
      }
    })
  : null;


// The counter is local to this app and writes small cumulative batches to the
// existing Supabase database. Its own telemetry requests are excluded.
configureClientTrafficCounter(supabase);
