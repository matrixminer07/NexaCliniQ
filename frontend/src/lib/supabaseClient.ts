import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readAppConfig } from '@/adapters/config'
import type { Database } from '@/types/supabase'

const appConfig = readAppConfig()

export const supabaseConfig = appConfig.supabase
export const isSupabaseConfigured = appConfig.supabase.configured
export const supabaseMissingKeys = appConfig.supabase.missingKeys
export const isSupabaseGoogleEnabled = appConfig.supabaseGoogleEnabled

let singleton: SupabaseClient<Database> | null = null

/**
 * Single Supabase client for the entire NexaCliniQ frontend.
 * Owns session persistence and token refresh (PKCE flow); callers must never
 * store duplicate copies of access or refresh tokens in Web Storage.
 */
export function getSupabaseClient(): SupabaseClient<Database> | null {
  if (!appConfig.supabase.configured) {
    return null
  }
  if (!singleton) {
    singleton = createClient<Database>(
      appConfig.supabase.url,
      appConfig.supabase.anonKey,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: 'pkce',
          storageKey: 'nexacliniq.supabase.auth',
        },
      }
    )
  }
  return singleton
}

export const supabase = getSupabaseClient()
