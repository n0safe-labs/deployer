import { GateTimeoutError, waitForGate } from '@deployer/orchestrator'

import {
    readSetupEnv,
    SetupEnvError,
    setupPublicHost,
    type SetupEnv,
} from '../env'

import { getClaimRuntime } from './claim/claim-runtime'

/**
 * What runs once per server start (called from `instrumentation.ts`, Node.js runtime only):
 *
 *   1. validate the environment: a missing required key fails LOUDLY, before anything is served
 *   2. ask the gate, `waitForGate({ service: 'setup' })`
 *        released (collecting … launching)  → serve the wizard
 *        refused with `already-configured`  → log and exit 0
 *        any other failure                  → thrown (a fault, not a verdict)
 *   3. log the claim URL, so the operator cannot miss the only thing that authorises the wizard
 *
 * The compose restart policy is `on-failure`, so the exit-0 case stays stopped. `unless-stopped`
 * would restart a successful withdrawal forever. Never make the gate depend on the API: the API
 * starts behind the gate, so a gate that waited for it would be a cycle.
 */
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
        throw error
    }

    const claim = getClaimRuntime()
    const host = setupPublicHost(env)
    console.info(
        `[setup] Setup app ready on :${String(env.SETUP_PORT)}. Open http://${host}`
    )
    // The generated token is logged in full: on a dev boot nothing else carries it. A supplied one
    // is not repeated (it already went into `.env` and the installer's output), but the link still
    // has to be findable, so its URL is printed with the token the installer chose.
    console.info(
        `🔑 Claim URL: http://${host}/?claim=${claim.token}${claim.generated ? ' (generated for this process)' : ''}`
    )
    console.info(
        `🔑 The claim link is single-use and expires at ${new Date(claim.expiresAt).toISOString()}`
    )
    console.info(
        '[setup] Awaiting setup. GET /setup/health is proxied to the orchestrator.'
    )
}
