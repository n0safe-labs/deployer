import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { runtimeAppGovernanceContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RuntimeAppGovernanceService } from '../services/runtime-app-governance.service'

const GOVERNANCE_ROLES = ['superAdmin', 'admin'] as const
const DELEGATED =
    'runtime governance is platform configuration; the BFF derives the tenant from the request context, re-checks the platform role and forwards the caller to the runtime service that owns persistence and the node-agent admin link'

function retentionDryRun(input: unknown): boolean {
    if (typeof input !== 'object' || input === null) return false
    if ('dryRun' in input && typeof input.dryRun === 'boolean') {
        return input.dryRun
    }
    if ('body' in input) return retentionDryRun(input.body)
    return false
}

@Controller()
export class RuntimeAppGovernanceController {
    @Implement(runtimeAppGovernanceContract.quotaPolicies.list)
    listQuotaPolicies() {
        return procedure(runtimeAppGovernanceContract.quotaPolicies.list)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.listQuotaPolicies(input.query ?? {})
            })
    }

    @Implement(runtimeAppGovernanceContract.quotaPolicies.get)
    getQuotaPolicy() {
        return procedure(runtimeAppGovernanceContract.quotaPolicies.get)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.getQuotaPolicy(input.params.id)
            })
    }

    @Implement(runtimeAppGovernanceContract.quotaPolicies.create)
    createQuotaPolicy() {
        return procedure(runtimeAppGovernanceContract.quotaPolicies.create)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.createQuotaPolicy(
                    context.auth.requireAuth().user.id,
                    input.body
                )
            })
    }

    @Implement(runtimeAppGovernanceContract.quotaPolicies.update)
    updateQuotaPolicy() {
        return procedure(runtimeAppGovernanceContract.quotaPolicies.update)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.updateQuotaPolicy(
                    context.auth.requireAuth().user.id,
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(runtimeAppGovernanceContract.quotaPolicies.delete)
    deleteQuotaPolicy() {
        return procedure(runtimeAppGovernanceContract.quotaPolicies.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.deleteQuotaPolicy(
                    input.params.id,
                    input.query.revision
                )
            })
    }

    @Implement(runtimeAppGovernanceContract.quotaEffective)
    effectiveQuotaPolicy() {
        return procedure(runtimeAppGovernanceContract.quotaEffective)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.effectiveQuotaPolicy(input.query ?? {})
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.verify)
    verifyAudit() {
        return procedure(runtimeAppGovernanceContract.audit.verify)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.verifyAudit(input.body?.nodeId)
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.export)
    exportAudit() {
        return procedure(runtimeAppGovernanceContract.audit.export)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.exportAudit(
                    context.auth.requireAuth().user.id,
                    input.body?.nodeId
                )
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.checkpoints.list)
    listAuditCheckpoints() {
        return procedure(runtimeAppGovernanceContract.audit.checkpoints.list)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.listAuditCheckpoints(input.query?.nodeId)
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.checkpoints.create)
    createAuditCheckpoint() {
        return procedure(runtimeAppGovernanceContract.audit.checkpoints.create)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.createAuditCheckpoint(
                    context.auth.requireAuth().user.id,
                    input.body?.nodeId
                )
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.retention.policyGet)
    getRetentionPolicy() {
        return procedure(runtimeAppGovernanceContract.audit.retention.policyGet)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.getRetentionPolicy(input.query?.nodeId)
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.retention.policySet)
    setRetentionPolicy() {
        return procedure(runtimeAppGovernanceContract.audit.retention.policySet)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.setRetentionPolicy(
                    context.auth.requireAuth().user.id,
                    input.body
                )
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.retention.stats)
    retentionStats() {
        return procedure(runtimeAppGovernanceContract.audit.retention.stats)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.retentionStats(input.query?.nodeId)
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.retention.apply)
    applyRetention() {
        return procedure(runtimeAppGovernanceContract.audit.retention.apply)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.applyRetention(
                    context.auth.requireAuth().user.id,
                    input.body
                )
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.verifyAll)
    verifyAuditAll() {
        return procedure(runtimeAppGovernanceContract.audit.verifyAll)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.verifyAuditAll()
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.exportAll)
    exportAuditAll() {
        return procedure(runtimeAppGovernanceContract.audit.exportAll)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.exportAuditAll(
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.checkpointsAll.list)
    listAuditCheckpointsAll() {
        return procedure(runtimeAppGovernanceContract.audit.checkpointsAll.list)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.listAuditCheckpointsAll()
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.checkpointsAll.create)
    createAuditCheckpointAll() {
        return procedure(
            runtimeAppGovernanceContract.audit.checkpointsAll.create
        )
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.createAuditCheckpointAll(
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.retentionStatsAll)
    retentionStatsAll() {
        return procedure(runtimeAppGovernanceContract.audit.retentionStatsAll)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.retentionStatsAll()
            })
    }

    @Implement(runtimeAppGovernanceContract.audit.retentionApplyAll)
    retentionApplyAll() {
        return procedure(runtimeAppGovernanceContract.audit.retentionApplyAll)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.retentionApplyAll(
                    context.auth.requireAuth().user.id,
                    { dryRun: retentionDryRun(input) }
                )
            })
    }
}
