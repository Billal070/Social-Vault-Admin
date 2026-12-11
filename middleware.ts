import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { isSupabasePublicConfigured } from '@/lib/supabase/config';

const PUBLIC_PATHS = new Set(['/login']);

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Never intercept API routes in middleware; each API route enforces its own auth or HMAC guard
  if (pathname.startsWith('/api/')) {
    return NextResponse.next();
  }

  // When Supabase env vars are not configured yet (local UI preview),
  // allow viewing the honest unconfigured Admin shell without fake login redirects.
  if (!isSupabasePublicConfigured()) {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isPublicPath = PUBLIC_PATHS.has(pathname);

  if (!user) {
    if (!isPublicPath) {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = '/login';
      loginUrl.searchParams.set('next', pathname);
      return NextResponse.redirect(loginUrl);
    }
    return response;
  }

  // Verify single-Owner eligibility via RLS-authorized own-profile read (no service_role in Edge middleware)
  const pinnedOwnerId = process.env.OWNER_USER_ID?.trim();
  let isVerifiedOwner = !pinnedOwnerId || user.id === pinnedOwnerId;

  if (isVerifiedOwner) {
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, standing')
      .eq('id', user.id)
      .maybeSingle();

    isVerifiedOwner =
      !profileError &&
      Boolean(profile) &&
      profile?.role === 'owner' &&
      profile?.standing === 'active';
  }

  if (!isVerifiedOwner) {
    if (!isPublicPath) {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = '/login';
      loginUrl.searchParams.delete('next');
      loginUrl.searchParams.set('error', 'forbidden');
      return NextResponse.redirect(loginUrl);
    }
    return response;
  }

  if (pathname === '/login') {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = '/';
    homeUrl.searchParams.delete('next');
    homeUrl.searchParams.delete('error');
    return NextResponse.redirect(homeUrl);
  }

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
