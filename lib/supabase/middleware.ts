import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"
import { ACCESS_CONTEXT_TRACE_HEADER, describeAccessAuthLookup } from "../access/auth-user-result"

type CookieToSet = {
  name: string
  value: string
  options?: Parameters<NextResponse["cookies"]["set"]>[2]
}

export async function updateSession(request: NextRequest, trace?: { prefetch: boolean }) {
  const requestId = trace ? crypto.randomUUID() : null
  function nextResponse() {
    if (!requestId) return NextResponse.next({ request })

    const headers = new Headers(request.headers)
    headers.set(ACCESS_CONTEXT_TRACE_HEADER, requestId)
    return NextResponse.next({ request: { headers } })
  }
  let supabaseResponse = nextResponse()

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet: CookieToSet[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = nextResponse()
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          )
        },
      },
    },
  )

  // Do not run code between createServerClient and
  // supabase.auth.getUser(). A simple mistake could make it very hard to debug
  // issues with users being randomly logged out.

  const auth = await supabase.auth.getUser()
  if (trace) {
    console.info(JSON.stringify({
      event: "access_context_middleware_auth",
      request_id: requestId,
      outcome: describeAccessAuthLookup(auth),
      prefetch: trace.prefetch,
    }))
  }

  return supabaseResponse
}
