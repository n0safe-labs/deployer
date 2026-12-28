import { Cause, Context, Data, Effect } from 'effect'

import {
    jobsInternalContract,
    type JobQueueCancelInput,
    type JobQueueCancelOutput,
    type JobQueueClaimInput,
    type JobQueueClaimOutput,
    type JobQueueCompleteInput,
    type JobQueueCompleteOutput,
    type JobQueueEnqueueInput,
    type JobQueueEnqueueOutput,
    type JobQueueFailInput,
    type JobQueueFailOutput,
    type JobQueueGetInput,
    type JobQueueGetOutput,
    type JobQueueHeartbeatInput,
    type JobQueueHeartbeatOutput,
    type JobQueueListInput,
    type JobQueueListOutput,
    type JobQueueReapInput,
    type JobQueueReapOutput,
    type JobQueueScheduleDeleteInput,
    type JobQueueScheduleDeleteOutput,
    type JobQueueScheduleInput,
    type JobQueueScheduleListInput,
    type JobQueueScheduleListOutput,
    type JobQueueScheduleUpsertOutput,
    type JobsInternalContract,
} from '@deployer/jobs-contracts'

import { PlatformSecret } from '../../core/modules/auth/orpc/secrets'
import { signSystemActorClaim } from '../../core/modules/auth/system-actor/system-actor'
import { ServiceClients } from '../service-client/service-client'

import type { ServiceClientRegistry } from '../service-client/service-client'
import type { WorkerScope } from './worker-role'
import type { ContractRouterClient } from '@orpc/contract'
import type { EffectClient } from '@orpc/effect'

/** The jobs service could not be reached, or the platform secret could not be read. */
export class WorkerQueueUnavailable extends Data.TaggedError(
    'WorkerQueueUnavailable'
)<{
    readonly operation: string
    readonly reason: string
    readonly cause?: unknown
}> {}

export type WorkerQueueClientRequirements = PlatformSecret | ServiceClients

export type WorkerQueueClientShape = {
    readonly scope?: WorkerScope
    readonly source?: string
    readonly enqueue: (
        input: JobQueueEnqueueInput
    ) => Effect.Effect<
        JobQueueEnqueueOutput,
        WorkerQueueUnavailable,
        WorkerQueueClientRequirements
    >
    readonly claim: (
        input: JobQueueClaimInput
    ) => Effect.Effect<
        JobQueueClaimOutput,
        WorkerQueueUnavailable,
        WorkerQueueClientRequirements
    >
    readonly heartbeat: (
        input: JobQueueHeartbeatInput
    ) => Effect.Effect<
        JobQueueHeartbeatOutput,
        WorkerQueueUnavailable,
        WorkerQueueClientRequirements
    >
    readonly complete: (
        input: JobQueueCompleteInput
    ) => Effect.Effect<
        JobQueueCompleteOutput,
        WorkerQueueUnavailable,
        WorkerQueueClientRequirements
    >
    readonly fail: (
        input: JobQueueFailInput
    ) => Effect.Effect<
        JobQueueFailOutput,
        WorkerQueueUnavailable,
        WorkerQueueClientRequirements
    >
    readonly cancel: (
        input: JobQueueCancelInput
    ) => Effect.Effect<
        JobQueueCancelOutput,
        WorkerQueueUnavailable,
        WorkerQueueClientRequirements
    >
    readonly get: (
        input: JobQueueGetInput
    ) => Effect.Effect<
        JobQueueGetOutput,
        WorkerQueueUnavailable,
        WorkerQueueClientRequirements
    >
    readonly list: (
        input: JobQueueListInput
    ) => Effect.Effect<
        JobQueueListOutput,
        WorkerQueueUnavailable,
        WorkerQueueClientRequirements
    >
    readonly upsertSchedule: (
        input: JobQueueScheduleInput
    ) => Effect.Effect<
        JobQueueScheduleUpsertOutput,
        WorkerQueueUnavailable,
        WorkerQueueClientRequirements
    >
    readonly listSchedules: (
        input?: JobQueueScheduleListInput
    ) => Effect.Effect<
        JobQueueScheduleListOutput,
        WorkerQueueUnavailable,
        WorkerQueueClientRequirements
    >
    readonly deleteSchedule: (
        input: JobQueueScheduleDeleteInput
    ) => Effect.Effect<
        JobQueueScheduleDeleteOutput,
        WorkerQueueUnavailable,
        WorkerQueueClientRequirements
    >
    readonly reap: (
        input: JobQueueReapInput
    ) => Effect.Effect<
        JobQueueReapOutput,
        WorkerQueueUnavailable,
        WorkerQueueClientRequirements
    >
}

type JobsInternalEffectClient = EffectClient<
    ContractRouterClient<JobsInternalContract>
>

const describeError = (error: unknown): string =>
    error instanceof Error && error.message !== ''
        ? error.message
        : String(error)

/**
 * The jobs service's internal contract, called as this worker scope.
 *
 * Every operation reads the platform secret and mints a fresh system-actor claim for `aud: jobs`:
 * a claim expires in a minute and belongs to one call, so neither the token nor the client is cached.
 */
export class WorkerQueueClient extends Context.Service<
    WorkerQueueClient,
    WorkerQueueClientShape
>()('shared/WorkerQueueClient') {
    static readonly live = class WorkerQueueClientImpl implements WorkerQueueClientShape {
        readonly scope: WorkerScope
        readonly source: string

        constructor(scope: WorkerScope, source?: string) {
            this.scope = scope
            const requested = source?.trim()
            const configured = process.env.DEPLOYER_WORKER_SOURCE?.trim()
            this.source = requested
                ? requested
                : configured
                  ? configured
                  : `svc-${scope}-worker`
        }

        private call<A>(
            operation: string,
            run: (client: JobsInternalEffectClient) => Effect.Effect<A, unknown>
        ): Effect.Effect<
            A,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            const source = this.source
            return Effect.gen(function* () {
                const clients = yield* ServiceClients
                const platformSecret = yield* PlatformSecret
                const secret = yield* Effect.suspend(() =>
                    platformSecret.get()
                ).pipe(
                    Effect.catchCause((cause) =>
                        Cause.hasInterrupts(cause)
                            ? Effect.failCause(
                                  cause as Cause.Cause<WorkerQueueUnavailable>
                              )
                            : Effect.fail(
                                  new WorkerQueueUnavailable({
                                      operation,
                                      reason: `platform secret lookup failed: ${describeError(Cause.squash(cause))}`,
                                      cause: Cause.squash(cause),
                                  })
                              )
                    )
                )
                if (secret === null || secret.trim() === '') {
                    return yield* Effect.fail(
                        new WorkerQueueUnavailable({
                            operation,
                            reason: 'the platform secret is not configured',
                        })
                    )
                }
                const token = signSystemActorClaim(
                    { source, aud: 'jobs' },
                    secret
                )
                const client = clientFor(clients, token)
                return yield* run(client).pipe(
                    Effect.catchCause((cause) =>
                        Cause.hasInterrupts(cause)
                            ? Effect.failCause(
                                  cause as Cause.Cause<WorkerQueueUnavailable>
                              )
                            : Effect.fail(
                                  new WorkerQueueUnavailable({
                                      operation,
                                      reason: describeError(
                                          Cause.squash(cause)
                                      ),
                                      cause: Cause.squash(cause),
                                  })
                              )
                    )
                )
            })
        }

        enqueue(
            input: JobQueueEnqueueInput
        ): Effect.Effect<
            JobQueueEnqueueOutput,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            return this.call('enqueue', (client) => client.enqueue(input))
        }

        claim(
            input: JobQueueClaimInput
        ): Effect.Effect<
            JobQueueClaimOutput,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            return this.call('claim', (client) => client.claim(input))
        }

        heartbeat(
            input: JobQueueHeartbeatInput
        ): Effect.Effect<
            JobQueueHeartbeatOutput,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            return this.call('heartbeat', (client) => client.heartbeat(input))
        }

        complete(
            input: JobQueueCompleteInput
        ): Effect.Effect<
            JobQueueCompleteOutput,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            return this.call('complete', (client) => client.complete(input))
        }

        fail(
            input: JobQueueFailInput
        ): Effect.Effect<
            JobQueueFailOutput,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            return this.call('fail', (client) => client.fail(input))
        }

        cancel(
            input: JobQueueCancelInput
        ): Effect.Effect<
            JobQueueCancelOutput,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            return this.call('cancel', (client) => client.cancel(input))
        }

        get(
            input: JobQueueGetInput
        ): Effect.Effect<
            JobQueueGetOutput,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            return this.call('get', (client) => client.get(input))
        }

        list(
            input: JobQueueListInput
        ): Effect.Effect<
            JobQueueListOutput,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            return this.call('list', (client) => client.list(input))
        }

        upsertSchedule(
            input: JobQueueScheduleInput
        ): Effect.Effect<
            JobQueueScheduleUpsertOutput,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            return this.call('schedules.upsert', (client) =>
                client.schedules.upsert(input)
            )
        }

        listSchedules(
            input: JobQueueScheduleListInput = {}
        ): Effect.Effect<
            JobQueueScheduleListOutput,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            return this.call('schedules.list', (client) =>
                client.schedules.list(input)
            )
        }

        deleteSchedule(
            input: JobQueueScheduleDeleteInput
        ): Effect.Effect<
            JobQueueScheduleDeleteOutput,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            return this.call('schedules.delete', (client) =>
                client.schedules.delete(input)
            )
        }

        reap(
            input: JobQueueReapInput
        ): Effect.Effect<
            JobQueueReapOutput,
            WorkerQueueUnavailable,
            WorkerQueueClientRequirements
        > {
            return this.call('reap', (client) => client.reap(input))
        }
    }
}

function clientFor(
    clients: ServiceClientRegistry,
    token: string
): JobsInternalEffectClient {
    return clients.systemActorEffectFor(
        // `@deployer/env` dist types lag the source catalog's new `jobs` service.
        'jobs' as never,
        jobsInternalContract,
        token
    ) as unknown as JobsInternalEffectClient
}
