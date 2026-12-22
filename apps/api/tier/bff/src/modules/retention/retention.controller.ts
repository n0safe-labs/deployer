import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffRetentionContract } from '@deployer/bff-contracts/modules/retention/retention'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RuntimeLogRetentionService } from './retention.service'

const contract = bffRetentionContract

/** Reads are available to platform operators as well as admins. */
export const RETENTION_READ_ROLES = ['superAdmin', 'admin', 'operator'] as const
/** Policy writes and destructive/manual enforcement stay with admins. */
export const RETENTION_ADMIN_ROLES = ['superAdmin', 'admin'] as const

const READ_DELEGATED =
    'the BFF owns the tenant-scoped runtime-log retention policy, run ledger and archive dependency status; it reads the tenant from the authenticated session and never accepts a caller-supplied organization id'

const WRITE_DELEGATED =
    'the BFF validates policy bounds and role ceiling, persists the tenant-scoped policy or run ledger row and enforces archive/dependency refusals without deleting on a missing sink'

/**
 * Runtime-log retention (`/retention/runtime-logs/*`).
 *
 * Exactly one access* middleware (`accessDelegated`) runs on every procedure
 * after authentication and the platform role ceiling. Tenant scope is always
 * `currentOrganizationId()` inside the service.
 */
@Controller()
export class RuntimeLogRetentionController {
    @Implement(contract.policies.list)
    listPolicies() {
        return procedure(contract.policies.list)
            .use(requireAuth())
            .use(requirePlatformRole([...RETENTION_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const service = yield* RuntimeLogRetentionService
                return yield* service.listPolicies()
            })
    }

    @Implement(contract.policies.get)
    getPolicy() {
        return procedure(contract.policies.get)
            .use(requireAuth())
            .use(requirePlatformRole([...RETENTION_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeLogRetentionService
                return yield* service.getPolicy(input.params.id)
            })
    }

    @Implement(contract.policies.upsert)
    upsertPolicy() {
        return procedure(contract.policies.upsert)
            .use(requireAuth())
            .use(requirePlatformRole([...RETENTION_ADMIN_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* RuntimeLogRetentionService
                const { user } = context.auth.requireAuth()
                return yield* service.upsertPolicy(input, user.id)
            })
    }

    @Implement(contract.policies.delete)
    deletePolicy() {
        return procedure(contract.policies.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...RETENTION_ADMIN_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeLogRetentionService
                return yield* service.deletePolicy(input.params.id)
            })
    }

    @Implement(contract.status)
    status() {
        return procedure(contract.status)
            .use(requireAuth())
            .use(requirePlatformRole([...RETENTION_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const service = yield* RuntimeLogRetentionService
                return yield* service.status()
            })
    }

    @Implement(contract.runs.list)
    listRuns() {
        return procedure(contract.runs.list)
            .use(requireAuth())
            .use(requirePlatformRole([...RETENTION_READ_ROLES]))
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeLogRetentionService
                return yield* service.listRuns(input.query)
            })
    }

    @Implement(contract.enforce)
    enforce() {
        return procedure(contract.enforce)
            .use(requireAuth())
            .use(requirePlatformRole([...RETENTION_ADMIN_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* RuntimeLogRetentionService
                const { user } = context.auth.requireAuth()
                return yield* service.enforce({
                    ...(input.policyId === undefined
                        ? {}
                        : { policyId: input.policyId }),
                    ...(input.projectId === undefined
                        ? {}
                        : { projectId: input.projectId }),
                    ...(input.serviceId === undefined
                        ? {}
                        : { serviceId: input.serviceId }),
                    ...(input.scope === undefined
                        ? {}
                        : { scope: input.scope }),
                    ...(input.batchSize === undefined
                        ? {}
                        : { batchSize: input.batchSize }),
                    ...(input.maxBatches === undefined
                        ? {}
                        : { maxBatches: input.maxBatches }),
                    trigger: 'manual',
                    actorId: user.id,
                })
            })
    }

    @Implement(contract.dryRun)
    dryRun() {
        return procedure(contract.dryRun)
            .use(requireAuth())
            .use(requirePlatformRole([...RETENTION_ADMIN_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ context, input }) {
                const service = yield* RuntimeLogRetentionService
                const { user } = context.auth.requireAuth()
                return yield* service.enforce({
                    ...(input.policyId === undefined
                        ? {}
                        : { policyId: input.policyId }),
                    ...(input.projectId === undefined
                        ? {}
                        : { projectId: input.projectId }),
                    ...(input.serviceId === undefined
                        ? {}
                        : { serviceId: input.serviceId }),
                    ...(input.scope === undefined
                        ? {}
                        : { scope: input.scope }),
                    ...(input.batchSize === undefined
                        ? {}
                        : { batchSize: input.batchSize }),
                    ...(input.maxBatches === undefined
                        ? {}
                        : { maxBatches: input.maxBatches }),
                    trigger: 'dry_run',
                    dryRun: true,
                    actorId: user.id,
                })
            })
    }
}
