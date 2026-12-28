import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { buildsContract } from '@deployer/runtime-contracts/modules/builds'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RuntimeForbidden } from '../../../core/runtime.errors'

import { BuildCapabilitiesService } from '../build-capabilities/build-capabilities.service'
import {
    BUILDS_READ_SCOPE_REASON,
    BuildsService,
    type BuildsAccess,
} from '../builds.service'

/**
 * Capabilities carry no project scope (builder/SBOM/provenance/registry
 * availability is a node fact) and no secret, so there is no project
 * membership to prove beside the data: the decision delegated to the handler
 * is "authenticated caller only", which `requireAuth()` + this declaration
 * state explicitly for the access audit.
 */
const BUILDS_CAPABILITIES_SCOPE_REASON =
    'build capabilities are a node fact with no project scope and no secret; any authenticated caller may read them'

const PLATFORM_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

type AuthContext = {
    readonly auth: {
        readonly user: { readonly id: string; readonly role?: unknown } | null
    }
}

function callerId(context: AuthContext): string {
    if (context.auth.user === null) {
        throw new RuntimeForbidden({ reason: 'Authentication required' })
    }
    return context.auth.user.id
}

function isPlatformOperator(context: AuthContext): boolean {
    const role = context.auth.user?.role
    return (
        typeof role === 'string' &&
        (PLATFORM_OPERATOR_ROLES as readonly string[]).includes(role)
    )
}

function accessOf(context: AuthContext): BuildsAccess {
    return {
        requesterId: callerId(context),
        platformOperator: isPlatformOperator(context),
    }
}

/**
 * C05 — the build ledger, log history/live tail, artifacts and capabilities.
 *
 * Every procedure needs a session. A project-scoped read re-checks membership
 * beside the data (`SEC-010`: the runtime cannot see the project tier's
 * collaborator rows), and a list without a project/service/deployment filter
 * is refused for non-operators before any row is read.
 */
@Controller()
export class BuildsController {
    @Implement(buildsContract.attempts)
    attempts() {
        return procedure(buildsContract.attempts)
            .use(requireAuth())
            .use(accessDelegated(BUILDS_READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const builds = yield* BuildsService
                return yield* builds.listAttempts({
                    query: input.query,
                    access: accessOf(context),
                })
            })
    }

    @Implement(buildsContract.attempt)
    attempt() {
        return procedure(buildsContract.attempt)
            .use(requireAuth())
            .use(accessDelegated(BUILDS_READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const builds = yield* BuildsService
                return yield* builds.getAttempt({
                    id: input.params.id,
                    access: accessOf(context),
                })
            })
    }

    @Implement(buildsContract.logs)
    logs() {
        return procedure(buildsContract.logs)
            .use(requireAuth())
            .use(accessDelegated(BUILDS_READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const builds = yield* BuildsService
                return yield* builds.getLogs({
                    id: input.params.id,
                    afterSeq: input.query.afterSeq,
                    limit: input.query.limit,
                    access: accessOf(context),
                })
            })
    }

    @Implement(buildsContract.logStream)
    logStream() {
        return procedure(buildsContract.logStream)
            .use(requireAuth())
            .use(accessDelegated(BUILDS_READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const builds = yield* BuildsService
                return yield* builds.streamLogs({
                    id: input.params.id,
                    afterSeq: input.query?.afterSeq,
                    access: accessOf(context),
                })
            })
    }

    @Implement(buildsContract.artifacts)
    artifacts() {
        return procedure(buildsContract.artifacts)
            .use(requireAuth())
            .use(accessDelegated(BUILDS_READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const builds = yield* BuildsService
                return yield* builds.listArtifacts({
                    query: input.query,
                    access: accessOf(context),
                })
            })
    }

    @Implement(buildsContract.artifact)
    artifact() {
        return procedure(buildsContract.artifact)
            .use(requireAuth())
            .use(accessDelegated(BUILDS_READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const builds = yield* BuildsService
                return yield* builds.getArtifact({
                    id: input.params.id,
                    access: accessOf(context),
                })
            })
    }

    @Implement(buildsContract.capabilities)
    capabilities() {
        return procedure(buildsContract.capabilities)
            .use(requireAuth())
            .use(accessDelegated(BUILDS_CAPABILITIES_SCOPE_REASON))
            .effect(function* () {
                const capabilities = yield* BuildCapabilitiesService
                return yield* capabilities.probe()
            })
    }
}
