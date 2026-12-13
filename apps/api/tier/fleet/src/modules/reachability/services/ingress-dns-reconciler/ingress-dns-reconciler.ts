import { Logger } from '@nestjs/common'
import { Effect, Schedule } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'

import { describeFailure, recover } from '@deployer/shared/core/utils/effects'

import {
    DNS_RECONCILE_INTERVAL_MS,
    IngressEdgeService,
} from '../ingress-edge/ingress-edge.service'

export const INGRESS_DNS_RECONCILER = Symbol('fleet:ingress-dns-reconciler')

/**
 * The fork is requested while the module is still being built; `EffectHost` holds it until Nest
 * bootstrap, so the first run already sees the lanes port (it used to read `null`). The extra delay
 * merely keeps the first reconcile off the startup path.
 */
const STARTUP_DELAY_MS = 10_000

/**
 * Converges lane DNS on a cadence, because mesh and public addresses change on their own. The
 * ingress service is a constant with no lifetime, so the loop that outlives a request is a
 * registration the module calls once when it is built: one fiber on the app's `EffectHost`. The
 * handle it returns stops the loop with the application (Nest calls `onApplicationShutdown` on a
 * provider's instance whatever built it); stopping interrupts the fiber and awaits it.
 */
export function startIngressDnsReconciler(
    host: EffectHostShape,
    intervalMs: number = DNS_RECONCILE_INTERVAL_MS,
    initialDelayMs: number = STARTUP_DELAY_MS
) {
    const logger = new Logger('IngressDnsReconciler')
    const stop = host.fork(
        'fleet/ingress-dns-reconciler',
        Effect.sleep(initialDelayMs).pipe(
            Effect.andThen(
                Effect.repeat(
                    recover(
                        Effect.gen(function* () {
                            const ingress = yield* IngressEdgeService
                            yield* ingress.reconcileDns()
                        }),
                        (error) =>
                            Effect.sync(() => {
                                logger.warn(
                                    `DNS reconcile failed: ${describeFailure(error)}`
                                )
                            })
                    ),
                    Schedule.spaced(intervalMs)
                )
            )
        )
    )

    return {
        async onApplicationShutdown(): Promise<void> {
            await stop()
        },
    }
}
