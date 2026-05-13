'use strict';

const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('[config/supabase] Missing one or more Supabase environment variables.');
}

/**
 * Public client — uses the anon key.
 * Safe to use for operations that respect Supabase Row Level Security (RLS).
 * Use this for authenticated user actions by passing their JWT via supabase.auth.setSession().
 */
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: false,   // server-side: never persist sessions to disk
    autoRefreshToken: false,
  },
});

/**
 * Admin client — uses the service role key.
 * Bypasses RLS entirely. Use ONLY for trusted server-side operations
 * (e.g., admin uploads, user management, background jobs).
 * Never expose this client or its key to the frontend.
 */
const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

module.exports = { supabase, supabaseAdmin };
