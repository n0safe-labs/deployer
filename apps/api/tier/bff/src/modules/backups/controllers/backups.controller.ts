import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@/core/modules/auth/orpc/middlewares'

import { BackupScheduleService } from '../services/backup-schedule.service'
import { BackupsService } from '../services/backups.service'

/** The existing platform-administration gate; `audit:read` alone is not enough. */
const PLATFORM_BACKUP_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the runtime owns the platform database dump, archive volume, retention and restore refusal; the BFF forwards the caller credentials'

const DELEGATED_SCHEDULE =
    'the BFF stores the control-plane schedule and its attempt ledger in the platform database; the runtime remains the only actor that writes archives, and a scheduled tick is refused when the BFF has no background credential'

const contract = bffContract.backups

/**
 * Platform database backups (`/backups`).
 *
 * Every procedure is a platform administrator/operator operation. The runtime
 * re-checks the role on the leg it receives, so a BFF mistake cannot bypass it;
 * a restore additionally requires `confirm: true` in the body.
 */
@Controller()
export class BackupsController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_BACKUP_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const backups = yield* BackupsService
                return yield* backups.list()
            })
    }

    @Implement(contract.create)
    create() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_BACKUP_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const backups = yield* BackupsService
                return yield* backups.create()
            })
    }

    @Implement(contract.download)
    download() {
        return procedure(contract.download)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_BACKUP_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const backups = yield* BackupsService
                return yield* backups.download(
                    (input).params.backupId
                )
            })
    }

    @Implement(contract.restore)
    restore() {
        return procedure(contract.restore)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_BACKUP_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const backups = yield* BackupsService
                return yield* backups.restore(
                    (input as { params: { backupId: string } }).params.backupId,
                    input.body.confirm
                )
            })
    }

    @Implement(contract.copy)
    copy() {
        return procedure(contract.copy)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_BACKUP_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const backups = yield* BackupsService
                return yield* backups.copy(
                    (input).params.backupId
                )
            })
    }

    @Implement(contract.drill)
    drill() {
        return procedure(contract.drill)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_BACKUP_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const backups = yield* BackupsService
                return yield* backups.drill(
                    (input).params.backupId
                )
            })
    }

    @Implement(contract.delete)
    delete() {
        return procedure(contract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_BACKUP_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const backups = yield* BackupsService
                return yield* backups.delete(
                    (input).params.backupId
                )
            })
    }

    /** The stored schedule and the scheduler's last observations. */
    @Implement(contract.schedule)
    schedule() {
        return procedure(contract.schedule)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_BACKUP_ROLES]))
            .use(accessDelegated(DELEGATED_SCHEDULE))
            .effect(function* () {
                const schedules = yield* BackupScheduleService
                return yield* schedules.get()
            })
    }

    /**
     * Replace the schedule.
     *
     * The actor is the authenticated user, read here because this layer is the
     * only one holding the session; the body's values are the whole schedule and
     * are revalidated by the service, so a direct call cannot widen a bound.
     */
    @Implement(contract.updateSchedule)
    updateSchedule() {
        return procedure(contract.updateSchedule)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_BACKUP_ROLES]))
            .use(accessDelegated(DELEGATED_SCHEDULE))
            .effect(function* ({ context, input }) {
                const schedules = yield* BackupScheduleService
                return yield* schedules.update(
                    input,
                    context.auth.requireAuth().user.id
                )
            })
    }

    /** The control plane's attempt ledger, newest first. */
    @Implement(contract.runs)
    runs() {
        return procedure(contract.runs)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_BACKUP_ROLES]))
            .use(accessDelegated(DELEGATED_SCHEDULE))
            .effect(function* ({ input }) {
                const schedules = yield* BackupScheduleService
                return yield* schedules.listRuns(input.query.limit)
            })
    }
}
