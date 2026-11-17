/**
 * The `database` surface, delegated to `runtime` (FEAT-006/FEAT-012).
 *
 * Hand-written to the same shape `scripts/gen-bff-delegation.py` emits: every
 * method is a CALL ON A TYPED CLIENT bound to the namespace contract, so the
 * BFF cannot publish a database procedure the runtime does not serve.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { databaseContract } from '@deployer/runtime-contracts'
import { procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class DatabaseDelegationController {
    @Implement(databaseContract.list)
    list() {
        return procedure(databaseContract.list).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', databaseContract)
                .list(input)
        })
    }

    @Implement(databaseContract.create)
    create() {
        return procedure(databaseContract.create).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', databaseContract)
                .create(input)
        })
    }

    @Implement(databaseContract.findById)
    findById() {
        return procedure(databaseContract.findById).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', databaseContract)
                .findById(input)
        })
    }

    @Implement(databaseContract.delete)
    delete() {
        return procedure(databaseContract.delete).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', databaseContract)
                .delete(input)
        })
    }

    @Implement(databaseContract.start)
    start() {
        return procedure(databaseContract.start).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', databaseContract)
                .start(input)
        })
    }

    @Implement(databaseContract.stop)
    stop() {
        return procedure(databaseContract.stop).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', databaseContract)
                .stop(input)
        })
    }

    @Implement(databaseContract.restart)
    restart() {
        return procedure(databaseContract.restart).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', databaseContract)
                .restart(input)
        })
    }

    @Implement(databaseContract.connectionString)
    connectionString() {
        return procedure(databaseContract.connectionString).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', databaseContract)
                .connectionString(input)
        })
    }

    @Implement(databaseContract.backupScheduleList)
    backupScheduleList() {
        return procedure(databaseContract.backupScheduleList).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', databaseContract)
                    .backupScheduleList(input)
            }
        )
    }

    @Implement(databaseContract.backupScheduleCreate)
    backupScheduleCreate() {
        return procedure(databaseContract.backupScheduleCreate).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', databaseContract)
                    .backupScheduleCreate(input)
            }
        )
    }

    @Implement(databaseContract.backupScheduleDelete)
    backupScheduleDelete() {
        return procedure(databaseContract.backupScheduleDelete).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', databaseContract)
                    .backupScheduleDelete(input)
            }
        )
    }

    @Implement(databaseContract.backupExecutionList)
    backupExecutionList() {
        return procedure(databaseContract.backupExecutionList).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('runtime', databaseContract)
                    .backupExecutionList(input)
            }
        )
    }

    @Implement(databaseContract.backupRun)
    backupRun() {
        return procedure(databaseContract.backupRun).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('runtime', databaseContract)
                .backupRun(input)
        })
    }
}
