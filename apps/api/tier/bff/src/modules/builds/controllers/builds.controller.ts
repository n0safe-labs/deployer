import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { buildsContract } from '@deployer/bff-contracts/modules/builds'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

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
    @Implement(buildsContract.attempts)
    attempts() {
        return procedure(buildsContract.attempts)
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

    @Implement(buildsContract.attempt)
    attempt() {
        return procedure(buildsContract.attempt)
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

    @Implement(buildsContract.logs)
    logs() {
        return procedure(buildsContract.logs)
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

    @Implement(buildsContract.logStream)
    logStream() {
        return procedure(buildsContract.logStream)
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

    @Implement(buildsContract.artifacts)
    artifacts() {
        return procedure(buildsContract.artifacts)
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

    @Implement(buildsContract.artifact)
    artifact() {
        return procedure(buildsContract.artifact)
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

    @Implement(buildsContract.capabilities)
    capabilities() {
        return procedure(buildsContract.capabilities)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const builds = yield* BuildsService
                return yield* builds.capabilities()
            })
    }

    @Implement(buildsContract.registryCredentials)
    registryCredentials() {
        return procedure(buildsContract.registryCredentials)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.registryCredentials(input.query.projectId)
            })
    }

    @Implement(buildsContract.saveRegistryCredential)
    saveRegistryCredential() {
        return procedure(buildsContract.saveRegistryCredential)
            .use(requireAuth())
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.saveRegistryCredential(input)
            })
    }

    @Implement(buildsContract.removeRegistryCredential)
    removeRegistryCredential() {
        return procedure(buildsContract.removeRegistryCredential)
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

    @Implement(buildsContract.registryImages)
    registryImages() {
        return procedure(buildsContract.registryImages)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.registryImages(input.query)
            })
    }

    @Implement(buildsContract.registryImage)
    registryImage() {
        return procedure(buildsContract.registryImage)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.registryImage(input.query)
            })
    }

    @Implement(buildsContract.deleteRegistryTag)
    deleteRegistryTag() {
        return procedure(buildsContract.deleteRegistryTag)
            .use(requireAuth())
            .use(accessDelegated(DELETE_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.deleteRegistryTag(input.query)
            })
    }

    @Implement(buildsContract.registryGc)
    registryGc() {
        return procedure(buildsContract.registryGc)
            .use(requireAuth())
            .use(accessDelegated(DELETE_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.registryGc(input)
            })
    }

    @Implement(buildsContract.vulnerabilities)
    vulnerabilities() {
        return procedure(buildsContract.vulnerabilities)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const builds = yield* BuildsService
                return yield* builds.vulnerabilities(input.query)
            })
    }
}
