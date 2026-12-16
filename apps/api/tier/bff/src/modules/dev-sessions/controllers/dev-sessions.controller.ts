import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { devSessionsBffContract } from '@deployer/bff-contracts/modules/dev-sessions'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { DevSessionsService } from '../services/dev-sessions.service'

/**
 * Dev sessions screens (D04): start/stop/heartbeat/current + capability.
 *
 * Every procedure declares exactly one access middleware. The actor always
 * comes from the authenticated session (`context.auth`), never the body —
 * the contract bodies carry no actor field. The heartbeat token is the
 * strict `{ sessionId, token }` body (primary amendment): forwarded once,
 * never logged. The one-time token is returned only by `start`.
 */
const RUNTIME_REASON =
    'svc-runtime owns dev sessions and per-environment capabilities (project role, lifecycle, token scope) and decides what this caller may do; the BFF forwards the caller\u2019s credentials and never re-implements the rule'

@Controller()
export class DevSessionsController {
    @Implement(devSessionsBffContract.start)
    start() {
        return procedure(devSessionsBffContract.start)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ context, input }) {
                const sessions = yield* DevSessionsService
                // The contract composes writes as `{ body }` (the diagnostics precedent).
                const body = input.body
                return yield* sessions.start(
                    body.serviceId,
                    context.auth.requireAuth().user.id,
                    {
                        ...(body.imageTag === undefined
                            ? {}
                            : { baseImageTag: body.imageTag }),
                        ...(body.projectId === undefined
                            ? {}
                            : { projectId: body.projectId }),
                    }
                )
            })
    }

    @Implement(devSessionsBffContract.stop)
    stop() {
        return procedure(devSessionsBffContract.stop)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ context, input }) {
                const sessions = yield* DevSessionsService
                const stopped = yield* sessions.stop(
                    input.body.serviceId,
                    context.auth.requireAuth().user.id
                )
                return { session: stopped }
            })
    }

    @Implement(devSessionsBffContract.heartbeat)
    heartbeat() {
        return procedure(devSessionsBffContract.heartbeat)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ context, input }) {
                const sessions = yield* DevSessionsService
                const body = input.body
                // Strict { sessionId, token }: forwarded once for hash
                // comparison at the runtime, never logged or persisted here.
                const answer = yield* sessions.heartbeat(
                    body.sessionId,
                    body.token,
                    context.auth.requireAuth().user.id
                )
                return { session: answer.session }
            })
    }

    @Implement(devSessionsBffContract.current)
    current() {
        return procedure(devSessionsBffContract.current)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ context, input }) {
                const sessions = yield* DevSessionsService
                return yield* sessions.current(
                    input.query.serviceId,
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(devSessionsBffContract.history)
    history() {
        return procedure(devSessionsBffContract.history)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ context, input }) {
                const sessions = yield* DevSessionsService
                return yield* sessions.history(
                    input.query.serviceId,
                    input.query.sessionId,
                    context.auth.requireAuth().user.id,
                    input.query.limit
                )
            })
    }

    @Implement(devSessionsBffContract.setCapability)
    setCapability() {
        return procedure(devSessionsBffContract.setCapability)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ context, input }) {
                const sessions = yield* DevSessionsService
                const body = input.body
                const capability = yield* sessions.setCapability(
                    {
                        serviceId: body.serviceId,
                        environment: body.environment,
                        ...(body.kind === undefined ? {} : { kind: body.kind }),
                        enabled: body.enabled,
                        allowDeployment: body.allowDeployment,
                        allowPreview: body.allowPreview,
                        allowDevSession: body.allowDevSession,
                    },
                    // Actor from the session, never the body.
                    context.auth.requireAuth().user.id
                )
                return { capability }
            })
    }
}
