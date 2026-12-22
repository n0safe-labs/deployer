import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffConfigRepoContract } from '@deployer/bff-contracts/modules/config-repo/config-repo'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ConfigRepoService } from '../services/config-repo.service'

/** Platform operators only for writes; svc-project re-checks the same rule. */
const CONFIG_REPO_WRITE_ROLES = ['superAdmin', 'admin'] as const

const READ_DELEGATED =
    'svc-project owns the git repository, tenant connection lookup, trust rules, plan hashes, the revision ledger and redaction, and decides what this caller may read; the BFF forwards the caller credentials and exact input, and never turns a failure into a clean answer'

const WRITE_DELEGATED =
    'svc-project owns the config repository, verifies execution-time operator role, plan/preview hashes and trust before any git write or apply; the BFF adds the platform role gate, forwards the exact approved hash/commit input and propagates typed refusals unchanged'

const contract = bffConfigRepoContract

/**
 * Configuration repository (`/config-repo/*`): connections, status, drift,
 * plan/apply/rollback, history, managed locks, sync and publish (push or PR).
 *
 * Reads delegate to the project service with session + delegated access.
 * Mutations additionally require the platform `superAdmin`/`admin` role before
 * the project service's own operator gate. Secrets are write-only: the BFF
 * never logs or returns the connection token, and typed project errors pass
 * through untouched.
 */
@Controller()
export class ConfigRepoController {
    @Implement(contract.connections)
    connections() {
        return procedure(contract.connections)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.connections()
            })
    }

    @Implement(contract.connect)
    connect() {
        return procedure(contract.connect)
            .use(requireAuth())
            .use(requirePlatformRole([...CONFIG_REPO_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.connect(input)
            })
    }

    @Implement(contract.disconnect)
    disconnect() {
        return procedure(contract.disconnect)
            .use(requireAuth())
            .use(requirePlatformRole([...CONFIG_REPO_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.disconnect(input)
            })
    }

    @Implement(contract.status)
    status() {
        return procedure(contract.status)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.status()
            })
    }

    @Implement(contract.drift)
    drift() {
        return procedure(contract.drift)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.drift(input)
            })
    }

    @Implement(contract.plan)
    plan() {
        return procedure(contract.plan)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.plan(input)
            })
    }

    @Implement(contract.apply)
    apply() {
        return procedure(contract.apply)
            .use(requireAuth())
            .use(requirePlatformRole([...CONFIG_REPO_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.apply(input)
            })
    }

    @Implement(contract.rollback)
    rollback() {
        return procedure(contract.rollback)
            .use(requireAuth())
            .use(requirePlatformRole([...CONFIG_REPO_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.rollback(input)
            })
    }

    @Implement(contract.history)
    history() {
        return procedure(contract.history)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.history(input)
            })
    }

    @Implement(contract.managed)
    managed() {
        return procedure(contract.managed)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.managed(input)
            })
    }

    @Implement(contract.sync)
    sync() {
        return procedure(contract.sync)
            .use(requireAuth())
            .use(requirePlatformRole([...CONFIG_REPO_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.sync(input)
            })
    }

    @Implement(contract.publishPreview)
    publishPreview() {
        return procedure(contract.publishPreview)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.publishPreview(input)
            })
    }

    @Implement(contract.publish)
    publish() {
        return procedure(contract.publish)
            .use(requireAuth())
            .use(requirePlatformRole([...CONFIG_REPO_WRITE_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.publish(input)
            })
    }
}
