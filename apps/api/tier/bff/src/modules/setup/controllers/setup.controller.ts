import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { setupContract } from '@deployer/bff-contracts'
import { accessPublic, inBoundary, procedure } from '@deployer/nest-effect'
import { NodeConfigRepository } from '@deployer/node-state'
import { DatabaseProbeService } from '@deployer/shared/core/modules/database/services/database-probe.service'
import { liveSnapshot } from '@deployer/shared/core/utils/live-snapshot/live-snapshot.utils'

import { publicAccess } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { InitializationService } from '@deployer/shared/core/modules/setup/services/initialization/initialization.service'
import { NodeConfigNotFound } from '@deployer/shared/core/modules/setup/setup.errors'

import { PostSetupDestinationService } from '../services/post-setup-destination.service'
import { PostSetupVerificationService } from '../services/post-setup-verification.service'
import {
    SetupEnvPort,
    SetupHostnamePort,
    SetupPlatformConfigPort,
    SetupTransportPort,
} from '../setup.ports'

/**
 * Re-evaluation cadence for `getPostSetupVerificationStream` — the interval the
 * wizard used to poll at while the ingress is being replaced.
 */
const POST_SETUP_VERIFICATION_STREAM_INTERVAL_MS = 2_000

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
                const initialization = yield* InitializationService
                return yield* initialization.getSetupState()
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
                const initialization = yield* InitializationService
                return yield* initialization.getNodeStatus()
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
                const initialization = yield* InitializationService
                yield* initialization.assertSetupMutable()
                yield* initialization.assertDatabaseProbeAllowed(
                    input.databaseUrl.trim()
                )
                // The probe opens a throwaway connection: its outcome (reachable or not) is the answer, never a failure.
                // `DatabaseProbeService` is the shared one-`SELECT 1` probe (this tier does not depend on `pg` itself).
                const result = yield* new DatabaseProbeService.live().probe(
                    input.databaseUrl.trim()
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
            .effect(function* ({ input }) {
                const initialization = yield* InitializationService
                yield* initialization.assertSetupMutable()
                // Credentials are stored inside initializationService.triggerInitialize()
                const result = yield* initialization.triggerInitialize(input)
                return { status: 201 as const, headers: {}, body: result }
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
                const initialization = yield* InitializationService
                return initialization.getInitializeStream()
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
                // A constant, but still an Effect: `.effect()` is the ONE handler form, so
                // a reader never has to ask which kind a procedure is. The `yield*` is what
                // makes the body a generator — `.effect()` takes no non-generator form.
                yield* Effect.void
                return {
                    hintIds: ['scanning' as const, 'notifications' as const],
                }
            })
    }

    /**
     * Dismiss a post-setup hint. Persisted so the hint never appears again.
     */
    @Implement(setupContract.dismissPostSetupHint)
    setupDismissPostSetupHint() {
        return procedure(setupContract.dismissPostSetupHint)
            .use(publicAccess())
            .use(
                accessPublic('the setup wizard runs before any account exists')
            )
            .effect(function* ({ input }) {
                const initialization = yield* InitializationService
                const nodeConfig = yield* NodeConfigRepository
                yield* initialization.assertSetupMutable()
                yield* Effect.logInfo(`Hint dismissed: ${input.hintId}`)
                const config = yield* nodeConfig.find()
                if (!config) return yield* new NodeConfigNotFound({})
                const flags = config.postSetupFlags ?? {}
                yield* nodeConfig.upsert({
                    nodeId: config.nodeId,
                    strategy: config.strategy,
                    setupState: config.setupState,
                    deployerVersion: config.deployerVersion,
                    databaseUrl: config.databaseUrl,
                    databaseProvisioning: config.databaseProvisioning ?? null,
                    configuredAt: config.configuredAt,
                    meshUrlsSnapshot: config.meshUrlsSnapshot ?? [],
                    peerServiceToken: config.peerServiceToken,
                    peerServiceTokenExpiresAt: config.peerServiceTokenExpiresAt,
                    upgradedAtVersion: config.upgradedAtVersion,
                    postSetupFlags: { ...flags, [input.hintId]: 'dismissed' },
                    updatedAt: new Date().toISOString(),
                })
                return { status: 201 as const, headers: {}, body: { ok: true } }
            })
    }

    // ─── Where the operator goes next ───────────────────────────────────────

    /**
     * The destination for the wizard's final "continue to dashboard" click.
     *
     * Answered by the API because it owns the one fact the client cannot see:
     * whether a dashboard is actually running. With the managed web app enabled
     * the destination is its hostname; without it, this API's own console page —
     * which is answerable and offers to enable one. The client no longer derives
     * this from its own hostname, which could only ever guess and produced a 404
     * on the last click of a successful "API only" setup.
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
