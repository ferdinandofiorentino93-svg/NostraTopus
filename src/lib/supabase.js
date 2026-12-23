import { createClient } from "@supabase/supabase-js";

// La publishable key è pensata per il client pubblico; l'accesso ai dati è protetto da RLS.
const directUrl = import.meta.env.VITE_SUPABASE_URL || "https://fwnayovvcdqrxtlkpevf.supabase.co";
export const supabaseEgressGatewayUrl = String(import.meta.env.VITE_SUPABASE_EGRESS_GATEWAY_URL || "").trim().replace(/\/+$/, "");
export const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_f6C3gJADK09aDHR5kauSsQ_AYGTKHLY";

// Il gateway è opzionale negli ambienti locali; in produzione instrada l'API
// Supabase attraverso il contatore senza cambiare la publishable key.
const url = supabaseEgressGatewayUrl || directUrl;

export const isSupabaseConfigured = Boolean(url && supabasePublishableKey);
export const supabase = isSupabaseConfigured ? createClient(url, supabasePublishableKey) : null;
