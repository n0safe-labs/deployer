import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect, Stream } from 'effect'

import { accessPublic, procedure } from '@deployer/nest-effect'
import { toAsyncIteratorFromObservable } from '@deployer/orpc-utils/observable/contract'
import { setupSessionContract } from '@deployer/setup-contracts'
import { DatabaseProbeService } from '@deployer/shared/core/modules/database/services/database-probe.service'

import { SetupPreflightService } from '@/modules/setup-cluster/services/setup-preflight.service'
import { MeshOnboardingService } from '@/modules/setup-wizard/mesh-onboarding/mesh-onboarding.service'

import { SetupEventsService } from '../services/setup-events.service'
import { SetupRunService } from '../services/setup-run.service'

/**
 * The setup-session surface, served on the existing orchestrator oRPC host.
 *
 * The old `setupAppContract`/wizard controller stays wired during the
 * transition; this controller is the typed replacement, so both read the same
 * `node_config`, the same phase and the same setup journal.
 */
@Controller()
export class SetupSessionController {
    @Implement(setupSessionContract.session.health)
    health() {
        return procedure(setupSessionContract.session.health)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* () {
                const run = yield* SetupRunService
                return run.health()
            })
    }

    @Implement(setupSessionContract.session.snapshot)
    snapshot() {
        return procedure(setupSessionContract.session.snapshot)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* () {
                const run = yield* SetupRunService
                return run.snapshot()
            })
    }

    @Implement(setupSessionContract.session.update)
    update() {
        return procedure(setupSessionContract.session.update)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* ({ input }) {
                const run = yield* SetupRunService
                return yield* run.update(input)
            })
    }

    @Implement(setupSessionContract.session.validate)
    validate() {
        return procedure(setupSessionContract.session.validate)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* ({ input }) {
                const run = yield* SetupRunService
                return yield* run.validate(input)
            })
    }

    @Implement(setupSessionContract.session.draft)
    draft() {
        return procedure(setupSessionContract.session.draft)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* () {
                const run = yield* SetupRunService
                return run.draft()
            })
    }

    @Implement(setupSessionContract.session.apply)
    apply() {
        return procedure(setupSessionContract.session.apply)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* ({ input }) {
                const run = yield* SetupRunService
                return yield* run.apply(input)
            })
    }

    @Implement(setupSessionContract.session.retry)
    retry() {
        return procedure(setupSessionContract.session.retry)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* ({ input }) {
                const run = yield* SetupRunService
                return yield* run.retry(input)
            })
    }

    @Implement(setupSessionContract.session.cancel)
    cancel() {
        return procedure(setupSessionContract.session.cancel)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* ({ input }) {
                const run = yield* SetupRunService
                return yield* run.cancel(input)
            })
    }

    /**
     * The event iterator: `snapshot` first, then sequenced deltas.
     *
     * The service owns an RxJS surface because it wraps the existing
     * `OrchestrationStreamService`; the procedure boundary converts that to an
     * Effect `Stream`, which oRPC serves as an event iterator (SSE over HTTP).
     */
    @Implement(setupSessionContract.session.events)
    events() {
        return procedure(setupSessionContract.session.events)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* ({ input }) {
                const events = yield* SetupEventsService
                const observable = events.events(input.afterSequence ?? 0)
                return Stream.fromAsyncIterable(
                    toAsyncIteratorFromObservable(observable),
                    (error: unknown): never => {
                        throw error instanceof Error
                            ? error
                            : new Error(String(error))
                    }
                )
            })
    }

    @Implement(setupSessionContract.session.preflight)
    preflight() {
        return procedure(setupSessionContract.session.preflight)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* () {
                const preflight = yield* SetupPreflightService
                const report = yield* Effect.promise(() => preflight.run())
                return {
                    ready: report.ready,
                    checks: report.checks.map((check) => ({
                        id: check.id,
                        label: check.label,
                        status:
                            check.outcome === 'failed'
                                ? ('fail' as const)
                                : check.outcome === 'skipped'
                                  ? ('skipped' as const)
                                  : ('ok' as const),
                        ...(check.detail.length === 0
                            ? {}
                            : { detail: check.detail }),
                    })),
                }
            })
    }

    @Implement(setupSessionContract.session.probeDatabase)
    probeDatabase() {
        return procedure(setupSessionContract.session.probeDatabase)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* ({ input }) {
                const probe = yield* DatabaseProbeService
                return yield* probe.probe(input.url)
            })
    }

    @Implement(setupSessionContract.session.destination)
    destination() {
        return procedure(setupSessionContract.session.destination)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* () {
                const run = yield* SetupRunService
                return run.destination()
            })
    }

    @Implement(setupSessionContract.session.mesh.status)
    meshStatus() {
        return procedure(setupSessionContract.session.mesh.status)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* () {
                const mesh = yield* MeshOnboardingService
                return yield* Effect.promise(() => mesh.getStatus())
            })
    }

    @Implement(setupSessionContract.session.mesh.join)
    meshJoin() {
        return procedure(setupSessionContract.session.mesh.join)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* ({ input }) {
                const mesh = yield* MeshOnboardingService
                return yield* Effect.promise(() => mesh.join(input))
            })
    }

    @Implement(setupSessionContract.session.mesh.token)
    meshToken() {
        return procedure(setupSessionContract.session.mesh.token)
            .use(
                accessPublic(
                    'setup session runs before an account exists; the setup session id and envelope gate every operation'
                )
            )
            .effect(function* ({ input }) {
                const mesh = yield* MeshOnboardingService
                return yield* Effect.promise(() => mesh.issueToken(input))
            })
    }
}
