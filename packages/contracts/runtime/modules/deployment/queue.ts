import z from 'zod/v4'

import {
    deploymentDeadLetterJobSchema,
    deploymentDeadLetterListInputSchema,
    deploymentDeadLetterListResultSchema,
    deploymentDeadLetterReplayInputSchema,
    deploymentDeadLetterReplayResultSchema,
    deploymentQueueClaimInputSchema,
    deploymentQueueClaimResultSchema,
    deploymentQueueCompleteInputSchema,
    deploymentQueueEnqueueInputSchema,
    deploymentQueueEnqueueResultSchema,
    deploymentQueueFailInputSchema,
    deploymentQueueHeartbeatInputSchema,
    deploymentQueueHeartbeatResultSchema,
    deploymentQueueJobSchema,
    deploymentQueueListInputSchema,
    deploymentQueueListResultSchema,
    deploymentQueueTransitionResultSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** The queue's live per-project picture: the process cap, the default, and every live project. */
export const deploymentQueueConcurrencySchema = z.object({
    globalMax: z.number().int().positive(),
    perProject: z.number().int().positive(),
    projects: z.array(
        z.object({
            projectId: z.uuid(),
            limit: z.number().int().positive(),
            queued: z.number().int().nonnegative(),
            running: z.number().int().nonnegative(),
        })
    ),
})

const deploymentQueueEnqueueOps = standard.zod(
    deploymentQueueEnqueueResultSchema,
    'deploymentQueueEnqueue'
)
const deploymentQueueClaimOps = standard.zod(
    deploymentQueueClaimResultSchema,
    'deploymentQueueClaim'
)
const deploymentQueueHeartbeatOps = standard.zod(
    deploymentQueueHeartbeatResultSchema,
    'deploymentQueueHeartbeat'
)
const deploymentQueueTransitionOps = standard.zod(
    deploymentQueueTransitionResultSchema,
    'deploymentQueueTransition'
)
const deploymentQueueJobOps = standard.zod(
    deploymentQueueJobSchema,
    'deploymentQueueJob'
)
const deploymentQueueListOps = standard.zod(
    deploymentQueueListResultSchema,
    'deploymentQueueList'
)
const deploymentDeadLetterListOps = standard.zod(
    deploymentDeadLetterListResultSchema,
    'deploymentDeadLetterList'
)
const deploymentDeadLetterJobOps = standard.zod(
    deploymentDeadLetterJobSchema,
    'deploymentDeadLetterJob'
)
const deploymentDeadLetterReplayOps = standard.zod(
    deploymentDeadLetterReplayResultSchema,
    'deploymentDeadLetterReplay'
)
const deploymentQueueConcurrencyOps = standard.zod(
    deploymentQueueConcurrencySchema,
    'deploymentQueueConcurrency'
)

export const deploymentQueueEnqueueJobContract = deploymentQueueEnqueueOps
    .create()
    .path('/queue/jobs')
    .input((b) => b.body(deploymentQueueEnqueueInputSchema))
    .output(deploymentQueueEnqueueResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deploymentQueueClaimJobsContract = deploymentQueueClaimOps
    .create()
    .path('/queue/jobs/claim')
    .input((b) => b.body(deploymentQueueClaimInputSchema))
    .output(deploymentQueueClaimResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deploymentQueueHeartbeatJobContract = deploymentQueueHeartbeatOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/queue/jobs/${p('jobId', z.uuid())}/heartbeat`)
            .body(deploymentQueueHeartbeatInputSchema)
    )
    .output(deploymentQueueHeartbeatResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deploymentQueueCompleteJobContract = deploymentQueueTransitionOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/queue/jobs/${p('jobId', z.uuid())}/complete`)
            .body(deploymentQueueCompleteInputSchema)
    )
    .output(deploymentQueueTransitionResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deploymentQueueFailJobContract = deploymentQueueTransitionOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/queue/jobs/${p('jobId', z.uuid())}/fail`)
            .body(deploymentQueueFailInputSchema)
    )
    .output(deploymentQueueTransitionResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deploymentQueueFindJobByIdContract = deploymentQueueJobOps
    .read({ idFieldName: 'jobId', idSchema: z.uuid() })
    .input((b) => b.params((p) => p`/queue/jobs/${p('jobId', z.uuid())}`))
    .output(deploymentQueueJobSchema.nullable())
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deploymentQueueListJobsContract = deploymentQueueListOps
    .list()
    .path('/queue/jobs')
    .input((b) => b.query(deploymentQueueListInputSchema))
    .output(deploymentQueueListResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const deploymentQueueListDeadLetterJobsContract =
    deploymentDeadLetterListOps
        .list()
        .path('/queue/dead-letter')
        .input((b) => b.query(deploymentDeadLetterListInputSchema))
        .output(deploymentDeadLetterListResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const deploymentQueueFindDeadLetterJobByIdContract =
    deploymentDeadLetterJobOps
        .read({ idFieldName: 'deadLetterJobId', idSchema: z.uuid() })
        .input((b) =>
            b.params(
                (p) => p`/queue/dead-letter/${p('deadLetterJobId', z.uuid())}`
            )
        )
        .output(deploymentDeadLetterJobSchema.nullable())
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const deploymentQueueReplayDeadLetterJobContract =
    deploymentDeadLetterReplayOps
        .create()
        .path('/queue/dead-letter/replay')
        .input((b) => b.body(deploymentDeadLetterReplayInputSchema))
        .output(deploymentDeadLetterReplayResultSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const deploymentQueueConcurrencyContract = deploymentQueueConcurrencyOps
    .list()
    .path('/queue/concurrency')
    .input((b) => b.query(z.object({}).default({})))
    .output(deploymentQueueConcurrencySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
