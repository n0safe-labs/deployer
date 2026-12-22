import { Context, Effect, Stream } from 'effect'

import { stepUpContract } from '@deployer/identity-contracts'
import { toAsyncIteratorFromObservable } from '@deployer/orpc-utils/observable/contract'
import { databaseContract } from '@deployer/runtime-contracts'
import { databaseBranchContract } from '@deployer/runtime-contracts/modules/database/branching'

import { DatabasesClientsPort } from '../databases.clients.port'
import { DatabaseRevealStepUpRequired } from '../databases.errors'

import type { ContractRouterClient } from '@orpc/contract'

type DatabaseClient = ContractRouterClient<typeof databaseContract>
type DatabaseInput<K extends keyof DatabaseClient> = Parameters<
    DatabaseClient[K]
>[0]

function databaseClient() {
    return Effect.gen(function* () {
        const clients = yield* DatabasesClientsPort
        return clients.effectFor('runtime', databaseContract)
    })
}

type DatabaseBranchClient = ContractRouterClient<typeof databaseBranchContract>
type DatabaseBranchInput<K extends keyof DatabaseBranchClient> = Parameters<
    DatabaseBranchClient[K]
>[0]

function databaseBranchClient() {
    return Effect.gen(function* () {
        const clients = yield* DatabasesClientsPort
        return clients.effectFor('runtime', databaseBranchContract)
    })
}

/**
 * The runtime's managed-database client, resolved once per method.
 *
 * The runtime owns every rule — project read/manage access, the list's
 * operator-only unfiltered read, volume retention, the one-time connection-string
 * reveal, backup scheduling, the PITR archive and the HA reconciler. This service
 * forwards the caller's credentials and the exact input; it never re-implements a
 * check and never re-shapes a response.
 */
class DatabasesServiceImpl {
    list(input: DatabaseInput<'list'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.list(input)
        })
    }

    create(input: DatabaseInput<'create'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.create(input)
        })
    }

    findById(input: DatabaseInput<'findById'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.findById(input)
        })
    }

    remove(input: DatabaseInput<'delete'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.delete(input)
        })
    }

    start(input: DatabaseInput<'start'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.start(input)
        })
    }

    stop(input: DatabaseInput<'stop'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.stop(input)
        })
    }

    restart(input: DatabaseInput<'restart'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.restart(input)
        })
    }

    /**
     * The one-shot reveal. The plaintext URL/password crosses this method and is
     * returned to the caller; it is deliberately never logged, cached or copied
     * into another field by the BFF.
     *
     * A passkey step-up is required first: the connection string is a credential,
     * and the runtime cannot ask identity on this caller's behalf. Identity answers
     * the caller's own session (`status`), so a stale or TOTP-only proof is refused
     * before the reveal is forwarded.
     */
    connectionString(input: DatabaseInput<'connectionString'>) {
        return Effect.gen(function* () {
            const clients = yield* DatabasesClientsPort
            const stepUp = yield* clients
                .effectFor('identity', stepUpContract)
                .status({})
            if (!stepUp.critical) {
                return yield* new DatabaseRevealStepUpRequired({})
            }
            const runtime = yield* databaseClient()
            return yield* runtime.connectionString(input)
        })
    }

    /** A dump import; the runtime owns every refusal and the safe ledger row. */
    importDump(input: DatabaseInput<'importDump'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.importDump(input)
        })
    }

    importExecutionList(input: DatabaseInput<'importExecutionList'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.importExecutionList(input)
        })
    }

    /** One job row; the durable read a screen uses after a reload. */
    importExecutionGet(input: DatabaseInput<'importExecutionGet'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.importExecutionGet(input)
        })
    }

    /**
     * The accepted import row as it changes. The runtime serves it as an
     * observable; this forwarder keeps the stream shape so a subscriber's
     * disconnect cancels the upstream read.
     */
    importExecutionStream(input: DatabaseInput<'importExecutionStream'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            const events = yield* runtime.importExecutionStream(input)
            return Stream.fromAsyncIterable(
                toAsyncIteratorFromObservable(events),
                (error) => error
            )
        })
    }

    /** Read-only commands with a `<password>` placeholder; never a secret. */
    connectionHelper(input: DatabaseInput<'connectionHelper'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.connectionHelper(input)
        })
    }

    operations(input: DatabaseInput<'operations'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.operations(input)
        })
    }

    operation(input: DatabaseInput<'operation'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.operation(input)
        })
    }

    /** The runtime probes the engine; `ready` is never derived from the row. */
    health(input: DatabaseInput<'health'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.health(input)
        })
    }

    resize(input: DatabaseInput<'resize'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.resize(input)
        })
    }

    upgradeEngine(input: DatabaseInput<'upgradeEngine'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.upgradeEngine(input)
        })
    }

    /** A manual rotation; the runtime never returns the password. */
    rotateCredentials(input: DatabaseInput<'rotateCredentials'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.rotateCredentials(input)
        })
    }

    restore(input: DatabaseInput<'restore'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.restore(input)
        })
    }

    /** The plan carries the one-shot token; the BFF never caches or logs it. */
    deletePlan(input: DatabaseInput<'deletePlan'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.deletePlan(input)
        })
    }

    backupScheduleList(input: DatabaseInput<'backupScheduleList'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.backupScheduleList(input)
        })
    }

    backupScheduleCreate(input: DatabaseInput<'backupScheduleCreate'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.backupScheduleCreate(input)
        })
    }

    backupScheduleUpdate(input: DatabaseInput<'backupScheduleUpdate'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.backupScheduleUpdate(input)
        })
    }

    backupSchedulePause(input: DatabaseInput<'backupSchedulePause'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.backupSchedulePause(input)
        })
    }

    backupScheduleResume(input: DatabaseInput<'backupScheduleResume'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.backupScheduleResume(input)
        })
    }

    backupScheduleEvents(input: DatabaseInput<'backupScheduleEvents'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.backupScheduleEvents(input)
        })
    }

    backupDestinationStatus(input: DatabaseInput<'backupDestinationStatus'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.backupDestinationStatus(input)
        })
    }

    backupScheduleDelete(input: DatabaseInput<'backupScheduleDelete'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.backupScheduleDelete(input)
        })
    }

    backupExecutionList(input: DatabaseInput<'backupExecutionList'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.backupExecutionList(input)
        })
    }

    backupRun(input: DatabaseInput<'backupRun'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.backupRun(input)
        })
    }

    /** The runtime drills the artifact and records the pass/failure on its row. */
    backupDrill(input: DatabaseInput<'backupDrill'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.backupDrill(input)
        })
    }

    pitrStatus(input: DatabaseInput<'pitrStatus'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.pitrStatus(input)
        })
    }

    pitrEnable(input: DatabaseInput<'pitrEnable'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.pitrEnable(input)
        })
    }

    pitrDisable(input: DatabaseInput<'pitrDisable'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.pitrDisable(input)
        })
    }

    pitrBaseBackup(input: DatabaseInput<'pitrBaseBackup'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.pitrBaseBackup(input)
        })
    }

    pitrRestorePlan(input: DatabaseInput<'pitrRestorePlan'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.pitrRestorePlan(input)
        })
    }

    pitrRestore(input: DatabaseInput<'pitrRestore'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.pitrRestore(input)
        })
    }

    pitrWal(input: DatabaseInput<'pitrWal'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.pitrWal(input)
        })
    }

    pitrRestoreHistory(input: DatabaseInput<'pitrRestoreHistory'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.pitrRestoreHistory(input)
        })
    }

    pitrRollback(input: DatabaseInput<'pitrRollback'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.pitrRollback(input)
        })
    }

    volumeBackupScheduleList(input: DatabaseInput<'volumeBackupScheduleList'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.volumeBackupScheduleList(input)
        })
    }

    volumeBackupScheduleCreate(
        input: DatabaseInput<'volumeBackupScheduleCreate'>
    ) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.volumeBackupScheduleCreate(input)
        })
    }

    volumeBackupScheduleUpdate(
        input: DatabaseInput<'volumeBackupScheduleUpdate'>
    ) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.volumeBackupScheduleUpdate(input)
        })
    }

    volumeBackupScheduleDelete(
        input: DatabaseInput<'volumeBackupScheduleDelete'>
    ) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.volumeBackupScheduleDelete(input)
        })
    }

    volumeBackupScheduleRun(input: DatabaseInput<'volumeBackupScheduleRun'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.volumeBackupScheduleRun(input)
        })
    }

    volumeBackupScheduleRuns(input: DatabaseInput<'volumeBackupScheduleRuns'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.volumeBackupScheduleRuns(input)
        })
    }

    nonDockerProvision(input: DatabaseInput<'nonDockerProvision'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.nonDockerProvision(input)
        })
    }

    nonDockerUpdate(input: DatabaseInput<'nonDockerUpdate'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.nonDockerUpdate(input)
        })
    }

    nonDockerDelete(input: DatabaseInput<'nonDockerDelete'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.nonDockerDelete(input)
        })
    }

    nonDockerReconcile(input: DatabaseInput<'nonDockerReconcile'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.nonDockerReconcile(input)
        })
    }

    nonDockerStatus(input: DatabaseInput<'nonDockerStatus'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.nonDockerStatus(input)
        })
    }

    nonDockerResources(input: DatabaseInput<'nonDockerResources'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.nonDockerResources(input)
        })
    }

    haStatus(input: DatabaseInput<'haStatus'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.haStatus(input)
        })
    }

    haEnable(input: DatabaseInput<'haEnable'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.haEnable(input)
        })
    }

    haDisable(input: DatabaseInput<'haDisable'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.haDisable(input)
        })
    }

    haFailover(input: DatabaseInput<'haFailover'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.haFailover(input)
        })
    }

    haUpdate(input: DatabaseInput<'haUpdate'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseClient()
            return yield* runtime.haUpdate(input)
        })
    }

    branchList(input: DatabaseBranchInput<'list'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseBranchClient()
            return yield* runtime.list(input)
        })
    }

    branchListForSource(input: DatabaseBranchInput<'listForSource'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseBranchClient()
            return yield* runtime.listForSource(input)
        })
    }

    branchCreate(input: DatabaseBranchInput<'create'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseBranchClient()
            return yield* runtime.create(input)
        })
    }

    branchGet(input: DatabaseBranchInput<'get'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseBranchClient()
            return yield* runtime.get(input)
        })
    }

    branchDelete(input: DatabaseBranchInput<'delete'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseBranchClient()
            return yield* runtime.delete(input)
        })
    }

    branchClone(input: DatabaseBranchInput<'clone'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseBranchClient()
            return yield* runtime.clone(input)
        })
    }

    branchExpire(input: DatabaseBranchInput<'expire'>) {
        return Effect.gen(function* () {
            const runtime = yield* databaseBranchClient()
            return yield* runtime.expire(input)
        })
    }
}

export type DatabasesServiceShape = DatabasesServiceImpl

export class DatabasesService extends Context.Service<
    DatabasesService,
    DatabasesServiceShape
>()('bff/DatabasesService') {
    static readonly live = DatabasesServiceImpl
}
