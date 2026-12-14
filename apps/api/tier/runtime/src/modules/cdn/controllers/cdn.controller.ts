import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    cdnConfigurationCreateContract,
    cdnConfigurationDeleteContract,
    cdnConfigurationGetContract,
    cdnConfigurationListContract,
    cdnConfigurationUpdateContract,
    cdnPurgeContract,
    cdnPurgesContract,
    cdnStatusContract,
} from '@deployer/runtime-contracts/modules/cdn'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { CDN_PLATFORM_ROLES } from '../cdn.rules'
import { CdnService } from '../services/cdn.service'

/**
 * A project-scoped configuration is checked beside the data (`SEC-010`): the
 * service resolves the row's project and asserts the caller's role. An
 * organization-wide row has no project to delegate, so the platform-role gate
 * is its authority — the same rule the runtime tables use.
 */
const SCOPE_REASON =
    'the CDN service resolves the configuration\u2019s project (when it has one) and asserts the caller\u2019s project role before reading, writing or purging it; an organization-wide row is gated by the platform role'

/** A purge refusal is a typed result; the controller never turns it into a 5xx. */
@Controller()
export class CdnController {
    @Implement(cdnConfigurationListContract)
    list() {
        return procedure(cdnConfigurationListContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...CDN_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const cdn = yield* CdnService
                const rows = yield* cdn.list({
                    ...(input.query.projectId === undefined
                        ? {}
                        : { projectId: input.query.projectId }),
                    limit: input.query.limit,
                    requesterId: callerId(context),
                })
                return {
                    data: rows,
                    generatedAt: new Date().toISOString(),
                }
            })
    }

    @Implement(cdnConfigurationGetContract)
    get() {
        return procedure(cdnConfigurationGetContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...CDN_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const cdn = yield* CdnService
                return yield* cdn.get({
                    id: input.params.id,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(cdnConfigurationCreateContract)
    create() {
        return procedure(cdnConfigurationCreateContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...CDN_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const cdn = yield* CdnService
                return yield* cdn.create({
                    body: input,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(cdnConfigurationUpdateContract)
    update() {
        return procedure(cdnConfigurationUpdateContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...CDN_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const cdn = yield* CdnService
                return yield* cdn.update({
                    id: input.params.id,
                    body: input.body,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(cdnConfigurationDeleteContract)
    delete() {
        return procedure(cdnConfigurationDeleteContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...CDN_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const cdn = yield* CdnService
                yield* cdn.remove({
                    id: input.params.id,
                    requesterId: callerId(context),
                })
                return { deleted: true as const }
            })
    }

    @Implement(cdnPurgeContract)
    purge() {
        return procedure(cdnPurgeContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...CDN_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const cdn = yield* CdnService
                return yield* cdn.purge({
                    id: input.params.id,
                    kind: input.body.kind,
                    targets: input.body.targets,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(cdnPurgesContract)
    purges() {
        return procedure(cdnPurgesContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...CDN_PLATFORM_ROLES]))
            .effect(function* ({ input, context }) {
                const cdn = yield* CdnService
                return {
                    data: yield* cdn.purges({
                        id: input.params.id,
                        limit: input.query.limit,
                        requesterId: callerId(context),
                    }),
                }
            })
    }

    @Implement(cdnStatusContract)
    status() {
        return procedure(cdnStatusContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .use(requirePlatformRole([...CDN_PLATFORM_ROLES]))
            .effect(function* ({ context }) {
                const cdn = yield* CdnService
                return yield* cdn.status({ requesterId: callerId(context) })
            })
    }
}

function callerId(context: {
    readonly auth: { readonly user: { readonly id: string } | null }
}): string {
    if (context.auth.user === null) {
        throw new ORPCError('UNAUTHORIZED', {
            message: 'Authentication required',
        })
    }
    return context.auth.user.id
}
