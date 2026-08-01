import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

function copyCookies(source: NextResponse, destination: NextResponse) {
  source.cookies.getAll().forEach((cookie) => {
    const { name, value, ...options } = cookie;

    destination.cookies.set(name, value, options);
  });
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },

        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });

          supabaseResponse = NextResponse.next({
            request,
          });

          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options);
          });
        },
      },
    },
  );

  const { data, error } = await supabase.auth.getClaims();

  const userId = error ? undefined : data?.claims?.sub;
  const driverUserId = process.env.DRIVER_USER_ID;

  const pathname = request.nextUrl.pathname;
  const isDriverRoute = pathname.startsWith("/conductor");
  const isLoginRoute = pathname === "/login";
  const isAuthorizedDriver =
    Boolean(userId) && Boolean(driverUserId) && userId === driverUserId;

  // Nadie puede entrar al panel sin ser el conductor autorizado.
  if (isDriverRoute && !isAuthorizedDriver) {
    const loginUrl = request.nextUrl.clone();

    loginUrl.pathname = "/login";
    loginUrl.search = "";

    const redirectResponse = NextResponse.redirect(loginUrl);

    copyCookies(supabaseResponse, redirectResponse);

    return redirectResponse;
  }

  // Si tú ya iniciaste sesión y visitas /login, vuelve al panel.
  if (isLoginRoute && isAuthorizedDriver) {
    const conductorUrl = request.nextUrl.clone();

    conductorUrl.pathname = "/conductor";
    conductorUrl.search = "";

    const redirectResponse = NextResponse.redirect(conductorUrl);

    copyCookies(supabaseResponse, redirectResponse);

    return redirectResponse;
  }

  return supabaseResponse;
}
