import { Cause, Context, Data, Effect } from 'effect'

import { createORPCClient } from '@orpc/client'
import { createEffectClient } from '@orpc/effect'
import { OpenAPILink } from '@orpc/openapi/fetch'
import type { ApiServiceName } from '@deployer/env'

import { PlatformSecret } from '../../core/modules/auth/orpc/secrets'
import {
    SYSTEM_ACTOR_HEADER,
    signSystemActorClaim,
} from '../../core/modules/auth/system-actor/system-actor'
import { ServiceClients } from '../service-client/service-client'
import { isWorkerScope, type WorkerScope } from './worker-role'
import { sanitizeWorkerError } from './worker-runtime'

import type { ContractRouterClient, RouterContract } from '@orpc/contract'

export type WorkerTaskService =
    'identity' | 'fleet' | 'health' | 'project' | 'bff'

export class WorkerTaskUnavailable extends Data.TaggedError(
    'WorkerTaskUnavailable'
)<{
    readonly service: WorkerTaskService
    readonly task: string
    readonly reason: string
    readonly cause?: unknown
}> {}

export type WorkerTaskClientRequirements = ServiceClients | PlatformSecret

export type WorkerTaskClientShape = {
    readonly scope?: WorkerScope
    readonly source: string
    readonly run: (
        service: WorkerTaskService,
        contract: RouterContract,
        task: string
    ) => Effect.Effect<
        unknown,
        WorkerTaskUnavailable,
        WorkerTaskClientRequirements
    >
}

type TaskClient = {
    readonly run: (input: {
        readonly task: string
    }) => Effect.Effect<{ readonly result: unknown }, unknown>
}

const taskClientOf = (raw: unknown): TaskClient => raw as TaskClient

const bffTaskClient = (contract: RouterContract, token: string): TaskClient => {
    const link = new OpenAPILink(contract, {
        origin: process.env.BFF_INTERNAL_URL ?? 'http://svc-bff:3005',
        headers: () => ({ [SYSTEM_ACTOR_HEADER]: token }),
    })
    return createEffectClient(
        createORPCClient<ContractRouterClient<RouterContract>>(link)
    ) as unknown as TaskClient
}

/**
 * Calls an owning tier service's internal worker-task procedure as this worker scope.
 *
 * Each call reads the platform secret and signs a fresh system-actor claim bound to the target
 * service, so neither the token nor a client is cached. The BFF is reached directly through
 * `BFF_INTERNAL_URL`; every other service uses the shared service-client registry.
 */
export class WorkerTaskClient extends Context.Service<
    WorkerTaskClient,
    WorkerTaskClientShape
>()('shared/WorkerTaskClient') {
    static readonly live = class WorkerTaskClientImpl implements WorkerTaskClientShape {
        readonly scope?: WorkerScope
        readonly source: string

        constructor(scope?: WorkerScope, source?: string) {
            const envScope = process.env.DEPLOYER_WORKER_SCOPE
            const resolvedScope =
                scope ?? (isWorkerScope(envScope) ? envScope : undefined)
            this.scope = resolvedScope
            const requested = source?.trim()
            const configured = process.env.DEPLOYER_WORKER_SOURCE?.trim()
            this.source = requested
                ? requested
                : configured
                  ? configured
                  : resolvedScope
                    ? `svc-${resolvedScope}-worker`
                    : 'svc-worker'
        }

        run(
            service: WorkerTaskService,
            contract: RouterContract,
            task: string
        ): Effect.Effect<
            unknown,
            WorkerTaskUnavailable,
            WorkerTaskClientRequirements
        > {
            const source = this.source
            return Effect.gen(function* () {
                const platformSecret = yield* PlatformSecret
                const secret = yield* Effect.suspend(() =>
                    platformSecret.get()
                ).pipe(
                    Effect.catchCause((cause) =>
                        Cause.hasInterrupts(cause)
                            ? Effect.failCause(
                                  cause as Cause.Cause<WorkerTaskUnavailable>
                              )
                            : Effect.fail(
                                  new WorkerTaskUnavailable({
                                      service,
                                      task,
                                      reason: `platform secret lookup failed: ${sanitizeWorkerError(Cause.squash(cause))}`,
                                      cause: Cause.squash(cause),
                                  })
                              )
                    )
                )
                if (secret === null || secret.trim() === '') {
                    return yield* Effect.fail(
                        new WorkerTaskUnavailable({
                            service,
                            task,
                            reason: 'the platform secret is not configured',
                        })
                    )
                }

                return yield* Effect.gen(function* () {
                    const token = signSystemActorClaim(
                        { source, aud: service },
                        secret
                    )
                    const client =
                        service === 'bff'
                            ? bffTaskClient(contract, token)
                            : taskClientOf(
                                  (yield* ServiceClients).systemActorEffectFor(
                                      service as ApiServiceName,
                                      contract,
                                      token
                                  )
                              )
                    const output = yield* client.run({ task })
                    return output.result
                }).pipe(
                    Effect.catchCause((cause) =>
                        Cause.hasInterrupts(cause)
                            ? Effect.failCause(
                                  cause as Cause.Cause<WorkerTaskUnavailable>
                              )
                            : Effect.fail(
                                  new WorkerTaskUnavailable({
                                      service,
                                      task,
                                      reason: sanitizeWorkerError(
                                          Cause.squash(cause)
                                      ),
                                      cause: Cause.squash(cause),
                                  })
                              )
                    )
                )
            })
        }
    }
}
