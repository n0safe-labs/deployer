import { Global, Module, type Type } from '@nestjs/common'
import { Effect } from 'effect'

import {
    declareModule,
    effectHostProvider,
    EffectHost,
    ServiceLifecycleRunner,
    type EffectHostShape,
    type ServiceLifecycleShape,
} from '@deployer/nest-effect'
import {
    SupervisorOrchestrator,
    type SupervisorOrchestratorShape,
} from '@deployer/supervision'

import {
    SupervisorEventBus,
    type SupervisorEventBusFacade,
} from './supervisor-event.bus'

/**
 * The leader lease, as the drift control needs it. Declared structurally so this module stays a leaf and does not import
 * the database module; the app that owns the election passes its tag to `forRoot`.
 */
export type LeaderElection = {
    readonly isLeader: () => boolean
    readonly tryAcquire: () => Effect.Effect<boolean, unknown>
}

/** How often a follower asks for the lease. */
const LEADER_POLL_MS = 5_000

/**
 * Converges every registered supervisor once the app is up, then keeps correcting drift until shutdown.
 *
 * `onApplicationBootstrap` (not `onModuleInit`): it must run after EVERY module's registrar has registered its supervisors, so it waits for the
 * application to finish bootstrapping.
 *
 * ── WHY IT WAITS FOR A LEASE ────────────────────────────────────────────────
 * Supervisors converge swarm services and platform infrastructure; two replicas converging the same specs is the
 * double-run `ARCH-064` exists to prevent. With a `leader` the loop starts the drift control only on the elected replica,
 * keeps asking, and stops if the lease is lost (the new leader starts its own).
 */
export function makeSupervisorDriftControl(
    orchestrator: SupervisorOrchestratorShape,
    leader?: LeaderElection
): ServiceLifecycleShape {
    let stop: Effect.Effect<void> | undefined

    const start = () =>
        Effect.gen(function* () {
            if (stop !== undefined) return
            if (
                process.env.NODE_ENV === 'test' ||
                orchestrator.list().length === 0
            )
                return
            const control = yield* orchestrator.startDriftControl
            stop = control.stop
        })

    const halt = () =>
        Effect.suspend(() => {
            const running = stop
            if (running === undefined) return Effect.void
            stop = undefined
            return running
        })

    const ensureLeading = () =>
        Effect.gen(function* () {
            const leading = leader?.isLeader() ?? false
            if (!leading) {
                if (leader !== undefined) yield* halt()
                // A follower still needs a first, once-only convergence path when no election is wired.
                if (leader === undefined) yield* start()
                return
            }
            yield* start()
        })

    return {
        onApplicationBootstrap: () =>
            leader === undefined ? start() : Effect.void,
        ...(leader === undefined
            ? {}
            : {
                  run: () =>
                      Effect.forever(
                          Effect.sleep(LEADER_POLL_MS).pipe(
                              Effect.andThen(
                                  Effect.suspend(() =>
                                      Effect.gen(function* () {
                                          // Every tick asks, leader or not: held, this pings
                                          // the session and records the renewal (the lease row
                                          // must move forward, not only on election); lost, it
                                          // re-elects.
                                          yield* leader
                                              .tryAcquire()
                                              .pipe(
                                                  Effect.catch(() =>
                                                      Effect.succeed(false)
                                                  )
                                              )
                                          yield* ensureLeading()
                                      })
                                  )
                              )
                          )
                      ),
              }),
        onModuleDestroy: () => halt(),
    }
}

/**
 * The global home of the supervision framework: provides the `SupervisorOrchestrator` Effect service (and the RxJS event bus
 * beside it) so supervisors anywhere can register and the health module can aggregate without wiring.
 *
 * A leaf on purpose, so a module (or a unit harness) importing it does not drag in Docker, Env or Platform. The registry is
 * per Nest container, not per process: each application gets its own supervisors, which is what lets an e2e suite boot
 * several nodes in one process.
 */
@Global()
@Module({})
class SupervisorsNestModule {
    static forRoot(options: { leader?: Type<unknown> } = {}) {
        const leader = options.leader
        return declareModule(
            {
                module: SupervisorsNestModule,
                providers: [
                    effectHostProvider(),
                    {
                        provide: SupervisorEventBus,
                        useClass: SupervisorEventBus.live,
                    },
                    {
                        provide: SupervisorOrchestrator,
                        useFactory: (bus: SupervisorEventBusFacade) =>
                            new SupervisorOrchestrator.live(bus.core),
                        inject: [SupervisorEventBus],
                    },
                    {
                        provide: Symbol.for('shared/SupervisorDriftControl'),
                        useFactory: (
                            orchestrator: SupervisorOrchestratorShape,
                            host: EffectHostShape,
                            election?: LeaderElection
                        ) =>
                            new ServiceLifecycleRunner(
                                'shared/SupervisorDriftControl',
                                makeSupervisorDriftControl(
                                    orchestrator,
                                    election
                                ),
                                host
                            ),
                        inject: [
                            SupervisorOrchestrator,
                            EffectHost,
                            ...(leader === undefined ? [] : [leader]),
                        ],
                    },
                ],
                exports: [SupervisorOrchestrator, SupervisorEventBus],
            },
            {
                provides: [SupervisorOrchestrator, SupervisorEventBus],
                exports: [SupervisorOrchestrator, SupervisorEventBus],
                global: true,
            }
        )
    }
}

export const SupervisorsModule = declareModule(SupervisorsNestModule, {
    exports: [SupervisorOrchestrator, SupervisorEventBus],
    global: true,
})
