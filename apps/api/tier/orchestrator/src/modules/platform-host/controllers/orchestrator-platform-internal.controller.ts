import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import type { CoreEventScope } from '@deployer/contracts-entities'
import { orchestratorPlatformInternalContract } from '@deployer/orchestrator-contracts'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { PlatformControlStore } from '@deployer/shared/core/modules/database/database.module'
import { DatabaseProbeService } from '@deployer/shared/core/modules/database/services/database-probe.service'

import { PlatformBackupRepository } from '../repositories/platform-backup.repository'
import { PlatformGovernanceRepository } from '../repositories/platform-governance.repository'
import { PlatformUpgradeRepository } from '../repositories/platform-upgrade.repository'

/**
 * The orchestrator owns and hosts the platform-table control surface (config,
 * plans, retention, legal holds, leases, event logs/streams and app instances).
 * Peers reach it over the internal mesh with a signed system-actor claim; the
 * shared-table/system-actor trust boundary is enforced by that claim alone.
 * Config procedures are per-key only (prefix enumeration is limited to
 * `authz.mode.`), and no config value or secret is ever logged here.
 */
const DELEGATED_REASON =
    'orchestrator owns and hosts the platform-table control surface; peers present a signed system-actor claim and this host trusts that shared-table/system-actor boundary, never logging config values or secrets and allowing only per-key config access (plus the authz.mode. prefix)'

@Controller()
export class OrchestratorPlatformInternalController {
    @Implement(orchestratorPlatformInternalContract.getConfig)
    getConfig() {
        return procedure(orchestratorPlatformInternalContract.getConfig)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                return yield* store.getConfig(input.key)
            })
    }

    @Implement(orchestratorPlatformInternalContract.upsertConfig)
    upsertConfig() {
        return procedure(orchestratorPlatformInternalContract.upsertConfig)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                return yield* store.upsertConfig({
                    key: input.key,
                    value: input.value,
                    ...(input.description === undefined
                        ? {}
                        : { description: input.description }),
                    ...(input.updatedBy === undefined
                        ? {}
                        : { updatedBy: input.updatedBy }),
                })
            })
    }

    @Implement(orchestratorPlatformInternalContract.deleteConfig)
    deleteConfig() {
        return procedure(orchestratorPlatformInternalContract.deleteConfig)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                return yield* store.deleteConfig(input.key)
            })
    }

    @Implement(orchestratorPlatformInternalContract.listConfigByPrefix)
    listConfigByPrefix() {
        return procedure(
            orchestratorPlatformInternalContract.listConfigByPrefix
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                return yield* store.listConfigByPrefix(input.prefix)
            })
    }

    @Implement(orchestratorPlatformInternalContract.getPlatformPlan)
    getPlatformPlan() {
        return procedure(orchestratorPlatformInternalContract.getPlatformPlan)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                return yield* store.getPlatformPlan(input.planId)
            })
    }

    @Implement(orchestratorPlatformInternalContract.getRetentionPolicy)
    getRetentionPolicy() {
        return procedure(
            orchestratorPlatformInternalContract.getRetentionPolicy
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                return yield* store.getRetentionPolicy(input.scope)
            })
    }

    @Implement(orchestratorPlatformInternalContract.listSchemaVersions)
    listSchemaVersions() {
        return procedure(orchestratorPlatformInternalContract.listSchemaVersions)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const store = yield* PlatformControlStore
                return yield* store.listSchemaVersions()
            })
    }

    @Implement(orchestratorPlatformInternalContract.listSeedVersions)
    listSeedVersions() {
        return procedure(orchestratorPlatformInternalContract.listSeedVersions)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const store = yield* PlatformControlStore
                return yield* store.listSeedVersions()
            })
    }

    @Implement(orchestratorPlatformInternalContract.recordLeaseAcquired)
    recordLeaseAcquired() {
        return procedure(
            orchestratorPlatformInternalContract.recordLeaseAcquired
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                yield* store.recordLeaseAcquired(input)
                return { ok: true as const }
            })
    }

    @Implement(orchestratorPlatformInternalContract.recordLeaseRenewed)
    recordLeaseRenewed() {
        return procedure(orchestratorPlatformInternalContract.recordLeaseRenewed)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                yield* store.recordLeaseRenewed(input)
                return { ok: true as const }
            })
    }

    @Implement(orchestratorPlatformInternalContract.recordLeaseReleased)
    recordLeaseReleased() {
        return procedure(
            orchestratorPlatformInternalContract.recordLeaseReleased
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                yield* store.recordLeaseReleased(input)
                return { ok: true as const }
            })
    }

    @Implement(orchestratorPlatformInternalContract.appendEventLogs)
    appendEventLogs() {
        return procedure(orchestratorPlatformInternalContract.appendEventLogs)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                return yield* store.appendCoreEventLogs(input.logs)
            })
    }

    @Implement(
        orchestratorPlatformInternalContract.findRecentEventLogsByEventKey
    )
    findRecentEventLogsByEventKey() {
        return procedure(
            orchestratorPlatformInternalContract.findRecentEventLogsByEventKey
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                const rows =
                    yield* store.findRecentCoreEventLogsByEventKey(input)
                return { rows }
            })
    }

    @Implement(
        orchestratorPlatformInternalContract.findRecentEventLogsByEventName
    )
    findRecentEventLogsByEventName() {
        return procedure(
            orchestratorPlatformInternalContract.findRecentEventLogsByEventName
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                const rows =
                    yield* store.findRecentCoreEventLogsByEventName(input)
                return { rows }
            })
    }

    @Implement(orchestratorPlatformInternalContract.listEventStreams)
    listEventStreams() {
        return procedure(orchestratorPlatformInternalContract.listEventStreams)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                const page = yield* store.listCoreEventStreams(input.query)
                return {
                    ...page,
                    data: page.data.map((row) => ({
                        ...row,
                        scope: row.scope as CoreEventScope,
                    })),
                }
            })
    }

    @Implement(orchestratorPlatformInternalContract.findEventStreamById)
    findEventStreamById() {
        return procedure(
            orchestratorPlatformInternalContract.findEventStreamById
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                const row = yield* store.findCoreEventStreamById(input.id)
                return row === null
                    ? null
                    : { ...row, scope: row.scope as CoreEventScope }
            })
    }

    @Implement(orchestratorPlatformInternalContract.createAppInstance)
    createAppInstance() {
        return procedure(orchestratorPlatformInternalContract.createAppInstance)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                return yield* store.createAppInstance(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.findAppInstanceByTokenHash)
    findAppInstanceByTokenHash() {
        return procedure(
            orchestratorPlatformInternalContract.findAppInstanceByTokenHash
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                return yield* store.findAppInstanceByTokenHash(input.tokenHash)
            })
    }

    @Implement(orchestratorPlatformInternalContract.heartbeatAppInstance)
    heartbeatAppInstance() {
        return procedure(
            orchestratorPlatformInternalContract.heartbeatAppInstance
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                const lastSeenAt = yield* store.heartbeatAppInstance(input)
                return { lastSeenAt }
            })
    }

    @Implement(orchestratorPlatformInternalContract.listAppInstances)
    listAppInstances() {
        return procedure(orchestratorPlatformInternalContract.listAppInstances)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const store = yield* PlatformControlStore
                const instances = yield* store.listAppInstances()
                return { instances }
            })
    }

    @Implement(orchestratorPlatformInternalContract.revokeAppInstance)
    revokeAppInstance() {
        return procedure(orchestratorPlatformInternalContract.revokeAppInstance)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                const revoked = yield* store.revokeAppInstance(input.instanceId)
                return { revoked }
            })
    }

    @Implement(orchestratorPlatformInternalContract.sweepStaleAppInstances)
    sweepStaleAppInstances() {
        return procedure(
            orchestratorPlatformInternalContract.sweepStaleAppInstances
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                yield* store.sweepStaleAppInstances(input.now)
                return { ok: true as const }
            })
    }

    @Implement(orchestratorPlatformInternalContract.findManagedAppInstance)
    findManagedAppInstance() {
        return procedure(
            orchestratorPlatformInternalContract.findManagedAppInstance
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const store = yield* PlatformControlStore
                return yield* store.findManagedAppInstance()
            })
    }

    @Implement(orchestratorPlatformInternalContract.listActiveLegalHolds)
    listActiveLegalHolds() {
        return procedure(
            orchestratorPlatformInternalContract.listActiveLegalHolds
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                const holds = yield* store.listActiveLegalHolds(input.scope)
                return { holds }
            })
    }

    @Implement(orchestratorPlatformInternalContract.createLegalHold)
    createLegalHold() {
        return procedure(orchestratorPlatformInternalContract.createLegalHold)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                return yield* store.createLegalHold(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.releaseLegalHold)
    releaseLegalHold() {
        return procedure(orchestratorPlatformInternalContract.releaseLegalHold)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                const hold = yield* store.releaseLegalHold(input)
                return { hold }
            })
    }

    @Implement(orchestratorPlatformInternalContract.recordRetentionRun)
    recordRetentionRun() {
        return procedure(
            orchestratorPlatformInternalContract.recordRetentionRun
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* PlatformControlStore
                return yield* store.recordRetentionRun(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.appendPlatformAuditEvent)
    appendPlatformAuditEvent() {
        return procedure(
            orchestratorPlatformInternalContract.appendPlatformAuditEvent
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.appendPlatformAuditEvent(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.listPlatformAuditEvents)
    listPlatformAuditEvents() {
        return procedure(
            orchestratorPlatformInternalContract.listPlatformAuditEvents
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.listPlatformAuditEvents(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.windowPlatformAuditEvents)
    windowPlatformAuditEvents() {
        return procedure(
            orchestratorPlatformInternalContract.windowPlatformAuditEvents
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.windowPlatformAuditEvents(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.exportPlatformAuditEvents)
    exportPlatformAuditEvents() {
        return procedure(
            orchestratorPlatformInternalContract.exportPlatformAuditEvents
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.exportPlatformAuditEvents(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.getPlatformAuditStats)
    getPlatformAuditStats() {
        return procedure(
            orchestratorPlatformInternalContract.getPlatformAuditStats
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.getPlatformAuditStats()
            })
    }

    @Implement(
        orchestratorPlatformInternalContract.listPlatformAuditCheckpoints
    )
    listPlatformAuditCheckpoints() {
        return procedure(
            orchestratorPlatformInternalContract.listPlatformAuditCheckpoints
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.listPlatformAuditCheckpoints(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.prunePlatformAudit)
    prunePlatformAudit() {
        return procedure(
            orchestratorPlatformInternalContract.prunePlatformAudit
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.prunePlatformAudit(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.countPlatformAuditEvents)
    countPlatformAuditEvents() {
        return procedure(
            orchestratorPlatformInternalContract.countPlatformAuditEvents
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.countPlatformAuditEvents(input)
            })
    }

    @Implement(
        orchestratorPlatformInternalContract.countPlatformAuditEventsByAction
    )
    countPlatformAuditEventsByAction() {
        return procedure(
            orchestratorPlatformInternalContract.countPlatformAuditEventsByAction
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.countPlatformAuditEventsByAction(
                    input
                )
            })
    }

    @Implement(orchestratorPlatformInternalContract.listRetentionPolicies)
    listRetentionPolicies() {
        return procedure(
            orchestratorPlatformInternalContract.listRetentionPolicies
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.listRetentionPolicies()
            })
    }

    @Implement(orchestratorPlatformInternalContract.upsertRetentionPolicy)
    upsertRetentionPolicy() {
        return procedure(
            orchestratorPlatformInternalContract.upsertRetentionPolicy
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.upsertRetentionPolicy(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.listLegalHolds)
    listLegalHolds() {
        return procedure(orchestratorPlatformInternalContract.listLegalHolds)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.listLegalHolds(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.getLegalHold)
    getLegalHold() {
        return procedure(orchestratorPlatformInternalContract.getLegalHold)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.getLegalHold(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.listRetentionRuns)
    listRetentionRuns() {
        return procedure(orchestratorPlatformInternalContract.listRetentionRuns)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.listRetentionRuns(input)
            })
    }

    @Implement(
        orchestratorPlatformInternalContract.insertComplianceEvidenceBundle
    )
    insertComplianceEvidenceBundle() {
        return procedure(
            orchestratorPlatformInternalContract.insertComplianceEvidenceBundle
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.insertComplianceEvidenceBundle(input)
            })
    }

    @Implement(
        orchestratorPlatformInternalContract.listComplianceEvidenceBundles
    )
    listComplianceEvidenceBundles() {
        return procedure(
            orchestratorPlatformInternalContract.listComplianceEvidenceBundles
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.listComplianceEvidenceBundles(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.getComplianceEvidenceBundle)
    getComplianceEvidenceBundle() {
        return procedure(
            orchestratorPlatformInternalContract.getComplianceEvidenceBundle
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.getComplianceEvidenceBundle(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.insertDsarRequest)
    insertDsarRequest() {
        return procedure(
            orchestratorPlatformInternalContract.insertDsarRequest
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.insertDsarRequest(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.updateDsarRequest)
    updateDsarRequest() {
        return procedure(
            orchestratorPlatformInternalContract.updateDsarRequest
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.updateDsarRequest(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.listDsarRequests)
    listDsarRequests() {
        return procedure(
            orchestratorPlatformInternalContract.listDsarRequests
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.listDsarRequests(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.getDsarRequest)
    getDsarRequest() {
        return procedure(orchestratorPlatformInternalContract.getDsarRequest)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.getDsarRequest(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.dsarRequestSummary)
    dsarRequestSummary() {
        return procedure(
            orchestratorPlatformInternalContract.dsarRequestSummary
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const governance = yield* PlatformGovernanceRepository
                return yield* governance.dsarRequestSummary(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.latestUpgradeRun)
    latestUpgradeRun() {
        return procedure(orchestratorPlatformInternalContract.latestUpgradeRun)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const upgrades = yield* PlatformUpgradeRepository
                return yield* upgrades.latest()
            })
    }

    @Implement(orchestratorPlatformInternalContract.findUpgradeRunByPlan)
    findUpgradeRunByPlan() {
        return procedure(
            orchestratorPlatformInternalContract.findUpgradeRunByPlan
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const upgrades = yield* PlatformUpgradeRepository
                return yield* upgrades.findByPlan(input.planId)
            })
    }

    @Implement(orchestratorPlatformInternalContract.findUpgradeRunByOperation)
    findUpgradeRunByOperation() {
        return procedure(
            orchestratorPlatformInternalContract.findUpgradeRunByOperation
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const upgrades = yield* PlatformUpgradeRepository
                return yield* upgrades.findByOperation(input.operationId)
            })
    }

    @Implement(orchestratorPlatformInternalContract.listUpgradeRuns)
    listUpgradeRuns() {
        return procedure(orchestratorPlatformInternalContract.listUpgradeRuns)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const upgrades = yield* PlatformUpgradeRepository
                return yield* upgrades.list(input.limit)
            })
    }

    @Implement(orchestratorPlatformInternalContract.upsertUpgradeRunFromPlan)
    upsertUpgradeRunFromPlan() {
        return procedure(
            orchestratorPlatformInternalContract.upsertUpgradeRunFromPlan
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const upgrades = yield* PlatformUpgradeRepository
                return yield* upgrades.upsertFromPlan(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.updateUpgradeRunByPlan)
    updateUpgradeRunByPlan() {
        return procedure(
            orchestratorPlatformInternalContract.updateUpgradeRunByPlan
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const upgrades = yield* PlatformUpgradeRepository
                return yield* upgrades.updateByPlan(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.mirrorObservedUpgradeRun)
    mirrorObservedUpgradeRun() {
        return procedure(
            orchestratorPlatformInternalContract.mirrorObservedUpgradeRun
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const upgrades = yield* PlatformUpgradeRepository
                return yield* upgrades.mirrorObserved(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.readAppliedMigrations)
    readAppliedMigrations() {
        return procedure(
            orchestratorPlatformInternalContract.readAppliedMigrations
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const upgrades = yield* PlatformUpgradeRepository
                return { journal: yield* upgrades.readAppliedMigrations() }
            })
    }

    @Implement(orchestratorPlatformInternalContract.readBackupSchedule)
    readBackupSchedule() {
        return procedure(
            orchestratorPlatformInternalContract.readBackupSchedule
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const backups = yield* PlatformBackupRepository
                return yield* backups.readSchedule()
            })
    }

    @Implement(orchestratorPlatformInternalContract.ensureBackupSchedule)
    ensureBackupSchedule() {
        return procedure(
            orchestratorPlatformInternalContract.ensureBackupSchedule
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const backups = yield* PlatformBackupRepository
                return yield* backups.ensureSchedule()
            })
    }

    @Implement(orchestratorPlatformInternalContract.updateBackupSchedule)
    updateBackupSchedule() {
        return procedure(
            orchestratorPlatformInternalContract.updateBackupSchedule
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const backups = yield* PlatformBackupRepository
                return yield* backups.updateSchedule(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.claimBackupScheduleLease)
    claimBackupScheduleLease() {
        return procedure(
            orchestratorPlatformInternalContract.claimBackupScheduleLease
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const backups = yield* PlatformBackupRepository
                return yield* backups.claimLease(input)
            })
    }

    @Implement(
        orchestratorPlatformInternalContract.releaseBackupScheduleLease
    )
    releaseBackupScheduleLease() {
        return procedure(
            orchestratorPlatformInternalContract.releaseBackupScheduleLease
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const backups = yield* PlatformBackupRepository
                yield* backups.releaseLease(input.owner)
                return { ok: true as const }
            })
    }

    @Implement(orchestratorPlatformInternalContract.markBackupScheduleAttempt)
    markBackupScheduleAttempt() {
        return procedure(
            orchestratorPlatformInternalContract.markBackupScheduleAttempt
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const backups = yield* PlatformBackupRepository
                yield* backups.markAttempt(input)
                return { ok: true as const }
            })
    }

    @Implement(orchestratorPlatformInternalContract.markBackupScheduleSuccess)
    markBackupScheduleSuccess() {
        return procedure(
            orchestratorPlatformInternalContract.markBackupScheduleSuccess
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const backups = yield* PlatformBackupRepository
                yield* backups.markSuccess(input)
                return { ok: true as const }
            })
    }

    @Implement(orchestratorPlatformInternalContract.markBackupScheduleError)
    markBackupScheduleError() {
        return procedure(
            orchestratorPlatformInternalContract.markBackupScheduleError
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const backups = yield* PlatformBackupRepository
                yield* backups.markError(input)
                return { ok: true as const }
            })
    }

    @Implement(orchestratorPlatformInternalContract.startBackupRun)
    startBackupRun() {
        return procedure(orchestratorPlatformInternalContract.startBackupRun)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const backups = yield* PlatformBackupRepository
                return yield* backups.startRun(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.finishBackupRun)
    finishBackupRun() {
        return procedure(orchestratorPlatformInternalContract.finishBackupRun)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const backups = yield* PlatformBackupRepository
                return yield* backups.finishRun(input)
            })
    }

    @Implement(orchestratorPlatformInternalContract.recordBackupRunDrill)
    recordBackupRunDrill() {
        return procedure(
            orchestratorPlatformInternalContract.recordBackupRunDrill
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const backups = yield* PlatformBackupRepository
                yield* backups.recordDrill(input)
                return { ok: true as const }
            })
    }

    @Implement(orchestratorPlatformInternalContract.recordBackupRunPruned)
    recordBackupRunPruned() {
        return procedure(
            orchestratorPlatformInternalContract.recordBackupRunPruned
        )
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const backups = yield* PlatformBackupRepository
                yield* backups.recordPruned(input)
                return { ok: true as const }
            })
    }

    @Implement(orchestratorPlatformInternalContract.listBackupRuns)
    listBackupRuns() {
        return procedure(orchestratorPlatformInternalContract.listBackupRuns)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const backups = yield* PlatformBackupRepository
                return yield* backups.listRuns(input.limit)
            })
    }

    @Implement(orchestratorPlatformInternalContract.probeDatabase)
    probeDatabase() {
        return procedure(orchestratorPlatformInternalContract.probeDatabase)
            .use(requireSystemActor('orchestrator'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const probe = yield* DatabaseProbeService
                const result = yield* probe.probe(input.url)
                return {
                    reachable: result.reachable,
                    latencyMs: result.latencyMs,
                    ...(result.error === undefined
                        ? {}
                        : { error: result.error }),
                }
            })
    }
}
