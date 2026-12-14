import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { BitbucketIntegrationsService } from '../services/bitbucket-integrations.service'

/** Reading a provider catalog is operational; changing an account stores a credential. */
const CODE_READ_ROLES = ['superAdmin', 'admin', 'operator'] as const
const CODE_ADMIN_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the fleet service owns Bitbucket account credentials, workspace validation, duplicate detection and the workspace/repository/branch/tag reads; the BFF adds only the platform role gate and forwards the caller credentials'

const contract = bffContract.integrations

/**
 * Bitbucket Cloud accounts and repository browsing (Settings → Integrations and
 * the create-service source picker).
 *
 * The platform role gate is the same split fleet applies: operators may browse,
 * administrators may change an account. Every procedure is also declared
 * delegated because fleet re-checks the role and owns the credential, so a BFF
 * mistake cannot bypass it and a refusal reaches the person unchanged.
 */
@Controller()
export class BitbucketIntegrationsController {
    @Implement(contract.bitbucketAccountCreate)
    bitbucketAccountCreate() {
        return procedure(contract.bitbucketAccountCreate)
            .use(requireAuth())
            .use(requirePlatformRole([...CODE_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const bitbucket = yield* BitbucketIntegrationsService
                return yield* bitbucket.createAccount(input)
            })
    }

    @Implement(contract.bitbucketAccountUpdate)
    bitbucketAccountUpdate() {
        return procedure(contract.bitbucketAccountUpdate)
            .use(requireAuth())
            .use(requirePlatformRole([...CODE_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const bitbucket = yield* BitbucketIntegrationsService
                return yield* bitbucket.updateAccount(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(contract.bitbucketAccountDelete)
    bitbucketAccountDelete() {
        return procedure(contract.bitbucketAccountDelete)
            .use(requireAuth())
            .use(requirePlatformRole([...CODE_ADMIN_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const bitbucket = yield* BitbucketIntegrationsService
                return yield* bitbucket.deleteAccount(input.params.id)
            })
    }

    @Implement(contract.bitbucketWorkspaces)
    bitbucketWorkspaces() {
        return procedure(contract.bitbucketWorkspaces)
            .use(requireAuth())
            .use(requirePlatformRole([...CODE_READ_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const bitbucket = yield* BitbucketIntegrationsService
                return yield* bitbucket.listWorkspaces(input.query ?? {})
            })
    }

    @Implement(contract.bitbucketRepos)
    bitbucketRepos() {
        return procedure(contract.bitbucketRepos)
            .use(requireAuth())
            .use(requirePlatformRole([...CODE_READ_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const bitbucket = yield* BitbucketIntegrationsService
                return yield* bitbucket.listRepos(input.query ?? {})
            })
    }

    @Implement(contract.bitbucketBranches)
    bitbucketBranches() {
        return procedure(contract.bitbucketBranches)
            .use(requireAuth())
            .use(requirePlatformRole([...CODE_READ_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const bitbucket = yield* BitbucketIntegrationsService
                return yield* bitbucket.listBranches(
                    input.params.workspace,
                    input.params.repo,
                    input.query ?? {}
                )
            })
    }

    @Implement(contract.bitbucketTags)
    bitbucketTags() {
        return procedure(contract.bitbucketTags)
            .use(requireAuth())
            .use(requirePlatformRole([...CODE_READ_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const bitbucket = yield* BitbucketIntegrationsService
                return yield* bitbucket.listTags(
                    input.params.workspace,
                    input.params.repo,
                    input.query ?? {}
                )
            })
    }
}
