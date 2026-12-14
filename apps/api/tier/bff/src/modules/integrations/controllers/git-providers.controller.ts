import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { GitProvidersService } from '../services/git-providers.service'

const DELEGATED =
    'the fleet service decides who may read or change a git provider; the BFF forwards the credentials'

/**
 * Git providers: GitHub apps and tokens, GitLab accounts.
 *
 * Every procedure is delegated. Fleet checks the caller's platform role (reading a
 * provider is operational, changing one is platform-admin work) and the BFF adds no
 * rule of its own, so a refusal reaches the person unchanged.
 */
@Controller()
export class GitProvidersController {
    @Implement(bffContract.integrations.gitProviders.list)
    gitProviders() {
        return procedure(bffContract.integrations.gitProviders.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const providers = yield* GitProvidersService
                return yield* providers.list()
            })
    }

    @Implement(bffContract.integrations.gitProviders.get)
    gitProvider() {
        return procedure(bffContract.integrations.gitProviders.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.get(input.params.id)
            })
    }

    @Implement(bffContract.integrations.githubAppCheck)
    githubAppCheck() {
        return procedure(bffContract.integrations.githubAppCheck)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.check(input.params.id)
            })
    }

    @Implement(bffContract.integrations.githubRepos)
    githubRepos() {
        return procedure(bffContract.integrations.githubRepos)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.listRepos(input.params.id)
            })
    }

    @Implement(bffContract.integrations.githubBranches)
    githubBranches() {
        return procedure(bffContract.integrations.githubBranches)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.listBranches(
                    input.params.id,
                    input.params.owner,
                    input.params.repo
                )
            })
    }

    @Implement(bffContract.integrations.githubDetect)
    githubDetect() {
        return procedure(bffContract.integrations.githubDetect)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                const query = input.query ?? {}
                return yield* providers.detect(
                    input.params.id,
                    input.params.owner,
                    input.params.repo,
                    {
                        ...(query.ref === undefined ? {} : { ref: query.ref }),
                        ...(query.composeFile === undefined
                            ? {}
                            : { composeFile: query.composeFile }),
                    }
                )
            })
    }

    @Implement(bffContract.integrations.githubAppCreate)
    githubAppCreate() {
        return procedure(bffContract.integrations.githubAppCreate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.createApp(input)
            })
    }

    @Implement(bffContract.integrations.githubTokenCreate)
    githubTokenCreate() {
        return procedure(bffContract.integrations.githubTokenCreate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.createToken(input)
            })
    }

    @Implement(bffContract.integrations.githubAppUpdate)
    githubAppUpdate() {
        return procedure(bffContract.integrations.githubAppUpdate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.updateApp(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(bffContract.integrations.githubAppDelete)
    githubAppDelete() {
        return procedure(bffContract.integrations.githubAppDelete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.deleteApp(input.params.id)
            })
    }

    @Implement(bffContract.integrations.githubManifestStart)
    githubManifestStart() {
        return procedure(bffContract.integrations.githubManifestStart)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.startManifest(input.redirectUrl)
            })
    }

    @Implement(bffContract.integrations.githubManifestFinish)
    githubManifestFinish() {
        return procedure(bffContract.integrations.githubManifestFinish)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.finishManifest(input)
            })
    }

    @Implement(bffContract.integrations.githubInstallFinish)
    githubInstallFinish() {
        return procedure(bffContract.integrations.githubInstallFinish)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.finishInstall(input)
            })
    }

    @Implement(bffContract.integrations.gitlabAccountCreate)
    gitlabAccountCreate() {
        return procedure(bffContract.integrations.gitlabAccountCreate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.createGitlab(input)
            })
    }

    @Implement(bffContract.integrations.gitlabAccountUpdate)
    gitlabAccountUpdate() {
        return procedure(bffContract.integrations.gitlabAccountUpdate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.updateGitlab(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(bffContract.integrations.gitlabAccountDelete)
    gitlabAccountDelete() {
        return procedure(bffContract.integrations.gitlabAccountDelete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.deleteGitlab(input.params.id)
            })
    }

    @Implement(bffContract.integrations.giteaAccountCreate)
    giteaAccountCreate() {
        return procedure(bffContract.integrations.giteaAccountCreate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.createGitea(input)
            })
    }

    @Implement(bffContract.integrations.giteaAccountUpdate)
    giteaAccountUpdate() {
        return procedure(bffContract.integrations.giteaAccountUpdate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.updateGitea(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(bffContract.integrations.giteaAccountDelete)
    giteaAccountDelete() {
        return procedure(bffContract.integrations.giteaAccountDelete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const providers = yield* GitProvidersService
                return yield* providers.deleteGitea(input.params.id)
            })
    }
}
