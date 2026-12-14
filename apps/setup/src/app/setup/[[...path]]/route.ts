import { readSetupEnv } from '@/lib/env'
import { markTriggerOutcome } from '@/lib/server/claim/claim'
import { getClaimRuntime } from '@/lib/server/claim/claim-runtime'
import { buildUpstreamUrl, forward } from '@/lib/server/forward/forward'

import type { NextRequest } from 'next/server'

/**
 * `/setup/*` → the orchestrator, byte for byte.
 *
 * A prefix pass-through rather than a procedure per route, so the contract can grow without a
 * second, drifting list here. See `lib/server/forward/forward.ts` for why this is a Route Handler and not
 * a `rewrites()` entry: streaming, the upstream's own Host, every Set-Cookie, and a 503 when the
 * orchestrator is not up yet.
 *
 * The claim guard runs BEFORE this, in `src/proxy.ts`. The only claim work left here is the one
 * thing only this handler can see: whether `/setup/trigger` succeeded, which retires the link.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

async function handle(request: NextRequest): Promise<Response> {
    const env = readSetupEnv()
    const claim = getClaimRuntime()
    const { pathname, search } = request.nextUrl

    return forward(
        request,
        buildUpstreamUrl(env.ORCHESTRATOR_URL, pathname, search),
        {
            claimToken: claim.token,
            unreachable: (host) =>
                `The setup server is not reachable yet (${host}). Check ORCHESTRATOR_URL and that the orchestrator is running.`,
            onStatus: (status) => {
                markTriggerOutcome(pathname, status, claim.state)
            },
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
