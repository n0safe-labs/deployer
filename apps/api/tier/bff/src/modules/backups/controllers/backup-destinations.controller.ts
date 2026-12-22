import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { backupDestinationsContract } from '@deployer/bff-contracts/modules/backups/backup-destinations'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { platformAuditActor } from '../../platform-audit/platform-audit.actor'
import { BackupDestinationsService } from '../services/backup-destinations/backup-destinations.service'

/** Destination reads and connection tests: platform operators and admins. */
export const BACKUP_DESTINATION_READ_ROLES = [
    'superAdmin',
    'admin',
    'operator',
] as const

/** Destination definitions, sealed credentials and schedule binding: admins only. */
export const BACKUP_DESTINATION_WRITE_ROLES = ['superAdmin', 'admin'] as const

const READ_DELEGATED =
    'the BFF resolves the tenant from the authenticated session, scopes backup destination reads/tests to it, never returns sealed credentials, and delegates the real adapter probe to the runtime'

const WRITE_DELEGATED =
    'the BFF resolves the tenant from the authenticated session, validates destination config and schedule bindings inside that organization, never accepts a caller-supplied organization id, and never returns the secret'

const contract = backupDestinationsContract

/**
 * Managed backup destinations (`/backup-destinations`) and the platform backup
 * schedule's destination binding (`/backups/schedule/destination`).
 *
 * Every procedure declares exactly one access middleware (`accessDelegated`).
 * Tenant scope is always `currentOrganizationId()` inside the service; a
 * destination id from another organization is hidden as 404.
 */
@Controller()
export class BackupDestinationsController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...BACKUP_DESTINATION_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* BackupDestinationsService
                return yield* service.list(input.query ?? {})
            })
    }

    @Implement(contract.get)
    get() {
        return procedure(contract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...BACKUP_DESTINATION_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* BackupDestinationsService
                return yield* service.get(input.params.id)
            })
    }

    @Implement(contract.create)
    create() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...BACKUP_DESTINATION_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* BackupDestinationsService
                return yield* service.create(
                    platformAuditActor(context.auth.requireAuth().user),
                    input
                )
            })
    }

    @Implement(contract.update)
    update() {
        return procedure(contract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...BACKUP_DESTINATION_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* BackupDestinationsService
                return yield* service.update(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(contract.delete)
    delete() {
        return procedure(contract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...BACKUP_DESTINATION_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* BackupDestinationsService
                return yield* service.remove(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.query ?? {}
                )
            })
    }

    @Implement(contract.test)
    test() {
        return procedure(contract.test)
            .use(requireAuth())
            .use(requirePlatformRole([...BACKUP_DESTINATION_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* BackupDestinationsService
                return yield* service.test(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.id
                )
            })
    }

    @Implement(contract.scheduleDestination)
    scheduleDestination() {
        return procedure(contract.scheduleDestination)
            .use(requireAuth())
            .use(requirePlatformRole([...BACKUP_DESTINATION_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const service = yield* BackupDestinationsService
                return yield* service.scheduleDestination()
            })
    }

    @Implement(contract.setScheduleDestination)
    setScheduleDestination() {
        return procedure(contract.setScheduleDestination)
            .use(requireAuth())
            .use(requirePlatformRole([...BACKUP_DESTINATION_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* BackupDestinationsService
                return yield* service.setScheduleDestination(
                    platformAuditActor(context.auth.requireAuth().user),
                    input
                )
            })
    }
}
