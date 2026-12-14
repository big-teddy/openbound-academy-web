import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import type { Database } from "@/lib/supabase/database.types";

function applyPrivateCachePolicy(response: NextResponse, request: NextRequest) {
  if (
    request.nextUrl.pathname === "/account" ||
    request.nextUrl.pathname === "/my-learning" ||
    request.nextUrl.pathname === "/admin" ||
    request.nextUrl.pathname.startsWith("/admin/")
  ) {
    response.headers.set("Cache-Control", "private, no-store, max-age=0");
  }
  return response;
}

export async function proxy(request: NextRequest) {
  const config = getSupabasePublicConfig();

  if (!config) {
    return applyPrivateCachePolicy(NextResponse.next({ request }), request);
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    config.url,
    config.publishableKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );

          supabaseResponse = NextResponse.next({ request });

          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );

          Object.entries(headers).forEach(([key, value]) =>
            supabaseResponse.headers.set(key, value),
          );
        },
      },
    },
  );

  // Keep this immediately after client creation so refresh-token rotation is safe.
  await supabase.auth.getClaims();

  return applyPrivateCachePolicy(supabaseResponse, request);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
