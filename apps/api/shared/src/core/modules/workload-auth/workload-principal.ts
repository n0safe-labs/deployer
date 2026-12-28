/** The workload scopes a platform route may require. */
export type WorkloadScope =
    'config.read' | 'flags.read' | 'jobs.read' | 'jobs.run'

/** The identity a verified workload bearer token stands for. */
export type WorkloadPrincipal = {
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string
    readonly environment: string
    readonly scopes: readonly string[]
    readonly expiresAt: number
}
