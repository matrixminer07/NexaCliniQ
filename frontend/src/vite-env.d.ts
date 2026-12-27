/// <reference types="vite/client" />

interface ImportMetaEnv {
  // Required for basic Supabase Auth & RLS workspace access (browser-safe)
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string // accepts sb_publishable_* or legacy anon JWT

  // Optional — defaults to false until Google OAuth is configured in Supabase Auth
  readonly VITE_SUPABASE_GOOGLE_ENABLED?: string

  // Optional — only needed when hosting separate backend/realtime services
  readonly VITE_NODE_API_URL?: string
  readonly VITE_SOCKET_URL?: string
  readonly VITE_API_URL?: string
  readonly VITE_GOOGLE_CLIENT_ID?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
