import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

// Define the input for the check endpoint
export const healthCheckInput = z.object({})

/**
 * The output for the check endpoint — the PUBLIC health surface.
 *
 * Exactly liveness plus build identity: `status`, optional `service`,
 * `version`, `commit` (null when the build did not stamp one — never
 * fabricated) and `timestamp`. No `indicators`, `detail`, `info`, `error`,
 * `details` or `supervisors`: those name hosts and dependencies and stay on
 * the authenticated `detailed` surface.
 */
export const healthCheckOutput = z.object({
    status: z.enum(['ok', 'degraded']),
    service: z.string().optional(),
    version: z.string(),
    commit: z.string().nullable(),
    timestamp: z.date(),
})

const healthCheckOps = standard.zod(healthCheckOutput, 'healthCheck')

// Define the contract
export const healthCheckContract = healthCheckOps
    .list()
    .path('/')
    .input(healthCheckInput)
    .output(healthCheckOutput)
    .errors((e) => [
        // 503 when a dependency is down.
        ...standardDomainErrorContracts(e),
    ])
    .build()
