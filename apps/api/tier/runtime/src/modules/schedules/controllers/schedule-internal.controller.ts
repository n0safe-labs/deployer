import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { runtimeInternalContract } from '@deployer/runtime-contracts'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import {
    DatabasePort,
    databaseTransaction,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { ServiceScheduleRepository } from '../repositories/service-schedule.repository'

/**
 * Runtime owns `service_schedules`; project transfer imports schedules through
 * this peer contract instead of writing runtime's table. The signed system-actor
 * claim has audience `runtime`, so a token minted for another service cannot be
 * replayed here.
 */
const DELEGATED_REASON =
    'runtime owns service_schedules; project transfer imports schedules through this peer contract, and the system actor audience is runtime'

@Controller()
export class ScheduleInternalController {
    @Implement(runtimeInternalContract.importSchedules)
    importSchedules() {
        return procedure(runtimeInternalContract.importSchedules)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const schedules = yield* ServiceScheduleRepository
                const database = yield* DatabasePort
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        for (const schedule of input.schedules) {
                            yield* schedules.create({
                                serviceId: input.serviceId,
                                name: schedule.name,
                                enabled: schedule.enabled,
                                kind: schedule.kind,
                                expression: schedule.expression,
                                timezone: schedule.timezone,
                                overlap: schedule.overlap,
                                command: schedule.command,
                                steps: schedule.steps,
                                retries: schedule.retries,
                                missedRunPolicy: 'run_once',
                                retryBackoffSeconds: 0,
                                timeoutSeconds: schedule.timeoutSeconds,
                                ttlSeconds: schedule.ttlSeconds,
                            })
                        }
                        return { imported: input.schedules.length }
                    }).pipe(
                        Effect.provideService(DatabasePort, {
                            db: tx,
                        } as unknown as DatabaseShape)
                    )
                ).pipe(Effect.orDie)
            })
    }
}
