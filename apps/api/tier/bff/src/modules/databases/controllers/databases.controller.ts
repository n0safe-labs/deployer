import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { DatabasesService } from '../services/databases.service'

/**
 * Managed databases, their backups and point-in-time recovery.
 *
 * The runtime owns every rule: project membership for reads, project manage access
 * for lifecycle/backup/restore/connection-string, the operator-only unfiltered list,
 * the backup scheduler, and the PITR archive, restore verification and HA
 * reconciler. The BFF forwards the caller's credentials and the runtime's own
 * shapes; a refusal reaches the person unchanged.
 *
 * The connection string is a one-shot reveal. This controller passes it straight
 * through and never logs it: the central audit interceptor records only the HTTP
 * method, path and status for this route, not the response body.
 */
const DELEGATED =
    'the runtime owns project membership and manage access for managed databases, their backups and PITR; the BFF forwards the caller credentials'

const contract = bffContract.databases

@Controller()
export class DatabasesController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.list(input)
            })
    }

    @Implement(contract.create)
    create() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.create(input)
            })
    }

    @Implement(contract.findById)
    findById() {
        return procedure(contract.findById)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.findById(input)
            })
    }

    @Implement(contract.delete)
    delete() {
        return procedure(contract.delete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.remove(input)
            })
    }

    @Implement(contract.start)
    start() {
        return procedure(contract.start)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.start(input)
            })
    }

    @Implement(contract.stop)
    stop() {
        return procedure(contract.stop)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.stop(input)
            })
    }

    @Implement(contract.restart)
    restart() {
        return procedure(contract.restart)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.restart(input)
            })
    }

    @Implement(contract.connectionString)
    connectionString() {
        return procedure(contract.connectionString)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.connectionString(input)
            })
    }

    @Implement(contract.connectionHelper)
    connectionHelper() {
        return procedure(contract.connectionHelper)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.connectionHelper(input)
            })
    }

    @Implement(contract.operations)
    operations() {
        return procedure(contract.operations)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.operations(input)
            })
    }

    @Implement(contract.operation)
    operation() {
        return procedure(contract.operation)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.operation(input)
            })
    }

    @Implement(contract.health)
    health() {
        return procedure(contract.health)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.health(input)
            })
    }

    @Implement(contract.resize)
    resize() {
        return procedure(contract.resize)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.resize(input)
            })
    }

    @Implement(contract.upgradeEngine)
    upgradeEngine() {
        return procedure(contract.upgradeEngine)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.upgradeEngine(input)
            })
    }

    @Implement(contract.rotateCredentials)
    rotateCredentials() {
        return procedure(contract.rotateCredentials)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.rotateCredentials(input)
            })
    }

    @Implement(contract.restore)
    restore() {
        return procedure(contract.restore)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.restore(input)
            })
    }

    @Implement(contract.deletePlan)
    deletePlan() {
        return procedure(contract.deletePlan)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.deletePlan(input)
            })
    }

    @Implement(contract.importDump)
    importDump() {
        return procedure(contract.importDump)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.importDump(input)
            })
    }

    @Implement(contract.importExecutionList)
    importExecutionList() {
        return procedure(contract.importExecutionList)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.importExecutionList(input)
            })
    }

    @Implement(contract.importExecutionGet)
    importExecutionGet() {
        return procedure(contract.importExecutionGet)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.importExecutionGet(input)
            })
    }

    @Implement(contract.importExecutionStream)
    importExecutionStream() {
        return procedure(contract.importExecutionStream)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.importExecutionStream(input)
            })
    }

    @Implement(contract.backupScheduleList)
    backupScheduleList() {
        return procedure(contract.backupScheduleList)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.backupScheduleList(input)
            })
    }

    @Implement(contract.backupScheduleCreate)
    backupScheduleCreate() {
        return procedure(contract.backupScheduleCreate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.backupScheduleCreate(input)
            })
    }

    @Implement(contract.backupScheduleUpdate)
    backupScheduleUpdate() {
        return procedure(contract.backupScheduleUpdate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.backupScheduleUpdate(input)
            })
    }

    @Implement(contract.backupSchedulePause)
    backupSchedulePause() {
        return procedure(contract.backupSchedulePause)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.backupSchedulePause(input)
            })
    }

    @Implement(contract.backupScheduleResume)
    backupScheduleResume() {
        return procedure(contract.backupScheduleResume)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.backupScheduleResume(input)
            })
    }

    @Implement(contract.backupScheduleEvents)
    backupScheduleEvents() {
        return procedure(contract.backupScheduleEvents)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.backupScheduleEvents(input)
            })
    }

    @Implement(contract.backupDestinationStatus)
    backupDestinationStatus() {
        return procedure(contract.backupDestinationStatus)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.backupDestinationStatus(input)
            })
    }

    @Implement(contract.backupScheduleDelete)
    backupScheduleDelete() {
        return procedure(contract.backupScheduleDelete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.backupScheduleDelete(input)
            })
    }

    @Implement(contract.backupExecutionList)
    backupExecutionList() {
        return procedure(contract.backupExecutionList)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.backupExecutionList(input)
            })
    }

    @Implement(contract.backupDrill)
    backupDrill() {
        return procedure(contract.backupDrill)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.backupDrill(input)
            })
    }

    @Implement(contract.backupRun)
    backupRun() {
        return procedure(contract.backupRun)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.backupRun(input)
            })
    }

    @Implement(contract.pitrStatus)
    pitrStatus() {
        return procedure(contract.pitrStatus)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.pitrStatus(input)
            })
    }

    @Implement(contract.pitrEnable)
    pitrEnable() {
        return procedure(contract.pitrEnable)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.pitrEnable(input)
            })
    }

    @Implement(contract.pitrDisable)
    pitrDisable() {
        return procedure(contract.pitrDisable)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.pitrDisable(input)
            })
    }

    @Implement(contract.pitrBaseBackup)
    pitrBaseBackup() {
        return procedure(contract.pitrBaseBackup)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.pitrBaseBackup(input)
            })
    }

    @Implement(contract.pitrRestorePlan)
    pitrRestorePlan() {
        return procedure(contract.pitrRestorePlan)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.pitrRestorePlan(input)
            })
    }

    @Implement(contract.pitrRestore)
    pitrRestore() {
        return procedure(contract.pitrRestore)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.pitrRestore(input)
            })
    }

    @Implement(contract.pitrWal)
    pitrWal() {
        return procedure(contract.pitrWal)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.pitrWal(input)
            })
    }

    @Implement(contract.haStatus)
    haStatus() {
        return procedure(contract.haStatus)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.haStatus(input)
            })
    }

    @Implement(contract.haEnable)
    haEnable() {
        return procedure(contract.haEnable)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.haEnable(input)
            })
    }

    @Implement(contract.haDisable)
    haDisable() {
        return procedure(contract.haDisable)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.haDisable(input)
            })
    }

    @Implement(contract.haFailover)
    haFailover() {
        return procedure(contract.haFailover)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.haFailover(input)
            })
    }

    @Implement(contract.haUpdate)
    haUpdate() {
        return procedure(contract.haUpdate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.haUpdate(input)
            })
    }

    @Implement(contract.pitrRestoreHistory)
    pitrRestoreHistory() {
        return procedure(contract.pitrRestoreHistory)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.pitrRestoreHistory(input)
            })
    }

    @Implement(contract.pitrRollback)
    pitrRollback() {
        return procedure(contract.pitrRollback)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.pitrRollback(input)
            })
    }

    @Implement(contract.volumeBackupScheduleList)
    volumeBackupScheduleList() {
        return procedure(contract.volumeBackupScheduleList)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.volumeBackupScheduleList(input)
            })
    }

    @Implement(contract.volumeBackupScheduleCreate)
    volumeBackupScheduleCreate() {
        return procedure(contract.volumeBackupScheduleCreate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.volumeBackupScheduleCreate(input)
            })
    }

    @Implement(contract.volumeBackupScheduleUpdate)
    volumeBackupScheduleUpdate() {
        return procedure(contract.volumeBackupScheduleUpdate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.volumeBackupScheduleUpdate(input)
            })
    }

    @Implement(contract.volumeBackupScheduleDelete)
    volumeBackupScheduleDelete() {
        return procedure(contract.volumeBackupScheduleDelete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.volumeBackupScheduleDelete(input)
            })
    }

    @Implement(contract.volumeBackupScheduleRun)
    volumeBackupScheduleRun() {
        return procedure(contract.volumeBackupScheduleRun)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.volumeBackupScheduleRun(input)
            })
    }

    @Implement(contract.volumeBackupScheduleRuns)
    volumeBackupScheduleRuns() {
        return procedure(contract.volumeBackupScheduleRuns)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.volumeBackupScheduleRuns(input)
            })
    }

    @Implement(contract.nonDockerProvision)
    nonDockerProvision() {
        return procedure(contract.nonDockerProvision)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.nonDockerProvision(input)
            })
    }

    @Implement(contract.nonDockerUpdate)
    nonDockerUpdate() {
        return procedure(contract.nonDockerUpdate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.nonDockerUpdate(input)
            })
    }

    @Implement(contract.nonDockerDelete)
    nonDockerDelete() {
        return procedure(contract.nonDockerDelete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.nonDockerDelete(input)
            })
    }

    @Implement(contract.nonDockerReconcile)
    nonDockerReconcile() {
        return procedure(contract.nonDockerReconcile)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.nonDockerReconcile(input)
            })
    }

    @Implement(contract.nonDockerStatus)
    nonDockerStatus() {
        return procedure(contract.nonDockerStatus)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.nonDockerStatus(input)
            })
    }

    @Implement(contract.nonDockerResources)
    nonDockerResources() {
        return procedure(contract.nonDockerResources)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.nonDockerResources(input)
            })
    }

    // ROUTE ORDER: `/databases/branches/list` is a static sibling of
    // `GET /databases/branches/:branchId`; declare the list before the get so
    // Nest registers the literal route first.
    @Implement(contract.branches.list)
    branchList() {
        return procedure(contract.branches.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.branchList(input)
            })
    }

    @Implement(contract.branches.listForSource)
    branchListForSource() {
        return procedure(contract.branches.listForSource)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.branchListForSource(input)
            })
    }

    @Implement(contract.branches.create)
    branchCreate() {
        return procedure(contract.branches.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.branchCreate(input)
            })
    }

    @Implement(contract.branches.get)
    branchGet() {
        return procedure(contract.branches.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.branchGet(input)
            })
    }

    @Implement(contract.branches.delete)
    branchDelete() {
        return procedure(contract.branches.delete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.branchDelete(input)
            })
    }

    @Implement(contract.branches.clone)
    branchClone() {
        return procedure(contract.branches.clone)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.branchClone(input)
            })
    }

    @Implement(contract.branches.expire)
    branchExpire() {
        return procedure(contract.branches.expire)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const databases = yield* DatabasesService
                return yield* databases.branchExpire(input)
            })
    }
}
