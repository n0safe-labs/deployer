import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    projectRegistryContract,
    projectRegistryImagesContract,
} from '@deployer/runtime-contracts'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import {
    PROJECT_REGISTRY_READ_ROLES,
    PROJECT_REGISTRY_WRITE_ROLES,
    ProjectRegistryCredentials,
} from '../project-registry-credentials/project-registry-credentials'
import { ProjectRegistryImages } from '../services/project-registry-images.service'

/** A registry tag delete/GC is a destructive platform act on top of the project role. */
const REGISTRY_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

const READ_SCOPE_REASON =
    'the runtime resolves the project’s registry credential and asserts the caller’s project role before listing or inspecting an image'

const WRITE_SCOPE_REASON =
    'the runtime asserts the caller’s project manage role before saving a registry credential'

const DELETE_SCOPE_REASON =
    'the runtime asserts the caller’s project manage role and the platform registry capability before deleting a tag or running retention'

type AuthContext = {
    readonly auth: {
        readonly user: { readonly id: string } | null
    }
}

function callerId(context: AuthContext): string {
    if (context.auth.user === null) {
        throw new ORPCError('UNAUTHORIZED', {
            message: 'Authentication required',
        })
    }
    return context.auth.user.id
}

function assertReadAccess(projectId: string, context: AuthContext) {
    return Effect.gen(function* () {
        const access = yield* ProjectAccessService
        yield* access.assertProjectAccess(projectId, callerId(context), [
            ...PROJECT_REGISTRY_READ_ROLES,
        ])
    })
}

function assertWriteAccess(projectId: string, context: AuthContext) {
    return Effect.gen(function* () {
        const access = yield* ProjectAccessService
        yield* access.assertProjectAccess(projectId, callerId(context), [
            ...PROJECT_REGISTRY_WRITE_ROLES,
        ])
    })
}

/**
 * C05 / FEAT-041 — the project registry surface behind the builds screen.
 *
 * ── TWO GATES, TWO REASONS ─────────────────────────────────────────────────
 * A credential is a project fact: reads need owner/maintainer/deployer (a deploy
 * needs the pull auth), writes need owner/maintainer. Deleting a tag or running
 * retention additionally mutates a PLATFORM registry, so those two procedures
 * also require the `registry:write` capability and a platform operator role,
 * exactly like the embedded-registry controller. A project owner who is not an
 * operator can see and manage credentials but cannot delete registry bytes.
 *
 * The middleware is authentication only; the project role is proven inside the
 * handler beside the data (`SEC-010`), because the runtime cannot see the project
 * tier's collaborator rows from a route parameter.
 */
@Controller()
export class ProjectRegistryController {
    @Implement(projectRegistryContract.credentials)
    credentials() {
        return procedure(projectRegistryContract.credentials)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const credentials = yield* ProjectRegistryCredentials
                const views = yield* credentials.list(
                    input.query.projectId,
                    callerId(context)
                )
                return { credentials: views }
            })
    }

    @Implement(projectRegistryContract.saveCredential)
    saveCredential() {
        return procedure(projectRegistryContract.saveCredential)
            .use(requireAuth())
            .use(accessDelegated(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const credentials = yield* ProjectRegistryCredentials
                const { projectId, ...body } = input
                yield* assertWriteAccess(projectId, context)
                return yield* credentials.save(callerId(context), {
                    projectId,
                    ...body,
                })
            })
    }

    @Implement(projectRegistryContract.removeCredential)
    removeCredential() {
        return procedure(projectRegistryContract.removeCredential)
            .use(requireAuth())
            .use(accessDelegated(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const credentials = yield* ProjectRegistryCredentials
                yield* assertWriteAccess(input.query.projectId, context)
                return yield* credentials.remove(
                    callerId(context),
                    input.query.projectId,
                    input.params.id
                )
            })
    }

    @Implement(projectRegistryImagesContract.list)
    images() {
        return procedure(projectRegistryImagesContract.list)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertReadAccess(input.query.projectId, context)
                const images = yield* ProjectRegistryImages
                return yield* images.list(input.query.projectId, input.query)
            })
    }

    @Implement(projectRegistryImagesContract.inspect)
    image() {
        return procedure(projectRegistryImagesContract.inspect)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertReadAccess(input.query.projectId, context)
                const images = yield* ProjectRegistryImages
                return yield* images.inspect(input.query.projectId, {
                    repository: input.query.repository,
                    reference: input.query.reference,
                })
            })
    }

    @Implement(projectRegistryImagesContract.deleteTag)
    deleteTag() {
        return procedure(projectRegistryImagesContract.deleteTag)
            .use(requireAuth())
            .use(requirePlatformRole([...REGISTRY_OPERATOR_ROLES]))
            .use(accessDelegated(DELETE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertWriteAccess(input.query.projectId, context)
                const images = yield* ProjectRegistryImages
                return yield* images.deleteTag(input.query.projectId, {
                    repository: input.query.repository,
                    tag: input.query.tag,
                })
            })
    }

    @Implement(projectRegistryImagesContract.gc)
    gc() {
        return procedure(projectRegistryImagesContract.gc)
            .use(requireAuth())
            .use(requirePlatformRole([...REGISTRY_OPERATOR_ROLES]))
            .use(accessDelegated(DELETE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertWriteAccess(input.projectId, context)
                const images = yield* ProjectRegistryImages
                return yield* images.gc(input.projectId, input)
            })
    }

    @Implement(projectRegistryImagesContract.vulnerabilities)
    vulnerabilities() {
        return procedure(projectRegistryImagesContract.vulnerabilities)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                yield* assertReadAccess(input.query.projectId, context)
                const images = yield* ProjectRegistryImages
                return yield* images.vulnerabilities(input.query.projectId, {
                    repository: input.query.repository,
                    digest: input.query.digest,
                    limit: input.query.limit,
                })
            })
    }
}
