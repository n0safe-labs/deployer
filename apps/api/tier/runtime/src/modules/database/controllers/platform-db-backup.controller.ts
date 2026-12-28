import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import type { PlatformRole } from '@deployer/auth'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { platformDbBackupContract } from '@deployer/runtime-contracts'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import {
    PLATFORM_DB_BACKUP_ROLES,
    PlatformDbBackupService,
} from '../services/platform-db-backup/platform-db-backup.service'

const PLATFORM_SCOPE_REASON =
    'platform database backups are platform-administrator operations with no project scope; the route gate and the backup service both require a platform operator role before listing, dumping, restoring or deleting'

/**
 * The platform's own database backups (`/backups` in the BFF).
 *
 * The route-level role gate and the service's own re-check are deliberate: the
 * runtime is a separate process, so neither side alone is the authority. A
 * restore is destructive and is refused by the service unless `confirm: true`.
 */
@Controller()
export class PlatformDbBackupController {
    private static roleOf(context: unknown): PlatformRole | null {
        const auth =
            context !== null && typeof context === 'object'
                ? (
                      context as {
                          auth?: { user?: { role?: unknown } | null }
                      }
                  ).auth
                : undefined
        const role = auth?.user?.role
        return typeof role === 'string' &&
            PLATFORM_DB_BACKUP_ROLES.includes(role as PlatformRole)
            ? (role as PlatformRole)
            : null
    }

    @Implement(platformDbBackupContract.list)
    list() {
        return procedure(platformDbBackupContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDelegated(PLATFORM_SCOPE_REASON))
            .effect(function* ({ context }) {
                const backups = yield* PlatformDbBackupService
                return yield* backups.listBackups({
                    requesterPlatformRole:
                        PlatformDbBackupController.roleOf(context),
                })
            })
    }

    @Implement(platformDbBackupContract.create)
    create() {
        return procedure(platformDbBackupContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDelegated(PLATFORM_SCOPE_REASON))
            .effect(function* ({ context }) {
                const backups = yield* PlatformDbBackupService
                return yield* backups.createBackup({
                    requesterPlatformRole:
                        PlatformDbBackupController.roleOf(context),
                })
            })
    }

    @Implement(platformDbBackupContract.download)
    download() {
        return procedure(platformDbBackupContract.download)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDelegated(PLATFORM_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const backups = yield* PlatformDbBackupService
                return yield* backups.downloadBackup({
                    backupId: input.params.backupId,
                    requesterPlatformRole:
                        PlatformDbBackupController.roleOf(context),
                })
            })
    }

    @Implement(platformDbBackupContract.restore)
    restore() {
        return procedure(platformDbBackupContract.restore)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDelegated(PLATFORM_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const backups = yield* PlatformDbBackupService
                return yield* backups.restoreBackup({
                    backupId: input.params.backupId,
                    confirm: input.body.confirm,
                    requesterPlatformRole:
                        PlatformDbBackupController.roleOf(context),
                })
            })
    }

    @Implement(platformDbBackupContract.copy)
    copy() {
        return procedure(platformDbBackupContract.copy)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDelegated(PLATFORM_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const backups = yield* PlatformDbBackupService
                return yield* backups.copyToDestination({
                    backupId: input.params.backupId,
                    requesterPlatformRole:
                        PlatformDbBackupController.roleOf(context),
                })
            })
    }

    @Implement(platformDbBackupContract.drill)
    drill() {
        return procedure(platformDbBackupContract.drill)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDelegated(PLATFORM_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const backups = yield* PlatformDbBackupService
                return yield* backups.drillBackup({
                    backupId: input.params.backupId,
                    requesterPlatformRole:
                        PlatformDbBackupController.roleOf(context),
                })
            })
    }

    @Implement(platformDbBackupContract.delete)
    delete() {
        return procedure(platformDbBackupContract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES]))
            .use(accessDelegated(PLATFORM_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const backups = yield* PlatformDbBackupService
                return yield* backups.deleteBackup({
                    backupId: input.params.backupId,
                    requesterPlatformRole:
                        PlatformDbBackupController.roleOf(context),
                })
            })
    }
}
