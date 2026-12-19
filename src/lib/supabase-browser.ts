'use client';

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface SupabasePublicConfig {
  url: string;
  key: string;
}

let config: SupabasePublicConfig | null = null;
let client: SupabaseClient | null = null;

/**
 * The public address and publishable key come from the server at request time (teacher layout),
 * so the cabinet works even when the NEXT_PUBLIC_ copies were not present at build time.
 */
export function configureSupabase(next: SupabasePublicConfig | null) {
  if (next?.url === config?.url && next?.key === config?.key) return;
  config = next;
  client = null;
}

/** Supabase Auth in the browser (teacher sign-in only). The session lives in cookies the server reads. */
export function supabaseBrowser(): SupabaseClient | null {
  const url = config?.url || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = config?.key || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  client ??= createBrowserClient(url, key);
  return client;
}
