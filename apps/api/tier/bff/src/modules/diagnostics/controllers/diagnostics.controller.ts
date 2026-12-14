import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { diagnosticsContract } from '@deployer/bff-contracts/modules/diagnostics'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import {
    DiagnosticsService,
    type DiagnosticActor,
} from '../services/diagnostics.service'

/** The existing platform-administration gate; `audit:read` alone is not enough. */
const PLATFORM_DIAGNOSTIC_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the BFF stores bundles in the platform database; no downstream service; downloads and uploads are platform-admin gated here'

/**
 * The authenticated actor as the bundle records it: the user id always, the
 * human label (name, else email) when the session carries one.
 */
function actorOf(context: {
    readonly auth: {
        readonly requireAuth: () => {
            readonly user: {
                readonly id: string
                readonly name?: unknown
                readonly email?: unknown
            }
        }
    }
}): DiagnosticActor {
    const user = context.auth.requireAuth().user
    const label =
        typeof user.name === 'string' && user.name !== ''
            ? user.name
            : typeof user.email === 'string' && user.email !== ''
              ? user.email
              : null
    return { id: user.id, label }
}

/**
 * Support diagnostic bundles (`/diagnostics`).
 *
 * Every procedure is a platform administrator/operator operation, and every
 * one declares the same delegated access: the BFF itself stores the bundles
 * in the platform database, so there is no downstream service to re-check a
 * role — the gate here is the gate.
 */
@Controller()
export class DiagnosticsController {
    @Implement(diagnosticsContract.list)
    list() {
        return procedure(diagnosticsContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DIAGNOSTIC_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const diagnostics = yield* DiagnosticsService
                return yield* diagnostics.list(input.query.limit)
            })
    }

    @Implement(diagnosticsContract.collect)
    collect() {
        return procedure(diagnosticsContract.collect)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DIAGNOSTIC_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const diagnostics = yield* DiagnosticsService
                return yield* diagnostics.collect(input, actorOf(context))
            })
    }

    @Implement(diagnosticsContract.get)
    get() {
        return procedure(diagnosticsContract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DIAGNOSTIC_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const diagnostics = yield* DiagnosticsService
                return yield* diagnostics.get(input.params.id)
            })
    }

    @Implement(diagnosticsContract.download)
    download() {
        return procedure(diagnosticsContract.download)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DIAGNOSTIC_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const diagnostics = yield* DiagnosticsService
                return yield* diagnostics.download(input.params.id)
            })
    }

    @Implement(diagnosticsContract.upload)
    upload() {
        return procedure(diagnosticsContract.upload)
            .use(requireAuth())
            .use(requirePlatformRole([...PLATFORM_DIAGNOSTIC_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const diagnostics = yield* DiagnosticsService
                return yield* diagnostics.upload(
                    input.params.id,
                    input.body.destination,
                    actorOf(context)
                )
            })
    }
}
