import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffBuildsContract } from '@deployer/bff-contracts/modules/builds'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { BuildsService } from '../services/builds.service'

const READ_DELEGATED =
    'the runtime owns the build-attempt ledger, the log stream and the registry answer; the BFF re-checks the caller’s project access before forwarding'

const WRITE_DELEGATED =
    'the runtime owns the sealed project registry credential and the registry refusal; the BFF re-checks the caller’s project access and forwards the exact body'

const DELETE_DELEGATED =
    'the runtime owns the registry mutation, its project manage check and the platform operator gate; the BFF forwards the caller’s credentials'

const PLATFORM_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

type AuthContext = {
    readonly auth: {
        readonly user: { readonly role?: unknown } | null
    }
}

/** A list without a project filter is tenant-wide; only an operator may ask for it. */
function isPlatformOperator(context: AuthContext): boolean {
    const role = context.auth.user?.role
    return (
        typeof role === 'string' &&
        (PLATFORM_OPERATOR_ROLES as readonly string[]).includes(role)
    )
}

/**
 * C05 — `/builds` and the registry panel beside it.
 *
 * Every procedure is a forwarder: the runtime serves the ledger, the live log
 * SSE, the artifact evidence and the project registry. The BFF's job is the
 * tenancy check (`ScreenReadService` inside the service) and preserving the
 * runtime's honest refusals — an unavailable builder, an unscanned digest and a
 * registry that forbids deletes all arrive as their typed shapes unchanged.
 */
@Controller()
export class BuildsController {
    @Implement(bffBuildsContract.attempts)
    attempts() {
        return procedure(bffBuildsContract.attempts)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input, context }) {
                const builds = yield* BuildsService
                return yield* builds.attempts(
                    input.query,
                    isPlatformOperator(context)
                )
            })
    }

    @Implement(bffBuildsContract.attempt)
    attempt() {
        return procedure(bffBuildsContract.attempt)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input, context }) {
                const builds = yield* BuildsService
                return yield* builds.attempt(
                    input.params.id,
                    isPlatformOperator(context)
                )
            })
    }

    @Implement(bffBuildsContract.logs)
    logs() {
        return procedure(bffBuildsContract.logs)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input, context }) {
                const builds = yield* BuildsService
                return yield* builds.logs(
                    input.params.id,
                    input.query,
                    isPlatformOperator(context)
                )
            })
    }

    @Implement(bffBuildsContract.logStream)
    logStream() {
        return procedure(bffBuildsContract.logStream)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input, context }) {
                const builds = yield* BuildsService
                return yield* builds.logStream(
                    input.params.id,
                    input.query ?? {},
                    isPlatformOperator(context)
                )
            })
    }

    @Implement(bffBuildsContract.artifacts)
    artifacts() {
        return procedure(bffBuildsContract.artifacts)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input, context }) {
                const builds = yield* BuildsService
                return yield* builds.artifacts(
                    input.query,
                    isPlatformOperator(context)
                )
            })
    }

    @Implement(bffBuildsContract.artifact)
    artifact() {
        return procedure(bffBuildsContract.artifact)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input, context }) {
                const builds = yield* BuildsService
                return yield* builds.artifact(
                    input.params.id,
                    isPlatformOperator(context)
                )
            })
    }

    @Implement(bffBuildsContract.capabilities)
    capabilities() {
        return procedure(bffBuildsContract.capabilities)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const builds = yield* BuildsService
                return yield* builds.capabilities()
            })
    }

    @Implement(bffBuildsContract.registryCredentials)
    registryCredentials() {
        return procedure(bffBuildsContract.registryCredentials)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.registryCredentials(input.query.projectId)
            })
    }

    @Implement(bffBuildsContract.saveRegistryCredential)
    saveRegistryCredential() {
        return procedure(bffBuildsContract.saveRegistryCredential)
            .use(requireAuth())
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.saveRegistryCredential(input)
            })
    }

    @Implement(bffBuildsContract.removeRegistryCredential)
    removeRegistryCredential() {
        return procedure(bffBuildsContract.removeRegistryCredential)
            .use(requireAuth())
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.removeRegistryCredential(
                    input.query.projectId,
                    input.params.id
                )
            })
    }

    @Implement(bffBuildsContract.registryImages)
    registryImages() {
        return procedure(bffBuildsContract.registryImages)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.registryImages(input.query)
            })
    }

    @Implement(bffBuildsContract.registryImage)
    registryImage() {
        return procedure(bffBuildsContract.registryImage)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.registryImage(input.query)
            })
    }

    @Implement(bffBuildsContract.deleteRegistryTag)
    deleteRegistryTag() {
        return procedure(bffBuildsContract.deleteRegistryTag)
            .use(requireAuth())
            .use(accessDelegated(DELETE_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.deleteRegistryTag(input.query)
            })
    }

    @Implement(bffBuildsContract.registryGc)
    registryGc() {
        return procedure(bffBuildsContract.registryGc)
            .use(requireAuth())
            .use(accessDelegated(DELETE_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.registryGc(input)
            })
    }

    @Implement(bffBuildsContract.vulnerabilities)
    vulnerabilities() {
        return procedure(bffBuildsContract.vulnerabilities)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.vulnerabilities(input.query)
            })
    }
}
