import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Duration, Effect, Schedule, Stream } from 'effect'

import { setupAppContract, setupContract } from '@deployer/bff-contracts'
import { accessPublic, inBoundary, procedure } from '@deployer/nest-effect'
import { liveSnapshot } from '@deployer/shared/core/utils/live-snapshot/live-snapshot.utils'
import { ServiceClients } from '@deployer/shared/server'

import { callOrchestratorPlatform } from '../../platform-audit/repositories/platform-internal.client'

import { publicAccess } from '@/core/modules/auth/orpc/middlewares/middlewares'

import { PostSetupDestinationService } from '../services/post-setup-destination.service'
import { PostSetupVerificationService } from '../services/post-setup-verification.service'
import {
    SetupEnvPort,
    SetupHostnamePort,
    SetupPlatformConfigPort,
    SetupStatePort,
    SetupTransportPort,
} from '../setup.ports'

/**
 * Re-evaluation cadence for `getPostSetupVerificationStream` — the interval the
 * wizard used to poll at while the ingress is being replaced.
 */
const POST_SETUP_VERIFICATION_STREAM_INTERVAL_MS = 2_000

/** How often the BFF's setup stream proves it is alive while the orchestrator provisions. */
const SETUP_STREAM_HEARTBEAT_INTERVAL_MS = 3_000

/**
 * Setup wizard surface — intentionally PRE-AUTH by design (the wizard runs
 * before any account exists).
 *
 * There is no global guard: nothing here requires a session by default, and
 * `publicAccess()` is what lets an ORPC handler read `context.auth` without
 * requiring one. Do not add `requireAuth()` to this surface.
 */
@Controller()
export class SetupController {
    @Implement(setupContract.getState)
    getState() {
        return procedure(setupContract.getState)
            .use(publicAccess())
            .use(
                accessPublic('the setup wizard runs before any account exists')
            )
            .effect(function* () {
                const clients = yield* ServiceClients
                return yield* clients
                    .bindEffect('orchestrator', setupAppContract)
                    .getState({})
            })
    }

    @Implement(setupContract.getNodeStatus)
    getNodeStatus() {
        return procedure(setupContract.getNodeStatus)
            .use(publicAccess())
            .use(
                accessPublic('the setup wizard runs before any account exists')
            )
            .effect(function* () {
                const clients = yield* ServiceClients
                return yield* clients
                    .bindEffect('orchestrator', setupAppContract)
                    .getNodeStatus({})
            })
    }

    // ─── Pre-flight probes ────────────────────────────────────────────────────

    /**
     * Test a PostgreSQL URL — instant feedback, no side effects.
     * Used by the "use existing database" toggle in local Step 2.
     */
    @Implement(setupContract.probeDatabase)
    probeDatabase() {
        return procedure(setupContract.probeDatabase)
            .use(publicAccess())
            .use(
                accessPublic('the setup wizard runs before any account exists')
            )
            .effect(function* ({ input }) {
                const state = yield* SetupStatePort
                const databaseUrl = input.databaseUrl.trim()
                yield* state.assertSetupMutable()
                yield* state.assertDatabaseProbeAllowed(databaseUrl)
                // The probe opens a throwaway connection on the orchestrator
                // platform host; its outcome (reachable or not) is the answer.
                const result = yield* callOrchestratorPlatform((client) =>
                    client.probeDatabase({ url: databaseUrl })
                )
                return {
                    status: 201 as const,
                    headers: {},
                    body: result.reachable
                        ? { reachable: true, latencyMs: result.latencyMs }
                        : {
                              reachable: false,
                              error: result.error ?? 'unreachable',
                          },
                }
            })
    }

    /**
     * Start the initialization process in the background.
     * Returns immediately. Live progress can be consumed via `getInitializeStream`.
     */
    @Implement(setupContract.triggerInitialize)
    triggerInitialize() {
        return procedure(setupContract.triggerInitialize)
            .use(publicAccess())
            .use(
                accessPublic('the setup wizard runs before any account exists')
            )
            .effect(function* () {
                const state = yield* SetupStatePort
                yield* state.assertSetupMutable()
                // The orchestrator owns setup initialization and node_config writes.
                // Accept the trigger so the handover sees a 2xx, without attempting
                // a local write or bouncing the request back to the orchestrator.
                yield* Effect.logInfo(
                    'Setup trigger accepted in projection mode — the orchestrator owns setup initialization'
                )
                return {
                    status: 201 as const,
                    headers: {},
                    body: { accepted: true, delivered: false },
                }
            })
    }

    // ─── Stream initialization events (SSE) ──────────────────────────────────

    /**
     * Subscribe to the initialization event stream.
     * Returns an Observable of SetupStreamEvent (SSE).
     * Replays past events for late subscribers (page reload / reconnection).
     */
    @Implement(setupContract.getInitializeStream)
    getInitializeStream() {
        return procedure(setupContract.getInitializeStream)
            .use(publicAccess())
            .use(
                accessPublic('the setup wizard runs before any account exists')
            )
            .effect(function* () {
                // This process runs no local setup initialization (the orchestrator
                // owns it and serves its orchestration stream directly to the
                // wizard). The API stream is only a heartbeat so the handover's
                // upstream attachment cannot create a setup stream loop.
                yield* Effect.void
                return Stream.fromEffectSchedule(
                    Effect.sync(() => ({
                        type: 'heartbeat' as const,
                        seq: 0,
                        ts: new Date().toISOString(),
                    })),
                    Schedule.spaced(
                        Duration.millis(SETUP_STREAM_HEARTBEAT_INTERVAL_MS)
                    )
                )
            })
    }

    // ─── Post-setup hints (ORPC) ────────────────────────────────────────────

    /**
     * List pending post-setup hint IDs.
     * Called by PostSetupHints component on mount.
     */
    @Implement(setupContract.listPostSetupHints)
    listPostSetupHints() {
        return procedure(setupContract.listPostSetupHints)
            .use(publicAccess())
            .use(
                accessPublic('the setup wizard runs before any account exists')
            )
            .effect(function* () {
                // Answered locally: the setup app's forwarding path for this
                // procedure ends at the API, so delegating it back to the
                // orchestrator would bounce.
                yield* Effect.void
                return {
                    hintIds: ['scanning' as const, 'notifications' as const],
                }
            })
    }

    /**
     * Dismiss a post-setup hint. The orchestrator is the setup writer and owns
     * the node-state update, so the BFF delegates the state change to it.
     */
    @Implement(setupContract.dismissPostSetupHint)
    setupDismissPostSetupHint() {
        return procedure(setupContract.dismissPostSetupHint)
            .use(publicAccess())
            .use(
                accessPublic('the setup wizard runs before any account exists')
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .bindEffect('orchestrator', setupAppContract)
                    .dismissPostSetupHint({ hintId: input.hintId })
            })
    }

    // ─── Where the operator goes next ───────────────────────────────────────

    /**
     * The destination for the wizard's final "continue to dashboard" click.
     *
     * Answered locally from the orchestrator's platform config through the
     * signed internal contract, so the setup app's forward does not bounce back.
     */
    @Implement(setupContract.getPostSetupDestination)
    getPostSetupDestination() {
        return procedure(setupContract.getPostSetupDestination)
            .use(publicAccess())
            .use(
                accessPublic('the setup wizard runs before any account exists')
            )
            .effect(function* () {
                const destination = yield* PostSetupDestinationService
                return yield* destination.resolve()
            })
    }

    /**
     * Do the API and the dashboard really answer through the cluster ingress?
     *
     * The wizard asks this (and dials the returned URLs from the browser) before
     * it lets the operator leave: the ingress is replaced at the end of setup and
     * the stream reporting "done" is not evidence that the new one routes.
     */
    @Implement(setupContract.getPostSetupVerification)
    getPostSetupVerification() {
        return procedure(setupContract.getPostSetupVerification)
            .use(publicAccess())
            .use(
                accessPublic('the setup wizard runs before any account exists')
            )
            .effect(function* () {
                const verification = yield* PostSetupVerificationService
                return yield* verification.verify()
            })
    }

    @Implement(setupContract.getPostSetupVerificationStream)
    getPostSetupVerificationStream() {
        return procedure(setupContract.getPostSetupVerificationStream)
            .use(publicAccess())
            .use(
                accessPublic('the setup wizard runs before any account exists')
            )
            .effect(function* ({ context }) {
                const verification = yield* PostSetupVerificationService
                const env = yield* SetupEnvPort
                const hostnames = yield* SetupHostnamePort
                const platformConfig = yield* SetupPlatformConfigPort
                const transport = yield* SetupTransportPort
                // The ports are captured once; each tick re-enters the request boundary for the timer-driven probe.
                return liveSnapshot(
                    inBoundary(context, verification.verify()).pipe(
                        Effect.provideService(SetupEnvPort, env),
                        Effect.provideService(SetupHostnamePort, hostnames),
                        Effect.provideService(
                            SetupPlatformConfigPort,
                            platformConfig
                        ),
                        Effect.provideService(SetupTransportPort, transport)
                    ),
                    { intervalMs: POST_SETUP_VERIFICATION_STREAM_INTERVAL_MS }
                )
            })
    }
}
