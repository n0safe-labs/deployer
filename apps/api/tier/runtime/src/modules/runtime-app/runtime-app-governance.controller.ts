import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { runtimeGovernanceContract } from '@deployer/runtime-contracts'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RuntimeAppGovernanceService } from './runtime-app-governance.service'

const GOVERNANCE_ROLES = ['superAdmin', 'admin'] as const
const DELEGATED =
    'the runtime service owns runtime governance persistence and node-agent admin access; the platform role is re-checked here and the organization comes from the trusted BFF call'

@Controller()
export class RuntimeAppGovernanceController {
    @Implement(runtimeGovernanceContract.quota.list)
    quotaList() {
        return procedure(runtimeGovernanceContract.quota.list)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                const query = input.query
                return yield* service.quotaList(query.organizationId, {
                    ...(query.scopeKind === undefined
                        ? {}
                        : { scopeKind: query.scopeKind }),
                    ...(query.projectId === undefined
                        ? {}
                        : { projectId: query.projectId }),
                    ...(query.serviceId === undefined
                        ? {}
                        : { serviceId: query.serviceId }),
                    ...(query.workloadId === undefined
                        ? {}
                        : { workloadId: query.workloadId }),
                    ...(query.enabled === undefined
                        ? {}
                        : { enabled: query.enabled }),
                })
            })
    }

    @Implement(runtimeGovernanceContract.quota.get)
    quotaGet() {
        return procedure(runtimeGovernanceContract.quota.get)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.quotaGet(
                    input.query.organizationId,
                    input.params.id
                )
            })
    }

    @Implement(runtimeGovernanceContract.quota.create)
    quotaCreate() {
        return procedure(runtimeGovernanceContract.quota.create)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.quotaCreate(
                    input.organizationId,
                    input.actorId,
                    {
                        scopeKind: input.scopeKind,
                        projectId: input.projectId,
                        environmentId: input.environmentId,
                        serviceId: input.serviceId,
                        workloadId: input.workloadId,
                        limits: input.limits,
                        enabled: input.enabled,
                    }
                )
            })
    }

    @Implement(runtimeGovernanceContract.quota.update)
    quotaUpdate() {
        return procedure(runtimeGovernanceContract.quota.update)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.quotaUpdate(
                    input.body.organizationId,
                    input.body.actorId,
                    input.params.id,
                    {
                        ...(input.body.limits === undefined
                            ? {}
                            : { limits: input.body.limits }),
                        ...(input.body.enabled === undefined
                            ? {}
                            : { enabled: input.body.enabled }),
                        revision: input.body.revision,
                    }
                )
            })
    }

    @Implement(runtimeGovernanceContract.quota.delete)
    quotaDelete() {
        return procedure(runtimeGovernanceContract.quota.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.quotaDelete(
                    input.query.organizationId,
                    input.params.id,
                    input.query.revision
                )
            })
    }

    @Implement(runtimeGovernanceContract.quota.effective)
    quotaEffective() {
        return procedure(runtimeGovernanceContract.quota.effective)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                const query = input.query
                return yield* service.quotaEffective(query.organizationId, {
                    ...(query.projectId === undefined
                        ? {}
                        : { projectId: query.projectId }),
                    ...(query.environmentId === undefined
                        ? {}
                        : { environmentId: query.environmentId }),
                    ...(query.serviceId === undefined
                        ? {}
                        : { serviceId: query.serviceId }),
                    ...(query.workloadId === undefined
                        ? {}
                        : { workloadId: query.workloadId }),
                })
            })
    }

    @Implement(runtimeGovernanceContract.audit.verify)
    auditVerify() {
        return procedure(runtimeGovernanceContract.audit.verify)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                const body = input.body
                return yield* service.auditVerify(
                    body.organizationId,
                    body.nodeId
                )
            })
    }

    @Implement(runtimeGovernanceContract.audit.export)
    auditExport() {
        return procedure(runtimeGovernanceContract.audit.export)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                const body = input.body
                return yield* service.auditExport(
                    body.organizationId,
                    body.actorId,
                    body.nodeId
                )
            })
    }

    @Implement(runtimeGovernanceContract.audit.checkpoints.list)
    auditCheckpointsList() {
        return procedure(runtimeGovernanceContract.audit.checkpoints.list)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.auditCheckpointsList(
                    input.query.organizationId,
                    input.query.nodeId
                )
            })
    }

    @Implement(runtimeGovernanceContract.audit.checkpoints.create)
    auditCheckpointCreate() {
        return procedure(runtimeGovernanceContract.audit.checkpoints.create)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                const body = input.body
                return yield* service.auditCheckpointCreate(
                    body.organizationId,
                    body.actorId,
                    body.nodeId
                )
            })
    }

    @Implement(runtimeGovernanceContract.audit.retention.policyGet)
    retentionPolicyGet() {
        return procedure(runtimeGovernanceContract.audit.retention.policyGet)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.retentionPolicyGet(
                    input.query.organizationId,
                    input.query.nodeId
                )
            })
    }

    @Implement(runtimeGovernanceContract.audit.retention.policySet)
    retentionPolicySet() {
        return procedure(runtimeGovernanceContract.audit.retention.policySet)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                const body = input.body
                return yield* service.retentionPolicySet(
                    body.organizationId,
                    body.actorId,
                    {
                        ...(body.nodeId === undefined
                            ? {}
                            : { nodeId: body.nodeId }),
                        ...(body.maxAgeMs === undefined
                            ? {}
                            : { maxAgeMs: body.maxAgeMs }),
                        ...(body.maxEvents === undefined
                            ? {}
                            : { maxEvents: body.maxEvents }),
                        ...(body.maxBytes === undefined
                            ? {}
                            : { maxBytes: body.maxBytes }),
                        enabled: body.enabled,
                        ...(body.revision === undefined
                            ? {}
                            : { revision: body.revision }),
                    }
                )
            })
    }

    @Implement(runtimeGovernanceContract.audit.retention.stats)
    retentionStats() {
        return procedure(runtimeGovernanceContract.audit.retention.stats)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.retentionStats(
                    input.query.organizationId,
                    input.query.nodeId
                )
            })
    }

    @Implement(runtimeGovernanceContract.audit.retention.apply)
    retentionApply() {
        return procedure(runtimeGovernanceContract.audit.retention.apply)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                const body = input.body
                return yield* service.retentionApply(
                    body.organizationId,
                    body.actorId,
                    {
                        ...(body.nodeId === undefined
                            ? {}
                            : { nodeId: body.nodeId }),
                        dryRun: body.dryRun,
                    }
                )
            })
    }

    @Implement(runtimeGovernanceContract.audit.verifyAll)
    auditVerifyAll() {
        return procedure(runtimeGovernanceContract.audit.verifyAll)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.auditVerifyAll(input.body.organizationId)
            })
    }

    @Implement(runtimeGovernanceContract.audit.exportAll)
    auditExportAll() {
        return procedure(runtimeGovernanceContract.audit.exportAll)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.auditExportAll(
                    input.body.organizationId,
                    input.body.actorId
                )
            })
    }

    @Implement(runtimeGovernanceContract.audit.checkpointsAll.list)
    auditCheckpointsListAll() {
        return procedure(runtimeGovernanceContract.audit.checkpointsAll.list)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.auditCheckpointsListAll(
                    input.query.organizationId
                )
            })
    }

    @Implement(runtimeGovernanceContract.audit.checkpointsAll.create)
    auditCheckpointCreateAll() {
        return procedure(runtimeGovernanceContract.audit.checkpointsAll.create)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.auditCheckpointCreateAll(
                    input.body.organizationId,
                    input.body.actorId
                )
            })
    }

    @Implement(runtimeGovernanceContract.audit.retentionStatsAll)
    retentionStatsAll() {
        return procedure(runtimeGovernanceContract.audit.retentionStatsAll)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.retentionStatsAll(
                    input.query.organizationId
                )
            })
    }

    @Implement(runtimeGovernanceContract.audit.retentionApplyAll)
    retentionApplyAll() {
        return procedure(runtimeGovernanceContract.audit.retentionApplyAll)
            .use(requireAuth())
            .use(requirePlatformRole([...GOVERNANCE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* RuntimeAppGovernanceService
                return yield* service.retentionApplyAll(
                    input.body.organizationId,
                    input.body.actorId,
                    { dryRun: input.body.dryRun }
                )
            })
    }
}
