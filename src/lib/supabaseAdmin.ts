
import { createClient } from '@supabase/supabase-js';

const cleanEnv = (val?: string): string =>
  (val || "").trim().replace(/^(['"])([\s\S]*)\1$/, "$2").trim();

// Initialize Supabase Admin client
// Note: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be in .env.local
const supabaseUrl = cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_URL);
const supabaseServiceRoleKey = cleanEnv(process.env.SUPABASE_SERVICE_ROLE_KEY);

if (!supabaseUrl || !supabaseServiceRoleKey) {
  console.warn('Supabase credentials missing. Database operations will fail.');
}

export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});
