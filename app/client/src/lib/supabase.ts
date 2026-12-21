import { createClient, type Session } from "@supabase/supabase-js";
import { supabaseAuthStorage } from "./browserStorage";

declare global {
  interface Window {
    __CEKI_RUNTIME_CONFIG__?: {
      supabaseUrl?: string;
      supabasePublishableKey?: string;
      devEmailAuth?: boolean;
      firebase?: {
        apiKey: string;
        authDomain?: string;
        projectId: string;
        messagingSenderId: string;
        appId: string;
        vapidKey: string;
      } | null;
    };
  }
}

const runtimeConfig = typeof window === "undefined" ? undefined : window.__CEKI_RUNTIME_CONFIG__;
const url = runtimeConfig?.supabaseUrl?.trim() || import.meta.env.VITE_SUPABASE_URL?.trim();
const publishableKey = runtimeConfig?.supabasePublishableKey?.trim()
  || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  || import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

export const devEmailAuth = runtimeConfig?.devEmailAuth === true;

export const supabase = url && publishableKey
  ? createClient(url, publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storage: supabaseAuthStorage,
      },
    })
  : null;

let identityPromise: Promise<Session | null> | null = null;

/** Start a Supabase guest session so a player can join without a signup form. */
export function ensureSupabaseSession(): Promise<Session | null> {
  if (!supabase) return Promise.resolve(null);
  if (identityPromise) return identityPromise;

  const pending = (async () => {
    const { data: current, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (current.session) return current.session;

    const { data, error } = await supabase.auth.signInAnonymously();
    if (error) throw error;
    return data.session;
  })();
  identityPromise = pending;
  void pending.then(
    () => { if (identityPromise === pending) identityPromise = null; },
    () => { if (identityPromise === pending) identityPromise = null; },
  );
  return pending;
}

export async function getSupabaseAccessToken(): Promise<string | null> {
  const session = await ensureSupabaseSession();
  return session?.access_token ?? null;
}
