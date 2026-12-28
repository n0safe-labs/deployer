import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    JobQueueJob,
    JobQueuePayload,
    JobQueueScheduleKind,
} from '@deployer/jobs-contracts'

/** A recurring schedule declared by a job definition. */
export type WorkerSchedule = {
    readonly kind: JobQueueScheduleKind
    readonly expression: string
    readonly timezone?: string
}

/**
 * A job as the queue service returns it over the wire.
 *
 * Dates are ISO strings and `payload`/`result` are records. `lockToken` is only present on a claimed
 * job and is nullable in the wire schema; a worker abandons a claim whose lock token is missing.
 */
export type JobView = JobQueueJob

/** A job returned by `claim`. Its `lockToken` may be null and the runtime guards before writing. */
export type WorkerClaimedJob = JobView

/** The context a handler always receives, whatever its payload schema is. */
export type WorkerJobContext = { readonly job: JobView }

/** The full input a handler receives: the decoded payload plus its job row. */
export type WorkerJobInput<A> = WorkerJobContext & { readonly payload: A }

/** The erased definition a registry holds: payload and result are unknown beyond validation. */
export type WorkerJobDefinition = {
    readonly kind: string
    readonly payload: z.ZodType<unknown>
    readonly handler: (
        input: WorkerJobInput<unknown>
    ) => Effect.Effect<unknown, unknown, never>
    readonly schedule?: WorkerSchedule
    readonly defaultPayload?: JobQueuePayload
}

export type WorkerJobOptions<A, E = unknown, R = never> = {
    readonly kind: string
    readonly payload: z.ZodType<A>
    readonly handler: (input: WorkerJobInput<A>) => Effect.Effect<unknown, E, R>
    readonly schedule?: WorkerSchedule
    readonly defaultPayload?: JobQueuePayload
}

/**
 * Declare a worker job.
 *
 * Registering erases the handler's requirements (`R`): the runtime provides the whole application
 * context from the host before invoking it, so a definition stays usable by any worker tier.
 */
export function workerJob<A, E = unknown, R = never>(
    definition: WorkerJobOptions<A, E, R>
): WorkerJobDefinition {
    return {
        ...definition,
        payload: definition.payload as unknown as z.ZodType<unknown>,
        handler:
            definition.handler as unknown as WorkerJobDefinition['handler'],
    }
}
