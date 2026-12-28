import { Logger } from '@nestjs/common'
import { Effect } from 'effect'

import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { describeFailure } from '@deployer/shared/core/utils/effects'

import { StatusCheckRepository } from '../../repositories/status-check.repository'
import { StatusCheckProbe } from '../status-check-probe/status-check-probe.service'
import { StatusCheckTargets } from '../status-check-targets.service'
import { StatusChecksService } from '../status-checks/status-checks.service'

const MAX_CAUSE_LENGTH = 300

/** One bounded, readable line with DSN userinfo and credential assignments stripped. */
function sanitizeCause(error: unknown): string {
    const text = describeFailure(error)
        .replace(/\s+/g, ' ')
        .replace(
            /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^\s/@]+(?::[^\s/@]*)?@)/g,
            '$1***@'
        )
        .replace(
            /\b(authorization)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+(?:\s+[^\s,;]+)?)/gi,
            '$1=***'
        )
        .replace(
            /\b([a-zA-Z0-9_.-]*(?:password|passwd|token|secret|api[_-]?key))\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s&,;]+)/gi,
            '$1=***'
        )
        .trim()
    return text.length <= MAX_CAUSE_LENGTH
        ? text
        : `${text.slice(0, MAX_CAUSE_LENGTH - 3)}...`
}

/** Last lease-acquire failure logged by the sweep; repeated identical failures stay quiet until one succeeds. */
let lastLeaseFailure: string | null = null
const leaseLogger = new Logger('StatusCheckScheduler')

/**
 * The lease name for the singleton sweep.
 *
 * `ControlPlaneLeaderService` already owns the platform's advisory-lock election; a duty
 * with its own name gets its own key on the same mechanism, so the status sweep never
 * competes with the supervisor lease held by another process.
 */
export const STATUS_CHECK_SWEEP_LEASE = 'fleet/status-check-scheduler'

/**
 * The one-shot sweep: acquire the fleet-wide sweep lease, then run one sweep.
 *
 * The standalone worker task `status-checks-sweep` calls this once per run. Only the
 * lease holder probes, so replicas cannot double-probe; a follower's failed acquire is
 * a normal skip, not a sweep failure.
 */
export function statusCheckSweep(): Effect.Effect<
    void,
    unknown,
    | ControlPlaneLeaderService
    | StatusChecksService
    | StatusCheckRepository
    | StatusCheckTargets
    | StatusCheckProbe
    | DatabasePort
> {
    return Effect.gen(function* () {
        const leader = yield* ControlPlaneLeaderService
        // `tryAcquire` also pings a held session, so a dead leader connection is
        // detected on the next tick instead of being trusted because a local flag says
        // "leader". A follower's failed attempt is a normal skip, not a sweep failure.
        const leading = yield* leader.tryAcquire(STATUS_CHECK_SWEEP_LEASE).pipe(
            Effect.tap(() =>
                Effect.sync(() => {
                    lastLeaseFailure = null
                })
            ),
            Effect.catch((error) =>
                Effect.sync(() => {
                    const cause = sanitizeCause(error)
                    const message = `Status check sweep lease acquire failed: ${cause}`
                    if (message !== lastLeaseFailure) {
                        leaseLogger.warn(message)
                        lastLeaseFailure = message
                    }
                    return false
                })
            )
        )
        if (!leading) return
        const service = yield* StatusChecksService
        yield* service.runOnce()
    })
}
