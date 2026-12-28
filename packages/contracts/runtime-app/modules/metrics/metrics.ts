import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * One container's usage, attributed to the container that used it.
 *
 * `cpuUsage` is the percent of the host CPU the container used between the two
 * engine samples, rounded to 2dp by the agent. `memoryUsage` and `memoryLimit`
 * are bytes exactly as Docker's cgroup reports them; the consumer decides how
 * to render them, so the wire never carries a unit it has to guess.
 */
export const runtimeContainerMetricsSchema = z.object({
    containerId: z.string(),
    containerName: z.string(),
    /** Percent of the host CPU used between the two engine samples; 2dp from the agent. */
    cpuUsage: z.number().min(0),
    /** Bytes in use, as Docker's cgroup reports them. */
    memoryUsage: z.number().min(0),
    /** Bytes the cgroup allows, as Docker's cgroup reports them. */
    memoryLimit: z.number().min(0),
    /** ISO 8601 time the sample was read. A string keeps the snapshot plain JSON. */
    at: z.string(),
})

/**
 * Every container's latest sample, plus when the snapshot was taken.
 *
 * The samples are wrapped in an object rather than returned as a bare array so
 * the snapshot can grow a field without breaking a consumer that already
 * destructures it.
 */
export const runtimeMetricsSnapshotSchema = z.object({
    containers: z.array(runtimeContainerMetricsSchema),
    at: z.string(),
})
export type RuntimeMetricsSnapshot = z.output<
    typeof runtimeMetricsSnapshotSchema
>

// The workload token identifies the deployment, so the path carries no id: a
// read cannot be pointed at another deployment's samples by editing the
// request. Zero input like `meta.info`: no parameters, not no credential.
export const runtimeMetricsSnapshotContract = standard
    .zod(runtimeMetricsSnapshotSchema, 'runtimeMetricsSnapshot')
    .list()
    .path('/v1/metrics')
    .input(z.object({}))
    .output(runtimeMetricsSnapshotSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
