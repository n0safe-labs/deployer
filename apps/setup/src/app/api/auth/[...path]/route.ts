import { readSetupEnv } from '@/lib/env'
import { buildUpstreamUrl, forward } from '@/lib/server/forward/forward'

import type { NextRequest } from 'next/server'

/**
 * `/api/auth/*` → the platform API, on the SETUP origin.
 *
 * The wizard's final step signs the operator in as the admin that onboarding just created. Its
 * client calls a relative `/api/auth/...`, which lands on whichever origin served the page: during
 * onboarding that is `setup.<host>`. Better Auth answers with a session COOKIE, and the point of
 * proxying instead of redirecting is that the cookie is written for the host the operator is
 * already on (the same registrable domain it becomes after the handover), so the next call
 * carries it.
 *
 * No claim handling: sign-in is not a setup mutation, and the claim cookie is not forwarded as a
 * header here (no `claimToken` is passed).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

async function handle(request: NextRequest): Promise<Response> {
    const env = readSetupEnv()
    const { pathname, search } = request.nextUrl

    return forward(
        request,
        buildUpstreamUrl(env.SETUP_API_URL, pathname, search),
        {
            unreachable: (host) =>
                `The platform API is not reachable yet (${host}/api/auth). It starts after setup hands over; check SETUP_API_URL if this persists.`,
        }
    )
}

export {
    handle as DELETE,
    handle as GET,
    handle as HEAD,
    handle as OPTIONS,
    handle as PATCH,
    handle as POST,
    handle as PUT,
}
