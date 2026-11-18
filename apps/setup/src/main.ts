import 'reflect-metadata'

import { logger } from '@n0safe-labs/logger'

import { GateTimeoutError, waitForGate } from '@deployer/orchestrator'

import {
    createSetupApp,
    SETUP_PORT,
    setupClaim,
    setupEnv,
    setupPublicUrl,
} from './app.config'

/**
 * The setup app's entry point.
 *
 * Contains ONLY the parts that require a running process: bind the port and say
 * where to find it. The Nest configuration itself lives in `app.config.ts`,
 * shared with `compile.ts` — see that file for why the two must not each declare
 * their own.
 *
 * Deliberately a PLAIN Nest bootstrap — no gateway, no sub-app pipeline, no
 * fallback swapping. Those exist in `apps/api` only because that process can be
 * launched before setup has run; this process IS setup, so it needs none of it.
 *
 * The app does NOT publish a host port: it is reached exclusively through
 * Traefik on the private docker network. Binding to `0.0.0.0` inside the
 * container is required for Traefik to reach it, but no `ports:` mapping is
 * declared — publishing the pre-auth wizard on every host interface would be an
 * unnecessary attack surface.
 */
const log = logger.scope('SetupApp')

async function bootstrap(): Promise<void> {
    // Always set: the app's schema requires it, so there is no "gate is a no-op"
    // branch to keep alive here.
    try {
        await waitForGate({
            baseUrl: setupEnv.ORCHESTRATOR_URL,
            service: 'setup',
        })
    } catch (error) {
        // A configured node keeps `svc-setup` in the compose file, so every
        // restart asks the gate again. That refusal is terminal, not a fault:
        // exit 0 (`restart: on-failure` then leaves it stopped) instead of
        // looping on a two-minute timeout.
        if (error instanceof GateTimeoutError && error.alreadyConfigured) {
            log.info(
                'Platform already configured — the wizard is withdrawn; exiting.'
            )
            return
        }
        throw error
    }

    const app = await createSetupApp()

    await app.listen(SETUP_PORT, '0.0.0.0')

    // The URL is logged with the PUBLIC hostname, not the container port: the
    // operator needs to know where to point a browser, and the port is internal.
    log.info(
        `🔧 Setup app listening on :${String(SETUP_PORT)} — open http://${setupPublicUrl()}`
    )
    // SETUP-003 — the claim link is the only thing that authorises the wizard,
    // so it must be impossible to miss. A generated token is printed here
    // because nothing else carries it; an installer-supplied one is printed too,
    // so the operator does not have to re-read `.env` mid-install.
    log.info(
        `🔑 Claim URL: http://${setupPublicUrl()}/?claim=${setupClaim.token}${setupClaim.generated ? ' (generated for this process)' : ''}`
    )
    log.info(
        `🔑 The claim link is single-use and expires at ${new Date(setupClaim.expiresAt).toISOString()}`
    )
    log.info(
        '⏳ Awaiting setup — GET /setup/health is proxied to the orchestrator'
    )

    // The UI stays up and proxies `/setup/*` to the orchestrator. On a
    // configured node the gate above refuses `setup` (`already-configured`),
    // this process exits 0, and `restart: on-failure` leaves it stopped.
}

void bootstrap()
