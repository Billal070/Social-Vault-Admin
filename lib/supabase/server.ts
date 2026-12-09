import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getAdminSupabaseEnv, getPublicSupabaseEnv } from '@/lib/supabase/config';

/**
 * Cookie-authenticated Supabase SSR server client (bound to the active user's JWT).
 */
export async function createSupabaseServerClient() {
  const { url, anonKey } = getPublicSupabaseEnv();
  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Called from a Server Component where cookie mutation is disallowed;
          // middleware handles session cookie refresh.
        }
      },
    },
  });
}

let cachedServiceClient: SupabaseClient | null = null;

/**
 * Server-only privileged Supabase service_role client.
 * NEVER import in Client Components or expose to the Buyer Website.
 */
export function createSupabaseServiceClient(): SupabaseClient {
  if (cachedServiceClient) {
    return cachedServiceClient;
  }
  const { url, serviceRoleKey } = getAdminSupabaseEnv();
  cachedServiceClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return cachedServiceClient;
}
