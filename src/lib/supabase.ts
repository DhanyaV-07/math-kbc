import { createClient, SupabaseClient } from "@supabase/supabase-js";

const FALLBACK_URL = "https://jdkqxkvqyedxqbhumqyk.supabase.co";
const FALLBACK_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impka3F4a3ZxeWVkeHFiaHVtcXlrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczMDYwMTQsImV4cCI6MjExMjg4MjAxNH0.D4_9LySnKIbpDWnTlIZS2pdh26yp4_j8HZqetgry9Lw";

function pickValidUrl(): string {
  const candidates = [
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_URL,
  ];
  for (const val of candidates) {
    const clean = (val ?? "").trim().replace(/^["']|["']$/g, "").replace(/\/+$/, "");
    if (clean.startsWith("https://") || clean.startsWith("http://")) {
      return clean;
    }
  }
  return FALLBACK_URL;
}

function pickKey(candidates: Array<string | undefined>, fallback: string): string {
  for (const val of candidates) {
    const clean = (val ?? "").trim().replace(/^["']|["']$/g, "");
    if (clean && clean !== "undefined" && clean !== "null") {
      return clean;
    }
  }
  return fallback;
}

export function createBrowserSupabaseClient(): SupabaseClient {
  const url = pickValidUrl();
  const anonKey = pickKey(
    [
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      process.env.SUPABASE_ANON_KEY,
    ],
    FALLBACK_KEY
  );

  return createClient(url, anonKey, {
    realtime: {
      params: {
        eventsPerSecond: 20,
      },
    },
  });
}

export const supabase: SupabaseClient = createBrowserSupabaseClient();

export function getSupabaseAdmin(): SupabaseClient {
  const url = pickValidUrl();
  const anonKey = pickKey(
    [
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      process.env.SUPABASE_ANON_KEY,
    ],
    FALLBACK_KEY
  );
  const serviceKey = pickKey(
    [process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.SUPABASE_SECRET_KEY],
    anonKey
  );

  return createClient(url, serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}