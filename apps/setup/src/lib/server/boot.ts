import { GateTimeoutError, waitForGate } from '@deployer/orchestrator'

import {
    DEV_SETUP_CLAIM_TOKEN,
    readSetupEnv,
    SetupEnvError,
    setupPublicHost,
    type SetupEnv,
} from '../env'

import { claimTokenFingerprint } from './claim/claim'
import { getClaimRuntime } from './claim/claim-runtime'

/**
 * What runs once per server start (called from `instrumentation.ts`, Node.js runtime only):
 *
 *   1. validate the environment: a missing required key fails LOUDLY, before anything is served
 *   2. ask the gate, `waitForGate({ service: 'setup' })`
 *        released (collecting … launching)  → serve the wizard
 *        refused with `already-configured`  → log and exit 0
 *        any other failure                  → thrown (a fault, not a verdict)
 *   3. log the masked claim URL (never the token), so the operator knows where to find it
 *
 * The compose restart policy is `on-failure`, so the exit-0 case stays stopped. `unless-stopped`
 * would restart a successful withdrawal forever. Never make the gate depend on the API: the API
 * starts behind the gate, so a gate that waited for it would be a cycle.
 */
function sanitizeGateText(text: string, secret?: string): string {
    const withoutSecret =
        secret !== undefined && secret.length > 0
            ? text.split(secret).join('[redacted]')
            : text
    return withoutSecret
        .replace(/claim=[^\s&]+/gi, 'claim=[redacted]')
        .replace(/\?[^\s'"]+/g, '?[redacted]')
        .replace(/\s+/g, ' ')
        .slice(0, 500)
}

function sanitizeGateError(
    error: unknown,
    secret?: string
): { name: string; message: string } {
    if (error instanceof Error) {
        return {
            name: sanitizeGateText(error.name, secret),
            message: sanitizeGateText(error.message, secret),
        }
    }
    return {
        name: 'UnknownError',
        message: sanitizeGateText(String(error), secret),
    }
}

export async function bootSetup(): Promise<void> {
    let env: SetupEnv
    try {
        env = readSetupEnv()
    } catch (error: unknown) {
        if (error instanceof SetupEnvError)
            console.error(`[setup] ${error.message}`)
        throw error
    }

    try {
        await waitForGate({ baseUrl: env.ORCHESTRATOR_URL, service: 'setup' })
    } catch (error: unknown) {
        // A configured node keeps the setup service in the compose file, so every restart asks the
        // gate again. That refusal is terminal, not a fault: exit 0 instead of looping on a
        // two-minute timeout.
        if (error instanceof GateTimeoutError && error.alreadyConfigured) {
            console.info(
                '[setup] Platform already configured. The wizard is withdrawn; exiting.'
            )
            process.exit(0)
        }
        const sanitized = sanitizeGateError(error, env.SETUP_CLAIM_TOKEN)
        console.warn(
            `[setup] boot gate failed name=${sanitized.name} message=${JSON.stringify(sanitized.message)}`
        )
        // Rethrow a sanitized replacement (no raw cause): the original message may carry the
        // claim token or a query-bearing URL into Next's runtime error logs.
        const safeError = new Error(sanitized.message)
        safeError.name = sanitized.name
        throw safeError
    }

    console.info('[setup] boot gate released; setup app starting.')
    const claim = getClaimRuntime()
    const host = setupPublicHost(env)
    console.info(
        `[setup] Setup app ready on :${String(env.SETUP_PORT)}. Open http://${host}`
    )
    const isDevDefault = env.SETUP_CLAIM_TOKEN === DEV_SETUP_CLAIM_TOKEN
    if (claim.generated) {
        console.warn(
            '[setup] Warning: SETUP_CLAIM_TOKEN is unset; minted an ephemeral claim token for this process. Its value is not logged, so the claim URL is not redeemable unless SETUP_CLAIM_TOKEN is configured (dev compose supplies a dev-only default).'
        )
    } else if (env.NODE_ENV !== 'production') {
        console.warn(
            `[setup] Warning: using ${isDevDefault ? 'the dev-default' : 'a supplied'} claim token in ${env.NODE_ENV}; supplied/dev claim tokens are dev-only and must not be reused outside dev.`
        )
    }
    // Never log the raw token: the URL is masked and correlated with a short, non-reversible
    // fingerprint. The operator gets the token from the environment / installer output instead.
    const source = claim.generated
        ? 'generated for this process'
        : 'supplied via SETUP_CLAIM_TOKEN'
    console.info(
        `🔑 Claim URL: http://${host}/?claim=<redacted> (${source}, fingerprint=sha256:${claimTokenFingerprint(claim.token)})`
    )
    console.info(
        `🔑 The claim link is single-use and expires at ${new Date(claim.expiresAt).toISOString()}`
    )
    console.info(
        '[setup] Awaiting setup. GET /setup/health is proxied to the orchestrator.'
    )
}
