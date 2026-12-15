import { Cause, Effect, Option } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    FleetHistoryRepository,
    type NewServiceOperation,
} from '../../repositories/fleet-history.repository'

/**
 * Record a service operation when the repository and database are in context.
 *
 * Provenance must never fail or undo an engine mutation that already succeeded,
 * so missing collaborators are a no-op and write failures are logged.
 */
export function recordServiceOperationBestEffort(
    input: NewServiceOperation
): Effect.Effect<void> {
    return Effect.gen(function* () {
        const repo = yield* Effect.serviceOption(FleetHistoryRepository)
        if (Option.isNone(repo)) return
        const database = yield* Effect.serviceOption(DatabasePort)
        if (Option.isNone(database)) return
        const actor = yield* Effect.serviceOption(CurrentActor)
        const actorId =
            input.actorId !== undefined
                ? input.actorId
                : Option.isSome(actor)
                  ? actor.value.id
                  : null

        yield* repo.value
            .recordServiceOperation({
                ...input,
                actorId,
                actorName: input.actorName ?? null,
            })
            .pipe(
                Effect.provideService(DatabasePort, database.value),
                Effect.catchCause((cause) =>
                    Cause.hasInterrupts(cause)
                        ? Effect.failCause(cause as Cause.Cause<never>)
                        : Effect.logWarning(
                              `Service operation provenance record failed: ${Cause.pretty(cause)}`
                          )
                )
            )
    })
}
